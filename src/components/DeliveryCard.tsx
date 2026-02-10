import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Delivery } from '../types';

interface DeliveryCardProps {
  delivery: Delivery;
  onPress: (delivery: Delivery) => void;
}

const STATUS_CONFIG = {
  pending: { color: '#e3f2fd', textColor: '#1565c0', label: 'Pending' },
  in_progress: { color: '#fff3e0', textColor: '#e65100', label: 'In Progress' },
  completed: { color: '#e8f5e9', textColor: '#2e7d32', label: 'Completed' },
  failed: { color: '#ffebee', textColor: '#c62828', label: 'Failed' },
};

const DESTINATION_ICONS = {
  hub: '◆',
  terminal: '▣',
};

export default function DeliveryCard({ delivery, onPress }: DeliveryCardProps) {
  const statusConfig = STATUS_CONFIG[delivery.status];
  const totalGallons = delivery.products.reduce((sum, p) => sum + p.assignedQuantity, 0);

  const formatTime = (timeStr: string | null) => {
    if (!timeStr) return '';
    const date = new Date(timeStr);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <TouchableOpacity
      style={[
        styles.card,
        delivery.status === 'completed' && styles.completedCard,
        delivery.status === 'failed' && styles.failedCard,
      ]}
      onPress={() => onPress(delivery)}
      activeOpacity={0.7}
    >
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.destinationIcon}>
            {DESTINATION_ICONS[delivery.destinationType]}
          </Text>
          <View>
            <Text style={styles.destinationName} numberOfLines={1}>
              {delivery.destinationName}
            </Text>
            <Text style={styles.destinationType}>
              {delivery.destinationType.toUpperCase()} · {delivery.orderId}
            </Text>
          </View>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: statusConfig.color }]}>
          <Text style={[styles.statusText, { color: statusConfig.textColor }]}>
            {statusConfig.label}
          </Text>
        </View>
      </View>

      <Text style={styles.address} numberOfLines={1}>
        {delivery.destinationAddress}
      </Text>

      <View style={styles.details}>
        <View style={styles.productsRow}>
          {delivery.products.map((product) => (
            <View key={product.id} style={styles.productTag}>
              <Text style={styles.productText}>
                {product.productType.charAt(0).toUpperCase() + product.productType.slice(1)}{' '}
                {product.assignedQuantity.toLocaleString()} gal
              </Text>
            </View>
          ))}
        </View>

        <View style={styles.footer}>
          <Text style={styles.totalText}>{totalGallons.toLocaleString()} gal total</Text>
          {delivery.scheduledTime && (
            <Text style={styles.timeText}>{formatTime(delivery.scheduledTime)}</Text>
          )}
        </View>
      </View>

      {delivery.syncStatus === 'pending' && (
        <View style={styles.syncIndicator}>
          <Text style={styles.syncText}>◷ Pending sync</Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginHorizontal: 16,
    marginVertical: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  completedCard: {
    opacity: 0.7,
  },
  failedCard: {
    borderLeftWidth: 4,
    borderLeftColor: '#c62828',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  destinationIcon: {
    fontSize: 20,
    marginRight: 10,
    color: '#1a73e8',
  },
  destinationName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1a1a1a',
  },
  destinationType: {
    fontSize: 11,
    color: '#888',
    marginTop: 2,
    fontWeight: '500',
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  address: {
    fontSize: 13,
    color: '#666',
    marginBottom: 10,
    marginLeft: 30,
  },
  details: {
    marginLeft: 30,
  },
  productsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  productTag: {
    backgroundColor: '#f5f5f5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  productText: {
    fontSize: 12,
    color: '#555',
    fontWeight: '500',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  totalText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1a73e8',
  },
  timeText: {
    fontSize: 13,
    color: '#888',
    fontWeight: '500',
  },
  syncIndicator: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f0f0f0',
  },
  syncText: {
    fontSize: 11,
    color: '#f57c00',
    fontWeight: '500',
  },
});
