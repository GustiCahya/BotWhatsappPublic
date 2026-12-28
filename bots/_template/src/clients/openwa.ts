import axios from 'axios';
import crypto from 'crypto';
import { config } from '../config.js';

let cachedResolvedSessionId: string | null = null;

export function setCachedSessionId(id: string): void {
  if (id && typeof id === 'string') {
    cachedResolvedSessionId = id.trim();
  }
}

/**
 * Resolves the OpenWA session UUID.
 * Supports human-friendly names (e.g. 'business2') or direct UUID.
 */
export async function getResolvedSessionId(): Promise<string> {
  if (cachedResolvedSessionId) {
    return cachedResolvedSessionId;
  }

  const configured = config.OPENWA_SESSION_ID;
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(configured);
  if (isUuid) {
    cachedResolvedSessionId = configured;
    return configured;
  }

  try {
    const res = await axios.get(`${config.OPENWA_API_URL}/api/sessions`, {
      headers: {
        'X-API-Key': config.OPENWA_API_KEY,
      },
      timeout: 5000,
    });

    const sessions = Array.isArray(res.data) ? res.data : (res.data?.data || []);
    if (sessions.length > 0) {
      const match = sessions.find((s: any) => s.name === configured || s.id === configured) || sessions[0];
      if (match && typeof match.id === 'string') {
        cachedResolvedSessionId = match.id;
        console.log(`✅ [OpenWA] Resolved session identifier "${configured}" to UUID: ${match.id}`);
        return match.id;
      }
    }
  } catch (err: any) {
    console.warn(`⚠️ [OpenWA] Could not auto-resolve session UUID: ${err.message}`);
  }

  return configured;
}

export function formatChatId(phoneOrChatId: string): string {
  if (phoneOrChatId.endsWith('@c.us') || phoneOrChatId.endsWith('@g.us') || phoneOrChatId.endsWith('@lid')) {
    return phoneOrChatId;
  }
  const cleaned = phoneOrChatId.replace(/[^0-9]/g, '');
  return `${cleaned}@c.us`;
}

export function cleanPhoneNumber(raw: string): string {
  const parts = raw.split('@')[0];
  return parts.replace(/[^0-9]/g, '');
}

export function verifyWebhookSignature(payload: string, signatureHeader?: string): boolean {
  if (!config.OPENWA_WEBHOOK_SECRET) {
    return true; // No secret configured; trust incoming payload
  }
  if (!signatureHeader) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', config.OPENWA_WEBHOOK_SECRET)
    .update(payload)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader));
}

export async function sendTextMessage(chatId: string, text: string): Promise<any> {
  const sessionId = await getResolvedSessionId();
  const url = `${config.OPENWA_API_URL}/api/sessions/${sessionId}/messages/send-text`;

  const payload = {
    chatId: formatChatId(chatId),
    text: text.trim(),
  };

  try {
    const res = await axios.post(url, payload, {
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': config.OPENWA_API_KEY,
      },
      timeout: 15000,
    });
    return res.data;
  } catch (err: any) {
    const errDetails = err.response?.data || err.message;
    console.error(`❌ [OpenWA] Failed to send text message to ${chatId}:`, JSON.stringify(errDetails));
    throw err;
  }
}

export async function sendAdminAlert(message: string): Promise<void> {
  if (!config.ADMIN_WA_NUMBER) {
    console.warn('⚠️ [AdminAlert] ADMIN_WA_NUMBER is not configured.');
    return;
  }

  try {
    await sendTextMessage(config.ADMIN_WA_NUMBER, message);
    console.log(`🚨 [AdminAlert] Successfully sent alert to admin: +${config.ADMIN_WA_NUMBER}`);
  } catch (err: any) {
    console.error('❌ [AdminAlert] Failed to dispatch admin alert:', err.message);
  }
}
