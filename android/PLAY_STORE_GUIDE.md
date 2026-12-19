# Google Play Store Publishing Guide

This project builds both a signed **APK** (`mr-capsules-latest.apk`) and a signed **Android App Bundle** (`mr-capsules-playstore.aab`) automatically in GitHub Actions (`.github/workflows/android-apk.yml`).

## 1. Prerequisites

- A **Google Play Console** developer account ($25 one-time registration fee).
- Verify your identity in Play Console (required for new developer accounts).
- For personal developer accounts created after Nov 2023, Google requires a **closed test** with at least 12 opted-in testers for 14 continuous days before granting production access.

## 2. Package & Signing Details

| Field | Value |
| :--- | :--- |
| Package name (`applicationId`) | `com.mrcapsules.app` |
| Minimum Android | API 24 (Android 7.0) |
| Target Android | API 35 (Android 15) |
| Signing scheme | APK Signature Scheme v2/v3 (v1 disabled) |
| Signing cert DN | `C=ID, O=Mr. Capsules Community, CN=Mr. Capsules` |
| Cert SHA-256 | `04de43d9a8ee3407cb40305a1a3a09be93addf660dad49541294bb033def9d36` |
| Permissions declared | `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS` *(no `REQUEST_INSTALL_PACKAGES`)* |

In Play Console, opt into **Play App Signing** and upload `mr-capsules-playstore.aab` (from the latest GitHub Actions run artifacts). Use the existing GitHub Actions keystore as your **upload key**.

> **Note:** On Google Play releases, keep `REQUEST_INSTALL_PACKAGES` removed (already enforced by the CI `aapt2 dump permissions` check). Users on Play Store receive updates through Play automatically.

## 3. Ready-to-Use Store Listing Metadata

- **App name (max 30 chars):** `Mr. Capsules`
- **Short description (max 80 chars):** `Interactive practice questions and study modules for medical students.`
- **Full description:**
  > Mr. Capsules is an open-source, non-profit study app providing interactive practice questions and lecture modules organized by semester and block.
  >
  > Features:
  > - Clean coverflow catalog organized by semester, block, and category
  > - Interactive HTML study modules loaded live without bloating app storage
  > - Collapsible reader top bar for distraction-free studying on any screen size
  > - Progress saved locally and synced to your account
  > - Background notifications when new or updated modules are published
  > - Guest preview mode so visitors can try modules right away
  >
  > Mr. Capsules is an independent student initiative and is not an official university service.
- **Category:** Education
- **Tags:** Medical, Education, Study
- **Contact email:** `muqorroben@gmail.com`
- **Website:** `https://mr-capsules.vercel.app`
- **Privacy Policy URL:** `https://mr-capsules.vercel.app/privacy`
- **Ads:** No ads (Wait: check if Klipy sponsored items are shown in your build; if enabled, declare accordingly in Play Console).

## 4. Required Store Graphics

Upload these in Play Console → **Main store listing**:

- **App icon:** 512×512 PNG (`assets/icons/icon-maskable-512.png`, opaque RGB).
- **Feature graphic:** 1024×500 PNG (export from `assets/banner.svg` at 1024×500 with solid `#DCF4A2` background).
- **Phone screenshots:** 2–8 screenshots (9:16 or 16:9, min 320 px, max 3840 px) — show coverflow, module viewer with collapsed top bar, and Settings.
- **Tablet screenshots (optional, recommended for iPad/Android tablet parity):** 7-inch and 10-inch screenshots.

## 5. Play Console Declarations

- **App access:** Provide a test email/password OR note that visitors can tap **TRY AS GUEST** (if guest mode is enabled).
- **Content rating:** Complete IARC questionnaire (Educational, no violence/gambling/user-generated public chat).
- **Target audience:** 18+ (university / medical students).
- **Data safety:**
  - *Email address / User ID:* Collected for account authentication and cloud progress sync (encrypted in transit via HTTPS).
  - *App interactions / Diagnostics:* Optional anonymous device/activity telemetry for platform security and reliability.
  - *Data deletion:* Provide an email contact or in-app deletion request path (required by Google Play Account Deletion policy for apps with accounts).
  - *No* location, contacts, photos, camera, microphone, SMS, or financial info collected.

## 6. Direct Sideload APK: Play Protect Appeal (Optional)

If users download the APK directly from GitHub Releases before Play Store approval and still see an "unrecognized app" prompt from Google Play Protect:

1. Download the latest signed APK from `https://github.com/alchemist4real/MR-CAPSULES/releases/tag/apk-latest`.
2. Submit Google's official Play Protect appeal form (`support.google.com/googleplay/android-developer/answer/2992033` → *Appeal a Play Protect warning*).
3. Provide package name `com.mrcapsules.app`, the APK SHA-256 from `version.json`, and certificate SHA-256 `04de43d9a8ee3407cb40305a1a3a09be93addf660dad49541294bb033def9d36`.
