import Fastify from 'fastify';
import cors from '@fastify/cors';
import { config } from './config.js';
import { cleanPhoneNumber, verifyWebhookSignature, setCachedSessionId } from './clients/openwa.js';
import { debounceMessage } from './services/debouncer.js';
import { handleIncomingMessage } from './ai/agent.js';
import { fetchActiveRoutes } from './services/routeService.js';
import { updateSessionStatus, getSession, touchSessionActivity } from './services/sessionService.js';
import { listDemoBookings, getDemoBookingByCode } from './services/bookingService.js';
import { generateVoucherPdf } from './services/voucherPdfService.js';

const server = Fastify({
  logger: {
    level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
  },
});

// Health check endpoint
server.get('/health', async () => {
  return {
    status: 'ok',
    service: 'lomboktransfer-whatsapp-bot',
    openwa: config.OPENWA_API_URL,
    model: config.OPENROUTER_PRIMARY_MODEL,
    timestamp: new Date().toISOString(),
  };
});

// Admin manual route cache refresh
server.post('/api/refresh-routes', async () => {
  const routes = await fetchActiveRoutes(true);
  return { success: true, count: routes.length, timestamp: new Date().toISOString() };
});

// Admin resume bot for a phone number
server.post<{ Params: { phone: string } }>('/api/sessions/:phone/resume', async (request, reply) => {
  const phone = cleanPhoneNumber(request.params.phone);
  await updateSessionStatus(phone, 'active');
  return { success: true, phone, status: 'active' };
});

// Review Demo Bookings in SQLite
server.get('/api/demo/bookings', async (request, reply) => {
  const bookings = listDemoBookings();
  return {
    status: 'ok',
    demo_mode: config.DEMO_MODE,
    count: bookings.length,
    bookings,
  };
});

// Download/View PDF for a Demo Booking
server.get<{ Params: { code: string } }>('/api/demo/bookings/:code/pdf', async (request, reply) => {
  const booking = getDemoBookingByCode(request.params.code);
  if (!booking) {
    return reply.status(404).send({ error: 'Demo booking not found' });
  }

  const pdfBuffer = await generateVoucherPdf(booking);
  reply.header('Content-Type', 'application/pdf');
  reply.header('Content-Disposition', `inline; filename="E-Voucher_${booking.booking_code}.pdf"`);
  return reply.send(pdfBuffer);
});

// OpenWA Webhook Endpoint
server.post('/webhook', async (request, reply) => {
  const signature = request.headers['x-openwa-signature'] as string | undefined;
  const rawBody = typeof request.body === 'string' ? request.body : JSON.stringify(request.body);

  if (!verifyWebhookSignature(rawBody, signature)) {
    server.log.warn('⚠️ [Webhook] Invalid HMAC signature received');
    return reply.status(401).send({ error: 'Invalid webhook signature' });
  }

  const body = (request.body as any) || {};

  const incomingSessionId = body.sessionId || body.session || (body.data && body.data.sessionId);
  if (incomingSessionId) {
    setCachedSessionId(incomingSessionId);
  }

  // Extract message details (OpenWA supports event wrapper or direct payload)
  const eventType = body.event || body.type;
  const data = body.payload || body.data || body;

  // Filter out non-message events
  if (
    eventType &&
    !['message', 'message.received', 'message.create', 'message_create', 'chat'].includes(eventType) &&
    !data.body &&
    !data.text
  ) {
    server.log.info(`Ignored non-message event: ${eventType}`);
    return reply.status(200).send({ status: 'ignored_event' });
  }

  const from = data.from || data.chatId || data.sender?.id || data.to || '';
  const fromMe = Boolean(data.fromMe || data.id?.fromMe);
  const isGroup = Boolean(data.isGroup || from.endsWith('@g.us') || data.chat?.isGroup);
  const messageType = data.type || (data.mimetype ? 'media' : 'chat');
  const senderName = data.sender?.pushname || data.sender?.name || data.pushname || 'Guest';

  // Extract text and captions
  const rawCaption = typeof data.caption === 'string' ? data.caption.trim() : '';
  const msgBody = typeof data.body === 'string' ? data.body.trim() : '';
  const rawText = typeof data.text === 'string' ? data.text.trim() : '';
  const rawContent = typeof data.content === 'string' ? data.content.trim() : '';
  const messageText = rawCaption || rawText || msgBody || rawContent || '';

  server.log.info(
    `📩 [Webhook] Event: ${eventType}, From: ${from}, fromMe: ${fromMe}, Type: ${messageType}, Text: "${messageText.replace(/\n/g, ' ')}"`
  );

  // 1. Handle outgoing message from admin (fromMe = true)
  if (fromMe) {
    const recipientJid = data.to || data.chatId || from;
    if (recipientJid && recipientJid !== 'status@broadcast' && !isGroup) {
      const targetPhone = cleanPhoneNumber(recipientJid);
      const text = messageText.trim();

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
      // Strict Silence: Sticker, image, video, file, etc. without text caption -> bot stays completely silent (0 messages sent)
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
    await server.register(cors, {
      origin: true,
    });

    // Warm up route cache on startup
    server.log.info('🔄 Pre-loading route catalog from Supabase...');
    const routes = await fetchActiveRoutes();
    server.log.info(`✅ Loaded ${routes.length} active routes into memory cache.`);

    await server.listen({ port: config.PORT, host: config.HOST });
    console.log(`🚀 [LombokTransfer Bot] Listening on http://${config.HOST}:${config.PORT}`);
    console.log(`🔗 Webhook URL to register in OpenWA: http://YOUR_SERVER_IP:${config.PORT}/webhook`);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
}

start();

