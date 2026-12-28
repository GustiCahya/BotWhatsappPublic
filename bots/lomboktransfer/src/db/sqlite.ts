import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

let dbInstance: DatabaseSync | null = null;

export interface DemoBookingRecord {
  id?: number;
  booking_code: string;
  guest_name: string;
  phone_wa: string;
  trip_date: string;
  pickup_time: string;
  pickup_address: string;
  dropoff_address: string;
  route_id?: string | null;
  price: number;
  total_passengers: number;
  total_luggage: number;
  flight_number?: string | null;
  notes?: string | null;
  status: string;
  created_at: string;
}

export interface RouteCatalogRecord {
  id: string;
  name: string;
  origin: string;
  destination: string;
  base_price: number;
  estimated_duration_min: number | null;
  notes: string | null;
  is_active: number;
}

const DEFAULT_SEEDED_ROUTES: Omit<RouteCatalogRecord, 'is_active'>[] = [
  {
    id: 'route-airport-kuta',
    name: 'Lombok Airport (LOP) to Kuta Mandalika',
    origin: 'Lombok International Airport (BIL/LOP)',
    destination: 'Kuta Lombok / Mandalika',
    base_price: 200000,
    estimated_duration_min: 30,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
  {
    id: 'route-airport-senggigi',
    name: 'Lombok Airport (LOP) to Senggigi',
    origin: 'Lombok International Airport (BIL/LOP)',
    destination: 'Senggigi Beach & Hotels',
    base_price: 350000,
    estimated_duration_min: 60,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
  {
    id: 'route-airport-bangsal',
    name: 'Lombok Airport (LOP) to Bangsal Harbor (Gili Islands)',
    origin: 'Lombok International Airport (BIL/LOP)',
    destination: 'Pelabuhan Bangsal (Gateway to Gili Trawangan/Air/Meno)',
    base_price: 400000,
    estimated_duration_min: 90,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
  {
    id: 'route-airport-teluknare',
    name: 'Lombok Airport (LOP) to Teluk Nare (Private Speedboat Harbor)',
    origin: 'Lombok International Airport (BIL/LOP)',
    destination: 'Pelabuhan Teluk Nare',
    base_price: 400000,
    estimated_duration_min: 85,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
  {
    id: 'route-airport-mataram',
    name: 'Lombok Airport (LOP) to Mataram City',
    origin: 'Lombok International Airport (BIL/LOP)',
    destination: 'Mataram City / Cakranegara',
    base_price: 250000,
    estimated_duration_min: 45,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
  {
    id: 'route-airport-selongbelanak',
    name: 'Lombok Airport (LOP) to Selong Belanak Beach',
    origin: 'Lombok International Airport (BIL/LOP)',
    destination: 'Selong Belanak Beach',
    base_price: 250000,
    estimated_duration_min: 40,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
  {
    id: 'route-airport-sembalun',
    name: 'Lombok Airport (LOP) to Sembalun / Senaru (Mt. Rinjani)',
    origin: 'Lombok International Airport (BIL/LOP)',
    destination: 'Sembalun / Senaru (Mt. Rinjani)',
    base_price: 650000,
    estimated_duration_min: 150,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
  {
    id: 'route-airport-tetebatu',
    name: 'Lombok Airport (LOP) to Tetebatu',
    origin: 'Lombok International Airport (BIL/LOP)',
    destination: 'Tetebatu Village & Rice Terraces',
    base_price: 350000,
    estimated_duration_min: 60,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
  {
    id: 'route-mataram-bangsal',
    name: 'Mataram to Bangsal Harbor',
    origin: 'Mataram City',
    destination: 'Pelabuhan Bangsal',
    base_price: 300000,
    estimated_duration_min: 50,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
  {
    id: 'route-senggigi-bangsal',
    name: 'Senggigi to Bangsal Harbor',
    origin: 'Senggigi',
    destination: 'Pelabuhan Bangsal',
    base_price: 250000,
    estimated_duration_min: 40,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
  {
    id: 'route-senggigi-kuta',
    name: 'Senggigi to Kuta Lombok',
    origin: 'Senggigi',
    destination: 'Kuta Lombok / Mandalika',
    base_price: 400000,
    estimated_duration_min: 75,
    notes: 'Toyota Avanza / Innova (1-4 pax)',
  },
];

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

    CREATE TABLE IF NOT EXISTS demo_bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_code TEXT UNIQUE NOT NULL,
      guest_name TEXT NOT NULL,
      phone_wa TEXT NOT NULL,
      trip_date TEXT NOT NULL,
      pickup_time TEXT NOT NULL,
      pickup_address TEXT NOT NULL,
      dropoff_address TEXT NOT NULL,
      route_id TEXT,
      price INTEGER NOT NULL,
      total_passengers INTEGER DEFAULT 1,
      total_luggage INTEGER DEFAULT 0,
      flight_number TEXT,
      notes TEXT,
      status TEXT DEFAULT 'confirmed',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS routes_catalog (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      origin TEXT NOT NULL,
      destination TEXT NOT NULL,
      base_price INTEGER NOT NULL,
      estimated_duration_min INTEGER,
      notes TEXT,
      is_active INTEGER DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_demo_bookings_code ON demo_bookings(booking_code);
    CREATE INDEX IF NOT EXISTS idx_demo_bookings_phone ON demo_bookings(phone_wa);
  `);

  // Seed default routes if empty
  const countRow: any = db.prepare('SELECT COUNT(*) as count FROM routes_catalog').get();
  if (!countRow || countRow.count === 0) {
    const insertStmt = db.prepare(`
      INSERT OR REPLACE INTO routes_catalog (id, name, origin, destination, base_price, estimated_duration_min, notes, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `);
    for (const r of DEFAULT_SEEDED_ROUTES) {
      insertStmt.run(r.id, r.name, r.origin, r.destination, r.base_price, r.estimated_duration_min, r.notes);
    }
    console.log(`🌱 [SQLite] Seeded ${DEFAULT_SEEDED_ROUTES.length} official Lombok Transfer routes.`);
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
  initTables(db);

  dbInstance = db;
  console.log(`💾 [SQLite] Database initialized at: ${dbPath}`);
  return dbInstance;
}
