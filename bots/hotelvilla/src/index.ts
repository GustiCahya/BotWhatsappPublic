import Fastify from 'fastify';
import cors from '@fastify/cors';
import { config } from './config.js';
import {
  cleanPhoneNumber,
  verifyWebhookSignature,
  setCachedDeviceId,
  sendTextMessage,
  sendAdminAlert,
  checkGowaHealth,
} from './clients/gowa.js';
import { sendTelegramAlert } from './clients/telegram.js';
import { debounceMessage } from './services/debouncer.js';
import { handleIncomingMessage } from './ai/agent.js';
import { updateSessionStatus, touchSessionActivity } from './services/sessionService.js';
import { getDatabase } from './db/sqlite.js';
import {
  listAvailableUnits,
  listAllBookings,
  confirmBookingPayment,
  checkInBooking,
  cancelBooking,
  getBookingByCodeOrPhone,
  getAdminHelpText,
  getActiveBookingsSummary,
  checkRateLimit,
} from './services/bookingService.js';

const server = Fastify({
  logger: {
    level: config.NODE_ENV === 'production' ? 'info' : 'debug',
  },
});

server.register(cors, { origin: true });

server.get('/health', async () => {
  return {
    status: 'ok',
    business: config.BUSINESS_NAME,
    database: 'sqlite',
    port: config.PORT,
    timestamp: new Date().toISOString(),
  };
});

server.get('/api/units', async () => {
  const { units } = listAvailableUnits(1);
  return { status: 'ok', property: config.BUSINESS_NAME, total: units.length, units };
});

server.get('/api/bookings', async () => {
  const bookings = listAllBookings();
  return { status: 'ok', property: config.BUSINESS_NAME, total: bookings.length, bookings };
});

server.post('/api/bookings/confirm', async (request, reply) => {
  const body = (request.body as any) || {};
  const code = body.code || body.invoice_number || body.phone;
  if (!code) {
    return reply.status(400).send({ error: 'Parameter "code" (kode booking / invoice / nomor WA) diperlukan' });
  }
  const res = await confirmBookingPayment(String(code));
  return reply.send(res);
});

server.post('/webhook', async (request, reply) => {
  const signature = (request.headers['x-hub-signature-256'] || request.headers['x-openwa-signature']) as
    | string
    | undefined;
  const rawBodyPayload = typeof request.body === 'string' ? request.body : JSON.stringify(request.body);

  if (!verifyWebhookSignature(rawBodyPayload, signature)) {
    server.log.warn('⚠️ [Webhook] Invalid HMAC signature received');
    return reply.status(401).send({ error: 'Invalid webhook signature' });
  }

  const body = (request.body as any) || {};
  const incomingDeviceId = body.device_id || body.sessionId || body.session;
  if (incomingDeviceId) {
    setCachedDeviceId(incomingDeviceId);
  }

  const eventType = body.event || body.type;
  const data = body.payload || body.data || body;

  // Ignore outgoing messages sent via GOWA API itself to prevent echo loops
  if (body.source === 'api' || data.source === 'api') {
    return reply.status(200).send({ status: 'ignored_api_echo' });
  }

  if (
    eventType &&
    !['message', 'message.received', 'message.create', 'message_create', 'chat'].includes(eventType) &&
    !data.body &&
    !data.text
  ) {
    return reply.status(200).send({ status: 'ignored_event' });
  }

  const from = data.chat_id || data.from || data.chatId || data.sender?.id || data.to || '';
  const fromMe = Boolean(data.is_from_me || data.fromMe || data.id?.fromMe);
  const isGroup = Boolean(data.is_group || data.isGroup || from.endsWith('@g.us') || data.chat?.isGroup);

  let messageType = data.type || 'chat';
  if (data.image) messageType = 'image';
  else if (data.document || data.file) messageType = 'document';
  else if (data.video) messageType = 'video';
  else if (data.audio || data.ptt) messageType = 'audio';
  else if (data.sticker) messageType = 'sticker';
  else if (data.location) messageType = 'location';
  else if (data.contact || data.vcard) messageType = 'contact';
  else if (data.mimetype) messageType = 'media';

  const senderName = data.from_name || data.sender?.pushname || data.sender?.name || data.pushname || 'Guest';
  const mediaCaption =
    data.image?.caption || data.document?.caption || data.video?.caption || data.file?.caption || '';
  const rawCaption = typeof data.caption === 'string' ? data.caption.trim() : String(mediaCaption || '').trim();
  const msgBody = typeof data.body === 'string' ? data.body.trim() : '';
  const rawText = typeof data.text === 'string' ? data.text.trim() : '';
  const rawContent = typeof data.content === 'string' ? data.content.trim() : '';
  const messageText = rawCaption || rawText || msgBody || rawContent || '';

  server.log.info(
    `📩 [Webhook] Event: ${eventType}, From: ${from}, fromMe: ${fromMe}, Type: ${messageType}, Text: "${messageText.replace(/\n/g, ' ')}"`
  );

  // 1. Admin outgoing messages & commands
  if (fromMe) {
    const recipientJid = data.chat_id || data.to || data.chatId || from;
    if (recipientJid && recipientJid !== 'status@broadcast' && !isGroup) {
      const targetPhone = cleanPhoneNumber(recipientJid);
      const text = messageText.trim();

      if (/^(\/help|#help|bantuan)/i.test(text)) {
        await sendTextMessage(recipientJid, getAdminHelpText());
        return reply.status(200).send({ status: 'admin_help_sent' });
      }

      if (/^#(?:jadwal|cek|booking|list)/i.test(text)) {
        await sendTextMessage(recipientJid, getActiveBookingsSummary());
        return reply.status(200).send({ status: 'admin_bookings_summary_sent' });
      }

      const lunasMatch = text.match(/^#(?:lunas|konfirmasi)\s+([a-zA-Z0-9\-_/]+)/i);
      if (lunasMatch) {
        const res = await confirmBookingPayment(lunasMatch[1]);
        await sendTextMessage(recipientJid, res.message);
        return reply.status(200).send({ status: 'admin_payment_confirmed', code: lunasMatch[1] });
      }

      const checkinMatch = text.match(/^#checkin\s+([a-zA-Z0-9\-_/]+)/i);
      if (checkinMatch) {
        const res = await checkInBooking(checkinMatch[1]);
        await sendTextMessage(recipientJid, res.message);
        return reply.status(200).send({ status: 'admin_checked_in', code: checkinMatch[1] });
      }

      const batalMatch = text.match(/^#(?:batal|cancel)\s+([a-zA-Z0-9\-_/]+)/i);
      if (batalMatch) {
        const res = await cancelBooking(batalMatch[1]);
        await sendTextMessage(recipientJid, res.message);
        return reply.status(200).send({ status: 'admin_booking_cancelled', code: batalMatch[1] });
      }

      if (/^(#bot|#selesai|#done|mulai bot|aktifkan bot)$/i.test(text)) {
        await updateSessionStatus(targetPhone, 'active', { messages: [], metadata: {} });
      } else {
        await touchSessionActivity(targetPhone);
      }
    }
    return reply.status(200).send({ status: 'admin_outgoing_tracked' });
  }

  if (from === 'status@broadcast' || isGroup || !from) {
    return reply.status(200).send({ status: 'ignored' });
  }

  const phoneWa = cleanPhoneNumber(from);

  // 2. Payment proof photo/document handling & silent media drop
  const nonTextTypes = [
    'image',
    'video',
    'sticker',
    'audio',
    'ptt',
    'voice',
    'document',
    'location',
    'vcard',
    'multi_vcard',
    'contact',
    'reaction',
    'media',
  ];
  const isExplicitMedia = nonTextTypes.includes(messageType) || Boolean(data.mimetype);
  let effectiveText = '';

  if (isExplicitMedia) {
    if (rawCaption.length > 0) {
      effectiveText = rawCaption;
    } else if (
      msgBody.length > 0 &&
      !msgBody.startsWith('data:') &&
      !/^[A-Za-z0-9+/=]{100,}$/.test(msgBody) &&
      !['sticker', 'ptt', 'audio', 'voice', 'location', 'vcard', 'reaction'].includes(messageType)
    ) {
      effectiveText = msgBody;
    }

    if (!effectiveText) {
      const pendingBooking = getBookingByCodeOrPhone(phoneWa);
      if (pendingBooking && pendingBooking.status === 'pending' && ['image', 'document'].includes(messageType)) {
        await sendTextMessage(
          from,
          `Terima kasih ${pendingBooking.guest_name}. Bukti transfer DP untuk reservasi ${pendingBooking.code} sudah kami terima dan sedang dicek oleh tim resepsionis.`
        );
        sendAdminAlert(
          `📸 *[BUKTI TRANSFER DP DITERIMA]*\n\n` +
            `👤 *Tamu:* ${pendingBooking.guest_name} (+${phoneWa})\n` +
            `📌 *Kode:* \`${pendingBooking.code}\`\n` +
            `🏡 *Unit:* ${pendingBooking.unit_name}\n` +
            `📅 *Inap:* ${pendingBooking.check_in} s/d ${pendingBooking.check_out}\n` +
            `💵 *DP (${config.DP_PERCENTAGE}%):* Rp ${pendingBooking.dp_amount.toLocaleString('id-ID')}\n\n` +
            `👉 *AKSI ADMIN (Tap untuk Salin):*\n` +
            `• Jika valid, balas:\n` +
            `\`#lunas ${pendingBooking.code}\`\n\n` +
            `• Jika dibatalkan, balas:\n` +
            `\`#batal ${pendingBooking.code}\``
        ).catch(() => {});
        return reply.status(200).send({ status: 'payment_proof_received' });
      }
      return reply.status(200).send({ status: 'non_text_media_ignored_silent' });
    }
  } else {
    effectiveText = rawText || msgBody || rawContent || rawCaption;
  }

  if (!effectiveText || effectiveText.trim().length === 0) {
    return reply.status(200).send({ status: 'empty_ignored_silent' });
  }

  // 3. Per-number hourly rate limit (PRD Section 8: max 60 messages/hour)
  const rateCheck = checkRateLimit(phoneWa);
  if (!rateCheck.allowed) {
    server.log.warn(`🚦 [RateLimit] Blocked ${phoneWa} (exceeded ${config.RATE_LIMIT_PER_HOUR} msg/hr)`);
    sendTelegramAlert(
      `ratelimit:${phoneWa}`,
      `⚠️ Nomor +${phoneWa} diblokir sementara oleh Rate Limit (> ${config.RATE_LIMIT_PER_HOUR} pesan/jam).`
    ).catch(() => {});
    return reply.status(200).send({ status: 'rate_limited' });
  }

  debounceMessage(phoneWa, from, senderName, effectiveText.trim(), async (phone, chatId, name, combinedText) => {
    await handleIncomingMessage(phone, chatId, name, combinedText);
  });

  return reply.status(200).send({ status: 'queued' });
});

process.on('uncaughtException', (err) => {
  console.error('❌ [UncaughtException]', err);
  sendTelegramAlert('uncaught', `🔥 UncaughtException: ${err.message}`, 0).catch(() => {});
});

process.on('unhandledRejection', (reason: any) => {
  console.error('❌ [UnhandledRejection]', reason);
  sendTelegramAlert('unhandled', `🔥 UnhandledRejection: ${reason?.message || String(reason)}`, 0).catch(() => {});
});

let lastGowaHealthy = true;

async function start() {
  getDatabase();
  await server.listen({ port: config.PORT, host: config.HOST });
  console.log(`🚀 [${config.BUSINESS_NAME} Bot] Listening on http://${config.HOST}:${config.PORT}`);
  sendTelegramAlert('startup', `🚀 Bot aktif/restart di port ${config.PORT}.`, 0).catch(() => {});

  // Watchdog checks GOWA connectivity & WhatsApp login state every 2 minutes
  setInterval(async () => {
    const health = await checkGowaHealth();
    if (!health.ok) {
      lastGowaHealthy = false;
      sendTelegramAlert('gowa_watchdog', `🚨 GOWA Bermasalah: ${health.reason}`).catch(() => {});
    } else if (!lastGowaHealthy) {
      lastGowaHealthy = true;
      sendTelegramAlert('gowa_recovered', `✅ GOWA kembali normal & WhatsApp terhubung.`, 0).catch(() => {});
    }
  }, 2 * 60 * 1000);
}

start().catch((err) => {
  console.error('❌ Failed to start server:', err);
  sendTelegramAlert('startup_fail', `🔥 Server gagal start: ${err.message}`, 0).catch(() => {});
  process.exit(1);
});
