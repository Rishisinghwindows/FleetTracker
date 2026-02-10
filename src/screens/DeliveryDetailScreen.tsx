import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { useRoute, useNavigation } from '@react-navigation/native';
import { useApp } from '../context/AppContext';
import { updateDeliveryStatus, getDeliveryById } from '../database/deliveryRepository';
import { Delivery, DeliveryProduct } from '../types';

export default function DeliveryDetailScreen() {
  const route = useRoute<any>();
  const navigation = useNavigation();
  const { state, dispatch, refreshPendingCount } = useApp();
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [notes, setNotes] = useState('');
  const [failureReason, setFailureReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deliveredQuantities, setDeliveredQuantities] = useState<
    Record<string, string>
  >({});

  const deliveryId = route.params?.deliveryId;

  useEffect(() => {
    loadDelivery();
  }, [deliveryId]);

  const loadDelivery = async () => {
    // First check in-memory state
    const fromState = state.currentShift?.deliveries.find(
      (d) => d.id === deliveryId
    );
    if (fromState) {
      setDelivery(fromState);
      // Initialize delivered quantities
      const quantities: Record<string, string> = {};
      for (const p of fromState.products) {
        quantities[p.id] = p.deliveredQuantity?.toString() || p.assignedQuantity.toString();
      }
      setDeliveredQuantities(quantities);
    } else {
      // Fallback to database
      const fromDb = await getDeliveryById(deliveryId);
      if (fromDb) {
        setDelivery(fromDb);
        const quantities: Record<string, string> = {};
        for (const p of fromDb.products) {
          quantities[p.id] = p.deliveredQuantity?.toString() || p.assignedQuantity.toString();
        }
        setDeliveredQuantities(quantities);
      }
    }
  };

  const handleComplete = async () => {
    if (!delivery) return;

    // Validate quantities
    const quantityEntries = delivery.products.map((p) => ({
      productId: p.id,
      quantity: parseFloat(deliveredQuantities[p.id] || '0'),
    }));

    const hasInvalid = quantityEntries.some((q) => isNaN(q.quantity) || q.quantity < 0);
    if (hasInvalid) {
      Alert.alert('Invalid Quantity', 'Please enter valid delivered quantities.');
      return;
    }

    Alert.alert(
      'Complete Delivery',
      'Confirm this delivery has been completed?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Complete',
          onPress: async () => {
            setIsSubmitting(true);
            try {
              await updateDeliveryStatus(delivery.id, 'completed', {
                notes: notes.trim() || undefined,
                deliveredQuantities: quantityEntries,
              });

              dispatch({
                type: 'UPDATE_DELIVERY_STATUS',
                payload: { deliveryId: delivery.id, status: 'completed' },
              });
              await refreshPendingCount();
              navigation.goBack();
            } catch (error) {
              Alert.alert('Error', 'Failed to update delivery status');
            } finally {
              setIsSubmitting(false);
            }
          },
        },
      ]
    );
  };

  const handleFailed = async () => {
    if (!delivery) return;

    if (!failureReason.trim()) {
      Alert.alert('Required', 'Please provide a reason for failure.');
      return;
    }

    Alert.alert(
      'Mark as Failed',
      'Are you sure this delivery failed?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          style: 'destructive',
          onPress: async () => {
            setIsSubmitting(true);
            try {
              await updateDeliveryStatus(delivery.id, 'failed', {
                failureReason: failureReason.trim(),
                notes: notes.trim() || undefined,
              });

              dispatch({
                type: 'UPDATE_DELIVERY_STATUS',
                payload: { deliveryId: delivery.id, status: 'failed' },
              });
              await refreshPendingCount();
              navigation.goBack();
            } catch (error) {
              Alert.alert('Error', 'Failed to update delivery status');
            } finally {
              setIsSubmitting(false);
            }
          },
        },
      ]
    );
  };

  const handleStartDelivery = async () => {
    if (!delivery) return;
    try {
      await updateDeliveryStatus(delivery.id, 'in_progress');
      dispatch({
        type: 'UPDATE_DELIVERY_STATUS',
        payload: { deliveryId: delivery.id, status: 'in_progress' },
      });
      setDelivery({ ...delivery, status: 'in_progress' });
      await refreshPendingCount();
    } catch (error) {
      Alert.alert('Error', 'Failed to start delivery');
    }
  };

  if (!delivery) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#1a73e8" />
      </View>
    );
  }

  const totalAssigned = delivery.products.reduce((sum, p) => sum + p.assignedQuantity, 0);
  const isActionable = delivery.status === 'pending' || delivery.status === 'in_progress';

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.destinationBadge}>
          <Text style={styles.destinationBadgeText}>
            {delivery.destinationType.toUpperCase()}
          </Text>
        </View>
        <Text style={styles.destinationName}>{delivery.destinationName}</Text>
        <Text style={styles.address}>{delivery.destinationAddress}</Text>
        <Text style={styles.orderId}>Order: {delivery.orderId}</Text>
      </View>

      {/* Status */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Status</Text>
        <View style={[styles.statusChip, styles[`status_${delivery.status}`]]}>
          <Text style={styles.statusChipText}>
            {delivery.status.replace('_', ' ').toUpperCase()}
          </Text>
        </View>
        {delivery.syncStatus === 'pending' && (
          <Text style={styles.syncWarning}>
            ◷ This update is pending sync to server
          </Text>
        )}
      </View>

      {/* Products */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Products</Text>
        {delivery.products.map((product) => (
          <View key={product.id} style={styles.productRow}>
            <View style={styles.productInfo}>
              <Text style={styles.productName}>
                {product.productType.charAt(0).toUpperCase() + product.productType.slice(1)}
              </Text>
              <Text style={styles.productAssigned}>
                Assigned: {product.assignedQuantity.toLocaleString()} gal
              </Text>
            </View>
            {isActionable && delivery.status === 'in_progress' && (
              <View style={styles.quantityInput}>
                <TextInput
                  style={styles.quantityField}
                  value={deliveredQuantities[product.id] || ''}
                  onChangeText={(val) =>
                    setDeliveredQuantities((prev) => ({ ...prev, [product.id]: val }))
                  }
                  keyboardType="numeric"
                  placeholder="0"
                />
                <Text style={styles.quantityUnit}>gal</Text>
              </View>
            )}
          </View>
        ))}
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>Total Assigned</Text>
          <Text style={styles.totalValue}>{totalAssigned.toLocaleString()} gal</Text>
        </View>
      </View>

      {/* Notes */}
      {isActionable && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Notes</Text>
          <TextInput
            style={styles.notesInput}
            value={notes}
            onChangeText={setNotes}
            placeholder="Add delivery notes (optional)"
            multiline
            numberOfLines={3}
          />
        </View>
      )}

      {/* Failure Reason */}
      {isActionable && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Failure Reason (if applicable)</Text>
          <TextInput
            style={styles.notesInput}
            value={failureReason}
            onChangeText={setFailureReason}
            placeholder="Reason for failure (required to mark failed)"
            multiline
            numberOfLines={2}
          />
        </View>
      )}

      {/* Actions */}
      {isActionable && (
        <View style={styles.actions}>
          {delivery.status === 'pending' && (
            <TouchableOpacity
              style={[styles.actionButton, styles.startButton]}
              onPress={handleStartDelivery}
              disabled={isSubmitting}
            >
              <Text style={styles.actionButtonText}>Start Delivery</Text>
            </TouchableOpacity>
          )}
          {delivery.status === 'in_progress' && (
            <>
              <TouchableOpacity
                style={[styles.actionButton, styles.completeButton]}
                onPress={handleComplete}
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.actionButtonText}>Mark Complete</Text>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionButton, styles.failedButton]}
                onPress={handleFailed}
                disabled={isSubmitting}
              >
                <Text style={[styles.actionButtonText, { color: '#c62828' }]}>
                  Mark Failed
                </Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      )}

      {/* Completed/Failed Info */}
      {delivery.status === 'completed' && (
        <View style={styles.completedInfo}>
          <Text style={styles.completedIcon}>✓</Text>
          <Text style={styles.completedText}>Delivery Completed</Text>
          {delivery.completedTime && (
            <Text style={styles.completedTime}>
              {new Date(delivery.completedTime).toLocaleString()}
            </Text>
          )}
        </View>
      )}
      {delivery.status === 'failed' && (
        <View style={styles.failedInfo}>
          <Text style={styles.failedIcon}>✕</Text>
          <Text style={styles.failedText}>Delivery Failed</Text>
          {delivery.failureReason && (
            <Text style={styles.failedReason}>{delivery.failureReason}</Text>
          )}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  contentContainer: {
    paddingBottom: 40,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    backgroundColor: '#fff',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  destinationBadge: {
    backgroundColor: '#e3f2fd',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    alignSelf: 'flex-start',
    marginBottom: 8,
  },
  destinationBadgeText: {
    color: '#1565c0',
    fontSize: 12,
    fontWeight: '700',
  },
  destinationName: {
    fontSize: 22,
    fontWeight: '700',
    color: '#1a1a1a',
    marginBottom: 4,
  },
  address: {
    fontSize: 14,
    color: '#666',
    marginBottom: 4,
  },
  orderId: {
    fontSize: 13,
    color: '#1a73e8',
    fontWeight: '500',
  },
  section: {
    backgroundColor: '#fff',
    padding: 20,
    marginTop: 8,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#888',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  statusChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  status_pending: {
    backgroundColor: '#e3f2fd',
  },
  status_in_progress: {
    backgroundColor: '#fff3e0',
  },
  status_completed: {
    backgroundColor: '#e8f5e9',
  },
  status_failed: {
    backgroundColor: '#ffebee',
  },
  statusChipText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333',
  },
  syncWarning: {
    marginTop: 8,
    fontSize: 13,
    color: '#f57c00',
  },
  productRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f5f5f5',
  },
  productInfo: {},
  productName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1a1a1a',
  },
  productAssigned: {
    fontSize: 13,
    color: '#888',
    marginTop: 2,
  },
  quantityInput: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  quantityField: {
    backgroundColor: '#f5f5f5',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 16,
    fontWeight: '600',
    width: 100,
    textAlign: 'right',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  quantityUnit: {
    marginLeft: 6,
    fontSize: 13,
    color: '#888',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 12,
    marginTop: 4,
  },
  totalLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: '#333',
  },
  totalValue: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1a73e8',
  },
  notesInput: {
    backgroundColor: '#f5f5f5',
    borderRadius: 10,
    padding: 14,
    fontSize: 15,
    minHeight: 60,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  actions: {
    padding: 20,
    gap: 12,
  },
  actionButton: {
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  startButton: {
    backgroundColor: '#1a73e8',
  },
  completeButton: {
    backgroundColor: '#2e7d32',
  },
  failedButton: {
    backgroundColor: '#fff',
    borderWidth: 2,
    borderColor: '#c62828',
  },
  actionButtonText: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '600',
  },
  completedInfo: {
    alignItems: 'center',
    padding: 30,
    margin: 20,
    backgroundColor: '#e8f5e9',
    borderRadius: 16,
  },
  completedIcon: {
    fontSize: 40,
    color: '#2e7d32',
    marginBottom: 8,
  },
  completedText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#2e7d32',
  },
  completedTime: {
    fontSize: 14,
    color: '#388e3c',
    marginTop: 4,
  },
  failedInfo: {
    alignItems: 'center',
    padding: 30,
    margin: 20,
    backgroundColor: '#ffebee',
    borderRadius: 16,
  },
  failedIcon: {
    fontSize: 40,
    color: '#c62828',
    marginBottom: 8,
  },
  failedText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#c62828',
  },
  failedReason: {
    fontSize: 14,
    color: '#d32f2f',
    marginTop: 4,
    textAlign: 'center',
  },
} as any);
