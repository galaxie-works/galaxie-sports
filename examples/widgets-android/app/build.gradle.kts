import java.util.Properties

plugins { id("com.android.application") version "9.2.1" }

// chave publicável e ids dos widgets: galaxie.properties (fora do git) ou -Pgalaxie.key=... na linha de comando
val local = Properties().apply {
    val file = rootProject.file("galaxie.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
fun config(name: String, default: String = "") =
    (findProperty("galaxie.$name") as String?) ?: local.getProperty(name) ?: default
fun quoted(value: String) = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

android {
    namespace = "com.galaxiesports.widgets"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.galaxiesports.widgets"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "BASE_URL", quoted(config("url", "https://platform.galaxiesports.com")))
        buildConfigField("String", "KEY", quoted(config("key")))
        buildConfigField("String", "WIDGETS", quoted(config("widgets")))
    }
    buildFeatures { buildConfig = true }
}
