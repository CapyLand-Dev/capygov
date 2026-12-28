package net.capyland.elections

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermissions
import java.security.SecureRandom
import java.sql.Connection
import java.sql.DriverManager
import java.sql.ResultSet
import java.time.Instant
import java.util.UUID

/**
 * Локальна база плагіна (SQLite). Єдине місце, де до закриття голосування є розподіл голосів.
 *
 * Приватність: у `voters` і `ballots` немає часу, rowid чи спільних ідентифікаторів.
 * Але всередині сторінки файлу SQLite кладе записи в порядку вставки, і за сирим файлом можна було б
 * зіставити n-го виборця з n-м бюлетенем. Тому після кожного голосу (і при старті, на випадок збою)
 * виконується VACUUM: він перебудовує файл у порядку ключів.
 *
 * Методи блокувальні. Плагін викликає їх лише зі свого потоку бази.
 */
class Store(
    file: Path,
    private val randomPart: () -> String = SecureRandom().let { rnd -> { BallotCode.randomPart(rnd) } },
    private val onVacuumError: (Exception) -> Unit = {},
) : AutoCloseable {
    private val conn: Connection = DriverManager.getConnection("jdbc:sqlite:${file.toAbsolutePath()}")

    init {
        for (sql in SCHEMA) exec(sql)
        runCatching { Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------")) }
        vacuum()
    }

    // ---------- seq ----------
    /** Збільшує seq і зберігає його до надсилання, тож він переживає перезапуск. */
    @Synchronized fun nextSeq(): Long = tx {
        update("UPDATE meta SET v = v + 1 WHERE k = 'seq'")
        query("SELECT v FROM meta WHERE k = 'seq'") { it.getLong(1) }.single()
    }

    // ---------- вибори ----------
    data class StoredElection(
        val config: ElectionConfig, val cancelReason: String?, val cancelled: Boolean,
        val candidatesHash: String?, val snapshotDone: Boolean, val resultsStatus: String?,
    )

    /** CONFLICT: API надіслав інше, ніж уже збережено. Локальні дані не змінюються. */
    enum class Accept { NEW, SAME, CONFLICT }

    @Synchronized fun acceptElection(cfg: ElectionConfig): Accept = tx {
        when (election(cfg.id)?.config?.hash) {
            null -> {
                update("INSERT INTO elections (id, config) VALUES (?, ?)", cfg.id, cfg.raw.toString())
                Accept.NEW
            }
            cfg.hash -> Accept.SAME
            else -> Accept.CONFLICT
        }
    }

    /** Остаточний список кандидатів приймається один раз. */
    @Synchronized fun acceptCandidates(electionId: String, list: List<Candidate>, hash: String): Accept {
        require(Candidate.listHash(list) == hash) { "candidatesHash не збігається зі списком" }
        return tx {
            val e = requireNotNull(election(electionId)) { "невідомі вибори $electionId" }
            when (e.candidatesHash) {
                null -> {
                    for (c in list) update(
                        "INSERT INTO candidates (election_id, id, nickname, party_name) VALUES (?, ?, ?, ?)",
                        electionId, c.id.toString(), c.nickname, c.partyName,
                    )
                    update("UPDATE elections SET candidates_hash = ? WHERE id = ?", hash, electionId)
                    Accept.NEW
                }
                hash -> Accept.SAME
                else -> Accept.CONFLICT
            }
        }
    }

    /** true, якщо скасування нове. Скасувати скасування неможливо. */
    @Synchronized fun cancel(electionId: String, reason: String): Boolean =
        update("UPDATE elections SET cancel_reason = ?, cancelled = 1 WHERE id = ? AND cancelled = 0", reason, electionId) == 1

    @Synchronized fun elections(): List<StoredElection> = query("$SELECT_ELECTION ORDER BY id", map = ::readElection)

    @Synchronized fun candidates(electionId: String): List<Candidate> =
        query("SELECT id, nickname, party_name FROM candidates WHERE election_id = ? ORDER BY id", electionId) {
            Candidate(UUID.fromString(it.getString(1)), it.getString(2), it.getString(3))
        }

    @Synchronized fun setResultsStatus(electionId: String, status: String) {
        update("UPDATE elections SET results_status = ? WHERE id = ?", status, electionId)
    }

    // ---------- виборці ----------
    /** Фіксує список виборців один раз. false, якщо його вже зафіксовано. */
    @Synchronized fun saveSnapshot(electionId: String, players: Collection<UUID>): Boolean = tx {
        val e = requireNotNull(election(electionId)) { "невідомі вибори $electionId" }
        if (e.snapshotDone) return@tx false
        for (p in players.toSet()) update("INSERT INTO eligible (election_id, player_uuid) VALUES (?, ?)", electionId, p.toString())
        update("UPDATE elections SET snapshot_done = 1 WHERE id = ?", electionId)
        true
    }

    @Synchronized fun isEligible(electionId: String, player: UUID): Boolean =
        count("SELECT COUNT(*) FROM eligible WHERE election_id = ? AND player_uuid = ?", electionId, player.toString()) == 1

    @Synchronized fun hasVoted(electionId: String, player: UUID): Boolean =
        count("SELECT COUNT(*) FROM voters WHERE election_id = ? AND player_uuid = ?", electionId, player.toString()) == 1

    @Synchronized fun eligibleCount(electionId: String): Int = count("SELECT COUNT(*) FROM eligible WHERE election_id = ?", electionId)
    @Synchronized fun votedCount(electionId: String): Int = count("SELECT COUNT(*) FROM voters WHERE election_id = ?", electionId)

    // ---------- голосування ----------
    sealed interface VoteResult {
        /** toString без коду, щоб він випадково не потрапив у лог. */
        class Ok(val code: String) : VoteResult { override fun toString() = "Ok" }
        data object NotOpen : VoteResult
        data object NotEligible : VoteResult
        data object BadCandidate : VoteResult
        data object AlreadyVoted : VoteResult
    }

    /**
     * Виборець і бюлетень записуються однією транзакцією. Другий голос відсікає первинний ключ `voters`.
     * Час перевіряється тут, бо гравець міг відкрити бюлетень до закриття, а підтвердити після.
     */
    @Synchronized fun castVote(electionId: String, player: UUID, candidateId: UUID, playerPart: String, now: Instant): VoteResult {
        require(BallotCode.PLAYER_PART.matches(playerPart)) { "некоректна частина коду" }
        val result = tx {
            val e = election(electionId)
            if (e == null || !e.snapshotDone || e.resultsStatus != null || e.config.stateAt(now, e.cancelled) != ElectionState.VOTING) return@tx VoteResult.NotOpen
            if (!isEligible(electionId, player)) return@tx VoteResult.NotEligible
            if (count("SELECT COUNT(*) FROM candidates WHERE election_id = ? AND id = ?", electionId, candidateId.toString()) == 0)
                return@tx VoteResult.BadCandidate
            if (update(
                    "INSERT INTO voters (election_id, player_uuid) VALUES (?, ?) ON CONFLICT (election_id, player_uuid) DO NOTHING",
                    electionId, player.toString(),
                ) == 0
            ) return@tx VoteResult.AlreadyVoted
            repeat(20) {
                val code = randomPart() + "-" + playerPart
                if (update(
                        "INSERT INTO ballots (election_id, code, candidate_id) VALUES (?, ?, ?) ON CONFLICT (election_id, code) DO NOTHING",
                        electionId, code, candidateId.toString(),
                    ) == 1
                ) return@tx VoteResult.Ok(code)
            }
            error("не вдалося згенерувати унікальний код бюлетеня") // відкочує і запис у voters
        }
        if (result is VoteResult.Ok) vacuum()
        return result
    }

    // ---------- результати ----------
    class Ballot(val code: String, val candidateId: UUID)

    @Synchronized fun ballots(electionId: String): List<Ballot> =
        query("SELECT code, candidate_id FROM ballots WHERE election_id = ? ORDER BY code", electionId) {
            Ballot(it.getString(1), UUID.fromString(it.getString(2)))
        }

    @Synchronized fun voters(electionId: String): List<UUID> =
        query("SELECT player_uuid FROM voters WHERE election_id = ? ORDER BY player_uuid", electionId) { UUID.fromString(it.getString(1)) }

    @Synchronized override fun close() = conn.close()

    // ---------- службове ----------
    private fun election(id: String): StoredElection? = query("$SELECT_ELECTION WHERE id = ?", id, map = ::readElection).singleOrNull()

    private fun readElection(rs: ResultSet) = StoredElection(
        ElectionConfig.parse(rs.getString(1)), rs.getString(2), rs.getInt(3) == 1, rs.getString(4), rs.getInt(5) == 1, rs.getString(6),
    )

    /** Голос уже збережено, тож збій VACUUM не скасовує його: файл перебудується при наступному голосі або старті. */
    private fun vacuum() {
        try { exec("VACUUM") } catch (e: Exception) { onVacuumError(e) }
    }

    private fun exec(sql: String) { conn.createStatement().use { it.execute(sql) } }

    private fun update(sql: String, vararg args: Any?): Int = conn.prepareStatement(sql).use { ps ->
        args.forEachIndexed { i, a -> ps.setObject(i + 1, a) }
        ps.executeUpdate()
    }

    private fun <T> query(sql: String, vararg args: Any?, map: (ResultSet) -> T): List<T> = conn.prepareStatement(sql).use { ps ->
        args.forEachIndexed { i, a -> ps.setObject(i + 1, a) }
        ps.executeQuery().use { rs -> buildList { while (rs.next()) add(map(rs)) } }
    }

    private fun count(sql: String, vararg args: Any?): Int = query(sql, *args) { it.getInt(1) }.single()

    /** IMMEDIATE бере блокування запису одразу, тож паралельне з'єднання чекає, а не падає посередині. */
    private fun <T> tx(block: () -> T): T {
        exec("BEGIN IMMEDIATE")
        try {
            return block().also { exec("COMMIT") }
        } catch (e: Throwable) {
            runCatching { exec("ROLLBACK") }
            throw e
        }
    }

    private companion object {
        const val SELECT_ELECTION =
            "SELECT config, cancel_reason, cancelled, candidates_hash, snapshot_done, results_status FROM elections"

        val SCHEMA = listOf(
            "PRAGMA busy_timeout = 5000",
            "PRAGMA synchronous = FULL",
            "PRAGMA secure_delete = ON",
            "PRAGMA temp_store = MEMORY",
            "CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL) WITHOUT ROWID",
            "INSERT INTO meta (k, v) VALUES ('seq', 0) ON CONFLICT DO NOTHING",
            """CREATE TABLE IF NOT EXISTS elections (
                 id TEXT PRIMARY KEY, config TEXT NOT NULL, cancel_reason TEXT, cancelled INTEGER NOT NULL DEFAULT 0,
                 candidates_hash TEXT, snapshot_done INTEGER NOT NULL DEFAULT 0, results_status TEXT
               ) WITHOUT ROWID""",
            """CREATE TABLE IF NOT EXISTS candidates (
                 election_id TEXT, id TEXT, nickname TEXT NOT NULL, party_name TEXT,
                 PRIMARY KEY (election_id, id)) WITHOUT ROWID""",
            """CREATE TABLE IF NOT EXISTS eligible (
                 election_id TEXT, player_uuid TEXT,
                 PRIMARY KEY (election_id, player_uuid)) WITHOUT ROWID""",
            // Дві таблиці з ТЗ. Не додавати час чи спільні ідентифікатори.
            """CREATE TABLE IF NOT EXISTS voters (
                 election_id TEXT, player_uuid TEXT,
                 PRIMARY KEY (election_id, player_uuid)) WITHOUT ROWID""",
            """CREATE TABLE IF NOT EXISTS ballots (
                 election_id TEXT, code TEXT, candidate_id TEXT NOT NULL,
                 PRIMARY KEY (election_id, code)) WITHOUT ROWID""",
        )
    }
}
