# Marketplace — distraction-free Facebook Marketplace browser

A purpose-built Android app (Expo + React Native WebView) that shows only Facebook
Marketplace, hiding the surrounding Facebook chrome (nav, install/login nags, ads)
while keeping browse, search, listing, messaging, and sell flows working.

## Run & Operate

- `pnpm --filter @workspace/marketplace run dev` — run the Expo dev server for the app
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- Build the Android APK (from `artifacts/marketplace`):
  - `npx eas-cli login` — one-time Expo login
  - `npx eas-cli build -p android --profile preview` — cloud build, outputs an APK

## Stack

- Expo SDK 54, React Native 0.81, expo-router
- react-native-webview (Android system WebView) for the embedded browser
- TypeScript, pnpm workspaces (monorepo)
- EAS Build for Android APK/AAB

## Where things live

- `artifacts/marketplace/app/(tabs)/index.tsx` — the whole app: the WebView plus the
  injected `HIDE_NAV_JS` chrome-hiding logic (nav row, install/login nags, sponsored/
  ad cards). This is the single source of truth for behavior.
- `artifacts/marketplace/app.json` — Expo config: name, `com.personal.marketplace`
  package id, version, icons/splash.
- `artifacts/marketplace/eas.json` — EAS build profiles (`preview` → apk,
  `production` → app-bundle).
- The monorepo also contains `artifacts/api-server` and `artifacts/mockup-sandbox`
  from the template; the Marketplace app is the actual product.

## Architecture decisions

- Marketplace is rendered inside a WebView rather than reimplemented natively — the
  goal is a focused browser, not a full client.
- Facebook chrome is hidden via injected JS + a `MutationObserver` using text/structure
  heuristics, not fixed selectors, because Facebook's WebBloks markup shifts often.
- Ad cards are matched by their leaf label text ("Ad" / "Sponsored" / "Promoted"),
  walking up to the card boundary, with a KEEP_RX allowlist veto to avoid hiding real
  listings.
- Off-site navigation is intercepted and opened in the system browser to keep the app
  Marketplace-only.

## Gotchas

- Facebook changes its DOM frequently; when chrome/ads reappear, update the heuristics
  in `index.tsx` and rebuild the APK. This is expected, not a one-time fix.
- The ad label on mobile Marketplace is the literal text **"Ad"** (not "Sponsored") —
  this is why keyword probes for "sponsored" returned nothing.
- Bottom-anchored fixed elements are intentionally NOT blindly hidden — they include
  essential CTAs (Send in messaging, Publish/Next in the Sell flow).

## Product

Personal-use, distraction-free Facebook Marketplace browser for Android. Unofficial;
not affiliated with Meta/Facebook. See `README.md` and its Disclaimer section.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Pointers

- See the `pnpm-workspace` skill for workspace structure and dependency catalog details.
