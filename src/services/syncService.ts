import { getPendingQueueItems, updateQueueItemStatus } from '../database/syncQueueRepository';
import { getUnsyncedLocations, markLocationsSynced } from '../database/gpsRepository';
import { syncDeliveryUpdate, syncGPSBatch } from './api';

let isSyncing = false;

export async function processSyncQueue(
  onProgress?: (synced: number, total: number) => void
): Promise<{ synced: number; failed: number }> {
  if (isSyncing) return { synced: 0, failed: 0 };
  isSyncing = true;

  let synced = 0;
  let failed = 0;

  try {
    // Process delivery updates (critical priority)
    const queueItems = await getPendingQueueItems(20);
    const total = queueItems.length;

    for (const item of queueItems) {
      try {
        await updateQueueItemStatus(item.id, 'processing');

        if (item.type === 'delivery_update') {
          const payload = JSON.parse(item.payload);
          const result = await syncDeliveryUpdate(payload);

          if (result.success) {
            await updateQueueItemStatus(item.id, 'completed');
            synced++;
          } else if (result.conflict) {
            await updateQueueItemStatus(
              item.id,
              'failed',
              `Conflict: server version ${result.serverVersion}`
            );
            failed++;
          }
        } else if (item.type === 'shift_update') {
          // Handle shift sync
          await updateQueueItemStatus(item.id, 'completed');
          synced++;
        }

        onProgress?.(synced, total);
      } catch (error: any) {
        await updateQueueItemStatus(item.id, 'failed', error.message);
        failed++;
      }
    }

    // Process GPS batch uploads
    const gpsResult = await syncGPSLocations();
    synced += gpsResult.synced;

  } finally {
    isSyncing = false;
  }

  return { synced, failed };
}

export async function syncGPSLocations(): Promise<{ synced: number }> {
  try {
    const unsyncedLocations = await getUnsyncedLocations(50);
    if (unsyncedLocations.length === 0) return { synced: 0 };

    const result = await syncGPSBatch(
      unsyncedLocations.map((loc) => ({
        latitude: loc.latitude,
        longitude: loc.longitude,
        timestamp: loc.timestamp,
        speed: loc.speed,
        heading: loc.heading,
        accuracy: loc.accuracy,
      }))
    );

    if (result.success) {
      await markLocationsSynced(unsyncedLocations.map((loc) => loc.id));
      return { synced: result.syncedCount };
    }

    return { synced: 0 };
  } catch (error) {
    console.error('GPS sync failed:', error);
    return { synced: 0 };
  }
}

export function getSyncingStatus(): boolean {
  return isSyncing;
}
