package net.capyland.elections

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.time.Duration
import java.time.Instant
import java.util.UUID

data class Requirements(val minPlaytimeHours: Int, val minAccountAgeDays: Int)

data class Station(val id: String, val name: String, val world: String, val x: Int, val y: Int, val z: Int, val radius: Int)

enum class ElectionState { SCHEDULED, REGISTRATION, CAMPAIGN, VOTING, CLOSED, CANCELLED }

/** Налаштування виборів з API. `raw` — саме те, від чого рахується configHash. */
class ElectionConfig private constructor(val raw: JsonObject) {
    val id: String = raw.str("electionId")
    val title: String = raw.str("title")
    val office: String = raw.str("office")
    val registrationStartsAt: Instant = raw.time("registrationStartsAt")
    val registrationEndsAt: Instant = raw.time("registrationEndsAt")
    val candidatesFinalAt: Instant = raw.time("candidatesFinalAt")
    val votingStartsAt: Instant = raw.time("votingStartsAt")
    val votingEndsAt: Instant = raw.time("votingEndsAt")
    val voter: Requirements = raw.req("voter")
    val candidate: Requirements = raw.req("candidate")
    val stations: List<Station> = raw.getAsJsonArray("stations").map {
        val s = it.asJsonObject
        Station(s.str("id"), s.str("name"), s.str("world"), s.int("x"), s.int("y"), s.int("z"), s.int("radius"))
    }
    private val texts = raw.getAsJsonObject("texts")
    val menuTitle: String = texts.str("menuTitle")
    val confirmTitle: String = texts.str("confirmTitle")
    val intro: String? = texts.get("intro")?.asString

    val hash: String = Crypto.sha256Hex(Jcs.canonicalize(raw))

    init {
        require(ID_RE.matches(id)) { "некоректний electionId" }
        require(registrationStartsAt < registrationEndsAt && registrationEndsAt < candidatesFinalAt && votingStartsAt < votingEndsAt) {
            "некоректний порядок дат"
        }
        require(votingStartsAt >= registrationEndsAt.plus(Duration.ofDays(7))) { "між реєстрацією та голосуванням має бути щонайменше 7 діб" }
        require(votingStartsAt >= candidatesFinalAt.plus(Duration.ofHours(24))) { "список кандидатів фіксується щонайменше за 24 години до голосування" }
        require(stations.isNotEmpty()) { "немає дільниць" }
        require(raw.str("winRule") == "PLURALITY") { "невідоме правило перемоги" }
    }

    fun stateAt(now: Instant, cancelled: Boolean): ElectionState = when {
        cancelled -> ElectionState.CANCELLED
        now < registrationStartsAt -> ElectionState.SCHEDULED
        now < registrationEndsAt -> ElectionState.REGISTRATION
        now < votingStartsAt -> ElectionState.CAMPAIGN
        now < votingEndsAt -> ElectionState.VOTING
        else -> ElectionState.CLOSED
    }

    companion object {
        val ID_RE = Regex("^[a-z0-9][a-z0-9-]{2,63}$")
        fun parse(json: String): ElectionConfig = ElectionConfig(JsonParser.parseString(json).asJsonObject)
        fun of(obj: JsonObject): ElectionConfig = ElectionConfig(obj.deepCopy())

        private fun JsonObject.str(k: String): String = requireNotNull(get(k)) { "немає поля $k" }.asString
        private fun JsonObject.int(k: String): Int = requireNotNull(get(k)) { "немає поля $k" }.asInt
        private fun JsonObject.time(k: String): Instant {
            val s = str(k)
            require(TIME_RE.matches(s)) { "час $k має бути UTC з точністю до секунди" }
            return Instant.parse(s)
        }
        private fun JsonObject.req(k: String): Requirements = getAsJsonObject(k).let {
            Requirements(it.int("minPlaytimeHours"), it.int("minAccountAgeDays"))
        }
        private val TIME_RE = Regex("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$")
    }
}

/** Рядок остаточного списку. `partyName` є лише на виборах партій. */
data class Candidate(val id: UUID, val nickname: String, val partyName: String? = null) {
    fun toJson() = JsonObject().also {
        it.addProperty("id", id.toString())
        it.addProperty("nickname", nickname)
        if (partyName != null) it.addProperty("partyName", partyName)
    }

    companion object {
        /** docs/protocol.md §2 */
        fun listHash(list: List<Candidate>): String {
            val arr = JsonArray()
            list.sortedBy { it.id.toString() }.forEach { arr.add(it.toJson()) }
            return Crypto.sha256Hex(Jcs.canonicalize(arr))
        }
    }
}

/** Код бюлетеня: docs/protocol.md §7 */
object BallotCode {
    private const val ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    val PLAYER_PART = Regex("^[A-Z0-9]{3,12}$")

    fun normalizePlayerPart(input: String?): String? =
        input?.trim()?.uppercase()?.takeIf { PLAYER_PART.matches(it) }

    fun randomPart(rnd: java.security.SecureRandom): String {
        var bits = ByteArray(5).also { rnd.nextBytes(it) }.fold(0L) { acc, b -> (acc shl 8) or (b.toLong() and 0xFF) }
        val sb = StringBuilder()
        repeat(8) { sb.append(ALPHABET[(bits and 31).toInt()]); bits = bits shr 5 }
        return sb.toString()
    }
}
