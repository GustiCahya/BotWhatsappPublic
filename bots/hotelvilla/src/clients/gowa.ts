import axios from 'axios';
import crypto from 'crypto';
import { config } from '../config.js';
import { getDatabase } from '../db/sqlite.js';
import { sendTelegramAlert } from './telegram.js';

let cachedDeviceId: string | null = null;

export function setCachedDeviceId(id: string): void {
  if (id && typeof id === 'string') {
    cachedDeviceId = id.trim();
  }
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (config.GOWA_BASIC_AUTH) {
    const encoded = Buffer.from(config.GOWA_BASIC_AUTH).toString('base64');
    headers['Authorization'] = `Basic ${encoded}`;
  }
  return headers;
}

/**
 * Resolves the GOWA device ID (from cache, env, or GET /devices).
 */
export async function getResolvedDeviceId(): Promise<string> {
  if (cachedDeviceId) {
    return cachedDeviceId;
  }
  if (config.GOWA_DEVICE_ID) {
    cachedDeviceId = config.GOWA_DEVICE_ID.trim();
    return cachedDeviceId;
  }

  try {
    const res = await axios.get(`${config.GOWA_API_URL}/devices`, {
      headers: getAuthHeaders(),
      timeout: 5000,
    });
    const devices = Array.isArray(res.data?.results?.data)
      ? res.data.results.data
      : Array.isArray(res.data?.results)
        ? res.data.results
        : Array.isArray(res.data?.data)
          ? res.data.data
          : Array.isArray(res.data)
            ? res.data
            : [];
    if (devices.length > 0) {
      const firstId = devices[0].id || devices[0].device_id || devices[0].jid;
      if (typeof firstId === 'string' && firstId.trim()) {
        cachedDeviceId = firstId.trim();
        console.log(`✅ [GOWA] Auto-resolved device ID: ${cachedDeviceId}`);
        return cachedDeviceId;
      }
    }
  } catch (err: any) {
    console.warn(`⚠️ [GOWA] Could not auto-resolve device ID: ${err.message}`);
  }

  return '';
}

export function formatChatId(phoneOrChatId: string): string {
  // Normalize legacy OpenWA @c.us JIDs to GOWA/whatsmeow @s.whatsapp.net
  if (phoneOrChatId.endsWith('@c.us')) {
    return phoneOrChatId.replace(/@c\.us$/, '@s.whatsapp.net');
  }
  if (
    phoneOrChatId.endsWith('@s.whatsapp.net') ||
    phoneOrChatId.endsWith('@g.us') ||
    phoneOrChatId.endsWith('@lid')
  ) {
    return phoneOrChatId;
  }
  const cleaned = phoneOrChatId.replace(/[^0-9]/g, '');
  try {
    const db = getDatabase();
    const row: any = db.prepare('SELECT chat_id FROM sessions WHERE phone_wa = ? LIMIT 1').get(cleaned);
    if (row && row.chat_id) {
      if (row.chat_id.endsWith('@c.us')) {
        return row.chat_id.replace(/@c\.us$/, '@s.whatsapp.net');
      }
      if (
        row.chat_id.endsWith('@s.whatsapp.net') ||
        row.chat_id.endsWith('@lid') ||
        row.chat_id.endsWith('@g.us')
      ) {
        return row.chat_id;
      }
    }
  } catch {}
  return `${cleaned}@s.whatsapp.net`;
}

export function cleanPhoneNumber(raw: string): string {
  const parts = raw.split('@')[0];
  return parts.replace(/[^0-9]/g, '');
}

export function verifyWebhookSignature(payload: string, signatureHeader?: string): boolean {
  if (!config.GOWA_WEBHOOK_SECRET) {
    return true;
  }
  if (!signatureHeader) {
    return false;
  }
  const cleanSig = signatureHeader.replace(/^sha256=/i, '').trim();
  const expected = crypto
    .createHmac('sha256', config.GOWA_WEBHOOK_SECRET)
    .update(payload)
    .digest('hex');
  if (cleanSig.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(cleanSig));
}

async function buildDeviceHeaders(): Promise<Record<string, string>> {
  const headers = getAuthHeaders();
  const deviceId = await getResolvedDeviceId();
  if (deviceId) {
    headers['X-Device-Id'] = deviceId;
  }
  return headers;
}

export async function sendTextMessage(chatId: string, text: string): Promise<any> {
  const url = `${config.GOWA_API_URL}/send/message`;
  const headers = await buildDeviceHeaders();
  headers['Content-Type'] = 'application/json';

  const payload = {
    phone: formatChatId(chatId),
    message: text.trim(),
  };

  try {
    const res = await axios.post(url, payload, { headers, timeout: 15000 });
    return res.data;
  } catch (err: any) {
    const errDetails = err.response?.data || err.message;
    console.error(`❌ [GOWA] Failed to send text message to ${chatId}:`, JSON.stringify(errDetails));
    sendTelegramAlert('gowa_text', `🚨 GOWA sendTextMessage gagal (${chatId}): ${JSON.stringify(errDetails)}`).catch(() => {});
    throw err;
  }
}

export async function sendImageMessage(
  chatId: string,
  imageUrl: string,
  caption?: string
): Promise<boolean> {
  const formattedPhone = formatChatId(chatId);
  const url = `${config.GOWA_API_URL}/send/image`;
  const headers = await buildDeviceHeaders();
  headers['Content-Type'] = 'application/json';

  try {
    const response = await axios.post(
      url,
      {
        phone: formattedPhone,
        image_url: imageUrl,
        caption: caption || '',
      },
      { headers, timeout: 20000 }
    );
    if (response.status >= 200 && response.status < 300) {
      console.log(`🖼️ [GOWA] Successfully sent image to ${formattedPhone}`);
      return true;
    }
  } catch (err: any) {
    const errMsg = err.response?.data || err.message;
    console.error(`❌ [GOWA] Failed to send image to ${formattedPhone}:`, errMsg);
    sendTelegramAlert('gowa_image', `🚨 GOWA sendImageMessage gagal (${formattedPhone}): ${JSON.stringify(errMsg)}`).catch(() => {});
  }
  return false;
}

export async function sendDocumentMessage(
  chatId: string,
  base64Data: string,
  filename: string,
  caption?: string,
  mimetype = 'application/pdf',
  maxRetries = 2
): Promise<boolean> {
  const formattedPhone = formatChatId(chatId);
  const url = `${config.GOWA_API_URL}/send/file`;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const headers = await buildDeviceHeaders();
      const form = new FormData();
      form.append('phone', formattedPhone);
      if (caption) {
        form.append('caption', caption);
      }
      const buffer = Buffer.from(base64Data, 'base64');
      form.append('file', new Blob([buffer], { type: mimetype }), filename);

      const response = await axios.post(url, form, {
        headers,
        timeout: 30000,
      });

      if (response.status >= 200 && response.status < 300) {
        console.log(`📄 [GOWA] Successfully sent document "${filename}" to ${formattedPhone}`);
        return true;
      }
    } catch (err: any) {
      console.error(
        `❌ [GOWA] Failed to send document to ${formattedPhone} (attempt ${attempt}/${maxRetries}):`,
        err.response?.data || err.message
      );
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      } else {
        sendTelegramAlert(
          'gowa_doc',
          `🚨 GOWA sendDocumentMessage gagal (${filename} -> ${formattedPhone}): ${JSON.stringify(err.response?.data || err.message)}`
        ).catch(() => {});
      }
    }
  }
  return false;
}

export async function checkGowaHealth(): Promise<{ ok: boolean; reason?: string }> {
  try {
    const res = await axios.get(`${config.GOWA_API_URL}/devices`, {
      headers: getAuthHeaders(),
      timeout: 5000,
    });
    const devices = Array.isArray(res.data?.results?.data)
      ? res.data.results.data
      : Array.isArray(res.data?.results)
        ? res.data.results
        : [];
    const loggedIn = devices.some((d: any) => d.state === 'logged_in');
    if (!loggedIn) {
      return { ok: false, reason: `Tidak ada device GOWA berstatus logged_in (total device: ${devices.length})` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, reason: `GOWA tidak terjangkau: ${err.message}` };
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

export async function sendTypingIndicator(chatId: string): Promise<void> {
  try {
    const formattedPhone = formatChatId(chatId);
    const headers = await buildDeviceHeaders();
    headers['Content-Type'] = 'application/json';
    axios
      .post(
        `${config.GOWA_API_URL}/send/chat-presence`,
        { phone: formattedPhone, action: 'start' },
        { headers, timeout: 3000 }
      )
      .catch(() => {});
  } catch {}
}
