# Security Policy

## Reporting a Vulnerability

Please do not open public GitHub issues for security vulnerabilities.

Instead, report vulnerabilities privately using **GitHub Security Advisories** ("Report a vulnerability" in the Security tab of this repository) or contact the repository maintainer directly.

Please include:
- A clear description of the issue and potential impact
- Steps to reproduce or a minimal proof of concept
- Affected file path, endpoint, or app version

## Scope

- Web app and Vercel API (`https://mr-capsules.vercel.app`)
- Android APK, PWA, and Tauri v2 desktop/iOS builds
- GitHub Actions CI/CD workflows

Note: The Supabase `anon` key bundled in client-side code is intentionally public and protected by Row-Level Security (RLS). Never report it as a secret leak unless an elevated (`service_role`) key or private credential is exposed.
