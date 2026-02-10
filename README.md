# Fleet Tracker - Driver Mobile App

A mobile-first fleet tracking platform prototype built with **React Native (Expo)** for the driver interface. This application enables fuel delivery drivers to manage their shifts, track GPS locations, complete deliveries, and work seamlessly in offline environments.

## Architecture Overview

```
┌─────────────────────────────────────────────────┐
│                  Driver Mobile App               │
│  ┌───────────┬──────────┬──────────┬──────────┐ │
│  │   Login   │  Shift   │   Map    │ Profile  │ │
│  │  Screen   │  Screen  │  Screen  │  Screen  │ │
│  └───────────┴──────────┴──────────┴──────────┘ │
│  ┌─────────────────────────────────────────────┐ │
│  │     React Context (State Management)        │ │
│  └─────────────────────────────────────────────┘ │
│  ┌──────────┬───────────┬──────────┬──────────┐ │
│  │  SQLite  │ GPS Track │  Sync    │  Secure  │ │
│  │  (Data)  │ (Location)│  Queue   │  Store   │ │
│  └──────────┴───────────┴──────────┴──────────┘ │
└─────────────────────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────┐
│              Backend API (REST)                   │
│  Auth · Shifts · Deliveries · GPS · Sync         │
└─────────────────────────────────────────────────┘
```

## Features

- **Login Screen** - Authentication with JWT tokens stored securely
- **Shift View** - Today's deliveries with progress tracking
- **Delivery Management** - Start, complete, or fail deliveries with quantity tracking
- **GPS Tracking** - Foreground and background location tracking
- **Offline Support** - Queue actions when offline, auto-sync when reconnected
- **Sync Status Indicator** - Real-time visibility into pending sync items
- **Map View** - Delivery locations plotted on an interactive map
- **Profile & Sync Management** - Force sync, view queue stats, manage session

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Framework | React Native (Expo SDK 52) |
| Language | TypeScript |
| Navigation | React Navigation v7 |
| State Management | React Context + useReducer |
| Local Database | expo-sqlite |
| Secure Storage | expo-secure-store |
| GPS Tracking | expo-location + expo-task-manager |
| Maps | react-native-maps |
| Network Detection | @react-native-community/netinfo |

## Prerequisites

- Node.js >= 18
- npm or yarn
- Expo CLI (`npx expo`)
- iOS Simulator (macOS) or Android Emulator
- Expo Go app (for physical device testing)

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

### 2. Run the App

**iOS Simulator:**
```bash
npx expo run:ios
```

**Android Emulator:**
```bash
npx expo run:android
```

**Expo Go (development):**
```bash
npx expo start
```

> **Note:** Background location tracking and some native features require a development build (`expo run:ios` or `expo run:android`), not Expo Go.

### 3. Login

Use any email/password combination to log in. The prototype uses mock data for demonstration.

- Pre-filled credentials: `john.driver@fleet.com` / `password`

## Project Structure

```
├── App.tsx                          # App entry point
├── app.json                         # Expo configuration
├── src/
│   ├── context/
│   │   └── AppContext.tsx            # Global state management
│   ├── components/
│   │   ├── DeliveryCard.tsx          # Delivery list item
│   │   └── SyncStatusBar.tsx         # Online/offline indicator
│   ├── screens/
│   │   ├── LoginScreen.tsx           # Authentication
│   │   ├── ShiftScreen.tsx           # Today's deliveries
│   │   ├── DeliveryDetailScreen.tsx  # Delivery detail & actions
│   │   ├── MapScreen.tsx             # Map with delivery locations
│   │   └── ProfileScreen.tsx         # Profile & sync management
│   ├── navigation/
│   │   └── AppNavigator.tsx          # Navigation structure
│   ├── database/
│   │   ├── database.ts              # SQLite initialization
│   │   ├── deliveryRepository.ts    # Delivery CRUD operations
│   │   ├── shiftRepository.ts       # Shift CRUD operations
│   │   ├── gpsRepository.ts         # GPS location storage
│   │   └── syncQueueRepository.ts   # Offline sync queue
│   ├── services/
│   │   ├── api.ts                   # API client with auth
│   │   ├── mockApi.ts               # Mock data for prototype
│   │   ├── locationService.ts       # GPS tracking service
│   │   └── syncService.ts           # Sync queue processor
│   └── types/
│       └── index.ts                 # TypeScript type definitions
├── docs/
│   ├── MOBILE_ARCHITECTURE.md       # System architecture
│   ├── API_DESIGN.md                # API contracts
│   ├── TECHNICAL_DECISIONS.md       # Technology choices
│   ├── SCALING.md                   # Scalability & performance
│   └── OFFLINE_STRATEGY.md          # Offline-first strategy
└── assets/                          # App icons and splash
```

## Architecture Documentation

Detailed documentation is available in the `docs/` directory:

| Document | Description |
|----------|-------------|
| [MOBILE_ARCHITECTURE.md](docs/MOBILE_ARCHITECTURE.md) | Overall system architecture, offline-first strategy, GPS tracking, data sync, push notifications, real-time updates with Mermaid diagrams |
| [API_DESIGN.md](docs/API_DESIGN.md) | Mobile-optimized API contracts, payload optimization, versioning, offline queue handling |
| [TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md) | Technology stack justifications with comparison tables and trade-off analysis |
| [SCALING.md](docs/SCALING.md) | Handling 10K drivers, battery optimization, network optimization, infrastructure recommendations |
| [OFFLINE_STRATEGY.md](docs/OFFLINE_STRATEGY.md) | Offline operations matrix, conflict resolution, queue management, user feedback design |

## Key Design Decisions

1. **React Native (Expo)** - Cross-platform with native module access for GPS/background tasks
2. **SQLite** - Reliable offline storage with relational queries for delivery/shift data
3. **Context + useReducer** - Lightweight state management without Redux complexity
4. **Priority-based sync queue** - Critical delivery updates sync first, GPS data batched
5. **Adaptive GPS tracking** - Balance accuracy vs battery with configurable intervals

## Offline Behavior

| Operation | Offline Support |
|-----------|----------------|
| View shift & deliveries | Full (cached locally) |
| Mark delivery complete/failed | Full (queued for sync) |
| GPS tracking | Full (stored locally) |
| View map | Partial (cached tiles) |
| Login | First-time requires network |
| Receive new assignments | Online only |

## Demo Workflow

1. Launch app → Login screen
2. Sign in → Shift view with 5 mock deliveries
3. Tap a delivery → View details, start delivery
4. Enter delivered quantities → Mark complete or failed
5. Switch to Map tab → See delivery locations with color-coded pins
6. Toggle GPS tracking → Location updates stored locally
7. Go to Profile → View sync queue stats, force sync
8. Toggle airplane mode → See offline banner, actions queued
9. Reconnect → Auto-sync triggers
