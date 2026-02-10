import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../context/AppContext';
import { logout } from '../services/api';
import { clearDatabase } from '../database/database';
import { getQueueStats } from '../database/syncQueueRepository';
import { getUnsyncedCount } from '../database/gpsRepository';
import { processSyncQueue } from '../services/syncService';
import SyncStatusBar from '../components/SyncStatusBar';

export default function ProfileScreen() {
  const { state, dispatch, refreshPendingCount } = useApp();
  const insets = useSafeAreaInsets();
  const [syncStats, setSyncStats] = useState({
    pending: 0,
    processing: 0,
    failed: 0,
    completed: 0,
  });
  const [unsyncedGPS, setUnsyncedGPS] = useState(0);

  useEffect(() => {
    loadStats();
  }, [state.pendingSyncCount]);

  const loadStats = async () => {
    const stats = await getQueueStats();
    const gpsCount = await getUnsyncedCount();
    setSyncStats(stats);
    setUnsyncedGPS(gpsCount);
  };

  const handleSync = async () => {
    if (!state.isOnline) {
      Alert.alert('Offline', 'Cannot sync while offline. Changes will sync automatically when connection is restored.');
      return;
    }
    dispatch({ type: 'SET_SYNCING', payload: true });
    try {
      const result = await processSyncQueue();
      await refreshPendingCount();
      await loadStats();
      Alert.alert('Sync Complete', `Synced: ${result.synced}, Failed: ${result.failed}`);
    } finally {
      dispatch({ type: 'SET_SYNCING', payload: false });
    }
  };

  const handleLogout = () => {
    if (state.pendingSyncCount > 0) {
      Alert.alert(
        'Pending Changes',
        `You have ${state.pendingSyncCount} unsynced changes. Logging out may lose this data. Continue?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Logout',
            style: 'destructive',
            onPress: performLogout,
          },
        ]
      );
    } else {
      performLogout();
    }
  };

  const performLogout = async () => {
    await logout();
    await clearDatabase();
    dispatch({ type: 'LOGOUT' });
  };

  return (
    <ScrollView style={[styles.container, { paddingTop: insets.top }]}>
      <SyncStatusBar />

      {/* Profile Header */}
      <View style={styles.profileHeader}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>
            {state.user?.name
              ?.split(' ')
              .map((n) => n[0])
              .join('') || '?'}
          </Text>
        </View>
        <Text style={styles.userName}>{state.user?.name || 'Driver'}</Text>
        <Text style={styles.userEmail}>{state.user?.email}</Text>
        {state.user?.licenseNumber && (
          <Text style={styles.license}>CDL: {state.user.licenseNumber}</Text>
        )}
      </View>

      {/* Connection Status */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Connection</Text>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Status</Text>
          <View style={styles.statusRow}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: state.isOnline ? '#2e7d32' : '#c62828' },
              ]}
            />
            <Text style={styles.infoValue}>
              {state.isOnline ? 'Online' : 'Offline'}
            </Text>
          </View>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>GPS Tracking</Text>
          <Text style={[styles.infoValue, { color: state.gpsTracking ? '#2e7d32' : '#888' }]}>
            {state.gpsTracking ? 'Active' : 'Inactive'}
          </Text>
        </View>
      </View>

      {/* Sync Status */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Sync Queue</Text>
        <View style={styles.syncGrid}>
          <View style={styles.syncItem}>
            <Text style={[styles.syncValue, { color: '#f57c00' }]}>{syncStats.pending}</Text>
            <Text style={styles.syncLabel}>Pending</Text>
          </View>
          <View style={styles.syncItem}>
            <Text style={[styles.syncValue, { color: '#1a73e8' }]}>
              {syncStats.processing}
            </Text>
            <Text style={styles.syncLabel}>Processing</Text>
          </View>
          <View style={styles.syncItem}>
            <Text style={[styles.syncValue, { color: '#c62828' }]}>{syncStats.failed}</Text>
            <Text style={styles.syncLabel}>Failed</Text>
          </View>
          <View style={styles.syncItem}>
            <Text style={[styles.syncValue, { color: '#2e7d32' }]}>
              {syncStats.completed}
            </Text>
            <Text style={styles.syncLabel}>Completed</Text>
          </View>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Unsynced GPS Points</Text>
          <Text style={styles.infoValue}>{unsyncedGPS}</Text>
        </View>

        <TouchableOpacity
          style={[
            styles.syncButton,
            (!state.isOnline || state.isSyncing) && styles.syncButtonDisabled,
          ]}
          onPress={handleSync}
          disabled={!state.isOnline || state.isSyncing}
        >
          <Text style={styles.syncButtonText}>
            {state.isSyncing ? 'Syncing...' : 'Force Sync Now'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Vehicle Info */}
      {state.currentShift?.vehicle && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Vehicle</Text>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Plate</Text>
            <Text style={styles.infoValue}>{state.currentShift.vehicle.plateNumber}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Vehicle</Text>
            <Text style={styles.infoValue}>
              {state.currentShift.vehicle.make} {state.currentShift.vehicle.model}
            </Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Capacity</Text>
            <Text style={styles.infoValue}>
              {state.currentShift.vehicle.capacity?.toLocaleString()} gal
            </Text>
          </View>
        </View>
      )}

      {/* Logout */}
      <TouchableOpacity style={styles.logoutButton} onPress={handleLogout}>
        <Text style={styles.logoutText}>Sign Out</Text>
      </TouchableOpacity>

      <Text style={styles.version}>Fleet Tracker v1.0.0</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  profileHeader: {
    backgroundColor: '#fff',
    alignItems: 'center',
    paddingVertical: 30,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#1a73e8',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  avatarText: {
    color: '#fff',
    fontSize: 26,
    fontWeight: '700',
  },
  userName: {
    fontSize: 22,
    fontWeight: '700',
    color: '#1a1a1a',
  },
  userEmail: {
    fontSize: 14,
    color: '#888',
    marginTop: 4,
  },
  license: {
    fontSize: 13,
    color: '#1a73e8',
    marginTop: 4,
    fontWeight: '500',
  },
  section: {
    backgroundColor: '#fff',
    marginTop: 12,
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#888',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f5f5f5',
  },
  infoLabel: {
    fontSize: 15,
    color: '#555',
  },
  infoValue: {
    fontSize: 15,
    fontWeight: '600',
    color: '#1a1a1a',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  syncGrid: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginBottom: 12,
    paddingVertical: 8,
  },
  syncItem: {
    alignItems: 'center',
  },
  syncValue: {
    fontSize: 22,
    fontWeight: '700',
  },
  syncLabel: {
    fontSize: 11,
    color: '#888',
    marginTop: 2,
  },
  syncButton: {
    backgroundColor: '#1a73e8',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 12,
  },
  syncButtonDisabled: {
    opacity: 0.5,
  },
  syncButtonText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 15,
  },
  logoutButton: {
    marginHorizontal: 20,
    marginTop: 24,
    backgroundColor: '#fff',
    borderRadius: 10,
    paddingVertical: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#c62828',
  },
  logoutText: {
    color: '#c62828',
    fontWeight: '600',
    fontSize: 16,
  },
  version: {
    textAlign: 'center',
    color: '#bbb',
    fontSize: 12,
    marginVertical: 20,
  },
});
