import { callOpenRouter, ChatMessage } from '../clients/openrouter.js';
import { sendTextMessage, sendAdminAlert, sendTypingIndicator, sendDocumentMessage } from '../clients/gowa.js';
import { config } from '../config.js';
import {
  getSession,
  saveSession,
  updateSessionStatus,
  saveCustomerMemory,
  getCustomerMemories,
  getOrCreateCustomerProfile,
  BotSession,
} from '../services/sessionService.js';
import {
  getAvailableSlots,
  createAppointment,
  cancelAppointment,
  rescheduleAppointment,
  confirmPayment,
  getAdminHelpText,
  getActiveBookingsSummary,
  getAppointmentByCodeOrPhone,
} from '../services/appointmentService.js';
import { generateInvoicePdf } from '../services/invoicePdfService.js';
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

/**
 * Enforces that the bot never claims an invoice was sent if the PDF was not actually delivered.
 */
export function enforceInvoiceClaimAccuracy(text: string, pdfSent: boolean): string {
  const mentionsInvoiceSent = /\b(?:invoice|invois)\b.*\b(?:terkirim|dikirim|di atas|di chat)\b/i.test(text);
  if (mentionsInvoiceSent && !pdfSent) {
    return text.replace(
      /(?:📄\s*)?(?:\*?Invoice resmi\*?|Invoice|invoice)\s+(?:sudah|telah|telah kami|sudah kami)?\s*(?:terkirim|dikirim|dikirimkan|kirimkan)(?:\s+(?:di\s+chat\s+ini|di\s+atas|ke\s+chat\s+ini))?(?:\s+ya\s+kak)?\.?/gi,
      '📄 *Invoice resmi* sedang disiapkan oleh sistem dan akan segera kami kirimkan ke chat ini ya kak.'
    );
  }
  return text;
}

/**
 * Clean and sanitize reply to ensure anti-slop standards:
 * No smoke emojis, no robotic boilerplate disclaimers.
 */
export function sanitizeClinicReply(text: string): string {
  let cleaned = text.trim();
  cleaned = cleaned.replace(/🚗\s*💨/g, '🚗').replace(/💨/g, '');
  cleaned = cleaned.replace(/\n*\*?\*?Note\*?\*?:\s*[^\n]*/gi, '');
  cleaned = cleaned.replace(/\n*\*?\*?Catatan\*?\*?:\s*[^\n]*/gi, '');
  return cleaned;
}

export async function handleIncomingMessage(
  phoneWa: string,
  chatId: string,
  senderName: string,
  incomingText: string
): Promise<void> {
  // Fire instant typing status on WhatsApp for immediate feedback
  sendTypingIndicator(chatId);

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
      await sendTextMessage(
        chatId,
        '🌸 Asisten AI Klinik Cantik Sehat telah aktif kembali. Ada yang bisa kami bantu kak? ✨'
      );
      return;
    }
    console.log(`🤫 [Agent] Session for +${phoneWa} is in handoff mode. Bot staying silent.`);
    session.messages.push({ role: 'user', content: incomingText });
    await saveSession(session);
    return;
  }

  // 2b. Check Admin Commands (/help, #lunas, #batal, #jadwal)
  const trimmed = incomingText.trim();

  // Admin /help
  if (/^[\/#]?(?:help|bantuan)$/i.test(trimmed)) {
    const helpText = getAdminHelpText();
    await sendTextMessage(chatId, helpText);
    return;
  }

  // Admin #jadwal or #cek
  if (/^[\/#]?(?:jadwal|cek|antrean|antrian)/i.test(trimmed)) {
    const summary = getActiveBookingsSummary();
    await sendTextMessage(chatId, summary);
    return;
  }

  // Admin #lunas or #konfirmasi
  const lunasMatch = trimmed.match(/^#(?:lunas|konfirmasi)\s+([a-zA-Z0-9\-_/]+)/i);
  if (lunasMatch) {
    const code = lunasMatch[1];
    const confirmRes = await confirmPayment(code);
    await sendTextMessage(chatId, confirmRes.message);
    return;
  }

  // Admin #batal or #cancel
  const batalMatch = trimmed.match(/^#(?:batal|cancel)\s+([a-zA-Z0-9\-_/]+)/i);
  if (batalMatch) {
    const code = batalMatch[1];
    const cancelRes = await cancelAppointment(phoneWa, code);
    await sendTextMessage(chatId, cancelRes.message);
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
  let handoffReason = 'Pasien dialihkan ke admin klinik';
  let createdAppointmentInTurn: any = null;
  let invoicePdfSentInTurn = false;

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

      if (funcName === 'check_available_slots') {
        const slotRes = getAvailableSlots(args.date || 'besok');
        if (slotRes.allPassedToday && slotRes.nextAvailableSlots) {
          toolOutput = {
            success: true,
            date: slotRes.resolvedDate,
            available_slots: [],
            total_available: 0,
            all_passed_today: true,
            current_time_wita: slotRes.currentWitaTime,
            next_date: slotRes.nextAvailableDate,
            next_available_slots: slotRes.nextAvailableSlots,
            instruction: `Seluruh slot treatment untuk hari ini (${slotRes.resolvedDate}) sudah lewat atau selesai karena sekarang sudah jam ${slotRes.currentWitaTime} WITA. Sampaikan hal ini dengan ramah dan langsung tawarkan jadwal besok (${slotRes.nextAvailableDate}) yang masih tersedia di jam: ${slotRes.nextAvailableSlots.join(', ')} WITA. Contoh: "Halo kak! Untuk hari ini seluruh jadwal facial sudah selesai (sekarang pukul ${slotRes.currentWitaTime} WITA). Untuk besok tersedia slot jam ${slotRes.nextAvailableSlots.join(', ')} WITA. Mau jam berapa kak? ✨"`,
          };
        } else {
          toolOutput = {
            success: true,
            date: slotRes.resolvedDate,
            available_slots: slotRes.slots,
            total_available: slotRes.slots.length,
            current_time_wita: slotRes.currentWitaTime,
            instruction:
              slotRes.slots.length > 0
                ? `Tawarkan slot jam yang tersedia ini secara ramah kepada pasien (contoh: "Halo kak! Untuk ${args.date || 'besok'} ada slot facial jam ${slotRes.slots.join(', ')} WITA. Mau jam berapa kak? ✨").`
                : `Maaf kak, seluruh slot facial untuk tanggal ${slotRes.resolvedDate} sudah penuh. Tawarkan tanggal berikutnya (misal besok atau lusa).`,
          };
        }
      } else if (funcName === 'book_appointment') {
        try {
          const res = await createAppointment({
            patient_name: args.patient_name || senderName,
            phone_wa: phoneWa,
            treatment_name: args.treatment_name || 'Facial Treatment All-in-One',
            appointment_date: args.appointment_date,
            appointment_time: args.appointment_time,
            notes: args.notes,
          });

          createdAppointmentInTurn = res.record;

          // 1. Generate and Send Invoice PDF to WhatsApp Patient
          let pdfSent = false;
          try {
            const pdfBuffer = await generateInvoicePdf(res.record);
            const base64Pdf = pdfBuffer.toString('base64');
            const pdfFilename = `${res.bookingCode}_Invoice_KCS.pdf`;
            pdfSent = await sendDocumentMessage(
              chatId,
              base64Pdf,
              pdfFilename,
              `📄 Invoice Resmi Reservasi - ${res.bookingCode}`,
              'application/pdf'
            );
          } catch (pdfErr: any) {
            console.error('❌ Failed to generate/send invoice PDF:', pdfErr.message);
          }
          invoicePdfSentInTurn = pdfSent;

          toolOutput = {
            success: true,
            booking_code: res.bookingCode,
            invoice_number: res.invoiceNumber,
            patient_name: res.patientName,
            treatment: res.treatmentName,
            date: res.appointmentDate,
            time: res.appointmentTime,
            total_price: res.price,
            dp_amount: res.dpAmount,
            remaining_amount: res.remainingAmount,
            expires_at: res.expiresAt,
            pdf_sent: pdfSent,
            payment_bank: config.BANK_NAME,
            payment_account: config.BANK_ACCOUNT_NUMBER,
            payment_name: config.BANK_ACCOUNT_NAME,
            instruction:
              `Sampaikan secara ramah kepada kak ${res.patientName} bahwa slot jam ${res.appointmentTime} WITA (${res.appointmentDate}) telah diamankan sementara selama ${config.PAYMENT_WINDOW_MINUTES} menit. ` +
              (pdfSent
                ? `PENTING: Invoice resmi PDF telah berhasil dikirimkan di chat ini. Sebutkan bahwa file invoice resmi sudah terkirim di chat. `
                : `PERHATIAN: Invoice PDF belum berhasil terkirim. JANGAN katakan invoice sudah terkirim, tapi sampaikan bahwa invoice sedang disiapkan dan akan segera dikirimkan. `) +
              `Informasikan detail transfer DP komitmen sebesar Rp ${res.dpAmount.toLocaleString('id-ID')} ke rekening resmi ${config.BANK_NAME} ${config.BANK_ACCOUNT_NUMBER} a.n ${config.BANK_ACCOUNT_NAME}. ` +
              `Jelaskan batas waktu transfer adalah ${config.PAYMENT_WINDOW_MINUTES} menit agar slot terkunci permanen. ` +
              `Sisa Rp ${res.remainingAmount.toLocaleString('id-ID')} dibayarkan di kasir klinik setelah treatment selesai. ` +
              `Minta pasien mengirimkan foto/screenshot bukti transfer di chat ini ✨`,
          };

          // 2. Alert WhatsApp Admin with Action Guide
          sendAdminAlert(
            `✨ *[BOOKING BARU - MENUNGGU DP]* ✨\n\n` +
            `📌 *Kode Booking:* \`${res.bookingCode}\`\n` +
            `📄 *No. Invoice:* \`${res.invoiceNumber}\`\n` +
            `👤 *Pasien:* ${res.patientName}\n` +
            `📱 *WhatsApp:* +${phoneWa}\n` +
            `💆‍♀️ *Treatment:* ${res.treatmentName}\n` +
            `📅 *Jadwal:* ${res.appointmentDate} jam ${res.appointmentTime} WITA\n` +
            `💵 *Total:* Rp ${res.price.toLocaleString('id-ID')}\n` +
            `💳 *DP Wajib:* Rp ${res.dpAmount.toLocaleString('id-ID')} (${config.BANK_NAME} ${config.BANK_ACCOUNT_NUMBER})\n` +
            `⏳ *Batas Waktu:* ${config.PAYMENT_WINDOW_MINUTES} Menit\n\n` +
            `👉 *AKSI ADMIN (Tap untuk Salin):*\n` +
            `• Konfirmasi DP lunas:\n` +
            `\`#lunas ${res.bookingCode}\`\n\n` +
            `• Batalkan booking:\n` +
            `\`#batal ${res.bookingCode}\`\n\n` +
            `ℹ️ _Ketik \`/help\` untuk panduan lengkap perintah admin._`
          ).catch(() => {});
        } catch (err: any) {
          toolOutput = {
            success: false,
            error: err.message,
            instruction: `Informasikan ke pasien dengan sopan bahwa ${err.message}`,
          };
        }
      } else if (funcName === 'cancel_or_reschedule_appointment') {
        if (args.action === 'cancel') {
          const res = await cancelAppointment(phoneWa, args.booking_code);
          toolOutput = res;
          if (res.success && res.appointment) {
            sendAdminAlert(
              `⚠️ *[PEMBATALAN JADWAL KLINIK]*\n\n` +
              `📌 *Kode Booking:* \`${res.appointment.booking_code}\`\n` +
              `👤 *Pasien:* ${res.appointment.patient_name}\n` +
              `📱 *WhatsApp:* +${phoneWa}\n` +
              `📅 *Jadwal:* ${res.appointment.appointment_date} jam ${res.appointment.appointment_time}\n` +
              `❓ *Alasan:* ${args.reason || 'Dibatalkan oleh pasien'}`
            ).catch(() => {});
          }
        } else {
          const res = await rescheduleAppointment(phoneWa, args.new_date, args.new_time, args.booking_code);
          toolOutput = res;
          if (res.success && res.appointment) {
            sendAdminAlert(
              `🔄 *[RESCHEDULE JADWAL KLINIK]*\n\n` +
              `📌 *Kode Booking:* \`${res.appointment.booking_code}\`\n` +
              `👤 *Pasien:* ${res.appointment.patient_name}\n` +
              `📱 *WhatsApp:* +${phoneWa}\n` +
              `📅 *Jadwal Baru:* ${res.appointment.appointment_date} jam ${res.appointment.appointment_time} WITA`
            ).catch(() => {});
          }
        }
      } else if (funcName === 'save_customer_memory') {
        if (args.key && args.value) {
          await saveCustomerMemory(phoneWa, args.key, args.value);
          toolOutput = { success: true, message: `Memory saved: ${args.key} = ${args.value}` };
        }
      } else if (funcName === 'send_invoice_pdf') {
        try {
          const appointment = getAppointmentByCodeOrPhone(args.booking_code || phoneWa);
          if (appointment) {
            const pdfBuffer = await generateInvoicePdf(appointment);
            const base64Pdf = pdfBuffer.toString('base64');
            const pdfFilename = `${appointment.booking_code}_Invoice_KCS.pdf`;
            const sent = await sendDocumentMessage(
              chatId,
              base64Pdf,
              pdfFilename,
              `📄 Invoice Resmi Reservasi - ${appointment.booking_code}`,
              'application/pdf'
            );
            if (sent) {
              invoicePdfSentInTurn = true;
              createdAppointmentInTurn = appointment;
              toolOutput = {
                success: true,
                pdf_sent: true,
                booking_code: appointment.booking_code,
                instruction: `Informasikan ke kak ${appointment.patient_name} dengan ramah bahwa file Invoice PDF resmi reservasi (${appointment.booking_code}) telah berhasil kami kirimkan di atas ✨.`,
              };
            } else {
              toolOutput = {
                success: false,
                pdf_sent: false,
                instruction: `Sampaikan maaf dengan sopan bahwa pengiriman file invoice sedang ada kendala jaringan sesaat dan admin akan segera mengirimkannya langsung ya kak.`,
              };
            }
          } else {
            toolOutput = {
              success: false,
              pdf_sent: false,
              instruction: `Sampaikan bahwa belum ada data jadwal reservasi aktif atas nomor ini kak. Tawarkan apakah ingin booking jadwal baru.`,
            };
          }
        } catch (err: any) {
          toolOutput = {
            success: false,
            pdf_sent: false,
            error: err.message,
          };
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
      `🔔 *HUMAN HAND-OFF (KLINIK CANTIK SEHAT)*\n\n` +
      `👤 *Nama Pasien:* ${senderName}\n` +
      `📱 *WhatsApp:* +${phoneWa}\n` +
      `💬 *Pesan Pasien:*\n"${incomingText}"\n\n` +
      `❓ *Alasan:* ${handoffReason}\n\n` +
      `🤫 *Status Bot:* Diam (tidak membalas). Silakan admin klinik langsung balas di WhatsApp!`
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
        `🔔 *HUMAN HAND-OFF (INFO TIDAK DITEMUKAN)*\n\n` +
        `👤 *Nama Pasien:* ${senderName}\n` +
        `📱 *WhatsApp:* +${phoneWa}\n` +
        `💬 *Pesan Pasien:*\n"${incomingText}"\n\n` +
        `❓ *Alasan:* ${reason}\n\n` +
        `🤫 *Status Bot:* Diam. Silakan tim admin langsung balas di WhatsApp!`
      );

      session.messages.push({ role: 'user', content: incomingText });
      await saveSession(session);
      return;
    }

    let cleanReply = sanitizeClinicReply(rawReply);

    // CRITICAL ENFORCEMENT: "Pastikan saat bot ngirim ini: *Invoice resmi* sudah terkirim di chat ini. PDF harus dikirim juga"
    const mentionsInvoiceSent = /\b(?:invoice|invois)\b.*\b(?:terkirim|dikirim|di atas|di chat)\b/i.test(cleanReply);

    // 1. If the bot says invoice is sent, or if a booking was created in this turn, GUARANTEE the PDF is sent!
    if ((mentionsInvoiceSent || createdAppointmentInTurn) && !invoicePdfSentInTurn) {
      const targetAppointment = createdAppointmentInTurn || getAppointmentByCodeOrPhone(phoneWa);
      if (targetAppointment) {
        console.log(`⚠️ [Agent] Bot about to reply about invoice, but PDF was not sent yet. Sending invoice PDF now for ${targetAppointment.booking_code}...`);
        try {
          const pdfBuffer = await generateInvoicePdf(targetAppointment);
          const base64Pdf = pdfBuffer.toString('base64');
          const pdfFilename = `${targetAppointment.booking_code}_Invoice_KCS.pdf`;
          invoicePdfSentInTurn = await sendDocumentMessage(
            chatId,
            base64Pdf,
            pdfFilename,
            `📄 Invoice Resmi Reservasi - ${targetAppointment.booking_code}`,
            'application/pdf'
          );
        } catch (err: any) {
          console.error(`❌ [Agent] Emergency PDF dispatch failed:`, err.message);
        }
      }
    }

    // 2. If despite all attempts the PDF could NOT be sent (e.g. gateway down), NEVER falsely claim it is sent:
    cleanReply = enforceInvoiceClaimAccuracy(cleanReply, invoicePdfSentInTurn);

    // Send final reply to guest
    await sendTextMessage(chatId, cleanReply);

    // Save session messages
    session.messages.push({ role: 'user', content: incomingText });
    session.messages.push({ role: 'assistant', content: cleanReply });
    if (session.messages.length > 20) {
      session.messages = session.messages.slice(-20);
    }
    await saveSession(session);
  }
}
