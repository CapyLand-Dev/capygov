package net.capyland.elections

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import net.capyland.elections.Store.Accept
import net.capyland.elections.Store.VoteResult
import org.junit.jupiter.api.io.TempDir
import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.sql.DriverManager
import java.time.Instant
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import kotlin.test.*

private val VECTORS: JsonObject by lazy { JsonParser.parseString(File(System.getProperty("vectors")).readText()).asJsonObject }
private val CONFIG get() = VECTORS["configHash"].asJsonObject["config"].asJsonObject.deepCopy()
private val A = UUID.fromString("11111111-1111-4111-8111-111111111111")
private val B = UUID.fromString("22222222-2222-4222-8222-222222222222")
private val CANDIDATES = listOf(Candidate(A, "Kapi"), Candidate(B, "Bara", "Партія Річки"))
private const val E = "president-2027-01"
private val VOTING = Instant.parse("2027-01-23T12:00:00Z")
private fun player(i: Int) = UUID.nameUUIDFromBytes("p$i".toByteArray())

private fun prepare(s: Store, players: Int) {
    s.acceptElection(ElectionConfig.of(CONFIG))
    s.acceptCandidates(E, CANDIDATES, Candidate.listHash(CANDIDATES))
    s.saveSnapshot(E, (0 until players).map(::player))
}

/** Окремий процес, що обривається без close(): між записом виборця й бюлетеня або одразу після голосу. */
object CrashMain {
    @JvmStatic fun main(args: Array<String>) {
        val midTx = args[1] == "mid"
        val s = Store(Path.of(args[0]), randomPart = { if (midTx) Runtime.getRuntime().halt(42); "AAAAAAAA" })
        s.castVote(E, player(0), A, "KAPI", VOTING)
        Runtime.getRuntime().halt(43)
    }
}

class StoreTest {
    @TempDir lateinit var dir: Path
    private val file get() = dir.resolve("votes.db")

    @Test fun oneVotePerPlayer() = Store(file).use { s ->
        prepare(s, 2)
        assertIs<VoteResult.Ok>(s.castVote(E, player(0), A, "KAPI", VOTING))
        assertEquals(VoteResult.AlreadyVoted, s.castVote(E, player(0), B, "KAPI", VOTING))
        assertEquals(listOf(A), s.ballots(E).map { it.candidateId })
        assertEquals(1, s.votedCount(E))
        assertEquals(2, s.eligibleCount(E))
    }

    /** Окремі з'єднання обходять @Synchronized, тож другий голос тут зупиняє лише база. */
    @Test fun simultaneousVotesFromSeparateConnections() {
        Store(file).use { prepare(it, 10) }
        val stores = List(4) { Store(file) }
        val pool = Executors.newFixedThreadPool(4)
        try {
            for (p in 0 until 10) {
                val barrier = CyclicBarrier(4)
                val res = pool.invokeAll(stores.map { s -> Callable { barrier.await(); s.castVote(E, player(p), A, "KAPI", VOTING) } }).map { it.get() }
                assertEquals(1, res.count { it is VoteResult.Ok })
                assertEquals(3, res.count { it == VoteResult.AlreadyVoted })
            }
        } finally { pool.shutdownNow(); stores.forEach { it.close() } }
        Store(file).use { assertEquals(10, it.votedCount(E)); assertEquals(10, it.ballots(E).size) }
    }

    @Test fun databaseItselfRejectsSecondVoter() {
        Store(file).use { prepare(it, 1); it.castVote(E, player(0), A, "KAPI", VOTING) }
        DriverManager.getConnection("jdbc:sqlite:$file").use { c ->
            assertFails { c.createStatement().executeUpdate("INSERT INTO voters VALUES ('$E', '${player(0)}')") }
        }
    }

    private fun crash(mode: String): Int = ProcessBuilder(
        Path.of(System.getProperty("java.home"), "bin", "java").toString(),
        "--enable-native-access=ALL-UNNAMED", "-Dvectors=${System.getProperty("vectors")}",
        "-cp", System.getProperty("java.class.path"), "net.capyland.elections.CrashMain", file.toString(), mode,
    ).inheritIO().start().waitFor()

    @Test fun voteSurvivesCrash() {
        Store(file).use { prepare(it, 1); it.nextSeq() }
        assertEquals(43, crash("after"))
        Store(file).use { s ->
            assertEquals(listOf("AAAAAAAA-KAPI"), s.ballots(E).map { it.code })
            assertEquals(VoteResult.AlreadyVoted, s.castVote(E, player(0), B, "KAPI", VOTING))
            assertEquals(2, s.nextSeq())
        }
    }

    @Test fun crashBetweenVoterAndBallotLeavesNothing() {
        Store(file).use { prepare(it, 1) }
        assertEquals(42, crash("mid"))
        Store(file).use { s ->
            assertEquals(0, s.votedCount(E)); assertEquals(0, s.ballots(E).size)
            assertIs<VoteResult.Ok>(s.castVote(E, player(0), A, "KAPI", VOTING))
        }
    }

    @Test fun codeCollisionPicksAnotherCode() {
        val parts = ArrayDeque(listOf("AAAAAAAA", "AAAAAAAA", "BBBBBBBB"))
        Store(file, randomPart = { parts.removeFirst() }).use { s ->
            prepare(s, 2)
            s.castVote(E, player(0), A, "KAPI", VOTING); s.castVote(E, player(1), B, "KAPI", VOTING)
            assertEquals(listOf("AAAAAAAA-KAPI", "BBBBBBBB-KAPI"), s.ballots(E).map { it.code })
        }
    }

    @Test fun exhaustedCodesRollBackVoter() = Store(file, randomPart = { "AAAAAAAA" }).use { s ->
        prepare(s, 2)
        s.castVote(E, player(0), A, "KAPI", VOTING)
        assertFails { s.castVote(E, player(1), A, "KAPI", VOTING) }
        assertFalse(s.hasVoted(E, player(1)))
    }

    /**
     * Ті самі голоси в іншому порядку мають дати той самий файл байт у байт, інакше файл зберігає порядок.
     * Перші 100 байтів — заголовок SQLite з лічильниками змін, даних там немає.
     */
    @Test fun fileDoesNotRevealVoteOrder() {
        fun build(name: String, order: List<Int>): ByteArray {
            val f = dir.resolve(name)
            var current = 0
            Store(f, randomPart = { "%08d".format(current * 7919 % 100000) }).use { s ->
                prepare(s, 200)
                for (i in order) { current = i; assertIs<VoteResult.Ok>(s.castVote(E, player(i), if (i % 3 == 0) A else B, "KAPI", VOTING)) }
            }
            return Files.readAllBytes(f).drop(100).toByteArray()
        }
        val ids = (0 until 200).toList()
        assertContentEquals(build("1.db", ids), build("2.db", ids.shuffled(java.util.Random(1))))
        assertEquals(setOf("1.db", "2.db"), dir.toFile().list()!!.toSet()) // журнал не лишається поруч
    }

    @Test fun noVoteOutsideVotingOrWithoutRights() = Store(file).use { s ->
        val cfg = ElectionConfig.of(CONFIG)
        assertEquals(VoteResult.NotOpen, s.castVote(E, player(0), A, "KAPI", VOTING))
        s.acceptElection(cfg); s.acceptCandidates(E, CANDIDATES, Candidate.listHash(CANDIDATES))
        assertEquals(VoteResult.NotOpen, s.castVote(E, player(0), A, "KAPI", VOTING)) // немає знімка
        s.saveSnapshot(E, listOf(player(0)))
        assertFalse(s.saveSnapshot(E, listOf(player(1))))
        assertEquals(VoteResult.NotOpen, s.castVote(E, player(0), A, "KAPI", cfg.votingStartsAt.minusSeconds(1)))
        assertEquals(VoteResult.NotOpen, s.castVote(E, player(0), A, "KAPI", cfg.votingEndsAt))
        assertEquals(VoteResult.NotEligible, s.castVote(E, player(1), A, "KAPI", VOTING))
        assertEquals(VoteResult.BadCandidate, s.castVote(E, player(0), player(5), "KAPI", VOTING))
        assertTrue(s.cancel(E, "причина")); assertFalse(s.cancel(E, "інша"))
        assertEquals(VoteResult.NotOpen, s.castVote(E, player(0), A, "KAPI", VOTING))
        assertEquals(0, s.votedCount(E))
    }

    @Test fun configAndCandidatesAreFinal() = Store(file).use { s ->
        val cfg = ElectionConfig.of(CONFIG)
        assertEquals(Accept.NEW, s.acceptElection(cfg)); assertEquals(Accept.SAME, s.acceptElection(cfg))
        assertEquals(Accept.CONFLICT, s.acceptElection(ElectionConfig.of(CONFIG.apply { addProperty("title", "Інша назва") })))
        val hash = VECTORS["candidatesHash"].asJsonObject["candidatesHash"].asString
        assertEquals(hash, Candidate.listHash(CANDIDATES.reversed())) // збігається з вектором з JS
        assertFails { s.acceptCandidates(E, CANDIDATES.take(1), hash) }
        assertEquals(Accept.NEW, s.acceptCandidates(E, CANDIDATES, hash)); assertEquals(Accept.SAME, s.acceptCandidates(E, CANDIDATES, hash))
        assertEquals(Accept.CONFLICT, s.acceptCandidates(E, CANDIDATES.take(1), Candidate.listHash(CANDIDATES.take(1))))
        assertEquals(CANDIDATES, s.candidates(E)); assertEquals(cfg.hash, s.elections().single().config.hash)
    }

    @Test fun sevenDayPauseIsRequired() {
        assertFails { ElectionConfig.of(CONFIG.apply { addProperty("votingStartsAt", "2027-01-22T17:59:59Z") }) }
        val cfg = ElectionConfig.of(CONFIG.apply { addProperty("votingStartsAt", "2027-01-22T18:00:00Z") })
        assertEquals(ElectionState.CAMPAIGN, cfg.stateAt(cfg.registrationEndsAt, false))
        assertEquals(ElectionState.VOTING, cfg.stateAt(cfg.votingStartsAt, false))
    }
}
