import { callOpenRouter, ChatMessage } from '../clients/openrouter.js';
import { sendTextMessage, sendAdminAlert, sendTypingIndicator, sendDocumentMessage, sendImageMessage } from '../clients/gowa.js';
import { config } from '../config.js';
import {
  getSession,
  saveSession,
  updateSessionStatus,
  getOrCreateCustomerProfile,
  BotSession,
} from '../services/sessionService.js';
import {
  getPropertyInfo,
  listAvailableUnits,
  getUnitByIdOrName,
  calculateQuote,
  createBooking,
  BookingRecord,
} from '../services/bookingService.js';
import { generateInvoicePdf } from '../services/invoicePdfService.js';
import { buildSystemPrompt } from './prompt.js';
import { hotelTools } from './tools.js';

export function sanitizeHotelReply(raw: string): string {
  const cleaned = raw
    .replace(/\u2014|\u2013/g, '-') // Strip em-dash & en-dash per PRD & humanizer rule
    .replace(/^\([^)\n]*(?:otomatis\s+terhapus|otomatis\s+batal)[^)\n]*\)\s*$/gim, '') // Strip hallucinated expiry/deletion disclaimers
    .replace(/^#{1,6}\s+(.+)$/gm, (_m, heading) => `*${heading.replace(/\*/g, '').trim()}*`)
    .replace(/^\s*\*\s+/gm, '• ') // Convert Markdown asterisk bullets to dot bullets
    .replace(/\*\*([^*\n]+)\*\*/g, '*$1*') // Convert Markdown **bold** to WhatsApp *bold*
    .replace(/\*{2,}/g, '*'); // Collapse any leftover multi-asterisks

  // Fix lines with unbalanced asterisks (e.g., nested bold) so WhatsApp never renders literal '*'
  return cleaned
    .split('\n')
    .map((line) => {
      const starCount = (line.match(/\*/g) || []).length;
      if (starCount % 2 !== 0) {
        return line.replace(/\*/g, '');
      }
      return line;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function enforceInvoiceClaimAccuracy(reply: string, pdfSent: boolean): string {
  if (pdfSent) return reply;
  return reply
    .replace(/(PDF\s+)?invoice(\s+resmi)?\s+(sudah|telah)\s+(kami\s+)?(kirim|terkirim)[^.!?\n]*[.!?]?/gi, 'Invoice PDF sedang diproses oleh tim kami.')
    .trim();
}

export async function handleIncomingMessage(
  phoneWa: string,
  chatId: string,
  senderName: string,
  messageText: string
): Promise<void> {
  let session = await getSession(phoneWa);
  if (!session) {
    session = {
      phone_wa: phoneWa,
      chat_id: chatId,
      guest_name: senderName !== 'Guest' ? senderName : null,
      status: 'active',
      messages: [],
      metadata: {},
      last_interaction_at: new Date().toISOString(),
    };
  } else {
    session.chat_id = chatId;
    if (senderName !== 'Guest' && !session.guest_name) {
      session.guest_name = senderName;
    }
  }

  if (session.status === 'handoff') {
    console.log(`🤫 [Agent] Session for ${phoneWa} is in human handoff. Skipping AI reply.`);
    return;
  }

  const profile = await getOrCreateCustomerProfile(phoneWa, senderName !== 'Guest' ? senderName : undefined);

  await sendTypingIndicator(chatId);

  const systemPrompt = buildSystemPrompt(profile);
  const history = session.messages.slice(-16);
  const llmMessages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    ...history,
    { role: 'user', content: messageText },
  ];

  let finalReply = '';
  let pdfSentInTurn = false;
  let lastBooking: BookingRecord | null = null;

  for (let round = 0; round < 5; round++) {
    const assistantMsg = await callOpenRouter(llmMessages, hotelTools);
    if (!assistantMsg) break;

    llmMessages.push(assistantMsg);

    if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
      finalReply = assistantMsg.content || '';
      break;
    }

    for (const tc of assistantMsg.tool_calls) {
      const fnName = tc.function?.name;
      let args: any = {};
      try {
        args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {}

      let toolOutput: any = {};

      if (fnName === 'get_property_info') {
        toolOutput = getPropertyInfo();
      } else if (fnName === 'list_available_units') {
        toolOutput = listAvailableUnits(
          Number(args.min_guests || 1),
          args.check_in,
          args.check_out
        );
      } else if (fnName === 'calculate_quote') {
        toolOutput = calculateQuote(
          String(args.unit_id || ''),
          String(args.check_in || ''),
          String(args.check_out || '')
        );
      } else if (fnName === 'create_booking') {
        try {
          const created = createBooking({
            unit_id: String(args.unit_id || ''),
            guest_name: String(args.guest_name || senderName || 'Tamu'),
            guest_phone: phoneWa,
            check_in: String(args.check_in || ''),
            check_out: String(args.check_out || ''),
            guests: Number(args.guests || 1),
            notes: args.notes ? String(args.notes) : '',
          });
          lastBooking = created;
          await getOrCreateCustomerProfile(phoneWa, created.guest_name);

          try {
            const pdfBuffer = await generateInvoicePdf(created);
            const base64Pdf = pdfBuffer.toString('base64');
            const pdfFilename = `${created.code}_Invoice_${config.BUSINESS_NAME.replace(/\s+/g, '_')}.pdf`;
            pdfSentInTurn = await sendDocumentMessage(
              chatId,
              base64Pdf,
              pdfFilename,
              `Invoice Direct Booking ${created.code} - ${created.unit_name}`
            );
          } catch (pdfErr: any) {
            console.error(`❌ [Agent] Failed to generate/send PDF invoice for ${created.code}:`, pdfErr.message);
          }

          sendAdminAlert(
            `🏡 *[BOOKING BARU - MENUNGGU DP]*\n\n` +
              `📌 *Kode:* \`${created.code}\`\n` +
              `📄 *Invoice:* \`${created.invoice_number}\`\n` +
              `🏡 *Unit:* ${created.unit_name}\n` +
              `👤 *Tamu:* ${created.guest_name} (+${phoneWa}, ${created.guests} orang)\n` +
              `📅 *Inap:* ${created.check_in} s/d ${created.check_out} (${created.nights} malam)\n` +
              `💵 *Total Direct:* Rp ${created.total_direct.toLocaleString('id-ID')} (Hemat OTA Rp ${created.total_savings.toLocaleString('id-ID')})\n` +
              `💳 *DP ${config.DP_PERCENTAGE}%:* Rp ${created.dp_amount.toLocaleString('id-ID')}\n` +
              `💰 *Sisa Check-in:* Rp ${created.remaining_amount.toLocaleString('id-ID')}\n` +
              (created.notes ? `📝 *Catatan:* ${created.notes}\n` : '') +
              `\n👉 *AKSI ADMIN (Tap untuk Salin):*\n` +
              `• Konfirmasi DP lunas:\n` +
              `\`#lunas ${created.code}\`\n\n` +
              `• Batalkan reservasi:\n` +
              `\`#batal ${created.code}\`\n\n` +
              `ℹ️ _Ketik \`/help\` untuk panduan admin._`
          ).catch(() => {});

          toolOutput = {
            success: true,
            code: created.code,
            invoiceNumber: created.invoice_number,
            unitName: created.unit_name,
            checkIn: created.check_in,
            checkOut: created.check_out,
            nights: created.nights,
            totalDirect: created.total_direct,
            dpAmount: created.dp_amount,
            remainingAmount: created.remaining_amount,
            bankName: config.BANK_NAME,
            bankAccountNumber: config.BANK_ACCOUNT_NUMBER,
            bankAccountName: config.BANK_ACCOUNT_NAME,
            pdfInvoiceSent: pdfSentInTurn,
          };
        } catch (err: any) {
          toolOutput = { success: false, error: err.message };
        }
      } else if (fnName === 'send_unit_photos') {
        const targetQuery = args.unit_id ? String(args.unit_id).trim() : '';
        const sendAll = Boolean(args.send_all);
        const matched = targetQuery ? getUnitByIdOrName(targetQuery) : null;
        const available = listAvailableUnits(1).units;
        const targets = matched
          ? [matched]
          : sendAll
            ? available
            : available.slice(0, 1);
        const unitsSent: string[] = [];

        for (const u of targets) {
          if (!u.image_url) continue;
          const caption =
            `*${u.name}* (${u.capacity_label}, ${u.area})\n` +
            `Tarif: Rp ${u.direct_rate.toLocaleString('id-ID')}/malam\n` +
            `${u.tagline}`;
          const ok = await sendImageMessage(chatId, u.image_url, caption);
          if (ok) unitsSent.push(u.name);
        }
        toolOutput = {
          success: unitsSent.length > 0,
          sentCount: unitsSent.length,
          unitsSent,
        };
      } else if (fnName === 'request_human_handoff') {
        const reason = String(args.reason || 'Permintaan eskalasi tamu');
        await updateSessionStatus(phoneWa, 'handoff', {
          metadata: { ...session.metadata, handoff_reason: reason },
        });
        sendAdminAlert(
          `🚨 *[BUTUH RESEPSIONIS - HANDOFF]*\n\n` +
            `👤 *Tamu:* ${session.guest_name || senderName} (+${phoneWa})\n` +
            `💬 *Pesan:* "${messageText}"\n` +
            `📌 *Alasan:* ${reason}\n\n` +
            `AI dijeda 12 jam untuk nomor ini. Balas chat tamu langsung, atau ketik \`#bot\` untuk mengaktifkan AI kembali.`
        ).catch(() => {});
        toolOutput = { success: true, handoff: true };
      }

      llmMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: fnName,
        content: JSON.stringify(toolOutput),
      });
    }
  }

  if (finalReply) {
    finalReply = sanitizeHotelReply(finalReply);
    if (lastBooking || /invoice/i.test(finalReply)) {
      finalReply = enforceInvoiceClaimAccuracy(finalReply, pdfSentInTurn);
    }
    await sendTextMessage(chatId, finalReply);
  }

  const updatedHistory = llmMessages.filter((m) => m.role !== 'system').slice(-20);
  const refreshed = await getSession(phoneWa);
  const nextSession: BotSession = {
    phone_wa: phoneWa,
    chat_id: chatId,
    guest_name: lastBooking?.guest_name || session.guest_name,
    status: refreshed?.status || session.status,
    messages: updatedHistory,
    metadata: refreshed?.metadata || session.metadata,
    last_interaction_at: new Date().toISOString(),
  };
  await saveSession(nextSession);
}
