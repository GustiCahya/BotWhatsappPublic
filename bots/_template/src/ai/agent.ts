import { callOpenRouter, ChatMessage } from '../clients/openrouter.js';
import { sendTextMessage, sendAdminAlert } from '../clients/openwa.js';
import {
  getSession,
  saveSession,
  updateSessionStatus,
  saveCustomerMemory,
  getCustomerMemories,
  getOrCreateCustomerProfile,
  BotSession,
} from '../services/sessionService.js';
import { buildSystemPrompt } from './prompt.js';
import { BOT_TOOLS } from './tools.js';

/**
 * Detects if the generated reply contains phrases like "I don't know", "not found", etc.
 */
export function isUnknownOrNotFoundReply(text: string): boolean {
  const clean = text.replace(/[’‘`]/g, "'");

  const indonesianPatterns = [
    /\b(?:tidak|belum|tak|kurang)\s+(?:tahu|mengetahui|paham)\b/i,
    /\b(?:tidak|belum|tak|kurang)\s+dapat\s+(?:menemukan|menjawab)\b/i,
    /\b(?:tidak|belum|tak)\s+bisa\s+menemukan\b/i,
    /\b(?:tidak|belum|tak)\s+(?:menemukan|ditemukan)\b/i,
    /\b(?:tidak|belum|tak)\s+tersedia\s+di\s+katalog\b/i,
    /\bdi\s+luar\s+(?:katalog|layanan|jangkauan)\b/i,
  ];

  const englishPatterns = [
    /\b(?:could\s*not|couldn't|cannot|can't|unable\s+to|failed\s+to)\s+find\b/i,
    /\b(?:don't|do\s+not)\s+know\b/i,
    /\b(?:not\s+found|unlisted|unavailable)\s+in\s+(?:our\s+|the\s+)?catalog\b/i,
  ];

  for (const regex of indonesianPatterns) {
    if (regex.test(clean)) return true;
  }
  for (const regex of englishPatterns) {
    if (regex.test(clean)) return true;
  }

  return false;
}

export async function handleIncomingMessage(
  phoneWa: string,
  chatId: string,
  senderName: string,
  incomingText: string
): Promise<void> {
  console.log(`💬 [Agent] Received message from ${senderName} (+${phoneWa}): "${incomingText.replace(/\n/g, ' ')}"`);

  // 1. Retrieve or Initialize Session
  let session = await getSession(phoneWa);
  if (!session) {
    session = {
      phone_wa: phoneWa,
      chat_id: chatId,
      guest_name: senderName,
      status: 'active',
      messages: [],
      metadata: {},
      last_interaction_at: new Date().toISOString(),
    };
  }

  // 2. Check if Session is in Human Hand-off mode
  if (session.status === 'handoff') {
    if (/^(#bot|#selesai|#done|mulai bot|aktifkan bot)$/i.test(incomingText.trim())) {
      session.status = 'active';
      session.messages = [];
      session.metadata = {};
      await saveSession(session);
      const isIndonesian = phoneWa.startsWith('62') || /mulai|selesai|aktifkan/i.test(incomingText);
      await sendTextMessage(
        chatId,
        isIndonesian
          ? '🤖 Asisten AI telah aktif kembali. Ada yang bisa kami bantu? 😊'
          : '🤖 AI Assistant is active again. How can we help you today? 😊'
      );
      return;
    }
    console.log(`🤫 [Agent] Session for +${phoneWa} is in handoff mode. Bot staying silent.`);
    session.messages.push({ role: 'user', content: incomingText });
    await saveSession(session);
    return;
  }

  // 3. Retrieve Customer Profile & SQLite Memories ("Jiwa & Memori")
  const profile = await getOrCreateCustomerProfile(phoneWa, senderName);
  const memories = await getCustomerMemories(phoneWa);

  // 4. Build Messages Payload
  const systemPrompt = buildSystemPrompt(profile, memories);
  const messagesForAI: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    ...session.messages.slice(-10), // sliding window of 10 recent messages
    { role: 'user', content: incomingText },
  ];

  // 5. Run Agent Tool Loop
  let assistantMsg: ChatMessage;
  try {
    assistantMsg = await callOpenRouter(messagesForAI, BOT_TOOLS);
  } catch (err: any) {
    console.error(`❌ [Agent] OpenRouter call failed for +${phoneWa}:`, err.message);
    return;
  }

  let loopCount = 0;
  const maxLoops = 3;
  let shouldStaySilentAndHandoff = false;
  let handoffReason = 'Pelanggan dialihkan ke admin manusia';

  while (assistantMsg.tool_calls && assistantMsg.tool_calls.length > 0 && loopCount < maxLoops) {
    loopCount++;
    messagesForAI.push(assistantMsg);

    for (const toolCall of assistantMsg.tool_calls) {
      const funcName = toolCall.function.name;
      let args: any = {};
      try {
        args = JSON.parse(toolCall.function.arguments);
      } catch (e) {
        args = {};
      }

      console.log(`🛠️ [Agent] Executing tool "${funcName}" with args:`, JSON.stringify(args));
      let toolOutput: any = { success: true };

      if (funcName === 'save_customer_memory') {
        if (args.key && args.value) {
          await saveCustomerMemory(phoneWa, args.key, args.value);
          toolOutput = { success: true, message: `Memory saved: ${args.key} = ${args.value}` };
        }
      } else if (funcName === 'transfer_to_human_agent') {
        shouldStaySilentAndHandoff = true;
        handoffReason = args.reason || handoffReason;
        toolOutput = {
          success: true,
          status: 'handoff_initiated',
          instruction: 'SILENCE: Bot must stay silent. Do not send excuses to the guest.',
        };
      }

      messagesForAI.push({
        role: 'tool',
        name: funcName,
        tool_call_id: toolCall.id,
        content: JSON.stringify(toolOutput),
      });
    }

    if (shouldStaySilentAndHandoff) {
      break;
    }

    assistantMsg = await callOpenRouter(messagesForAI, BOT_TOOLS);
  }

  // 6. POLICY: Handle Silence on Handoff
  if (shouldStaySilentAndHandoff) {
    console.log(`🤫 [Agent] Handoff triggered for +${phoneWa} (${handoffReason}). Bot staying silent.`);
    await updateSessionStatus(phoneWa, 'handoff', { metadata: { handoff_reason: handoffReason } });
    session.status = 'handoff';

    await sendAdminAlert(
      `🔔 *HUMAN HAND-OFF (BOT DIAM / MEMBUTUHKAN ADMIN)*\n\n` +
      `👤 *Nama Tamu:* ${senderName}\n` +
      `📱 *WhatsApp:* +${phoneWa}\n` +
      `💬 *Pesan Tamu:*\n"${incomingText}"\n\n` +
      `❓ *Alasan:* ${handoffReason}\n\n` +
      `🤫 *Status Bot:* Diam (tidak membalas tamu). Silakan tim admin langsung balas di WhatsApp!\n` +
      `💡 *Siklus:* Otomatis aktif kembali setelah 12 jam tanpa chat baru.`
    );

    session.messages.push({ role: 'user', content: incomingText });
    await saveSession(session);
    return;
  }

  const rawReply = assistantMsg.content?.trim();
  if (rawReply) {
    // If AI emitted an unknown/not-found reply, suppress and handoff silently
    if (isUnknownOrNotFoundReply(rawReply)) {
      console.log(`🤫 [Agent] Unknown reply detected for +${phoneWa}. Suppressing reply and alerting admin.`);
      const reason = 'Pertanyaan di luar cakupan bot';
      await updateSessionStatus(phoneWa, 'handoff', { metadata: { handoff_reason: reason } });
      session.status = 'handoff';

      await sendAdminAlert(
        `🔔 *HUMAN HAND-OFF (BOT DIAM / INFO TIDAK DITEMUKAN)*\n\n` +
        `👤 *Nama Tamu:* ${senderName}\n` +
        `📱 *WhatsApp:* +${phoneWa}\n` +
        `💬 *Pesan Tamu:*\n"${incomingText}"\n\n` +
        `❓ *Alasan:* ${reason}\n\n` +
        `🤫 *Status Bot:* Diam (tidak membalas tamu). Silakan tim admin langsung balas di WhatsApp!`
      );

      session.messages.push({ role: 'user', content: incomingText });
      await saveSession(session);
      return;
    }

    // Send final reply to guest
    await sendTextMessage(chatId, rawReply);

    // Save session messages
    session.messages.push({ role: 'user', content: incomingText });
    session.messages.push({ role: 'assistant', content: rawReply });
    if (session.messages.length > 20) {
      session.messages = session.messages.slice(-20);
    }
    await saveSession(session);
  }
}
