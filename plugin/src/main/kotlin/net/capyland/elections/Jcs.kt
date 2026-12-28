package net.capyland.elections

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive
import java.math.BigDecimal

/**
 * Канонічний JSON (RFC 8785) для підмножини з docs/protocol.md §1:
 * рядки, цілі числа (±2^53−1), bool, масиви, об'єкти. null і дробові числа заборонені.
 */
object Jcs {
    private val MAX_SAFE = BigDecimal(9007199254740991L)

    fun canonicalize(e: JsonElement): String = StringBuilder().also { write(e, it) }.toString()

    private fun write(e: JsonElement, out: StringBuilder) {
        when (e) {
            is JsonNull -> throw IllegalArgumentException("null заборонено в канонічному JSON")
            is JsonPrimitive -> when {
                e.isBoolean -> out.append(if (e.asBoolean) "true" else "false")
                e.isString -> writeString(e.asString, out)
                e.isNumber -> out.append(integer(e))
                else -> throw IllegalArgumentException("невідомий примітив")
            }
            is JsonArray -> {
                out.append('[')
                e.forEachIndexed { i, v -> if (i > 0) out.append(','); write(v, out) }
                out.append(']')
            }
            is JsonObject -> {
                out.append('{')
                // String.compareTo у Kotlin/Java порівнює UTF-16 code units — саме цього вимагає RFC 8785.
                e.keySet().sorted().forEachIndexed { i, k ->
                    if (i > 0) out.append(',')
                    writeString(k, out)
                    out.append(':')
                    write(e.get(k), out)
                }
                out.append('}')
            }
        }
    }

    private fun integer(p: JsonPrimitive): String {
        val d = BigDecimal(p.asString)
        require(d.signum() == 0 || d.stripTrailingZeros().scale() <= 0) { "лише цілі числа: ${p.asString}" }
        require(d.abs() <= MAX_SAFE) { "число поза ±2^53−1: ${p.asString}" }
        return d.toBigIntegerExact().toString()
    }

    /** Екранування як у JSON.stringify (ECMAScript, з well-formed обробкою одиноких сурогатів). */
    private fun writeString(s: String, out: StringBuilder) {
        out.append('"')
        var i = 0
        while (i < s.length) {
            val c = s[i]
            when {
                c == '"' -> out.append("\\\"")
                c == '\\' -> out.append("\\\\")
                c == '\b' -> out.append("\\b")
                c == '\u000C' -> out.append("\\f")
                c == '\n' -> out.append("\\n")
                c == '\r' -> out.append("\\r")
                c == '\t' -> out.append("\\t")
                c < ' ' -> hex(c, out)
                Character.isHighSurrogate(c) && i + 1 < s.length && Character.isLowSurrogate(s[i + 1]) -> {
                    out.append(c).append(s[i + 1]); i++
                }
                Character.isSurrogate(c) -> hex(c, out)
                else -> out.append(c)
            }
            i++
        }
        out.append('"')
    }

    private fun hex(c: Char, out: StringBuilder) {
        out.append("\\u").append(String.format("%04x", c.code))
    }
}
