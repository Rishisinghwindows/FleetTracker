import React, { createContext, useContext, useReducer, useEffect, ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import NetInfo from '@react-native-community/netinfo';
import { AppState, User, AuthTokens, Shift, GPSLocation } from '../types';
import { getPendingCount } from '../database/syncQueueRepository';
import { getUnsyncedCount } from '../database/gpsRepository';

type AppAction =
  | { type: 'SET_USER'; payload: { user: User; tokens: AuthTokens } }
  | { type: 'LOGOUT' }
  | { type: 'SET_SHIFT'; payload: Shift | null }
  | { type: 'SET_ONLINE'; payload: boolean }
  | { type: 'SET_PENDING_SYNC'; payload: number }
  | { type: 'SET_SYNCING'; payload: boolean }
  | { type: 'SET_GPS_TRACKING'; payload: boolean }
  | { type: 'SET_LAST_LOCATION'; payload: GPSLocation }
  | { type: 'UPDATE_DELIVERY_STATUS'; payload: { deliveryId: string; status: string } }
  | { type: 'RESTORE_SESSION'; payload: { user: User; tokens: AuthTokens } };

const initialState: AppState = {
  user: null,
  tokens: null,
  currentShift: null,
  isOnline: true,
  syncQueue: [],
  pendingSyncCount: 0,
  isSyncing: false,
  gpsTracking: false,
  lastLocation: null,
};

function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'SET_USER':
    case 'RESTORE_SESSION':
      return {
        ...state,
        user: action.payload.user,
        tokens: action.payload.tokens,
      };
    case 'LOGOUT':
      return { ...initialState, isOnline: state.isOnline };
    case 'SET_SHIFT':
      return { ...state, currentShift: action.payload };
    case 'SET_ONLINE':
      return { ...state, isOnline: action.payload };
    case 'SET_PENDING_SYNC':
      return { ...state, pendingSyncCount: action.payload };
    case 'SET_SYNCING':
      return { ...state, isSyncing: action.payload };
    case 'SET_GPS_TRACKING':
      return { ...state, gpsTracking: action.payload };
    case 'SET_LAST_LOCATION':
      return { ...state, lastLocation: action.payload };
    case 'UPDATE_DELIVERY_STATUS':
      if (!state.currentShift) return state;
      return {
        ...state,
        currentShift: {
          ...state.currentShift,
          deliveries: state.currentShift.deliveries.map((d) =>
            d.id === action.payload.deliveryId
              ? { ...d, status: action.payload.status as any, syncStatus: 'pending' }
              : d
          ),
        },
      };
    default:
      return state;
  }
}

interface AppContextType {
  state: AppState;
  dispatch: React.Dispatch<AppAction>;
  refreshPendingCount: () => Promise<void>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(appReducer, initialState);

  // Monitor network state
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((netState) => {
      dispatch({ type: 'SET_ONLINE', payload: netState.isConnected ?? false });
    });
    return () => unsubscribe();
  }, []);

  // Restore session on mount
  useEffect(() => {
    (async () => {
      try {
        const userJson = await SecureStore.getItemAsync('user');
        const accessToken = await SecureStore.getItemAsync('accessToken');
        const refreshToken = await SecureStore.getItemAsync('refreshToken');

        if (userJson && accessToken && refreshToken) {
          const user = JSON.parse(userJson);
          dispatch({
            type: 'RESTORE_SESSION',
            payload: {
              user,
              tokens: {
                accessToken,
                refreshToken,
                expiresAt: Date.now() + 24 * 60 * 60 * 1000,
              },
            },
          });
        }
      } catch (error) {
        console.error('Failed to restore session:', error);
      }
    })();
  }, []);

  const refreshPendingCount = async () => {
    const queueCount = await getPendingCount();
    const gpsCount = await getUnsyncedCount();
    dispatch({ type: 'SET_PENDING_SYNC', payload: queueCount + gpsCount });
  };

  return (
    <AppContext.Provider value={{ state, dispatch, refreshPendingCount }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextType {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
