# Immigration Travel Agency – Mobile Platform

> React Native app for end-to-end immigration and travel services. Built with **Expo SDK 54**, **TypeScript**, and **React 19** — real-time chat, document management, and Stripe payments.

<p align="center">
  <img src="assets/images/banners/mpe_1.jpeg" height="180" alt="mpe_1" /> <img src="assets/images/banners/mpe_2.jpeg" height="180" alt="mpe_2" /> <img src="assets/images/banners/mpe_3.jpeg" height="180" alt="mpe_3" /> <img src="assets/images/banners/mpe_5.jpeg" height="180" alt="mpe_5" /> <img src="assets/images/banners/mpe_8.jpeg" height="180" alt="mpe_8" /> <img src="assets/images/banners/mpe_9.jpeg" height="180" alt="mpe_9" />
</p>

[![React Native](https://img.shields.io/badge/React%20Native-0.81-blue?logo=react)](https://reactnative.dev/)
[![Expo](https://img.shields.io/badge/Expo-SDK%2054-000020?logo=expo)](https://expo.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue?logo=typescript)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19.0-61DAFB?logo=react)](https://react.dev/)

---

## Overview

Production-ready mobile app for immigration and travel workflows: case tracking, document hub with offline support, real-time chat (Firebase), FCM push notifications, Stripe payments, and full i18n (EN/FR) with light/dark theme.

---

## Technical Highlights

- **Expo SDK 54** with React Native 0.81 (New Architecture)
- **TypeScript** (strict) and **React 19**
- **Firebase** Auth & Realtime Database for chat and presence
- **Stripe** React Native SDK for payments
- **i18next** for EN/FR and light/dark theme
- **TanStack Query v5** for server state
- **Expo Router 6** file-based navigation

---

## Architecture Patterns

- **File-based routing** — `app/` as the single source of truth for screens (tabs, auth, documents, legal)
- **Domain stores** — Zustand for auth, cases, documents
- **Layered lib** — `lib/` for services, hooks, API (Axios), and shared utils
- **Reusable UI** — `components/` and `styles/` for theme and design system

---

## Key Capabilities

| Area | Capability |
|------|------------|
| Cases | Case tracking and management |
| Documents | Document hub with offline support |
| Chat | Real-time chat (Firebase) and FCM push |
| Payments | Stripe integration |
| i18n & UI | Full EN/FR and light/dark theme |

---

## Tech Stack

| Layer | Choice |
|-------|--------|
| Framework | React Native 0.81 + Expo SDK 54 (New Architecture) |
| Language | TypeScript (strict) |
| Navigation | Expo Router 6 (file-based) |
| State | Zustand (domain stores) |
| Data | TanStack Query v5, Firebase Auth & Realtime DB |
| Payments | Stripe React Native SDK |
| i18n | i18next |

---

## Project Structure

```
app/              # Expo Router screens (tabs, auth, documents, legal)
stores/           # Zustand (auth, cases, documents)
lib/              # services, hooks, api (Axios), utils
components/       # Reusable UI
styles/           # Theme & design system
```

---

## Quick Start

**Prerequisites:** Node.js 22+, pnpm, Xcode 15+ (iOS), Android SDK 33+ (Android)

```bash
git clone <repository-url>
cd "patrick mobile 2"
pnpm install
cp .env.example .env   # Add Firebase, Stripe, API keys
pnpm dev               # Expo dev server
pnpm ios               # iOS simulator
pnpm android           # Android emulator
```

**Scripts:** `pnpm lint` · `pnpm type-check` · `pnpm format` · `pnpm test` · `pnpm test:ci` · `pnpm build:dev:ios` / `pnpm build:prod:android` (EAS)

---

## Testing

- **Unit tests:** Jest with Babel; tests live in `__tests__/` (e.g. `__tests__/lib/utils/passwordValidation.test.ts`).
- **Commands:** `pnpm test` (watch) and `pnpm test:ci` (single run with coverage).
- **CI:** GitHub Actions (`.github/workflows/ci.yml`) runs on push/PR to `main` and `develop`: lint, type-check, and tests. If `EXPO_TOKEN` is set, it then triggers an EAS **preview** build for Android and iOS.

To enable EAS builds in CI, add an [Expo access token](https://docs.expo.dev/accounts/programmatic-access/) as the `EXPO_TOKEN` repository secret.

---

## License

MIT

---

**Avom Brice** · [Portfolio](https://maebrieporfolio.vercel.app)
