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
 * OpenWA requires the internal UUID in REST routes like /api/sessions/{id}/messages/send-text.
 * If OPENWA_SESSION_ID is a human name (e.g. 'default' or 'lomboktransfer'),
 * this queries OpenWA's session list and resolves the UUID automatically.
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

export function cleanPhoneNumber(chatIdOrPhone: string): string {
  return chatIdOrPhone.replace(/@c\.us$/, '').replace(/@g\.us$/, '').replace(/@lid$/, '').replace(/[^0-9]/g, '');
}

export async function sendTextMessage(chatId: string, text: string): Promise<boolean> {
  const formattedChatId = formatChatId(chatId);
  const sessionId = await getResolvedSessionId();
  const url = `${config.OPENWA_API_URL}/api/sessions/${sessionId}/messages/send-text`;

  try {
    const response = await axios.post(
      url,
      {
        chatId: formattedChatId,
        text,
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': config.OPENWA_API_KEY,
        },
        timeout: 15000,
      }
    );

    return response.status >= 200 && response.status < 300;
  } catch (err: any) {
    console.error(`❌ [OpenWA] Failed to send message to ${formattedChatId}:`, err.response?.data || err.message);
    return false;
  }
}

export async function sendDocumentMessage(
  chatId: string,
  base64Data: string,
  filename: string,
  caption?: string
): Promise<boolean> {
  const formattedChatId = formatChatId(chatId);
  const sessionId = await getResolvedSessionId();
  const url = `${config.OPENWA_API_URL}/api/sessions/${sessionId}/messages/send-document`;

  try {
    const response = await axios.post(
      url,
      {
        chatId: formattedChatId,
        base64: base64Data,
        filename,
        caption: caption || '',
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': config.OPENWA_API_KEY,
        },
        timeout: 30000,
      }
    );

    return response.status >= 200 && response.status < 300;
  } catch (err: any) {
    console.error(`❌ [OpenWA] Failed to send document to ${formattedChatId}:`, err.response?.data || err.message);
    return false;
  }
}

/**
 * Sends a typing/composing presence indicator to the chat so the user immediately
 * sees the bot is typing on WhatsApp. Fire-and-forget, never throws.
 */
export async function sendTypingIndicator(chatId: string): Promise<void> {
  try {
    const formattedChatId = formatChatId(chatId);
    const sessionId = await getResolvedSessionId();
    axios
      .post(
        `${config.OPENWA_API_URL}/api/sessions/${sessionId}/chats/${formattedChatId}/state`,
        { state: 'composing' },
        {
          headers: {
            'Content-Type': 'application/json',
            'X-API-Key': config.OPENWA_API_KEY,
          },
          timeout: 3000,
        }
      )
      .catch(() => {});
  } catch {}
}

export async function sendAdminAlert(text: string): Promise<boolean> {
  if (!config.ADMIN_WA_NUMBER) {
    console.warn('⚠️ [OpenWA] ADMIN_WA_NUMBER is not set, skipping admin alert.');
    return false;
  }
  const adminChatId = formatChatId(config.ADMIN_WA_NUMBER);
  console.log(`📢 [OpenWA] Dispatching alert to admin ${adminChatId}`);
  return sendTextMessage(adminChatId, `🚨 *[Lombok Transfer Bot Alert]*\n\n${text}`);
}

export function verifyWebhookSignature(payload: string | Buffer, signatureHeader: string | undefined): boolean {
  if (!config.OPENWA_WEBHOOK_SECRET) {
    // If secret not configured, bypass HMAC verification
    return true;
  }
  if (!signatureHeader) {
    return false;
  }

  try {
    const hmac = crypto.createHmac('sha256', config.OPENWA_WEBHOOK_SECRET);
    const digest = hmac.update(payload).digest('hex');
    const signature = signatureHeader.replace(/^sha256=/, '');
    return crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(signature));
  } catch (e) {
    console.error('❌ [OpenWA] HMAC verification error:', e);
    return false;
  }
}
