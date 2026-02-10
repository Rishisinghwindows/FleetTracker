import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useApp } from '../context/AppContext';
import { fetchCurrentShift } from '../services/api';
import { saveShift } from '../database/shiftRepository';
import { saveDeliveries } from '../database/deliveryRepository';
import { getCurrentShift } from '../database/shiftRepository';
import DeliveryCard from '../components/DeliveryCard';
import SyncStatusBar from '../components/SyncStatusBar';
import { Delivery, Shift } from '../types';
import { processSyncQueue } from '../services/syncService';

export default function ShiftScreen() {
  const navigation = useNavigation<any>();
  const { state, dispatch, refreshPendingCount } = useApp();
  const insets = useSafeAreaInsets();
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadShift = useCallback(async (showLoader = true) => {
    if (showLoader) setIsLoading(true);
    try {
      if (state.isOnline && state.user) {
        // Fetch from server
        const shift = await fetchCurrentShift(state.user.id);
        if (shift) {
          await saveShift(shift);
          await saveDeliveries(shift.id, shift.deliveries);
          dispatch({ type: 'SET_SHIFT', payload: shift });
        }
      } else if (state.user) {
        // Load from local DB
        const localShift = await getCurrentShift(state.user.id);
        if (localShift) {
          dispatch({ type: 'SET_SHIFT', payload: localShift });
        }
      }
    } catch (error) {
      console.error('Failed to load shift:', error);
      // Fallback to local data
      if (state.user) {
        const localShift = await getCurrentShift(state.user.id);
        if (localShift) {
          dispatch({ type: 'SET_SHIFT', payload: localShift });
        }
      }
    } finally {
      setIsLoading(false);
      setRefreshing(false);
      await refreshPendingCount();
    }
  }, [state.isOnline, state.user, dispatch, refreshPendingCount]);

  useEffect(() => {
    loadShift();
  }, []);

  // Auto-sync when coming back online
  useEffect(() => {
    if (state.isOnline && state.pendingSyncCount > 0) {
      dispatch({ type: 'SET_SYNCING', payload: true });
      processSyncQueue()
        .then(() => refreshPendingCount())
        .finally(() => dispatch({ type: 'SET_SYNCING', payload: false }));
    }
  }, [state.isOnline]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadShift(false);
  }, [loadShift]);

  const handleDeliveryPress = (delivery: Delivery) => {
    navigation.navigate('DeliveryDetail', { deliveryId: delivery.id });
  };

  const handleStartShift = () => {
    if (state.currentShift) {
      dispatch({
        type: 'SET_SHIFT',
        payload: { ...state.currentShift, status: 'active', startTime: new Date().toISOString() },
      });
    }
  };

  const shift = state.currentShift;
  const completedCount = shift?.deliveries.filter((d) => d.status === 'completed').length ?? 0;
  const totalCount = shift?.deliveries.length ?? 0;
  const totalGallons = shift?.deliveries.reduce(
    (sum, d) => sum + d.products.reduce((pSum, p) => pSum + p.assignedQuantity, 0),
    0
  ) ?? 0;

  if (isLoading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#1a73e8" />
        <Text style={styles.loadingText}>Loading shift...</Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <SyncStatusBar />

      {/* Shift Header */}
      <View style={styles.shiftHeader}>
        <View style={styles.shiftInfo}>
          <Text style={styles.shiftTitle}>Today's Shift</Text>
          <Text style={styles.shiftDate}>
            {new Date().toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            })}
          </Text>
          {shift?.vehicle && (
            <Text style={styles.vehicleInfo}>
              {shift.vehicle.make} {shift.vehicle.model} · {shift.vehicle.plateNumber}
            </Text>
          )}
        </View>

        {shift?.status === 'scheduled' && (
          <TouchableOpacity style={styles.startButton} onPress={handleStartShift}>
            <Text style={styles.startButtonText}>Start Shift</Text>
          </TouchableOpacity>
        )}
        {shift?.status === 'active' && (
          <View style={styles.activeBadge}>
            <Text style={styles.activeBadgeText}>Active</Text>
          </View>
        )}
      </View>

      {/* Progress Summary */}
      <View style={styles.progressContainer}>
        <View style={styles.progressBar}>
          <View
            style={[
              styles.progressFill,
              { width: totalCount > 0 ? `${(completedCount / totalCount) * 100}%` : '0%' },
            ]}
          />
        </View>
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{completedCount}/{totalCount}</Text>
            <Text style={styles.statLabel}>Deliveries</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{totalGallons.toLocaleString()}</Text>
            <Text style={styles.statLabel}>Total Gallons</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{state.pendingSyncCount}</Text>
            <Text style={styles.statLabel}>Pending Sync</Text>
          </View>
        </View>
      </View>

      {/* Deliveries List */}
      <FlatList
        data={shift?.deliveries ?? []}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <DeliveryCard delivery={item} onPress={handleDeliveryPress} />
        )}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#1a73e8']} />
        }
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Text style={styles.emptyIcon}>📋</Text>
            <Text style={styles.emptyText}>No deliveries scheduled for today</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#f8f9fa',
  },
  loadingText: {
    marginTop: 12,
    fontSize: 16,
    color: '#888',
  },
  shiftHeader: {
    backgroundColor: '#fff',
    paddingHorizontal: 20,
    paddingVertical: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  shiftInfo: {},
  shiftTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#1a1a1a',
  },
  shiftDate: {
    fontSize: 14,
    color: '#888',
    marginTop: 2,
  },
  vehicleInfo: {
    fontSize: 13,
    color: '#1a73e8',
    marginTop: 4,
    fontWeight: '500',
  },
  startButton: {
    backgroundColor: '#1a73e8',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  startButtonText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 14,
  },
  activeBadge: {
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  activeBadgeText: {
    color: '#2e7d32',
    fontWeight: '600',
    fontSize: 14,
  },
  progressContainer: {
    backgroundColor: '#fff',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  progressBar: {
    height: 6,
    backgroundColor: '#e0e0e0',
    borderRadius: 3,
    marginBottom: 12,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#1a73e8',
    borderRadius: 3,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  stat: {
    alignItems: 'center',
  },
  statValue: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1a1a1a',
  },
  statLabel: {
    fontSize: 11,
    color: '#888',
    marginTop: 2,
    fontWeight: '500',
  },
  listContent: {
    paddingVertical: 8,
    paddingBottom: 20,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 60,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  emptyText: {
    fontSize: 16,
    color: '#888',
  },
});
