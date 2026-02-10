# FleetTracker -- Mobile Architecture Document

> **Version:** 1.0
> **Last Updated:** February 2026
> **Project:** Fleet Tracking Platform (Take-Home Assignment)
> **App Name:** FleetTracker

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Business Context](#2-business-context)
3. [Overall System Architecture](#3-overall-system-architecture)
4. [Technology Stack Decisions](#4-technology-stack-decisions)
5. [Mobile App Component Architecture](#5-mobile-app-component-architecture)
6. [Offline-First Strategy](#6-offline-first-strategy)
7. [Background GPS Tracking](#7-background-gps-tracking)
8. [Data Synchronization Strategy](#8-data-synchronization-strategy)
9. [Push Notification Architecture](#9-push-notification-architecture)
10. [Real-Time Updates Design](#10-real-time-updates-design)
11. [Critical Flow Sequence Diagrams](#11-critical-flow-sequence-diagrams)
12. [Trade-Off Analysis Summary](#12-trade-off-analysis-summary)
13. [Appendix: Project Structure](#13-appendix-project-structure)

---

## 1. Executive Summary

FleetTracker is a mobile-first fleet tracking platform built to manage vehicles, drivers, shifts, and deliveries for a fuel distribution company. The system is designed around two complementary interfaces:

- **Driver Interface** -- A native mobile application (iOS and Android) built with React Native and Expo. Drivers use this app on the road to view their shift assignments, manage deliveries, and automatically transmit GPS location updates. The app is engineered for offline-first operation because drivers frequently travel through areas with limited or no cellular connectivity.

- **Admin Interface** -- A web-based dashboard used by dispatchers and fleet managers to assign shifts, monitor vehicle locations in real time, review delivery completion data, and generate operational reports.

This document focuses primarily on the mobile architecture: the decisions behind the technology stack, the patterns that enable reliable offline operation, the approach to continuous background GPS tracking with battery optimization, the synchronization protocol that reconciles offline data, and the real-time communication channels that keep drivers and administrators connected.

---

## 2. Business Context

### Domain Model

A company owns a **fleet of vehicles**. Each vehicle is assigned to a **driver** who works in defined **shifts**. During a shift a driver performs multiple **deliveries**. Each delivery has:

| Attribute             | Description                                      |
|-----------------------|--------------------------------------------------|
| **Destination**       | A Hub or Terminal where fuel is delivered          |
| **Products**          | Fuel types such as Diesel, Petrol, Premium, etc.  |
| **Assigned Quantity** | Volume in gallons allocated for this delivery      |

Vehicles continuously transmit **GPS updates** consisting of latitude, longitude, and a UTC timestamp. These updates power the real-time map view in the admin dashboard and are stored historically for route analysis, compliance auditing, and delivery verification.

### Key Operational Constraints

1. **Low-connectivity environments** -- Drivers travel through rural areas and underground terminals where cellular signal is absent for extended periods.
2. **Continuous location tracking** -- GPS updates must be captured even when the app is backgrounded or the device screen is locked.
3. **Battery endurance** -- Drivers work 8-12 hour shifts. The app must not drain the device battery before the shift ends.
4. **Data integrity** -- Delivery completions and quantity confirmations are business-critical records. They must never be lost, even if the device is offline when the action occurs.
5. **Timely notifications** -- Drivers must be alerted to new shift assignments, delivery changes, and dispatch messages promptly.

---

## 3. Overall System Architecture

### High-Level System Diagram

```mermaid
graph TB
    subgraph "Driver Layer"
        MA["Mobile App<br/>(React Native + Expo)<br/>iOS / Android"]
        LS["Local SQLite DB<br/>(expo-sqlite)"]
        LQ["Offline Sync Queue"]
        BG["Background GPS<br/>Task Manager"]
    end

    subgraph "Network Layer"
        API["REST API Gateway<br/>(HTTPS)"]
        WS["WebSocket Server<br/>(Real-Time Channel)"]
        PN["Push Notification<br/>Service (FCM / APNs)"]
    end

    subgraph "Backend Layer"
        AS["Application Server<br/>(Node.js / Express or<br/>Django / FastAPI)"]
        AUTH["Auth Service<br/>(JWT + Refresh Tokens)"]
        GS["GPS Ingest Service<br/>(Batch Endpoint)"]
        NS["Notification Service"]
    end

    subgraph "Data Layer"
        PG["Primary Database<br/>(PostgreSQL + PostGIS)"]
        RD["Cache / Pub-Sub<br/>(Redis)"]
        TS["Time-Series Store<br/>(TimescaleDB or<br/>InfluxDB)"]
        S3["Object Storage<br/>(S3 / GCS)"]
    end

    subgraph "Admin Layer"
        WEB["Admin Web Dashboard<br/>(React / Next.js)"]
    end

    MA <-->|"REST (HTTPS)"| API
    MA <-->|"WebSocket (WSS)"| WS
    MA ---|"SQLite Read/Write"| LS
    MA ---|"Enqueue Offline Ops"| LQ
    BG ---|"Write GPS Points"| LS

    PN -->|"Push"| MA

    API --> AS
    WS --> AS
    AS --> AUTH
    AS --> GS
    AS --> NS

    AS --> PG
    AS --> RD
    GS --> TS
    NS --> PN
    AS --> S3

    WEB <-->|"REST + WS"| API
    WEB <-->|"Real-Time"| WS
```

### Architectural Principles

| Principle | Rationale |
|-----------|-----------|
| **Offline-first** | Drivers cannot rely on continuous connectivity. Every write operation is persisted locally before any network call. |
| **Eventual consistency** | The mobile app and server converge to the same state once connectivity is restored. Conflicts are resolved server-side with last-writer-wins augmented by logical timestamps. |
| **Battery-aware design** | GPS sampling rate adapts dynamically based on vehicle speed, battery level, and charging state. |
| **Secure by default** | Tokens stored in `expo-secure-store` (Keychain on iOS, Keystore on Android). All network traffic over TLS 1.3. |
| **Separation of concerns** | The mobile app follows a layered architecture: screens, components, hooks, services, database, and context are each isolated in their own module directories. |

---

## 4. Technology Stack Decisions

### Mobile Application Stack

| Layer | Technology | Version | Justification |
|-------|-----------|---------|---------------|
| **Framework** | React Native | 0.81.x | Industry-standard cross-platform framework with strong native module support and a large ecosystem. |
| **Toolchain** | Expo (SDK 54) | ~54.0 | Managed workflow drastically reduces native build configuration. Expo modules (`expo-location`, `expo-task-manager`, `expo-sqlite`, `expo-notifications`, `expo-secure-store`) provide first-class, well-tested APIs for every platform capability this app requires. |
| **Language** | TypeScript | ~5.9 | Strict mode enabled. Static typing catches entire categories of bugs at compile time, which is critical for data integrity in offline sync logic. |
| **Navigation** | React Navigation v7 | ^7.x | Bottom tabs for primary navigation (`@react-navigation/bottom-tabs`), native stack for screen transitions (`@react-navigation/native-stack`). Deeply integrated with React Native gesture handling and screen management. |
| **Local Database** | expo-sqlite | ^16.0 | SQLite provides a full relational database on-device. Enables complex queries for delivery filtering, GPS point aggregation, and sync queue management. Far more capable than AsyncStorage for structured data. |
| **Maps** | react-native-maps | ^1.27 | Native `MapView` component backed by Apple Maps (iOS) and Google Maps (Android). Supports marker clustering, polyline overlays for routes, and real-time position updates. |
| **Location** | expo-location | ^19.0 | Unified API for foreground and background location tracking. Supports geofencing, heading, and speed data. |
| **Background Tasks** | expo-task-manager | ^14.0 | Registers background tasks that survive app suspension. Used to keep GPS tracking alive when the app is not in the foreground. |
| **Notifications** | expo-notifications | ^0.32 | Handles push token registration, notification display, and tap-to-open deep linking. Abstracts FCM (Android) and APNs (iOS). |
| **Secure Storage** | expo-secure-store | ^15.0 | Hardware-backed encrypted storage for JWT tokens and sensitive credentials. |
| **Unique IDs** | uuid | ^13.0 | Client-generated UUIDs for offline record creation. Avoids ID collision when records sync to the server. |

### Why React Native with Expo (Decision Justification)

**Alternatives considered:**

| Option | Pros | Cons | Verdict |
|--------|------|------|---------|
| **Native (Swift + Kotlin)** | Maximum platform control, best performance | Double the codebase, double the engineering effort, slower iteration | Rejected -- cost and timeline prohibitive for a take-home / MVP scope |
| **Flutter** | Single codebase, strong performance, Dart is productive | Smaller ecosystem for native module integration, fewer third-party libraries for fleet/logistics use cases | Viable but not selected |
| **React Native (bare)** | Full native module control, large ecosystem | Manual native build config, CocoaPods/Gradle management overhead | Unnecessary complexity for our needs |
| **React Native + Expo (selected)** | Managed native modules, OTA updates, EAS Build, excellent DX | Some constraints on native code (mitigated by Expo's module library covering all our needs) | **Selected** |

**Key reasons for Expo:**

1. **All required native APIs are available as Expo modules.** Location tracking, background tasks, SQLite, push notifications, and secure storage are all first-party Expo packages -- no ejection required.
2. **Over-the-air (OTA) updates** via `expo-updates` allow us to ship bug fixes to drivers without going through App Store review. Critical for a fleet app where drivers cannot easily update manually.
3. **EAS Build** provides cloud-based native compilation, eliminating the need for local Xcode/Android Studio build environments.
4. **New Architecture enabled** (`"newArchEnabled": true` in `app.json`). The app runs on React Native's new architecture (Fabric renderer + TurboModules) for improved performance and direct native interop via JSI.

---

## 5. Mobile App Component Architecture

### Module Structure

```mermaid
graph TB
    subgraph "Presentation Layer"
        SCR["screens/"]
        CMP["components/"]
    end

    subgraph "State & Logic Layer"
        CTX["context/<br/>(React Context Providers)"]
        HK["hooks/<br/>(Custom React Hooks)"]
    end

    subgraph "Data Access Layer"
        SVC["services/<br/>(API Clients, Sync Engine)"]
        DB["database/<br/>(SQLite Schema, DAOs)"]
    end

    subgraph "Infrastructure Layer"
        NAV["navigation/<br/>(React Navigation Config)"]
        TYP["types/<br/>(TypeScript Interfaces)"]
        UTL["utils/<br/>(Helpers, Constants)"]
    end

    SCR --> CMP
    SCR --> HK
    SCR --> CTX

    HK --> SVC
    HK --> DB
    HK --> CTX

    CTX --> SVC
    CTX --> DB

    SVC --> DB
    SVC --> UTL
    SVC --> TYP

    DB --> TYP
    DB --> UTL

    NAV --> SCR
```

### Component Architecture Detail

```mermaid
graph LR
    subgraph "navigation/"
        RN["RootNavigator"]
        AN["AuthNavigator<br/>(Login, ForgotPassword)"]
        MN["MainNavigator<br/>(Bottom Tabs)"]
    end

    subgraph "screens/"
        LS["LoginScreen"]
        DS["DashboardScreen<br/>(Shift Overview)"]
        DL["DeliveryListScreen"]
        DD["DeliveryDetailScreen"]
        MS["MapScreen<br/>(Live Position)"]
        PS["ProfileScreen"]
    end

    subgraph "context/"
        AC["AuthContext<br/>(tokens, user, login/logout)"]
        SC["SyncContext<br/>(queue status, last sync)"]
        LC["LocationContext<br/>(current position, tracking state)"]
        NC["NetworkContext<br/>(online/offline status)"]
    end

    subgraph "hooks/"
        UA["useAuth()"]
        UL["useLocation()"]
        US["useSync()"]
        UN["useNetworkStatus()"]
        UD["useDeliveries()"]
    end

    subgraph "services/"
        APIS["apiClient<br/>(Axios/Fetch wrapper)"]
        AUTHS["authService<br/>(login, refresh, logout)"]
        SYNCS["syncService<br/>(queue processor)"]
        GPSS["gpsService<br/>(batch upload)"]
        NOTIFS["notificationService<br/>(token registration, handlers)"]
    end

    subgraph "database/"
        SCHEMA["schema.ts<br/>(CREATE TABLE statements)"]
        DAO["deliveryDao.ts<br/>shiftDao.ts<br/>gpsDao.ts<br/>syncQueueDao.ts"]
    end

    RN --> AN
    RN --> MN
    AN --> LS
    MN --> DS
    MN --> DL
    MN --> MS
    MN --> PS
    DL --> DD

    DS --> UA
    DS --> UD
    DD --> US
    MS --> UL

    UA --> AC
    UL --> LC
    US --> SC
    UN --> NC

    UA --> AUTHS
    US --> SYNCS
    UL --> GPSS

    SYNCS --> DAO
    GPSS --> DAO
    AUTHS --> APIS
    SYNCS --> APIS

    DAO --> SCHEMA
```

### Screen Hierarchy

| Screen | Tab | Purpose |
|--------|-----|---------|
| `LoginScreen` | (Auth stack) | Driver authentication with employee ID and password |
| `DashboardScreen` | Home | Current shift summary, upcoming deliveries count, sync status indicator |
| `DeliveryListScreen` | Deliveries | Scrollable list of deliveries for the active shift, filterable by status (Pending, In Progress, Completed) |
| `DeliveryDetailScreen` | (Push from list) | Delivery destination details, product breakdown, quantity confirmation, completion action |
| `MapScreen` | Map | Live map showing current vehicle position, delivery waypoints, and route |
| `ProfileScreen` | Profile | Driver info, shift history, app settings, manual sync trigger, logout |

---

## 6. Offline-First Strategy

### Design Philosophy

The app treats the local SQLite database as the **source of truth for the driver**. Every user action -- completing a delivery, confirming a quantity, acknowledging a notification -- writes to SQLite first and is then asynchronously replicated to the server. If the device is offline, the action is enqueued and the driver's workflow is completely uninterrupted.

### Data Flow: Online vs. Offline

```mermaid
graph TB
    subgraph "Online Mode"
        direction TB
        A1["Driver Action<br/>(e.g., Complete Delivery)"] --> A2["Write to SQLite"]
        A2 --> A3["Immediately POST<br/>to REST API"]
        A3 --> A4{"Server<br/>Responds"}
        A4 -->|"200 OK"| A5["Mark Record<br/>as Synced in SQLite"]
        A4 -->|"Error / Timeout"| A6["Enqueue in<br/>Sync Queue"]
    end

    subgraph "Offline Mode"
        direction TB
        B1["Driver Action"] --> B2["Write to SQLite"]
        B2 --> B3["Enqueue in<br/>Sync Queue<br/>(status: PENDING)"]
        B3 --> B4["Show Confirmation<br/>to Driver<br/>(with Offline Badge)"]
    end

    subgraph "Reconnection"
        direction TB
        C1["Network Status<br/>Changes to Online"] --> C2["Sync Engine<br/>Wakes Up"]
        C2 --> C3["Process Queue<br/>in FIFO Order"]
        C3 --> C4["POST Each<br/>Pending Record"]
        C4 --> C5{"Server<br/>Responds"}
        C5 -->|"200 OK"| C6["Mark SYNCED<br/>Remove from Queue"]
        C5 -->|"409 Conflict"| C7["Conflict Resolution<br/>(Server Wins + Notify Driver)"]
        C5 -->|"5xx / Timeout"| C8["Exponential Backoff<br/>Retry Later"]
    end
```

### Local Database Schema (Conceptual)

```
TABLE shifts
  id              TEXT PRIMARY KEY   -- UUID, client-generated
  server_id       TEXT               -- Server-assigned ID (NULL until synced)
  driver_id       TEXT NOT NULL
  vehicle_id      TEXT NOT NULL
  start_time      TEXT NOT NULL      -- ISO 8601
  end_time        TEXT
  status          TEXT NOT NULL      -- SCHEDULED, ACTIVE, COMPLETED
  sync_status     TEXT DEFAULT 'PENDING'  -- PENDING, SYNCED, CONFLICT
  updated_at      TEXT NOT NULL

TABLE deliveries
  id              TEXT PRIMARY KEY
  server_id       TEXT
  shift_id        TEXT NOT NULL REFERENCES shifts(id)
  destination_name TEXT NOT NULL
  destination_type TEXT NOT NULL      -- HUB, TERMINAL
  latitude        REAL
  longitude       REAL
  status          TEXT DEFAULT 'PENDING'  -- PENDING, IN_PROGRESS, COMPLETED
  completed_at    TEXT
  notes           TEXT
  sync_status     TEXT DEFAULT 'PENDING'
  updated_at      TEXT NOT NULL

TABLE delivery_products
  id              TEXT PRIMARY KEY
  delivery_id     TEXT NOT NULL REFERENCES deliveries(id)
  product_name    TEXT NOT NULL       -- Diesel, Petrol, Premium, etc.
  assigned_qty    REAL NOT NULL       -- Gallons
  delivered_qty   REAL               -- Confirmed by driver
  sync_status     TEXT DEFAULT 'PENDING'
  updated_at      TEXT NOT NULL

TABLE gps_points
  id              TEXT PRIMARY KEY
  latitude        REAL NOT NULL
  longitude       REAL NOT NULL
  timestamp       TEXT NOT NULL       -- ISO 8601, UTC
  speed           REAL               -- m/s
  heading         REAL               -- degrees
  accuracy        REAL               -- meters
  battery_level   REAL
  is_uploaded     INTEGER DEFAULT 0   -- 0 = pending, 1 = uploaded

TABLE sync_queue
  id              INTEGER PRIMARY KEY AUTOINCREMENT
  entity_type     TEXT NOT NULL       -- 'delivery', 'shift', 'gps_batch', etc.
  entity_id       TEXT NOT NULL
  operation       TEXT NOT NULL       -- 'CREATE', 'UPDATE', 'DELETE'
  payload         TEXT NOT NULL       -- JSON blob
  status          TEXT DEFAULT 'PENDING'  -- PENDING, IN_FLIGHT, SYNCED, FAILED
  retry_count     INTEGER DEFAULT 0
  created_at      TEXT NOT NULL
  last_attempt_at TEXT
```

### Offline Capability Matrix

| Feature | Works Offline? | Notes |
|---------|---------------|-------|
| View current shift | Yes | Cached locally on shift start |
| View delivery list | Yes | Pre-fetched when shift data is downloaded |
| Complete a delivery | Yes | Written to SQLite, queued for sync |
| Confirm product quantities | Yes | Written to SQLite, queued for sync |
| View map / current position | Yes | Map tiles cached; GPS works without network |
| Receive new delivery assignments | No | Requires push notification / API poll |
| GPS tracking | Yes | Background task writes to local DB |
| Login | No | Requires server authentication |

### Map Tile Caching

For offline map viewing, the app pre-caches map tiles for the geographic region covered by the driver's assigned deliveries when the shift data is downloaded. This uses a bounding-box strategy: compute the axis-aligned bounding box around all delivery destinations plus a buffer margin, then download tiles at zoom levels 10-16 for that region. Cached tiles are stored on the device filesystem and served to `react-native-maps` via a custom tile overlay.

---

## 7. Background GPS Tracking

### Approach

GPS tracking must continue when the app is backgrounded or the device is locked. This is achieved using `expo-task-manager` to register a background location task, and `expo-location` to configure the tracking parameters.

```mermaid
graph TB
    subgraph "Foreground"
        F1["App Active"] --> F2["expo-location<br/>watchPositionAsync()<br/>High Accuracy"]
        F2 --> F3["Update Map UI"]
        F2 --> F4["Write to SQLite<br/>gps_points table"]
    end

    subgraph "Background"
        B1["App Backgrounded /<br/>Screen Locked"] --> B2["expo-task-manager<br/>BACKGROUND_LOCATION_TASK"]
        B2 --> B3["expo-location<br/>startLocationUpdatesAsync()"]
        B3 --> B4["Callback Fires<br/>with Location Batch"]
        B4 --> B5["Write Batch to<br/>SQLite gps_points"]
        B5 --> B6{"Network<br/>Available?"}
        B6 -->|"Yes"| B7["Batch Upload<br/>to GPS Ingest API"]
        B6 -->|"No"| B8["Points Remain in<br/>SQLite for Later Sync"]
    end

    subgraph "Battery Optimization"
        BO1["Monitor Battery Level<br/>& Charging State"] --> BO2{"Battery<br/>Level"}
        BO2 -->|"> 50%"| BO3["High Frequency<br/>10s interval<br/>10m distance"]
        BO2 -->|"20-50%"| BO4["Medium Frequency<br/>30s interval<br/>50m distance"]
        BO2 -->|"< 20%"| BO5["Low Frequency<br/>60s interval<br/>100m distance"]
        BO2 -->|"Charging"| BO6["Maximum Frequency<br/>5s interval<br/>5m distance"]
    end
```

### Configuration Parameters

| Parameter | Foreground | Background (Normal) | Background (Low Battery) |
|-----------|-----------|---------------------|--------------------------|
| Accuracy | `Accuracy.BestForNavigation` | `Accuracy.High` | `Accuracy.Balanced` |
| Time interval | 5 seconds | 10 seconds | 60 seconds |
| Distance filter | 5 meters | 10 meters | 100 meters |
| Activity type | `ActivityType.AutomotiveNavigation` | `ActivityType.AutomotiveNavigation` | `ActivityType.AutomotiveNavigation` |
| Show background indicator | -- | Yes (iOS blue bar) | Yes |
| Pause automatically | No | No | Yes (iOS) |

### Battery Optimization Strategy

1. **Adaptive sampling rate.** The app monitors battery level via the device API. When battery drops below 50%, the GPS sampling interval is widened. Below 20%, accuracy is degraded from `High` to `Balanced`, which allows the OS to use Wi-Fi/cell triangulation instead of GPS hardware, significantly reducing power consumption.

2. **Distance filter.** Points are only recorded when the vehicle has moved a minimum distance since the last recorded point. This avoids capturing redundant points when the vehicle is stationary (e.g., during loading/unloading at a terminal).

3. **Batch writes.** Rather than opening a SQLite transaction for every GPS point, points are buffered in memory (up to 10 points) and written in a single batch transaction. This reduces disk I/O and associated power draw.

4. **Batch uploads.** GPS points are uploaded to the server in batches of 50-100 points rather than one at a time. This minimizes the number of radio wake-ups, which are a major source of battery drain on mobile devices.

5. **Deferrable uploads.** When battery is below 15%, GPS uploads are deferred entirely (points accumulate in SQLite) until the device is charging or battery recovers above 20%.

### Platform-Specific Considerations

| Platform | Behavior | Mitigation |
|----------|----------|------------|
| **iOS** | Background location requires `NSLocationAlwaysAndWhenInUseUsageDescription`. iOS may throttle background apps. | Use `ActivityType.AutomotiveNavigation` to signal to iOS that continuous tracking is expected. Display the blue status bar indicator. |
| **iOS** | App may be terminated by the OS under memory pressure. | `expo-location` background tracking survives app termination -- the OS relaunches the app silently to deliver location updates. |
| **Android** | Background location requires `ACCESS_BACKGROUND_LOCATION` permission (runtime prompt on Android 10+). Doze mode restricts background work. | Use a foreground service with a persistent notification (Expo handles this automatically). The notification informs the driver that GPS tracking is active. |
| **Android** | Some OEMs (Xiaomi, Huawei, Samsung) aggressively kill background apps. | Provide in-app guidance directing drivers to disable battery optimization for the FleetTracker app in system settings. |

---

## 8. Data Synchronization Strategy

### Sync Engine Design

The sync engine is a centralized service (`syncService`) that manages the `sync_queue` table and processes pending operations when the device is online.

```mermaid
graph TB
    subgraph "Sync Engine"
        direction TB
        SE1["NetworkContext<br/>detects connectivity"] --> SE2["Sync Engine<br/>Activated"]
        SE2 --> SE3["Read sync_queue<br/>WHERE status = 'PENDING'<br/>ORDER BY created_at ASC"]
        SE3 --> SE4["Group by entity_type"]
        SE4 --> SE5["Process GPS Points<br/>(Batch of up to 100)"]
        SE4 --> SE6["Process Delivery Updates<br/>(One at a time, in order)"]
        SE4 --> SE7["Process Shift Updates"]

        SE5 --> SE8["POST /api/gps/batch"]
        SE6 --> SE9["PUT /api/deliveries/:id"]
        SE7 --> SE10["PUT /api/shifts/:id"]

        SE8 --> SE11{"Response"}
        SE9 --> SE11
        SE10 --> SE11

        SE11 -->|"2xx Success"| SE12["Update sync_queue<br/>status = 'SYNCED'"]
        SE11 -->|"409 Conflict"| SE13["Conflict Resolution"]
        SE11 -->|"401 Unauthorized"| SE14["Refresh Token<br/>Then Retry"]
        SE11 -->|"4xx Client Error"| SE15["Mark FAILED<br/>Alert Driver"]
        SE11 -->|"5xx / Timeout"| SE16["Exponential Backoff<br/>Retry in 2^n seconds<br/>Max 5 retries"]
    end

    subgraph "Conflict Resolution"
        SE13 --> CR1["Fetch Server Version"]
        CR1 --> CR2["Compare Timestamps"]
        CR2 --> CR3["Server Version Wins<br/>(Last-Writer-Wins)"]
        CR3 --> CR4["Update Local SQLite<br/>with Server Data"]
        CR4 --> CR5["Notify Driver of<br/>Overwritten Change"]
    end
```

### Sync Priorities

Operations are not all equal. The sync engine processes them in priority order:

| Priority | Entity Type | Rationale |
|----------|------------|-----------|
| 1 (Highest) | Delivery completions | Business-critical. Admin needs to know a delivery is done. |
| 2 | Shift status changes | Operational visibility. |
| 3 | GPS point batches | Important but tolerant of delay. |
| 4 | Profile / settings updates | Low urgency. |

### Conflict Resolution Policy

The system uses **server-authoritative last-writer-wins** with driver notification:

1. Every mutable record carries an `updated_at` timestamp set by the client at mutation time.
2. When the server receives an update, it compares `updated_at` against its stored version.
3. If the server's version is newer (e.g., an admin reassigned the delivery while the driver was offline), the server responds with `409 Conflict` and includes its current version of the record.
4. The sync engine overwrites the local record with the server's version and shows a toast notification to the driver: "Delivery #X was updated by dispatch. Please review."
5. If the client's version is newer, the server accepts the update.

This policy is appropriate because admin-initiated changes (reassigning deliveries, modifying quantities) should take precedence over stale driver-side data. The driver is always informed so they can adapt.

### Initial Data Load (Shift Start)

When a driver starts a shift, the app performs a full data pull:

1. `GET /api/drivers/:id/active-shift` -- Fetches the current shift with all deliveries and product details.
2. The entire response is written to SQLite in a single transaction.
3. Subsequent operations work entirely against the local database.
4. Periodic background polls (every 5 minutes when online) check for server-side changes to the shift data (new deliveries added, quantities modified).

### Data Retention

Local SQLite data is retained for the current shift plus the most recent 7 days of historical data. Older records are purged on app launch to keep the database size manageable (targeting under 50 MB on-device).

---

## 9. Push Notification Architecture

### Overview

Push notifications are delivered through Expo's notification infrastructure, which abstracts Firebase Cloud Messaging (FCM) on Android and Apple Push Notification service (APNs) on iOS. The backend sends notifications through the Expo Push API using the device's Expo push token.

```mermaid
graph LR
    subgraph "Backend"
        NS["Notification<br/>Service"]
    end

    subgraph "Expo Infrastructure"
        EP["Expo Push<br/>API"]
    end

    subgraph "Platform Services"
        FCM["Firebase Cloud<br/>Messaging"]
        APNS["Apple Push<br/>Notification Service"]
    end

    subgraph "Driver Device"
        MA["FleetTracker<br/>App"]
        OS_N["OS Notification<br/>Center"]
    end

    NS -->|"POST /push/send<br/>(Expo Push Token)"| EP
    EP -->|"Android"| FCM
    EP -->|"iOS"| APNS
    FCM -->|"Push"| OS_N
    APNS -->|"Push"| OS_N
    OS_N -->|"Tap / Display"| MA
```

### Notification Categories

| Category | Trigger | Priority | Action on Tap |
|----------|---------|----------|---------------|
| **New Shift Assigned** | Admin assigns shift to driver | High | Navigate to Dashboard |
| **New Delivery Added** | Admin adds delivery mid-shift | High | Navigate to Delivery Detail |
| **Delivery Reassigned** | Admin moves delivery to another driver | High | Navigate to Delivery List |
| **Quantity Changed** | Admin modifies assigned quantity | Normal | Navigate to Delivery Detail |
| **Shift Reminder** | 30 minutes before shift start | Normal | Navigate to Dashboard |
| **Sync Alert** | Offline queue exceeds 50 items | Low | Navigate to Profile/Sync |
| **Dispatch Message** | Admin sends free-text message | High | Show message in-app |

### Token Registration Flow

1. On app launch (after login), call `Notifications.getExpoPushTokenAsync()` to obtain the device's Expo push token.
2. Send the token to the backend: `POST /api/devices/register { token, platform, driver_id }`.
3. The backend stores the token associated with the driver.
4. On logout, call `POST /api/devices/unregister` to remove the token.
5. On every app launch, re-register the token (tokens can rotate).

### Notification Handling

- **Foreground:** The notification is intercepted by `expo-notifications` and displayed as an in-app banner (not the OS notification center) to avoid interrupting the driver with a full-screen alert.
- **Background / Killed:** The OS displays the notification in the notification center. Tapping it launches the app and deep-links to the relevant screen.
- **Data-only notifications:** For silent data sync triggers, the backend sends a data-only push (no visible alert). The app's background handler processes the payload and updates local data.

---

## 10. Real-Time Updates Design

### Channel Architecture

The system uses two complementary channels for real-time communication:

| Channel | Direction | Use Case |
|---------|-----------|----------|
| **WebSocket (WSS)** | Bidirectional | Live GPS position streaming from app to server; real-time delivery status updates from server to app |
| **Push Notifications** | Server to Device | Alerts when the app is not actively connected (backgrounded or killed) |

### WebSocket Connection Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Disconnected
    Disconnected --> Connecting: App foregrounded / Network restored
    Connecting --> Authenticating: TCP connected
    Authenticating --> Connected: Auth token validated
    Authenticating --> Disconnected: Auth failed (refresh and retry)
    Connected --> Disconnected: Network lost / App backgrounded
    Connected --> Reconnecting: Server disconnect / Ping timeout
    Reconnecting --> Connecting: Backoff timer expired
    Reconnecting --> Disconnected: Max retries exceeded
```

### WebSocket Message Protocol

Messages are JSON-encoded with a consistent envelope:

```json
{
  "type": "DELIVERY_STATUS_UPDATE",
  "payload": {
    "delivery_id": "uuid-here",
    "status": "COMPLETED",
    "completed_at": "2026-02-10T14:30:00Z"
  },
  "timestamp": "2026-02-10T14:30:00Z",
  "sequence": 42
}
```

**Message types (app to server):**

| Type | Payload | Frequency |
|------|---------|-----------|
| `GPS_UPDATE` | `{ lat, lng, speed, heading, accuracy, battery }` | Every 5-10 seconds (foreground only) |
| `DELIVERY_STATUS_CHANGE` | `{ delivery_id, status, quantities }` | On driver action |
| `HEARTBEAT` | `{}` | Every 30 seconds |

**Message types (server to app):**

| Type | Payload | Trigger |
|------|---------|---------|
| `DELIVERY_ASSIGNED` | Full delivery object | Admin creates delivery |
| `DELIVERY_UPDATED` | Changed fields | Admin modifies delivery |
| `DELIVERY_REASSIGNED` | `{ delivery_id, reason }` | Admin reassigns |
| `SHIFT_UPDATED` | Changed fields | Admin modifies shift |
| `DISPATCH_MESSAGE` | `{ message, priority }` | Admin sends message |

### Fallback Strategy

When WebSocket is unavailable (background mode, network instability), the system falls back gracefully:

1. **Background GPS** -- Handled by `expo-task-manager` background location task, writing to SQLite, with batch upload via REST when connectivity is available.
2. **Server-to-app updates** -- Delivered via push notifications. When the app is foregrounded and reconnects the WebSocket, it performs a catch-up poll (`GET /api/shifts/:id?since=<last_sync_timestamp>`) to fetch any changes that may have been missed during the disconnection window.
3. **Sequence numbers** -- Each WebSocket message carries a monotonically increasing sequence number. On reconnection, the client sends its last received sequence number so the server can replay missed messages.

---

## 11. Critical Flow Sequence Diagrams

### 11.1 Driver Login Flow

```mermaid
sequenceDiagram
    actor Driver
    participant App as FleetTracker App
    participant SecStore as Secure Store<br/>(expo-secure-store)
    participant API as Backend API
    participant DB as Local SQLite

    Driver->>App: Enter employee ID + password
    App->>API: POST /api/auth/login<br/>{ employee_id, password }

    alt Authentication Successful
        API-->>App: 200 OK<br/>{ access_token, refresh_token, driver_profile }
        App->>SecStore: Store access_token
        App->>SecStore: Store refresh_token
        App->>DB: INSERT driver profile
        App->>API: POST /api/devices/register<br/>{ expo_push_token, platform }
        API-->>App: 200 OK
        App->>API: GET /api/drivers/:id/active-shift
        API-->>App: 200 OK { shift, deliveries, products }
        App->>DB: INSERT shift + deliveries + products<br/>(single transaction)
        App->>Driver: Navigate to Dashboard
    else Authentication Failed
        API-->>App: 401 Unauthorized<br/>{ error: "Invalid credentials" }
        App->>Driver: Show error message
    end
```

### 11.2 Delivery Completion Flow

```mermaid
sequenceDiagram
    actor Driver
    participant App as FleetTracker App
    participant DB as Local SQLite
    participant Queue as Sync Queue
    participant Net as Network Check
    participant API as Backend API
    participant WS as WebSocket
    participant Admin as Admin Dashboard

    Driver->>App: Tap "Complete Delivery"
    Driver->>App: Confirm delivered quantities<br/>(per product)
    App->>App: Validate quantities<br/>(delivered <= assigned)

    App->>DB: UPDATE deliveries<br/>SET status='COMPLETED',<br/>completed_at=NOW()
    App->>DB: UPDATE delivery_products<br/>SET delivered_qty=<confirmed>

    App->>Driver: Show success confirmation<br/>(immediate, from local DB)

    App->>Net: Check connectivity

    alt Online
        App->>API: PUT /api/deliveries/:id<br/>{ status, completed_at, products }
        alt Server Accepts
            API-->>App: 200 OK
            App->>DB: UPDATE sync_status='SYNCED'
            API->>WS: Broadcast DELIVERY_COMPLETED
            WS-->>Admin: Real-time status update
        else Conflict
            API-->>App: 409 Conflict<br/>{ server_version }
            App->>DB: Overwrite with server version
            App->>Driver: Toast "Delivery updated by dispatch"
        end
    else Offline
        App->>Queue: INSERT sync_queue<br/>{ entity='delivery', op='UPDATE',<br/>payload=JSON, status='PENDING' }
        App->>Driver: Show offline badge
        Note over Queue: Processed when<br/>connectivity returns
    end
```

### 11.3 GPS Sync Flow

```mermaid
sequenceDiagram
    participant BG as Background Task<br/>(expo-task-manager)
    participant Loc as expo-location
    participant DB as Local SQLite
    participant Sync as Sync Engine
    participant Net as Network Check
    participant API as GPS Ingest API
    participant TS as Time-Series DB

    loop Every 10 seconds (background)
        Loc->>BG: Location update callback<br/>{ lat, lng, timestamp, speed,<br/>heading, accuracy }
        BG->>BG: Check battery level
        BG->>BG: Apply distance filter<br/>(skip if < threshold)
        BG->>DB: INSERT INTO gps_points<br/>(batch buffer, flush every 10 points)
    end

    Note over Sync: Triggered every 60 seconds<br/>or on connectivity change

    Sync->>Net: Check connectivity

    alt Online
        Sync->>DB: SELECT * FROM gps_points<br/>WHERE is_uploaded = 0<br/>LIMIT 100
        DB-->>Sync: [batch of GPS points]
        Sync->>API: POST /api/gps/batch<br/>{ driver_id, vehicle_id, points[] }
        alt Success
            API-->>Sync: 200 OK<br/>{ received: 100 }
            API->>TS: Bulk insert into<br/>time-series store
            Sync->>DB: UPDATE gps_points<br/>SET is_uploaded = 1<br/>WHERE id IN (...)
        else Failure
            API-->>Sync: 5xx Error
            Note over Sync: Retry with exponential<br/>backoff (2s, 4s, 8s, 16s, 32s)
        end
    else Offline
        Note over Sync: Skip upload cycle.<br/>Points accumulate in SQLite.
    end
```

### 11.4 Offline Sync Recovery Flow

```mermaid
sequenceDiagram
    participant NC as NetworkContext
    participant SE as Sync Engine
    participant DB as Local SQLite
    participant API as Backend API
    participant Driver as Driver (UI)

    Note over NC: Device regains<br/>cellular/Wi-Fi signal

    NC->>SE: Event: CONNECTIVITY_RESTORED
    SE->>SE: Wait 2 seconds<br/>(debounce flapping)
    SE->>SE: Acquire sync lock<br/>(prevent concurrent syncs)

    SE->>DB: SELECT COUNT(*) FROM sync_queue<br/>WHERE status = 'PENDING'
    DB-->>SE: count = 23

    SE->>Driver: Show "Syncing 23 items..."

    loop For each pending item (FIFO order)
        SE->>DB: SELECT next pending item
        DB-->>SE: { entity_type, entity_id,<br/>operation, payload }
        SE->>SE: Set status = 'IN_FLIGHT'

        SE->>API: Send request<br/>(POST/PUT based on operation)

        alt 2xx Success
            API-->>SE: 200 OK
            SE->>DB: UPDATE sync_queue<br/>SET status = 'SYNCED'
            SE->>Driver: Update progress<br/>"Syncing 22 remaining..."
        else 409 Conflict
            API-->>SE: 409 + server_version
            SE->>DB: Overwrite local entity<br/>with server version
            SE->>DB: UPDATE sync_queue<br/>SET status = 'SYNCED'
            SE->>Driver: Toast "Item updated by admin"
        else 4xx Error (non-retryable)
            SE->>DB: UPDATE sync_queue<br/>SET status = 'FAILED'
            SE->>Driver: Alert "Failed to sync item"
        else 5xx / Timeout
            SE->>DB: UPDATE sync_queue<br/>SET status = 'PENDING',<br/>retry_count += 1
            Note over SE: Exponential backoff<br/>before next attempt
        end
    end

    SE->>SE: Release sync lock

    SE->>API: GET /api/drivers/:id/active-shift<br/>?since=<last_sync_timestamp>
    API-->>SE: { updated_deliveries, new_deliveries }
    SE->>DB: Upsert server changes<br/>into local tables

    SE->>Driver: "All items synced"<br/>Remove offline badge
```

---

## 12. Trade-Off Analysis Summary

### Offline-First vs. Online-First

| Factor | Offline-First (Chosen) | Online-First |
|--------|----------------------|--------------|
| **Driver experience** | Uninterrupted. All actions work regardless of connectivity. | Blocked when offline. Driver sees loading spinners and error states. |
| **Implementation complexity** | Higher. Requires sync queue, conflict resolution, local DB schema management. | Lower. Standard REST client. |
| **Data consistency** | Eventual consistency. Small window where server and client may diverge. | Strong consistency (when online). |
| **Storage overhead** | Moderate. SQLite DB on device (~10-50 MB). | Minimal. Only UI cache. |
| **Verdict** | **Selected.** Driver productivity cannot depend on cell signal quality. The added complexity is justified by the operational environment. | Rejected. |

### SQLite vs. AsyncStorage vs. WatermelonDB

| Factor | SQLite (Chosen) | AsyncStorage | WatermelonDB |
|--------|----------------|--------------|--------------|
| **Query capability** | Full SQL. JOINs, aggregations, indexes. | Key-value only. | ORM-like queries. |
| **Performance at scale** | Excellent. Handles 100K+ GPS points efficiently. | Degrades with large datasets. | Excellent (built on SQLite). |
| **Sync support** | Manual (we built the sync queue). | Manual. | Built-in sync primitives. |
| **Expo compatibility** | First-party (`expo-sqlite`). | First-party. | Requires native modules, additional config. |
| **Verdict** | **Selected.** Full SQL power needed for GPS point queries and delivery filtering. First-party Expo module ensures compatibility. | Rejected. Insufficient for structured data. | Strong alternative, but adds dependency complexity and may conflict with Expo managed workflow. |

### WebSocket vs. Server-Sent Events (SSE) vs. Polling

| Factor | WebSocket (Chosen) | SSE | Polling |
|--------|-------------------|-----|---------|
| **Direction** | Bidirectional. | Server to client only. | Client-initiated only. |
| **GPS streaming** | Supported (app to server). | Not supported (would need separate upload channel). | Supported via POST, but high overhead. |
| **Real-time latency** | ~50ms. | ~50ms. | Depends on interval (typically 5-30 seconds). |
| **Battery impact** | Single persistent connection. | Single persistent connection. | Repeated connection establishment; higher battery drain. |
| **Reconnection** | Must be implemented manually. | Built-in auto-reconnect in EventSource API. | Inherent (each poll is independent). |
| **React Native support** | Good (built-in WebSocket API). | Limited (no native EventSource; requires polyfill). | Good. |
| **Verdict** | **Selected.** Bidirectional communication needed for GPS streaming and real-time updates in a single connection. | Rejected. Unidirectional; poor RN support. | Rejected. Too much latency and battery cost for real-time GPS. |

### Expo Managed vs. Bare Workflow

| Factor | Managed (Chosen) | Bare |
|--------|------------------|------|
| **Setup time** | Minutes. | Hours (Xcode, Android Studio, CocoaPods, Gradle). |
| **OTA updates** | Built-in (`expo-updates`). | Must integrate manually. |
| **Native module access** | Limited to Expo modules + config plugins. | Unlimited. |
| **Required native APIs** | All available: location, background tasks, SQLite, notifications, secure store, maps. | All available. |
| **Build infrastructure** | EAS Build (cloud). | Local or custom CI. |
| **Verdict** | **Selected.** Every native API we need is available as an Expo module. No reason to take on bare workflow complexity. | Not needed for this project scope. |

---

## 13. Appendix: Project Structure

The following is the directory structure of the FleetTracker mobile application source code:

```
FleetTracker/
├── App.tsx                          # Root component (SafeAreaProvider + AppProvider + Navigator)
├── index.ts                         # Expo entry registration
├── app.json                         # Expo configuration (permissions, plugins, splash)
├── tsconfig.json                    # TypeScript configuration
├── package.json                     # Dependencies and scripts
├── README.md                        # Project documentation and setup guide
├── assets/                          # Static assets (icons, splash screen)
│   ├── icon.png
│   ├── splash-icon.png
│   ├── adaptive-icon.png
│   └── favicon.png
├── docs/                            # Architecture documentation
│   ├── MOBILE_ARCHITECTURE.md       # This document
│   ├── API_DESIGN.md                # REST API contracts and sync protocol
│   ├── TECHNICAL_DECISIONS.md       # Technology choice justifications
│   ├── SCALING.md                   # Scalability and performance strategies
│   └── OFFLINE_STRATEGY.md          # Offline-first design and conflict resolution
└── src/
    ├── components/                  # Reusable UI components
    │   ├── DeliveryCard.tsx         # Delivery list item with status, products, sync indicator
    │   └── SyncStatusBar.tsx        # Online/offline/syncing banner across all screens
    ├── context/                     # React Context state management
    │   └── AppContext.tsx            # Global state (auth, shift, network, GPS, sync)
    ├── database/                    # SQLite schema and data access layer
    │   ├── database.ts              # DB initialization, schema creation, WAL mode
    │   ├── deliveryRepository.ts    # Delivery CRUD + sync queue integration
    │   ├── shiftRepository.ts       # Shift CRUD operations
    │   ├── gpsRepository.ts         # GPS location storage, unsynced queries, cleanup
    │   └── syncQueueRepository.ts   # Priority queue management with retry logic
    ├── navigation/                  # React Navigation configuration
    │   └── AppNavigator.tsx         # Root navigator (auth/main split), tab bar, stack
    ├── screens/                     # Screen components
    │   ├── LoginScreen.tsx          # Authentication with secure token storage
    │   ├── ShiftScreen.tsx          # Today's shift with delivery list, progress, auto-sync
    │   ├── DeliveryDetailScreen.tsx  # Delivery details, quantity input, complete/fail actions
    │   ├── MapScreen.tsx            # Map with delivery markers, GPS tracking toggle
    │   └── ProfileScreen.tsx        # User info, sync queue stats, force sync, logout
    ├── services/                    # Business logic and API clients
    │   ├── api.ts                   # API client with JWT auth, token refresh, mock toggle
    │   ├── mockApi.ts               # Mock API with 5 realistic deliveries for demo
    │   ├── locationService.ts       # Foreground + background GPS tracking via TaskManager
    │   └── syncService.ts           # Sync queue processor (delivery updates + GPS batches)
    └── types/
        └── index.ts                 # TypeScript type definitions (domain models, state)
```

---

*This document describes the intended architecture for the FleetTracker mobile application. It serves as both a design reference and a decision log for the technology choices made during development.*
