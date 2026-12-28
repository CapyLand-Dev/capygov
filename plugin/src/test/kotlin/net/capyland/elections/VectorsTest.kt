package net.capyland.elections

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.File
import java.util.HexFormat
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** Звіряє реалізацію плагіна з test-vectors/vectors.json (їх генерує scripts/gen-vectors.mjs). */
class VectorsTest {
    private val v: JsonObject = JsonParser.parseString(File(System.getProperty("vectors")).readText()).asJsonObject
    private val key = Crypto.privateKeyFromSeed(HexFormat.of().parseHex(v["key"].asJsonObject["seedHex"].asString))
    private val pub = Crypto.publicKeyFromRaw(
        java.util.Base64.getUrlDecoder().decode(v["key"].asJsonObject["publicKeyB64url"].asString)
    )

    @Test fun jcs() {
        for (c in v["jcs"].asJsonArray) {
            val o = c.asJsonObject
            assertEquals(o["canonical"].asString, Jcs.canonicalize(o["input"]))
        }
    }

    @Test fun jcsRejectsNullAndFloats() {
        assertFailsWith<IllegalArgumentException> { Jcs.canonicalize(JsonParser.parseString("""{"a":null}""")) }
        assertFailsWith<IllegalArgumentException> { Jcs.canonicalize(JsonParser.parseString("""{"a":1.5}""")) }
        assertFailsWith<IllegalArgumentException> { Jcs.canonicalize(JsonParser.parseString("""{"a":9007199254740992}""")) }
    }

    @Test fun configHash() {
        val c = v["configHash"].asJsonObject
        assertEquals(c["canonical"].asString, Jcs.canonicalize(c["config"]))
        assertEquals(c["configHash"].asString, Crypto.sha256Hex(Jcs.canonicalize(c["config"])))
    }

    @Test fun keyId() {
        assertEquals(v["key"].asJsonObject["keyId"].asString, Crypto.keyId(Crypto.rawPublicKey(pub)))
    }

    @Test fun requestSignature() {
        val r = v["request"].asJsonObject
        val s = Crypto.requestSigningString(
            r["method"].asString, r["path"].asString, r["timestamp"].asLong, r["body"].asString.toByteArray()
        )
        assertEquals(r["signingString"].asString, s)
        assertEquals(r["signature"].asString, Crypto.sign(key, s)) // Ed25519 детермінований
        assertEquals(r["emptyBodyHash"].asString, Crypto.sha256Hex(ByteArray(0)))
    }

    @Test fun resultsSignature() {
        val r = v["results"].asJsonObject
        val msg = Crypto.resultsMessage(Jcs.canonicalize(r["results"]))
        assertEquals(r["message"].asString, msg)
        assertEquals(r["signature"].asString, Crypto.sign(key, msg))
        assertTrue(Crypto.verify(pub, msg, r["signature"].asString))
    }
}
