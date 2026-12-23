# Build VitiForce Android APK

This project includes `capacitor.config.json` and a GitHub Actions workflow (`.github/workflows/build-apk.yml`) so you can build an installable **VitiForce `.apk`** either on your own computer or automatically on GitHub.

> **Important:** Because VitiForce has a backend server (for login, database storage, and Google Sheets sync), `capacitor.config.json` points `server.url` to your live hosted HTTPS app URL (`https://ais-pre-bwm36oppn3337je5arbyqa-946307422944.asia-southeast1.run.app`). If you later deploy your app to another URL, update `server.url` in `capacitor.config.json` before building the APK.

## Option 1: Compile on your computer (Android Studio)

Prerequisites: **Node.js 20+**, **Java 17/21**, and **Android Studio**.

1. Unzip the downloaded project folder and open a terminal inside it.
2. Install web packages and build the app:
   ```bash
   npm install --legacy-peer-deps
   npm run build
   ```
3. Install Capacitor and generate the Android project:
   ```bash
   npm install --no-save @capacitor/core@6 @capacitor/cli@6 @capacitor/android@6
   npx cap add android
   npx cap sync android
   ```
4. Add permissions inside `android/app/src/main/AndroidManifest.xml` (right above `<application`):
   ```xml
   <uses-permission android:name="android.permission.INTERNET" />
   <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
   <uses-permission android:name="android.permission.CAMERA" />
   <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
   <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
   <uses-feature android:name="android.hardware.camera" android:required="false" />
   ```
5. Build the APK:
   - **With Android Studio:** Run `npx cap open android`, wait for Gradle sync to finish, then click **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
   - **With Command Line:** Run:
     ```bash
     cd android
     ./gradlew assembleDebug
     ```
     (On Windows use `gradlew.bat assembleDebug`.)
6. Find your installable APK at:
   ```
   android/app/build/outputs/apk/debug/app-debug.apk
   ```

## Option 2: Build automatically in GitHub (No Android Studio needed)

1. Push this repository to GitHub (or use the **GitHub** button in AI Studio).
2. Open your repo on **github.com → Actions** tab.
3. Click the latest **Build Android APK** run (or click **Run workflow**).
4. Under **Artifacts**, download **`VitiForce-debug-apk`** and unzip to get `app-debug.apk`.

## Installing on Android Phones

1. Send `app-debug.apk` to the phone (WhatsApp, Google Drive, or USB).
2. Tap the APK file and allow **"Install unknown apps"** when prompted.
3. Tap **Install** and open **VitiForce**.
