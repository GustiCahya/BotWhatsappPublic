import { SYSTEM_PROMPT } from './prompt.js';
import { BOT_TOOLS } from './tools.js';
import { callOpenRouter, ChatMessage } from '../clients/openrouter.js';
import { sendTextMessage, sendAdminAlert, sendDocumentMessage, sendTypingIndicator } from '../clients/openwa.js';
import { getSession, saveSession, updateSessionStatus, BotSession } from '../services/sessionService.js';
import { searchRoute, calculateNightSurcharge, fetchActiveRoutes, isAirport } from '../services/routeService.js';
import { createAutoBooking } from '../services/bookingService.js';
import { generateVoucherPdf } from '../services/voucherPdfService.js';
import { DemoBookingRecord } from '../db/sqlite.js';
import { config } from '../config.js';
import { isMenuCommand, isPureGreeting as isStaticGreeting, getWelcomeMenuText, matchStaticMenu } from '../services/staticMenuService.js';

/**
 * Detects if the generated reply contains statements indicating the bot does not know
 * or could not find the route or information.
 */
export function isUnknownOrNotFoundReply(text: string): boolean {
  if (!text) return false;
  const clean = text.replace(/[’‘`]/g, "'");

  // Patterns for Indonesian
  const indonesianPatterns = [
    /\b(?:tidak|belum|tak|kurang)\s+(?:tahu|mengetahui|paham)\b/i,
    /\b(?:tidak|belum|tak|kurang)\s+dapat\s+(?:menemukan|menjawab)\b/i,
    /\b(?:tidak|belum|tak)\s+bisa\s+menemukan\b/i,
    /\b(?:tidak|belum|tak)\s+(?:menemukan|ditemukan)\b/i,
    /\b(?:rute|tarif|harga|jadwal|data)\s+(?:tidak|belum|tak)\s+(?:ditemukan|ada|tersedia|terdaftar)\b/i,
    /\b(?:tidak|belum|tak)\s+tersedia\s+di\s+katalog\b/i,
    /\b(?:tidak|belum|tak)\s+tercantum\s+(?:di|dalam)\s+katalog\b/i,
    /\b(?:tidak|belum|tak)\s+memiliki\s+(?:data|informasi|rute)\b/i,
    /\bdi\s+luar\s+(?:katalog|layanan|jangkauan)\b/i,
    /\bmohon\s+maaf[^\n]*\b(?:tidak\s+menemukan|tidak\s+ada\s+rute|tidak\s+tersedia)\b/i,
  ];

  // Patterns for English
  const englishPatterns = [
    /\b(?:could\s*not|couldn't|cannot|can't|unable\s+to|failed\s+to)\s+find\b/i,
    /\b(?:don't|do\s+not)\s+know\b/i,
    /\b(?:not\s+found|unlisted|unavailable)\s+in\s+(?:our\s+|the\s+)?catalog\b/i,
    /\bno\s+(?:fixed[- ]price\s+)?route\b/i,
    /\broute\s+(?:is\s+)?not\s+found\b/i,
    /\bno\s+record\s+of\b/i,
    /\bdo\s+not\s+have\s+(?:information|data|a\s+route)\b/i,
  ];

  // Patterns for Chinese / Japanese / other languages
  const otherLangPatterns = [
    /(?:找不到|不知道|见不到|查不到|没有找到)/,
    /(?:見つかりません|分かりません|わかりません|存じ上げません)/,
  ];

  for (const regex of indonesianPatterns) {
    if (regex.test(clean)) return true;
  }
  for (const regex of englishPatterns) {
    if (regex.test(clean)) return true;
  }
  for (const regex of otherLangPatterns) {
    if (regex.test(clean)) return true;
  }

  return false;
}

/**
 * Ensures the assistant output is strictly a single response without dual-language translation dividers or redundant boilerplate disclaimers.
 */
export function sanitizeAgentReply(text: string, incomingUserText: string): string {
  let cleaned = text.trim();

  // 1. Remove smoke / puff emoji from car emoji (e.g. "🚗💨" -> "🚗", and stray "💨")
  cleaned = cleaned.replace(/🚗\s*💨/g, '🚗').replace(/💨/g, '');

  // 2. Remove unnecessary boilerplate notes about supported languages (e.g. "*Note*: I can assist in English or Bahasa Indonesia...")
  cleaned = cleaned.replace(/\n*\*?\*?Note\*?\*?:\s*(?:I can assist|I am ready to help|Saya siap membantu|feel free to choose)[^\n]*/gi, '');
  cleaned = cleaned.replace(/\n*\*?\*?Catatan\*?\*?:\s*(?:Saya siap membantu|Saya dapat membantu|Asisten ini bisa)[^\n]*/gi, '');

  // 2. If the response contains a dual-translation divider (e.g. \n---\n or \n***\n)
  const dividerRegex = /\n\s*(?:---|---|\*\*\*|___)\s*\n/;
  if (dividerRegex.test(cleaned)) {
    const parts = cleaned.split(dividerRegex).map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) {
      // Check if user language is predominantly Indonesian
      const isIndonesian =
        /\b(?:halo|hai|pagi|siang|sore|malam|saya|mau|pesan|berapa|harga|mobil|tolong|bisa|terima kasih|ke|dari|jemput|bandara|tamu|jadwal)\b/i.test(incomingUserText);

      if (isIndonesian) {
        // Find part with Indonesian markers
        const idPart = parts.find((p) =>
          /\b(?:halo|harga|mobil|penumpang|bagasi|termasuk|pemesanan|penjemputan|sopir|kendaraan|rute|jadwal)\b/i.test(p)
        );
        if (idPart) return idPart;
      } else {
        // Find part with English or international markers
        const enPart = parts.find((p) =>
          /\b(?:hello|hi|price|vehicle|passenger|passengers|luggage|included|booking|pickup|driver|transfer|route)\b/i.test(p)
        );
        if (enPart) return enPart;
      }

      // Default fallback: return first part
      return parts[0];
    }
  }

  return cleaned;
}

export async function handleIncomingMessage(
  phoneWa: string,
  chatId: string,
  senderName: string,
  incomingText: string
): Promise<void> {
  // Fire instant typing status on WhatsApp for immediate feedback to user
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
    // If user explicitly types '#bot', '#selesai', '#done', etc., release handoff
    if (/^(#bot|#selesai|#done|mulai bot|aktifkan bot)$/i.test(incomingText.trim())) {
      session.status = 'active';
      session.messages = []; // fresh context for new cycle
      session.metadata = {};
      await saveSession(session);
      const isIndonesian = phoneWa.startsWith('62') || /mulai|selesai|aktifkan/i.test(incomingText);
      await sendTextMessage(
        chatId,
        isIndonesian
          ? '🤖 Asisten AI Lombok Transfer telah aktif kembali. Ada yang bisa kami bantu untuk perjalanan baru Anda di Lombok? 😊'
          : '🤖 Lombok Transfer AI Assistant is active again. How can we help you with your travels in Lombok? 😊'
      );
      return;
    }
    console.log(`⏸️ [Agent] Session for +${phoneWa} is in handoff. Skipping AI response to allow human agent to chat.`);
    return;
  }

  // Detect dominant language context (Indonesian vs International/English)
  const isIndonesian =
    phoneWa.startsWith('62') ||
    /\b(?:halo|hai|pagi|siang|sore|malam|pesan|harga|tarif|mobil|jemput|terima|bisa|tolong|rute|jadwal)\b/i.test(incomingText);

  // 3. Static Menu & Greeting Fast Router (Instant 0ms LLM Latency)
  const isMenuReq = isMenuCommand(incomingText);
  const isInitialGreeting = session.messages.length === 0 && isStaticGreeting(incomingText);

  // Case A: User explicitly requests menu ("menu", "help", etc.) OR first greeting in fresh session
  if (isMenuReq || isInitialGreeting) {
    const welcomeMenu = getWelcomeMenuText(isIndonesian);
    console.log(`📋 [StaticMenu] Dispatching instant welcome menu to +${phoneWa}`);
    await sendTextMessage(chatId, welcomeMenu);
    session.messages.push({ role: 'user', content: incomingText });
    session.messages.push({ role: 'assistant', content: welcomeMenu });
    await saveSession(session);
    return;
  }

  // Case B: User selects a static menu option (1, 2, 3, 4, or specific keywords)
  const menuMatch = matchStaticMenu(incomingText, isIndonesian);
  if (menuMatch) {
    console.log(`📋 [StaticMenu] Matched Menu ${menuMatch.menuId} ("${menuMatch.title}") for +${phoneWa}`);

    if (menuMatch.type === 'admin_handoff') {
      // Menu 4: Contact Admin / Handoff
      await updateSessionStatus(phoneWa, 'handoff', { handoff_reason: 'Tamu memilih Menu 4 (Hubungi Admin)' });
      session.status = 'handoff';

      await sendTextMessage(chatId, menuMatch.content);

      await sendAdminAlert(
        `🔔 *PERMINTAAN BANTUAN ADMIN (MENU STATIS #4)*\n\n` +
        `👤 *Nama Tamu:* ${senderName}\n` +
        `📱 *WhatsApp:* +${phoneWa}\n` +
        `💬 *Pesan Tamu:*\n"${incomingText}"\n\n` +
        `🤫 *Status Bot:* Diam (handoff aktif). Silakan balas langsung di WhatsApp!`
      );

      session.messages.push({ role: 'user', content: incomingText });
      session.messages.push({ role: 'assistant', content: menuMatch.content });
      await saveSession(session);
      return;
    }

    // Menus 1, 2, 3: Direct static auto-reply
    await sendTextMessage(chatId, menuMatch.content);
    session.messages.push({ role: 'user', content: incomingText });
    session.messages.push({ role: 'assistant', content: menuMatch.content });
    await saveSession(session);
    return;
  }

  // 4. Assemble Conversation History for AI (Free-form queries & booking flow)
  const messagesForAI: ChatMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...session.messages,
    { role: 'user', content: incomingText },
  ];

  try {
    let assistantMsg = await callOpenRouter(messagesForAI, BOT_TOOLS);

    // 4. Function / Tool Execution Loop
    let turns = 0;
    const maxTurns = 4;
    let lastBookingResult: { success: boolean; bookingCode?: string; verifyUrl?: string; error?: string } | null = null;
    let createdDemoBookingRecord: DemoBookingRecord | null = null;
    let shouldStaySilentAndHandoff = false;
    let handoffReason = '';

    while (assistantMsg.tool_calls && assistantMsg.tool_calls.length > 0 && turns < maxTurns) {
      turns++;
      messagesForAI.push(assistantMsg);

      for (const toolCall of assistantMsg.tool_calls) {
        const fnName = toolCall.function.name;
        let args: any = {};
        try {
          args = JSON.parse(toolCall.function.arguments || '{}');
        } catch {
          args = {};
        }

        console.log(`⚡ [Agent] Executing tool: ${fnName}`, args);
        let toolResultStr = '';

        if (fnName === 'check_route_price') {
          const { exactMatch, closeMatches } = await searchRoute(args.origin || '', args.destination || '');
          if (exactMatch) {
            const pricing = calculateNightSurcharge(exactMatch.base_price, args.pickup_time);
            toolResultStr = JSON.stringify({
              found: true,
              route_id: exactMatch.id,
              route_name: exactMatch.name,
              origin: exactMatch.origin,
              destination: exactMatch.destination,
              base_price_idr: exactMatch.base_price,
              estimated_duration_min: exactMatch.estimated_duration_min,
              vehicle_type: exactMatch.notes || 'Sedan / MPV (1-4 pax)',
              night_surcharge_applicable: pricing.isNight,
              night_surcharge_amount_idr: pricing.surchargeAmount,
              final_total_price_idr: pricing.finalPrice,
              pricing_note: pricing.note || 'Fixed price per vehicle, all-inclusive',
            });
          } else if (closeMatches.length > 0) {
            toolResultStr = JSON.stringify({
              found: false,
              message: 'Exact route not found, but closest options available:',
              options: closeMatches.map((r) => ({
                route_id: r.id,
                name: r.name,
                base_price_idr: r.base_price,
                duration_min: r.estimated_duration_min,
              })),
            });
          } else {
            shouldStaySilentAndHandoff = true;
            handoffReason = `Rute tidak terdaftar di katalog: "${args.origin || ''}" ke "${args.destination || ''}"`;
            toolResultStr = JSON.stringify({
              found: false,
              handoff_required: true,
              message: 'Route not found in catalog. Silence mode activated for human takeover.',
            });
          }
        } else if (fnName === 'list_popular_routes') {
          const routes = await fetchActiveRoutes();
          const filterAirport = args.filter === 'airport';
          const filtered = filterAirport ? routes.filter((r) => isAirport(r.origin)) : routes.slice(0, 8);

          toolResultStr = JSON.stringify({
            routes: filtered.map((r) => ({
              id: r.id,
              name: r.name,
              price_idr: r.base_price,
              duration_min: r.estimated_duration_min,
              vehicle: r.notes || '1-4 pax per vehicle',
            })),
          });
        } else if (fnName === 'create_booking') {
          try {
            const booking = await createAutoBooking({
              guest_name: args.guest_name,
              phone_wa: phoneWa,
              trip_date: args.trip_date,
              pickup_time: args.pickup_time,
              service_name: `Transfer: ${args.pickup_address} to ${args.dropoff_address}`,
              pickup_address: args.pickup_address,
              dropoff_address: args.dropoff_address,
              route_id: args.route_id,
              price: args.price,
              total_passengers: args.total_passengers || 1,
              total_luggage: args.total_luggage || 0,
              flight_number: args.flight_number,
              notes: args.notes,
              language_pref: args.language_pref,
            });

            lastBookingResult = {
              success: true,
              bookingCode: booking.bookingCode,
              verifyUrl: booking.verifyUrl,
            };
            if (booking.demoRecord) {
              createdDemoBookingRecord = booking.demoRecord;
            }

            if (config.DEMO_MODE) {
              toolResultStr = JSON.stringify({
                success: true,
                booking_code: booking.bookingCode,
                total_price_idr: booking.price,
                status: 'confirmed',
                pdf_voucher_attached: true,
                message: 'Booking successfully confirmed in Demo Mode. An official E-Voucher PDF has been generated and attached directly to this WhatsApp chat. Do NOT include any website links or URLs in your reply.',
              });
            } else {
              toolResultStr = JSON.stringify({
                success: true,
                booking_code: booking.bookingCode,
                verify_url: booking.verifyUrl,
                total_price_idr: booking.price,
                status: 'confirmed',
                message: 'Booking successfully registered in system.',
              });
            }
          } catch (createErr: any) {
            console.error('❌ [Agent] Failed to create booking:', createErr);
            lastBookingResult = {
              success: false,
              error: createErr.message || 'Failed to insert booking record.',
            };
            toolResultStr = JSON.stringify({
              success: false,
              error: createErr.message || 'Failed to insert booking record.',
              instruction: 'CRITICAL: DO NOT claim the booking is confirmed. DO NOT generate or invent a fake booking code. Inform the guest politely that a temporary system error occurred and our human reservations team has been alerted to assist manually.',
            });
          }
        } else if (fnName === 'transfer_to_human_agent') {
          const reason = args.reason || 'Guest requested human support or unlisted query';
          shouldStaySilentAndHandoff = true;
          handoffReason = reason;

          toolResultStr = JSON.stringify({
            status: 'transferred',
            message: 'Human agent alerted. Bot will remain silent.',
          });
        } else {
          toolResultStr = JSON.stringify({ error: `Unknown tool ${fnName}` });
        }

        messagesForAI.push({
          role: 'tool',
          name: fnName,
          tool_call_id: toolCall.id,
          content: toolResultStr,
        });
      }

      // If handoff was triggered during tool calls (e.g. unlisted route or transfer_to_human_agent), stop immediately
      if (shouldStaySilentAndHandoff) {
        break;
      }

      // Re-invoke AI with tool execution feedback
      assistantMsg = await callOpenRouter(messagesForAI, BOT_TOOLS);
    }

    // POLICY: If silence and handoff was triggered, do NOT reply to the guest ("Cukup diam aja dan report ke human")
    if (shouldStaySilentAndHandoff) {
      console.log(`🤫 [Agent] Silence policy triggered via tool for +${phoneWa} (${handoffReason}). Bot staying silent; alerting human admin.`);
      await updateSessionStatus(phoneWa, 'handoff', { handoff_reason: handoffReason });
      session.status = 'handoff';

      await sendAdminAlert(
        `🔔 *HUMAN HAND-OFF (BOT DIAM / MEMBUTUHKAN ADMIN)*\n\n` +
        `👤 *Nama Tamu:* ${senderName}\n` +
        `📱 *WhatsApp:* +${phoneWa}\n` +
        `💬 *Pesan Tamu:*\n"${incomingText}"\n\n` +
        `❓ *Alasan:* ${handoffReason}\n\n` +
        `🤫 *Status Bot:* Diam (tidak membalas tamu). Silakan tim admin langsung balas di WhatsApp!\n` +
        `💡 *Siklus Bot:* Bot akan jeda selama Anda mengobrol, dan otomatis aktif kembali setelah 12 jam tanpa pesan baru (atau ketik #bot / #selesai untuk mengaktifkan seketika).`
      );

      session.messages.push({ role: 'user', content: incomingText });
      await saveSession(session);
      return;
    }

    const rawReply = assistantMsg.content?.trim();
    if (rawReply) {
      let replyText = sanitizeAgentReply(rawReply, incomingText);

      // POLICY: If AI generated a reply saying "don't know" or "not found", suppress and handoff silently
      if (isUnknownOrNotFoundReply(replyText)) {
        console.log(`🤫 [Agent] Bot generated unknown/not-found reply for +${phoneWa}. Suppressing reply and alerting admin.`);
        const reason = 'Bot mendeteksi jawaban tidak tahu / rute tidak ditemukan';
        await updateSessionStatus(phoneWa, 'handoff', { handoff_reason: reason });
        session.status = 'handoff';

        await sendAdminAlert(
          `🔔 *HUMAN HAND-OFF (BOT DIAM / INFO TIDAK DITEMUKAN)*\n\n` +
          `👤 *Nama Tamu:* ${senderName}\n` +
          `📱 *WhatsApp:* +${phoneWa}\n` +
          `💬 *Pesan Tamu:*\n"${incomingText}"\n\n` +
          `❓ *Alasan:* ${reason}\n\n` +
          `🤫 *Status Bot:* Diam (tidak membalas tamu). Silakan tim admin langsung balas di WhatsApp!\n` +
          `💡 *Siklus Bot:* Bot akan jeda selama Anda mengobrol, dan otomatis aktif kembali setelah 12 jam tanpa pesan baru (atau ketik #bot / #selesai untuk mengaktifkan seketika).`
        );

        session.messages.push({ role: 'user', content: incomingText });
        await saveSession(session);
        return;
      }

      // CRITICAL BOOKING CONSISTENCY SAFEGUARDS:
      if (lastBookingResult) {
        if (!lastBookingResult.success) {
          // If booking creation failed, prevent AI from hallucinating a confirmation or fake verification link
          if (/verify\/LT-|booking confirmed|pemesanan berhasil|kode booking/i.test(replyText)) {
            console.warn('⚠️ [Agent] AI hallucinated booking confirmation despite tool failure! Overriding with safe notification.');
            const isIndonesian =
              phoneWa.startsWith('62') ||
              /\b(?:halo|hai|pagi|siang|malam|pesan|harga|tolong|bisa|mobil|jemput|terima)\b/i.test(incomingText);
            replyText = isIndonesian
              ? 'Mohon maaf, sistem kami mengalami kendala teknis saat memproses pemesanan Anda secara otomatis. Kami telah meneruskan detail pemesanan Anda langsung ke tim admin Lombok Transfer yang akan segera menghubungi Anda melalui WhatsApp untuk konfirmasi manual. Terima kasih atas kesabarannya! 🙏'
              : 'We apologize, our system encountered a technical issue while processing your booking automatically. We have forwarded your reservation details directly to the Lombok Transfer reservations team, and they will contact you here on WhatsApp shortly to confirm. Thank you for your patience! 🙏';
          }
        } else if (lastBookingResult.bookingCode) {
          // Ensure that the booking code in the reply strictly matches the real database booking code
          const realCode = lastBookingResult.bookingCode;
          replyText = replyText.replace(/LT-(?:DEMO-|\d{4}-)[a-zA-Z0-9_-]+/gi, realCode);

          if (config.DEMO_MODE) {
            // Strip any website URLs or verification links generated by AI in demo mode
            replyText = replyText.replace(/https?:\/\/[^\s)\]]+/gi, '').replace(/\n{3,}/g, '\n\n').trim();
          } else if (lastBookingResult.verifyUrl) {
            const realUrl = lastBookingResult.verifyUrl;
            replyText = replyText.replace(/https?:\/\/lomboktransfer\.com\/verify\/[^\s)\]]+/gi, realUrl);
          }
        }
      }

      // 5. Send message back to user via OpenWA
      await sendTextMessage(chatId, replyText);

      // If demo booking was created, dispatch the official PDF E-Voucher attachment
      if (createdDemoBookingRecord) {
        try {
          console.log(`📄 [Agent] Generating & sending PDF voucher for demo booking: ${createdDemoBookingRecord.booking_code}`);
          const pdfBuffer = await generateVoucherPdf(createdDemoBookingRecord);
          const base64Pdf = pdfBuffer.toString('base64');
          const filename = `E-Voucher_${createdDemoBookingRecord.booking_code}.pdf`;
          const caption = `📄 *E-Voucher Booking Lombok Transfer (Demo)*\nKode Booking: *${createdDemoBookingRecord.booking_code}*`;
          await sendDocumentMessage(chatId, base64Pdf, filename, caption);
          console.log(`✅ [Agent] PDF voucher successfully dispatched to ${chatId}`);
        } catch (pdfErr: any) {
          console.error(`❌ [Agent] Failed to generate/send PDF voucher:`, pdfErr.message);
        }
      }

      // 6. Update and persist session
      session.messages.push({ role: 'user', content: incomingText });
      session.messages.push({ role: 'assistant', content: replyText });
      await saveSession(session);
    }
  } catch (err: any) {
    console.error(`❌ [Agent] Processing error for +${phoneWa}:`, err.message);

    // Fallback message to guest in user's context language (no dual translation)
    const isIndonesian =
      phoneWa.startsWith('62') ||
      /\b(?:halo|hai|pagi|siang|malam|pesan|harga|tolong|bisa|mobil|jemput|terima)\b/i.test(incomingText);

    const fallbackText = isIndonesian
      ? 'Mohon maaf, sistem kami sedang mengalami kendala sesaat. Tim admin Lombok Transfer telah kami hubungi dan akan segera membalas chat Anda secara langsung. Terima kasih atas kesabarannya! 🙏'
      : 'We apologize, our system experienced a momentary delay. Our team has been notified and will reply to you directly very soon. Thank you for your patience! 🙏';

    await sendTextMessage(chatId, fallbackText);
    await updateSessionStatus(phoneWa, 'handoff', { handoff_reason: 'AI service outage error' });
    await sendAdminAlert(`⚠️ *SISTEM BOT ERROR*\nNomor tamu: +${phoneWa}\nError: ${err.message}`);
  }
}

