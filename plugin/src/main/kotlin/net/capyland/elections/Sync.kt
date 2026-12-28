package net.capyland.elections

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.time.Instant
import java.util.UUID

/** Підписані запити до API (docs/protocol.md §3). Перенаправлення не виконуються: підпис охоплює шлях. */
class ApiClient(private val baseUrl: String, private val key: Crypto.KeyMaterial) {
    class Response(val status: Int, val body: String) {
        val json: JsonObject? get() = runCatching { JsonParser.parseString(body).asJsonObject }.getOrNull()
        val error: String get() = json?.get("error")?.takeIf { it.isJsonPrimitive }?.asString ?: "HTTP $status"
    }

    private val http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build()

    fun send(method: String, path: String, json: JsonObject): Response {
        val uri = URI.create(baseUrl.trimEnd('/') + path)
        val body = json.toString().toByteArray(Charsets.UTF_8)
        val ts = Instant.now().epochSecond
        val req = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(20))
            .header("Content-Type", "application/json")
            .header("X-CapyGov-Key-Id", key.keyId)
            .header("X-CapyGov-Timestamp", ts.toString())
            .header("X-CapyGov-Signature", Crypto.sign(key.privateKey, Crypto.requestSigningString(method, uri.rawPath, ts, body)))
            .method(method, HttpRequest.BodyPublishers.ofByteArray(body)).build()
        val r = http.send(req, HttpResponse.BodyHandlers.ofString())
        return Response(r.statusCode(), r.body())
    }
}

/** Причина відмови з договору або null, якщо вимоги виконано. */
enum class CheckFailure { PLAYTIME, ACCOUNT_AGE, NEVER_PLAYED }

/**
 * Обмін з API. Працює у власному потоці; недоступність API не впливає на голосування.
 * До закриття надсилається лише явка, ніколи не розподіл голосів.
 */
class SyncService(
    private val store: Store,
    private val api: ApiClient,
    private val key: Crypto.KeyMaterial,
    private val pluginVersion: String,
    private val check: (UUID, Requirements) -> CheckFailure?,
    private val info: (String) -> Unit,
    private val warn: (String) -> Unit,
) {
    private var checks = JsonArray()
    private val retries = mutableMapOf<String, Retry>()
    private val warned = mutableSetOf<String>()

    private class Retry(val attempt: Int, val at: Instant)

    /** true, якщо обмін вдався. */
    fun syncOnce(now: Instant = Instant.now()): Boolean {
        val r = api.send("POST", "/plugin/sync", request(now))
        if (r.status != 200) { warnOnce("sync", "Синхронізація не вдалася: ${r.error}"); return false }
        warned -= "sync"
        checks = JsonArray()
        val body = requireNotNull(r.json) { "некоректна відповідь API" }
        val skew = Duration.between(now, Instant.parse(body["serverTime"].asString)).abs()
        if (skew > Duration.ofMinutes(1)) warnOnce("clock", "Годинники плагіна й API розходяться на ${skew.toSeconds()} с")
        for (e in body.getAsJsonArray("elections")) {
            val o = e.asJsonObject
            // Зіпсовані дані одних виборів не мають зупиняти інші.
            runCatching { accept(o) }.onFailure { warnOnce("e:${o["id"]}", "${o["id"]}: налаштування не прийнято: ${it.message}") }
        }
        runChecks(body.getAsJsonArray("pendingChecks"))
        return true
    }

    private fun request(now: Instant) = JsonObject().apply {
        addProperty("seq", store.nextSeq())
        addProperty("pluginVersion", pluginVersion)
        add("elections", JsonArray().also { arr ->
            for (e in store.elections().filter { it.resultsStatus !in FINAL }.takeLast(20)) arr.add(JsonObject().apply {
                val id = e.config.id
                addProperty("id", id)
                addProperty("state", e.config.stateAt(now, e.cancelled).name)
                addProperty("configHash", e.config.hash)
                addProperty("voted", store.votedCount(id))
                if (e.snapshotDone) addProperty("eligible", store.eligibleCount(id))
                e.candidatesHash?.let { addProperty("candidatesHash", it) }
                addProperty("resultsPending", e.resultsStatus == SEALED)
            })
        })
        if (checks.size() > 0) add("checks", checks)
    }

    private fun accept(o: JsonObject) {
        val cfg = ElectionConfig.of(o.getAsJsonObject("config"))
        require(cfg.id == o["id"].asString && cfg.hash == o["configHash"].asString) { "configHash не збігається" }
        when (store.acceptElection(cfg)) {
            Store.Accept.NEW -> info("${cfg.id}: отримано налаштування «${cfg.title}»")
            Store.Accept.CONFLICT -> { warnOnce("c:${cfg.id}", "${cfg.id}: API надіслав інші налаштування, ніж уже прийнято. Ігнорую."); return }
            Store.Accept.SAME -> {}
        }
        if (o["cancelled"].asBoolean) {
            if (store.cancel(cfg.id, o["cancelReason"]?.asString ?: "без причини")) info("${cfg.id}: вибори скасовано")
            return
        }
        val list = o.getAsJsonArray("candidates")?.map { it.asJsonObject }?.map {
            Candidate(UUID.fromString(it["id"].asString), it["nickname"].asString, it["partyName"]?.asString)
        } ?: return
        val hash = o["candidatesHash"]?.asString ?: return
        when (store.acceptCandidates(cfg.id, list, hash)) {
            Store.Accept.NEW -> info("${cfg.id}: отримано остаточний список, кандидатів: ${list.size}")
            Store.Accept.CONFLICT -> warnOnce("l:${cfg.id}", "${cfg.id}: API надіслав інший список кандидатів, ніж уже прийнято. Ігнорую.")
            Store.Accept.SAME -> {}
        }
    }

    private fun runChecks(pending: JsonArray) {
        val known = store.elections().associateBy { it.config.id }
        for (p in pending) {
            val o = p.asJsonObject
            val req = known[o["electionId"].asString]?.config?.candidate ?: continue
            val failure = check(UUID.fromString(o["uuid"].asString), req)
            checks.add(JsonObject().apply {
                add("applicationId", o["applicationId"])
                addProperty("passed", failure == null)
                if (failure != null) addProperty("reason", failure.name)
            })
        }
    }

    /** Після закриття запечатує вибори й надсилає підписаний підсумок. Повторює зі зростаючою паузою. */
    fun sendResults(now: Instant = Instant.now()) {
        for (e in store.elections()) {
            val id = e.config.id
            if (e.resultsStatus in FINAL || e.candidatesHash == null || e.config.stateAt(now, e.cancelled) != ElectionState.CLOSED) continue
            if (store.candidates(id).isEmpty() || retries[id]?.at?.isAfter(now) == true) continue
            if (e.resultsStatus == null) store.setResultsStatus(id, SEALED) // після цього castVote не приймає голосів
            val r = runCatching { api.send("PUT", "/plugin/elections/$id/results", signedResults(e)) }
                .getOrElse { ApiClient.Response(0, """{"error":"${it.javaClass.simpleName}"}""") }
            val status = r.json?.get("status")?.takeIf { it.isJsonPrimitive }?.asString
            when {
                r.status == 200 && status in FINAL -> { store.setResultsStatus(id, status!!); retries -= id; info("$id: результати прийнято, статус $status") }
                r.status == 409 && r.error == "results_conflict" -> { store.setResultsStatus(id, CONFLICT); warn("$id: API вже має ІНШІ результати цих виборів") }
                else -> {
                    val n = (retries[id]?.attempt ?: 0) + 1
                    retries[id] = Retry(n, now.plusSeconds(minOf(30L shl minOf(n - 1, 6), 1800L)))
                    warn("$id: результати не надіслано (${r.error}), спроба $n. Повторю пізніше.")
                }
            }
        }
    }

    private fun signedResults(e: Store.StoredElection): JsonObject {
        val id = e.config.id
        val candidates = store.candidates(id)
        val ballots = store.ballots(id)
        val votes = ballots.groupingBy { it.candidateId }.eachCount()
        val results = JsonObject().apply {
            addProperty("electionId", id)
            addProperty("configHash", e.config.hash)
            addProperty("candidatesHash", e.candidatesHash)
            addProperty("pluginVersion", pluginVersion)
            addProperty("eligible", store.eligibleCount(id))
            add("candidates", JsonArray().also { a -> candidates.forEach { a.add(it.toJson()) } })
            add("tally", JsonArray().also { a ->
                candidates.forEach { c -> a.add(JsonObject().apply { addProperty("candidateId", c.id.toString()); addProperty("votes", votes[c.id] ?: 0) }) }
            })
            add("ballots", JsonArray().also { a ->
                ballots.forEach { b -> a.add(JsonObject().apply { addProperty("code", b.code); addProperty("candidateId", b.candidateId.toString()) }) }
            })
            add("voters", JsonArray().also { a -> store.voters(id).forEach { a.add(it.toString()) } })
        }
        return JsonObject().apply {
            add("results", results)
            addProperty("signature", Crypto.sign(key.privateKey, Crypto.resultsMessage(Jcs.canonicalize(results))))
            addProperty("keyId", key.keyId)
        }
    }

    private fun warnOnce(topic: String, message: String) { if (warned.add(topic)) warn(message) }

    companion object {
        const val SEALED = "SEALED"
        const val CONFLICT = "CONFLICT"
        val FINAL = setOf("PUBLISHED", "DISPUTED", CONFLICT)
    }
}
