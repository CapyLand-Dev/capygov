package net.capyland.elections

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermissions
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import java.util.HexFormat

object Crypto {
    private val HEX = HexFormat.of()
    private val B64URL = Base64.getUrlEncoder().withoutPadding()
    private val PKCS8_ED25519_PREFIX = HEX.parseHex("302e020100300506032b657004220420")
    private val X509_ED25519_PREFIX = HEX.parseHex("302a300506032b6570032100")

    fun sha256(data: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(data)
    fun sha256Hex(data: ByteArray): String = HEX.formatHex(sha256(data))
    fun sha256Hex(s: String): String = sha256Hex(s.toByteArray(Charsets.UTF_8))
    fun b64url(data: ByteArray): String = B64URL.encodeToString(data)

    fun privateKeyFromSeed(seed: ByteArray): PrivateKey {
        require(seed.size == 32)
        return KeyFactory.getInstance("Ed25519").generatePrivate(PKCS8EncodedKeySpec(PKCS8_ED25519_PREFIX + seed))
    }

    fun publicKeyFromRaw(raw: ByteArray): PublicKey =
        KeyFactory.getInstance("Ed25519").generatePublic(X509EncodedKeySpec(X509_ED25519_PREFIX + raw))

    /** Сирі 32 байти публічного ключа (кінець X.509-кодування). */
    fun rawPublicKey(pub: PublicKey): ByteArray = pub.encoded.copyOfRange(pub.encoded.size - 32, pub.encoded.size)

    fun keyId(rawPublic: ByteArray): String = sha256Hex(rawPublic).substring(0, 16)

    fun sign(key: PrivateKey, message: String): String {
        val s = Signature.getInstance("Ed25519")
        s.initSign(key)
        s.update(message.toByteArray(Charsets.UTF_8))
        return b64url(s.sign())
    }

    fun verify(key: PublicKey, message: String, signatureB64url: String): Boolean {
        val s = Signature.getInstance("Ed25519")
        s.initVerify(key)
        s.update(message.toByteArray(Charsets.UTF_8))
        return s.verify(Base64.getUrlDecoder().decode(signatureB64url))
    }

    /** docs/protocol.md §3 */
    fun requestSigningString(method: String, path: String, timestamp: Long, body: ByteArray): String =
        listOf("CAPYGOV-REQ-V1", method.uppercase(), path, timestamp.toString(), sha256Hex(body)).joinToString("\n")

    /** docs/protocol.md §5 */
    fun resultsMessage(canonicalResults: String): String = "CAPYGOV-RESULTS-V1\n$canonicalResults"

    class KeyMaterial(val privateKey: PrivateKey, val rawPublic: ByteArray) {
        val keyId: String = keyId(rawPublic)
        val publicB64url: String = b64url(rawPublic)
    }

    /**
     * Завантажує ключ (PKCS#8, base64 одним рядком) або створює новий з правами 600.
     * Публічний ключ зберігається поруч (`.pub`), бо JDK не виводить його з приватного.
     */
    fun loadOrCreate(path: Path): KeyMaterial {
        val pubPath = path.resolveSibling(path.fileName.toString() + ".pub")
        if (Files.exists(path) && Files.exists(pubPath)) {
            val priv = KeyFactory.getInstance("Ed25519")
                .generatePrivate(PKCS8EncodedKeySpec(Base64.getDecoder().decode(Files.readString(path).trim())))
            val raw = Base64.getUrlDecoder().decode(Files.readString(pubPath).trim())
            return KeyMaterial(priv, raw)
        }
        require(!Files.exists(path)) { "є $path, але немає $pubPath — відновіть .pub або видаліть обидва файли" }
        Files.createDirectories(path.parent)
        val kp = KeyPairGenerator.getInstance("Ed25519").apply { initialize(255, SecureRandom()) }.generateKeyPair()
        val raw = rawPublicKey(kp.public)
        Files.writeString(path, Base64.getEncoder().encodeToString(kp.private.encoded) + "\n")
        runCatching { Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("rw-------")) }
        Files.writeString(pubPath, b64url(raw) + "\n")
        return KeyMaterial(kp.private, raw)
    }
}
