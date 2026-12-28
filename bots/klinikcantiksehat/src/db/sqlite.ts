import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

let dbInstance: DatabaseSync | null = null;

export interface AppointmentRecord {
  id?: number;
  booking_code: string;
  invoice_number?: string;
  patient_name: string;
  phone_wa: string;
  treatment_name: string;
  appointment_date: string; // YYYY-MM-DD
  appointment_time: string; // HH:mm
  price: number;
  dp_amount: number;
  remaining_amount: number;
  expires_at?: string;
  status: 'pending_payment' | 'confirmed' | 'cancelled' | 'rescheduled' | 'expired' | 'completed';
  notes?: string;
  created_at: string;
  updated_at: string;
}

export interface SlotRecord {
  id?: number;
  slot_date: string;
  slot_time: string;
  max_capacity: number;
  booked_count: number;
  is_active: number;
}

function initTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      phone_wa TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      guest_name TEXT,
      status TEXT DEFAULT 'active',
      messages TEXT DEFAULT '[]',
      metadata TEXT DEFAULT '{}',
      last_interaction_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customer_profiles (
      phone_wa TEXT PRIMARY KEY,
      name TEXT,
      notes TEXT DEFAULT '',
      total_conversations INTEGER DEFAULT 1,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customer_memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone_wa TEXT NOT NULL,
      memory_key TEXT NOT NULL,
      memory_value TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(phone_wa, memory_key) ON CONFLICT REPLACE
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_code TEXT UNIQUE NOT NULL,
      invoice_number TEXT UNIQUE,
      patient_name TEXT NOT NULL,
      phone_wa TEXT NOT NULL,
      treatment_name TEXT NOT NULL,
      appointment_date TEXT NOT NULL,
      appointment_time TEXT NOT NULL,
      price INTEGER NOT NULL,
      dp_amount INTEGER DEFAULT 50000,
      remaining_amount INTEGER DEFAULT 100000,
      expires_at TEXT,
      status TEXT DEFAULT 'pending_payment',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS appointment_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_date TEXT NOT NULL,
      slot_time TEXT NOT NULL,
      max_capacity INTEGER DEFAULT 2,
      booked_count INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      UNIQUE(slot_date, slot_time) ON CONFLICT IGNORE
    );

    CREATE INDEX IF NOT EXISTS idx_memories_phone ON customer_memories(phone_wa);
    CREATE INDEX IF NOT EXISTS idx_appointments_code ON appointments(booking_code);
    CREATE INDEX IF NOT EXISTS idx_appointments_phone ON appointments(phone_wa);
    CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(appointment_date);
    CREATE INDEX IF NOT EXISTS idx_slots_date_time ON appointment_slots(slot_date, slot_time);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_appointment_slot ON appointments(appointment_date, appointment_time) WHERE status IN ('pending_payment', 'confirmed');
  `);

  // Safe migrations for existing databases
  const migrations = [
    'ALTER TABLE appointments ADD COLUMN invoice_number TEXT',
    'ALTER TABLE appointments ADD COLUMN dp_amount INTEGER DEFAULT 50000',
    'ALTER TABLE appointments ADD COLUMN remaining_amount INTEGER DEFAULT 100000',
    'ALTER TABLE appointments ADD COLUMN expires_at TEXT',
    'ALTER TABLE appointments ADD COLUMN reminder_sent INTEGER NOT NULL DEFAULT 0',
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_appointment_slot ON appointments(appointment_date, appointment_time) WHERE status IN ('pending_payment', 'confirmed')",
  ];

  for (const sql of migrations) {
    try {
      db.exec(sql);
    } catch (_) {
      // Column already exists, safe to ignore
    }
  }
}

export function getDatabase(): DatabaseSync {
  if (dbInstance) {
    return dbInstance;
  }

  const dbPath = path.resolve(config.SQLITE_DB_PATH);
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  initTables(db);
  dbInstance = db;
  console.log(`🗄️ [SQLite] Connected to clinic database at: ${dbPath}`);
  return dbInstance;
}
