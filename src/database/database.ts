import * as SQLite from 'expo-sqlite';

let db: SQLite.SQLiteDatabase | null = null;

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (db) return db;
  db = await SQLite.openDatabaseAsync('fleettracker.db');
  await initializeDatabase(db);
  return db;
}

async function initializeDatabase(database: SQLite.SQLiteDatabase): Promise<void> {
  await database.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS shifts (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL,
      vehicle_id TEXT NOT NULL,
      vehicle_plate TEXT,
      vehicle_make TEXT,
      vehicle_model TEXT,
      vehicle_capacity REAL,
      date TEXT NOT NULL,
      start_time TEXT,
      end_time TEXT,
      status TEXT NOT NULL DEFAULT 'scheduled',
      updated_at TEXT NOT NULL,
      sync_status TEXT NOT NULL DEFAULT 'synced'
    );

    CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY,
      shift_id TEXT NOT NULL,
      order_id TEXT NOT NULL,
      destination_type TEXT NOT NULL,
      destination_name TEXT NOT NULL,
      destination_address TEXT NOT NULL,
      destination_lat REAL NOT NULL,
      destination_lng REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      scheduled_time TEXT,
      completed_time TEXT,
      failure_reason TEXT,
      notes TEXT,
      signature TEXT,
      sync_status TEXT NOT NULL DEFAULT 'synced',
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (shift_id) REFERENCES shifts(id)
    );

    CREATE TABLE IF NOT EXISTS delivery_products (
      id TEXT PRIMARY KEY,
      delivery_id TEXT NOT NULL,
      product_type TEXT NOT NULL,
      assigned_quantity REAL NOT NULL,
      delivered_quantity REAL,
      FOREIGN KEY (delivery_id) REFERENCES deliveries(id)
    );

    CREATE TABLE IF NOT EXISTS gps_locations (
      id TEXT PRIMARY KEY,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      altitude REAL,
      speed REAL,
      heading REAL,
      accuracy REAL,
      timestamp TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sync_queue (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      payload TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'pending',
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 5,
      created_at TEXT NOT NULL,
      last_attempt TEXT,
      error_message TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_gps_synced ON gps_locations(synced);
    CREATE INDEX IF NOT EXISTS idx_gps_timestamp ON gps_locations(timestamp);
    CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status, priority);
    CREATE INDEX IF NOT EXISTS idx_deliveries_shift ON deliveries(shift_id);
    CREATE INDEX IF NOT EXISTS idx_delivery_products_delivery ON delivery_products(delivery_id);
  `);
}

export async function clearDatabase(): Promise<void> {
  const database = await getDatabase();
  await database.execAsync(`
    DELETE FROM sync_queue;
    DELETE FROM gps_locations;
    DELETE FROM delivery_products;
    DELETE FROM deliveries;
    DELETE FROM shifts;
  `);
}
