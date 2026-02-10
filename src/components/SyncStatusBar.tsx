import React from 'react';
import { View, Text, StyleSheet, Animated } from 'react-native';
import { useApp } from '../context/AppContext';

export default function SyncStatusBar() {
  const { state } = useApp();

  if (state.isOnline && state.pendingSyncCount === 0 && !state.isSyncing) {
    return null;
  }

  const getStatusConfig = () => {
    if (!state.isOnline) {
      return {
        color: '#d32f2f',
        text: `Offline - ${state.pendingSyncCount} changes pending`,
        icon: '⬚',
      };
    }
    if (state.isSyncing) {
      return {
        color: '#f57c00',
        text: `Syncing ${state.pendingSyncCount} changes...`,
        icon: '↻',
      };
    }
    if (state.pendingSyncCount > 0) {
      return {
        color: '#ffa000',
        text: `${state.pendingSyncCount} changes pending sync`,
        icon: '◷',
      };
    }
    return { color: '#388e3c', text: 'All synced', icon: '✓' };
  };

  const config = getStatusConfig();

  return (
    <View style={[styles.container, { backgroundColor: config.color }]}>
      <Text style={styles.icon}>{config.icon}</Text>
      <Text style={styles.text}>{config.text}</Text>
      {state.gpsTracking && (
        <View style={styles.gpsBadge}>
          <Text style={styles.gpsText}>GPS</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 16,
  },
  icon: {
    color: '#fff',
    fontSize: 14,
    marginRight: 6,
  },
  text: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  gpsBadge: {
    marginLeft: 10,
    backgroundColor: 'rgba(255,255,255,0.3)',
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  gpsText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: '700',
  },
});
