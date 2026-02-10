import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from './database';
import { Delivery, DeliveryProduct, DeliveryStatus, SyncStatus } from '../types';

export async function getDeliveriesForShift(shiftId: string): Promise<Delivery[]> {
  const db = await getDatabase();

  const rows = await db.getAllAsync<any>(
    'SELECT * FROM deliveries WHERE shift_id = ? ORDER BY scheduled_time ASC',
    [shiftId]
  );

  const deliveries: Delivery[] = [];
  for (const row of rows) {
    const products = await db.getAllAsync<any>(
      'SELECT * FROM delivery_products WHERE delivery_id = ?',
      [row.id]
    );

    deliveries.push({
      id: row.id,
      shiftId: row.shift_id,
      orderId: row.order_id,
      destinationType: row.destination_type,
      destinationName: row.destination_name,
      destinationAddress: row.destination_address,
      destinationLat: row.destination_lat,
      destinationLng: row.destination_lng,
      status: row.status as DeliveryStatus,
      scheduledTime: row.scheduled_time,
      completedTime: row.completed_time,
      failureReason: row.failure_reason,
      notes: row.notes,
      signature: row.signature,
      syncStatus: row.sync_status as SyncStatus,
      version: row.version,
      updatedAt: row.updated_at,
      products: products.map((p: any) => ({
        id: p.id,
        deliveryId: p.delivery_id,
        productType: p.product_type,
        assignedQuantity: p.assigned_quantity,
        deliveredQuantity: p.delivered_quantity,
      })),
    });
  }

  return deliveries;
}

export async function updateDeliveryStatus(
  deliveryId: string,
  status: DeliveryStatus,
  data?: {
    failureReason?: string;
    notes?: string;
    deliveredQuantities?: { productId: string; quantity: number }[];
  }
): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  await db.runAsync(
    `UPDATE deliveries SET
      status = ?,
      completed_time = ?,
      failure_reason = ?,
      notes = ?,
      sync_status = 'pending',
      version = version + 1,
      updated_at = ?
    WHERE id = ?`,
    [
      status,
      status === 'completed' || status === 'failed' ? now : null,
      data?.failureReason || null,
      data?.notes || null,
      now,
      deliveryId,
    ]
  );

  if (data?.deliveredQuantities) {
    for (const dq of data.deliveredQuantities) {
      await db.runAsync(
        'UPDATE delivery_products SET delivered_quantity = ? WHERE id = ?',
        [dq.quantity, dq.productId]
      );
    }
  }

  // Add to sync queue
  const delivery = await db.getFirstAsync<any>(
    'SELECT * FROM deliveries WHERE id = ?',
    [deliveryId]
  );

  if (delivery) {
    await db.runAsync(
      `INSERT INTO sync_queue (id, type, payload, priority, status, created_at)
       VALUES (?, 'delivery_update', ?, 'critical', 'pending', ?)`,
      [
        uuidv4(),
        JSON.stringify({
          deliveryId,
          status,
          completedTime: delivery.completed_time,
          failureReason: data?.failureReason,
          notes: data?.notes,
          deliveredQuantities: data?.deliveredQuantities,
          version: delivery.version,
        }),
        now,
      ]
    );
  }
}

export async function saveDeliveries(
  shiftId: string,
  deliveries: Delivery[]
): Promise<void> {
  const db = await getDatabase();

  for (const delivery of deliveries) {
    await db.runAsync(
      `INSERT OR REPLACE INTO deliveries
        (id, shift_id, order_id, destination_type, destination_name,
         destination_address, destination_lat, destination_lng, status,
         scheduled_time, completed_time, failure_reason, notes, signature,
         sync_status, version, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        delivery.id,
        shiftId,
        delivery.orderId,
        delivery.destinationType,
        delivery.destinationName,
        delivery.destinationAddress,
        delivery.destinationLat,
        delivery.destinationLng,
        delivery.status,
        delivery.scheduledTime,
        delivery.completedTime,
        delivery.failureReason,
        delivery.notes,
        delivery.signature,
        'synced',
        delivery.version,
        delivery.updatedAt,
      ]
    );

    for (const product of delivery.products) {
      await db.runAsync(
        `INSERT OR REPLACE INTO delivery_products
          (id, delivery_id, product_type, assigned_quantity, delivered_quantity)
         VALUES (?, ?, ?, ?, ?)`,
        [
          product.id,
          delivery.id,
          product.productType,
          product.assignedQuantity,
          product.deliveredQuantity,
        ]
      );
    }
  }
}

export async function getDeliveryById(deliveryId: string): Promise<Delivery | null> {
  const db = await getDatabase();

  const row = await db.getFirstAsync<any>(
    'SELECT * FROM deliveries WHERE id = ?',
    [deliveryId]
  );

  if (!row) return null;

  const products = await db.getAllAsync<any>(
    'SELECT * FROM delivery_products WHERE delivery_id = ?',
    [row.id]
  );

  return {
    id: row.id,
    shiftId: row.shift_id,
    orderId: row.order_id,
    destinationType: row.destination_type,
    destinationName: row.destination_name,
    destinationAddress: row.destination_address,
    destinationLat: row.destination_lat,
    destinationLng: row.destination_lng,
    status: row.status as DeliveryStatus,
    scheduledTime: row.scheduled_time,
    completedTime: row.completed_time,
    failureReason: row.failure_reason,
    notes: row.notes,
    signature: row.signature,
    syncStatus: row.sync_status as SyncStatus,
    version: row.version,
    updatedAt: row.updated_at,
    products: products.map((p: any) => ({
      id: p.id,
      deliveryId: p.delivery_id,
      productType: p.product_type,
      assignedQuantity: p.assigned_quantity,
      deliveredQuantity: p.delivered_quantity,
    })),
  };
}
