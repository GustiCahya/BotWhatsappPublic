import axios from 'axios';
import { config } from '../config.js';

const cooldownMap = new Map<string, number>();

/**
 * Sends a developer alert to Telegram with per-key cooldown to prevent alert storms.
 */
export async function sendTelegramAlert(
  key: string,
  message: string,
  cooldownMs = 5 * 60 * 1000
): Promise<boolean> {
  const token = config.TELEGRAM_BOT_TOKEN;
  const chatId = config.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return false;
  }

  const now = Date.now();
  if (cooldownMs > 0) {
    const lastSent = cooldownMap.get(key) || 0;
    if (now - lastSent < cooldownMs) {
      return false;
    }
  }
  cooldownMap.set(key, now);

  const text = `[${config.BUSINESS_NAME}]\n${message}`.slice(0, 4000);

  try {
    await axios.post(
      `https://api.telegram.org/bot${token}/sendMessage`,
      { chat_id: chatId, text },
      { timeout: 5000 }
    );
    return true;
  } catch (err: any) {
    console.error('⚠️ [Telegram] Failed to send alert:', err.response?.data || err.message);
    return false;
  }
}
