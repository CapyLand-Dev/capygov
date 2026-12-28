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
import java.util.concurrent.TimeUnit

/** Вибори разом з остаточним списком кандидатів. Копія в пам'яті для основного потоку. */
class ElectionView(val stored: Store.StoredElection, val candidates: List<Candidate>) {
    val config get() = stored.config
    fun state(now: Instant = Instant.now()) = config.stateAt(now, stored.cancelled)
}

class ElectionsPlugin : JavaPlugin() {
    private lateinit var store: Store
    private lateinit var dbThread: ExecutorService
    private val votes = VoteFlow(this)
    private val snapshotsRunning = mutableSetOf<String>() // лише основний потік

    @Volatile var elections: List<ElectionView> = emptyList()
        private set

    override fun onEnable() {
        Files.createDirectories(dataPath)
        store = Store(dataPath.resolve("elections.db"), onVacuumError = { logger.warning("Не вдалося перебудувати базу: ${it.message}") })
        dbThread = Executors.newSingleThreadExecutor { Thread(it, "CapyElections-DB") }
        System.getProperty(DEV_PROPERTY)?.let { loadDevElection(Path.of(it)) }
        reload(store)
        server.scheduler.runTaskTimer(this, Runnable(::tick), 20L, 20L)
    }

    override fun onDisable() {
        if (!::dbThread.isInitialized) return
        dbThread.shutdown()
        // Прийняті голоси мають дописатися, перш ніж база закриється.
        if (!dbThread.awaitTermination(30, TimeUnit.SECONDS)) logger.severe("База не встигла завершити роботу за 30 с")
        store.close()
    }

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
            if (meets(p, cfg.voter, now)) found += p.uniqueId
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

    private fun meets(p: OfflinePlayer, req: Requirements, now: Instant): Boolean {
        val first = p.firstPlayed
        if (first == 0L || Duration.between(Instant.ofEpochMilli(first), now).toDays() < req.minAccountAgeDays) return false
        return p.getStatistic(Statistic.PLAY_ONE_MINUTE) / TICKS_PER_HOUR >= req.minPlaytimeHours // попри назву, це тіки
    }

    /** Лише для тестового сервера, поки немає синхронізації з API: -Dcapyelections.dev=файл.json */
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
        const val TICKS_PER_HOUR = 20 * 3600
        const val SNAPSHOT_BUDGET_NANOS = 5_000_000L
    }
}
