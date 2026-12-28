import { config } from '../config.js';
import { sendTelegramAlert } from '../clients/telegram.js';

type MessageHandler = (phoneWa: string, chatId: string, senderName: string, combinedText: string) => Promise<void>;

interface PendingQueueItem {
  chatId: string;
  senderName: string;
  messages: string[];
  timer: NodeJS.Timeout;
}

const queue = new Map<string, PendingQueueItem>();

export function debounceMessage(
  phoneWa: string,
  chatId: string,
  senderName: string,
  messageText: string,
  onDebounced: MessageHandler
): void {
  const existing = queue.get(phoneWa);
  const trimmed = messageText.trim();
  const isShortGreeting = /^(halo|hai|hi|hey|helo|pagi|siang|sore|malam|assalamualaikum|ass|tes|test|ping)$/i.test(trimmed);

  const configuredDebounce = config.DEBOUNCE_MS || 500;
  const timeoutMs = (!existing && isShortGreeting) ? 250 : configuredDebounce;

  if (existing) {
    clearTimeout(existing.timer);
    existing.messages.push(messageText);
    existing.timer = setTimeout(async () => {
      const combined = existing.messages.join('\n');
      queue.delete(phoneWa);
      try {
        await onDebounced(phoneWa, existing.chatId, existing.senderName, combined);
      } catch (err: any) {
        console.error(`❌ [Debouncer] Error processing queued messages for ${phoneWa}:`, err.message);
        sendTelegramAlert('debouncer', `🚨 Error memproses pesan dari +${phoneWa}: ${err.message}`).catch(() => {});
      }
    }, configuredDebounce);
  } else {
    const item: PendingQueueItem = {
      chatId,
      senderName,
      messages: [messageText],
      timer: setTimeout(async () => {
        const combined = item.messages.join('\n');
        queue.delete(phoneWa);
        try {
          await onDebounced(phoneWa, item.chatId, item.senderName, combined);
        } catch (err: any) {
          console.error(`❌ [Debouncer] Error processing queued messages for ${phoneWa}:`, err.message);
        }
      }, timeoutMs),
    };
    queue.set(phoneWa, item);
  }
}
