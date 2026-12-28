import { getDatabase } from '../db/sqlite.js';

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content?: string | null;
  name?: string;
  tool_calls?: any[];
  tool_call_id?: string;
}

export interface BotSession {
  phone_wa: string;
  chat_id: string;
  guest_name?: string | null;
  status: 'active' | 'handoff';
  messages: ChatMessage[];
  metadata: Record<string, any>;
  last_interaction_at: string;
}

export interface CustomerMemory {
  key: string;
  value: string;
  updated_at: string;
}

export interface CustomerProfile {
  phone_wa: string;
  name?: string | null;
  notes: string;
  total_conversations: number;
  first_seen_at: string;
  last_seen_at: string;
}

export const SESSION_EXPIRY_MS = 12 * 60 * 60 * 1000; // 12 hours inactivity window

/**
 * Retrieves the current session.
 * Automatically resets expired sessions (>12h) to a clean active state.
 */
export async function getSession(phoneWa: string): Promise<BotSession | null> {
  const db = getDatabase();
  const stmt = db.prepare('SELECT * FROM sessions WHERE phone_wa = ?');
  const row = stmt.get(phoneWa) as any;

  if (!row) {
    return null;
  }

  const session: BotSession = {
    phone_wa: row.phone_wa,
    chat_id: row.chat_id,
    guest_name: row.guest_name,
    status: row.status,
    messages: JSON.parse(row.messages || '[]'),
    metadata: JSON.parse(row.metadata || '{}'),
    last_interaction_at: row.last_interaction_at,
  };

  // Check 12-hour inactivity expiration
  const lastActive = new Date(session.last_interaction_at).getTime();
  const now = Date.now();
  if (now - lastActive > SESSION_EXPIRY_MS) {
    console.log(`⏱️ [SessionService] Session for ${phoneWa} expired (>12h). Resetting to fresh active context.`);
    session.messages = [];
    session.metadata = {};
    session.status = 'active';
    session.last_interaction_at = new Date().toISOString();
    await saveSession(session);
  }

  return session;
}

/**
 * Saves or updates a session in SQLite.
 */
export async function saveSession(session: BotSession): Promise<void> {
  const db = getDatabase();
  const nowIso = new Date().toISOString();

  const stmt = db.prepare(`
    INSERT INTO sessions (phone_wa, chat_id, guest_name, status, messages, metadata, last_interaction_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(phone_wa) DO UPDATE SET
      chat_id = excluded.chat_id,
      guest_name = COALESCE(excluded.guest_name, sessions.guest_name),
      status = excluded.status,
      messages = excluded.messages,
      metadata = excluded.metadata,
      last_interaction_at = excluded.last_interaction_at,
      updated_at = excluded.updated_at
  `);

  stmt.run(
    session.phone_wa,
    session.chat_id,
    session.guest_name || null,
    session.status,
    JSON.stringify(session.messages),
    JSON.stringify(session.metadata),
    session.last_interaction_at || nowIso,
    nowIso,
    nowIso
  );
}

/**
 * Updates session status (e.g. 'handoff' or 'active').
 */
export async function updateSessionStatus(
  phoneWa: string,
  status: 'active' | 'handoff',
  extraUpdates: Partial<BotSession> = {}
): Promise<void> {
  let session = await getSession(phoneWa);
  const nowIso = new Date().toISOString();

  if (!session) {
    session = {
      phone_wa: phoneWa,
      chat_id: `${phoneWa}@c.us`,
      status,
      messages: extraUpdates.messages || [],
      metadata: extraUpdates.metadata || {},
      last_interaction_at: nowIso,
    };
  } else {
    session.status = status;
    session.last_interaction_at = nowIso;
    if (extraUpdates.messages) session.messages = extraUpdates.messages;
    if (extraUpdates.metadata) session.metadata = { ...session.metadata, ...extraUpdates.metadata };
    if (extraUpdates.guest_name) session.guest_name = extraUpdates.guest_name;
  }

  await saveSession(session);
}

/**
 * Refreshes the last_interaction_at timestamp (e.g. when admin sends a message).
 */
export async function touchSessionActivity(phoneWa: string): Promise<void> {
  const db = getDatabase();
  const nowIso = new Date().toISOString();
  const stmt = db.prepare('UPDATE sessions SET last_interaction_at = ?, updated_at = ? WHERE phone_wa = ?');
  stmt.run(nowIso, nowIso, phoneWa);
}

// -------------------------------------------------------------
// DUAL MEMORY: Long-term Customer Memories & Profiles
// -------------------------------------------------------------

/**
 * Saves or updates a permanent customer memory fact (e.g. preference, allergies, habits).
 */
export async function saveCustomerMemory(phoneWa: string, key: string, value: string): Promise<void> {
  const db = getDatabase();
  const nowIso = new Date().toISOString();

  const stmt = db.prepare(`
    INSERT INTO customer_memories (phone_wa, memory_key, memory_value, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(phone_wa, memory_key) DO UPDATE SET
      memory_value = excluded.memory_value,
      updated_at = excluded.updated_at
  `);

  stmt.run(phoneWa, key.trim(), value.trim(), nowIso, nowIso);
  console.log(`🧠 [Memory] Saved memory for +${phoneWa}: [${key}] = "${value}"`);
}

/**
 * Retrieves all saved memories for a customer.
 */
export async function getCustomerMemories(phoneWa: string): Promise<CustomerMemory[]> {
  const db = getDatabase();
  const stmt = db.prepare('SELECT memory_key, memory_value, updated_at FROM customer_memories WHERE phone_wa = ? ORDER BY updated_at DESC');
  const rows = stmt.all(phoneWa) as any[];

  return rows.map((r) => ({
    key: r.memory_key,
    value: r.memory_value,
    updated_at: r.updated_at,
  }));
}

/**
 * Gets or creates a customer profile.
 */
export async function getOrCreateCustomerProfile(phoneWa: string, defaultName?: string): Promise<CustomerProfile> {
  const db = getDatabase();
  const nowIso = new Date().toISOString();

  const stmt = db.prepare('SELECT * FROM customer_profiles WHERE phone_wa = ?');
  let row = stmt.get(phoneWa) as any;

  if (!row) {
    const insert = db.prepare(`
      INSERT INTO customer_profiles (phone_wa, name, notes, total_conversations, first_seen_at, last_seen_at)
      VALUES (?, ?, '', 1, ?, ?)
    `);
    insert.run(phoneWa, defaultName || null, nowIso, nowIso);
    return {
      phone_wa: phoneWa,
      name: defaultName || null,
      notes: '',
      total_conversations: 1,
      first_seen_at: nowIso,
      last_seen_at: nowIso,
    };
  }

  // Update last seen and increment conversation count if this is a fresh conversation
  const update = db.prepare(`
    UPDATE customer_profiles
    SET last_seen_at = ?, name = COALESCE(?, name), total_conversations = total_conversations + 1
    WHERE phone_wa = ?
  `);
  update.run(nowIso, defaultName || null, phoneWa);

  return {
    phone_wa: row.phone_wa,
    name: defaultName || row.name,
    notes: row.notes || '',
    total_conversations: row.total_conversations + 1,
    first_seen_at: row.first_seen_at,
    last_seen_at: nowIso,
  };
}
