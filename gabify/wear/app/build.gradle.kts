plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.gabibbus.bibus"
    compileSdk = 36
    defaultConfig {
        // stesso nome e stessa firma dell'app del telefono: e' la condizione perche' i due si parlino
        applicationId = "com.gabibbus.bibus"
        minSdk = 30
        targetSdk = 36
        versionCode = 12005201
        versionName = "12.5.2"
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            // niente isShrinkResources: toglierebbe android_wear_capabilities, che legge solo il sistema
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
        // uguale a quella vera, con un finto telefono per le prove automatiche
        create("prova") {
            initWith(getByName("release"))
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += "release"
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    buildFeatures { compose = true; buildConfig = true }
    lint { checkReleaseBuilds = false }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.03.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.wear.compose:compose-foundation:1.6.0")
    implementation("androidx.wear:wear:1.3.0")
    implementation("androidx.wear:wear-input:1.1.0")
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    implementation("androidx.media3:media3-session:1.8.0")
    implementation("com.google.android.gms:play-services-wearable:19.0.0")
}
