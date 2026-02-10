import React, { useEffect, useState, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import * as Location from 'expo-location';
import { useApp } from '../context/AppContext';
import {
  startForegroundTracking,
  stopBackgroundTracking,
  startBackgroundTracking,
  getCurrentLocation,
} from '../services/locationService';
import SyncStatusBar from '../components/SyncStatusBar';
import { Delivery } from '../types';

const DESTINATION_COLORS = {
  hub: '#1a73e8',
  terminal: '#e65100',
};

const STATUS_COLORS = {
  pending: '#1565c0',
  in_progress: '#e65100',
  completed: '#2e7d32',
  failed: '#c62828',
};

export default function MapScreen() {
  const { state, dispatch } = useApp();
  const insets = useSafeAreaInsets();
  const mapRef = useRef<MapView>(null);
  const [currentLocation, setCurrentLocation] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [trackingActive, setTrackingActive] = useState(state.gpsTracking);
  const locationSubRef = useRef<Location.LocationSubscription | null>(null);

  useEffect(() => {
    initLocation();
    return () => {
      if (locationSubRef.current) {
        locationSubRef.current.remove();
      }
    };
  }, []);

  const initLocation = async () => {
    const location = await getCurrentLocation();
    if (location) {
      setCurrentLocation({
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
      });
    }
  };

  const toggleTracking = async () => {
    if (trackingActive) {
      // Stop tracking
      if (locationSubRef.current) {
        locationSubRef.current.remove();
        locationSubRef.current = null;
      }
      await stopBackgroundTracking();
      setTrackingActive(false);
      dispatch({ type: 'SET_GPS_TRACKING', payload: false });
    } else {
      // Start tracking
      const sub = await startForegroundTracking((location) => {
        const coords = {
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
        };
        setCurrentLocation(coords);
        dispatch({
          type: 'SET_LAST_LOCATION',
          payload: {
            id: '',
            latitude: coords.latitude,
            longitude: coords.longitude,
            altitude: location.coords.altitude,
            speed: location.coords.speed,
            heading: location.coords.heading,
            accuracy: location.coords.accuracy,
            timestamp: new Date(location.timestamp).toISOString(),
            synced: false,
          },
        });
      }, 10000);

      if (sub) {
        locationSubRef.current = sub;
        await startBackgroundTracking();
        setTrackingActive(true);
        dispatch({ type: 'SET_GPS_TRACKING', payload: true });
      }
    }
  };

  const centerOnUser = () => {
    if (currentLocation && mapRef.current) {
      mapRef.current.animateToRegion({
        ...currentLocation,
        latitudeDelta: 0.05,
        longitudeDelta: 0.05,
      });
    }
  };

  const fitAllMarkers = () => {
    const deliveries = state.currentShift?.deliveries ?? [];
    if (deliveries.length === 0) return;

    const coords = deliveries.map((d) => ({
      latitude: d.destinationLat,
      longitude: d.destinationLng,
    }));

    if (currentLocation) {
      coords.push(currentLocation);
    }

    mapRef.current?.fitToCoordinates(coords, {
      edgePadding: { top: 80, right: 40, bottom: 80, left: 40 },
      animated: true,
    });
  };

  const deliveries = state.currentShift?.deliveries ?? [];
  const initialRegion = currentLocation
    ? { ...currentLocation, latitudeDelta: 0.1, longitudeDelta: 0.1 }
    : { latitude: 37.7749, longitude: -122.4194, latitudeDelta: 0.1, longitudeDelta: 0.1 };

  return (
    <View style={styles.container}>
      <View style={{ paddingTop: insets.top }}>
        <SyncStatusBar />
      </View>
      <MapView
        ref={mapRef}
        style={styles.map}
        provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
        initialRegion={initialRegion}
        showsUserLocation={true}
        showsMyLocationButton={false}
        showsCompass={true}
      >
        {deliveries.map((delivery) => (
          <Marker
            key={delivery.id}
            coordinate={{
              latitude: delivery.destinationLat,
              longitude: delivery.destinationLng,
            }}
            title={delivery.destinationName}
            description={`${delivery.destinationType.toUpperCase()} - ${delivery.status}`}
            pinColor={STATUS_COLORS[delivery.status] || '#1a73e8'}
          />
        ))}
      </MapView>

      {/* Map Controls */}
      <View style={[styles.controls, { top: insets.top + 60 }]}>
        <TouchableOpacity style={styles.controlButton} onPress={centerOnUser}>
          <Text style={styles.controlIcon}>◎</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.controlButton} onPress={fitAllMarkers}>
          <Text style={styles.controlIcon}>⊞</Text>
        </TouchableOpacity>
      </View>

      {/* GPS Tracking Toggle */}
      <View style={styles.trackingBar}>
        <View style={styles.trackingInfo}>
          <View
            style={[
              styles.trackingDot,
              { backgroundColor: trackingActive ? '#2e7d32' : '#bbb' },
            ]}
          />
          <Text style={styles.trackingText}>
            GPS Tracking: {trackingActive ? 'Active' : 'Off'}
          </Text>
        </View>
        <TouchableOpacity
          style={[
            styles.trackingToggle,
            trackingActive ? styles.trackingOn : styles.trackingOff,
          ]}
          onPress={toggleTracking}
        >
          <Text
            style={[
              styles.trackingToggleText,
              { color: trackingActive ? '#c62828' : '#fff' },
            ]}
          >
            {trackingActive ? 'Stop' : 'Start Tracking'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Delivery Summary */}
      <View style={styles.deliverySummary}>
        <Text style={styles.summaryTitle}>
          {deliveries.length} Delivery Locations
        </Text>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#1565c0' }]} />
            <Text style={styles.legendText}>Pending</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#e65100' }]} />
            <Text style={styles.legendText}>In Progress</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#2e7d32' }]} />
            <Text style={styles.legendText}>Completed</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  map: {
    flex: 1,
  },
  controls: {
    position: 'absolute',
    right: 16,
    gap: 8,
  },
  controlButton: {
    backgroundColor: '#fff',
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 4,
  },
  controlIcon: {
    fontSize: 20,
    color: '#333',
  },
  trackingBar: {
    position: 'absolute',
    bottom: 100,
    left: 16,
    right: 16,
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 4,
  },
  trackingInfo: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  trackingDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 8,
  },
  trackingText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333',
  },
  trackingToggle: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  trackingOn: {
    backgroundColor: '#ffebee',
  },
  trackingOff: {
    backgroundColor: '#1a73e8',
  },
  trackingToggleText: {
    fontWeight: '600',
    fontSize: 14,
  },
  deliverySummary: {
    position: 'absolute',
    bottom: 20,
    left: 16,
    right: 16,
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 4,
  },
  summaryTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1a1a1a',
    marginBottom: 8,
  },
  legendRow: {
    flexDirection: 'row',
    gap: 16,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 4,
  },
  legendText: {
    fontSize: 12,
    color: '#666',
  },
});
