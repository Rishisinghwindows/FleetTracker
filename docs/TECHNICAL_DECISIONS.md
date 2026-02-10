# Technical Decisions

> Fleet Tracking Platform -- Mobile-First Driver Application
> Stack: React Native (Expo) | TypeScript | SQLite | JWT Auth
> Last updated: February 2026

---

## Table of Contents

1. [Native vs Cross-Platform Framework](#1-native-vs-cross-platform-framework)
2. [State Management Approach](#2-state-management-approach)
3. [Local Storage Strategy](#3-local-storage-strategy)
4. [Map SDK Choice](#4-map-sdk-choice)
5. [Authentication and Session Management](#5-authentication-and-session-management)
6. [Background GPS Tracking](#6-background-gps-tracking)
7. [Navigation](#7-navigation)

---

## 1. Native vs Cross-Platform Framework

### Decision

**React Native with Expo (SDK 50+)** as the cross-platform mobile framework for the driver application.

### Alternatives Considered

| Criteria | React Native (Expo) | Flutter | Native (Swift + Kotlin) | Kotlin Multiplatform |
|---|---|---|---|---|
| **Code Sharing** | ~95% shared across iOS/Android | ~95% shared across iOS/Android | 0% shared; two fully separate codebases | ~70% shared (business logic only; UI is per-platform) |
| **Team Velocity** | High -- single TS/JS codebase, OTA updates via EAS Update, hot reload | High -- single Dart codebase, hot reload, but no OTA update equivalent | Low -- two teams or one team context-switching between Swift and Kotlin | Medium -- shared logic in Kotlin, but UI written twice in SwiftUI/Compose |
| **Offline Capabilities** | Strong -- full SQLite access, file system APIs, background fetch | Strong -- similar native access through platform channels | Excellent -- unrestricted access to all platform APIs | Good -- native storage per platform, shared logic layer handles sync |
| **Background GPS** | Supported via `expo-location` + `expo-task-manager`; iOS background modes and Android foreground service both work reliably | Supported via platform channels and plugins (e.g., `geolocator`, `flutter_background_service`) | Excellent -- direct access to `CLLocationManager` (iOS) and `FusedLocationProviderClient` (Android) | Good for shared logic; platform-specific implementations still required for each OS |
| **Native Module Access** | Expo Modules API + config plugins; eject to bare workflow if needed; large ecosystem of community native modules | Platform channels for Kotlin/Swift interop; growing but smaller plugin ecosystem than RN | Full unrestricted access | Full access on each platform; shared module possible for non-UI code |
| **Ecosystem Maturity** | Very mature -- 10+ years, massive npm ecosystem, strong corporate backing (Meta), Expo provides managed infra | Mature -- 7+ years, growing pub.dev ecosystem, strong corporate backing (Google) | Most mature -- decades of platform tooling, first-party SDKs always available day-one | Emerging -- growing rapidly but ecosystem is still young; fewer libraries, less community content |
| **Developer Hiring** | Large talent pool (JavaScript/TypeScript developers) | Smaller talent pool (Dart is niche) | Requires specialized iOS and Android engineers separately | Small talent pool (Kotlin multiplatform is still niche) |
| **OTA Updates** | Yes -- EAS Update allows pushing JS bundle updates without App Store review | No -- every change requires a full store release | No -- every change requires a full store release | No -- every change requires a full store release |
| **Bundle Size** | ~15-25 MB baseline | ~10-20 MB baseline | ~5-10 MB baseline | Varies; UI layer adds per-platform size |
| **Debugging & Tooling** | Chrome DevTools, Flipper, React DevTools, Expo Dev Client | Flutter DevTools (excellent), Dart analyzer | Xcode Instruments, Android Studio Profiler -- best-in-class | IntelliJ/Android Studio for Kotlin; Xcode for Swift UI layer |

### Decision Architecture

```mermaid
graph LR
    subgraph "Cross-Platform Framework Decision"
        RN["React Native<br/>(Expo) ✅"]
        FL["Flutter"]
        NAT["Native<br/>(Swift/Kotlin)"]
        KMP["Kotlin<br/>Multiplatform"]
    end

    subgraph "Key Differentiators"
        OTA["OTA Updates<br/>(EAS Update)"]
        BG["Background GPS<br/>(expo-location)"]
        ECO["Ecosystem<br/>(npm + Expo)"]
        HIRE["Hiring Pool<br/>(JS/TS devs)"]
    end

    RN --> OTA
    RN --> BG
    RN --> ECO
    RN --> HIRE
    FL -.->|"No OTA"| OTA
    NAT -.->|"2x codebase"| ECO
    KMP -.->|"Niche talent"| HIRE

    style RN fill:#e8f5e9,stroke:#2e7d32
    style FL fill:#fff3e0,stroke:#ef6c00
    style NAT fill:#ffebee,stroke:#c62828
    style KMP fill:#ffebee,stroke:#c62828
```

### Justification

1. **Team velocity is the primary driver.** A fleet tracking MVP needs to ship fast and iterate rapidly. React Native with Expo allows a single TypeScript codebase to target both iOS and Android with approximately 95% code sharing. OTA updates via EAS Update let us push critical bug fixes (e.g., GPS tracking regressions) without waiting for App Store review cycles.

2. **Offline and background GPS are non-negotiable for fleet tracking.** Expo's `expo-location` and `expo-task-manager` libraries provide production-grade background location tracking on both platforms. The Expo team actively maintains iOS background mode configuration and Android foreground service integration. These are the two hardest platform-specific capabilities this app requires, and they are well-solved in the Expo ecosystem.

3. **Native module access is sufficient.** The Expo Modules API and config plugins cover the native integrations we need: location services, secure keychain storage, push notifications, camera (for proof-of-delivery photos), and maps. For any edge case requiring direct native code, the Expo bare workflow or a custom dev client provides an escape hatch without abandoning the framework.

4. **JavaScript/TypeScript talent pool is the largest in mobile.** Hiring and onboarding engineers is significantly easier compared to Dart (Flutter) or requiring separate iOS/Android specialists.

5. **Flutter was a close second.** Its rendering engine gives pixel-perfect consistency and strong performance. However, the lack of an OTA update mechanism is a meaningful disadvantage for a fleet app where drivers cannot easily be asked to update through the App Store. Additionally, the Dart ecosystem for fleet-specific needs (background location, offline SQLite) is less battle-tested than the React Native equivalents.

6. **Fully native was rejected for cost reasons.** Maintaining two codebases doubles engineering effort for a take-home/MVP scope. The marginal performance gains of native do not justify the cost for this application's use case, which is primarily I/O-bound (GPS, network, database) rather than GPU-bound.

### Trade-offs

| Accepted Trade-off | Mitigation |
|---|---|
| JavaScript bridge overhead adds ~2-5ms latency per native call compared to fully native | The new architecture (JSI / TurboModules) eliminates the bridge for critical paths; GPS and SQLite operations already use JSI-based bindings |
| Expo managed workflow limits access to some bleeding-edge native APIs | Expo config plugins and custom dev clients provide native escape hatches; the bare workflow is always available |
| Larger bundle size (~20 MB) compared to fully native (~8 MB) | Acceptable for a B2B driver app distributed to a known fleet; not a consumer app competing on download size |
| React Native's list rendering performance lags behind Flutter for very large datasets | Delivery lists are paginated (typically 10-50 items visible); `FlashList` handles this efficiently |

### Risk Mitigation

- **Risk: Expo drops support for a critical native module.** Mitigation: Expo is backed by a well-funded company with a clear long-term roadmap. The bare workflow provides a full escape hatch. Community modules can be substituted.
- **Risk: Background location tracking breaks on a new OS release.** Mitigation: Pin Expo SDK versions in CI; test on beta OS releases during Apple/Google developer preview windows; maintain a device testing matrix.
- **Risk: Performance bottleneck in the JavaScript thread.** Mitigation: Offload heavy computation (route optimization, batch GPS processing) to native modules or web workers. Use Reanimated for animations to keep them on the UI thread.

---

## 2. State Management Approach

### Decision

**React Context + `useReducer`** for application state (auth, active shift, UI state), combined with a **custom sync engine** backed by SQLite for offline-capable domain data (deliveries, GPS location queue, shift history).

State is intentionally split into two tiers:

- **Tier 1 -- In-memory app state (Context + useReducer):** Auth session, active shift metadata, connectivity status, UI state (selected delivery, map filters). Small, fast, re-renders limited via context splitting.
- **Tier 2 -- Persistent domain state (SQLite + custom sync):** Delivery records, GPS breadcrumb queue, shift logs, proof-of-delivery photos. Accessed via a repository pattern; React components subscribe to query results via custom hooks.

```mermaid
graph TB
    subgraph "Tier 1: In-Memory (React Context)"
        AC[AuthContext<br/>user, tokens]
        SC[ShiftContext<br/>active shift, UI state]
        NC[NetworkContext<br/>isOnline, isSyncing]
    end

    subgraph "Tier 2: Persistent (SQLite)"
        DEL[(deliveries)]
        GPS[(gps_locations)]
        SYNC[(sync_queue)]
        SHIFTS[(shifts)]
    end

    subgraph "React Components"
        SCREENS[Screens]
    end

    subgraph "Sync Engine"
        SE[SyncService<br/>queue processor]
    end

    SCREENS -->|"useApp()"| AC
    SCREENS -->|"useApp()"| SC
    SCREENS -->|"useApp()"| NC
    SCREENS -->|"repository calls"| DEL
    SCREENS -->|"repository calls"| GPS

    SE -->|"read queue"| SYNC
    SE -->|"read data"| DEL
    SE -->|"upload"| API[Backend API]
    NC -->|"online event"| SE

    style AC fill:#e3f2fd,stroke:#1565c0
    style SC fill:#e3f2fd,stroke:#1565c0
    style NC fill:#e3f2fd,stroke:#1565c0
    style DEL fill:#fff3e0,stroke:#ef6c00
    style GPS fill:#fff3e0,stroke:#ef6c00
    style SYNC fill:#fff3e0,stroke:#ef6c00
    style SHIFTS fill:#fff3e0,stroke:#ef6c00
```

### Alternatives Considered

| Criteria | React Context + useReducer | Redux Toolkit | Zustand | MobX | Jotai |
|---|---|---|---|---|---|
| **Bundle Size** | 0 KB (built into React) | ~11 KB (gzipped) | ~1.2 KB (gzipped) | ~16 KB (gzipped) | ~3.5 KB (gzipped) |
| **Boilerplate** | Minimal -- reducers + context providers | Low with RTK, but still more than Context | Very low -- hook-based store creation | Low -- decorators/observables | Minimal -- atom-based |
| **Offline Sync Integration** | Flexible -- custom sync engine reads/writes SQLite directly; no impedance mismatch | Redux-offline exists but is poorly maintained; RTK Query is online-first | No built-in offline story; would need custom middleware | No built-in offline story | No built-in offline story |
| **Learning Curve** | Very low -- standard React patterns | Medium -- actions, reducers, slices, middleware, thunks/sagas | Low -- simple API | Medium -- reactive programming concepts, proxy-based | Low -- atomic model |
| **DevTools** | React DevTools (built-in) | Redux DevTools (excellent -- time travel, action log) | Redux DevTools compatible | MobX DevTools (decent) | Jotai DevTools (basic) |
| **Performance at Scale** | Can suffer from unnecessary re-renders if contexts are not split | Efficient selectors via `useSelector` | Very efficient -- subscriptions are granular | Very efficient -- fine-grained reactivity | Efficient -- atom-level subscriptions |
| **TypeScript Support** | Excellent (native) | Excellent (RTK is TS-first) | Excellent | Good (improved with `makeAutoObservable`) | Excellent |
| **Server State Caching** | Manual | RTK Query (excellent) | Manual (or pair with TanStack Query) | Manual | Manual (or pair with TanStack Query) |

### Justification

1. **The offline sync requirement changes the state management calculus.** In a typical online-first app, Redux Toolkit or Zustand with TanStack Query would be the pragmatic choice. But this is an offline-first fleet tracker. The source of truth for deliveries and GPS data is SQLite, not an in-memory store. Adding Redux or Zustand as a second source of truth for domain data would create synchronization complexity between the store and the database, which is exactly the problem we are trying to solve at the network level.

2. **Two-tier architecture avoids the "dual source of truth" problem.** In-memory Context handles ephemeral app state (auth, UI). SQLite handles persistent domain state. React components access domain data through custom hooks like `useDeliveries()` and `useActiveShift()` that query SQLite and return reactive results. There is exactly one source of truth for each piece of data.

3. **Context + useReducer is sufficient for Tier 1 state.** The app state managed in-memory is small: auth tokens (loaded once from SecureStore), active shift metadata, connectivity status, and a handful of UI flags. This does not require the machinery of Redux. Context splitting (separate providers for auth, shift, and connectivity) prevents unnecessary re-renders.

4. **Bundle size matters less for a B2B driver app, but zero-dependency is still preferred.** Context + useReducer adds 0 KB. Every dependency is a maintenance liability and a potential source of breaking changes during Expo SDK upgrades.

5. **Redux Toolkit was rejected despite its excellent DevTools.** The primary reason is the impedance mismatch with offline-first SQLite. RTK Query assumes an online API as the source of truth. Redux-offline is no longer actively maintained. We would end up fighting the framework rather than leveraging it.

6. **Zustand was the closest alternative.** It is lightweight, has a simple API, and could work well alongside SQLite. However, it does not provide enough value over raw Context for the small amount of in-memory state we manage. If the in-memory state surface grows significantly, migrating from Context to Zustand is a low-cost refactor.

### Trade-offs

| Accepted Trade-off | Mitigation |
|---|---|
| No time-travel debugging (Redux DevTools) for in-memory state | Reducers are pure functions and can be unit-tested exhaustively; React DevTools provides component-level state inspection |
| Context can cause unnecessary re-renders if not carefully structured | Split into multiple fine-grained contexts (AuthContext, ShiftContext, ConnectivityContext); use `React.memo` and `useMemo` at consumer boundaries |
| Custom sync engine requires more upfront implementation than an off-the-shelf solution | The sync engine is scoped to a small domain (deliveries + GPS queue); a well-tested queue-based approach with idempotent server endpoints is straightforward to implement and test |
| No centralized action log for debugging production issues | Implement structured logging in the sync engine and reducers; log state transitions to a local debug log that can be uploaded for crash reports |

### Risk Mitigation

- **Risk: Context re-render performance degrades as the app grows.** Mitigation: Context splitting is already in place. If a specific context grows complex, extract it into Zustand with minimal refactoring cost.
- **Risk: Custom sync engine has bugs that cause data loss.** Mitigation: Comprehensive unit and integration tests for the sync queue. Idempotent server endpoints. Local SQLite WAL mode ensures atomic writes. Conflict resolution strategy is documented and tested.

---

## 3. Local Storage Strategy

### Decision

- **`expo-sqlite`** for all structured domain data: delivery records, shift history, GPS breadcrumb queue, sync metadata, and offline action queue.
- **`expo-secure-store`** for sensitive credentials: JWT access tokens, refresh tokens, and cached credential hashes for offline authentication.

### Alternatives Considered

| Criteria | expo-sqlite (SQLite) | Realm (MongoDB) | WatermelonDB | AsyncStorage | MMKV |
|---|---|---|---|---|---|
| **Data Model** | Relational (SQL tables, joins, indexes) | Object-oriented (schemas, relationships) | Relational (built on SQLite), lazy-loading | Key-value (JSON strings) | Key-value (binary) |
| **Query Performance** | Excellent -- full SQL with indexes, FTS, window functions | Good -- object queries, but no raw SQL | Excellent -- lazy evaluation, SQLite under the hood | Poor -- full deserialization on every read, no indexing | Excellent for key-value; no complex queries |
| **Offline-First Design** | Manual -- must implement sync logic; full control over conflict resolution | Built-in -- Realm Sync with MongoDB Atlas (vendor lock-in) | Built-in -- sync primitives with pull/push adapters | No sync support | No sync support |
| **Expo Compatibility** | First-party (`expo-sqlite` maintained by Expo team) | Requires custom dev client; native module | Requires custom dev client; native module with JSI | First-party (`@react-native-async-storage/async-storage`) | Requires custom dev client (`react-native-mmkv`) |
| **Bundle Size Impact** | Included in Expo (0 additional) | ~2-3 MB native binary | ~1-2 MB native binary | Included in RN (0 additional) | ~0.5 MB native binary |
| **Transaction Support** | Full ACID transactions | ACID transactions | ACID transactions (SQLite) | None | None |
| **Max Recommended Data Size** | Hundreds of MB (production SQLite databases routinely handle GB+) | Hundreds of MB | Hundreds of MB | <6 MB recommended (performance degrades badly) | Tens of MB |
| **Migration Support** | Manual SQL migrations (full control) | Schema versioning with migration blocks | Schema versioning with migration steps | N/A | N/A |
| **Encryption** | SQLCipher extension (requires custom build) | Built-in encryption | SQLCipher extension | None | None |

### Justification

1. **`expo-sqlite` is the natural choice for an Expo-managed project.** It is maintained by the Expo team, requires no custom native modules, and is guaranteed to be compatible with every Expo SDK release. This eliminates the single biggest operational risk: native module version conflicts during SDK upgrades.

2. **Fleet tracking data is inherently relational.** Deliveries have addresses, addresses have GPS coordinates, shifts have many deliveries, GPS breadcrumbs belong to a shift and are ordered by timestamp. SQL provides natural, efficient queries for this data model:
   ```sql
   SELECT d.*, a.latitude, a.longitude
   FROM deliveries d
   JOIN addresses a ON d.address_id = a.id
   WHERE d.shift_id = ? AND d.status != 'completed'
   ORDER BY d.sequence_number;
   ```

3. **The GPS breadcrumb queue requires high-throughput writes.** SQLite in WAL (Write-Ahead Logging) mode handles concurrent reads and writes efficiently. GPS points are inserted every 5-30 seconds during active tracking; SQLite can handle this write frequency without blocking UI reads. AsyncStorage would be catastrophically slow for this use case.

4. **Custom sync gives us full control over conflict resolution.** Realm Sync would provide automatic synchronization with MongoDB Atlas, but it introduces vendor lock-in to MongoDB's cloud infrastructure. Our backend may use PostgreSQL, DynamoDB, or another data store. A custom sync engine over SQLite lets us implement exactly the conflict resolution strategy the business requires (e.g., last-writer-wins for delivery status, server-wins for route assignments, append-only for GPS breadcrumbs).

5. **WatermelonDB was a strong alternative.** It builds on SQLite, adds lazy loading for better list performance, and provides sync primitives. However, it requires a custom dev client (breaking Expo Go compatibility during development), and its sync protocol imposes opinions about how the server must respond. For a take-home assignment scope, raw `expo-sqlite` with a thin repository layer provides more transparency and fewer abstractions to debug.

6. **`expo-secure-store` for credentials is a security requirement, not a preference.** JWT tokens stored in AsyncStorage or SQLite are accessible to any code running in the JavaScript context. `expo-secure-store` uses the iOS Keychain and Android Keystore, which are hardware-backed secure enclaves on supported devices. This is the minimum acceptable security posture for authentication tokens.

7. **MMKV was considered for non-sensitive preferences** (theme, last-viewed screen, feature flags). It is extremely fast for key-value access. However, adding a native dependency for simple preferences is not justified when SQLite can store a `preferences` table and AsyncStorage can handle the minimal key-value needs that remain.

### Trade-offs

| Accepted Trade-off | Mitigation |
|---|---|
| No built-in sync engine (unlike Realm or WatermelonDB) | Custom sync engine is scoped to a small, well-defined domain; queue-based design with idempotent operations is straightforward |
| SQL migrations must be managed manually | Implement a versioned migration runner that executes on app startup; each migration is a numbered SQL file tested in CI |
| No lazy loading (unlike WatermelonDB) | Delivery lists are small (10-100 items per shift); GPS breadcrumbs are queried by time window; pagination handles any remaining performance concerns |
| SQLite does not encrypt at rest by default | Acceptable for delivery metadata; sensitive data (tokens) is in SecureStore; if full database encryption is required, SQLCipher can be added via a custom dev client |

### Risk Mitigation

- **Risk: Database corruption from app crash during write.** Mitigation: WAL mode with `PRAGMA journal_mode=WAL` ensures atomic commits. SQLite is one of the most battle-tested databases in the world.
- **Risk: SQLite performance degrades with large GPS history.** Mitigation: Index on `(shift_id, timestamp)`; purge synced breadcrumbs older than 7 days; partition by shift.
- **Risk: Schema migration fails on a production device.** Mitigation: Wrap each migration in a transaction; if it fails, roll back and report to error tracking; the app continues on the previous schema version until a fix is deployed via OTA.

---

## 4. Map SDK Choice

### Decision

**`react-native-maps`** wrapping platform-native map SDKs: Google Maps on Android and Apple Maps on iOS.

### Alternatives Considered

| Criteria | react-native-maps (Google/Apple) | Mapbox (react-native-mapbox-gl) | Google Maps (standalone) | HERE Maps |
|---|---|---|---|---|
| **React Native Integration** | Excellent -- most mature RN map library; declarative `<MapView>`, `<Marker>`, `<Polyline>` components | Good -- community-maintained; API is lower-level | N/A without react-native-maps wrapper | Poor -- no official RN library; requires native bridges |
| **Cost** | Free (Apple Maps on iOS); Google Maps: $7/1000 loads after $200/month credit | Free tier: 25K map loads/month; then $0.04/1000 loads; higher for navigation | Same as react-native-maps Google backend | Pay-per-use; pricing varies by feature |
| **Offline Map Tiles** | Apple Maps: system-managed caching; Google Maps: limited caching, no true offline tiles | Excellent -- first-class offline tile packs, style customization | Limited caching only | Good offline tile support |
| **Custom Styling** | Google Maps: JSON style config; Apple Maps: limited (system styles only) | Excellent -- Mapbox GL styles (vector tiles, full customization) | Full JSON style customization | Moderate customization |
| **Performance (Many Markers)** | Good with clustering; native rendering for markers | Excellent -- GPU-accelerated vector rendering; better for thousands of markers | Same as react-native-maps | Good |
| **Turn-by-Turn Navigation** | Not included (would require Google Directions API or Mapbox Navigation) | Available via Mapbox Navigation SDK (additional cost) | Available via Google Directions API | Available via HERE SDK |
| **Expo Compatibility** | Compatible via config plugin; works in Expo managed workflow | Requires custom dev client | Via react-native-maps | Requires custom native development |
| **Driver-Relevant Features** | Traffic layer, route polylines, real-time location marker | Traffic, 3D terrain, route simulation | Traffic, Street View, route optimization | Traffic, truck routing, fleet-specific features |

### Justification

1. **`react-native-maps` is the most mature map library in the React Native ecosystem.** It has been maintained for over 8 years, has 15K+ GitHub stars, and is used in production by thousands of apps. Its declarative API (`<MapView>`, `<Marker>`, `<Polyline>`) integrates naturally with React component patterns.

2. **Platform-native maps provide the best baseline user experience.** On iOS, Apple Maps integrates seamlessly with the system (smooth scrolling, native gestures, familiar look). On Android, Google Maps is the standard. Drivers are already familiar with these map experiences from their personal use.

3. **Cost is a significant factor for a fleet platform.** Apple Maps on iOS is completely free with no API key or usage limits. Google Maps on Android provides a $200/month free credit, which covers approximately 28,500 map loads -- sufficient for a fleet of several hundred drivers. Mapbox's free tier is generous but the per-load cost beyond it adds up for a fleet with many active drivers.

4. **This app does not require offline map tiles.** Fleet drivers operate in areas with cellular connectivity (urban/suburban delivery zones). The map is used for real-time delivery visualization, not wilderness navigation. System-level map tile caching on both platforms handles brief connectivity gaps. If offline tiles become a requirement (e.g., rural fleet operations), Mapbox would be reconsidered.

5. **Mapbox was the strongest alternative.** Its vector tile rendering is superior for custom styling and handles large marker counts more efficiently via GPU acceleration. Its offline tile packs are production-grade. However, the additional complexity (custom dev client requirement, Mapbox account/token management, higher cost at scale) is not justified for the current use case. The migration path from `react-native-maps` to Mapbox is well-documented if needs change.

6. **HERE Maps was considered for its fleet-specific features** (truck routing, weight/height restrictions, fleet management APIs). However, the lack of an official React Native library makes integration significantly more expensive in developer time. HERE's strengths are better leveraged on the backend for route optimization rather than in the mobile map rendering layer.

### Trade-offs

| Accepted Trade-off | Mitigation |
|---|---|
| No true offline map tiles (Google Maps limitation on Android) | System caching handles brief offline periods; drivers in coverage areas; add Mapbox later if rural fleet support is needed |
| Limited custom styling on Apple Maps (iOS) | Fleet tracking does not require heavy map customization; route polylines and markers are the primary visual elements, and these are fully customizable |
| Performance degrades with 500+ markers on screen | Implement marker clustering via `react-native-map-clustering`; drivers typically see 10-50 delivery markers at most |
| Google Maps API key must be managed and secured | Store API key in environment config; restrict key to the app's bundle ID in Google Cloud Console; monitor usage alerts |

### Risk Mitigation

- **Risk: Google Maps pricing changes.** Mitigation: The `react-native-maps` abstraction layer means switching to Mapbox requires changing the map provider prop and adjusting tile configuration, not a full rewrite.
- **Risk: `react-native-maps` becomes unmaintained.** Mitigation: The library wraps platform-native SDKs, which limits the maintenance surface. Expo has shown willingness to fork and maintain critical community libraries.
- **Risk: Map performance issues with real-time GPS trail rendering.** Mitigation: Throttle polyline updates to 1 per second; simplify polyline geometry using the Douglas-Peucker algorithm for trails longer than 1000 points.

---

## 5. Authentication and Session Management

### Decision

**JWT-based authentication** with short-lived access tokens (15-minute expiry) and long-lived refresh tokens (30-day expiry), stored in **`expo-secure-store`** (iOS Keychain / Android Keystore). Supports optional biometric authentication for session resumption and cached credential verification for offline login.

### Architecture

```mermaid
sequenceDiagram
    participant D as Driver App
    participant SS as SecureStore
    participant API as Backend API

    rect rgb(232, 245, 233)
        Note over D,API: Online Login Flow
        D->>API: POST /auth/login (email, password)
        API-->>D: { accessToken (15m), refreshToken (30d) }
        D->>SS: Store tokens securely
    end

    rect rgb(227, 242, 253)
        Note over D,API: API Request with Token Refresh
        D->>API: GET /api/resource (Bearer accessToken)
        alt Token Valid
            API-->>D: 200 OK + data
        else Token Expired (401)
            D->>SS: Read refreshToken
            D->>API: POST /auth/refresh (refreshToken)
            API-->>D: New { accessToken, refreshToken }
            Note over API: Old refresh token invalidated
            D->>SS: Store new tokens
            D->>API: Retry original request
            API-->>D: 200 OK + data
        end
    end

    rect rgb(255, 243, 224)
        Note over D,SS: Offline Login Flow
        D->>SS: Check for valid refresh token
        alt Valid token exists
            SS-->>D: Token + cached user profile
            Note over D: Grant offline session
        else No valid token
            SS-->>D: No token
            Note over D: Require online login
        end
    end
```

### Design Decisions

**Token Rotation:** Every refresh token usage generates a new refresh token and invalidates the old one. This limits the damage window if a refresh token is compromised. The server maintains a token family; if a previously-rotated token is reused, the entire family is invalidated (detecting token theft).

**Biometric Authentication (Optional):** On devices with Face ID, Touch ID, or Android BiometricPrompt, the driver can opt into biometric unlock. The flow:
1. After initial login, store a "session key" in `expo-secure-store` with `requireAuthentication: true`.
2. On subsequent app opens, prompt for biometric verification.
3. If biometric succeeds, the session key is released by the OS, and the app uses the stored refresh token to obtain a new access token.
4. This avoids storing the driver's password; the biometric gate protects access to the already-stored refresh token.

**Offline Authentication:** Fleet drivers frequently operate in areas with spotty connectivity. The app must not lock them out during temporary offline periods.
1. On successful online login, cache the user profile, permissions, and a `bcrypt` hash of credentials in `expo-secure-store`.
2. If the app starts offline and a valid (non-expired) refresh token exists in secure storage, grant an offline session immediately.
3. If the refresh token has expired but the driver enters credentials, verify against the cached hash locally. Grant a limited offline session that queues all state changes for sync.
4. On reconnection, perform a full token refresh and sync queued changes.

**Session Persistence Across App Restarts:** Tokens in `expo-secure-store` persist across app restarts and device reboots (they are stored in the OS keychain/keystore, not in app memory). On app launch:
1. Check for a stored access token. If present and not expired, use it.
2. If the access token is expired, attempt a silent refresh using the stored refresh token.
3. If the refresh fails (network error), fall back to the offline session flow.
4. If the refresh fails (401 -- token revoked), redirect to the login screen.

### Alternatives Considered

| Approach | Pros | Cons | Verdict |
|---|---|---|---|
| **JWT (access + refresh)** | Stateless verification, works offline, standard protocol | Token revocation requires server-side deny list; token size is larger than opaque tokens | **Selected** -- best fit for offline-first mobile |
| **Opaque tokens + server session** | Simple revocation (delete server session), small token size | Every API call requires server round-trip to validate; completely broken offline | Rejected -- incompatible with offline-first |
| **OAuth 2.0 + PKCE (via Auth0/Okta)** | Industry-standard, MFA support, SSO, managed infrastructure | Adds third-party dependency, WebView-based login flow, vendor lock-in, poor offline story | Rejected for MVP -- consider for enterprise tier |
| **Certificate-based mutual TLS** | Very strong security, no token to steal | Complex certificate distribution to driver devices, renewal logistics | Rejected -- operational complexity too high for MVP |

### Trade-offs

| Accepted Trade-off | Mitigation |
|---|---|
| JWTs cannot be instantly revoked (stateless by design) | Short 15-minute access token expiry limits the revocation window; server maintains a deny list for refresh tokens; critical revocation (stolen device) invalidates the entire token family |
| Cached credential hash for offline login is a security risk if the device is compromised | `expo-secure-store` uses hardware-backed keychain/keystore with device-level encryption; offline sessions have restricted permissions (read-only for sensitive data); biometric gate adds a second factor |
| Refresh token rotation adds complexity | Implemented as a reusable `TokenManager` service with retry logic; token family tracking on the server prevents replay attacks |
| Biometric auth is optional and device-dependent | Graceful degradation: if biometrics are unavailable, fall back to stored refresh token (no biometric gate) or manual login |

### Risk Mitigation

- **Risk: Refresh token stolen from a compromised device.** Mitigation: Token rotation ensures each refresh token is single-use. If a stolen token is used after the legitimate client has already rotated, the server detects the reuse and invalidates the entire token family, forcing re-authentication on all sessions.
- **Risk: Offline credential cache is brute-forced.** Mitigation: `bcrypt` with cost factor 12 makes brute-forcing computationally expensive. The cache is stored in `expo-secure-store`, which is protected by the device's lock screen and hardware security module.
- **Risk: Driver device is lost or stolen.** Mitigation: Backend admin API endpoint to revoke all tokens for a driver; MDM (Mobile Device Management) integration can remote-wipe the app's keychain entries.

---

## 6. Background GPS Tracking

### Decision

**`expo-location`** for location services combined with **`expo-task-manager`** for background task execution. GPS points are collected in the background, batched in a SQLite queue, and synced to the server when connectivity is available.

```mermaid
flowchart TB
    subgraph "Foreground (App Active)"
        FG_LOC["expo-location<br/>watchPositionAsync<br/>High Accuracy, 10s interval"]
    end

    subgraph "Background (App Minimized)"
        BG_TASK["expo-task-manager<br/>Background Location Task"]
        BG_LOC["expo-location<br/>startLocationUpdatesAsync<br/>Balanced Accuracy, 30s interval"]
    end

    subgraph "Local Storage"
        DB[(SQLite<br/>gps_locations table)]
    end

    subgraph "Sync Engine"
        BATCH["Batch Processor<br/>50 points per upload"]
        NET{Network<br/>Available?}
    end

    subgraph "Server"
        API[REST API<br/>POST /gps/batch]
    end

    FG_LOC -->|"save each point"| DB
    BG_TASK --> BG_LOC
    BG_LOC -->|"save each point"| DB

    DB -->|"read unsynced"| BATCH
    BATCH --> NET
    NET -->|"Yes"| API
    NET -->|"No"| DB

    style FG_LOC fill:#e8f5e9,stroke:#2e7d32
    style BG_LOC fill:#fff3e0,stroke:#ef6c00
    style DB fill:#fce4ec,stroke:#c62828
    style API fill:#e3f2fd,stroke:#1565c0
```

### Platform-Specific Implementation

#### iOS Background Modes

iOS is the more restrictive platform for background execution. The following configuration is used:

```json
// app.json (Expo config)
{
  "expo": {
    "ios": {
      "infoPlist": {
        "UIBackgroundModes": ["location", "fetch"],
        "NSLocationAlwaysAndWhenInUseUsageDescription": "FleetTracker needs your location to track deliveries and optimize routes while the app is in the background.",
        "NSLocationWhenInUseUsageDescription": "FleetTracker needs your location to show your position on the map and navigate to deliveries."
      }
    }
  }
}
```

- **"Always" location permission** is requested only when the driver starts a shift. The app explains why background tracking is needed before the system permission dialog appears.
- **Significant location change monitoring** is used as a fallback if the driver revokes "Always" permission to "While Using." This provides coarser updates (~500m accuracy) but still tracks the driver's general route.
- **Background task via `expo-task-manager`** processes location updates in the background. iOS allows approximately 10 seconds of execution per location update in the background.

#### Android Foreground Service

Android requires a persistent notification for continuous background location access:

- A **foreground service** is started when the driver begins a shift. This displays a persistent notification (e.g., "FleetTracker -- Tracking your route") that the driver cannot dismiss.
- The foreground service ensures the app is not killed by the Android battery optimizer.
- **`ACCESS_BACKGROUND_LOCATION`** permission is requested on Android 10+ with a clear explanation of why it is needed.
- On Android 12+, the **exact alarm permission** is not needed; the foreground service handles scheduling.

#### Battery Optimization Strategy

Background GPS is the single largest battery drain in the app. The following strategies minimize impact:

| Strategy | Implementation | Battery Impact |
|---|---|---|
| **Adaptive tracking interval** | Highway/fast movement: GPS every 5 seconds; urban/slow movement: every 15 seconds; stationary (>2 min): every 60 seconds | Reduces GPS radio activation by 60-80% during stops |
| **Accuracy downgrade when stationary** | Switch from `Accuracy.Highest` to `Accuracy.Balanced` when speed < 2 m/s for > 2 minutes | Allows the OS to use Wi-Fi/cell positioning instead of GPS hardware |
| **Distance filter** | Minimum 10-meter displacement before a new point is recorded | Eliminates GPS noise while stationary |
| **Batch uploads** | Queue GPS points in SQLite; upload in batches of 50-100 points every 30 seconds (or when batch is full) | Reduces network radio activation; each radio wake costs significant battery |
| **Kill redundant points** | Douglas-Peucker simplification on the client before upload | Reduces data volume by 40-60% without meaningful accuracy loss for route visualization |

### Alternatives Considered

| Approach | Pros | Cons | Verdict |
|---|---|---|---|
| **expo-location + expo-task-manager** | Expo-managed, works in managed workflow, well-documented, active maintenance | Abstraction limits fine-grained control; iOS background execution time is constrained | **Selected** -- best balance of Expo compatibility and capability |
| **react-native-background-geolocation** (transistorsoft) | Most feature-rich RN location library; geofencing, activity recognition, motion detection, sophisticated battery management | $300/year commercial license; requires custom dev client; adds significant native complexity | Rejected for MVP -- consider if advanced geofencing is needed later |
| **Custom native modules (CLLocationManager / FusedLocationProvider)** | Maximum control over every platform-specific behavior | Two separate implementations; maintenance burden; breaks Expo managed workflow | Rejected -- only justified if expo-location has a blocking limitation |
| **Periodic background fetch** | Simple to implement; no foreground service needed on Android | iOS: minimum 15-minute interval, not guaranteed; Android: similar limitations; completely unsuitable for real-time fleet tracking | Rejected -- insufficient update frequency |

### Trade-offs

| Accepted Trade-off | Mitigation |
|---|---|
| `expo-location` provides less granular control than `react-native-background-geolocation` | The adaptive interval strategy and distance filter provide sufficient battery optimization for fleet use; advanced features like geofencing can be added via `expo-location`'s geofencing API |
| iOS limits background execution to ~10 seconds per location update | GPS point is immediately written to SQLite (< 1ms); batch sync is deferred to the next foreground period or background fetch; no processing exceeds the 10-second window |
| Android foreground service notification cannot be dismissed by the driver | This is actually a feature for fleet compliance -- the driver and dispatch both know tracking is active; the notification includes useful info (current shift, delivery count) |
| Aggressive battery optimization by OEM Android ROMs (Xiaomi, Samsung, Huawei) may kill the foreground service | Document per-OEM battery settings in the driver onboarding guide; use `react-native-background-fetch` as a heartbeat to detect if tracking has stopped; alert the driver to restart |

### Risk Mitigation

- **Risk: Apple rejects the app for requesting "Always" location without sufficient justification.** Mitigation: Provide a detailed `NSLocationAlwaysAndWhenInUseUsageDescription` string; include a pre-permission screen explaining the fleet tracking use case; request "Always" only when the driver actively starts a shift.
- **Risk: GPS drift in urban canyons or parking garages causes inaccurate tracking.** Mitigation: Apply a Kalman filter to smooth GPS readings; discard points with accuracy > 50 meters; use speed-based sanity checks (discard points implying > 200 km/h).
- **Risk: Battery drain leads to driver complaints and app uninstalls.** Mitigation: The adaptive tracking interval reduces GPS usage by 60-80% during stops; display battery usage in the app settings so drivers can see the actual impact; target < 5% battery per hour of active tracking.

---

## 7. Navigation

### Decision

**React Navigation v6+** with the **native stack navigator** (`@react-navigation/native-stack`) as the primary navigation engine. Deep linking is configured for push notification routing and external URL handling.

### Navigation Architecture

```mermaid
graph TB
    ROOT["RootNavigator<br/>(native-stack)"]

    ROOT -->|"!authenticated"| AUTH["AuthStack"]
    ROOT -->|"authenticated"| MAIN["MainStack"]

    AUTH --> LOGIN["LoginScreen"]

    MAIN --> TABS["BottomTabNavigator"]
    MAIN --> DETAIL["DeliveryDetailScreen<br/>(modal push)"]

    TABS --> SHIFT_TAB["ShiftTab"]
    TABS --> MAP_TAB["MapTab"]
    TABS --> PROFILE_TAB["ProfileTab"]

    SHIFT_TAB --> SHIFT["ShiftScreen<br/>Today's deliveries"]
    MAP_TAB --> MAP["MapScreen<br/>Delivery locations + GPS"]
    PROFILE_TAB --> PROFILE["ProfileScreen<br/>Sync status + settings"]

    SHIFT -->|"tap delivery"| DETAIL

    style ROOT fill:#f5f5f5,stroke:#333
    style AUTH fill:#ffebee,stroke:#c62828
    style MAIN fill:#e8f5e9,stroke:#2e7d32
    style TABS fill:#e3f2fd,stroke:#1565c0
    style DETAIL fill:#fff3e0,stroke:#ef6c00
```

### Alternatives Considered

| Criteria | React Navigation v6+ | Expo Router (file-based) | React Native Navigation (Wix) | Native Navigation (per-platform) |
|---|---|---|---|---|
| **Architecture** | Component-based, imperative + declarative API | File-system routing (like Next.js), built on React Navigation | Fully native navigation controllers, JS bridge for configuration | UINavigationController (iOS), Fragment/Activity (Android) |
| **Performance** | Native stack screens via `react-native-screens`; near-native transitions | Same as React Navigation (uses it under the hood) | Best -- every screen is a native view controller | Best -- native by definition |
| **Deep Linking** | Built-in linking configuration with path mapping | Automatic deep linking from file structure | Supported but more complex configuration | Platform-specific implementation |
| **Expo Compatibility** | First-class -- Expo recommends it; fully compatible with managed workflow | First-class -- built by Expo team, tightly integrated | Requires custom dev client; complex Expo integration | N/A -- breaks cross-platform |
| **Type Safety** | Good with manual type definitions for each navigator | Good -- generates types from file structure | Moderate -- TypeScript support has improved | N/A |
| **Community & Ecosystem** | Largest -- most tutorials, Stack Overflow answers, third-party integrations | Growing rapidly -- newer but Expo team actively promotes | Moderate -- dedicated user base, but smaller than React Navigation | Platform-specific communities |
| **Flexibility** | High -- custom navigators, custom transitions, dynamic routes | Moderate -- file-based convention can be restrictive for complex flows | High -- full native navigation stack manipulation | Highest |
| **Learning Curve** | Low-Medium -- well-documented, familiar patterns | Low -- file-based routing is intuitive for web developers | Medium-High -- native concepts, platform-specific behavior | High -- two platforms to learn |

### Justification

1. **React Navigation is the de facto standard.** It is used by the majority of React Native applications in production, recommended by the React Native team, and supported by Expo. The ecosystem of compatible libraries (bottom sheets, drawers, shared element transitions) is the largest.

2. **Native stack navigator provides near-native performance.** `@react-navigation/native-stack` uses `react-native-screens` under the hood, which creates actual native `UINavigationController` (iOS) and `Fragment` (Android) instances. Screen transitions are handled by the OS, not JavaScript-driven animations. This eliminates the historical performance criticism of React Navigation.

3. **Expo Router was a strong alternative** and would be the recommendation for a greenfield project starting today. Its file-based routing is elegant and reduces boilerplate. However, React Navigation v6+ provides more flexibility for the fleet tracker's navigation patterns, which include:
   - Conditional stacks (auth vs. main) based on authentication state.
   - Modal presentation for delivery details and camera capture.
   - Programmatic navigation from push notification handlers and deep links.
   - Custom tab bar with shift-status indicator.

   Expo Router can handle all of these, but React Navigation's imperative API makes some of these patterns more straightforward, especially programmatic navigation from outside the component tree (e.g., from a background task or notification handler).

4. **React Native Navigation (Wix) was rejected** despite its superior native performance. It requires a custom dev client, has a fundamentally different architecture (native-first, not React-first), and its API is less intuitive for React developers. The performance difference with `@react-navigation/native-stack` is negligible for this app's navigation patterns.

### Deep Linking Configuration

Push notifications are a critical driver communication channel. When a driver receives a notification (new delivery assigned, route change, dispatch message), tapping it must navigate directly to the relevant screen.

```typescript
// Deep linking configuration
const linking = {
  prefixes: ['fleettracker://', 'https://fleet.example.com'],
  config: {
    screens: {
      Main: {
        screens: {
          DashboardTab: {
            screens: {
              DeliveryDetail: 'delivery/:deliveryId',
            },
          },
          MapTab: {
            screens: {
              Map: 'map',
            },
          },
          ShiftTab: {
            screens: {
              Shift: 'shift/:shiftId',
            },
          },
        },
      },
    },
  },
};

// Push notification handler (outside component tree)
Notifications.addNotificationResponseReceivedListener((response) => {
  const { deliveryId, type } = response.notification.request.content.data;
  if (type === 'new_delivery') {
    navigationRef.navigate('Main', {
      screen: 'DashboardTab',
      params: {
        screen: 'DeliveryDetail',
        params: { deliveryId },
      },
    });
  }
});
```

The `navigationRef` pattern allows navigation from outside the React component tree, which is essential for handling push notifications that arrive when the app is in the background or killed.

### Trade-offs

| Accepted Trade-off | Mitigation |
|---|---|
| React Navigation requires manual type definitions for navigation params | Define a centralized `RootStackParamList` type; enforce via TypeScript strict mode; generate types with `@react-navigation/native-stack`'s generic helpers |
| File-based routing (Expo Router) would reduce boilerplate | The fleet tracker has a relatively small number of screens (~12); the boilerplate difference is minimal; migration to Expo Router is possible later |
| Deep linking configuration is verbose for nested navigators | Centralize linking config in a single file; test deep links in CI with `@react-navigation/native`'s `getStateFromPath` utility |
| Push notification navigation requires the `navigationRef` pattern, which bypasses React's declarative model | Encapsulate all imperative navigation in a `NavigationService` singleton; unit test each deep link path |

### Risk Mitigation

- **Risk: Navigation state becomes inconsistent after a deep link when the app is cold-started.** Mitigation: React Navigation's `initialState` restoration handles this; the linking configuration provides fallback screens if a deep link target is invalid.
- **Risk: React Navigation v7 introduces breaking changes.** Mitigation: Pin the major version in `package.json`; React Navigation has a strong deprecation policy with codemods for major upgrades.
- **Risk: Complex nested navigation makes testing difficult.** Mitigation: Use `@react-navigation/native`'s `NavigationContainer` with a custom `initialState` in tests; integration tests verify each navigation flow end-to-end.

---

## Summary of Key Decisions

| Domain | Decision | Primary Justification |
|---|---|---|
| Framework | React Native (Expo) | Team velocity, OTA updates, single codebase, large talent pool |
| State Management | Context + useReducer (app state) + SQLite (domain state) | Offline-first architecture requires SQLite as source of truth; avoids dual source of truth |
| Local Storage | expo-sqlite + expo-secure-store | First-party Expo support, relational data model, hardware-backed credential storage |
| Maps | react-native-maps | Most mature RN library, platform-native UX, cost-effective |
| Authentication | JWT with refresh token rotation | Stateless verification works offline, token rotation limits compromise window |
| Background GPS | expo-location + expo-task-manager | Expo-managed workflow compatible, adaptive tracking minimizes battery drain |
| Navigation | React Navigation v6+ (native stack) | De facto standard, near-native performance, deep linking for push notifications |

---

*This document reflects decisions made for the MVP/take-home scope. Production deployment would warrant re-evaluation of: Mapbox for offline tiles (rural fleets), react-native-background-geolocation for advanced geofencing, Expo Router for file-based routing convention, and OAuth 2.0 via an identity provider for enterprise SSO.*
