import { getSupabaseClient } from '../clients/supabase.js';
import { ChatMessage } from '../clients/openrouter.js';
import { config } from '../config.js';
import { getDatabase } from '../db/sqlite.js';

export interface BotSession {
  id?: string;
  phone_wa: string;
  chat_id: string;
  guest_name?: string | null;
  status: 'active' | 'handoff' | 'completed';
  messages: ChatMessage[];
  metadata: Record<string, any>;
  last_interaction_at: string;
}

// In-memory fallback store
const memoryFallbackStore = new Map<string, BotSession>();
export const SESSION_EXPIRY_MS = 12 * 60 * 60 * 1000; // 12 hours inactivity window

export async function getSession(phoneWa: string): Promise<BotSession | null> {
  if (config.DEMO_MODE) {
    try {
      const db = getDatabase();
      const row: any = db.prepare('SELECT * FROM sessions WHERE phone_wa = ?').get(phoneWa);
      if (row) {
        const lastActive = new Date(row.last_interaction_at).getTime();
        const now = Date.now();
        let messages: ChatMessage[] = [];
        let metadata: Record<string, any> = {};
        try { messages = JSON.parse(row.messages || '[]'); } catch {}
        try { metadata = JSON.parse(row.metadata || '{}'); } catch {}

        const session: BotSession = {
          phone_wa: row.phone_wa,
          chat_id: row.chat_id,
          guest_name: row.guest_name,
          status: row.status,
          messages,
          metadata,
          last_interaction_at: row.last_interaction_at,
        };

        if (now - lastActive > SESSION_EXPIRY_MS) {
          console.log(`⏱️ [SessionService-Demo] Session for ${phoneWa} expired (>12h). Resetting.`);
          session.messages = [];
          session.metadata = {};
          session.status = 'active';
          session.last_interaction_at = new Date().toISOString();
          await saveSession(session);
        }
        return session;
      }
    } catch (err: any) {
      console.error(`❌ [SessionService-Demo] SQLite error fetching session for ${phoneWa}:`, err.message);
    }
    return memoryFallbackStore.get(phoneWa) || null;
  }

  // Production Supabase Mode
  const supabase = getSupabaseClient();
  try {
    const { data, error } = await supabase
      .from('bot_conversations')
      .select('*')
      .eq('phone_wa', phoneWa)
      .maybeSingle();

    if (error) {
      console.warn(`⚠️ [SessionService] Supabase error fetching session for ${phoneWa}:`, error.message);
      return memoryFallbackStore.get(phoneWa) || null;
    }

    if (data) {
      const lastActive = new Date(data.last_interaction_at).getTime();
      const now = Date.now();
      if (now - lastActive > SESSION_EXPIRY_MS) {
        console.log(`⏱️ [SessionService] Session for ${phoneWa} expired (>12h). Resetting from status "${data.status}" to fresh active bot context.`);
        data.messages = [];
        data.metadata = {};
        data.status = 'active';
        data.last_interaction_at = new Date().toISOString();
        await saveSession(data as BotSession);
      }
      return data as BotSession;
    }
  } catch (err: any) {
    console.error(`❌ [SessionService] Exception reading session:`, err.message);
  }

  return memoryFallbackStore.get(phoneWa) || null;
}

export async function saveSession(session: BotSession): Promise<void> {
  memoryFallbackStore.set(session.phone_wa, session);
  const nowIso = new Date().toISOString();

  if (config.DEMO_MODE) {
    try {
      const db = getDatabase();
      const truncatedMessages = session.messages.slice(-20);
      const stmt = db.prepare(`
        INSERT INTO sessions (phone_wa, chat_id, guest_name, status, messages, metadata, last_interaction_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(phone_wa) DO UPDATE SET
          chat_id = excluded.chat_id,
          guest_name = excluded.guest_name,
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
        JSON.stringify(truncatedMessages),
        JSON.stringify(session.metadata || {}),
        nowIso,
        nowIso,
        nowIso
      );
    } catch (err: any) {
      console.error(`❌ [SessionService-Demo] SQLite error saving session:`, err.message);
    }
    return;
  }

  // Production Supabase Mode
  const supabase = getSupabaseClient();
  try {
    const payload = {
      phone_wa: session.phone_wa,
      chat_id: session.chat_id,
      guest_name: session.guest_name || null,
      status: session.status,
      messages: session.messages.slice(-20), // Sliding window: keep latest 20 messages
      metadata: session.metadata || {},
      last_interaction_at: nowIso,
      updated_at: nowIso,
    };

    const { error } = await supabase
      .from('bot_conversations')
      .upsert(payload, { onConflict: 'phone_wa' });

    if (error) {
      console.warn(`⚠️ [SessionService] Failed to upsert session to Supabase:`, error.message);
    }
  } catch (err: any) {
    console.error(`❌ [SessionService] Error persisting session:`, err.message);
  }
}

export async function updateSessionStatus(
  phoneWa: string,
  status: 'active' | 'handoff' | 'completed',
  metaPatch?: Record<string, any>
): Promise<void> {
  let session = await getSession(phoneWa);
  if (!session) {
    session = {
      phone_wa: phoneWa,
      chat_id: `${phoneWa}@c.us`,
      status,
      messages: [],
      metadata: metaPatch || {},
      last_interaction_at: new Date().toISOString(),
    };
  } else {
    session.status = status;
    if (metaPatch) {
      session.metadata = { ...session.metadata, ...metaPatch };
    }
  }

  await saveSession(session);
}

export async function touchSessionActivity(phoneWa: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const mem = memoryFallbackStore.get(phoneWa);
  if (mem) {
    mem.last_interaction_at = nowIso;
  }

  if (config.DEMO_MODE) {
    try {
      const db = getDatabase();
      db.prepare(`UPDATE sessions SET last_interaction_at = ?, updated_at = ? WHERE phone_wa = ?`).run(nowIso, nowIso, phoneWa);
    } catch (err: any) {
      console.error(`❌ [SessionService-Demo] Error touching activity in SQLite:`, err.message);
    }
    return;
  }

  const supabase = getSupabaseClient();
  try {
    await supabase
      .from('bot_conversations')
      .update({
        last_interaction_at: nowIso,
        updated_at: nowIso,
      })
      .eq('phone_wa', phoneWa);
  } catch (err: any) {
    console.error(`❌ [SessionService] Error touching activity for ${phoneWa}:`, err.message);
  }
}
