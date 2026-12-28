package net.capyland.elections

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.sun.net.httpserver.HttpServer
import org.junit.jupiter.api.io.TempDir
import java.io.File
import java.net.InetSocketAddress
import java.nio.file.Path
import java.time.Instant
import java.util.UUID
import kotlin.test.*

class SyncTest {
    @TempDir lateinit var dir: Path
    private val cfgJson = JsonParser.parseString(File(System.getProperty("vectors")).readText())
        .asJsonObject["configHash"].asJsonObject["config"].asJsonObject
    private val cfg = ElectionConfig.of(cfgJson)
    private val a = Candidate(UUID.fromString("11111111-1111-4111-8111-111111111111"), "Kapi")
    private val b = Candidate(UUID.fromString("22222222-2222-4222-8222-222222222222"), "Bara", "Партія Річки")
    private val voting = Instant.parse("2027-01-23T12:00:00Z")
    private val closed = Instant.parse("2027-01-24T18:00:00Z")
    private fun player(i: Int) = UUID.nameUUIDFromBytes("p$i".toByteArray())

    private val requests = mutableListOf<Pair<String, JsonObject>>()
    private var respond: (String) -> Pair<Int, String> = { 200 to syncBody() }
    private val warnings = mutableListOf<String>()
    private lateinit var key: Crypto.KeyMaterial
    private lateinit var store: Store
    private lateinit var http: HttpServer
    private lateinit var sync: SyncService

    @BeforeTest fun up() {
        key = Crypto.loadOrCreate(dir.resolve("k.key"))
        store = Store(dir.resolve("e.db"))
        http = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        http.createContext("/") { ex ->
            val body = ex.requestBody.readAllBytes()
            val msg = Crypto.requestSigningString(ex.requestMethod, ex.requestURI.rawPath, ex.requestHeaders.getFirst("X-CapyGov-Timestamp").toLong(), body)
            val ok = Crypto.verify(Crypto.publicKeyFromRaw(key.rawPublic), msg, ex.requestHeaders.getFirst("X-CapyGov-Signature"))
            requests += ex.requestURI.path to JsonParser.parseString(String(body)).asJsonObject
            val (code, out) = if (ok) respond(ex.requestURI.path) else 401 to """{"error":"bad_signature"}"""
            ex.sendResponseHeaders(code, out.toByteArray().size.toLong()); ex.responseBody.use { it.write(out.toByteArray()) }
        }
        http.start()
        sync = service()
    }
    @AfterTest fun down() { http.stop(0); store.close() }

    private fun service() = SyncService(store, ApiClient("http://127.0.0.1:${http.address.port}/api/v1", key), key, "1.0.0",
        { u, _ -> if (u == player(1)) null else CheckFailure.PLAYTIME }, {}, { warnings += it })

    private fun syncBody(config: JsonObject = cfgJson, hash: String = cfg.hash, list: List<Candidate>? = listOf(a, b), cancelled: Boolean = false, pending: String = "[]") = JsonObject().apply {
        addProperty("serverTime", Instant.now().toString()); add("pendingChecks", JsonParser.parseString(pending))
        add("elections", JsonArray().also { arr -> arr.add(JsonObject().apply {
            addProperty("id", cfg.id); addProperty("configHash", hash); add("config", config); addProperty("cancelled", cancelled)
            if (cancelled) addProperty("cancelReason", "причина")
            if (list != null) { add("candidates", JsonArray().also { l -> list.forEach { l.add(it.toJson()) } }); addProperty("candidatesHash", Candidate.listHash(list)) }
        }) })
    }.toString()

    private fun vote() { store.saveSnapshot(cfg.id, listOf(player(0), player(1), player(2))); store.castVote(cfg.id, player(0), a.id, "KAPI", voting); store.castVote(cfg.id, player(1), a.id, "KAPI", voting) }

    @Test fun acceptsElectionAndReportsOnlyTurnout() {
        assertTrue(sync.syncOnce(voting)); vote(); assertTrue(sync.syncOnce(voting))
        assertEquals(listOf(a, b), store.candidates(cfg.id))
        val last = requests.last().second
        assertEquals(2, last["seq"].asInt)
        val e = last["elections"].asJsonArray.single().asJsonObject
        assertEquals("VOTING", e["state"].asString); assertEquals(2, e["voted"].asInt); assertEquals(3, e["eligible"].asInt)
        // Правило 1: до закриття нічого про розподіл
        for (s in listOf(a.id.toString(), b.id.toString(), "KAPI", player(0).toString(), "tally", "ballots")) assertFalse(last.toString().contains(s), s)
        sync.sendResults(voting); assertEquals(2, requests.size)
    }

    @Test fun rejectsTamperedConfigAndList() {
        respond = { 200 to syncBody(hash = "0".repeat(64)) }; sync.syncOnce(voting); assertEquals(0, store.elections().size)
        respond = { 200 to syncBody() }; sync.syncOnce(voting)
        val changed = cfgJson.deepCopy().apply { addProperty("title", "Підміна") }
        respond = { 200 to syncBody(changed, ElectionConfig.of(changed).hash) }; sync.syncOnce(voting)
        assertEquals(cfg.title, store.elections().single().config.title)
        respond = { 200 to syncBody(list = listOf(a)) }; sync.syncOnce(voting)
        assertEquals(2, store.candidates(cfg.id).size); assertTrue(warnings.size >= 3)
    }

    @Test fun cancellationStopsVoting() {
        sync.syncOnce(voting); store.saveSnapshot(cfg.id, listOf(player(0)))
        respond = { 200 to syncBody(cancelled = true) }; sync.syncOnce(voting)
        assertEquals(Store.VoteResult.NotOpen, store.castVote(cfg.id, player(0), a.id, "KAPI", voting))
        sync.sendResults(closed); assertTrue(requests.none { it.first.endsWith("/results") })
    }

    @Test fun candidateChecksGoWithNextSync() {
        respond = { 200 to syncBody(list = null, pending = """[{"applicationId":7,"electionId":"${cfg.id}","uuid":"${player(1)}"},{"applicationId":8,"electionId":"${cfg.id}","uuid":"${player(2)}"}]""") }
        sync.syncOnce(voting); respond = { 503 to "{}" }; assertFalse(sync.syncOnce(voting)); respond = { 200 to syncBody() }; sync.syncOnce(voting)
        assertEquals("""[{"applicationId":7,"passed":true},{"applicationId":8,"passed":false,"reason":"PLAYTIME"}]""", requests.last().second["checks"].toString()) // збій не губить перевірок
    }

    @Test fun resultsArriveAfterApiOutageAndRestart() {
        sync.syncOnce(voting); vote()
        respond = { 503 to "" }
        sync.sendResults(closed); sync.sendResults(closed.plusSeconds(10)) // пауза ще триває
        assertEquals(1, requests.count { it.first.endsWith("/results") })
        assertEquals(Store.VoteResult.NotOpen, store.castVote(cfg.id, player(2), b.id, "LATE", voting)) // запечатано
        store.close(); store = Store(dir.resolve("e.db")); sync = service()
        respond = { 200 to """{"status":"PUBLISHED"}""" }
        sync.sendResults(closed.plusSeconds(60)); sync.sendResults(closed.plusSeconds(9999))
        val sent = requests.filter { it.first.endsWith("/results") }.map { it.second }
        assertEquals(2, sent.size); assertEquals(sent[0], sent[1])
        val r = sent[1]["results"].asJsonObject
        assertEquals(listOf(2, 0), r["tally"].asJsonArray.map { it.asJsonObject["votes"].asInt })
        assertEquals(2, r["voters"].asJsonArray.size()); assertEquals(3, r["eligible"].asInt)
        assertTrue(Crypto.verify(Crypto.publicKeyFromRaw(key.rawPublic), Crypto.resultsMessage(Jcs.canonicalize(r)), sent[1]["signature"].asString))
        assertEquals("PUBLISHED", store.elections().single().resultsStatus)
    }

    @Test fun keySurvivesRestart() {
        val again = Crypto.loadOrCreate(dir.resolve("k.key"))
        assertEquals(key.keyId, again.keyId)
        assertTrue(Crypto.verify(Crypto.publicKeyFromRaw(key.rawPublic), "x", Crypto.sign(again.privateKey, "x")))
    }
}
