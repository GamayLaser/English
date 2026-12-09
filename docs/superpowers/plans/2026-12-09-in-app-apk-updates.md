# In-app APK updates implementation plan

**Goal:** Add My → Check for updates, APK download and user-confirmed system installation, preserving offline files and learning records through future signed upgrades.

**Approved behavior:** The user accepts reinstalling the current temporary-signed app to transition. Future releases must keep the package ID and persistent signing identity, check compatibility before installation, and never ask the user to uninstall an incompatible update.

**Architecture:** A native Capacitor plugin reads installed version/signing identity, downloads only trusted HTTPS APKs into a separate update cache, verifies checksum/package/version/signing certificate, and launches Android's installer after explicit confirmation. A public release manifest and immutable APK files live on the existing website media storage. The UI reads that manifest and shows version, notes, progress and installation permission guidance.

**Constraints:** No website API keys may be read or used. No app-data, WebView-storage or offline-media cleanup. No unattended installation. New signing credentials stay in ignored protected local files and encrypted CI secrets, never Git or tool output. Existing untracked project documents stay excluded.

## Tasks

- [ ] Native plugin: version info, trusted download, compatibility checks, permission settings and install handoff; test shared rules and compile.
- [ ] Frontend: My menu and update page; metadata validation, statuses/progress and retry; test normal/error branches.
- [ ] Release: persistent signing, monotonic version codes, generated manifest from the built APK and atomic website publication.
- [ ] Verification: regression suite, build, APK metadata/signature checks, independent review, live release checks and install-over-existing preservation test where the CI environment permits.

## Release contract

Initial transition release: 1.2.0, versionCode 3, applicationId com.gamay.english. Future APKs use the same signing certificate and an increased versionCode. Same-version or incompatible packages are rejected before opening the installer. APK downloads and temporary files are isolated from files/offline-media and WebView storage.
