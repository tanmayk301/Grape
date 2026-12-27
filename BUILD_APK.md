# Build VitiForce Signed Android APK

VitiForce uses `capacitor.config.json` and `.github/workflows/build-apk.yml` to build a properly signed, upgradable **Android `.apk`** in GitHub Actions.

## 1. Set your published app URL (single setting)

Because the app is not published yet, `capacitor.config.json` has one placeholder setting:

```json
"server": {
  "url": "https://REPLACE_WITH_PUBLISHED_URL",
  ...
}
```

Once you publish VitiForce in AI Studio / Cloud Run, copy your live `https://...` URL and paste it over `https://REPLACE_WITH_PUBLISHED_URL` inside **`capacitor.config.json`**. Commit that change before building. The build stops with an error while the placeholder is still there.

## 2. Create an Android signing key (do this once — keep it safe!)

Signing every APK with the **same key** lets phones upgrade VitiForce without uninstalling or losing offline records. Never commit the `.jks` file to GitHub.

Run this on your computer (requires Java JDK installed):

```bash
keytool -genkeypair -v \
  -keystore vitiforce-release.jks \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -alias vitiforce
```

Remember the **keystore password**, **alias** (`vitiforce`), and **key password**.

Convert the `.jks` file to a single-line base64 string:

- **macOS / Linux:**
  ```bash
  base64 -w 0 vitiforce-release.jks > vitiforce-keystore-b64.txt
  ```
  *(On macOS use `base64 -i vitiforce-release.jks | tr -d '\n' > vitiforce-keystore-b64.txt`.)*
- **Windows (PowerShell):**
  ```powershell
  [Convert]::ToBase64String([IO.File]::ReadAllBytes("vitiforce-release.jks")) | Out-File -NoNewline vitiforce-keystore-b64.txt
  ```

Store `vitiforce-release.jks` and the passwords in a safe backup (outside GitHub). Delete `vitiforce-keystore-b64.txt` after copying it into GitHub Secrets.

## 3. Add the 4 GitHub Secrets

Open your GitHub repository → **Settings → Secrets and variables → Actions → New repository secret**, and add:

| Secret Name | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Full single-line text from `vitiforce-keystore-b64.txt` |
| `ANDROID_KEYSTORE_PASSWORD` | Your keystore password |
| `ANDROID_KEY_ALIAS` | `vitiforce` (or the alias you chose) |
| `ANDROID_KEY_PASSWORD` | Your key password |

## 4. Build and download the APK

1. In GitHub, open **Actions → Build Signed Android APK → Run workflow**. The build runs only when you start it.
2. GitHub uses its pre-installed Android SDK (no `setup-android` download), runs `npm install` (no `--legacy-peer-deps`), increments `versionCode` automatically using the GitHub run number, injects Camera / Photos / GPS / Network permissions, signs `app-release.apk` with your key, and checks the signature.
3. Under **Artifacts**, download **`VitiForce-release-apk-v<number>`** and unzip `app-release.apk`.

## 5. Offline behavior & permissions

- **Camera, photo upload, GPS, and network permissions** are added automatically to `AndroidManifest.xml`.
- **Location** uses Google's location service through the `@capacitor/geolocation` plugin (added by the workflow and listed under `includePlugins` in `capacitor.config.json`). Older APKs without it fall back to the slower built-in location.
- While online once, the PWA service worker caches the app shell so reopening offline works and keeps staff signed in for up to **7 days**.
- Unsynced offline shifts, farmers, visits, expenses, and photos stay in **IndexedDB** on the phone and sync when network returns.
- If the app is launched without network before its first online load, Capacitor displays the bundled `offline.html` fallback screen with a **Try Again** button.
