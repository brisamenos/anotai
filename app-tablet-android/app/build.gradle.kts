plugins {
    id("com.android.application")
}

val numeroVersao: Int = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
// A chave que assina o app fica só nos segredos do GitHub (o repositório é público)
val chave: String? = System.getenv("MESA_KEYSTORE_FILE")

android {
    namespace = "com.estimafood.mesa"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.estimafood.mesa"
        minSdk = 21
        targetSdk = 34
        versionCode = numeroVersao
        versionName = "1.0.$numeroVersao"
    }

    signingConfigs {
        create("mesa") {
            if (chave != null) {
                storeFile = file(chave)
                storePassword = System.getenv("MESA_KEY_PASS")
                keyAlias = "estimafoodmesa"
                keyPassword = System.getenv("MESA_KEY_PASS")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (chave != null) signingConfigs.getByName("mesa") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

// Sem bibliotecas de fora: o app usa só o que já vem no Android
dependencies { }
