# Mr. Capsules Android APK

Lightweight native Android shell (`com.mrcapsules.app`) for **https://mr-capsules.vercel.app**.

- **Minimal permissions (Play Store compliant):** Only `INTERNET`, `ACCESS_NETWORK_STATE`, and `POST_NOTIFICATIONS`. No `REQUEST_INSTALL_PACKAGES`, no in-app APK sideloader, no `FileProvider`, `allowBackup="false"`, and cleartext traffic disabled.
- **No content bundled:** Zero files from `MR-CAPSULES-CONTENT` are packaged in the APK. Modules and covers load live from Vercel and the CDN.
- **Automatic web app updates:** Checks `MR-CAPSULES/commits/main.atom` on launch/resume/background; clears HTTP disk cache (preserving Supabase login and local progress) and reloads automatically when not inside an active module.
- **Release update notifications:** Checks GitHub Release `apk-latest/version.json` and opens the official GitHub Releases page in the browser when a newer shell version is published (no self-installing dropper behavior).
- **Content update notifications:** `WorkManager` polls `MR-CAPSULES-CONTENT/commits/main.atom` every 15 minutes (unauthenticated, no GitHub API rate limit) and sends a notification on the **Content Updates** channel whenever a commit adds or modifies a module. Tapping the notification refreshes the catalog immediately.
- **Launcher shortcuts:** Long-press the app icon for **Check Updates** or **Reload App**.

## Automated CI Builds

Every push to `main` touching `android/**` or `.github/workflows/android-apk.yml` (or a manual `workflow_dispatch` run) builds a v2/v3-signed release APK on GitHub Actions, audits permissions via `aapt2 dump permissions`, and publishes it to the `apk-latest` release alongside `version.json`.

Required GitHub Actions secrets for consistent signing:

- `ANDROID_KEYSTORE_B64` — Base64-encoded PKCS12/JKS keystore
- `ANDROID_KEYSTORE_PASS` — Keystore password
- `ANDROID_KEY_ALIAS` — Signing key alias
- `ANDROID_KEY_PASS` — Key password

## Play Protect Note

Removing `REQUEST_INSTALL_PACKAGES` and in-app APK downloading eliminates the primary malware/dropper heuristics that trigger Play Protect blocks. For zero "unknown developer" prompts on end users' phones, either distribute via **Google Play Console** (AAB) or submit the signed APK/certificate to the Google Play Protect appeal form.
