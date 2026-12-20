plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val ciVersionCode = System.getenv("ANDROID_VERSION_CODE")?.toIntOrNull() ?: 100
val ciVersionName = System.getenv("ANDROID_VERSION_NAME")?.takeIf { it.isNotBlank() } ?: "1.0.0"

val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
val keystorePass = System.getenv("ANDROID_KEYSTORE_PASS")
val keyAliasEnv = System.getenv("ANDROID_KEY_ALIAS")
val keyPassEnv = System.getenv("ANDROID_KEY_PASS")
val hasReleaseKeystore = !keystorePath.isNullOrBlank() &&
    !keystorePass.isNullOrBlank() &&
    !keyAliasEnv.isNullOrBlank() &&
    !keyPassEnv.isNullOrBlank() &&
    file(keystorePath).exists()

android {
    namespace = "com.mrcapsules.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.mrcapsules.app"
        minSdk = 24
        targetSdk = 35
        versionCode = ciVersionCode
        versionName = ciVersionName

        buildConfigField("String", "APP_URL", "\"https://mr-capsules.vercel.app/\"")
        buildConfigField("String", "APP_ORIGIN", "\"https://mr-capsules.vercel.app\"")
        buildConfigField("String", "CONTENT_ATOM_URL", "\"https://github.com/alchemist4real/MR-CAPSULES-CONTENT/commits/main.atom\"")
        buildConfigField("String", "WEB_ATOM_URL", "\"https://github.com/alchemist4real/MR-CAPSULES/commits/main.atom\"")
        buildConfigField("String", "APK_VERSION_URL", "\"https://github.com/alchemist4real/MR-CAPSULES/releases/download/apk-latest/version.json\"")
        buildConfigField("String", "RELEASES_PAGE_URL", "\"https://github.com/alchemist4real/MR-CAPSULES/releases/tag/apk-latest\"")
        buildConfigField("String", "ALLOWED_RELEASE_PREFIX", "\"https://github.com/alchemist4real/MR-CAPSULES/releases/\"")
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                storeFile = file(keystorePath!!)
                storePassword = keystorePass
                keyAlias = keyAliasEnv
                keyPassword = keyPassEnv
                storeType = if (keystorePath.endsWith(".p12", ignoreCase = true) || keystorePath.endsWith(".pfx", ignoreCase = true)) "PKCS12" else "JKS"
                // minSdk 24 supports APK Signature Scheme v2/v3; disable legacy v1 JAR signing
                enableV1Signing = false
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        getByName("debug") {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
        getByName("release") {
            isMinifyEnabled = false
            isShrinkResources = false
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "META-INF/DEPENDENCIES"
            )
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.google.android.material:material:1.12.0")
}
