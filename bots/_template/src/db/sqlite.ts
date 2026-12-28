import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

let dbInstance: DatabaseSync | null = null;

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

    CREATE INDEX IF NOT EXISTS idx_memories_phone ON customer_memories(phone_wa);
  `);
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
  console.log(`🗄️ [SQLite] Connected to database at: ${dbPath}`);
  return dbInstance;
}
