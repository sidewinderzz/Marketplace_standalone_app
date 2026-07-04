# Marketplace — a distraction-free Facebook Marketplace browser

A purpose-built Android app that shows you **only** Facebook Marketplace. It wraps
Marketplace in a native WebView and strips away the surrounding Facebook chrome —
the icon nav bar, "install the app" nags, login/signup walls, and sponsored/ad
cards in the feed — so you get a clean, focused buy-and-sell experience.

It is a personal-use tool for people who want to browse, search, message, and sell
on Marketplace without the rest of Facebook getting in the way.

> **Unofficial project.** Not affiliated with, endorsed by, or connected to Meta or
> Facebook. See [Disclaimer](#disclaimer) below.

## Features

- **Marketplace only** — opens straight to `facebook.com/marketplace`; off-site links
  open in your system browser instead of navigating away inside the app.
- **Facebook chrome hidden** — the top icon-nav row is hidden while the Marketplace
  header stays put.
- **No install/login nags** — "open in app", "install the Facebook app", and
  login/signup interstitials are removed.
- **Ad/sponsored cards removed** — sponsored listings (labeled "Ad", "Sponsored", or
  "Promoted") are hidden from the feed.
- **Core flows kept intact** — browsing, search, viewing a listing, messaging a
  seller, and posting an item all keep working.
- **Native Android back button** support and pull-to-reconnect on network errors.
- **Persistent login** — you sign in once inside the app; the session is stored in
  the app's private WebView storage.

## How it works

The app renders Marketplace inside `react-native-webview` (which on Android uses the
system WebView — the same Chrome-based engine Chrome uses). A small injected
JavaScript layer runs a `MutationObserver` that hides Facebook chrome using a set of
text- and structure-based heuristics. There is no scraping or data collection — it
only hides DOM elements locally on your device.

> **Maintenance caveat:** Facebook changes its markup frequently. When it does, the
> hiding heuristics can stop matching and chrome (nav, nags, ads) may reappear. Fixing
> it means updating the heuristics in `artifacts/marketplace/app/(tabs)/index.tsx` and
> rebuilding the APK. This is expected for any app of this kind.

## Tech stack

- **Expo** (SDK 54) + **React Native** 0.81
- **expo-router** for navigation
- **react-native-webview** for the embedded browser
- **TypeScript**
- **pnpm** workspaces (monorepo)
- **EAS Build** for producing the Android APK/AAB

## Project layout

This is a pnpm monorepo. The app you care about lives in `artifacts/marketplace`.

```
.
├── artifacts/
│   └── marketplace/            # the Android app (Expo + React Native)
│       ├── app/(tabs)/index.tsx  # WebView + chrome-hiding logic (main file)
│       ├── app.json              # Expo config (name, package id, icons)
│       └── eas.json              # EAS build profiles (apk / app-bundle)
├── package.json                # workspace root
└── pnpm-workspace.yaml         # workspace + dependency catalog
```

## Local development

Requirements: [Node.js](https://nodejs.org) and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm --filter @workspace/marketplace run dev
```

This starts the Expo dev server. Open the app in
[Expo Go](https://expo.dev/go) on an Android device, or in an emulator, by scanning
the QR code / following the printed URL.

## Building the Android APK

Builds run on [EAS Build](https://docs.expo.dev/build/introduction/) (Expo's cloud
build service). You need a free Expo account.

```bash
cd artifacts/marketplace

# one-time: log into your Expo account
npx eas-cli login

# build an installable APK (preview profile)
npx eas-cli build -p android --profile preview
```

First build may ask a couple of one-time questions:

- *Generate a new Android Keystore?* → **Yes** (EAS manages signing for you)
- *Create the project on EAS?* → **Yes**

The build runs in the cloud (~15–25 min) and prints a download URL when finished.
Open that URL on your phone, download the APK, and install it (Android will warn about
installing from an "unknown source" — allow it for your browser/file manager).

To produce a Play Store bundle instead of an APK, use the `production` profile, which
outputs an `.aab`:

```bash
npx eas-cli build -p android --profile production
```

When you rebuild after making changes, bump `version` (and Android `versionCode`) in
`artifacts/marketplace/app.json` so Android recognizes it as an update.

## Configuration

Key settings live in `artifacts/marketplace/app.json`:

- `expo.name` — display name
- `expo.android.package` — Android application id (currently `com.personal.marketplace`)
- `expo.version` — user-facing version string
- app icon / splash under `assets/images/`

Build profiles live in `artifacts/marketplace/eas.json`.

## Disclaimer

This is an **unofficial, personal-use** application. It is **not** affiliated with,
authorized by, endorsed by, or in any way officially connected to Meta Platforms,
Inc., Facebook, or any of its subsidiaries or affiliates. "Facebook" and
"Marketplace" are trademarks of their respective owners.

The app does not collect, store, or transmit your data anywhere. It only hides
on-page elements locally within the WebView on your own device.

Use of Facebook is governed by Facebook's Terms of Service. Modifying how Facebook's
pages are displayed may not be permitted by those terms. **You are solely responsible
for ensuring your use complies with Facebook's Terms of Service and all applicable
laws.** This software is provided for personal, educational purposes with no warranty
of any kind.

## License

Released under the [MIT License](LICENSE).
