import { AuthTokens, Delivery, Shift, User } from '../types';

const MOCK_USER: User = {
  id: 'driver-001',
  email: 'john.driver@fleet.com',
  name: 'John Mitchell',
  role: 'driver',
  licenseNumber: 'CDL-2847591',
  phone: '+1-555-0142',
};

const MOCK_TOKENS: AuthTokens = {
  accessToken: 'mock-access-token-xyz',
  refreshToken: 'mock-refresh-token-abc',
  expiresAt: Date.now() + 24 * 60 * 60 * 1000,
};

function today(): string {
  return new Date().toISOString().split('T')[0];
}

const MOCK_DELIVERIES: Delivery[] = [
  {
    id: 'del-001',
    shiftId: 'shift-001',
    orderId: 'ORD-2024-1001',
    destinationType: 'terminal',
    destinationName: 'Sunoco Gas Station #127',
    destinationAddress: '1450 Market St, San Francisco, CA 94103',
    destinationLat: 37.7749,
    destinationLng: -122.4194,
    products: [
      { id: 'dp-001', deliveryId: 'del-001', productType: 'diesel', assignedQuantity: 2500, deliveredQuantity: null },
      { id: 'dp-002', deliveryId: 'del-001', productType: 'petrol', assignedQuantity: 3000, deliveredQuantity: null },
    ],
    status: 'pending',
    scheduledTime: `${today()}T08:00:00Z`,
    completedTime: null,
    failureReason: null,
    notes: null,
    signature: null,
    syncStatus: 'synced',
    version: 1,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'del-002',
    shiftId: 'shift-001',
    orderId: 'ORD-2024-1002',
    destinationType: 'hub',
    destinationName: 'Central Fuel Distribution Hub',
    destinationAddress: '2800 16th St, San Francisco, CA 94103',
    destinationLat: 37.7650,
    destinationLng: -122.4100,
    products: [
      { id: 'dp-003', deliveryId: 'del-002', productType: 'diesel', assignedQuantity: 5000, deliveredQuantity: null },
    ],
    status: 'pending',
    scheduledTime: `${today()}T10:30:00Z`,
    completedTime: null,
    failureReason: null,
    notes: null,
    signature: null,
    syncStatus: 'synced',
    version: 1,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'del-003',
    shiftId: 'shift-001',
    orderId: 'ORD-2024-1003',
    destinationType: 'terminal',
    destinationName: 'Shell Station #89',
    destinationAddress: '500 Van Ness Ave, San Francisco, CA 94102',
    destinationLat: 37.7805,
    destinationLng: -122.4220,
    products: [
      { id: 'dp-004', deliveryId: 'del-003', productType: 'petrol', assignedQuantity: 4000, deliveredQuantity: null },
      { id: 'dp-005', deliveryId: 'del-003', productType: 'diesel', assignedQuantity: 1500, deliveredQuantity: null },
    ],
    status: 'pending',
    scheduledTime: `${today()}T13:00:00Z`,
    completedTime: null,
    failureReason: null,
    notes: null,
    signature: null,
    syncStatus: 'synced',
    version: 1,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'del-004',
    shiftId: 'shift-001',
    orderId: 'ORD-2024-1004',
    destinationType: 'terminal',
    destinationName: 'Chevron #312',
    destinationAddress: '1200 19th Ave, San Francisco, CA 94122',
    destinationLat: 37.7600,
    destinationLng: -122.4780,
    products: [
      { id: 'dp-006', deliveryId: 'del-004', productType: 'petrol', assignedQuantity: 3500, deliveredQuantity: null },
    ],
    status: 'pending',
    scheduledTime: `${today()}T15:00:00Z`,
    completedTime: null,
    failureReason: null,
    notes: null,
    signature: null,
    syncStatus: 'synced',
    version: 1,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'del-005',
    shiftId: 'shift-001',
    orderId: 'ORD-2024-1005',
    destinationType: 'hub',
    destinationName: 'Bay Area Fuel Depot',
    destinationAddress: '3400 Cesar Chavez St, San Francisco, CA 94110',
    destinationLat: 37.7480,
    destinationLng: -122.4070,
    products: [
      { id: 'dp-007', deliveryId: 'del-005', productType: 'diesel', assignedQuantity: 6000, deliveredQuantity: null },
      { id: 'dp-008', deliveryId: 'del-005', productType: 'petrol', assignedQuantity: 4000, deliveredQuantity: null },
    ],
    status: 'pending',
    scheduledTime: `${today()}T16:30:00Z`,
    completedTime: null,
    failureReason: null,
    notes: null,
    signature: null,
    syncStatus: 'synced',
    version: 1,
    updatedAt: new Date().toISOString(),
  },
];

export async function mockLogin(
  email: string,
  password: string
): Promise<{ user: User; tokens: AuthTokens }> {
  await delay(800);

  if (!email || !password) {
    throw new Error('Email and password are required');
  }

  return { user: MOCK_USER, tokens: MOCK_TOKENS };
}

export async function mockGetCurrentShift(driverId: string): Promise<Shift> {
  await delay(600);

  return {
    id: 'shift-001',
    driverId,
    vehicleId: 'vehicle-001',
    vehicle: {
      id: 'vehicle-001',
      plateNumber: 'CA-7X-F291',
      make: 'Peterbilt',
      model: '579 Tanker',
      capacity: 9000,
    },
    date: today(),
    startTime: null,
    endTime: null,
    status: 'scheduled',
    deliveries: MOCK_DELIVERIES,
  };
}

export async function mockSyncDeliveryUpdate(payload: any): Promise<{
  success: boolean;
  conflict?: boolean;
  serverVersion?: number;
}> {
  await delay(500);
  return { success: true };
}

export async function mockSyncGPSBatch(
  locations: any[]
): Promise<{ success: boolean; syncedCount: number }> {
  await delay(300);
  return { success: true, syncedCount: locations.length };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
