// Domain types for the Fleet Tracking Platform

export type DeliveryStatus = 'pending' | 'in_progress' | 'completed' | 'failed';
export type DestinationType = 'hub' | 'terminal';
export type ProductType = 'diesel' | 'petrol' | 'kerosene' | 'lpg';
export type SyncStatus = 'synced' | 'pending' | 'failed';
export type QueueItemPriority = 'critical' | 'high' | 'medium' | 'low';
export type QueueItemStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'driver' | 'admin';
  licenseNumber?: string;
  phone?: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface Vehicle {
  id: string;
  plateNumber: string;
  make: string;
  model: string;
  capacity: number; // gallons
}

export interface Shift {
  id: string;
  driverId: string;
  vehicleId: string;
  vehicle?: Vehicle;
  date: string; // ISO date
  startTime: string | null;
  endTime: string | null;
  status: 'scheduled' | 'active' | 'completed';
  deliveries: Delivery[];
}

export interface DeliveryProduct {
  id: string;
  deliveryId: string;
  productType: ProductType;
  assignedQuantity: number; // gallons
  deliveredQuantity: number | null; // gallons
}

export interface Delivery {
  id: string;
  shiftId: string;
  orderId: string;
  destinationType: DestinationType;
  destinationName: string;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
  products: DeliveryProduct[];
  status: DeliveryStatus;
  scheduledTime: string | null;
  completedTime: string | null;
  failureReason: string | null;
  notes: string | null;
  signature: string | null; // base64
  syncStatus: SyncStatus;
  version: number;
  updatedAt: string;
}

export interface GPSLocation {
  id: string;
  latitude: number;
  longitude: number;
  altitude: number | null;
  speed: number | null;
  heading: number | null;
  accuracy: number | null;
  timestamp: string;
  synced: boolean;
}

export interface SyncQueueItem {
  id: string;
  type: 'delivery_update' | 'gps_batch' | 'shift_update';
  payload: string; // JSON string
  priority: QueueItemPriority;
  status: QueueItemStatus;
  retryCount: number;
  maxRetries: number;
  createdAt: string;
  lastAttempt: string | null;
  errorMessage: string | null;
}

export interface NetworkState {
  isConnected: boolean;
  isInternetReachable: boolean;
  type: string | null;
}

export interface AppState {
  user: User | null;
  tokens: AuthTokens | null;
  currentShift: Shift | null;
  isOnline: boolean;
  syncQueue: SyncQueueItem[];
  pendingSyncCount: number;
  isSyncing: boolean;
  gpsTracking: boolean;
  lastLocation: GPSLocation | null;
}
