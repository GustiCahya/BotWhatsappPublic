import Fastify from 'fastify';
import cors from '@fastify/cors';
import { config } from './config.js';
import { cleanPhoneNumber, verifyWebhookSignature, setCachedDeviceId, sendTextMessage, sendAdminAlert } from './clients/gowa.js';
import { debounceMessage } from './services/debouncer.js';
import { handleIncomingMessage } from './ai/agent.js';
import { updateSessionStatus, touchSessionActivity } from './services/sessionService.js';
import { getDatabase } from './db/sqlite.js';
import {
  listAllAppointments,
  confirmPayment,
  cancelAppointment,
  processExpiredBookings,
  getAppointmentByCodeOrPhone,
  getAdminHelpText,
  getActiveBookingsSummary,
} from './services/appointmentService.js';

const server = Fastify({
  logger: {
    level: config.NODE_ENV === 'production' ? 'info' : 'debug',
  },
});

// Health Check Endpoint
server.get('/health', async () => {
  return {
    status: 'ok',
    business: config.BUSINESS_NAME,
    database: 'sqlite',
    port: config.PORT,
    timestamp: new Date().toISOString(),
  };
});

// Clinic Appointments Review Endpoint
server.get('/api/appointments', async () => {
  const appointments = listAllAppointments();
  return {
    status: 'ok',
    clinic: config.BUSINESS_NAME,
    total: appointments.length,
    appointments,
  };
});

// Admin Payment Confirmation API Endpoint
server.post('/api/appointments/confirm', async (request, reply) => {
  const body = (request.body as any) || {};
  const code = body.code || body.booking_code || body.phone;
  if (!code) {
    return reply.status(400).send({ error: 'Parameter "code" (booking_code / invoice_number / phone) diperlukan' });
  }
  const res = await confirmPayment(code);
  return reply.send(res);
});

// GOWA Webhook Endpoint
server.post('/webhook', async (request, reply) => {
  const signature = (request.headers['x-hub-signature-256'] || request.headers['x-openwa-signature']) as string | undefined;
  const rawBodyPayload = typeof request.body === 'string' ? request.body : JSON.stringify(request.body);

  if (!verifyWebhookSignature(rawBodyPayload, signature)) {
    server.log.warn('⚠️ [Webhook] Invalid HMAC signature received');
    return reply.status(401).send({ error: 'Invalid webhook signature' });
  }

  const body = (request.body as any) || {};
  const incomingDeviceId = body.device_id || body.sessionId || body.session || (body.data && body.data.sessionId);
  if (incomingDeviceId) {
    setCachedDeviceId(incomingDeviceId);
  }

  const eventType = body.event || body.type;
  const data = body.payload || body.data || body;

  // Ignore outgoing messages sent via GOWA API itself (prevents echo loop)
  if (body.source === 'api' || data.source === 'api') {
    return reply.status(200).send({ status: 'ignored_api_echo' });
  }

  // Filter out non-message events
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

  // Extract text and captions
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

  // 1. Handle outgoing message from admin (fromMe = true)
  if (fromMe) {
    const recipientJid = data.chat_id || data.to || data.chatId || from;
    if (recipientJid && recipientJid !== 'status@broadcast' && !isGroup) {
      const targetPhone = cleanPhoneNumber(recipientJid);
      const text = messageText.trim();

      // Check if admin typed /help or #help
      if (/^(\/help|#help|bantuan)/i.test(text)) {
        await sendTextMessage(recipientJid, getAdminHelpText());
        return reply.status(200).send({ status: 'admin_help_sent' });
      }

      // Check if admin typed #jadwal or #cek
      if (/^#(?:jadwal|cek|booking|list)/i.test(text)) {
        await sendTextMessage(recipientJid, getActiveBookingsSummary());
        return reply.status(200).send({ status: 'admin_bookings_summary_sent' });
      }

      // Check if admin typed #lunas or #konfirmasi
      const lunasMatch = text.match(/^#(?:lunas|konfirmasi)\s+([a-zA-Z0-9\-_/]+)/i);
      if (lunasMatch) {
        const code = lunasMatch[1];
        const res = await confirmPayment(code);
        server.log.info(`✅ [Webhook] Admin confirmed payment for ${code}: ${res.message}`);
        await sendTextMessage(recipientJid, res.message);
        return reply.status(200).send({ status: 'admin_payment_confirmed', code });
      }

      // Check if admin typed #batal or #cancel
      const batalMatch = text.match(/^#(?:batal|cancel)\s+([a-zA-Z0-9\-_/]+)/i);
      if (batalMatch) {
        const code = batalMatch[1];
        const res = await cancelAppointment(code);
        server.log.info(`🚫 [Webhook] Admin cancelled booking ${code}: ${res.message}`);
        await sendTextMessage(recipientJid, res.message);
        return reply.status(200).send({ status: 'admin_booking_cancelled', code });
      }

      // Check if admin typed a quick override command to re-enable bot immediately
      if (/^(#bot|#selesai|#done|mulai bot|aktifkan bot)$/i.test(text)) {
        server.log.info(`🤖 [Webhook] Admin manually reactivated bot for ${targetPhone}`);
        await updateSessionStatus(targetPhone, 'active', {
          messages: [],
          metadata: {},
        });
      } else {
        // Normal admin message: update last_interaction_at so 12h timer resets from admin reply
        server.log.info(`👤 [Webhook] Admin replied to ${targetPhone}. Refreshing 12h handoff activity timer.`);
        await touchSessionActivity(targetPhone);
      }
    }
    return reply.status(200).send({ status: 'admin_outgoing_tracked' });
  }

  // Ignore status broadcasts, group chats, or empty from
  if (from === 'status@broadcast' || isGroup || !from) {
    return reply.status(200).send({ status: 'ignored' });
  }

  const phoneWa = cleanPhoneNumber(from);

  // 2. Handle non-text media (Sticker, image, video, file, voice note, location, contact, etc.)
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
    // If media has a text caption written by the user (image, video, document)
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
      // Check if user has an active booking waiting for DP payment (image is likely transfer receipt)
      const pendingApt = getAppointmentByCodeOrPhone(phoneWa);
      if (pendingApt && pendingApt.status === 'pending_payment' && ['image', 'document'].includes(messageType)) {
        server.log.info(`📸 [Webhook] Payment receipt image received from ${phoneWa} for ${pendingApt.booking_code}`);
        await sendTextMessage(
          from,
          `🌸 Terima kasih banyak kak *${pendingApt.patient_name}*! Bukti transfer kakak telah kami terima dan sedang diverifikasi oleh admin kami ya. Mohon ditunggu sebentar ✨`
        );
        sendAdminAlert(
          `📸 *[BUKTI TRANSFER DITERIMA]*\n\n` +
          `👤 *Pasien:* ${pendingApt.patient_name}\n` +
          `📱 *WhatsApp:* +${phoneWa}\n` +
          `📌 *Kode Booking:* \`${pendingApt.booking_code}\`\n` +
          `📅 *Jadwal:* ${pendingApt.appointment_date} jam ${pendingApt.appointment_time} WITA\n` +
          `💵 *DP:* Rp ${pendingApt.dp_amount.toLocaleString('id-ID')}\n\n` +
          `👉 *AKSI ADMIN (Tap untuk Salin):*\n` +
          `• Jika valid, balas:\n` +
          `\`#lunas ${pendingApt.booking_code}\`\n\n` +
          `• Jika palsu/salah, balas:\n` +
          `\`#batal ${pendingApt.booking_code}\`\n\n` +
          `ℹ️ _Ketik \`/help\` untuk cheatsheet perintah admin._`
        ).catch(() => {});
        return reply.status(200).send({ status: 'payment_proof_received' });
      }

      // Strict Silence: Sticker, image, video, file without text caption -> bot stays completely silent
      server.log.info(
        `🤫 [Webhook] Non-text media (${messageType}) received without caption from ${from}. Staying completely silent (Silent Drop).`
      );
      return reply.status(200).send({ status: 'non_text_media_ignored_silent' });
    }

    server.log.info(`📷 [Webhook] Media (${messageType}) with caption from ${from}: "${effectiveText}"`);
  } else {
    // Normal chat / text message
    effectiveText = rawText || msgBody || rawContent || rawCaption;
  }

  // If no text or empty message, stay completely silent
  if (!effectiveText || effectiveText.trim().length === 0) {
    server.log.info(`🤫 [Webhook] Empty message from ${from}. Staying completely silent.`);
    return reply.status(200).send({ status: 'empty_ignored_silent' });
  }

  // 3. Process text message with Debouncer
  debounceMessage(phoneWa, from, senderName, effectiveText.trim(), async (phone, chatId, name, combinedText) => {
    await handleIncomingMessage(phone, chatId, name, combinedText);
  });

  return reply.status(200).send({ status: 'queued' });
});

// Start Server
async function start() {
  try {
    await server.register(cors, { origin: true });

    // Initialize SQLite connection and schemas
    getDatabase();

    const address = await server.listen({
      port: config.PORT,
      host: config.HOST,
    });

    console.log(`🚀 [${config.BUSINESS_NAME} Bot] Listening on ${address}`);
    console.log(`🔗 Webhook URL: http://YOUR_SERVER_IP:${config.PORT}/webhook`);

    // Start background auto-expiry worker to release phantom/unpaid slots (runs every 60 seconds)
    setInterval(async () => {
      try {
        await processExpiredBookings();
      } catch (err: any) {
        server.log.error(`❌ [AutoExpiry Worker] Error: ${err.message}`);
      }
    }, 60 * 1000);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
}

start();
