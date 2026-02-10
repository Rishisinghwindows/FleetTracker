import { getDatabase } from './database';
import { Shift } from '../types';
import { getDeliveriesForShift } from './deliveryRepository';

export async function saveShift(shift: Shift): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT OR REPLACE INTO shifts
      (id, driver_id, vehicle_id, vehicle_plate, vehicle_make, vehicle_model,
       vehicle_capacity, date, start_time, end_time, status, updated_at, sync_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')`,
    [
      shift.id,
      shift.driverId,
      shift.vehicleId,
      shift.vehicle?.plateNumber || null,
      shift.vehicle?.make || null,
      shift.vehicle?.model || null,
      shift.vehicle?.capacity || null,
      shift.date,
      shift.startTime,
      shift.endTime,
      shift.status,
      new Date().toISOString(),
    ]
  );
}

export async function getCurrentShift(driverId: string): Promise<Shift | null> {
  const db = await getDatabase();
  const today = new Date().toISOString().split('T')[0];

  const row = await db.getFirstAsync<any>(
    `SELECT * FROM shifts WHERE driver_id = ? AND date = ? ORDER BY start_time DESC LIMIT 1`,
    [driverId, today]
  );

  if (!row) return null;

  const deliveries = await getDeliveriesForShift(row.id);

  return {
    id: row.id,
    driverId: row.driver_id,
    vehicleId: row.vehicle_id,
    vehicle: row.vehicle_plate
      ? {
          id: row.vehicle_id,
          plateNumber: row.vehicle_plate,
          make: row.vehicle_make,
          model: row.vehicle_model,
          capacity: row.vehicle_capacity,
        }
      : undefined,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    status: row.status,
    deliveries,
  };
}

export async function updateShiftStatus(
  shiftId: string,
  status: Shift['status']
): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  await db.runAsync(
    `UPDATE shifts SET
      status = ?,
      start_time = CASE WHEN ? = 'active' AND start_time IS NULL THEN ? ELSE start_time END,
      end_time = CASE WHEN ? = 'completed' THEN ? ELSE end_time END,
      updated_at = ?,
      sync_status = 'pending'
    WHERE id = ?`,
    [status, status, now, status, now, now, shiftId]
  );
}
