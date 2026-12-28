import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    kotlin("jvm") version "2.3.0"
}

group = "net.capyland"
version = property("pluginVersion") as String

repositories {
    mavenCentral()
    maven("https://repo.purpurmc.org/snapshots")
}

val kotlinVersion = "2.3.0"
val sqliteVersion = "3.49.1.0" // та сама версія, що вбудована в Purpur 26.2

dependencies {
    compileOnly("org.purpurmc.purpur:purpur-api:${property("purpurApiVersion")}")
    // kotlin-stdlib не шейдиться: Paper завантажує його через `libraries` у plugin.yml
    compileOnly("org.jetbrains.kotlin:kotlin-stdlib:$kotlinVersion")

    testImplementation(kotlin("test"))
    testImplementation("org.junit.jupiter:junit-jupiter:5.13.4")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
    testImplementation("org.xerial:sqlite-jdbc:$sqliteVersion")
    testImplementation("com.google.code.gson:gson:2.13.1")
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_25) }
}
java {
    sourceCompatibility = JavaVersion.VERSION_25
    targetCompatibility = JavaVersion.VERSION_25
}

tasks.test {
    useJUnitPlatform()
    val vectors = rootProject.file("../test-vectors/vectors.json")
    inputs.file(vectors) // інакше Gradle не перезапустить тести після зміни векторів
    systemProperty("vectors", vectors.absolutePath)
}

tasks.processResources {
    val props = mapOf("version" to project.version, "kotlinVersion" to kotlinVersion)
    inputs.properties(props)
    filesMatching("plugin.yml") { expand(props) }
}

tasks.jar {
    archiveBaseName.set("capyland-elections")
}
