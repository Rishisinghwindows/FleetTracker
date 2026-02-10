import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from './database';
import { GPSLocation } from '../types';

export async function saveGPSLocation(location: Omit<GPSLocation, 'id' | 'synced'>): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO gps_locations (id, latitude, longitude, altitude, speed, heading, accuracy, timestamp, synced)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      uuidv4(),
      location.latitude,
      location.longitude,
      location.altitude,
      location.speed,
      location.heading,
      location.accuracy,
      location.timestamp,
    ]
  );
}

export async function getUnsyncedLocations(limit: number = 50): Promise<GPSLocation[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<any>(
    'SELECT * FROM gps_locations WHERE synced = 0 ORDER BY timestamp ASC LIMIT ?',
    [limit]
  );

  return rows.map((row: any) => ({
    id: row.id,
    latitude: row.latitude,
    longitude: row.longitude,
    altitude: row.altitude,
    speed: row.speed,
    heading: row.heading,
    accuracy: row.accuracy,
    timestamp: row.timestamp,
    synced: false,
  }));
}

export async function markLocationsSynced(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDatabase();
  const placeholders = ids.map(() => '?').join(',');
  await db.runAsync(
    `UPDATE gps_locations SET synced = 1 WHERE id IN (${placeholders})`,
    ids
  );
}

export async function getUnsyncedCount(): Promise<number> {
  const db = await getDatabase();
  const result = await db.getFirstAsync<any>(
    'SELECT COUNT(*) as count FROM gps_locations WHERE synced = 0'
  );
  return result?.count ?? 0;
}

export async function getLastLocation(): Promise<GPSLocation | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<any>(
    'SELECT * FROM gps_locations ORDER BY timestamp DESC LIMIT 1'
  );

  if (!row) return null;

  return {
    id: row.id,
    latitude: row.latitude,
    longitude: row.longitude,
    altitude: row.altitude,
    speed: row.speed,
    heading: row.heading,
    accuracy: row.accuracy,
    timestamp: row.timestamp,
    synced: row.synced === 1,
  };
}

export async function cleanOldSyncedLocations(olderThanHours: number = 24): Promise<void> {
  const db = await getDatabase();
  const cutoff = new Date(Date.now() - olderThanHours * 60 * 60 * 1000).toISOString();
  await db.runAsync(
    'DELETE FROM gps_locations WHERE synced = 1 AND timestamp < ?',
    [cutoff]
  );
}
