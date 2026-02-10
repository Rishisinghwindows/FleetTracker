# FleetTracker API Design Document

**Version:** 1.0.0
**Last Updated:** 2026-02-10
**Status:** Draft
**Authors:** FleetTracker Engineering Team

---

## Table of Contents

1. [Overview](#1-overview)
2. [Architecture Context](#2-architecture-context)
3. [API Conventions](#3-api-conventions)
4. [Authentication](#4-authentication)
5. [Shift Management](#5-shift-management)
6. [Deliveries](#6-deliveries)
7. [GPS Tracking](#7-gps-tracking)
8. [Offline Sync](#8-offline-sync)
9. [Notifications](#9-notifications)
10. [Payload Size Optimization](#10-payload-size-optimization)
11. [API Versioning](#11-api-versioning)
12. [Offline Queue and Conflict Resolution](#12-offline-queue-and-conflict-resolution)
13. [Real-Time Communication (WebSocket)](#13-real-time-communication-websocket)

---

## 1. Overview

FleetTracker is a mobile-first fleet tracking platform designed for fuel delivery operations. The company operates a fleet of vehicles whose drivers perform Diesel and Petrol deliveries to Hubs and Terminals. Vehicles continuously transmit GPS updates, and drivers work in structured shifts.

### Key Design Principles

- **Offline-first:** The driver app must function without connectivity. All mutations are queued locally and synchronized when connectivity is restored.
- **Bandwidth-conscious:** Payloads are optimized for low-bandwidth cellular connections (2G/3G fallback). Field abbreviation, compression, delta sync, and pagination are used aggressively.
- **Battery-aware:** GPS batch uploads reduce radio wake-ups. The API supports configurable batch intervals.
- **Idempotent:** All write operations use idempotency keys to prevent duplicate processing during retry storms after connectivity restoration.
- **Conflict-resilient:** The sync protocol handles conflicting mutations from multiple sources (driver app, dispatch dashboard, automated systems) with well-defined resolution strategies.

### Technology Stack

| Component | Technology |
|-----------|-----------|
| Driver App | React Native (Expo) |
| Backend API | Node.js / Express |
| Primary Database | PostgreSQL |
| Time-Series Data | TimescaleDB (PostgreSQL extension) |
| Cache / Session Store | Redis |
| Push Notifications | Firebase Cloud Messaging (FCM) / APNs |

---

## 2. Architecture Context

```
+------------------+       +-------------------+       +------------------+
|   Driver App     | <---> |   API Gateway     | <---> |   Express API    |
|  (React Native)  |       |   (Rate Limit,    |       |   (Node.js)      |
|                  |       |    Auth, Gzip)     |       |                  |
+------------------+       +-------------------+       +--------+---------+
                                                                |
                           +------------------------------------+------------------------------------+
                           |                                    |                                    |
                    +------+------+                    +--------+--------+                   +-------+-------+
                    | PostgreSQL  |                    |  TimescaleDB    |                   |    Redis      |
                    | (Shifts,    |                    |  (GPS points,   |                   | (Sessions,    |
                    |  Deliveries,|                    |   telemetry)    |                   |  Cache, Pub/  |
                    |  Users)     |                    |                 |                   |  Sub)         |
                    +-------------+                    +-----------------+                   +---------------+
```

### Base URL

```
Production:  https://api.fleettracker.io
Staging:     https://api-staging.fleettracker.io
Development: http://localhost:3000
```

---

## 3. API Conventions

### Request Format

- All request bodies use `Content-Type: application/json`
- GPS batch uploads may use `Content-Type: application/octet-stream` for binary-optimized payloads
- All timestamps are ISO 8601 in UTC: `2026-02-10T14:30:00.000Z`
- UUIDs (v4) are used for all entity identifiers

### Response Envelope

Every response follows a consistent envelope structure:

```json
{
  "ok": true,
  "data": { },
  "meta": {
    "requestId": "req_abc123",
    "timestamp": "2026-02-10T14:30:00.000Z",
    "version": "v1"
  }
}
```

Error responses:

```json
{
  "ok": false,
  "error": {
    "code": "SHIFT_ALREADY_ACTIVE",
    "message": "A shift is already active for this driver.",
    "details": {
      "activeShiftId": "sh_abc123"
    }
  },
  "meta": {
    "requestId": "req_def456",
    "timestamp": "2026-02-10T14:30:00.000Z",
    "version": "v1"
  }
}
```

### Standard HTTP Status Codes

| Code | Usage |
|------|-------|
| 200 | Successful read or update |
| 201 | Successful creation |
| 204 | Successful deletion, no content |
| 400 | Validation error, malformed request |
| 401 | Missing or invalid authentication |
| 403 | Authenticated but not authorized |
| 404 | Resource not found |
| 409 | Conflict (version mismatch during sync) |
| 422 | Business rule violation |
| 429 | Rate limit exceeded |
| 500 | Internal server error |
| 503 | Service unavailable (maintenance) |

### Standard Headers

**Request Headers:**

| Header | Required | Description |
|--------|----------|-------------|
| `Authorization` | Yes (except auth endpoints) | `Bearer <access_token>` |
| `X-Request-Id` | Recommended | Client-generated UUID for tracing |
| `X-Idempotency-Key` | Required for POST/PUT/PATCH | Prevents duplicate processing |
| `X-Device-Id` | Yes | Unique device identifier |
| `X-App-Version` | Yes | App build version (e.g., `1.4.2`) |
| `X-Platform` | Yes | `ios` or `android` |
| `Accept-Encoding` | Recommended | `gzip, deflate` |
| `X-Fields` | Optional | Comma-separated list of fields to include (sparse fieldsets) |
| `If-None-Match` | Optional | ETag for conditional requests |

**Response Headers:**

| Header | Description |
|--------|-------------|
| `X-Request-Id` | Echoed or server-generated request ID |
| `X-RateLimit-Limit` | Max requests per window |
| `X-RateLimit-Remaining` | Remaining requests in window |
| `X-RateLimit-Reset` | Unix timestamp when window resets |
| `ETag` | Entity tag for caching |
| `X-Sync-Version` | Current server sync version number |
| `Content-Encoding` | `gzip` when compressed |

### Rate Limiting

| Endpoint Category | Limit |
|-------------------|-------|
| Authentication | 10 requests / minute |
| GPS batch upload | 60 requests / minute |
| General API | 120 requests / minute |
| Sync endpoints | 30 requests / minute |

### Pagination

All list endpoints use cursor-based pagination:

```json
{
  "ok": true,
  "data": [ ... ],
  "pagination": {
    "cursor": "eyJpZCI6MTAwfQ==",
    "hasMore": true,
    "limit": 20,
    "total": 157
  }
}
```

Query parameters: `?limit=20&cursor=eyJpZCI6MTAwfQ==`

---

## 4. Authentication

The authentication system uses short-lived JWT access tokens paired with long-lived refresh tokens stored in Redis. Drivers log in with their employee ID and PIN (optimized for in-cab use with gloves).

### 4.1 Login

**`POST /v1/auth/login`**

Authenticates a driver and returns a token pair.

**Request:**

```json
{
  "employeeId": "DRV-4821",
  "pin": "482190",
  "deviceId": "dev_f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "deviceMeta": {
    "platform": "android",
    "osVersion": "14",
    "appVersion": "1.4.2",
    "model": "Samsung Galaxy A54"
  }
}
```

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "accessToken": "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refreshToken": "rt_c4f2e8a1-9d3b-4f6e-b8a2-1c5d7e9f0a3b",
    "expiresIn": 900,
    "tokenType": "Bearer",
    "driver": {
      "id": "drv_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "employeeId": "DRV-4821",
      "name": "Rajesh Kumar",
      "licenseNumber": "DL-1420110012345",
      "licenseExpiry": "2027-08-15",
      "assignedVehicle": {
        "id": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
        "registrationNumber": "DL-01-AB-1234",
        "type": "tanker",
        "fuelCapacityLiters": 12000
      },
      "homeDepot": {
        "id": "dep_11223344-5566-7788-99aa-bbccddeeff00",
        "name": "North Delhi Depot"
      }
    }
  },
  "meta": {
    "requestId": "req_login_001",
    "timestamp": "2026-02-10T06:30:00.000Z",
    "version": "v1"
  }
}
```

**Error Response (401):**

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_CREDENTIALS",
    "message": "Employee ID or PIN is incorrect.",
    "details": {
      "attemptsRemaining": 2,
      "lockoutAfter": 0
    }
  },
  "meta": {
    "requestId": "req_login_002",
    "timestamp": "2026-02-10T06:30:05.000Z",
    "version": "v1"
  }
}
```

### 4.2 Refresh Token

**`POST /v1/auth/refresh`**

Exchanges a valid refresh token for a new token pair. The old refresh token is invalidated (rotation).

**Request:**

```json
{
  "refreshToken": "rt_c4f2e8a1-9d3b-4f6e-b8a2-1c5d7e9f0a3b",
  "deviceId": "dev_f47ac10b-58cc-4372-a567-0e02b2c3d479"
}
```

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "accessToken": "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.NEW...",
    "refreshToken": "rt_d5e3f9b2-0a4c-5f7d-c9b3-2d6e8f0a1b4c",
    "expiresIn": 900,
    "tokenType": "Bearer"
  },
  "meta": {
    "requestId": "req_refresh_001",
    "timestamp": "2026-02-10T06:45:00.000Z",
    "version": "v1"
  }
}
```

**Error Response (401) -- Token reuse detection:**

```json
{
  "ok": false,
  "error": {
    "code": "REFRESH_TOKEN_REUSED",
    "message": "Refresh token has already been used. All sessions for this device have been revoked for security.",
    "details": {
      "action": "FORCE_LOGOUT"
    }
  },
  "meta": {
    "requestId": "req_refresh_002",
    "timestamp": "2026-02-10T06:46:00.000Z",
    "version": "v1"
  }
}
```

### 4.3 Logout

**`POST /v1/auth/logout`**

Invalidates the current session. The refresh token is removed from Redis, and the access token is added to a short-lived denylist.

**Request:**

```json
{
  "refreshToken": "rt_d5e3f9b2-0a4c-5f7d-c9b3-2d6e8f0a1b4c",
  "reason": "manual"
}
```

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "loggedOut": true,
    "sessionDuration": 28800
  },
  "meta": {
    "requestId": "req_logout_001",
    "timestamp": "2026-02-10T14:30:00.000Z",
    "version": "v1"
  }
}
```

### Token Lifecycle

| Token | Lifetime | Storage (Client) | Storage (Server) |
|-------|----------|-------------------|-------------------|
| Access Token (JWT) | 15 minutes | Secure in-memory | Stateless (denylist in Redis for revoked tokens, TTL = 15 min) |
| Refresh Token | 30 days | Expo SecureStore | Redis hash per device (key: `rt:{deviceId}`) |

---

## 5. Shift Management

Drivers operate within defined shifts. A shift must be active before any delivery operations can be performed. The system enforces single active shift per driver.

### 5.1 Get Current Shift

**`GET /v1/shifts/current`**

Returns the driver's currently active shift, or `null` if no shift is active. This is the first call the app makes after login to restore UI state.

**Response (200) -- Active shift exists:**

```json
{
  "ok": true,
  "data": {
    "id": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "status": "active",
    "startTime": "2026-02-10T06:00:00.000Z",
    "scheduledEndTime": "2026-02-10T14:00:00.000Z",
    "endTime": null,
    "driver": {
      "id": "drv_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "name": "Rajesh Kumar"
    },
    "vehicle": {
      "id": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
      "registrationNumber": "DL-01-AB-1234",
      "odometerAtStart": 145230
    },
    "depot": {
      "id": "dep_11223344-5566-7788-99aa-bbccddeeff00",
      "name": "North Delhi Depot"
    },
    "stats": {
      "deliveriesAssigned": 8,
      "deliveriesCompleted": 3,
      "deliveriesFailed": 0,
      "deliveriesRemaining": 5,
      "distanceKm": 47.3,
      "fuelDeliveredLiters": 4500
    },
    "version": 5,
    "updatedAt": "2026-02-10T10:15:00.000Z"
  },
  "meta": {
    "requestId": "req_shift_001",
    "timestamp": "2026-02-10T10:15:30.000Z",
    "version": "v1"
  }
}
```

**Response (200) -- No active shift:**

```json
{
  "ok": true,
  "data": null,
  "meta": {
    "requestId": "req_shift_002",
    "timestamp": "2026-02-10T05:30:00.000Z",
    "version": "v1"
  }
}
```

### 5.2 Start Shift

**`POST /v1/shifts/start`**

Begins a new shift for the authenticated driver. The server validates that no other shift is currently active.

**Request:**

```json
{
  "vehicleId": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
  "odometerReading": 145230,
  "startLocation": {
    "lat": 28.7041,
    "lng": 77.1025,
    "accuracy": 8.5,
    "timestamp": "2026-02-10T06:00:00.000Z"
  },
  "preCheckCompleted": true,
  "preCheckNotes": "All clear. Tyre pressure OK. Fuel seals intact."
}
```

**Headers:**

```
Authorization: Bearer eyJhbGciOiJSUzI1NiIs...
X-Idempotency-Key: idem_sh_start_20260210_drv4821
X-Device-Id: dev_f47ac10b-58cc-4372-a567-0e02b2c3d479
```

**Response (201):**

```json
{
  "ok": true,
  "data": {
    "id": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "status": "active",
    "startTime": "2026-02-10T06:00:00.000Z",
    "scheduledEndTime": "2026-02-10T14:00:00.000Z",
    "vehicle": {
      "id": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
      "registrationNumber": "DL-01-AB-1234",
      "odometerAtStart": 145230
    },
    "deliveries": [
      {
        "id": "del_001_abcd",
        "sequence": 1,
        "destination": {
          "id": "hub_9988",
          "name": "Gurugram Hub #3",
          "type": "hub",
          "address": "Sector 44, Gurugram, Haryana",
          "lat": 28.4595,
          "lng": 77.0266
        },
        "fuelType": "diesel",
        "quantityLiters": 2000,
        "status": "pending",
        "estimatedArrival": "2026-02-10T07:15:00.000Z"
      },
      {
        "id": "del_002_efgh",
        "sequence": 2,
        "destination": {
          "id": "term_5566",
          "name": "Faridabad Terminal",
          "type": "terminal",
          "address": "NIT, Faridabad, Haryana",
          "lat": 28.4089,
          "lng": 77.3178
        },
        "fuelType": "petrol",
        "quantityLiters": 1500,
        "status": "pending",
        "estimatedArrival": "2026-02-10T08:45:00.000Z"
      }
    ],
    "version": 1,
    "createdAt": "2026-02-10T06:00:00.000Z"
  },
  "meta": {
    "requestId": "req_shift_003",
    "timestamp": "2026-02-10T06:00:01.000Z",
    "version": "v1"
  }
}
```

**Error Response (422) -- Shift already active:**

```json
{
  "ok": false,
  "error": {
    "code": "SHIFT_ALREADY_ACTIVE",
    "message": "Cannot start a new shift. An active shift already exists.",
    "details": {
      "activeShiftId": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "startedAt": "2026-02-10T06:00:00.000Z"
    }
  },
  "meta": {
    "requestId": "req_shift_004",
    "timestamp": "2026-02-10T06:00:02.000Z",
    "version": "v1"
  }
}
```

### 5.3 End Shift

**`POST /v1/shifts/{shiftId}/end`**

Ends the specified shift. The server verifies all deliveries are in a terminal state (completed or failed) before allowing the shift to end. If pending deliveries remain, the response includes a warning and requires explicit confirmation.

**Request:**

```json
{
  "odometerReading": 145387,
  "endLocation": {
    "lat": 28.7041,
    "lng": 77.1025,
    "accuracy": 6.2,
    "timestamp": "2026-02-10T14:00:00.000Z"
  },
  "notes": "All deliveries completed. Returned to depot.",
  "forceEnd": false
}
```

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "id": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "status": "completed",
    "startTime": "2026-02-10T06:00:00.000Z",
    "endTime": "2026-02-10T14:00:00.000Z",
    "durationMinutes": 480,
    "vehicle": {
      "id": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
      "registrationNumber": "DL-01-AB-1234",
      "odometerAtStart": 145230,
      "odometerAtEnd": 145387,
      "distanceKm": 157
    },
    "summary": {
      "deliveriesCompleted": 7,
      "deliveriesFailed": 1,
      "totalFuelDeliveredLiters": 10500,
      "fuelByType": {
        "diesel": 7000,
        "petrol": 3500
      }
    },
    "version": 12,
    "updatedAt": "2026-02-10T14:00:01.000Z"
  },
  "meta": {
    "requestId": "req_shift_005",
    "timestamp": "2026-02-10T14:00:01.000Z",
    "version": "v1"
  }
}
```

**Error Response (422) -- Pending deliveries remain:**

```json
{
  "ok": false,
  "error": {
    "code": "PENDING_DELIVERIES_EXIST",
    "message": "Cannot end shift. 2 deliveries are still pending.",
    "details": {
      "pendingDeliveryIds": ["del_007_mnop", "del_008_qrst"],
      "hint": "Complete or fail all deliveries before ending shift, or set forceEnd=true to auto-fail remaining deliveries."
    }
  },
  "meta": {
    "requestId": "req_shift_006",
    "timestamp": "2026-02-10T14:00:02.000Z",
    "version": "v1"
  }
}
```

---

## 6. Deliveries

Deliveries represent individual fuel drop-off tasks assigned to a driver within a shift. Each delivery has a lifecycle: `pending` -> `en_route` -> `arrived` -> `completed` | `failed`.

### 6.1 List Deliveries for Shift

**`GET /v1/shifts/{shiftId}/deliveries`**

Returns all deliveries assigned to a specific shift, ordered by sequence number.

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `status` | string | (all) | Filter by status: `pending`, `en_route`, `arrived`, `completed`, `failed` |
| `limit` | integer | 20 | Maximum results per page |
| `cursor` | string | (none) | Pagination cursor |
| `fields` | string | (all) | Comma-separated fields for sparse fieldsets |

**Response (200):**

```json
{
  "ok": true,
  "data": [
    {
      "id": "del_001_abcd",
      "sequence": 1,
      "status": "completed",
      "destination": {
        "id": "hub_9988",
        "name": "Gurugram Hub #3",
        "type": "hub",
        "address": "Sector 44, Gurugram, Haryana",
        "lat": 28.4595,
        "lng": 77.0266
      },
      "fuelType": "diesel",
      "quantityOrderedLiters": 2000,
      "quantityDeliveredLiters": 2000,
      "completedAt": "2026-02-10T07:20:00.000Z",
      "version": 4,
      "updatedAt": "2026-02-10T07:20:00.000Z"
    },
    {
      "id": "del_002_efgh",
      "sequence": 2,
      "status": "en_route",
      "destination": {
        "id": "term_5566",
        "name": "Faridabad Terminal",
        "type": "terminal",
        "address": "NIT, Faridabad, Haryana",
        "lat": 28.4089,
        "lng": 77.3178
      },
      "fuelType": "petrol",
      "quantityOrderedLiters": 1500,
      "quantityDeliveredLiters": null,
      "estimatedArrival": "2026-02-10T08:45:00.000Z",
      "distanceRemainingKm": 12.4,
      "version": 2,
      "updatedAt": "2026-02-10T08:10:00.000Z"
    },
    {
      "id": "del_003_ijkl",
      "sequence": 3,
      "status": "pending",
      "destination": {
        "id": "hub_7744",
        "name": "Noida Hub #1",
        "type": "hub",
        "address": "Sector 62, Noida, UP",
        "lat": 28.6270,
        "lng": 77.3726
      },
      "fuelType": "diesel",
      "quantityOrderedLiters": 3000,
      "quantityDeliveredLiters": null,
      "estimatedArrival": "2026-02-10T10:30:00.000Z",
      "version": 1,
      "updatedAt": "2026-02-10T06:00:00.000Z"
    }
  ],
  "pagination": {
    "cursor": null,
    "hasMore": false,
    "limit": 20,
    "total": 3
  },
  "meta": {
    "requestId": "req_del_001",
    "timestamp": "2026-02-10T08:15:00.000Z",
    "version": "v1"
  }
}
```

### 6.2 Get Delivery Detail

**`GET /v1/deliveries/{deliveryId}`**

Returns the full detail of a single delivery, including all metadata, proof-of-delivery information, and activity log.

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "id": "del_001_abcd",
    "shiftId": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "sequence": 1,
    "status": "completed",
    "destination": {
      "id": "hub_9988",
      "name": "Gurugram Hub #3",
      "type": "hub",
      "address": "Sector 44, Gurugram, Haryana",
      "lat": 28.4595,
      "lng": 77.0266,
      "contactName": "Suresh Mehta",
      "contactPhone": "+91-9876543210",
      "gateCode": "G44-NORTH",
      "specialInstructions": "Enter from Gate 2. Report to bay #7."
    },
    "fuel": {
      "type": "diesel",
      "quantityOrderedLiters": 2000,
      "quantityDeliveredLiters": 2000,
      "unitPrice": 89.50,
      "totalAmount": 179000.00,
      "currency": "INR"
    },
    "timing": {
      "scheduledArrival": "2026-02-10T07:15:00.000Z",
      "actualArrival": "2026-02-10T07:10:00.000Z",
      "completedAt": "2026-02-10T07:20:00.000Z",
      "dwellTimeMinutes": 10
    },
    "proofOfDelivery": {
      "receiverName": "Suresh Mehta",
      "receiverSignatureUrl": "https://cdn.fleettracker.io/pod/sig_del001_abcd.png",
      "photoUrls": [
        "https://cdn.fleettracker.io/pod/photo_del001_1.jpg",
        "https://cdn.fleettracker.io/pod/photo_del001_2.jpg"
      ],
      "dipReadingBefore": 5400,
      "dipReadingAfter": 7400,
      "sealNumber": "SEAL-2026-44871"
    },
    "location": {
      "arrivedAt": {
        "lat": 28.4596,
        "lng": 77.0267,
        "accuracy": 4.2
      },
      "completedAt": {
        "lat": 28.4596,
        "lng": 77.0267,
        "accuracy": 3.8
      }
    },
    "activityLog": [
      {
        "action": "status_change",
        "from": "pending",
        "to": "en_route",
        "timestamp": "2026-02-10T06:30:00.000Z",
        "source": "driver_app"
      },
      {
        "action": "status_change",
        "from": "en_route",
        "to": "arrived",
        "timestamp": "2026-02-10T07:10:00.000Z",
        "source": "geofence_auto"
      },
      {
        "action": "status_change",
        "from": "arrived",
        "to": "completed",
        "timestamp": "2026-02-10T07:20:00.000Z",
        "source": "driver_app"
      }
    ],
    "version": 4,
    "createdAt": "2026-02-10T06:00:00.000Z",
    "updatedAt": "2026-02-10T07:20:00.000Z"
  },
  "meta": {
    "requestId": "req_del_002",
    "timestamp": "2026-02-10T08:00:00.000Z",
    "version": "v1"
  }
}
```

### 6.3 Update Delivery Status -- Complete

**`POST /v1/deliveries/{deliveryId}/complete`**

Marks a delivery as successfully completed. Requires proof-of-delivery data.

**Request:**

```json
{
  "quantityDeliveredLiters": 2000,
  "proofOfDelivery": {
    "receiverName": "Suresh Mehta",
    "signatureDataUri": "data:image/png;base64,iVBORw0KGgo...",
    "photoDataUris": [
      "data:image/jpeg;base64,/9j/4AAQSkZJRg...",
      "data:image/jpeg;base64,/9j/4AAQSkZJRg..."
    ],
    "dipReadingBefore": 5400,
    "dipReadingAfter": 7400,
    "sealNumber": "SEAL-2026-44871"
  },
  "location": {
    "lat": 28.4596,
    "lng": 77.0267,
    "accuracy": 3.8,
    "timestamp": "2026-02-10T07:20:00.000Z"
  },
  "notes": "Delivery completed. All quantities verified.",
  "clientTimestamp": "2026-02-10T07:20:00.000Z",
  "clientVersion": 3
}
```

**Headers:**

```
Authorization: Bearer eyJhbGciOiJSUzI1NiIs...
X-Idempotency-Key: idem_del001_complete_20260210T072000
```

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "id": "del_001_abcd",
    "status": "completed",
    "quantityDeliveredLiters": 2000,
    "completedAt": "2026-02-10T07:20:00.000Z",
    "proofOfDelivery": {
      "receiverName": "Suresh Mehta",
      "receiverSignatureUrl": "https://cdn.fleettracker.io/pod/sig_del001_abcd.png",
      "photoUrls": [
        "https://cdn.fleettracker.io/pod/photo_del001_1.jpg",
        "https://cdn.fleettracker.io/pod/photo_del001_2.jpg"
      ],
      "sealNumber": "SEAL-2026-44871"
    },
    "version": 4,
    "updatedAt": "2026-02-10T07:20:01.000Z"
  },
  "meta": {
    "requestId": "req_del_003",
    "timestamp": "2026-02-10T07:20:01.000Z",
    "version": "v1"
  }
}
```

### 6.4 Update Delivery Status -- Failed

**`POST /v1/deliveries/{deliveryId}/fail`**

Marks a delivery as failed. A reason code and description are required for audit purposes.

**Request:**

```json
{
  "reasonCode": "site_closed",
  "reasonDescription": "Hub gate locked. No personnel on-site. Called contact number -- no response.",
  "photoDataUris": [
    "data:image/jpeg;base64,/9j/4AAQSkZJRg..."
  ],
  "location": {
    "lat": 28.4595,
    "lng": 77.0266,
    "accuracy": 5.1,
    "timestamp": "2026-02-10T07:25:00.000Z"
  },
  "clientTimestamp": "2026-02-10T07:25:00.000Z",
  "clientVersion": 2
}
```

**Failure Reason Codes:**

| Code | Description |
|------|-------------|
| `site_closed` | Destination site is closed or inaccessible |
| `no_receiver` | No authorized receiver present |
| `tank_full` | Destination tank is full, cannot accept delivery |
| `safety_issue` | Safety hazard prevents delivery |
| `vehicle_breakdown` | Delivery vehicle has broken down |
| `wrong_fuel_type` | Fuel type mismatch with destination order |
| `access_denied` | Access to site denied |
| `other` | Other reason (description required) |

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "id": "del_002_efgh",
    "status": "failed",
    "reasonCode": "site_closed",
    "reasonDescription": "Hub gate locked. No personnel on-site. Called contact number -- no response.",
    "failedAt": "2026-02-10T07:25:00.000Z",
    "photoUrls": [
      "https://cdn.fleettracker.io/pod/photo_del002_fail_1.jpg"
    ],
    "version": 3,
    "updatedAt": "2026-02-10T07:25:01.000Z"
  },
  "meta": {
    "requestId": "req_del_004",
    "timestamp": "2026-02-10T07:25:01.000Z",
    "version": "v1"
  }
}
```

---

## 7. GPS Tracking

GPS data is the backbone of the tracking platform. The driver app collects location points continuously and uploads them in batches to minimize battery drain and radio wake-ups. GPS data is stored in TimescaleDB hypertables for efficient time-series queries.

### 7.1 Batch Upload Locations

**`POST /v1/gps/batch`**

Uploads a batch of GPS location points collected by the driver app. This is the highest-frequency endpoint and is optimized for minimal payload size.

**Design Notes:**
- Maximum batch size: 500 points
- Points are deduplicated server-side by `(vehicleId, timestamp)` composite key
- Out-of-order points are accepted and sorted server-side
- The server responds with the latest acknowledged timestamp so the client can prune its local buffer

**Request (standard JSON):**

```json
{
  "vehicleId": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
  "shiftId": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "points": [
    {
      "t": "2026-02-10T08:00:00.000Z",
      "la": 28.7041,
      "ln": 77.1025,
      "a": 8.5,
      "s": 42.3,
      "h": 185.2,
      "al": 216.0,
      "b": 78
    },
    {
      "t": "2026-02-10T08:00:05.000Z",
      "la": 28.7043,
      "ln": 77.1028,
      "a": 6.2,
      "s": 45.1,
      "h": 183.7,
      "al": 215.8,
      "b": 77
    },
    {
      "t": "2026-02-10T08:00:10.000Z",
      "la": 28.7046,
      "ln": 77.1031,
      "a": 5.8,
      "s": 44.8,
      "h": 182.1,
      "al": 215.5,
      "b": 77
    }
  ]
}
```

**Abbreviated Field Reference:**

| Abbreviated | Full Name | Type | Unit | Required |
|-------------|-----------|------|------|----------|
| `t` | timestamp | ISO 8601 string | -- | Yes |
| `la` | latitude | float | degrees | Yes |
| `ln` | longitude | float | degrees | Yes |
| `a` | accuracy | float | meters | Yes |
| `s` | speed | float | km/h | No |
| `h` | heading | float | degrees (0-360) | No |
| `al` | altitude | float | meters | No |
| `b` | batteryLevel | integer | percent (0-100) | No |

**Headers:**

```
Authorization: Bearer eyJhbGciOiJSUzI1NiIs...
Content-Type: application/json
Content-Encoding: gzip
X-Idempotency-Key: idem_gps_batch_20260210T080010_vehf1e2
```

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "accepted": 3,
    "duplicates": 0,
    "lastAcknowledgedTimestamp": "2026-02-10T08:00:10.000Z",
    "serverTimestamp": "2026-02-10T08:00:11.500Z",
    "nextBatchIntervalMs": 5000
  },
  "meta": {
    "requestId": "req_gps_001",
    "timestamp": "2026-02-10T08:00:11.500Z",
    "version": "v1"
  }
}
```

**Response (207) -- Partial acceptance:**

```json
{
  "ok": true,
  "data": {
    "accepted": 2,
    "duplicates": 1,
    "rejected": 0,
    "lastAcknowledgedTimestamp": "2026-02-10T08:00:10.000Z",
    "issues": [
      {
        "index": 0,
        "reason": "duplicate",
        "timestamp": "2026-02-10T08:00:00.000Z"
      }
    ],
    "nextBatchIntervalMs": 5000
  },
  "meta": {
    "requestId": "req_gps_002",
    "timestamp": "2026-02-10T08:00:11.600Z",
    "version": "v1"
  }
}
```

### 7.2 Get Vehicle Location

**`GET /v1/vehicles/{vehicleId}/location`**

Returns the most recent known location for a vehicle. This endpoint is cached in Redis with a 5-second TTL.

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `history` | integer | 0 | Number of recent points to include (max 100) |
| `since` | ISO 8601 | (none) | Return points since this timestamp |

**Response (200) -- Current location only:**

```json
{
  "ok": true,
  "data": {
    "vehicleId": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
    "registrationNumber": "DL-01-AB-1234",
    "current": {
      "latitude": 28.7046,
      "longitude": 77.1031,
      "accuracy": 5.8,
      "speed": 44.8,
      "heading": 182.1,
      "altitude": 215.5,
      "batteryLevel": 77,
      "timestamp": "2026-02-10T08:00:10.000Z"
    },
    "status": "moving",
    "lastUpdated": "2026-02-10T08:00:10.000Z",
    "staleAfter": "2026-02-10T08:05:10.000Z"
  },
  "meta": {
    "requestId": "req_gps_003",
    "timestamp": "2026-02-10T08:00:15.000Z",
    "version": "v1"
  }
}
```

**Response (200) -- With history (`?history=5`):**

```json
{
  "ok": true,
  "data": {
    "vehicleId": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
    "registrationNumber": "DL-01-AB-1234",
    "current": {
      "latitude": 28.7046,
      "longitude": 77.1031,
      "accuracy": 5.8,
      "speed": 44.8,
      "heading": 182.1,
      "timestamp": "2026-02-10T08:00:10.000Z"
    },
    "history": [
      {
        "la": 28.7041,
        "ln": 77.1025,
        "s": 42.3,
        "t": "2026-02-10T08:00:00.000Z"
      },
      {
        "la": 28.7039,
        "ln": 77.1022,
        "s": 38.7,
        "t": "2026-02-10T07:59:55.000Z"
      },
      {
        "la": 28.7036,
        "ln": 77.1019,
        "s": 40.1,
        "t": "2026-02-10T07:59:50.000Z"
      },
      {
        "la": 28.7033,
        "ln": 77.1016,
        "s": 41.5,
        "t": "2026-02-10T07:59:45.000Z"
      },
      {
        "la": 28.7030,
        "ln": 77.1013,
        "s": 43.2,
        "t": "2026-02-10T07:59:40.000Z"
      }
    ],
    "status": "moving",
    "lastUpdated": "2026-02-10T08:00:10.000Z"
  },
  "meta": {
    "requestId": "req_gps_004",
    "timestamp": "2026-02-10T08:00:15.000Z",
    "version": "v1"
  }
}
```

---

## 8. Offline Sync

The sync system is the most critical component for the driver app's offline-first architecture. When the device is offline, all mutations are queued locally. Upon reconnection, the queue is uploaded to the server, which processes operations, detects conflicts, and returns resolution directives.

### 8.1 Upload Offline Queue

**`POST /v1/sync/upload`**

Uploads the locally queued operations to the server for processing. Operations are processed in order with transactional semantics per operation.

**Request:**

```json
{
  "deviceId": "dev_f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "syncSessionId": "sync_20260210_143000_abc",
  "lastKnownServerVersion": 42,
  "queue": [
    {
      "operationId": "op_001_xyz",
      "type": "delivery_complete",
      "resourceId": "del_003_ijkl",
      "resourceVersion": 2,
      "timestamp": "2026-02-10T09:15:00.000Z",
      "priority": 1,
      "payload": {
        "quantityDeliveredLiters": 3000,
        "proofOfDelivery": {
          "receiverName": "Amit Singh",
          "signatureDataUri": "data:image/png;base64,iVBORw0KGgo...",
          "dipReadingBefore": 2100,
          "dipReadingAfter": 5100,
          "sealNumber": "SEAL-2026-44872"
        },
        "location": {
          "lat": 28.6270,
          "lng": 77.3726,
          "accuracy": 7.1,
          "timestamp": "2026-02-10T09:15:00.000Z"
        },
        "clientTimestamp": "2026-02-10T09:15:00.000Z"
      },
      "checksum": "sha256:a1b2c3d4e5f6..."
    },
    {
      "operationId": "op_002_abc",
      "type": "delivery_status_update",
      "resourceId": "del_004_mnop",
      "resourceVersion": 1,
      "timestamp": "2026-02-10T09:20:00.000Z",
      "priority": 1,
      "payload": {
        "status": "en_route",
        "clientTimestamp": "2026-02-10T09:20:00.000Z"
      },
      "checksum": "sha256:f6e5d4c3b2a1..."
    },
    {
      "operationId": "op_003_def",
      "type": "gps_batch",
      "resourceId": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
      "resourceVersion": null,
      "timestamp": "2026-02-10T09:25:00.000Z",
      "priority": 2,
      "payload": {
        "points": [
          {
            "t": "2026-02-10T09:10:00.000Z",
            "la": 28.6250,
            "ln": 77.3700,
            "a": 9.2,
            "s": 35.4
          },
          {
            "t": "2026-02-10T09:15:00.000Z",
            "la": 28.6270,
            "ln": 77.3726,
            "a": 7.1,
            "s": 0.0
          }
        ]
      },
      "checksum": "sha256:1a2b3c4d5e6f..."
    }
  ]
}
```

**Operation Types:**

| Type | Priority | Description |
|------|----------|-------------|
| `delivery_complete` | 1 (highest) | Mark delivery as completed with proof |
| `delivery_fail` | 1 | Mark delivery as failed with reason |
| `delivery_status_update` | 1 | Transition delivery to en_route or arrived |
| `shift_end` | 1 | End the active shift |
| `gps_batch` | 2 | Batch of GPS location points |
| `notification_ack` | 3 (lowest) | Acknowledge receipt of a notification |

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "syncSessionId": "sync_20260210_143000_abc",
    "serverVersion": 45,
    "results": [
      {
        "operationId": "op_001_xyz",
        "status": "applied",
        "resourceId": "del_003_ijkl",
        "newVersion": 3,
        "serverTimestamp": "2026-02-10T14:30:01.000Z"
      },
      {
        "operationId": "op_002_abc",
        "status": "conflict",
        "resourceId": "del_004_mnop",
        "conflictType": "version_mismatch",
        "conflictDetail": {
          "clientVersion": 1,
          "serverVersion": 3,
          "serverState": {
            "status": "completed",
            "updatedAt": "2026-02-10T09:18:00.000Z",
            "updatedBy": "dispatch_dashboard"
          },
          "resolution": "server_wins",
          "reason": "Delivery was already completed by dispatch before your update was received."
        }
      },
      {
        "operationId": "op_003_def",
        "status": "applied",
        "resourceId": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
        "accepted": 2,
        "duplicates": 0,
        "serverTimestamp": "2026-02-10T14:30:01.000Z"
      }
    ],
    "pendingServerChanges": 3
  },
  "meta": {
    "requestId": "req_sync_001",
    "timestamp": "2026-02-10T14:30:01.000Z",
    "version": "v1"
  }
}
```

### 8.2 Get Sync Status

**`GET /v1/sync/status`**

Returns the current sync state for the authenticated driver's device, including pending server-side changes that the client has not yet acknowledged.

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `sinceVersion` | integer | 0 | Return changes since this version |

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "deviceId": "dev_f47ac10b-58cc-4372-a567-0e02b2c3d479",
    "currentServerVersion": 45,
    "lastClientAckVersion": 42,
    "pendingChanges": [
      {
        "type": "delivery_updated",
        "resourceId": "del_005_qrst",
        "version": 43,
        "summary": "Delivery sequence updated by dispatch.",
        "timestamp": "2026-02-10T09:00:00.000Z"
      },
      {
        "type": "delivery_added",
        "resourceId": "del_009_uvwx",
        "version": 44,
        "summary": "New urgent delivery assigned to your shift.",
        "timestamp": "2026-02-10T10:00:00.000Z"
      },
      {
        "type": "shift_updated",
        "resourceId": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
        "version": 45,
        "summary": "Shift end time extended to 16:00.",
        "timestamp": "2026-02-10T11:00:00.000Z"
      }
    ],
    "fullResyncRequired": false,
    "lastSyncTimestamp": "2026-02-10T08:00:00.000Z"
  },
  "meta": {
    "requestId": "req_sync_002",
    "timestamp": "2026-02-10T14:30:05.000Z",
    "version": "v1"
  }
}
```

### 8.3 Pull Server Changes (Delta Sync)

**`GET /v1/sync/changes`**

Downloads server-side changes that occurred since the client's last known version. This is the complement to `POST /v1/sync/upload` and forms the bidirectional sync protocol.

**Query Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `sinceVersion` | integer | Yes | Client's last acknowledged version |
| `limit` | integer | No (default 50) | Maximum changes to return |

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "changes": [
      {
        "version": 43,
        "type": "delivery_updated",
        "resourceType": "delivery",
        "resourceId": "del_005_qrst",
        "action": "update",
        "patch": {
          "sequence": 4,
          "estimatedArrival": "2026-02-10T11:00:00.000Z"
        },
        "fullResource": null,
        "timestamp": "2026-02-10T09:00:00.000Z",
        "source": "dispatch_dashboard"
      },
      {
        "version": 44,
        "type": "delivery_added",
        "resourceType": "delivery",
        "resourceId": "del_009_uvwx",
        "action": "create",
        "patch": null,
        "fullResource": {
          "id": "del_009_uvwx",
          "sequence": 9,
          "status": "pending",
          "destination": {
            "id": "hub_3322",
            "name": "South Delhi Hub",
            "type": "hub",
            "lat": 28.5245,
            "lng": 77.2066
          },
          "fuelType": "diesel",
          "quantityOrderedLiters": 1500,
          "estimatedArrival": "2026-02-10T13:00:00.000Z",
          "version": 1
        },
        "timestamp": "2026-02-10T10:00:00.000Z",
        "source": "dispatch_dashboard"
      },
      {
        "version": 45,
        "type": "shift_updated",
        "resourceType": "shift",
        "resourceId": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
        "action": "update",
        "patch": {
          "scheduledEndTime": "2026-02-10T16:00:00.000Z"
        },
        "fullResource": null,
        "timestamp": "2026-02-10T11:00:00.000Z",
        "source": "dispatch_dashboard"
      }
    ],
    "currentServerVersion": 45,
    "hasMore": false
  },
  "meta": {
    "requestId": "req_sync_003",
    "timestamp": "2026-02-10T14:30:06.000Z",
    "version": "v1"
  }
}
```

### 8.4 Acknowledge Changes

**`POST /v1/sync/ack`**

Acknowledges that the client has processed server changes up to a specific version.

**Request:**

```json
{
  "deviceId": "dev_f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "acknowledgedVersion": 45,
  "processedOperationIds": [
    "op_001_xyz",
    "op_002_abc",
    "op_003_def"
  ]
}
```

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "acknowledgedVersion": 45,
    "cleanedUpOperations": 3
  },
  "meta": {
    "requestId": "req_sync_004",
    "timestamp": "2026-02-10T14:30:07.000Z",
    "version": "v1"
  }
}
```

---

## 9. Notifications

Push notifications are used to alert drivers of new delivery assignments, schedule changes, urgent messages from dispatch, and system alerts. The app registers its push token with the server and can query notification history.

### 9.1 Register Device Token

**`POST /v1/notifications/register`**

Registers or updates the push notification token for the current device. Called on app startup and whenever the token is refreshed by FCM/APNs.

**Request:**

```json
{
  "deviceId": "dev_f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "token": "fMx7Kz2R3Qp...:APA91bH4k5j...",
  "platform": "android",
  "provider": "fcm",
  "appVersion": "1.4.2",
  "locale": "en-IN",
  "timezone": "Asia/Kolkata"
}
```

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "registered": true,
    "deviceId": "dev_f47ac10b-58cc-4372-a567-0e02b2c3d479",
    "tokenUpdated": true,
    "previousTokenInvalidated": true
  },
  "meta": {
    "requestId": "req_notif_001",
    "timestamp": "2026-02-10T06:00:02.000Z",
    "version": "v1"
  }
}
```

### 9.2 Get Notifications

**`GET /v1/notifications`**

Returns the notification history for the authenticated driver, ordered by most recent first.

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `limit` | integer | 20 | Maximum notifications per page |
| `cursor` | string | (none) | Pagination cursor |
| `unreadOnly` | boolean | false | Filter to unread notifications only |
| `type` | string | (all) | Filter by type: `delivery_assigned`, `schedule_change`, `urgent`, `system` |

**Response (200):**

```json
{
  "ok": true,
  "data": [
    {
      "id": "notif_001_abc",
      "type": "delivery_assigned",
      "title": "New Delivery Assigned",
      "body": "Urgent diesel delivery to South Delhi Hub added to your shift. 1500L.",
      "data": {
        "deliveryId": "del_009_uvwx",
        "action": "navigate_to_delivery"
      },
      "priority": "high",
      "read": false,
      "createdAt": "2026-02-10T10:00:00.000Z"
    },
    {
      "id": "notif_002_def",
      "type": "schedule_change",
      "title": "Shift Extended",
      "body": "Your shift has been extended to 16:00 due to additional deliveries.",
      "data": {
        "shiftId": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
        "action": "refresh_shift"
      },
      "priority": "normal",
      "read": false,
      "createdAt": "2026-02-10T11:00:00.000Z"
    },
    {
      "id": "notif_003_ghi",
      "type": "urgent",
      "title": "Route Advisory",
      "body": "Heavy traffic on NH-48 near Sector 44. Consider alternate route via Golf Course Road.",
      "data": {
        "action": "show_alert"
      },
      "priority": "high",
      "read": true,
      "readAt": "2026-02-10T08:05:00.000Z",
      "createdAt": "2026-02-10T08:00:00.000Z"
    }
  ],
  "pagination": {
    "cursor": "eyJpZCI6Im5vdGlmXzAwM19naGkifQ==",
    "hasMore": true,
    "limit": 20,
    "total": 47
  },
  "meta": {
    "requestId": "req_notif_002",
    "timestamp": "2026-02-10T14:30:00.000Z",
    "version": "v1"
  }
}
```

### 9.3 Mark Notifications as Read

**`POST /v1/notifications/read`**

Marks one or more notifications as read.

**Request:**

```json
{
  "notificationIds": ["notif_001_abc", "notif_002_def"],
  "markAllRead": false
}
```

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "updated": 2,
    "unreadCount": 12
  },
  "meta": {
    "requestId": "req_notif_003",
    "timestamp": "2026-02-10T14:30:10.000Z",
    "version": "v1"
  }
}
```

---

## 10. Payload Size Optimization

Mobile networks in delivery operating areas can be unreliable. Payload optimization is critical for ensuring responsive performance over 2G/3G connections and reducing data costs.

### 10.1 Field Abbreviation

High-frequency endpoints (GPS batch upload, location history) use abbreviated field names to reduce payload size. A mapping table is maintained between abbreviated and full field names.

**GPS Point Fields:**

| Full Name | Abbreviated | Savings |
|-----------|-------------|---------|
| `timestamp` | `t` | 7 bytes/field |
| `latitude` | `la` | 6 bytes/field |
| `longitude` | `ln` | 7 bytes/field |
| `accuracy` | `a` | 7 bytes/field |
| `speed` | `s` | 4 bytes/field |
| `heading` | `h` | 6 bytes/field |
| `altitude` | `al` | 6 bytes/field |
| `batteryLevel` | `b` | 11 bytes/field |

**Impact:** For a batch of 100 GPS points, abbreviated fields save approximately 5.4 KB per request (54 bytes per point x 100 points).

**Standard resource endpoints** (deliveries, shifts) use full field names for readability since they are called less frequently.

### 10.2 Sparse Fieldsets

Clients can request only the fields they need using the `X-Fields` header or `fields` query parameter:

```
GET /v1/shifts/current?fields=id,status,stats.deliveriesRemaining,stats.deliveriesCompleted
```

**Response with sparse fieldsets:**

```json
{
  "ok": true,
  "data": {
    "id": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "status": "active",
    "stats": {
      "deliveriesRemaining": 5,
      "deliveriesCompleted": 3
    }
  },
  "meta": {
    "requestId": "req_opt_001",
    "timestamp": "2026-02-10T10:00:00.000Z",
    "version": "v1"
  }
}
```

### 10.3 Pagination Strategy

**Cursor-based pagination** is used instead of offset-based pagination for all list endpoints. This prevents skipped or duplicated items when data changes between page fetches.

```
GET /v1/shifts/{shiftId}/deliveries?limit=5&cursor=eyJpZCI6ImRlbF8wMDVfcXJzdCJ9
```

Default page sizes are tuned per endpoint:

| Endpoint | Default Limit | Max Limit |
|----------|--------------|-----------|
| Deliveries list | 20 | 50 |
| Notifications | 20 | 100 |
| GPS history | 50 | 500 |
| Sync changes | 50 | 200 |

### 10.4 Delta Sync

Rather than fetching entire resource collections, the sync protocol supports delta synchronization. Clients track a `serverVersion` counter and only request changes since their last known version.

**Full sync** is only required when:
- The client has never synced before
- The client's `lastKnownServerVersion` is too far behind (server has pruned the changelog)
- The server explicitly sets `fullResyncRequired: true` in the sync status response

**Delta payloads** include:
- `action: "create"` -- full resource included
- `action: "update"` -- only changed fields (JSON patch)
- `action: "delete"` -- only resource ID

### 10.5 Gzip Compression

All API responses are gzip-compressed when the client sends `Accept-Encoding: gzip`. The client should also compress request bodies for large payloads (GPS batches) using `Content-Encoding: gzip`.

**Compression impact by endpoint:**

| Endpoint | Avg Uncompressed | Avg Compressed | Ratio |
|----------|-----------------|----------------|-------|
| GPS batch (100 pts) | 8.2 KB | 1.4 KB | 83% reduction |
| Delivery list (10 items) | 4.5 KB | 1.1 KB | 76% reduction |
| Sync upload (5 ops) | 6.8 KB | 1.6 KB | 77% reduction |
| Sync changes (20 items) | 12.3 KB | 2.8 KB | 77% reduction |

### 10.6 Conditional Requests (ETag)

For frequently polled endpoints, ETags prevent re-transferring unchanged data:

```
GET /v1/shifts/current
If-None-Match: "v5-sh_a1b2c3d4"
```

If unchanged, the server responds with `304 Not Modified` and an empty body, saving the entire payload transfer.

### 10.7 Binary GPS Encoding (Future)

For extreme bandwidth optimization, a binary encoding format is planned:

```
Content-Type: application/octet-stream
X-GPS-Encoding: fleet-binary-v1
```

Each point is encoded as a fixed 28-byte struct:

| Field | Type | Bytes |
|-------|------|-------|
| timestamp | uint64 (ms since epoch) | 8 |
| latitude | int32 (microdegrees) | 4 |
| longitude | int32 (microdegrees) | 4 |
| accuracy | uint16 (cm) | 2 |
| speed | uint16 (cm/s) | 2 |
| heading | uint16 (centidegrees) | 2 |
| altitude | int16 (decimeters) | 2 |
| battery | uint8 (percent) | 1 |
| flags | uint8 | 1 |
| reserved | -- | 2 |

This reduces a 100-point batch from approximately 8.2 KB (JSON) to 2.8 KB (binary), which further compresses to approximately 1.0 KB with gzip.

---

## 11. API Versioning

### 11.1 Versioning Strategy

FleetTracker uses **URL path versioning** as the primary strategy, with optional header-based negotiation for minor versions.

**URL Path Versioning (Major Versions):**

```
https://api.fleettracker.io/v1/shifts/current
https://api.fleettracker.io/v2/shifts/current
```

Major version increments indicate breaking changes that require client updates. Both the current and previous major version run simultaneously during transition periods.

**Header-Based Versioning (Minor Versions):**

```
X-API-Version: 2026-02-01
```

Minor, non-breaking changes (new optional fields, new enum values, new endpoints) are released under date-based API versions using custom headers. If the header is omitted, the latest minor version is used.

### 11.2 Version Negotiation

The server includes version information in every response:

```json
{
  "meta": {
    "version": "v1",
    "apiDate": "2026-02-01",
    "deprecation": null
  }
}
```

When using a deprecated version:

```json
{
  "meta": {
    "version": "v1",
    "apiDate": "2025-06-15",
    "deprecation": {
      "message": "This API version is deprecated and will be removed on 2026-06-15.",
      "sunsetDate": "2026-06-15",
      "migrationGuide": "https://docs.fleettracker.io/migration/v1-to-v2"
    }
  }
}
```

### 11.3 Deprecation Policy

| Phase | Duration | Behavior |
|-------|----------|----------|
| Active | Ongoing | Fully supported, all features available |
| Deprecated | 6 months | Functional, `Sunset` header included, deprecation warnings in response `meta` |
| Sunset | 1 month grace | Returns `410 Gone` with migration instructions |
| Removed | -- | Endpoint returns `404` |

**Deprecation Headers:**

```
Sunset: Sat, 15 Jun 2026 00:00:00 GMT
Deprecation: true
Link: <https://docs.fleettracker.io/migration/v1-to-v2>; rel="successor-version"
```

### 11.4 Forced App Update

When a client app version is too old to support the current minimum API version, the server returns:

```json
{
  "ok": false,
  "error": {
    "code": "APP_UPDATE_REQUIRED",
    "message": "Your app version (1.2.0) is no longer supported. Please update to version 1.4.0 or later.",
    "details": {
      "currentAppVersion": "1.2.0",
      "minimumAppVersion": "1.4.0",
      "updateUrl": {
        "android": "https://play.google.com/store/apps/details?id=io.fleettracker.driver",
        "ios": "https://apps.apple.com/app/fleettracker-driver/id1234567890"
      }
    }
  },
  "meta": {
    "requestId": "req_version_001",
    "timestamp": "2026-02-10T06:00:00.000Z",
    "version": "v1"
  }
}
```

HTTP Status: `426 Upgrade Required`

---

## 12. Offline Queue and Conflict Resolution

### 12.1 Sync Architecture Overview

```mermaid
sequenceDiagram
    participant App as Driver App
    participant Queue as Local Queue (SQLite)
    participant Server as FleetTracker API
    participant DB as PostgreSQL

    Note over App: Device goes offline

    App->>Queue: Enqueue: Complete Delivery #3
    App->>Queue: Enqueue: GPS batch (15 points)
    App->>Queue: Enqueue: Status update Delivery #4

    Note over App: Device reconnects

    App->>App: Sort queue by priority, then timestamp
    App->>Server: POST /v1/sync/upload (full queue)
    Server->>DB: Begin transaction per operation

    alt No Conflict
        Server->>DB: Apply operation
        DB-->>Server: Success (new version)
        Server-->>App: status: "applied"
    else Version Conflict
        Server->>DB: Load current resource state
        Server->>Server: Apply resolution strategy
        Server-->>App: status: "conflict" + resolution details
    end

    App->>Server: GET /v1/sync/changes?sinceVersion=42
    Server-->>App: Delta changes from server
    App->>Queue: Clear acknowledged operations
    App->>Server: POST /v1/sync/ack (version=45)
```

### 12.2 Local Queue Format

The offline queue is stored in a local SQLite database on the device. Each queued operation has the following structure:

```typescript
interface QueuedOperation {
  // Unique identifier for this operation (UUID v4)
  operationId: string;

  // Operation type determines processing logic
  type: 'delivery_complete' | 'delivery_fail' | 'delivery_status_update'
      | 'shift_end' | 'gps_batch' | 'notification_ack';

  // Target resource identifier
  resourceId: string;

  // Version of the resource when the client made the change
  // Used for optimistic concurrency control
  resourceVersion: number | null;

  // When the operation was created on the client
  timestamp: string; // ISO 8601

  // Processing priority (1 = highest, 3 = lowest)
  priority: 1 | 2 | 3;

  // The operation payload (varies by type)
  payload: Record<string, unknown>;

  // SHA-256 checksum of the payload for integrity verification
  checksum: string;

  // Number of times this operation has been attempted
  retryCount: number;

  // Last attempt timestamp (null if never attempted)
  lastAttemptAt: string | null;

  // Current status in the local queue
  localStatus: 'pending' | 'uploading' | 'applied' | 'conflict' | 'failed';
}
```

**SQLite Schema:**

```sql
CREATE TABLE sync_queue (
  operation_id    TEXT PRIMARY KEY,
  type            TEXT NOT NULL,
  resource_id     TEXT NOT NULL,
  resource_version INTEGER,
  timestamp       TEXT NOT NULL,
  priority        INTEGER NOT NULL DEFAULT 2,
  payload         TEXT NOT NULL,  -- JSON string
  checksum        TEXT NOT NULL,
  retry_count     INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  local_status    TEXT NOT NULL DEFAULT 'pending',
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_sync_queue_status_priority
  ON sync_queue(local_status, priority, timestamp);
```

### 12.3 Queue Priority and Ordering

Operations are processed in the following order:

1. **Priority** (ascending: 1 first, then 2, then 3)
2. **Timestamp** (ascending: oldest first within same priority)

```mermaid
graph TD
    A[Queue Processor] --> B{Sort by Priority}
    B --> C[Priority 1: Business-Critical]
    B --> D[Priority 2: Tracking Data]
    B --> E[Priority 3: Acknowledgements]

    C --> C1[delivery_complete]
    C --> C2[delivery_fail]
    C --> C3[delivery_status_update]
    C --> C4[shift_end]

    D --> D1[gps_batch]

    E --> E1[notification_ack]

    C1 --> F{Sort by Timestamp<br/>oldest first}
    C2 --> F
    C3 --> F
    C4 --> F
    D1 --> G{Sort by Timestamp<br/>oldest first}
    E1 --> H{Sort by Timestamp<br/>oldest first}

    F --> I[Upload Batch]
    G --> I
    H --> I
```

### 12.4 Conflict Detection

Conflicts are detected using a combination of **version vectors** and **timestamps**.

#### Version Vector Approach

Every mutable resource (delivery, shift) carries a monotonically increasing `version` field. When the client makes a mutation, it includes the `resourceVersion` it observed. The server compares this with the current version:

```
Client sends: resourceVersion = 2
Server has:   currentVersion = 2  -->  No conflict, apply and increment to 3
Server has:   currentVersion = 4  -->  Conflict detected (versions 3 and 4 were applied by others)
```

#### Timestamp-Based Fallback

For resources where version vectors are impractical (GPS data, which is append-only), timestamps are used:

```
Client timestamp: 2026-02-10T09:15:00.000Z
Server last update: 2026-02-10T09:18:00.000Z  -->  Server is ahead, evaluate further
```

#### Conflict Detection Flow

```mermaid
flowchart TD
    A[Receive Client Operation] --> B{Resource Version<br/>Included?}

    B -->|Yes| C{Client Version ==<br/>Server Version?}
    B -->|No| D{Append-Only<br/>Resource?}

    C -->|Yes| E[No Conflict<br/>Apply Operation]
    C -->|No| F[Conflict Detected]

    D -->|Yes: GPS| G[Accept All<br/>Deduplicate by Timestamp]
    D -->|No| H[Reject:<br/>Version Required]

    F --> I{Determine<br/>Resolution Strategy}

    I --> J[Server Wins]
    I --> K[Client Wins]
    I --> L[Merge]

    J --> M[Return Conflict Response<br/>with Server State]
    K --> N[Apply Client Change<br/>Override Server]
    L --> O[Merge Fields<br/>Return Merged State]

    E --> P[Increment Version<br/>Return New State]
```

### 12.5 Resolution Strategies

#### Strategy 1: Server Wins (Default for Business-Critical Data)

Used when the server-side state was set by a more authoritative source (dispatch dashboard, automated system) or when the server state is in a terminal state that cannot be rolled back.

**When applied:**
- Delivery is already `completed` or `failed` on server -- client cannot override
- Delivery was reassigned to another driver
- Shift was force-ended by dispatch

**Client experience:** The app receives the conflict response, displays the server's current state, and discards the local mutation.

**Example: Driver completes delivery offline, but dispatch already marked it complete:**

```json
{
  "operationId": "op_001_xyz",
  "status": "conflict",
  "resourceId": "del_003_ijkl",
  "conflictType": "version_mismatch",
  "conflictDetail": {
    "clientVersion": 2,
    "serverVersion": 4,
    "clientAction": "delivery_complete",
    "serverState": {
      "status": "completed",
      "quantityDeliveredLiters": 3000,
      "completedAt": "2026-02-10T09:10:00.000Z",
      "completedBy": "dispatch_user_42",
      "source": "dispatch_dashboard"
    },
    "resolution": "server_wins",
    "reason": "Delivery was already marked complete by dispatch at 09:10. Your completion at 09:15 has been recorded in the audit log but the server state is unchanged.",
    "auditRecorded": true
  }
}
```

#### Strategy 2: Client Wins (Driver-Sourced Ground Truth)

Used when the driver app is the authoritative source of truth, and the client's data should override whatever the server has.

**When applied:**
- Proof-of-delivery data (signatures, photos, dip readings) -- driver was physically present
- GPS data -- device sensors are ground truth
- Odometer readings -- physical measurement by driver

**Example: Driver submits proof-of-delivery but server had a partial update from automated geofence:**

```json
{
  "operationId": "op_004_ghi",
  "status": "applied",
  "resourceId": "del_003_ijkl",
  "resolution": "client_wins",
  "note": "Driver proof-of-delivery data overrides automated geofence completion. Proof-of-delivery attached.",
  "newVersion": 5,
  "serverTimestamp": "2026-02-10T14:30:02.000Z"
}
```

#### Strategy 3: Merge (Non-Overlapping Fields)

Used when the client and server have modified different fields of the same resource. The server merges both sets of changes.

**When applied:**
- Client updates delivery status while server updates delivery sequence/schedule
- Client adds notes while server updates destination contact info

**Example: Client sets delivery `arrived`, server updated `estimatedArrival`:**

```json
{
  "operationId": "op_005_jkl",
  "status": "merged",
  "resourceId": "del_005_qrst",
  "conflictType": "non_overlapping_fields",
  "conflictDetail": {
    "clientVersion": 2,
    "serverVersion": 3,
    "clientChanges": {
      "status": "arrived",
      "timing.actualArrival": "2026-02-10T10:55:00.000Z"
    },
    "serverChanges": {
      "sequence": 4,
      "estimatedArrival": "2026-02-10T11:00:00.000Z"
    },
    "mergedState": {
      "status": "arrived",
      "sequence": 4,
      "timing": {
        "actualArrival": "2026-02-10T10:55:00.000Z",
        "estimatedArrival": "2026-02-10T11:00:00.000Z"
      }
    },
    "resolution": "merge",
    "newVersion": 4
  }
}
```

### 12.6 Resolution Strategy Matrix

| Scenario | Client Action | Server State | Strategy | Rationale |
|----------|---------------|--------------|----------|-----------|
| Delivery completion conflict | `complete` | Already `completed` by dispatch | Server wins | Terminal state; audit both records |
| Delivery completion conflict | `complete` | Already `failed` by dispatch | Server wins | Terminal state cannot be reversed |
| Delivery completion conflict | `complete` | Still `en_route` or `arrived` | Client wins | Driver has physical proof |
| Delivery failure conflict | `fail` | Already `completed` | Server wins | Completion trumps failure |
| Status update vs. schedule change | `status: arrived` | `sequence` changed | Merge | Non-overlapping fields |
| GPS data gap | GPS batch upload | No conflicting data | Client wins (append) | GPS is append-only |
| Shift end conflict | `end_shift` | Shift already ended by dispatch | Server wins | Terminal state |
| Proof-of-delivery vs. no proof | POD data | No POD (auto-completed) | Client wins | Physical evidence overrides automation |

### 12.7 Specific Scenario: Delivery Completion Conflict

This is the most common and highest-impact conflict scenario.

**Scenario:** Driver is in a cellular dead zone while completing a delivery. They collect the receiver's signature, take photos, and record dip readings. Meanwhile, dispatch marks the delivery as complete from the dashboard with estimated quantities. When the driver regains connectivity, the sync upload encounters a conflict.

```mermaid
sequenceDiagram
    participant Driver as Driver App
    participant Server as API Server
    participant Dispatch as Dispatch Dashboard

    Note over Driver: 09:10 - Arrives at hub (offline)
    Driver->>Driver: Queue: status -> arrived

    Note over Dispatch: 09:12 - Dispatch marks complete (estimated)
    Dispatch->>Server: POST /deliveries/del_003/complete<br/>qty: 3000L (estimated)
    Server->>Server: Version 2 -> 3

    Note over Driver: 09:15 - Driver completes delivery (still offline)
    Driver->>Driver: Queue: complete with POD<br/>(signature, photos, dip readings)<br/>Based on version 2

    Note over Dispatch: 09:18 - Dispatch updates notes
    Dispatch->>Server: PATCH /deliveries/del_003<br/>notes: "Priority customer"
    Server->>Server: Version 3 -> 4

    Note over Driver: 09:30 - Device reconnects
    Driver->>Server: POST /v1/sync/upload<br/>[op: arrived (v2), op: complete (v2)]

    Server->>Server: Process op: arrived (v2)<br/>Server has v4 (completed)<br/>Conflict: terminal state

    Server->>Server: Process op: complete (v2)<br/>Server has v4 (completed)<br/>Conflict: already completed

    Note over Server: Resolution: SERVER WINS for status<br/>CLIENT WINS for POD data<br/>(driver has physical proof)

    Server->>Server: Merge: Keep server status=completed<br/>Replace POD with driver's data<br/>(signature, photos, actual dip readings)<br/>Version 4 -> 5

    Server-->>Driver: Conflict response with merged result

    Note over Driver: App shows: "Delivery was already<br/>marked complete by dispatch.<br/>Your proof-of-delivery has<br/>been recorded."
```

**Server Processing Logic:**

```
1. Receive operation: delivery_complete for del_003, clientVersion=2
2. Load server state: del_003, serverVersion=4, status=completed
3. Conflict detected: clientVersion(2) != serverVersion(4)
4. Status conflict: both are "completed" -> no status change needed
5. POD conflict: server has NO pod data, client HAS pod data
   -> Client wins for POD fields (physical evidence rule)
6. Quantity conflict: server has estimated 3000L, client has actual 3000L
   -> Client wins (on-site measurement)
7. Apply merged changes: update POD, quantity; keep server status & timestamp
8. Increment version to 5
9. Return merged result to client
```

### 12.8 Specific Scenario: GPS Data Gaps

**Scenario:** The driver passes through an area with no cellular coverage for 30 minutes. The device continues collecting GPS points locally. Upon reconnection, the client uploads the buffered points.

```mermaid
sequenceDiagram
    participant App as Driver App
    participant Buffer as Local GPS Buffer
    participant Server as API Server
    participant TSDB as TimescaleDB

    Note over App: 08:00 - Last successful upload
    App->>Server: POST /v1/gps/batch (points up to 08:00)
    Server-->>App: lastAcknowledgedTimestamp: 08:00:00

    Note over App: 08:01 - Connection lost

    loop Every 5 seconds (offline)
        App->>Buffer: Store GPS point locally
    end

    Note over App: 08:30 - Connection restored
    Note over Buffer: 360 points buffered (30 min x 12/min)

    App->>Server: POST /v1/gps/batch<br/>Batch 1: points 08:01 - 08:10 (120 points)
    Server->>TSDB: INSERT with ON CONFLICT DO NOTHING
    Server-->>App: accepted: 120, lastAck: 08:10:00

    App->>Server: POST /v1/gps/batch<br/>Batch 2: points 08:10 - 08:20 (120 points)
    Server->>TSDB: INSERT with ON CONFLICT DO NOTHING
    Server-->>App: accepted: 120, lastAck: 08:20:00

    App->>Server: POST /v1/gps/batch<br/>Batch 3: points 08:20 - 08:30 (120 points)
    Server->>TSDB: INSERT with ON CONFLICT DO NOTHING
    Server-->>App: accepted: 120, lastAck: 08:30:00

    App->>Buffer: Clear all points up to 08:30:00

    Note over Server: Gap in real-time tracking: 08:01-08:30<br/>Backfilled with offline data<br/>Timeline is now complete
```

**GPS Gap Handling Rules:**

1. **No conflict possible:** GPS data is append-only. Duplicate points (same vehicleId + timestamp) are silently ignored via `ON CONFLICT DO NOTHING`.
2. **Batch size limit:** Maximum 500 points per request. Long gaps are split into multiple sequential requests.
3. **Stale data threshold:** Points older than 72 hours are accepted but flagged as `stale` in the database.
4. **Gap detection:** The server detects gaps in the timeline and marks them. Backfilled data clears the gap markers.
5. **Adaptive batch interval:** The server can instruct the client to adjust its upload frequency via `nextBatchIntervalMs` in the response. During reconnection catch-up, this is set to 0 (upload as fast as possible).

### 12.9 Retry and Error Recovery

**Retry Policy:**

| Attempt | Delay | Notes |
|---------|-------|-------|
| 1 | Immediate | First try on reconnection |
| 2 | 5 seconds | Quick retry for transient failures |
| 3 | 30 seconds | Moderate backoff |
| 4 | 2 minutes | Extended backoff |
| 5 | 10 minutes | Near-maximum backoff |
| 6+ | 30 minutes | Maximum backoff, capped |

**Maximum retries:** 10 per operation. After 10 failed attempts, the operation is moved to a `dead_letter` status and the driver is notified to contact dispatch.

**Non-retryable errors:**

| HTTP Status | Error Code | Action |
|-------------|------------|--------|
| 400 | `VALIDATION_ERROR` | Discard operation, log error |
| 401 | `TOKEN_EXPIRED` | Refresh token first, then retry |
| 404 | `RESOURCE_NOT_FOUND` | Discard operation, log error |
| 409 | `CONFLICT` | Process conflict resolution, do not retry |
| 422 | `BUSINESS_RULE_VIOLATION` | Discard operation, notify driver |

### 12.10 Full Sync Recovery

When the delta sync mechanism cannot bridge the gap (client is too far behind), the server triggers a full resync:

**`GET /v1/sync/full`**

Returns the complete current state for the driver's active shift.

**Response (200):**

```json
{
  "ok": true,
  "data": {
    "serverVersion": 45,
    "shift": {
      "id": "sh_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "status": "active",
      "startTime": "2026-02-10T06:00:00.000Z",
      "scheduledEndTime": "2026-02-10T16:00:00.000Z",
      "vehicle": {
        "id": "veh_f1e2d3c4-b5a6-9870-fedc-ba0987654321",
        "registrationNumber": "DL-01-AB-1234"
      },
      "version": 8
    },
    "deliveries": [
      {
        "id": "del_001_abcd",
        "sequence": 1,
        "status": "completed",
        "fuelType": "diesel",
        "quantityOrderedLiters": 2000,
        "quantityDeliveredLiters": 2000,
        "version": 4
      },
      {
        "id": "del_003_ijkl",
        "sequence": 2,
        "status": "completed",
        "fuelType": "diesel",
        "quantityOrderedLiters": 3000,
        "quantityDeliveredLiters": 3000,
        "version": 5
      },
      {
        "id": "del_005_qrst",
        "sequence": 3,
        "status": "arrived",
        "fuelType": "petrol",
        "quantityOrderedLiters": 1500,
        "quantityDeliveredLiters": null,
        "version": 4
      },
      {
        "id": "del_009_uvwx",
        "sequence": 4,
        "status": "pending",
        "fuelType": "diesel",
        "quantityOrderedLiters": 1500,
        "quantityDeliveredLiters": null,
        "version": 1
      }
    ],
    "lastGpsTimestamp": "2026-02-10T08:30:00.000Z",
    "unreadNotificationCount": 2
  },
  "meta": {
    "requestId": "req_sync_full_001",
    "timestamp": "2026-02-10T14:30:10.000Z",
    "version": "v1"
  }
}
```

---

## 13. Real-Time Communication (WebSocket)

The REST API handles all mutations and data retrieval. For server-to-client push (live updates without polling), the platform uses a WebSocket channel alongside FCM/APNs push notifications as a fallback.

### 13.1 Connection Endpoint

```
WebSocket: wss://api.fleettracker.com/v1/ws
```

**Connection handshake:**

```
GET /v1/ws HTTP/1.1
Host: api.fleettracker.com
Upgrade: websocket
Connection: Upgrade
Authorization: Bearer <access_token>
X-Device-Id: device_abc123
```

The server validates the JWT and associates the socket with the driver's session. If the token is expired, the server closes the connection with code `4401` and the client must refresh the token via REST before reconnecting.

### 13.2 WebSocket vs Polling Decision

```mermaid
graph TD
    A[Client Connects] --> B{WebSocket Supported?}
    B -->|Yes| C[Establish WS Connection]
    B -->|No / Blocked| D[Fall Back to Polling]
    C --> E{Connection Stable?}
    E -->|Yes| F[Receive Real-Time Events]
    E -->|Lost| G[Reconnect with Backoff]
    G --> H{Reconnected?}
    H -->|Yes| F
    H -->|3 failures| D
    D --> I[Poll GET /v1/sync/status every 30s]
    I --> J{Changes Available?}
    J -->|Yes| K[Pull via GET /v1/sync/changes]
    J -->|No| I
```

| Strategy | Use Case | Latency | Battery Impact |
|----------|----------|---------|----------------|
| WebSocket | App in foreground, good connectivity | < 1 second | Low (persistent TCP) |
| Push Notification (FCM/APNs) | App in background or killed | 1-3 seconds | Minimal (OS-managed) |
| Polling Fallback | WebSocket blocked (corporate proxy) | Up to 30 seconds | Moderate (periodic wake) |

### 13.3 Message Envelope

All WebSocket messages use a consistent JSON envelope:

```json
{
  "type": "event_type",
  "id": "msg_unique_id",
  "timestamp": "2026-02-10T14:30:00.000Z",
  "payload": { }
}
```

### 13.4 Server → Client Event Types

#### `delivery.assigned`
New delivery added to the driver's active shift.

```json
{
  "type": "delivery.assigned",
  "id": "msg_001",
  "timestamp": "2026-02-10T14:30:00.000Z",
  "payload": {
    "deliveryId": "del_new_789",
    "destination": "Shell Station #42",
    "destinationType": "terminal",
    "address": "789 Market St, San Francisco, CA",
    "products": [
      { "name": "Diesel", "quantity": 2000, "unit": "gallons" }
    ],
    "scheduledTime": "2026-02-10T16:00:00.000Z",
    "priority": "normal"
  }
}
```

#### `delivery.updated`
Dispatch modified a delivery (e.g., quantity change, reschedule).

```json
{
  "type": "delivery.updated",
  "id": "msg_002",
  "timestamp": "2026-02-10T14:35:00.000Z",
  "payload": {
    "deliveryId": "del_123",
    "changes": {
      "scheduledTime": "2026-02-10T17:00:00.000Z",
      "products": [
        { "name": "Diesel", "quantity": 2500, "unit": "gallons" }
      ]
    },
    "reason": "Customer requested additional quantity",
    "version": 4
  }
}
```

#### `delivery.reassigned`
A delivery was reassigned away from this driver.

```json
{
  "type": "delivery.reassigned",
  "id": "msg_003",
  "timestamp": "2026-02-10T14:40:00.000Z",
  "payload": {
    "deliveryId": "del_456",
    "reason": "Reassigned to closer driver",
    "reassignedTo": "Driver B"
  }
}
```

#### `shift.updated`
Shift details changed (e.g., extended hours, vehicle swap).

```json
{
  "type": "shift.updated",
  "id": "msg_004",
  "timestamp": "2026-02-10T15:00:00.000Z",
  "payload": {
    "shiftId": "shift_today_001",
    "changes": {
      "scheduledEnd": "2026-02-10T20:00:00.000Z"
    },
    "reason": "Shift extended due to additional deliveries"
  }
}
```

#### `sync.required`
Server-side changes require the client to pull updates (used when the change is too complex for a push payload).

```json
{
  "type": "sync.required",
  "id": "msg_005",
  "timestamp": "2026-02-10T15:10:00.000Z",
  "payload": {
    "reason": "Multiple deliveries updated",
    "affectedResources": ["deliveries", "shift"],
    "serverVersion": 12
  }
}
```

### 13.5 Client → Server Messages

#### `ping` (Heartbeat)

```json
{
  "type": "ping",
  "id": "msg_ping_001",
  "timestamp": "2026-02-10T14:30:30.000Z",
  "payload": {}
}
```

Server responds with `pong`. If no ping is received within 60 seconds, the server closes the connection.

#### `ack` (Message Acknowledgement)

```json
{
  "type": "ack",
  "id": "msg_ack_001",
  "timestamp": "2026-02-10T14:30:01.000Z",
  "payload": {
    "messageId": "msg_001"
  }
}
```

Unacknowledged messages are retried up to 3 times, then delivered via push notification as fallback.

#### `location.update` (Real-Time GPS for Admin Dashboard)

```json
{
  "type": "location.update",
  "id": "msg_loc_001",
  "timestamp": "2026-02-10T14:30:05.000Z",
  "payload": {
    "lat": 37.7749,
    "lng": -122.4194,
    "speed": 45.2,
    "heading": 180,
    "accuracy": 8.5
  }
}
```

This enables **< 5 second latency** for admin dashboard live tracking. The server relays GPS updates from the driver's WebSocket to the admin's dashboard WebSocket in real time, with Redis pub/sub for cross-server routing.

### 13.6 Connection Lifecycle

```mermaid
sequenceDiagram
    participant App as Driver App
    participant WS as WebSocket Server
    participant Redis as Redis Pub/Sub
    participant Admin as Admin Dashboard

    App->>WS: Connect (Bearer token)
    WS->>WS: Validate JWT
    WS-->>App: Connection Accepted

    loop Every 30s
        App->>WS: ping
        WS-->>App: pong
    end

    Note over App,WS: Real-time GPS for admin dashboard
    App->>WS: location.update (lat, lng)
    WS->>Redis: PUBLISH driver:{id}:location
    Redis->>Admin: Location update (< 1s)

    Note over WS,App: Server pushes delivery changes
    WS-->>App: delivery.assigned (new delivery)
    App->>WS: ack (messageId)

    Note over App,WS: Connection lost
    App--xWS: Connection dropped
    App->>App: Queue GPS updates locally
    App->>App: Reconnect with exponential backoff
    App->>WS: Reconnect (Bearer token)
    WS-->>App: Connection Accepted
    WS-->>App: Missed events since last ack
```

### 13.7 Reconnection Strategy

| Attempt | Delay | Action |
|---------|-------|--------|
| 1 | Immediate | Reconnect |
| 2 | 1 second | Reconnect |
| 3 | 5 seconds | Reconnect |
| 4 | 15 seconds | Reconnect |
| 5 | 30 seconds | Reconnect |
| 6+ | 60 seconds (capped) | Reconnect |
| After 10 failures | -- | Fall back to polling; retry WebSocket every 5 minutes |

On successful reconnection, the server replays any unacknowledged events that occurred during the disconnection period (up to 1 hour of history).

### 13.8 Admin Dashboard Real-Time Architecture

For the admin's requirement to see driver locations with **< 5 second delay**, the architecture uses:

1. **Driver → Server:** GPS transmitted via WebSocket `location.update` (every 5s while moving)
2. **Server → Redis:** Published to `driver:{id}:location` channel (< 1 ms)
3. **Redis → Admin Server:** Subscribed admin WebSocket servers receive updates (< 1 ms)
4. **Admin Server → Dashboard:** Pushed to admin's WebSocket connection (< 1 ms)

**Total end-to-end latency:** < 100 ms under normal conditions, well within the < 5 second requirement.

When WebSocket is unavailable, GPS data flows through the REST batch endpoint and Redis is updated by the batch writer, resulting in up to 30-second latency (still acceptable for most admin views).

---

## Appendix A: Complete Endpoint Reference

| Method | Path | Description | Auth |
|--------|------|-------------|------|
| `POST` | `/v1/auth/login` | Authenticate driver | No |
| `POST` | `/v1/auth/refresh` | Refresh access token | No |
| `POST` | `/v1/auth/logout` | End session | Yes |
| `GET` | `/v1/shifts/current` | Get current active shift | Yes |
| `POST` | `/v1/shifts/start` | Start a new shift | Yes |
| `POST` | `/v1/shifts/{shiftId}/end` | End an active shift | Yes |
| `GET` | `/v1/shifts/{shiftId}/deliveries` | List shift deliveries | Yes |
| `GET` | `/v1/deliveries/{deliveryId}` | Get delivery detail | Yes |
| `POST` | `/v1/deliveries/{deliveryId}/complete` | Mark delivery complete | Yes |
| `POST` | `/v1/deliveries/{deliveryId}/fail` | Mark delivery failed | Yes |
| `POST` | `/v1/gps/batch` | Upload GPS point batch | Yes |
| `GET` | `/v1/vehicles/{vehicleId}/location` | Get vehicle location | Yes |
| `POST` | `/v1/sync/upload` | Upload offline queue | Yes |
| `GET` | `/v1/sync/status` | Get sync status | Yes |
| `GET` | `/v1/sync/changes` | Pull server changes | Yes |
| `POST` | `/v1/sync/ack` | Acknowledge changes | Yes |
| `GET` | `/v1/sync/full` | Full state resync | Yes |
| `POST` | `/v1/notifications/register` | Register push token | Yes |
| `GET` | `/v1/notifications` | Get notification list | Yes |
| `POST` | `/v1/notifications/read` | Mark notifications read | Yes |

## Appendix B: Error Code Reference

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `INVALID_CREDENTIALS` | 401 | Employee ID or PIN is incorrect |
| `ACCOUNT_LOCKED` | 401 | Too many failed login attempts |
| `TOKEN_EXPIRED` | 401 | Access token has expired |
| `REFRESH_TOKEN_REUSED` | 401 | Refresh token reuse detected (possible theft) |
| `UNAUTHORIZED` | 403 | Not authorized for this resource |
| `SHIFT_ALREADY_ACTIVE` | 422 | Driver already has an active shift |
| `NO_ACTIVE_SHIFT` | 422 | Operation requires an active shift |
| `PENDING_DELIVERIES_EXIST` | 422 | Cannot end shift with pending deliveries |
| `DELIVERY_NOT_IN_SHIFT` | 403 | Delivery does not belong to current shift |
| `INVALID_STATUS_TRANSITION` | 422 | Status transition not allowed (e.g., pending to completed) |
| `DELIVERY_ALREADY_TERMINAL` | 409 | Delivery is already completed or failed |
| `GPS_BATCH_TOO_LARGE` | 400 | Batch exceeds 500 point limit |
| `GPS_POINTS_TOO_STALE` | 422 | Points older than 72 hours |
| `SYNC_VERSION_TOO_OLD` | 409 | Client is too far behind, full resync required |
| `IDEMPOTENCY_KEY_CONFLICT` | 409 | Same key used with different payload |
| `APP_UPDATE_REQUIRED` | 426 | App version no longer supported |
| `RATE_LIMIT_EXCEEDED` | 429 | Too many requests |
| `VEHICLE_NOT_ASSIGNED` | 422 | Vehicle is not assigned to this driver |
| `VALIDATION_ERROR` | 400 | Request body failed validation |

## Appendix C: Delivery Status State Machine

```mermaid
stateDiagram-v2
    [*] --> pending : Assigned to shift

    pending --> en_route : Driver departs
    en_route --> arrived : Geofence trigger or manual
    arrived --> completed : POD submitted
    arrived --> failed : Failure reported

    en_route --> failed : Failure reported

    pending --> failed : Failure reported (e.g., vehicle breakdown)

    completed --> [*]
    failed --> [*]

    note right of completed : Terminal state.<br/>Cannot be reversed.<br/>POD data immutable.
    note right of failed : Terminal state.<br/>Requires reason code.<br/>May be rescheduled<br/>as new delivery.
```

---

*This document is maintained by the FleetTracker Engineering Team. For questions or proposed changes, open a pull request against the `docs/` directory in the monorepo.*
