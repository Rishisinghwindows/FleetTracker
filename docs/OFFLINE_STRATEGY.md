# Fleet Tracking Platform - Offline Strategy

> **Version:** 1.0
> **Last Updated:** February 2026
> **Platform:** React Native (Expo) with expo-sqlite
> **App:** FleetTracker

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Offline Operations Matrix](#2-offline-operations-matrix)
3. [Conflict Resolution](#3-conflict-resolution)
4. [Queue Management](#4-queue-management)
5. [User Feedback During Offline Mode](#5-user-feedback-during-offline-mode)
6. [Specific Scenarios](#6-specific-scenarios)
7. [Architecture Diagrams](#7-architecture-diagrams)
8. [Implementation Reference](#8-implementation-reference)

---

## 1. Executive Summary

FleetTracker serves drivers who deliver fuel to **Hubs** and **Terminals** across geographically dispersed routes. These drivers routinely operate in areas with poor or nonexistent cellular connectivity -- rural stretches, underground fueling depots, and remote terminal locations. The offline strategy ensures that **no driver action is ever lost**, that the app remains fully functional for all critical workflows without a network connection, and that data integrity is preserved when connectivity returns.

### Design Principles

| Principle | Description |
|---|---|
| **Offline-First** | The app is designed to work offline by default. Network is treated as an enhancement, not a requirement. |
| **No Data Loss** | Every driver action is persisted locally in SQLite before any network request is attempted. |
| **Optimistic UI** | The user sees immediate feedback for all actions. Sync happens transparently in the background. |
| **Graceful Degradation** | Features degrade progressively -- full offline, then queued operations, then online-only -- rather than failing abruptly. |
| **Battery Awareness** | Offline operations are designed to minimize battery drain through adaptive GPS frequency and batched uploads. |

### Technology Stack

- **Local Database:** `expo-sqlite` (SQLite on-device)
- **Network Detection:** `@react-native-community/netinfo`
- **Background Tasks:** `expo-task-manager` + `expo-background-fetch`
- **File System:** `expo-file-system` for cached assets (map tiles, photos)
- **Location:** `expo-location` with background location tracking

---

## 2. Offline Operations Matrix

### 2.1 Full Offline Operations

These operations work entirely without any network connection. All data is read from and written to the local SQLite database.

| Operation | Data Source | Storage | Notes |
|---|---|---|---|
| View current shift details | Local SQLite | Pre-synced on shift start | Shift data cached at login/assignment |
| View delivery list | Local SQLite | Pre-synced on shift start | Full delivery manifest stored locally |
| View delivery details | Local SQLite | Pre-synced on shift start | Includes hub/terminal address, quantities, instructions |
| GPS tracking | Device GPS sensor | Local SQLite queue | Coordinates stored with timestamps; no network needed |
| Mark delivery complete | Local SQLite | Write to local + sync queue | Optimistic update; queued for server sync |
| Mark delivery failed | Local SQLite | Write to local + sync queue | Includes failure reason; queued for server sync |
| Capture delivery photo | Device camera | Local file system | Photo saved to app sandbox; path stored in SQLite |
| Capture signature | Touch input | Local file system | Signature image saved locally; path queued for upload |
| View map (cached tiles) | Local tile cache | `expo-file-system` | Map tiles pre-downloaded for known routes |
| Navigate to destination | Cached route data | Local SQLite | Routes pre-cached when shift is assigned |
| Add delivery notes | User input | Local SQLite | Free-text notes stored locally |
| View past delivery history | Local SQLite | Cached from prior syncs | Last 30 days of delivery history retained |

### 2.2 Partial Offline Operations (Queued)

These operations are performed locally and queued for synchronization when connectivity returns. The driver sees immediate results, but the server is not updated until the device goes online.

| Operation | Local Action | Sync Behavior | Priority |
|---|---|---|---|
| Delivery status updates | Written to SQLite immediately | Queued as CRITICAL priority | CRITICAL |
| GPS coordinate batch upload | Accumulated in local buffer | Batched upload every 30s when online, or on reconnect | HIGH |
| Photo uploads | Saved to local file system | Uploaded in order of delivery completion | MEDIUM |
| Signature uploads | Saved to local file system | Uploaded alongside delivery completion data | MEDIUM |
| Fuel quantity adjustments | Written to SQLite | Queued with delivery update payload | CRITICAL |
| Delivery notes sync | Written to SQLite | Batched with delivery status updates | HIGH |
| Odometer readings | Written to SQLite | Batched with GPS data | HIGH |
| Analytics events | Written to SQLite | Uploaded in background when idle | LOW |

### 2.3 Online-Only Operations

These operations require an active network connection and cannot be performed offline.

| Operation | Reason | Fallback |
|---|---|---|
| First-time login / authentication | Requires server credential validation and token issuance | Show "Connect to internet to sign in" message |
| Receive new shift assignments | Server-initiated push of new data | App displays last known shift; polls on reconnect |
| Real-time admin communication | Requires WebSocket / live channel | Messages queued server-side; delivered on reconnect |
| Push notification receipt | Requires APNS/FCM connection | Notifications delivered when device reconnects |
| Download new map tiles | Requires tile server access | App uses previously cached tiles; shows coverage boundary |
| Software updates | Requires app store / OTA connection | Update prompt shown on next online session |
| Admin dashboard sync | Server-to-client bulk data | Incremental sync on reconnect |

### 2.4 Consolidated Capability Matrix

```
+----------------------------------+----------+---------+---------+
| Operation                        | Offline  | Queued  | Online  |
+----------------------------------+----------+---------+---------+
| View shift & deliveries          |    OK    |    --   |   OK    |
| GPS tracking                     |    OK    |  QUEUE  |   OK    |
| Mark delivery complete/failed    |    OK    |  QUEUE  |   OK    |
| View cached map                  |    OK    |    --   |   OK    |
| Navigate (cached routes)         |    OK    |    --   |   OK    |
| Capture photo/signature          |    OK    |  QUEUE  |   OK    |
| Add delivery notes               |    OK    |  QUEUE  |   OK    |
| Delivery status sync to server   |    --    |  QUEUE  |   OK    |
| GPS batch upload                 |    --    |  QUEUE  |   OK    |
| Photo/signature upload           |    --    |  QUEUE  |   OK    |
| First-time login                 |    --    |    --   |   OK    |
| Receive new shift assignments    |    --    |    --   |   OK    |
| Real-time admin communication    |    --    |    --   |   OK    |
| Push notification receipt        |    --    |    --   |   OK    |
| Download new map tiles           |    --    |    --   |   OK    |
+----------------------------------+----------+---------+---------+

Legend:  OK = Fully functional   QUEUE = Queued for sync   -- = Not available
```

---

## 3. Conflict Resolution

### 3.1 Overview

Conflicts arise when data is modified both on the device (while offline) and on the server (by an admin or another driver) before synchronization occurs. The conflict resolution system uses a combination of strategies, selected based on the data type and business rules.

### 3.2 Resolution Strategies

| Strategy | When Used | Description |
|---|---|---|
| **Server-Wins** | Shift assignments, route changes, delivery reassignment | The server's version takes precedence. Used for administrative decisions that override driver actions. |
| **Client-Wins** | GPS data, driver-initiated timestamps, on-device sensor data | The client's version takes precedence. Used for data that originates solely from the driver's device. |
| **Field-Level Merge** | Delivery records with mixed updates | Individual fields are merged independently. Non-conflicting fields from both sides are preserved. |
| **Manual Resolution** | True conflicts where automated merge is unsafe | The conflict is flagged for admin review. Both versions are preserved until resolved. |

### 3.3 Conflict Scenarios

#### Scenario 1: Driver Completes Delivery Offline, Admin Reassigns

**Situation:** Driver A marks delivery #1042 as complete while offline. Meanwhile, the admin reassigns delivery #1042 to Driver B.

**Resolution:**
1. When Driver A reconnects, the sync engine detects that delivery #1042 has been reassigned (server version differs).
2. **Server-wins** for the reassignment -- delivery #1042 is now assigned to Driver B.
3. Driver A's completion data (timestamp, photo, signature, quantity, notes) is **preserved in an audit record** linked to the delivery.
4. Admin is notified: "Driver A completed delivery #1042 while offline, but it was reassigned to Driver B."
5. Driver A sees a notification: "Delivery #1042 was reassigned. Your completion data has been saved for review."

```
Driver A (offline)          Server                    Driver B
     |                         |                         |
     |-- Complete #1042 ------>|                         |
     |   (stored locally)      |                         |
     |                         |-- Reassign to B ------->|
     |                         |                         |
     |== RECONNECT ==========>|                         |
     |                         |                         |
     |-- Sync completion ----->|                         |
     |                         |-- Detect conflict       |
     |                         |-- Server-wins (reassign)|
     |                         |-- Archive A's data      |
     |                         |-- Notify admin          |
     |<-- Conflict resolved ---|                         |
     |   "Reassigned. Data     |                         |
     |    saved for audit."    |                         |
```

#### Scenario 2: Two Drivers Update Same Delivery

**Situation:** Due to an edge case (duplicate assignment or system error), both Driver A and Driver B have delivery #1042 on their manifests and both submit updates while offline.

**Resolution:**
1. Each device maintains a **version vector**: `{ driverA: 3, driverB: 0 }` on A's device, `{ driverA: 0, driverB: 2 }` on B's device.
2. When both sync, the server detects concurrent modifications (neither version vector dominates the other).
3. **Last-write-wins** is applied using the actual event timestamps from each device.
4. Both drivers are alerted: "Another driver also updated delivery #1042. The most recent update was applied."
5. The non-winning update is preserved in the conflict log for admin review.
6. Admin is alerted to the duplicate assignment for investigation.

#### Scenario 3: Driver Updates Quantity, Admin Updates Assigned Quantity

**Situation:** Driver updates `quantity_delivered` to 450 gallons. Admin updates `quantity_assigned` from 500 to 475 gallons.

**Resolution:**
1. **Field-level merge** is applied.
2. `quantity_delivered = 450` (from driver -- client-wins on driver-owned fields).
3. `quantity_assigned = 475` (from admin -- server-wins on admin-owned fields).
4. Both changes are preserved. No conflict notification needed because the fields do not overlap.

```
Before:  { quantity_assigned: 500, quantity_delivered: null }

Driver (offline):  { quantity_delivered: 450 }    -- driver-owned field
Admin (server):    { quantity_assigned: 475 }     -- admin-owned field

After merge:  { quantity_assigned: 475, quantity_delivered: 450 }
```

### 3.4 Version Vector Implementation

Every syncable record in SQLite carries a version vector and metadata:

```sql
CREATE TABLE deliveries (
    id                TEXT PRIMARY KEY,
    -- Business fields
    hub_id            TEXT NOT NULL,
    status            TEXT NOT NULL DEFAULT 'assigned',
    quantity_assigned  REAL,
    quantity_delivered  REAL,
    notes             TEXT,
    completed_at      TEXT,
    -- Sync metadata
    version           INTEGER NOT NULL DEFAULT 0,
    version_vector    TEXT NOT NULL DEFAULT '{}',  -- JSON: {"deviceId": counter}
    last_modified_at  TEXT NOT NULL,
    last_modified_by  TEXT NOT NULL,               -- device ID or "server"
    sync_status       TEXT NOT NULL DEFAULT 'pending',  -- pending | synced | conflict
    server_version    INTEGER DEFAULT NULL,
    conflict_data     TEXT DEFAULT NULL             -- JSON: preserved conflict data
);
```

**Version vector rules:**
1. On every local write, increment this device's entry in the version vector.
2. On sync, send the local version vector to the server.
3. The server compares version vectors:
   - If local dominates server: accept client changes.
   - If server dominates local: send server changes to client.
   - If neither dominates (concurrent): apply resolution strategy for the data type.
4. After resolution, the server issues a merged version vector that dominates both.

### 3.5 Conflict Resolution Flowchart

```mermaid
flowchart TD
    A[Client sends sync request with version vector] --> B{Server compares version vectors}

    B -->|Client dominates| C[Accept client changes]
    C --> D[Update server record]
    D --> E[Return success + new version vector]

    B -->|Server dominates| F[Reject client changes]
    F --> G[Send server version to client]
    G --> H[Client overwrites local data]

    B -->|Concurrent / Neither dominates| I{Determine data type}

    I -->|Assignment data| J[Server-Wins Strategy]
    J --> J1[Server version applied]
    J1 --> J2[Client data archived to audit log]
    J2 --> J3[Notify driver of override]

    I -->|Sensor / GPS data| K[Client-Wins Strategy]
    K --> K1[Client version applied]
    K1 --> K2[Server version discarded]

    I -->|Delivery record| L{Fields overlap?}
    L -->|No| M[Field-Level Merge]
    M --> M1[Merge non-conflicting fields]
    M1 --> M2[Both changes preserved]

    L -->|Yes| N{Same field, different values?}
    N -->|Timestamps differ| O[Last-Write-Wins]
    O --> O1[Most recent timestamp applied]
    O1 --> O2[Losing version archived]
    O2 --> O3[Both parties notified]

    N -->|Cannot auto-resolve| P[Manual Resolution]
    P --> P1[Flag for admin review]
    P1 --> P2[Both versions preserved]
    P2 --> P3[Admin resolves manually]

    E --> Z[Sync complete]
    H --> Z
    J3 --> Z
    K2 --> Z
    M2 --> Z
    O3 --> Z
    P3 --> Z
```

### 3.6 Conflict Audit Trail

Every conflict is logged for accountability:

```sql
CREATE TABLE conflict_log (
    id              TEXT PRIMARY KEY,
    record_type     TEXT NOT NULL,      -- 'delivery', 'shift', etc.
    record_id       TEXT NOT NULL,
    client_data     TEXT NOT NULL,      -- JSON snapshot of client version
    server_data     TEXT NOT NULL,      -- JSON snapshot of server version
    resolution      TEXT NOT NULL,      -- 'server_wins', 'client_wins', 'merge', 'manual'
    resolved_data   TEXT NOT NULL,      -- JSON snapshot of final resolved version
    resolved_by     TEXT NOT NULL,      -- 'system' or admin user ID
    created_at      TEXT NOT NULL,
    driver_id       TEXT NOT NULL,
    device_id       TEXT NOT NULL
);
```

---

## 4. Queue Management

### 4.1 Queue Structure

The sync queue is implemented as a priority queue in SQLite, providing durability across app restarts and crashes.

```sql
CREATE TABLE sync_queue (
    id              TEXT PRIMARY KEY,
    type            TEXT NOT NULL,       -- 'delivery_status', 'gps_batch', 'photo', 'signature', 'analytics'
    payload         TEXT NOT NULL,       -- JSON-encoded payload
    priority        INTEGER NOT NULL,    -- 0=CRITICAL, 1=HIGH, 2=MEDIUM, 3=LOW
    status          TEXT NOT NULL DEFAULT 'pending',  -- pending | processing | completed | failed | dead
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    retry_count     INTEGER NOT NULL DEFAULT 0,
    max_retries     INTEGER NOT NULL DEFAULT 10,
    next_retry_at   TEXT,                -- ISO timestamp for next retry attempt
    error_message   TEXT,                -- Last error message
    batch_id        TEXT,                -- Groups related items for batch processing
    payload_size    INTEGER NOT NULL DEFAULT 0  -- Size in bytes for queue management
);

CREATE INDEX idx_sync_queue_priority ON sync_queue(priority, created_at);
CREATE INDEX idx_sync_queue_status ON sync_queue(status, next_retry_at);
CREATE INDEX idx_sync_queue_type ON sync_queue(type, status);
```

### 4.2 Priority Levels

| Priority | Level | Types | Max Age | Description |
|---|---|---|---|---|
| **0 - CRITICAL** | Highest | Delivery status changes, completion data | Unlimited | Delivery outcomes must never be lost. Synced first, always. |
| **1 - HIGH** | High | GPS coordinate batches, odometer readings, delivery notes | 72 hours | Location data is high-value but can tolerate brief delays. |
| **2 - MEDIUM** | Medium | Photos, signatures, document scans | 7 days | Binary assets are large; synced after status data. |
| **3 - LOW** | Lowest | Analytics events, UI interaction logs, diagnostics | 30 days | Nice-to-have data; first to be evicted under pressure. |

### 4.3 Retry Strategy

The queue processor uses **exponential backoff with jitter** to avoid thundering herd problems when connectivity returns for many drivers simultaneously.

```
Retry Interval Formula:
    delay = min(BASE_DELAY * 2^(retry_count), MAX_DELAY) + random_jitter

    BASE_DELAY  = 1 second
    MAX_DELAY   = 5 minutes (300 seconds)
    JITTER      = random(0, 1000) milliseconds
```

| Retry # | Base Delay | With Jitter (example) |
|---|---|---|
| 1 | 1s | 1.0 - 2.0s |
| 2 | 2s | 2.0 - 3.0s |
| 3 | 4s | 4.0 - 5.0s |
| 4 | 8s | 8.0 - 9.0s |
| 5 | 16s | 16.0 - 17.0s |
| 6 | 32s | 32.0 - 33.0s |
| 7 | 64s | 64.0 - 65.0s |
| 8 | 128s | 128.0 - 129.0s |
| 9 | 256s | 256.0 - 257.0s |
| 10 | 300s (capped) | 300.0 - 301.0s |

**After max retries (10):** The item is moved to the **dead letter queue** and the driver is notified.

### 4.4 Queue Size Management

| Parameter | Value | Rationale |
|---|---|---|
| Max queue entries | 10,000 | Sufficient for ~3 days of heavy offline use |
| Eviction policy | FIFO within lowest priority tier | LOW priority items evicted first, oldest first |
| Eviction trigger | Queue reaches 10,000 entries | Proactive eviction begins at 8,000 (warning) |
| Protected items | CRITICAL priority items are never evicted | Delivery status is sacrosanct |

**Eviction cascade:**
1. When queue reaches 8,000 entries: log warning, begin aggressive sync of LOW items.
2. When queue reaches 9,000 entries: evict oldest LOW items to make room.
3. When queue reaches 10,000 entries: evict oldest MEDIUM items if no LOW items remain.
4. CRITICAL and HIGH items are **never evicted**. If the queue is full of only CRITICAL/HIGH items, new LOW/MEDIUM items are rejected with a warning to the driver.

### 4.5 Queue Processing

The queue processor runs as a background service that activates whenever the device detects network connectivity.

**Processing rules:**
- Items are batched by `type` for efficient API calls (e.g., all GPS points in one batch).
- Maximum **3 concurrent upload operations** to avoid saturating the connection.
- CRITICAL items are always processed before any other priority, regardless of batch grouping.
- Processing pauses if battery level drops below 15% (unless CRITICAL items are pending).
- Large payloads (photos, signatures) are uploaded with resumable uploads to handle mid-transfer disconnections.

```
Processing Order:
    1. All CRITICAL items (delivery statuses) -- sequential, one at a time
    2. HIGH items (GPS batches, notes) -- batched, up to 3 concurrent
    3. MEDIUM items (photos, signatures) -- batched, up to 2 concurrent
    4. LOW items (analytics) -- batched, 1 concurrent
```

### 4.6 Dead Letter Queue

Items that exhaust all retries are moved to a dead letter queue for diagnostic purposes and potential manual retry.

```sql
CREATE TABLE dead_letter_queue (
    id              TEXT PRIMARY KEY,
    original_id     TEXT NOT NULL,       -- Reference to original sync_queue entry
    type            TEXT NOT NULL,
    payload         TEXT NOT NULL,
    priority        INTEGER NOT NULL,
    error_message   TEXT NOT NULL,
    retry_count     INTEGER NOT NULL,
    created_at      TEXT NOT NULL,       -- When originally queued
    failed_at       TEXT NOT NULL,       -- When moved to dead letter
    device_id       TEXT NOT NULL,
    driver_id       TEXT NOT NULL
);
```

Dead letter items are:
- Reported to the server on next successful connection (metadata only, not full payload).
- Surfaced to the driver as "Failed to sync" with an option to retry manually.
- Available for admin investigation via the server dashboard.
- Automatically purged after 30 days.

### 4.7 Queue Processing Flowchart

```mermaid
flowchart TD
    START[Network connectivity detected] --> CHECK{Queue has pending items?}
    CHECK -->|No| IDLE[Return to idle / wait for changes]
    CHECK -->|Yes| BATTERY{Battery > 15%?}

    BATTERY -->|No| CRIT_ONLY{CRITICAL items pending?}
    CRIT_ONLY -->|Yes| PROCESS_CRIT[Process CRITICAL items only]
    CRIT_ONLY -->|No| IDLE

    BATTERY -->|Yes| FETCH[Fetch next batch by priority]

    FETCH --> GROUP[Group items by type]
    GROUP --> CONCURRENT{Active uploads < 3?}

    CONCURRENT -->|No| WAIT[Wait for slot to open]
    WAIT --> CONCURRENT

    CONCURRENT -->|Yes| UPLOAD[Upload batch to server]

    UPLOAD --> RESULT{Upload successful?}

    RESULT -->|Yes| MARK_DONE[Mark items as completed]
    MARK_DONE --> NOTIFY_SUCCESS[Update UI sync counter]
    NOTIFY_SUCCESS --> MORE{More items in queue?}
    MORE -->|Yes| FETCH
    MORE -->|No| IDLE

    RESULT -->|No| RETRY_CHECK{Retry count < max?}

    RETRY_CHECK -->|Yes| BACKOFF[Calculate exponential backoff]
    BACKOFF --> SCHEDULE[Schedule retry with delay]
    SCHEDULE --> MORE

    RETRY_CHECK -->|No| DEAD[Move to dead letter queue]
    DEAD --> ALERT[Alert driver: sync failed]
    ALERT --> MORE

    PROCESS_CRIT --> RESULT
```

---

## 5. User Feedback During Offline Mode

### 5.1 Visual Indicators

The app provides clear, consistent, and non-intrusive feedback about connectivity and sync status at all times.

#### Connectivity Banner

A persistent banner at the top of the screen indicates the current connectivity state:

| State | Banner Color | Message | Behavior |
|---|---|---|---|
| **Online, synced** | Hidden (no banner) | -- | Banner is not visible when everything is normal |
| **Online, syncing** | Blue (`#2196F3`) | "Syncing 5 of 12 changes..." | Animated progress, auto-dismisses when complete |
| **Online, sync error** | Red (`#F44336`) | "Some changes failed to sync. Tap to retry." | Tappable; opens sync detail view |
| **Offline** | Amber (`#FF9800`) | "Offline -- Changes will sync when connected" | Persistent until connectivity returns |
| **Reconnecting** | Blue (`#2196F3`) | "Connection restored. Syncing..." | Transitions from amber to blue on reconnect |

**Banner behavior:**
- Appears with a smooth slide-down animation (300ms ease-in-out).
- Disappears with a slide-up animation when conditions clear.
- Does not obscure critical UI -- pushes content down rather than overlaying.
- Tapping the banner opens a detailed sync status view.

#### Connectivity Transition Warning

When the device detects degrading signal strength (e.g., moving from 4G to Edge to no signal):

```
Signal degrading? -> "Connection weakening. Syncing priority data now..."
                     [Progress bar showing CRITICAL item sync]
```

The app proactively syncs all CRITICAL queue items when it detects the connection is about to drop, giving the driver confidence that important data is safe.

### 5.2 Sync Status Badge

A badge on the main navigation bar shows the number of pending sync operations:

```
+-------------------------------------------+
|  [<]  Deliveries              [3 pending]  |
+-------------------------------------------+
```

- **Green badge:** All synced (badge hidden or shows checkmark).
- **Yellow badge:** `N` changes pending sync.
- **Red badge:** `N` changes failed to sync.

The badge count updates in real time as items are queued and processed.

### 5.3 Per-Item Sync Status

Each delivery card in the list and detail view shows its individual sync state:

```
+---------------------------------------------------+
|  Delivery #1042                                    |
|  Hub: Terminal North                               |
|  Status: Completed                                 |
|                                                    |
|  [Cloud icon] Synced             <-- green text    |
+---------------------------------------------------+

+---------------------------------------------------+
|  Delivery #1043                                    |
|  Hub: Depot East                                   |
|  Status: Completed                                 |
|                                                    |
|  [Clock icon] Pending sync       <-- yellow text   |
+---------------------------------------------------+

+---------------------------------------------------+
|  Delivery #1044                                    |
|  Hub: Station South                                |
|  Status: Failed                                    |
|                                                    |
|  [Warning icon] Sync failed. Tap to retry.         |
|                                        <-- red     |
+---------------------------------------------------+
```

**Icon legend:**

| Icon | Color | Meaning |
|---|---|---|
| Cloud with checkmark | Green (`#4CAF50`) | Synced with server |
| Clock / hourglass | Amber (`#FF9800`) | Pending sync (queued) |
| Warning triangle | Red (`#F44336`) | Sync failed after retries |
| Cloud with arrow | Blue (`#2196F3`) | Currently syncing |

### 5.4 Sync Progress View

Accessible by tapping the connectivity banner or the sync badge, this view provides a detailed breakdown:

```
+---------------------------------------------------+
|  Sync Status                              [Close]  |
+---------------------------------------------------+
|                                                    |
|  Overall: 7 of 12 synced                           |
|  [=========>          ] 58%                        |
|                                                    |
|  CRITICAL (Delivery Status)          3/3  [done]   |
|  HIGH (GPS Data)                     2/4  [sync]   |
|  MEDIUM (Photos)                     2/3  [queue]  |
|  LOW (Analytics)                     0/2  [queue]  |
|                                                    |
|  Last synced: 2 minutes ago                        |
|  Next retry: in 8 seconds                          |
|                                                    |
|  [Retry All Failed]    [Clear Completed]           |
+---------------------------------------------------+
```

### 5.5 Proactive Warnings

| Trigger | Message | Action |
|---|---|---|
| Signal strength drops below threshold | "Connection weakening. Syncing priority data now..." | Auto-sync CRITICAL items |
| Entering known dead zone (geofence) | "You're entering an area with limited coverage." | Pre-sync all pending items |
| Queue size exceeds 80% | "Offline storage is getting full. Connect to sync when possible." | Elevate sync urgency |
| Battery below 20% | "Low battery. Offline changes are saved and will sync later." | Reduce background sync frequency |
| App moving to background | Trigger a final sync attempt for CRITICAL items | Background task for CRITICAL sync |

### 5.6 Haptic and Audio Feedback

- **Sync complete (all items):** Subtle success haptic (on devices that support it).
- **Conflict detected:** Warning haptic + brief toast notification.
- **Sync failure (dead letter):** Alert haptic + persistent notification.
- No audio feedback by default (drivers may be in noisy environments). Audio alerts are opt-in via settings.

---

## 6. Specific Scenarios

### 6.1 GPS Tracking in No-Network Area

**Problem:** The driver is delivering fuel along a 60-mile rural route with no cellular coverage for 2+ hours. GPS tracking must continue uninterrupted.

**Solution:**

1. **Local Storage:** GPS coordinates are written to a local SQLite table every 5 seconds (configurable):

```sql
CREATE TABLE gps_buffer (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    latitude        REAL NOT NULL,
    longitude       REAL NOT NULL,
    altitude        REAL,
    accuracy        REAL,
    speed           REAL,
    heading         REAL,
    timestamp       TEXT NOT NULL,     -- ISO 8601 from device clock
    battery_level   REAL,
    is_moving       INTEGER NOT NULL DEFAULT 1,
    uploaded        INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_gps_buffer_uploaded ON gps_buffer(uploaded, timestamp);
```

2. **No data loss guarantee:** Each coordinate is written to SQLite before being considered "tracked." The SQLite WAL (Write-Ahead Logging) mode ensures durability even if the app crashes.

3. **Batch upload on reconnect:**
   - When connectivity returns, GPS points are batched into groups of 500.
   - Each batch is compressed (gzip) before upload, reducing payload size by ~70%.
   - Batches are uploaded in chronological order.
   - Successfully uploaded points are marked `uploaded = 1`.
   - If an upload fails mid-batch, the batch is retried. Points are idempotent (server deduplicates by timestamp + device ID).

4. **Storage capacity:** At 5-second intervals, a 2-hour offline period generates ~1,440 points. Each point is ~200 bytes in SQLite, totaling ~288 KB. The buffer can hold over 100 hours of tracking data before reaching meaningful storage pressure.

```
Driver's Device (no network)
    |
    |-- GPS sensor fires every 5s
    |-- Write to gps_buffer table
    |-- Continue tracking (no network needed)
    |
    |== Network restored ==
    |
    |-- Query: SELECT * FROM gps_buffer WHERE uploaded = 0 ORDER BY timestamp LIMIT 500
    |-- Compress batch (gzip)
    |-- POST /api/gps/batch { points: [...] }
    |-- On 200 OK: UPDATE gps_buffer SET uploaded = 1 WHERE id IN (...)
    |-- Repeat until all uploaded
    |-- Purge uploaded points older than 24 hours
```

### 6.2 Delivery Completion Conflict

**Problem:** Driver marks delivery #1042 as complete while offline. When they reconnect, the server has a different state for that delivery (e.g., reassigned, cancelled, or modified).

**Solution:**

1. **Optimistic UI:** The driver sees "Delivery Complete" immediately. The local SQLite record is updated with status, timestamp, quantity, photo path, and signature path.

2. **Sync attempt on reconnect:**
   ```
   POST /api/deliveries/1042/complete
   Body: {
       status: "completed",
       quantity_delivered: 450,
       completed_at: "2026-02-10T14:32:00Z",
       version_vector: { "device_abc": 5 },
       photo_ref: "local://photos/1042_completion.jpg",
       signature_ref: "local://signatures/1042_sig.png",
       notes: "Delivered to Tank 3"
   }
   ```

3. **Server response scenarios:**

   | Server State | Response | Client Action |
   |---|---|---|
   | Delivery unchanged | `200 OK` | Mark synced. Done. |
   | Delivery reassigned to another driver | `409 Conflict` with `reason: "reassigned"` | Archive completion data locally. Show notification to driver. Update local state to reflect reassignment. |
   | Delivery cancelled | `409 Conflict` with `reason: "cancelled"` | Archive completion data. Show notification. Remove from active list. |
   | Delivery quantity changed by admin | `200 OK` with merged data | Field-level merge. Driver's completion data preserved; admin's quantity change preserved. |
   | Another driver also completed | `409 Conflict` with `reason: "duplicate_completion"` | Last-write-wins. Both drivers notified. Admin alerted. |

4. **Driver notification on conflict:**
   ```
   +---------------------------------------------------+
   |  [!] Delivery #1042 Update                        |
   |                                                    |
   |  This delivery was reassigned while you were       |
   |  offline. Your completion data has been saved      |
   |  and sent to the admin for review.                 |
   |                                                    |
   |  [View Details]              [Dismiss]             |
   +---------------------------------------------------+
   ```

### 6.3 Large Payload Sync (50 Deliveries)

**Problem:** A driver completes a full shift of 50 deliveries while offline. When they reconnect, there is a large volume of data to sync (delivery statuses, GPS tracks, photos, signatures).

**Solution:**

1. **Paginated sync:** The sync engine does not attempt to upload all 50 deliveries in a single request. Instead:
   - Deliveries are synced in pages of 10.
   - Each page is a single API call with batch semantics.
   - Pages are processed sequentially to maintain order and enable progress feedback.

2. **Delta updates:** Only changed fields are transmitted, not the entire delivery record:
   ```json
   {
       "batch": [
           { "id": "1042", "delta": { "status": "completed", "quantity_delivered": 450, "completed_at": "..." } },
           { "id": "1043", "delta": { "status": "failed", "failure_reason": "Hub closed", "failed_at": "..." } }
       ],
       "page": 1,
       "total_pages": 5,
       "version_vectors": { "1042": { "device_abc": 5 }, "1043": { "device_abc": 3 } }
   }
   ```

3. **Payload compression:** All sync payloads are gzip-compressed. For a typical 50-delivery batch:
   - Uncompressed: ~150 KB (status data only)
   - Compressed: ~25 KB
   - With GPS data: ~500 KB compressed
   - Photos are uploaded separately via resumable uploads

4. **Priority ordering within the batch:**
   - CRITICAL (delivery statuses): Synced first across all 5 pages.
   - HIGH (GPS data): Synced next.
   - MEDIUM (photos/signatures): Synced last, with resumable uploads.

5. **Progress feedback:**
   ```
   Syncing shift data...
   [===========>                    ]
   Deliveries: 20 of 50
   GPS points: 3,400 of 12,000
   Photos: 5 of 47
   ```

6. **Interrupted sync recovery:** If the connection drops mid-sync:
   - Completed pages are marked as synced.
   - The sync resumes from the next unsynced page on reconnect.
   - Photos use resumable upload protocol -- partial uploads are continued, not restarted.

### 6.4 Battery Life with Continuous GPS

**Problem:** Continuous GPS tracking at 5-second intervals drains the battery rapidly. Drivers need their phones to last an entire 8-12 hour shift.

**Solution:**

1. **Adaptive GPS frequency based on motion state:**

   | Motion State | GPS Interval | Detection Method |
   |---|---|---|
   | Driving (> 15 mph) | Every 10 seconds | Accelerometer + speed from GPS |
   | Slow driving (5-15 mph) | Every 5 seconds | Higher precision needed for route accuracy |
   | Stationary (< 5 mph for > 30s) | Every 60 seconds | Motion detection via accelerometer |
   | Parked (stationary > 5 min) | Every 5 minutes | Prolonged stillness; wake on significant motion |
   | Delivering (at hub geofence) | Every 30 seconds | Geofence entry detected |

2. **Motion detection:** Use the device accelerometer (via `expo-sensors`) to detect motion state changes. The accelerometer consumes far less power than GPS. GPS is only activated when the accelerometer detects meaningful motion.

3. **Batched network operations:** Rather than syncing GPS points individually:
   - Accumulate points in SQLite.
   - Upload in batches every 30 seconds when online (or on reconnect if offline).
   - Batch uploads use a single HTTP connection, reducing radio usage.

4. **Network radio optimization:**
   - Align GPS uploads with other sync operations to minimize radio wake-ups.
   - Use exponential backoff for retries to avoid repeated radio activation on failures.
   - When on WiFi (at depot/terminal), sync aggressively. When on cellular, batch more aggressively.

5. **Estimated battery impact:**

   | Strategy | Battery / Hour | 12-Hour Shift |
   |---|---|---|
   | Naive (5s GPS, immediate upload) | ~8% | ~96% (won't last) |
   | Adaptive GPS only | ~4% | ~48% |
   | Adaptive GPS + batched upload | ~3% | ~36% |
   | Full optimization (motion + batch + radio) | ~2% | ~24% |

6. **Low battery safeguards:**
   - At 20%: Reduce GPS to stationary intervals regardless of motion.
   - At 15%: Pause all non-CRITICAL sync operations.
   - At 10%: Reduce GPS to every 5 minutes. Show warning to driver.
   - At 5%: Log last known position. Cease GPS tracking. Notify server of low battery state on any remaining connection.

---

## 7. Architecture Diagrams

### 7.1 Offline Data Flow

```mermaid
flowchart TB
    subgraph Device ["Driver's Device"]
        UI[React Native UI]
        SVC[Service Layer]
        DB[(expo-sqlite)]
        FS[File System<br/>Photos / Signatures / Map Tiles]
        GPS[GPS Sensor]
        QUEUE[Sync Queue<br/>Priority Queue in SQLite]
        NET[Network Monitor<br/>NetInfo]
        PROC[Queue Processor]
    end

    subgraph Server ["Backend Server"]
        API[REST API]
        SDB[(Server Database)]
        S3[Object Storage<br/>Photos / Signatures]
        WS[WebSocket<br/>Real-time Updates]
    end

    UI -->|User actions| SVC
    SVC -->|Read/Write| DB
    SVC -->|Save files| FS
    GPS -->|Coordinates| SVC
    SVC -->|Enqueue| QUEUE

    NET -->|Connectivity change| PROC
    PROC -->|Dequeue items| QUEUE
    PROC -->|Read payloads| DB
    PROC -->|Read files| FS

    PROC -->|HTTP requests| API
    API -->|CRUD| SDB
    PROC -->|Upload files| S3

    API -->|Push updates| WS
    WS -->|Real-time events| SVC

    style Device fill:#e3f2fd,stroke:#1565c0
    style Server fill:#e8f5e9,stroke:#2e7d32
    style QUEUE fill:#fff3e0,stroke:#ef6c00
    style DB fill:#fce4ec,stroke:#c62828
```

### 7.2 Sync State Machine

```mermaid
stateDiagram-v2
    [*] --> Idle : App starts

    Idle --> Offline : Network lost
    Idle --> Syncing : Pending items + network available

    Offline --> Queueing : User performs action
    Queueing --> Offline : Action queued locally

    Offline --> Reconnecting : Network detected

    Reconnecting --> Syncing : Connection verified
    Reconnecting --> Offline : Connection failed / unstable

    Syncing --> Processing : Dequeue next batch
    Processing --> Uploading : Send to server

    Uploading --> Success : 200 OK
    Uploading --> Conflict : 409 Conflict
    Uploading --> Failed : Network error / 5xx

    Success --> Processing : More items in queue
    Success --> Idle : Queue empty

    Conflict --> Resolving : Apply resolution strategy
    Resolving --> Processing : Conflict resolved

    Failed --> RetryWait : Increment retry count
    RetryWait --> Processing : Backoff timer expires
    RetryWait --> DeadLetter : Max retries exceeded

    DeadLetter --> Idle : Item archived, driver notified

    Processing --> Idle : Queue empty
    Processing --> Offline : Network lost mid-sync
```

### 7.3 Conflict Resolution Decision Tree

```mermaid
flowchart TD
    START[Sync response received] --> STATUS{HTTP Status?}

    STATUS -->|200 OK| DONE[Mark as synced]
    STATUS -->|409 Conflict| PARSE[Parse conflict details]
    STATUS -->|5xx Error| RETRY[Queue for retry]

    PARSE --> TYPE{Conflict type?}

    TYPE -->|reassignment| RA[Server-Wins]
    RA --> RA1[Update local assignment]
    RA1 --> RA2[Archive driver's data]
    RA2 --> RA3[Create audit record]
    RA3 --> RA4[Notify driver]

    TYPE -->|duplicate_completion| DC[Last-Write-Wins]
    DC --> DC1[Compare timestamps]
    DC1 --> DC2{This driver's timestamp later?}
    DC2 -->|Yes| DC3[This driver's data wins]
    DC2 -->|No| DC4[Other driver's data wins]
    DC3 --> DC5[Archive losing version]
    DC4 --> DC5
    DC5 --> DC6[Notify both drivers]
    DC6 --> DC7[Alert admin]

    TYPE -->|field_conflict| FC[Field-Level Merge]
    FC --> FC1{Fields overlap?}
    FC1 -->|No| FC2[Merge all fields]
    FC1 -->|Yes| FC3[Apply field ownership rules]
    FC3 --> FC4{Resolvable?}
    FC4 -->|Yes| FC5[Auto-merge with rules]
    FC4 -->|No| FC6[Flag for manual resolution]

    TYPE -->|cancellation| CA[Server-Wins]
    CA --> CA1[Archive driver's data]
    CA1 --> CA2[Remove from active deliveries]
    CA2 --> CA3[Notify driver]

    DONE --> END[Update UI]
    RA4 --> END
    DC7 --> END
    FC2 --> END
    FC5 --> END
    FC6 --> END
    CA3 --> END
    RETRY --> END
```

### 7.4 Queue Processing Pipeline

```mermaid
flowchart LR
    subgraph Input ["Incoming Actions"]
        A1[Delivery<br/>Complete]
        A2[GPS<br/>Points]
        A3[Photo<br/>Capture]
        A4[Analytics<br/>Event]
    end

    subgraph Classification ["Priority Classification"]
        P0["CRITICAL<br/>(Priority 0)"]
        P1["HIGH<br/>(Priority 1)"]
        P2["MEDIUM<br/>(Priority 2)"]
        P3["LOW<br/>(Priority 3)"]
    end

    subgraph Queue ["SQLite Priority Queue"]
        Q["sync_queue table<br/>10,000 max entries<br/>FIFO eviction on LOW"]
    end

    subgraph Processor ["Queue Processor"]
        BATCH["Batch Grouper<br/>(by type)"]
        POOL["Upload Pool<br/>(max 3 concurrent)"]
    end

    subgraph Outcomes ["Results"]
        OK["Completed<br/>(delete from queue)"]
        RE["Retry<br/>(exponential backoff)"]
        DL["Dead Letter<br/>(after 10 retries)"]
    end

    A1 --> P0
    A2 --> P1
    A3 --> P2
    A4 --> P3

    P0 --> Q
    P1 --> Q
    P2 --> Q
    P3 --> Q

    Q --> BATCH
    BATCH --> POOL

    POOL --> OK
    POOL --> RE
    POOL --> DL

    RE -->|"backoff: 1s, 2s, 4s...5min"| Q
```

---

## 8. Implementation Reference

### 8.1 SQLite Schema Summary

The following tables support the offline strategy:

| Table | Purpose | Estimated Row Size |
|---|---|---|
| `deliveries` | Local mirror of delivery data with version vectors | ~1 KB |
| `shifts` | Local mirror of shift assignments | ~500 B |
| `gps_buffer` | Raw GPS coordinate buffer | ~200 B |
| `sync_queue` | Priority sync queue | ~500 B |
| `dead_letter_queue` | Failed sync items for investigation | ~1 KB |
| `conflict_log` | Audit trail of all conflict resolutions | ~2 KB |
| `cached_routes` | Pre-downloaded route data for offline navigation | ~5 KB |
| `map_tile_index` | Index of cached map tiles | ~100 B |

### 8.2 Key Configuration Constants

```typescript
const OFFLINE_CONFIG = {
  // GPS
  GPS_INTERVAL_DRIVING: 10_000,       // 10s while driving
  GPS_INTERVAL_SLOW: 5_000,           // 5s while slow driving
  GPS_INTERVAL_STATIONARY: 60_000,    // 60s while stationary
  GPS_INTERVAL_PARKED: 300_000,       // 5min while parked
  GPS_BATCH_SIZE: 500,                // Points per upload batch

  // Sync Queue
  QUEUE_MAX_SIZE: 10_000,             // Maximum queue entries
  QUEUE_WARNING_THRESHOLD: 8_000,     // Warning level
  QUEUE_EVICTION_THRESHOLD: 9_000,    // Begin eviction
  MAX_CONCURRENT_UPLOADS: 3,          // Parallel upload limit
  MAX_RETRIES: 10,                    // Per-item retry limit

  // Retry Backoff
  RETRY_BASE_DELAY_MS: 1_000,        // 1 second
  RETRY_MAX_DELAY_MS: 300_000,       // 5 minutes
  RETRY_JITTER_MAX_MS: 1_000,        // 1 second jitter

  // Battery Thresholds
  BATTERY_REDUCE_GPS: 20,            // Reduce GPS at 20%
  BATTERY_PAUSE_SYNC: 15,            // Pause non-critical sync at 15%
  BATTERY_MINIMAL_GPS: 10,           // Minimal GPS at 10%
  BATTERY_CEASE_GPS: 5,              // Stop GPS at 5%

  // Sync Intervals
  SYNC_INTERVAL_WIFI: 10_000,        // 10s on WiFi
  SYNC_INTERVAL_CELLULAR: 30_000,    // 30s on cellular
  SYNC_BATCH_PAGE_SIZE: 10,          // Deliveries per sync page

  // Retention
  GPS_RETENTION_HOURS: 24,           // Purge uploaded GPS after 24h
  DEAD_LETTER_RETENTION_DAYS: 30,    // Purge dead letters after 30 days
  DELIVERY_HISTORY_DAYS: 30,         // Keep 30 days of history
} as const;
```

### 8.3 Network State Detection

```typescript
import NetInfo, { NetInfoState } from '@react-native-community/netinfo';

type ConnectivityLevel = 'wifi' | 'cellular_good' | 'cellular_weak' | 'offline';

function classifyConnection(state: NetInfoState): ConnectivityLevel {
  if (!state.isConnected) return 'offline';
  if (state.type === 'wifi') return 'wifi';
  if (state.type === 'cellular') {
    // Use effective type to gauge quality
    const effective = state.details?.cellularGeneration;
    if (effective === '4g' || effective === '5g') return 'cellular_good';
    return 'cellular_weak';
  }
  return 'offline';
}

// Subscribe to connectivity changes
NetInfo.addEventListener((state) => {
  const level = classifyConnection(state);
  if (level !== 'offline') {
    // Trigger queue processing
    syncQueueProcessor.start(level);
  } else {
    syncQueueProcessor.pause();
  }
});
```

### 8.4 Sync Queue Processor (Pseudocode)

```typescript
class SyncQueueProcessor {
  private activeUploads = 0;
  private isRunning = false;

  async start(connectivity: ConnectivityLevel) {
    if (this.isRunning) return;
    this.isRunning = true;

    const maxConcurrent = connectivity === 'wifi' ? 3 : 2;

    while (this.isRunning) {
      const batch = await this.dequeueBatch();
      if (!batch.length) {
        this.isRunning = false;
        break;
      }

      // Process CRITICAL items first, one at a time
      const critical = batch.filter(item => item.priority === 0);
      for (const item of critical) {
        await this.processItem(item);
      }

      // Process remaining items with concurrency
      const remaining = batch.filter(item => item.priority > 0);
      await this.processWithConcurrency(remaining, maxConcurrent);
    }
  }

  private async processItem(item: QueueItem): Promise<void> {
    try {
      await this.upload(item);
      await this.markCompleted(item.id);
      this.updateUI();
    } catch (error) {
      if (item.retry_count >= OFFLINE_CONFIG.MAX_RETRIES) {
        await this.moveToDeadLetter(item, error);
        this.alertDriver(item);
      } else {
        const delay = this.calculateBackoff(item.retry_count);
        await this.scheduleRetry(item.id, delay);
      }
    }
  }

  private calculateBackoff(retryCount: number): number {
    const base = OFFLINE_CONFIG.RETRY_BASE_DELAY_MS * Math.pow(2, retryCount);
    const capped = Math.min(base, OFFLINE_CONFIG.RETRY_MAX_DELAY_MS);
    const jitter = Math.random() * OFFLINE_CONFIG.RETRY_JITTER_MAX_MS;
    return capped + jitter;
  }

  pause() {
    this.isRunning = false;
  }
}
```

### 8.5 Testing Checklist

The offline strategy must be validated against these scenarios:

| # | Test Scenario | Expected Result |
|---|---|---|
| 1 | Toggle airplane mode during active shift | App continues to function; queue accumulates items |
| 2 | Complete 5 deliveries offline, then reconnect | All 5 statuses sync in priority order; photos follow |
| 3 | Kill app while offline with pending queue | On relaunch, queue is intact (SQLite persistence) |
| 4 | Admin reassigns delivery while driver is offline completing it | Conflict resolved per Scenario 1; audit trail created |
| 5 | Fill queue to 10,000 items | LOW items evicted first; CRITICAL items preserved |
| 6 | Reconnect with 50 pending deliveries | Paginated sync with progress indicator; all data synced |
| 7 | Lose connection mid-sync | Partially synced items marked; sync resumes on reconnect |
| 8 | Battery drops to 10% while offline | GPS frequency reduces; non-critical sync paused |
| 9 | Two devices with same delivery | Conflict detected; last-write-wins; both drivers notified |
| 10 | Weak cellular (2G/Edge) during sync | Smaller batches; longer timeouts; graceful retry |
| 11 | GPS tracking for 3+ hours offline | All points stored locally; batch upload succeeds on reconnect |
| 12 | Dead letter item after 10 retries | Item moved to dead letter; driver sees failure notification |

---

*This document defines the offline strategy for the FleetTracker mobile application. All implementations should adhere to these specifications to ensure data integrity, driver productivity, and operational reliability in low-connectivity environments.*
