# Mr. Capsules Android APK

Lightweight native Android shell (`com.mrcapsules.app`) for **https://mr-capsules.vercel.app**.

- **No content bundled:** Zero files from `MR-CAPSULES-CONTENT` are packaged in the APK. Modules and covers load live from Vercel and the CDN.
- **Auto-updating web app:** Checks `MR-CAPSULES/commits/main.atom` on launch/resume/background; clears HTTP disk cache (preserving Supabase login and local progress) and reloads automatically when not inside an active module.
- **Auto-updating APK:** Checks GitHub Release `apk-latest/version.json`, verifies SHA-256 checksum, and installs in-place with the same signing keystore.
- **Content update notifications:** `WorkManager` polls `MR-CAPSULES-CONTENT/commits/main.atom` every 15 minutes (unauthenticated, no GitHub API rate limit) and sends a notification on the **Content Updates** channel whenever a commit adds or modifies a module. Tapping the notification refreshes the catalog immediately.
- **Launcher shortcuts:** Long-press the app icon for **Check Updates** or **Reload App**.

## Automated CI Builds

Every push to `main` touching `android/**` or `.github/workflows/android-apk.yml` (or a manual `workflow_dispatch` run) builds a signed release APK on GitHub Actions and publishes it to the `apk-latest` release alongside `version.json`.

Required GitHub Actions secrets for consistent in-place upgrades:

- `ANDROID_KEYSTORE_B64` — Base64-encoded PKCS12/JKS keystore
- `ANDROID_KEYSTORE_PASS` — Keystore password
- `ANDROID_KEY_ALIAS` — Signing key alias
- `ANDROID_KEY_PASS` — Key password

## Local Build (Optional)

Requires JDK 17, Android SDK 35, and Gradle 8.10.2+:

```bash
cd android
gradle assembleRelease
```

Without signing env vars, `assembleRelease` falls back to the debug keystore for local testing.
