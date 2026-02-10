# Fleet Tracking Platform -- Scalability & Performance

> **Document Version:** 1.0
> **Last Updated:** 2026-02-10
> **Stack:** React Native (Expo) mobile app | Node.js backend | PostgreSQL + TimescaleDB | Redis
> **Business Context:** Fleet tracking platform where drivers deliver fuel (Diesel, Petrol) to Hubs and Terminals. Vehicles transmit GPS updates (latitude, longitude, timestamp) in near-real-time.

---

## Table of Contents

1. [Handling 10,000 Concurrent Drivers (GPS Ingestion at Scale)](#1-handling-10000-concurrent-drivers)
2. [Battery Optimization Strategies](#2-battery-optimization-strategies)
3. [Network Optimization (Compression & Batching)](#3-network-optimization)
4. [Backend Infrastructure Recommendations](#4-backend-infrastructure-recommendations)
5. [Database Design for Mobile Sync](#5-database-design-for-mobile-sync)
6. [CDN Strategy for Map Tiles](#6-cdn-strategy-for-map-tiles)

---

## 1. Handling 10,000 Concurrent Drivers

### 1.1 Throughput Calculations

| Metric | Value |
|---|---|
| Active drivers | 10,000 |
| GPS interval | 30 seconds |
| Updates per second (sustained) | 10,000 / 30 = **333 updates/sec** |
| Peak multiplier (shift changes, route starts) | 2x-3x |
| Peak updates per second | **666-999 updates/sec** |
| Payload size per GPS point (JSON) | ~200 bytes |
| Payload size per GPS point (Protobuf) | ~40 bytes |
| Sustained bandwidth (JSON) | 333 x 200 = **66.6 KB/s** |
| Sustained bandwidth (Protobuf) | 333 x 40 = **13.3 KB/s** |
| Daily GPS records (30s interval, 10h shifts) | 10,000 x 1,200 = **12 million rows/day** |
| Monthly GPS records | **~360 million rows/month** |

### 1.2 Ingestion Pipeline Architecture

```mermaid
flowchart LR
    subgraph Mobile["Mobile Devices (10,000)"]
        D1[Driver App]
        D2[Driver App]
        DN[Driver App ...]
    end

    subgraph Ingestion["Ingestion Layer"]
        MQTT[MQTT Broker<br/>EMQX / Mosquitto]
        WS[WebSocket Gateway<br/>Sticky Sessions]
    end

    subgraph Queue["Message Queue"]
        K1[Kafka Partition 0]
        K2[Kafka Partition 1]
        K3[Kafka Partition 2]
        KN[Kafka Partition N]
    end

    subgraph Processing["Processing Layer"]
        BW1[Batch Writer 1]
        BW2[Batch Writer 2]
        BWN[Batch Writer N]
    end

    subgraph Storage["Storage Layer"]
        TSDB[(TimescaleDB<br/>Hypertable)]
        RC[(Redis Cache<br/>Latest Positions)]
    end

    D1 -->|GPS batch| MQTT
    D2 -->|GPS batch| WS
    DN -->|GPS batch| MQTT

    MQTT --> K1
    MQTT --> K2
    WS --> K3
    WS --> KN

    K1 --> BW1
    K2 --> BW1
    K3 --> BW2
    KN --> BWN

    BW1 -->|Bulk INSERT<br/>1000 rows/batch| TSDB
    BW2 -->|Bulk INSERT| TSDB
    BWN -->|Bulk INSERT| TSDB

    BW1 -->|SET latest| RC
    BW2 -->|SET latest| RC
    BWN -->|SET latest| RC
```

**Protocol Selection:**

| Protocol | Use Case | Pros | Cons |
|---|---|---|---|
| **MQTT (recommended)** | Primary GPS ingestion | Low overhead (2-byte header), built for IoT, QoS levels, native keep-alive | Requires broker infrastructure |
| **WebSocket** | Real-time dashboard, fallback | Full-duplex, browser-compatible, widely supported | Higher overhead than MQTT |
| **UDP** | Ultra-low-latency optional path | Minimal overhead, no connection state | No delivery guarantee, NAT issues on mobile |

**Recommendation:** Use MQTT as the primary transport for GPS data from mobile devices. MQTT with QoS 1 (at-least-once delivery) provides the right balance of reliability and performance for fleet tracking. Use WebSocket connections for the dispatcher dashboard that consumes live position data.

### 1.3 Connection Management

```
WebSocket/MQTT Connection Pooling Strategy
==========================================

Load Balancer (ALB/NLB)
    |
    |--- Sticky sessions by driver_id hash
    |
    +--- WS Server 1 (handles drivers 0-2499)
    |       |-- Connection pool: max 3,000 connections
    |       |-- Heartbeat: every 30s
    |       |-- Idle timeout: 120s
    |
    +--- WS Server 2 (handles drivers 2500-4999)
    |       |-- Connection pool: max 3,000 connections
    |
    +--- WS Server 3 (handles drivers 5000-7499)
    |       |-- Connection pool: max 3,000 connections
    |
    +--- WS Server 4 (handles drivers 7500-9999)
            |-- Connection pool: max 3,000 connections
```

**Key connection management rules:**

- Use an **AWS Network Load Balancer (NLB)** for WebSocket/MQTT traffic -- it operates at Layer 4 and handles long-lived connections without the idle-timeout issues of an ALB.
- Enable **sticky sessions** hashed on `driver_id` so that reconnections land on the same server, preserving in-memory state.
- Each Node.js process can handle approximately **10,000 concurrent WebSocket connections** with proper tuning (`ulimit -n`, `net.core.somaxconn`). With 4 servers each running 2 processes, the cluster supports **80,000 connections** -- 8x headroom.
- Implement **exponential backoff with jitter** on the mobile client for reconnection. Start at 1s, cap at 60s, add random jitter of 0-500ms to prevent thundering herd on server restart.

### 1.4 Data Partitioning with TimescaleDB

```sql
-- Create the hypertable for GPS tracking data
CREATE TABLE gps_tracking (
    id              BIGSERIAL,
    driver_id       UUID            NOT NULL,
    vehicle_id      UUID            NOT NULL,
    latitude        DOUBLE PRECISION NOT NULL,
    longitude       DOUBLE PRECISION NOT NULL,
    altitude        REAL,
    speed           REAL,
    heading         REAL,
    accuracy        REAL,
    recorded_at     TIMESTAMPTZ     NOT NULL,
    received_at     TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    delivery_id     UUID,
    fuel_type       VARCHAR(20),       -- 'DIESEL', 'PETROL'
    batch_id        UUID,              -- correlate batched uploads
    CONSTRAINT gps_tracking_pkey PRIMARY KEY (recorded_at, id)
);

-- Convert to TimescaleDB hypertable, partitioned by time
-- Chunk interval = 6 hours balances query performance vs chunk count
SELECT create_hypertable(
    'gps_tracking',
    'recorded_at',
    chunk_time_interval => INTERVAL '6 hours'
);

-- Add space partitioning by driver_id for parallel query execution
SELECT add_dimension(
    'gps_tracking',
    'driver_id',
    number_partitions => 16
);

-- Index for querying a specific driver's recent track
CREATE INDEX idx_gps_driver_time
    ON gps_tracking (driver_id, recorded_at DESC);

-- Index for geospatial queries (finding drivers near a hub)
CREATE INDEX idx_gps_location
    ON gps_tracking USING GIST (
        ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)
    );

-- Compression policy: compress chunks older than 24 hours
-- Reduces storage by 90-95% for time-series GPS data
ALTER TABLE gps_tracking SET (
    timescaledb.compress,
    timescaledb.compress_segmentby = 'driver_id',
    timescaledb.compress_orderby = 'recorded_at DESC'
);

SELECT add_compression_policy('gps_tracking', INTERVAL '24 hours');

-- Retention policy: move data older than 90 days to cold storage
SELECT add_retention_policy('gps_tracking', INTERVAL '90 days');

-- Continuous aggregate for hourly driver summaries
CREATE MATERIALIZED VIEW driver_hourly_stats
WITH (timescaledb.continuous) AS
SELECT
    driver_id,
    time_bucket('1 hour', recorded_at) AS hour,
    COUNT(*) AS point_count,
    AVG(speed) AS avg_speed,
    MAX(speed) AS max_speed,
    ST_Length(
        ST_MakeLine(
            ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)
            ORDER BY recorded_at
        )::geography
    ) AS distance_meters
FROM gps_tracking
GROUP BY driver_id, time_bucket('1 hour', recorded_at)
WITH NO DATA;

SELECT add_continuous_aggregate_policy('driver_hourly_stats',
    start_offset => INTERVAL '3 hours',
    end_offset   => INTERVAL '1 hour',
    schedule_interval => INTERVAL '1 hour'
);
```

**Storage estimates with compression:**

| Time Period | Raw Row Count | Uncompressed Size | Compressed Size (10:1) |
|---|---|---|---|
| 1 day | 12 million | ~2.4 GB | ~240 MB |
| 1 week | 84 million | ~16.8 GB | ~1.7 GB |
| 1 month | 360 million | ~72 GB | ~7.2 GB |
| 1 year (90-day retention) | 1.08 billion retained | ~216 GB | ~21.6 GB |

### 1.5 Read Path: Latest Positions and Historical Queries

```
Read Path Strategy
==================

[Dashboard / API Request]
         |
         v
  +-------------+
  | Read Router  |
  +-------------+
         |
    +----+----+
    |         |
    v         v
[Redis]   [TimescaleDB]
Latest     Historical
Position   Queries

Redis Structure (per driver):
  Key: "driver:pos:{driver_id}"
  Value: {
    "lat": 28.6139,
    "lng": 77.2090,
    "speed": 45.2,
    "heading": 180,
    "ts": 1707580800,
    "vehicle_id": "...",
    "delivery_id": "..."
  }
  TTL: 300 seconds (5 minutes)

  Key: "fleet:positions"
  Type: GEO SET (Redis GEOADD)
  Use: GEORADIUS queries for "drivers near hub X"
```

**Query routing rules:**

| Query Type | Data Source | Expected Latency |
|---|---|---|
| Current position of a single driver | Redis `GET driver:pos:{id}` | < 1 ms |
| All active driver positions | Redis `MGET` or `SCAN driver:pos:*` | < 5 ms |
| Drivers within 5 km of a hub | Redis `GEOSEARCH fleet:positions` | < 2 ms |
| Driver's track for last 1 hour | TimescaleDB (hot chunk, uncompressed) | 10-50 ms |
| Driver's track for a specific past day | TimescaleDB (compressed chunks) | 50-200 ms |
| Fleet aggregate stats (hourly/daily) | Continuous aggregate view | 5-20 ms |

### 1.6 Batch Writer Implementation

```javascript
// Batch writer - consumes from Kafka, writes to TimescaleDB in bulk
const BATCH_SIZE = 1000;
const FLUSH_INTERVAL_MS = 2000; // flush every 2 seconds even if batch is not full

class GPSBatchWriter {
  constructor(pool, redisClient) {
    this.pool = pool;          // pg Pool connected to TimescaleDB
    this.redis = redisClient;
    this.buffer = [];
    this.flushTimer = setInterval(() => this.flush(), FLUSH_INTERVAL_MS);
  }

  async enqueue(gpsPoint) {
    this.buffer.push(gpsPoint);
    if (this.buffer.length >= BATCH_SIZE) {
      await this.flush();
    }
  }

  async flush() {
    if (this.buffer.length === 0) return;

    const batch = this.buffer.splice(0, BATCH_SIZE);

    // 1. Bulk insert into TimescaleDB using unnest for maximum throughput
    const query = `
      INSERT INTO gps_tracking
        (driver_id, vehicle_id, latitude, longitude, altitude,
         speed, heading, accuracy, recorded_at, delivery_id, fuel_type, batch_id)
      SELECT * FROM UNNEST(
        $1::uuid[], $2::uuid[], $3::float8[], $4::float8[], $5::real[],
        $6::real[], $7::real[], $8::real[], $9::timestamptz[], $10::uuid[],
        $11::varchar[], $12::uuid[]
      )
    `;

    const columns = transposeToColumns(batch); // helper to pivot rows to column arrays
    await this.pool.query(query, columns);

    // 2. Update Redis with latest position for each driver in the batch
    const pipeline = this.redis.pipeline();
    const latestByDriver = getLatestPerDriver(batch);

    for (const [driverId, point] of latestByDriver) {
      pipeline.set(
        `driver:pos:${driverId}`,
        JSON.stringify(point),
        'EX', 300
      );
      pipeline.geoadd(
        'fleet:positions',
        point.longitude, point.latitude, driverId
      );
    }

    await pipeline.exec();
  }
}
```

**Throughput validation:**

- PostgreSQL `COPY` or unnest-based bulk insert can handle **50,000-100,000 rows/second** on a single connection.
- At 333 GPS points/second sustained, a single batch writer with 2-second flush intervals processes batches of ~666 rows -- well within capacity.
- Running 3 batch writer instances provides **3x headroom** and fault tolerance if one writer goes down.

---

## 2. Battery Optimization Strategies

### 2.1 Adaptive GPS Frequency

The single largest battery consumer on the mobile device is the GPS radio. An always-on GPS at 1-second intervals can drain 10-15% battery per hour. The strategy is to dynamically adjust GPS polling frequency based on context.

```mermaid
stateDiagram-v2
    [*] --> Highway

    Highway: Highway / Transit Mode
    Highway: GPS every 60s
    Highway: ~0.5% battery/hr

    Urban: Urban Driving Mode
    Urban: GPS every 30s
    Urban: ~1% battery/hr

    Approaching: Approaching Delivery Point
    Approaching: GPS every 10s
    Approaching: ~2% battery/hr

    AtSite: At Delivery Site
    AtSite: GPS every 120s (or off)
    AtSite: ~0.2% battery/hr

    Stopped: Vehicle Stopped
    Stopped: GPS off, accelerometer only
    Stopped: ~0.1% battery/hr

    Highway --> Urban: Speed < 60 km/h
    Urban --> Highway: Speed > 80 km/h
    Urban --> Approaching: Within 2 km of hub/terminal
    Approaching --> AtSite: Within 100m of delivery point
    AtSite --> Urban: Motion detected + leaving geofence
    Highway --> Stopped: Speed 0 for > 2 min
    Urban --> Stopped: Speed 0 for > 2 min
    Stopped --> Urban: Accelerometer detects motion
```

**Implementation with `expo-location`:**

```typescript
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

const GPS_TASK_NAME = 'fleet-gps-tracking';

// Define tracking profiles
const TRACKING_PROFILES = {
  highway: {
    accuracy: Location.Accuracy.Balanced,    // ~100m accuracy, low power
    timeInterval: 60000,                      // 60 seconds
    distanceInterval: 200,                    // or every 200 meters
  },
  urban: {
    accuracy: Location.Accuracy.High,         // ~10m accuracy
    timeInterval: 30000,                      // 30 seconds
    distanceInterval: 50,                     // or every 50 meters
  },
  approaching: {
    accuracy: Location.Accuracy.BestForNavigation, // ~5m accuracy
    timeInterval: 10000,                      // 10 seconds
    distanceInterval: 10,                     // or every 10 meters
  },
  atSite: {
    accuracy: Location.Accuracy.Balanced,
    timeInterval: 120000,                     // 2 minutes
    distanceInterval: 50,
  },
  stopped: {
    accuracy: Location.Accuracy.Low,          // ~1km accuracy, minimal power
    timeInterval: 300000,                     // 5 minutes
    distanceInterval: 100,
  },
};

// Determine profile based on context
function selectTrackingProfile(
  speed: number,             // m/s
  distanceToDelivery: number, // meters
  isAtSite: boolean,
  isStopped: boolean
): keyof typeof TRACKING_PROFILES {
  if (isStopped) return 'stopped';
  if (isAtSite) return 'atSite';
  if (distanceToDelivery < 2000) return 'approaching';
  if (speed > 22) return 'highway';  // > ~80 km/h
  return 'urban';
}
```

### 2.2 Motion Detection with Accelerometer

Instead of continuously polling GPS when the vehicle is stationary (at a traffic light, during loading, overnight), use the device accelerometer as a low-power motion trigger.

```
Power Consumption Comparison:
================================
GPS (high accuracy):    ~150 mW  (drains battery fast)
GPS (balanced):         ~75 mW
GPS (low power):        ~25 mW
Accelerometer:          ~1-3 mW  (50x less than GPS)
No sensors:             ~0 mW    (idle baseline)
```

**Strategy:**
1. When vehicle speed drops to 0 for 2+ minutes, switch from GPS to accelerometer-only monitoring.
2. The accelerometer detects significant motion (threshold: >0.5g delta over 500ms).
3. Upon motion detection, re-enable GPS tracking at the `urban` profile.
4. If no motion for 30+ minutes, enter deep sleep -- wake only on push notification or accelerometer event.

```typescript
// Pseudocode for motion-based GPS gating
import { Accelerometer } from 'expo-sensors';

const MOTION_THRESHOLD = 0.5; // g-force delta
let lastAcceleration = { x: 0, y: 0, z: 0 };

function startMotionDetection() {
  Accelerometer.setUpdateInterval(500); // check every 500ms -- very low power

  Accelerometer.addListener(({ x, y, z }) => {
    const delta = Math.sqrt(
      Math.pow(x - lastAcceleration.x, 2) +
      Math.pow(y - lastAcceleration.y, 2) +
      Math.pow(z - lastAcceleration.z, 2)
    );

    if (delta > MOTION_THRESHOLD) {
      // Vehicle is moving again -- re-enable GPS
      switchToGPSTracking('urban');
      stopMotionDetection();
    }

    lastAcceleration = { x, y, z };
  });
}
```

### 2.3 Geofencing for Known Zones

Pre-register geofences around all Hubs and Terminals. When a driver enters a known zone, reduce GPS polling because the driver's approximate location is already known (they are at Hub X).

```typescript
// Register geofences for all delivery locations
const DELIVERY_LOCATIONS = [
  { id: 'hub-001', latitude: 28.6139, longitude: 77.2090, radius: 200 },
  { id: 'terminal-001', latitude: 19.0760, longitude: 72.8777, radius: 300 },
  // ... loaded from API on app start
];

async function registerGeofences() {
  await Location.startGeofencingAsync('geofence-task', DELIVERY_LOCATIONS.map(loc => ({
    latitude: loc.latitude,
    longitude: loc.longitude,
    radius: loc.radius,
    notifyOnEnter: true,
    notifyOnExit: true,
  })));
}

TaskManager.defineTask('geofence-task', ({ data: { eventType, region }, error }) => {
  if (eventType === Location.GeofencingEventType.Enter) {
    // Driver arrived at known location -- reduce GPS frequency
    switchToGPSTracking('atSite');
    notifyBackend({ event: 'GEOFENCE_ENTER', locationId: region.identifier });
  } else if (eventType === Location.GeofencingEventType.Exit) {
    // Driver leaving -- resume normal tracking
    switchToGPSTracking('urban');
    notifyBackend({ event: 'GEOFENCE_EXIT', locationId: region.identifier });
  }
});
```

### 2.4 Batch Network Requests

Each network request wakes the cellular radio, which consumes significant power. The radio stays active for 10-15 seconds after each transmission (the "tail energy" problem). Batching GPS points reduces radio wake-ups.

```
Without batching (every 30s):
  - 120 radio wake-ups per hour
  - Radio active: 120 x 12s = 1,440s = 24 min/hr
  - Estimated power: ~3% battery/hr from radio alone

With batching (every 5 min, 10 points per batch):
  - 12 radio wake-ups per hour
  - Radio active: 12 x 12s = 144s = 2.4 min/hr
  - Estimated power: ~0.3% battery/hr from radio
  - Savings: ~90% reduction in radio-related battery usage
```

### 2.5 iOS vs Android Specific Strategies

| Aspect | iOS | Android |
|---|---|---|
| **Background GPS** | Use `CLLocationManager` with `allowsBackgroundLocationUpdates`. Must declare `location` in `UIBackgroundModes`. iOS aggressively throttles background apps after ~3 min. | Use a foreground service with persistent notification. Android allows continuous background location with `ACCESS_BACKGROUND_LOCATION`. |
| **Significant location changes** | `startMonitoringSignificantLocationChanges()` uses cell tower + WiFi triangulation (~500m accuracy). Extremely low power (~0.1% battery/hr). Use when app is in background idle. | Use `FusedLocationProviderClient` with `PRIORITY_LOW_POWER`. Similar cell-tower-based approach. |
| **Batch upload timing** | Align batch uploads with iOS `BGAppRefreshTask` or `BGProcessingTask` for optimal system scheduling. System may coalesce network requests. | Use `WorkManager` with periodic constraints. Set network constraint `NetworkType.CONNECTED`. |
| **Doze mode** | iOS has no direct equivalent. App Nap may throttle. Use push notifications to wake. | Doze mode (Android 6+) defers network access. Use `setAndAllowWhileIdle()` alarms or high-priority FCM to break out of Doze. |
| **Expo-specific** | `expo-location` with `startLocationUpdatesAsync` handles background plist entries. Use `foregroundService` option. | `expo-location` with `startLocationUpdatesAsync`. Set `foregroundService` with notification channel for persistent notification. |
| **Battery target** | < 5% battery drain per 10-hour shift | < 5% battery drain per 10-hour shift |

### 2.6 Combined Battery Budget (10-Hour Shift)

| Component | Strategy | Est. Battery Usage |
|---|---|---|
| GPS (adaptive, avg 30s) | Balanced accuracy, context-aware | 8-12% |
| Accelerometer (idle detection) | 500ms interval when stopped | < 1% |
| Network radio (batched every 5 min) | 10 points per batch | 3-4% |
| Screen (mostly off, occasional checks) | Auto-lock 30s | 5-8% |
| App baseline (background processes) | Optimized, minimal wake locks | 2-3% |
| **Total estimated** | | **18-28%** |
| **Remaining battery after shift** | | **72-82%** |

This leaves substantial margin for personal phone use, calls, and degraded battery conditions.

---

## 3. Network Optimization

### 3.1 GPS Payload Batching

Instead of sending individual GPS points every 30 seconds, accumulate points locally and send them in batches.

**Individual point (JSON) -- the naive approach:**
```json
{
  "driver_id": "d290f1ee-6c54-4b01-90e6-d701748f0851",
  "vehicle_id": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "latitude": 28.613939,
  "longitude": 77.209023,
  "altitude": 216.5,
  "speed": 45.2,
  "heading": 180.5,
  "accuracy": 8.0,
  "timestamp": "2026-02-10T10:30:00.000Z",
  "delivery_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "fuel_type": "DIESEL"
}
```

Size: **~350 bytes** per point. At 333 points/sec across the fleet: **116 KB/s**.

**Batched payload (10 points, shared fields extracted):**
```json
{
  "driver_id": "d290f1ee-6c54-4b01-90e6-d701748f0851",
  "vehicle_id": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "delivery_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "fuel_type": "DIESEL",
  "points": [
    [28.613939, 77.209023, 216.5, 45.2, 180.5, 8.0, 1707580200],
    [28.614102, 77.209150, 216.8, 44.8, 179.2, 7.5, 1707580230],
    [28.614301, 77.209289, 217.1, 46.1, 178.8, 8.2, 1707580260]
  ]
}
```

Size: ~**100 bytes** for header + **~70 bytes per point** = **800 bytes for 10 points** (vs 3,500 bytes individually).

**Savings: ~77% reduction in payload size from batching alone.**

### 3.2 Compression

| Method | JSON Batch (800 B) | Protobuf Batch (280 B) | Compression Ratio |
|---|---|---|---|
| None | 800 B | 280 B | 1:1 |
| gzip | ~320 B | ~200 B | 2.5:1 / 1.4:1 |
| Brotli (quality 4) | ~280 B | ~180 B | 2.9:1 / 1.6:1 |

**Enable compression on all API responses:**

```javascript
// Express middleware
const compression = require('compression');

app.use(compression({
  filter: (req, res) => {
    // Compress all responses except already-compressed formats
    if (req.headers['x-no-compression']) return false;
    return compression.filter(req, res);
  },
  threshold: 256,  // only compress responses > 256 bytes
  level: 4,        // balanced speed vs ratio (1=fastest, 9=smallest)
}));
```

### 3.3 Protocol Buffers for GPS Data

Define a compact binary schema for GPS data to replace JSON on the wire.

```protobuf
syntax = "proto3";

package fleet.tracking;

message GPSBatch {
  string driver_id = 1;
  string vehicle_id = 2;
  string delivery_id = 3;
  string fuel_type = 4;
  repeated GPSPoint points = 5;
}

message GPSPoint {
  // Use fixed-point integers for coordinates
  // Multiply by 1e7 for ~1cm precision
  sfixed32 latitude_e7 = 1;   // 28.6139390 -> 286139390
  sfixed32 longitude_e7 = 2;  // 77.2090230 -> 772090230
  int32 altitude_cm = 3;      // 216.5m -> 21650
  uint32 speed_cmps = 4;      // 45.2 km/h -> 1256 cm/s
  uint32 heading_e1 = 5;      // 180.5 -> 1805
  uint32 accuracy_cm = 6;     // 8.0m -> 800
  uint64 timestamp_ms = 7;    // Unix timestamp in milliseconds
}
```

**Size comparison per 10-point batch:**

| Format | Size | Relative |
|---|---|---|
| JSON (individual, 10x) | 3,500 B | 100% (baseline) |
| JSON (batched) | 800 B | 23% |
| Protobuf (batched) | 280 B | 8% |
| Protobuf (batched + gzip) | 200 B | 5.7% |

### 3.4 Delta Compression for GPS Coordinates

When a vehicle is moving along a road, consecutive GPS coordinates are very close to each other. Delta encoding transmits only the difference from the previous point, which produces very small numbers that compress extremely well.

```
Full coordinates:      28.613939, 77.209023  (8 bytes each as float64)
Delta from previous:   +0.000163, +0.000127  (can fit in 2 bytes as int16)

Example track (5 points, latitude only):
  Full:   [28.613939, 28.614102, 28.614301, 28.614480, 28.614712]
  Delta:  [28.613939, +163, +199, +179, +232]  (base + deltas x 1e-6)
```

**Protobuf with delta encoding:**

```protobuf
message GPSDeltaBatch {
  string driver_id = 1;
  string vehicle_id = 2;

  // Base point (full precision)
  sfixed32 base_latitude_e7 = 3;
  sfixed32 base_longitude_e7 = 4;
  uint64 base_timestamp_ms = 5;

  // Delta-encoded subsequent points
  repeated GPSDelta deltas = 6;
}

message GPSDelta {
  sint32 d_lat = 1;     // delta from previous point (zigzag encoded)
  sint32 d_lng = 2;     // typically -1000 to +1000 (fits in 2 bytes)
  uint32 d_time_ms = 3; // delta time (typically 30000ms = 30s)
  uint32 speed_cmps = 4;
  uint32 heading_e1 = 5;
}
```

**Size with delta encoding: ~12 bytes/point** vs 28 bytes/point with full Protobuf. For a 10-point batch: **~140 bytes total**.

### 3.5 Adaptive Quality

Reduce coordinate precision when the vehicle is moving fast (on a highway, precise position matters less) and increase precision when approaching a delivery point.

| Context | Coordinate Precision | Decimal Places | Update Interval |
|---|---|---|---|
| Highway (>80 km/h) | ~11 meters | 4 decimal places | 60 seconds |
| Urban (<80 km/h) | ~1.1 meters | 5 decimal places | 30 seconds |
| Approaching delivery | ~0.11 meters | 6 decimal places | 10 seconds |
| At delivery site | ~1.1 meters | 5 decimal places | 120 seconds |

### 3.6 Total Bandwidth Estimates

| Scenario | Per Driver (10hr shift) | Fleet (10,000 drivers) |
|---|---|---|
| Naive (JSON, 30s, no batch) | 4.2 MB | 42 GB/day |
| Batched JSON (5-min batches) | 960 KB | 9.6 GB/day |
| Batched Protobuf | 336 KB | 3.36 GB/day |
| Protobuf + delta + gzip | 168 KB | **1.68 GB/day** |
| **Reduction from naive** | | **96% savings** |

At 1.68 GB/day for the entire fleet, the ingestion bandwidth is well within the capacity of even a single moderate server's network interface.

---

## 4. Backend Infrastructure Recommendations

### 4.1 High-Level Architecture

```mermaid
flowchart TB
    subgraph Clients["Client Layer"]
        MA[Mobile App<br/>React Native / Expo]
        WD[Web Dashboard<br/>React]
    end

    subgraph Edge["Edge / Gateway Layer"]
        CDN[CloudFront CDN<br/>Map Tiles + Static Assets]
        APIGW[API Gateway<br/>Kong / AWS API Gateway]
        MQTT[MQTT Broker<br/>EMQX Cluster]
    end

    subgraph LB["Load Balancing"]
        ALB[Application Load Balancer<br/>HTTP/REST traffic]
        NLB[Network Load Balancer<br/>WebSocket / MQTT traffic]
    end

    subgraph Services["Application Services (ECS/EKS)"]
        AUTH[Auth Service<br/>JWT / OAuth2]
        TRACK[Tracking Service<br/>GPS Ingestion + Query]
        DELIV[Delivery Service<br/>Orders + Dispatch]
        NOTIF[Notification Service<br/>Push + SMS + Email]
        SYNC[Sync Service<br/>Mobile Data Sync]
    end

    subgraph Queue["Message Bus"]
        KAFKA[Apache Kafka / MSK<br/>GPS Stream + Events]
    end

    subgraph Data["Data Layer"]
        PG[(PostgreSQL / RDS<br/>Business Data)]
        TSDB[(TimescaleDB<br/>GPS Time-Series)]
        REDIS[(Redis / ElastiCache<br/>Cache + Pub/Sub)]
        S3[(S3<br/>Map Tiles + Logs)]
    end

    subgraph Monitoring["Observability"]
        PROM[Prometheus]
        GRAF[Grafana]
        ALERT[AlertManager / PagerDuty]
        LOGS[CloudWatch / ELK Stack]
    end

    MA -->|HTTPS REST| CDN
    MA -->|MQTT/WSS| MQTT
    WD -->|HTTPS| CDN

    CDN --> APIGW
    APIGW --> ALB
    MQTT --> NLB

    ALB --> AUTH
    ALB --> DELIV
    ALB --> SYNC
    NLB --> TRACK

    AUTH --> PG
    AUTH --> REDIS
    TRACK --> KAFKA
    KAFKA --> TRACK
    TRACK --> TSDB
    TRACK --> REDIS
    DELIV --> PG
    DELIV --> KAFKA
    NOTIF --> REDIS
    KAFKA --> NOTIF
    SYNC --> PG
    SYNC --> REDIS

    TRACK --> PROM
    DELIV --> PROM
    PROM --> GRAF
    PROM --> ALERT
    Services --> LOGS
```

### 4.2 Microservices Breakdown

| Service | Responsibility | Scale Requirements | Technology |
|---|---|---|---|
| **Auth Service** | JWT issuance/validation, OAuth2, driver registration, API key management | Low (auth is infrequent) | Node.js, 2 instances |
| **Tracking Service** | GPS ingestion via MQTT/WebSocket, position queries, geofence evaluation, route replay | High (333+ msgs/sec) | Node.js, 4-8 instances |
| **Delivery Service** | Delivery order management, dispatch, fuel type tracking, proof-of-delivery | Medium (order lifecycle) | Node.js, 2-4 instances |
| **Notification Service** | Push notifications (FCM/APNS), SMS alerts, email, in-app messages | Medium (event-driven) | Node.js, 2 instances |
| **Sync Service** | Mobile offline sync, conflict resolution, delta sync queries | Medium (sync on reconnect) | Node.js, 2-4 instances |

### 4.3 Horizontal Scaling Strategy

```
Scaling Triggers and Actions
=============================

Tracking Service (most critical):
  - CPU > 60% for 3 min    --> scale out +2 instances
  - Kafka consumer lag > 5s --> scale out +2 instances
  - WebSocket count > 8,000 --> scale out +1 instance
  - Min instances: 4
  - Max instances: 16

Delivery Service:
  - CPU > 70% for 5 min    --> scale out +1 instance
  - Request latency p99 > 500ms --> scale out +1 instance
  - Min instances: 2
  - Max instances: 8

Database (TimescaleDB):
  - Read replicas: start with 1, add replicas when read latency > 100ms
  - Vertical scaling: start with db.r6g.xlarge (4 vCPU, 32 GB RAM)
  - Upgrade path: db.r6g.2xlarge -> 4xlarge as data grows
  - Connection pooling: PgBouncer with 200 connections per pool

Redis (ElastiCache):
  - Cluster mode enabled, 3 shards with 1 replica each
  - Scale shards when memory > 70% or CPU > 60%
  - Start with cache.r6g.large (2 vCPU, 13 GB RAM)
```

### 4.4 AWS Infrastructure Recommendations

| Component | AWS Service | Configuration | Est. Monthly Cost |
|---|---|---|---|
| **Container Orchestration** | ECS Fargate (or EKS) | Auto-scaling task definitions | $400-800 |
| **GPS Database** | EC2 + TimescaleDB (self-managed) | r6g.2xlarge, 1 TB gp3 SSD | $600-900 |
| **Business Database** | RDS PostgreSQL | db.r6g.xlarge, Multi-AZ | $500-700 |
| **Cache** | ElastiCache Redis | r6g.large, cluster mode, 3 shards | $400-600 |
| **Message Queue** | MSK (Managed Kafka) | kafka.m5.large, 3 brokers | $500-700 |
| **MQTT Broker** | EC2 + EMQX | c6g.xlarge, 2 instances | $200-300 |
| **Load Balancer** | NLB + ALB | Multi-AZ | $100-200 |
| **CDN** | CloudFront | 5 TB/month transfer | $100-200 |
| **Object Storage** | S3 | Map tiles + logs, ~500 GB | $15-30 |
| **Monitoring** | CloudWatch + Prometheus on ECS | Custom metrics, dashboards | $100-200 |
| **DNS + Certificates** | Route 53 + ACM | Hosted zone + wildcard cert | $5-10 |
| **Total Estimated** | | | **$2,920-$4,640/month** |

For a GCP alternative, equivalent services would be: Cloud Run (containers), Cloud SQL (PostgreSQL), Memorystore (Redis), Pub/Sub (messaging), Cloud CDN, and GKE if Kubernetes is preferred.

### 4.5 Monitoring and Alerting

**Application-level metrics to track:**

```
# GPS Ingestion Metrics
gps_points_ingested_total          (counter)  - Total GPS points received
gps_points_ingested_rate           (gauge)    - Points per second (should be ~333)
gps_batch_write_duration_seconds   (histogram)- Time to write batch to TimescaleDB
gps_kafka_consumer_lag             (gauge)    - Messages behind in Kafka
gps_duplicate_points_total         (counter)  - Duplicate GPS points detected

# Driver Connection Metrics
driver_connections_active           (gauge)    - Active MQTT/WS connections
driver_connection_errors_total      (counter)  - Failed connections
driver_last_seen_seconds            (gauge)    - Time since last GPS from each driver

# Delivery Metrics
deliveries_active                   (gauge)    - Deliveries currently in progress
delivery_duration_seconds           (histogram)- Time from dispatch to completion
delivery_fuel_volume_liters         (histogram)- Fuel delivered per delivery

# Sync Metrics
sync_requests_total                 (counter)  - Mobile sync requests
sync_conflicts_total                (counter)  - Sync conflicts detected
sync_payload_bytes                  (histogram)- Sync payload sizes

# Infrastructure Metrics
db_connection_pool_active           (gauge)    - Active DB connections
db_query_duration_seconds           (histogram)- Query execution time
redis_memory_usage_bytes            (gauge)    - Redis memory consumption
redis_hit_rate                      (gauge)    - Cache hit ratio (target > 95%)
```

**Critical alerts:**

| Alert | Condition | Severity | Action |
|---|---|---|---|
| GPS ingestion stalled | ingestion rate = 0 for 2 min | P1 | Page on-call |
| Kafka consumer lag high | lag > 30s for 5 min | P2 | Scale consumers |
| Driver offline | No GPS for 15 min during active delivery | P2 | Notify dispatcher |
| Database connection exhaustion | pool usage > 90% | P2 | Increase pool / scale |
| TimescaleDB disk > 80% | Disk usage threshold | P3 | Expand storage |
| API error rate > 5% | 5xx responses | P1 | Investigate + page |

---

## 5. Database Design for Mobile Sync

### 5.1 Sync Architecture Overview

Fleet drivers operate in areas with unreliable network connectivity (industrial terminals, rural highways). The mobile app must work fully offline and sync bidirectionally when connectivity returns.

```mermaid
flowchart LR
    subgraph Mobile["Mobile Device (SQLite)"]
        LDB[(Local SQLite DB)]
        SQ[Sync Queue]
        CM[Conflict Manager]
    end

    subgraph Server["Backend (PostgreSQL)"]
        API[Sync API]
        CT[Change Tracking]
        CR[Conflict Resolver]
        DB[(PostgreSQL)]
    end

    LDB -->|Local writes| SQ
    SQ -->|Push changes| API
    API -->|Validate + merge| CR
    CR -->|Write| DB
    DB -->|Track changes| CT

    CT -->|Pull changes since version| API
    API -->|Delta response| CM
    CM -->|Apply changes| LDB
```

### 5.2 Version Vectors for Conflict Detection

Each record carries a version vector that tracks which device/server last modified it. This allows detection of concurrent modifications without relying on wall-clock time (which is unreliable across mobile devices).

```sql
-- Server-side: version tracking on all syncable tables
CREATE TABLE sync_metadata (
    entity_type     VARCHAR(50)  NOT NULL,  -- 'delivery', 'vehicle', 'driver_profile'
    entity_id       UUID         NOT NULL,
    server_version  BIGINT       NOT NULL DEFAULT 0,  -- monotonically increasing
    device_id       UUID,                  -- which device last modified
    device_version  BIGINT,                -- device's local version at write time
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    is_deleted      BOOLEAN      NOT NULL DEFAULT FALSE,  -- soft delete flag
    PRIMARY KEY (entity_type, entity_id)
);

-- Global version counter (one per table/entity type)
CREATE SEQUENCE sync_version_seq;

-- Trigger: auto-increment server_version on any change
CREATE OR REPLACE FUNCTION update_sync_version()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO sync_metadata (entity_type, entity_id, server_version, updated_at)
    VALUES (TG_ARGV[0], NEW.id, nextval('sync_version_seq'), NOW())
    ON CONFLICT (entity_type, entity_id)
    DO UPDATE SET
        server_version = nextval('sync_version_seq'),
        updated_at = NOW(),
        is_deleted = FALSE;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply trigger to syncable tables
CREATE TRIGGER delivery_sync_trigger
    AFTER INSERT OR UPDATE ON deliveries
    FOR EACH ROW EXECUTE FUNCTION update_sync_version('delivery');

CREATE TRIGGER vehicle_sync_trigger
    AFTER INSERT OR UPDATE ON vehicles
    FOR EACH ROW EXECUTE FUNCTION update_sync_version('vehicle');
```

### 5.3 Soft Deletes with Tombstones

Never physically delete records that are synced to mobile devices. Instead, mark them as deleted so that the deletion propagates to all clients during the next sync.

```sql
-- Soft delete trigger
CREATE OR REPLACE FUNCTION soft_delete_with_tombstone()
RETURNS TRIGGER AS $$
BEGIN
    -- Instead of deleting, mark as deleted
    UPDATE sync_metadata
    SET is_deleted = TRUE,
        server_version = nextval('sync_version_seq'),
        updated_at = NOW()
    WHERE entity_type = TG_ARGV[0]
      AND entity_id = OLD.id;

    -- Cancel the actual DELETE
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Prevent hard deletes on synced tables
CREATE TRIGGER delivery_soft_delete
    BEFORE DELETE ON deliveries
    FOR EACH ROW EXECUTE FUNCTION soft_delete_with_tombstone('delivery');

-- Tombstone cleanup: remove tombstones older than 30 days
-- (all devices should have synced by then)
CREATE OR REPLACE FUNCTION cleanup_old_tombstones()
RETURNS void AS $$
BEGIN
    DELETE FROM sync_metadata
    WHERE is_deleted = TRUE
      AND updated_at < NOW() - INTERVAL '30 days';
END;
$$ LANGUAGE plpgsql;
```

### 5.4 Change Tracking Tables

```sql
-- Change log for audit trail and debugging sync issues
CREATE TABLE change_log (
    id              BIGSERIAL PRIMARY KEY,
    entity_type     VARCHAR(50) NOT NULL,
    entity_id       UUID NOT NULL,
    operation       VARCHAR(10) NOT NULL,  -- 'INSERT', 'UPDATE', 'DELETE'
    changed_fields  JSONB,                 -- which fields changed
    old_values      JSONB,                 -- previous values
    new_values      JSONB,                 -- new values
    server_version  BIGINT NOT NULL,
    device_id       UUID,                  -- source device (NULL if server-originated)
    user_id         UUID,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Partition change_log by time for efficient cleanup
CREATE INDEX idx_change_log_version ON change_log (server_version);
CREATE INDEX idx_change_log_entity ON change_log (entity_type, entity_id);

-- Retention: keep change log for 90 days
-- Run daily via pg_cron or application scheduler
DELETE FROM change_log WHERE created_at < NOW() - INTERVAL '90 days';
```

### 5.5 Efficient Delta Sync Queries

The mobile app stores the last `server_version` it successfully synced. On reconnection, it requests all changes since that version.

```sql
-- Delta sync query: get all changes since the client's last known version
-- This is the core query that powers the sync endpoint

CREATE OR REPLACE FUNCTION get_sync_delta(
    p_since_version BIGINT,
    p_entity_types  TEXT[],      -- filter to specific entity types
    p_limit         INT DEFAULT 1000  -- paginate large deltas
)
RETURNS TABLE (
    entity_type     VARCHAR(50),
    entity_id       UUID,
    server_version  BIGINT,
    is_deleted      BOOLEAN,
    data            JSONB
) AS $$
BEGIN
    RETURN QUERY
    SELECT
        sm.entity_type,
        sm.entity_id,
        sm.server_version,
        sm.is_deleted,
        CASE
            WHEN sm.is_deleted THEN NULL  -- no data needed for deletions
            WHEN sm.entity_type = 'delivery' THEN to_jsonb(d.*)
            WHEN sm.entity_type = 'vehicle' THEN to_jsonb(v.*)
            WHEN sm.entity_type = 'hub' THEN to_jsonb(h.*)
            ELSE NULL
        END AS data
    FROM sync_metadata sm
    LEFT JOIN deliveries d ON sm.entity_type = 'delivery' AND sm.entity_id = d.id
    LEFT JOIN vehicles v ON sm.entity_type = 'vehicle' AND sm.entity_id = v.id
    LEFT JOIN hubs h ON sm.entity_type = 'hub' AND sm.entity_id = h.id
    WHERE sm.server_version > p_since_version
      AND (p_entity_types IS NULL OR sm.entity_type = ANY(p_entity_types))
    ORDER BY sm.server_version ASC
    LIMIT p_limit;
END;
$$ LANGUAGE plpgsql;

-- Sync API endpoint response format
-- GET /api/sync?since_version=12345&entity_types=delivery,vehicle&limit=500
--
-- Response:
-- {
--   "changes": [
--     {
--       "entity_type": "delivery",
--       "entity_id": "abc-123",
--       "server_version": 12346,
--       "is_deleted": false,
--       "data": { "id": "abc-123", "status": "IN_TRANSIT", ... }
--     },
--     {
--       "entity_type": "vehicle",
--       "entity_id": "def-456",
--       "server_version": 12350,
--       "is_deleted": true,
--       "data": null
--     }
--   ],
--   "latest_version": 12350,
--   "has_more": false
-- }
```

### 5.6 Sync Entity-Relationship Diagram

```mermaid
erDiagram
    SYNC_METADATA {
        varchar entity_type PK
        uuid entity_id PK
        bigint server_version
        uuid device_id
        bigint device_version
        timestamptz updated_at
        boolean is_deleted
    }

    CHANGE_LOG {
        bigserial id PK
        varchar entity_type
        uuid entity_id
        varchar operation
        jsonb changed_fields
        jsonb old_values
        jsonb new_values
        bigint server_version
        uuid device_id
        uuid user_id
        timestamptz created_at
    }

    DRIVERS {
        uuid id PK
        varchar name
        varchar phone
        varchar license_number
        varchar status
        timestamptz created_at
        timestamptz updated_at
    }

    VEHICLES {
        uuid id PK
        varchar registration_number
        varchar vehicle_type
        real fuel_capacity_liters
        uuid current_driver_id FK
        varchar status
        timestamptz created_at
        timestamptz updated_at
    }

    DELIVERIES {
        uuid id PK
        uuid driver_id FK
        uuid vehicle_id FK
        uuid source_hub_id FK
        uuid destination_id FK
        varchar fuel_type
        real quantity_liters
        varchar status
        timestamptz scheduled_at
        timestamptz started_at
        timestamptz completed_at
        timestamptz created_at
        timestamptz updated_at
    }

    HUBS {
        uuid id PK
        varchar name
        varchar type
        float8 latitude
        float8 longitude
        real geofence_radius_m
        varchar address
        timestamptz created_at
        timestamptz updated_at
    }

    GPS_TRACKING {
        bigserial id PK
        uuid driver_id FK
        uuid vehicle_id FK
        float8 latitude
        float8 longitude
        real altitude
        real speed
        real heading
        real accuracy
        timestamptz recorded_at PK
        timestamptz received_at
        uuid delivery_id FK
        varchar fuel_type
        uuid batch_id
    }

    DEVICE_SYNC_STATE {
        uuid device_id PK
        uuid driver_id FK
        bigint last_synced_version
        timestamptz last_synced_at
        varchar app_version
        varchar platform
        jsonb sync_filters
    }

    SYNC_CONFLICTS {
        bigserial id PK
        varchar entity_type
        uuid entity_id
        uuid device_id
        jsonb client_data
        jsonb server_data
        varchar resolution
        timestamptz resolved_at
        timestamptz created_at
    }

    DRIVERS ||--o{ VEHICLES : "assigned to"
    DRIVERS ||--o{ DELIVERIES : "performs"
    VEHICLES ||--o{ DELIVERIES : "used in"
    HUBS ||--o{ DELIVERIES : "source"
    HUBS ||--o{ DELIVERIES : "destination"
    DRIVERS ||--o{ GPS_TRACKING : "transmits"
    VEHICLES ||--o{ GPS_TRACKING : "tracked"
    DELIVERIES ||--o{ GPS_TRACKING : "during"
    DRIVERS ||--o{ DEVICE_SYNC_STATE : "syncs from"
    SYNC_METADATA ||--o{ CHANGE_LOG : "generates"
```

### 5.7 Conflict Resolution Strategy

When two parties (mobile device and server, or two devices) modify the same record while offline, conflicts must be resolved deterministically.

```
Conflict Resolution Rules (in order of precedence):
=====================================================

1. Server-wins for system fields:
   - delivery.status transitions are server-authoritative
   - vehicle.current_driver_id is server-authoritative
   - Any field with business logic validation

2. Last-writer-wins for driver-editable fields:
   - delivery.notes
   - delivery.actual_quantity_liters
   - delivery.proof_of_delivery_photo_url
   - Compare device_version; higher version wins

3. Merge for append-only fields:
   - GPS tracking points (always append, never conflict)
   - delivery.events[] (append all events, sort by timestamp)

4. Manual resolution for ambiguous conflicts:
   - Store both versions in sync_conflicts table
   - Flag for dispatcher review
   - Notify driver that their change needs review
```

---

## 6. CDN Strategy for Map Tiles

### 6.1 Offline Map Tile Caching

Drivers frequently operate in areas with poor connectivity. Pre-caching map tiles for their assigned routes ensures the map is always usable.

```mermaid
flowchart TB
    subgraph Tile_Source["Tile Source"]
        OSM[OpenStreetMap Tile Server<br/>or Mapbox / Google]
    end

    subgraph CDN_Layer["CDN Layer"]
        CF[CloudFront / Cloudflare<br/>Edge Locations]
        S3[(S3 Origin Bucket<br/>Tile Cache)]
    end

    subgraph Backend_Services["Backend"]
        TPS[Tile Pre-fetch Service]
        RES[Route Engine Service]
    end

    subgraph Mobile_Device["Mobile Device"]
        APP[React Native App]
        TC[(Local Tile Cache<br/>SQLite / File System)]
    end

    OSM -->|Fetch tiles| S3
    S3 -->|Origin| CF
    TPS -->|Pre-fetch route tiles| S3
    RES -->|Route geometry| TPS
    CF -->|Cache HIT| APP
    APP -->|Store offline| TC
    TC -->|Serve when offline| APP
```

### 6.2 Tile Pre-loading for Known Routes

When a delivery is assigned, the backend calculates which map tiles the driver will need and initiates pre-caching.

```typescript
// Tile pre-loading strategy on delivery assignment

interface TileCoord {
  z: number;  // zoom level
  x: number;  // tile column
  y: number;  // tile row
}

// Convert lat/lng to tile coordinates at a given zoom level
function latLngToTile(lat: number, lng: number, zoom: number): TileCoord {
  const x = Math.floor(((lng + 180) / 360) * Math.pow(2, zoom));
  const y = Math.floor(
    ((1 - Math.log(Math.tan((lat * Math.PI) / 180) +
      1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) *
    Math.pow(2, zoom)
  );
  return { z: zoom, x, y };
}

// Calculate all tiles needed for a route at specified zoom levels
function getRouteTiles(
  routePoints: Array<{ lat: number; lng: number }>,
  zoomLevels: number[] = [12, 13, 14, 15]  // zoom levels to cache
): TileCoord[] {
  const tiles = new Set<string>();
  const result: TileCoord[] = [];

  for (const point of routePoints) {
    for (const z of zoomLevels) {
      const tile = latLngToTile(point.lat, point.lng, z);
      const key = `${tile.z}/${tile.x}/${tile.y}`;
      if (!tiles.has(key)) {
        tiles.add(key);
        result.push(tile);
      }
    }
  }

  return result;
}

// Pre-fetch tiles when delivery is assigned
async function prefetchRouteForDriver(deliveryId: string) {
  const delivery = await getDelivery(deliveryId);
  const route = await calculateRoute(delivery.source, delivery.destination);

  // Sample route at ~500m intervals for tile calculation
  const sampledPoints = sampleRoutePoints(route.geometry, 500);

  // Include a 2-tile buffer around the route for detours
  const tiles = getRouteTilesWithBuffer(sampledPoints, [12, 13, 14, 15], 2);

  // Send tile list to mobile app for background download
  await sendToDriver(delivery.driverId, {
    type: 'PREFETCH_TILES',
    tiles: tiles.map(t => ({
      url: `https://tiles.fleet.example.com/${t.z}/${t.x}/${t.y}.png`,
      z: t.z, x: t.x, y: t.y
    })),
    priority: 'background',
    maxConcurrent: 4,  // limit concurrent downloads to save bandwidth
  });
}
```

### 6.3 CDN Configuration

**CloudFront distribution configuration:**

```yaml
# CloudFront distribution for map tiles
Distribution:
  Origins:
    - Id: S3TileOrigin
      DomainName: fleet-map-tiles.s3.amazonaws.com
      S3OriginConfig:
        OriginAccessIdentity: origin-access-identity/cloudfront/EXAMPLE

    - Id: TileServerOrigin
      DomainName: tile-server.fleet.internal
      CustomOriginConfig:
        OriginProtocolPolicy: https-only
        OriginReadTimeout: 10
        OriginKeepaliveTimeout: 5

  DefaultCacheBehavior:
    TargetOriginId: S3TileOrigin
    ViewerProtocolPolicy: redirect-to-https
    CachePolicyId: !Ref TileCachePolicy
    Compress: true

  CacheBehaviors:
    - PathPattern: "/tiles/*"
      TargetOriginId: S3TileOrigin
      CachePolicyId: !Ref TileCachePolicy
      Compress: true

# Cache Policy for map tiles
TileCachePolicy:
  MinTTL: 86400          # 1 day minimum
  DefaultTTL: 2592000    # 30 days default
  MaxTTL: 31536000       # 1 year maximum
  HeadersConfig:
    HeaderBehavior: none  # ignore all headers (tiles are same for everyone)
  CookiesConfig:
    CookieBehavior: none  # no cookies
  QueryStringsConfig:
    QueryStringBehavior: none  # no query strings
  EnableAcceptEncodingGzip: true
  EnableAcceptEncodingBrotli: true
```

**Cache headers on tile responses:**

```
Cache-Control: public, max-age=2592000, immutable
ETag: "abc123"
Content-Type: image/png
Content-Encoding: gzip
```

The `immutable` directive tells browsers and the CDN that the content at this URL will never change. Map tile URLs encode the version in the path (e.g., `/v3/tiles/14/8567/5765.png`), so when tiles update, the URL changes rather than the content at the old URL.

### 6.4 Storage Estimates for Map Tiles

Map tiles follow the Slippy Map tilename convention. Each zoom level quadruples the number of tiles.

**Assumptions:**
- Operating region: India (approximately 3.3 million km^2)
- Only need to cache areas with roads/delivery routes, not empty areas
- Active coverage area (metro + highway corridors): ~500,000 km^2 (~15% of India)

| Zoom Level | Tile Size | Tiles (Active Area) | Total Storage | Use Case |
|---|---|---|---|---|
| 10 | ~15 KB | ~1,500 | ~22 MB | Country overview |
| 12 | ~20 KB | ~24,000 | ~480 MB | Regional view |
| 13 | ~22 KB | ~96,000 | ~2.1 GB | City level |
| 14 | ~25 KB | ~384,000 | ~9.6 GB | Street level |
| 15 | ~28 KB | ~1,536,000 | ~43 GB | Detailed navigation |
| **Total (z10-z15)** | | **~2,041,500** | **~55 GB** | |

**Per-driver offline cache:**

| Scenario | Tiles | Storage |
|---|---|---|
| Single route (50 km, z12-z15, 2-tile buffer) | ~2,000 tiles | ~50 MB |
| Daily routes (3 deliveries) | ~5,000 tiles | ~125 MB |
| Full metro area offline (e.g., Delhi, z12-z15) | ~40,000 tiles | ~900 MB |
| Recommended device cache limit | | **500 MB** (configurable) |

### 6.5 Mobile Tile Cache Management

```typescript
// Tile cache management on the mobile device

const TILE_CACHE_CONFIG = {
  maxCacheSizeMB: 500,         // maximum cache size
  evictionThresholdMB: 450,    // start evicting when above this
  retentionDays: 30,           // tiles not accessed in 30 days are evictable
  priorityZoomLevels: [13, 14], // keep these zoom levels longer
};

interface CachedTile {
  z: number;
  x: number;
  y: number;
  filePath: string;
  sizeBytes: number;
  lastAccessedAt: number;
  downloadedAt: number;
  isRouteTile: boolean;  // tiles pre-fetched for assigned routes
}

// Eviction strategy: LRU with priority boost for route tiles
function selectTilesForEviction(
  tiles: CachedTile[],
  targetFreeMB: number
): CachedTile[] {
  // Sort by eviction priority (lowest priority = evict first)
  const scored = tiles.map(tile => ({
    tile,
    score: calculateEvictionScore(tile),
  }));

  scored.sort((a, b) => a.score - b.score);

  let freedBytes = 0;
  const targetFreeBytes = targetFreeMB * 1024 * 1024;
  const toEvict: CachedTile[] = [];

  for (const { tile } of scored) {
    if (freedBytes >= targetFreeBytes) break;
    toEvict.push(tile);
    freedBytes += tile.sizeBytes;
  }

  return toEvict;
}

function calculateEvictionScore(tile: CachedTile): number {
  let score = 0;

  // Recency: more recently accessed = higher score (keep)
  const daysSinceAccess = (Date.now() - tile.lastAccessedAt) / 86400000;
  score += Math.max(0, 30 - daysSinceAccess) * 10;

  // Route tiles get a 50-point bonus (keep longer)
  if (tile.isRouteTile) score += 50;

  // Priority zoom levels get a 20-point bonus
  if (TILE_CACHE_CONFIG.priorityZoomLevels.includes(tile.z)) score += 20;

  return score;
}
```

### 6.6 Cache Invalidation Strategy

Map tiles change infrequently (road network updates, new construction). The invalidation strategy must balance freshness with CDN cache efficiency.

```
Cache Invalidation Strategy
============================

1. Versioned tile URLs (primary strategy):
   - URL format: /v{version}/tiles/{z}/{x}/{y}.png
   - When tiles update (monthly), increment version
   - Old URLs remain cached (immutable), new URLs fetch fresh tiles
   - No explicit invalidation needed

2. Background refresh (secondary):
   - Mobile app checks tile manifest on daily basis (small JSON file)
   - Manifest contains: { version: 3, updatedRegions: ["delhi", "mumbai"] }
   - If version changed, re-download affected route tiles in background

3. Forced invalidation (emergency only):
   - CloudFront invalidation API for specific paths
   - Use sparingly: CloudFront charges per invalidation path after 1,000/month
   - Example: road closure requires immediate tile update
     POST /invalidation: { paths: ["/v3/tiles/14/8567/*"] }

4. Stale-while-revalidate pattern:
   - Cache-Control: public, max-age=86400, stale-while-revalidate=2592000
   - Serve cached tile immediately, refresh in background
   - Users always get fast response, tiles eventually refresh
```

---

## Appendix A: Data Flow Summary

```mermaid
flowchart TB
    subgraph Mobile["Driver Mobile App"]
        GPS[GPS Sensor]
        ACCEL[Accelerometer]
        CACHE[Local SQLite + Tile Cache]
        BATCH[GPS Batch Buffer]
    end

    subgraph Ingestion["Ingestion Pipeline"]
        MQTT_B[MQTT Broker]
        KAFKA_B[Kafka Topics]
        BW[Batch Writers x3]
    end

    subgraph Storage_Layer["Storage"]
        TSDB_A[(TimescaleDB<br/>GPS History)]
        PG_A[(PostgreSQL<br/>Business Data)]
        REDIS_A[(Redis<br/>Live Positions + Cache)]
        S3_A[(S3<br/>Tiles + Media)]
    end

    subgraph Serving["Serving Layer"]
        API_A[REST API Servers]
        WS_A[WebSocket Server<br/>Live Dashboard]
        CDN_A[CloudFront CDN]
    end

    subgraph Consumers["Consumers"]
        DASH[Dispatcher Dashboard]
        REPORT[Reporting / Analytics]
        ALERTS[Alert Engine]
    end

    GPS -->|Adaptive frequency| BATCH
    ACCEL -->|Motion detection| BATCH
    BATCH -->|Protobuf, 5-min batches| MQTT_B
    CACHE <-->|Offline sync| API_A

    MQTT_B --> KAFKA_B
    KAFKA_B --> BW
    KAFKA_B --> ALERTS

    BW --> TSDB_A
    BW --> REDIS_A

    API_A --> PG_A
    API_A --> REDIS_A
    API_A --> TSDB_A
    WS_A --> REDIS_A
    CDN_A --> S3_A

    REDIS_A -->|Pub/Sub live positions| WS_A
    WS_A --> DASH
    TSDB_A --> REPORT
    CDN_A --> Mobile
```

---

## Appendix B: Key Performance Targets

| Metric | Target | Measurement |
|---|---|---|
| GPS ingestion latency (device to DB) | < 5 seconds | p99 end-to-end |
| Live position query (single driver) | < 10 ms | Redis GET |
| Fleet overview (all 10K drivers) | < 100 ms | Redis MGET |
| Historical track query (1 hour) | < 200 ms | TimescaleDB hot chunk |
| Sync delta query (mobile reconnect) | < 500 ms | PostgreSQL indexed query |
| Map tile load (cached at CDN) | < 50 ms | CloudFront edge |
| Map tile load (cache miss) | < 300 ms | Origin fetch |
| API response time (general) | < 200 ms | p95 |
| Mobile app battery per 10hr shift | < 30% | Adaptive GPS + batching |
| Mobile app data usage per 10hr shift | < 5 MB | Protobuf + delta + gzip |
| System uptime | 99.9% | Monthly |
| GPS data retention (hot) | 90 days | TimescaleDB retention policy |
| GPS data retention (cold/archive) | 2 years | S3 Glacier |

---

## Appendix C: Scaling Roadmap

| Phase | Drivers | Key Actions |
|---|---|---|
| **Phase 1** (MVP) | 0-1,000 | Single Node.js server, single PostgreSQL + TimescaleDB, Redis standalone. MQTT via managed broker. Total infra: ~$500/month. |
| **Phase 2** (Growth) | 1,000-5,000 | Introduce Kafka for decoupling. Add read replica for PostgreSQL. Move to ECS with 2-4 app instances. Enable TimescaleDB compression. Total infra: ~$1,500/month. |
| **Phase 3** (Scale) | 5,000-10,000 | Full microservices split. Kafka with 3+ partitions per topic. TimescaleDB on dedicated instance with space partitioning. Redis cluster mode. 4-8 tracking service instances. Total infra: ~$3,000-5,000/month. |
| **Phase 4** (Enterprise) | 10,000-50,000 | Multi-region deployment. Kafka with dedicated MSK cluster. TimescaleDB multi-node (distributed hypertables). Dedicated MQTT cluster (EMQX). CDN optimization for multiple countries. Total infra: ~$10,000-20,000/month. |

---

*This document should be reviewed and updated quarterly as the platform scales and usage patterns evolve.*
