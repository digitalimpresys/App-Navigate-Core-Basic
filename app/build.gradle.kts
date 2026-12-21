plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "it.tecnoproget.navigatecorebasic"
    compileSdk = 36

    defaultConfig {
        // Provvisorio: una volta pubblicata su Google Play l'applicationId non si può più cambiare.
        applicationId = "it.tecnoproget.navigatecorebasic"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlin { jvmToolchain(17) }
    // La grafica web non va compressa due volte né ottimizzata.
    androidResources { noCompress += listOf("json", "js", "css", "html") }
}

dependencies {
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.webkit:webkit:1.14.0")
}
