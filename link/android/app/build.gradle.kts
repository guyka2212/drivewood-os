plugins {
    id("com.android.application")
}

// Account server address. A test server can be set with -PdrivewoodApi=http://...;
// plain http is only allowed in such a build.
val apiUrl = (findProperty("drivewoodApi") as String?) ?: ""

android {
    namespace = "org.drivewood.link"
    compileSdk = 37
    defaultConfig {
        applicationId = "org.drivewood.link"
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "API_URL", "\"$apiUrl\"")
        manifestPlaceholders["cleartext"] = apiUrl.startsWith("http://").toString()
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
