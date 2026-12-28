package net.capyland.elections

import com.google.gson.JsonParser
import org.bukkit.Bukkit
import org.bukkit.OfflinePlayer
import org.bukkit.Statistic
import org.bukkit.command.Command
import org.bukkit.command.CommandSender
import org.bukkit.entity.Player
import org.bukkit.plugin.java.JavaPlugin
import java.nio.file.Files
import java.nio.file.Path
import java.time.Duration
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/** Вибори разом з остаточним списком кандидатів. Копія в пам'яті для основного потоку. */
class ElectionView(val stored: Store.StoredElection, val candidates: List<Candidate>) {
    val config get() = stored.config
    fun state(now: Instant = Instant.now()) = config.stateAt(now, stored.cancelled)
}

class ElectionsPlugin : JavaPlugin() {
    private lateinit var store: Store
    private lateinit var dbThread: ExecutorService
    private var netThread: ScheduledExecutorService? = null
    private val votes = VoteFlow(this)
    private val snapshotsRunning = mutableSetOf<String>() // лише основний потік

    @Volatile var elections: List<ElectionView> = emptyList()
        private set

    override fun onEnable() {
        Files.createDirectories(dataPath)
        store = Store(dataPath.resolve("elections.db"), onVacuumError = { logger.warning("Не вдалося перебудувати базу: ${it.message}") })
        dbThread = Executors.newSingleThreadExecutor { Thread(it, "CapyElections-DB") }
        val dev = System.getProperty(DEV_PROPERTY)
        if (dev != null) loadDevElection(Path.of(dev)) else startSync()
        reload(store)
        server.scheduler.runTaskTimer(this, Runnable(::tick), 20L, 20L)
    }

    override fun onDisable() {
        netThread?.shutdownNow()?.also { netThread!!.awaitTermination(30, TimeUnit.SECONDS) }
        if (!::dbThread.isInitialized) return
        dbThread.shutdown()
        // Прийняті голоси мають дописатися, перш ніж база закриється.
        if (!dbThread.awaitTermination(30, TimeUnit.SECONDS)) logger.severe("База не встигла завершити роботу за 30 с")
        store.close()
    }

    private fun startSync() {
        saveDefaultConfig()
        val url = config.getString("apiUrl").orEmpty()
        // http дозволено лише явно, для тестового стенда.
        if (!url.startsWith("https://") && !java.lang.Boolean.getBoolean(HTTP_PROPERTY)) {
            logger.severe("apiUrl має починатися з https://. Синхронізацію вимкнено.")
            return
        }
        val key = Crypto.loadOrCreate(Path.of(config.getString("privateKeyPath")!!).toAbsolutePath())
        logger.info("Публічний ключ плагіна: ${key.publicB64url} (keyId ${key.keyId})")
        @Suppress("UnstableApiUsage")
        val sync = SyncService(store, ApiClient(url, key), key, pluginMeta.version, ::checkCandidate, logger::info, logger::warning)
        val net = Executors.newSingleThreadScheduledExecutor { Thread(it, "CapyElections-Net") }
        netThread = net
        val period = java.lang.Long.getLong(PERIOD_PROPERTY, 30L)
        var failures = 0
        fun run() {
            val ok = runCatching { sync.syncOnce() }
                .onFailure { if (failures == 0) logger.warning("API недоступний (${it.javaClass.simpleName}). Голосування це не зупиняє.") }
                .getOrDefault(false)
            failures = if (ok) 0 else failures + 1
            runCatching { sync.sendResults() }.onFailure { logger.warning("Помилка надсилання результатів: ${it.javaClass.simpleName}") }
            runCatching { reload(store) }
            if (!net.isShutdown) runCatching { net.schedule(::run, minOf(period shl minOf(failures, 4), maxOf(period, 300L)), TimeUnit.SECONDS) }
        }
        net.execute(::run)
    }

    /** Викликається з мережевого потоку, а Bukkit API читає в основному. */
    private fun checkCandidate(player: UUID, req: Requirements): CheckFailure? =
        server.scheduler.callSyncMethod(this) { failure(server.getOfflinePlayer(player), req, Instant.now()) }.get(30, TimeUnit.SECONDS)

    override fun onCommand(sender: CommandSender, command: Command, label: String, args: Array<out String>): Boolean {
        if (sender is Player) votes.open(sender) else sender.sendMessage("Голосувати можна лише в грі.")
        return true
    }

    /** Виконує роботу з базою у її потоці, а результат повертає в основний. */
    fun <T> withStore(work: (Store) -> T, done: (Result<T>) -> Unit) {
        dbThread.execute {
            val r = runCatching { work(store) }
            onMain { done(r) }
        }
    }

    fun onMain(task: () -> Unit) {
        if (Bukkit.isPrimaryThread()) task() else if (isEnabled) server.scheduler.runTask(this, Runnable(task))
    }

    private fun reload(s: Store) {
        elections = s.elections().map { ElectionView(it, s.candidates(it.config.id)) }
    }

    private fun tick() {
        for (e in elections) {
            if (e.state() == ElectionState.VOTING && !e.stored.snapshotDone && e.candidates.isNotEmpty() && snapshotsRunning.add(e.config.id)) {
                takeSnapshot(e.config, server.offlinePlayers.iterator(), Instant.now(), mutableListOf())
            }
        }
    }

    /** Статистика офлайн-гравців читається з диска, тож за один тік витрачаємо не більше кількох мілісекунд. */
    private fun takeSnapshot(cfg: ElectionConfig, players: Iterator<OfflinePlayer>, now: Instant, found: MutableList<UUID>) {
        val deadline = System.nanoTime() + SNAPSHOT_BUDGET_NANOS
        while (players.hasNext() && System.nanoTime() < deadline) {
            val p = players.next()
            if (failure(p, cfg.voter, now) == null) found += p.uniqueId
        }
        if (players.hasNext()) {
            server.scheduler.runTaskLater(this, Runnable { takeSnapshot(cfg, players, now, found) }, 1L)
            return
        }
        withStore({ s -> s.saveSnapshot(cfg.id, found); reload(s) }) { r ->
            snapshotsRunning -= cfg.id
            r.onSuccess { logger.info("${cfg.id}: голосування відкрито, виборців: ${found.size}") }
                .onFailure { logger.severe("${cfg.id}: не вдалося зберегти список виборців: ${it.message}") }
        }
    }

    private fun failure(p: OfflinePlayer, req: Requirements, now: Instant): CheckFailure? {
        val first = p.firstPlayed
        return when {
            first == 0L -> CheckFailure.NEVER_PLAYED
            Duration.between(Instant.ofEpochMilli(first), now).toDays() < req.minAccountAgeDays -> CheckFailure.ACCOUNT_AGE
            p.getStatistic(Statistic.PLAY_ONE_MINUTE) / TICKS_PER_HOUR < req.minPlaytimeHours -> CheckFailure.PLAYTIME // попри назву, це тіки
            else -> null
        }
    }

    /** Лише для тестового сервера, замість синхронізації з API: -Dcapyelections.dev=файл.json */
    private fun loadDevElection(file: Path) {
        logger.warning("ТЕСТОВИЙ РЕЖИМ: вибори завантажено з $file, а не з API")
        val o = JsonParser.parseString(Files.readString(file)).asJsonObject
        val cfg = ElectionConfig.of(o.getAsJsonObject("config"))
        val list = o.getAsJsonArray("candidates").map { it.asJsonObject }.map {
            Candidate(UUID.fromString(it["id"].asString), it["nickname"].asString, it["partyName"]?.asString)
        }
        store.acceptElection(cfg)
        store.acceptCandidates(cfg.id, list, Candidate.listHash(list))
    }

    private companion object {
        const val DEV_PROPERTY = "capyelections.dev"
        const val HTTP_PROPERTY = "capyelections.allowHttp"
        const val PERIOD_PROPERTY = "capyelections.syncSeconds"
        const val TICKS_PER_HOUR = 20 * 3600
        const val SNAPSHOT_BUDGET_NANOS = 5_000_000L
    }
}
