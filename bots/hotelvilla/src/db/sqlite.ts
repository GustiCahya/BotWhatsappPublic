import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

export interface ResidenceUnitSeed {
  id: string;
  category: 'villa' | 'penthouse' | 'pavilion';
  category_label: string;
  name: string;
  tagline: string;
  capacity_guests: number;
  capacity_label: string;
  area: string;
  direct_rate: number;
  ota_rate: number;
  availability: 'available' | 'full' | 'maintenance';
  image_url: string;
  image_alt: string;
  highlights: string[];
}

export const INITIAL_UNITS: ResidenceUnitSeed[] = [
  {
    id: 'hilltop-ridge-villa',
    category: 'villa',
    category_label: 'Hilltop Villa',
    name: 'Hilltop Ridge Pool Villa',
    tagline: 'Private 2-bedroom estate menghadap lembah dan kebun zaitun dengan kolam renang pribadi.',
    capacity_guests: 4,
    capacity_label: '4 Tamu',
    area: '280 m2',
    direct_rate: 4200000,
    ota_rate: 5100000,
    availability: 'available',
    image_url: 'https://images.pexels.com/photos/8143671/pexels-photo-8143671.jpeg?auto=compress&cs=tinysrgb&w=1200',
    image_alt: 'Hilltop Ridge Pool Villa dikelilingi taman dan pemandangan lembah saat golden hour',
    highlights: ['Private heated pool', 'Sarapan untuk 4 orang', 'Gratis antar-jemput bandara'],
  },
  {
    id: 'sky-penthouse-52',
    category: 'penthouse',
    category_label: 'Sky Penthouse',
    name: 'Sky Penthouse Suite',
    tagline: 'Penthouse kaca dengan akses langsung ke rooftop infinity pool, sky lounge, dan ruang makan.',
    capacity_guests: 2,
    capacity_label: '2 Tamu',
    area: '195 m2',
    direct_rate: 3450000,
    ota_rate: 4150000,
    availability: 'available',
    image_url: 'https://images.pexels.com/photos/28054849/pexels-photo-28054849.jpeg?auto=compress&cs=tinysrgb&w=1200',
    image_alt: 'Rooftop infinity pool menghadap pavilion kaca Sky Penthouse saat senja',
    highlights: ['Akses rooftop infinity pool', 'Late check-out s/d 14:00', 'Welcome minibar gratis'],
  },
  {
    id: 'overwater-pavilion',
    category: 'pavilion',
    category_label: 'Ocean Pavilion',
    name: 'Over-Water Glass Pavilion',
    tagline: 'Paviliun kaca tepi laut dengan dermaga kayu pribadi dan akses langsung ke perairan tenang.',
    capacity_guests: 2,
    capacity_label: '2 Tamu',
    area: '160 m2',
    direct_rate: 3850000,
    ota_rate: 4600000,
    availability: 'available',
    image_url: 'https://images.pexels.com/photos/30037392/pexels-photo-30037392.jpeg?auto=compress&cs=tinysrgb&w=1200',
    image_alt: 'Pemandangan laut terbuka saat matahari terbenam dari paviliun tepi air',
    highlights: ['Private sunset deck', 'Floating breakfast pilihan', 'Kayak & alat snorkeling'],
  },
  {
    id: 'courtyard-garden-villa',
    category: 'villa',
    category_label: 'Hilltop Villa',
    name: 'Courtyard Garden Residence',
    tagline: 'Villa batu kapur dengan kolam refleksi di tengah taman melati dan ruang keluarga luas.',
    capacity_guests: 6,
    capacity_label: '6 Tamu',
    area: '340 m2',
    direct_rate: 5400000,
    ota_rate: 6450000,
    availability: 'available',
    image_url: 'https://images.pexels.com/photos/12715585/pexels-photo-12715585.jpeg?auto=compress&cs=tinysrgb&w=1200',
    image_alt: 'Interior ruang santai luas dengan sofa krem dan jendela panorama',
    highlights: ['3 kamar tidur en-suite', 'Dapur & ruang makan privat', 'Butler layanan harian'],
  },
];

export const PROPERTY_AMENITIES = [
  {
    id: 'pool',
    title: 'Rooftop & Private Infinity Pool',
    detail: 'Kolam air hangat dengan pemandangan senja yang langsung tersambung ke lounge tamu.',
  },
  {
    id: 'dining',
    title: 'In-Villa Dining & Private Chef',
    detail: 'Sarapan harian termasuk dalam paket direct booking, plus layanan makan malam privat.',
  },
  {
    id: 'transfer',
    title: 'Antar-Jemput Bandara',
    detail: 'Penjemputan terjadwal langsung dari bandara untuk pemesanan minimal 2 malam.',
  },
  {
    id: 'concierge',
    title: 'Concierge WhatsApp 24 Jam',
    detail: 'Konfirmasi ketersediaan unit, permintaan dekorasi, dan sewa kendaraan dalam satu chat.',
  },
];

export function getDatabase(): DatabaseSync {
  const targetDbPath = process.env.SQLITE_DB_PATH || config.SQLITE_DB_PATH;
  const resolvedPath = path.resolve(targetDbPath);

  if (dbInstance && currentDbPath === resolvedPath) {
    return dbInstance;
  }

  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {}
    dbInstance = null;
  }

  const dbDir = path.dirname(resolvedPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  dbInstance = new DatabaseSync(resolvedPath);
  currentDbPath = resolvedPath;

  dbInstance.exec('PRAGMA journal_mode = WAL;');
  dbInstance.exec('PRAGMA busy_timeout = 5000;');

  dbInstance.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      phone_wa TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      guest_name TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      messages TEXT NOT NULL DEFAULT '[]',
      metadata TEXT NOT NULL DEFAULT '{}',
      last_interaction_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customer_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone_wa TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(phone_wa, key)
    );

    CREATE TABLE IF NOT EXISTS customer_profiles (
      phone_wa TEXT PRIMARY KEY,
      name TEXT,
      notes TEXT NOT NULL DEFAULT '',
      total_conversations INTEGER NOT NULL DEFAULT 1,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS units (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      category_label TEXT NOT NULL,
      name TEXT NOT NULL,
      tagline TEXT NOT NULL,
      capacity_guests INTEGER NOT NULL,
      capacity_label TEXT NOT NULL,
      area TEXT NOT NULL,
      direct_rate INTEGER NOT NULL,
      ota_rate INTEGER NOT NULL,
      availability TEXT NOT NULL DEFAULT 'available',
      image_url TEXT NOT NULL DEFAULT '',
      image_alt TEXT NOT NULL DEFAULT '',
      highlights TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      invoice_number TEXT UNIQUE NOT NULL,
      unit_id TEXT NOT NULL,
      unit_name TEXT NOT NULL,
      guest_name TEXT NOT NULL,
      guest_phone TEXT NOT NULL,
      check_in TEXT NOT NULL,
      check_out TEXT NOT NULL,
      nights INTEGER NOT NULL,
      guests INTEGER NOT NULL,
      direct_rate INTEGER NOT NULL,
      total_direct INTEGER NOT NULL,
      total_savings INTEGER NOT NULL,
      dp_amount INTEGER NOT NULL,
      remaining_amount INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bookings_unit_dates
    ON bookings (unit_id, status, check_in, check_out);

    CREATE TABLE IF NOT EXISTS rate_limits (
      phone_wa TEXT PRIMARY KEY,
      window_start INTEGER NOT NULL,
      count INTEGER NOT NULL DEFAULT 1
    );
  `);

  // Migrate existing units table if image_url/image_alt columns were added later
  const unitCols = (dbInstance.prepare('PRAGMA table_info(units)').all() as any[]).map((c) => c.name);
  if (!unitCols.includes('image_url')) {
    dbInstance.exec(`ALTER TABLE units ADD COLUMN image_url TEXT NOT NULL DEFAULT '';`);
  }
  if (!unitCols.includes('image_alt')) {
    dbInstance.exec(`ALTER TABLE units ADD COLUMN image_alt TEXT NOT NULL DEFAULT '';`);
  }

  // Seed or backfill image URLs for AERIS Sky Homes units
  const countRow = dbInstance.prepare('SELECT COUNT(*) as cnt FROM units').get() as { cnt: number };
  if (countRow.cnt === 0) {
    const insertUnit = dbInstance.prepare(`
      INSERT INTO units (
        id, category, category_label, name, tagline,
        capacity_guests, capacity_label, area, direct_rate, ota_rate,
        availability, image_url, image_alt, highlights
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const u of INITIAL_UNITS) {
      insertUnit.run(
        u.id,
        u.category,
        u.category_label,
        u.name,
        u.tagline,
        u.capacity_guests,
        u.capacity_label,
        u.area,
        u.direct_rate,
        u.ota_rate,
        u.availability,
        u.image_url,
        u.image_alt,
        JSON.stringify(u.highlights)
      );
    }
  } else {
    const backfillImg = dbInstance.prepare(
      `UPDATE units SET image_url = ?, image_alt = ? WHERE id = ? AND (image_url IS NULL OR image_url = '')`
    );
    for (const u of INITIAL_UNITS) {
      backfillImg.run(u.image_url, u.image_alt, u.id);
    }
  }

  console.log(`🗄️ [SQLite] Connected to hotel/villa database at: ${resolvedPath}`);
  return dbInstance;
}
