import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from './database';
import { SyncQueueItem, QueueItemPriority, QueueItemStatus } from '../types';

export async function addToSyncQueue(
  type: SyncQueueItem['type'],
  payload: object,
  priority: QueueItemPriority = 'medium'
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO sync_queue (id, type, payload, priority, status, retry_count, max_retries, created_at)
     VALUES (?, ?, ?, ?, 'pending', 0, 5, ?)`,
    [uuidv4(), type, JSON.stringify(payload), priority, new Date().toISOString()]
  );
}

export async function getPendingQueueItems(limit: number = 20): Promise<SyncQueueItem[]> {
  const db = await getDatabase();
  const priorityOrder = "CASE priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 WHEN 'low' THEN 4 END";

  const rows = await db.getAllAsync<any>(
    `SELECT * FROM sync_queue
     WHERE status = 'pending'
     ORDER BY ${priorityOrder}, created_at ASC
     LIMIT ?`,
    [limit]
  );

  return rows.map(mapRow);
}

export async function updateQueueItemStatus(
  id: string,
  status: QueueItemStatus,
  errorMessage?: string
): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  if (status === 'failed') {
    const item = await db.getFirstAsync<any>(
      'SELECT retry_count, max_retries FROM sync_queue WHERE id = ?',
      [id]
    );

    if (item && item.retry_count < item.max_retries) {
      await db.runAsync(
        `UPDATE sync_queue SET
          status = 'pending',
          retry_count = retry_count + 1,
          last_attempt = ?,
          error_message = ?
        WHERE id = ?`,
        [now, errorMessage || null, id]
      );
      return;
    }
  }

  await db.runAsync(
    `UPDATE sync_queue SET
      status = ?,
      last_attempt = ?,
      error_message = ?
    WHERE id = ?`,
    [status, now, errorMessage || null, id]
  );
}

export async function getPendingCount(): Promise<number> {
  const db = await getDatabase();
  const result = await db.getFirstAsync<any>(
    "SELECT COUNT(*) as count FROM sync_queue WHERE status = 'pending'"
  );
  return result?.count ?? 0;
}

export async function clearCompletedItems(): Promise<void> {
  const db = await getDatabase();
  await db.runAsync("DELETE FROM sync_queue WHERE status = 'completed'");
}

export async function getQueueStats(): Promise<{
  pending: number;
  processing: number;
  failed: number;
  completed: number;
}> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<any>(
    'SELECT status, COUNT(*) as count FROM sync_queue GROUP BY status'
  );

  const stats = { pending: 0, processing: 0, failed: 0, completed: 0 };
  for (const row of rows) {
    if (row.status in stats) {
      stats[row.status as keyof typeof stats] = row.count;
    }
  }
  return stats;
}

function mapRow(row: any): SyncQueueItem {
  return {
    id: row.id,
    type: row.type,
    payload: row.payload,
    priority: row.priority,
    status: row.status,
    retryCount: row.retry_count,
    maxRetries: row.max_retries,
    createdAt: row.created_at,
    lastAttempt: row.last_attempt,
    errorMessage: row.error_message,
  };
}
