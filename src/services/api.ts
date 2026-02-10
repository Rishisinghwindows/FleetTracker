import * as SecureStore from 'expo-secure-store';
import { AuthTokens, Shift, Delivery, User } from '../types';
import { mockLogin, mockGetCurrentShift, mockSyncDeliveryUpdate, mockSyncGPSBatch } from './mockApi';

const API_BASE_URL = 'https://api.fleettracker.example.com/v1';
const USE_MOCK = true; // Toggle for demo/prototype

async function getAuthHeaders(): Promise<Record<string, string>> {
  const token = await SecureStore.getItemAsync('accessToken');
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers: { ...headers, ...options.headers },
  });

  if (!response.ok) {
    if (response.status === 401) {
      const refreshed = await refreshToken();
      if (refreshed) {
        return apiRequest(endpoint, options);
      }
      throw new Error('SESSION_EXPIRED');
    }
    throw new Error(`API Error: ${response.status}`);
  }

  return response.json();
}

async function refreshToken(): Promise<boolean> {
  try {
    const refreshTokenValue = await SecureStore.getItemAsync('refreshToken');
    if (!refreshTokenValue) return false;

    const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: refreshTokenValue }),
    });

    if (!response.ok) return false;

    const tokens: AuthTokens = await response.json();
    await SecureStore.setItemAsync('accessToken', tokens.accessToken);
    await SecureStore.setItemAsync('refreshToken', tokens.refreshToken);
    return true;
  } catch {
    return false;
  }
}

// Auth
export async function login(
  email: string,
  password: string
): Promise<{ user: User; tokens: AuthTokens }> {
  if (USE_MOCK) return mockLogin(email, password);

  return apiRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export async function logout(): Promise<void> {
  await SecureStore.deleteItemAsync('accessToken');
  await SecureStore.deleteItemAsync('refreshToken');
  await SecureStore.deleteItemAsync('user');
}

// Shifts
export async function fetchCurrentShift(driverId: string): Promise<Shift | null> {
  if (USE_MOCK) return mockGetCurrentShift(driverId);

  return apiRequest(`/drivers/${driverId}/shifts/current`);
}

// Sync
export async function syncDeliveryUpdate(payload: {
  deliveryId: string;
  status: string;
  completedTime: string | null;
  failureReason: string | null;
  notes: string | null;
  deliveredQuantities: any[];
  version: number;
}): Promise<{ success: boolean; conflict?: boolean; serverVersion?: number }> {
  if (USE_MOCK) return mockSyncDeliveryUpdate(payload);

  return apiRequest('/sync/deliveries', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function syncGPSBatch(
  locations: { latitude: number; longitude: number; timestamp: string; speed: number | null; heading: number | null; accuracy: number | null }[]
): Promise<{ success: boolean; syncedCount: number }> {
  if (USE_MOCK) return mockSyncGPSBatch(locations);

  return apiRequest('/sync/gps', {
    method: 'POST',
    body: JSON.stringify({ locations }),
  });
}
