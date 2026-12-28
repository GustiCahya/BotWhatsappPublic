import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

// Force demo mode for test
process.env.DEMO_MODE = 'true';
process.env.SQLITE_DB_PATH = './data/test_bot.db';
process.env.ADMIN_WA_NUMBER = '6281234567890';

import { getDatabase, DemoBookingRecord } from '../src/db/sqlite.js';
import { fetchActiveRoutes, searchRoute } from '../src/services/routeService.js';
import { createAutoBooking, listDemoBookings, getDemoBookingByCode } from '../src/services/bookingService.js';
import { generateVoucherPdf } from '../src/services/voucherPdfService.js';
import { getSession, saveSession } from '../src/services/sessionService.js';
import { sanitizeAgentReply } from '../src/ai/agent.js';
import { isMenuCommand, isPureGreeting, getWelcomeMenuText, matchStaticMenu } from '../src/services/staticMenuService.js';

async function runSelfCheck() {
  console.log('🧪 Starting Demo Mode & PDF Voucher Self-Check...');

  // Clean test DB if exists
  const testDbPath = path.resolve('./data/test_bot.db');
  if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
  }

  // 1. Check DB init and seed
  const db = getDatabase();
  assert(db, 'Database instance should be initialized');

  const routes = await fetchActiveRoutes();
  console.log(`✅ Loaded ${routes.length} seeded routes from SQLite.`);
  assert(routes.length >= 10, 'Expected at least 10 seeded routes');

  // 2. Check route search
  const { exactMatch } = await searchRoute('airport', 'senggigi');
  assert(exactMatch, 'Route Airport -> Senggigi should be found in catalog');
  console.log(`✅ Route search check passed: ${exactMatch.name} (IDR ${exactMatch.base_price})`);

  // 3. Check Session persistence in SQLite
  const testPhone = '6281234567890';
  await saveSession({
    phone_wa: testPhone,
    chat_id: `${testPhone}@c.us`,
    guest_name: 'John Demo',
    status: 'active',
    messages: [{ role: 'user', content: 'Halo saya mau booking' }],
    metadata: { demo: true },
    last_interaction_at: new Date().toISOString(),
  });

  const session = await getSession(testPhone);
  assert(session, 'Session should be retrieved from SQLite');
  assert.strictEqual(session.guest_name, 'John Demo', 'Guest name should match');
  console.log('✅ SQLite Session persistence check passed.');

  // 4. Check Demo Booking creation
  const bookingResult = await createAutoBooking({
    guest_name: 'John Demo',
    phone_wa: testPhone,
    trip_date: '2026-11-20',
    pickup_time: '14:30',
    service_name: 'Airport to Senggigi',
    pickup_address: 'Lombok Airport LOP Arrival Hall',
    dropoff_address: 'Sheraton Senggigi Beach Resort',
    route_id: exactMatch.id,
    price: exactMatch.base_price,
    total_passengers: 2,
    total_luggage: 2,
    flight_number: 'GA432',
    notes: 'Please bring child car seat',
  });

  assert(bookingResult.bookingCode.startsWith('LT-DEMO-'), 'Booking code should start with LT-DEMO-');
  assert.strictEqual(bookingResult.verifyUrl, '', 'verifyUrl must be empty in demo mode');
  assert(bookingResult.demoRecord, 'demoRecord should be present');
  console.log(`✅ Demo Booking created successfully: ${bookingResult.bookingCode}`);

  // 5. Check retrieval
  const allBookings = listDemoBookings();
  assert(allBookings.length >= 1, 'Should list at least 1 booking');
  const fetched = getDemoBookingByCode(bookingResult.bookingCode);
  assert(fetched, 'Should find booking by code');
  assert.strictEqual(fetched.guest_name, 'John Demo');
  console.log('✅ Booking retrieval check passed.');

  // 6. Check PDF Voucher Generation
  const pdfBuffer = await generateVoucherPdf(bookingResult.demoRecord!);
  assert(Buffer.isBuffer(pdfBuffer), 'PDF result must be a Buffer');
  assert(pdfBuffer.length > 1000, 'PDF buffer should have reasonable size');
  const header = pdfBuffer.slice(0, 5).toString('ascii');
  assert.strictEqual(header, '%PDF-', 'Buffer should start with %PDF-');
  console.log(`✅ PDF E-Voucher generated successfully (${pdfBuffer.length} bytes).`);

  // 7. Check Emoji Filter (🚗💨 -> 🚗, no smoke 💨)
  const sanitizedReply = sanitizeAgentReply('Halo selamat datang di Lombok Transfer 🚗💨 Kami siap melayani 💨!', 'halo');
  assert.strictEqual(sanitizedReply.includes('💨'), false, 'All smoke emojis must be stripped');
  assert.strictEqual(sanitizedReply.includes('🚗'), true, 'Car emoji must be preserved');
  console.log('✅ Emoji Filter check passed (smoke emoji 💨 successfully eliminated).');

  // 8. Check Static Menu Router
  assert(isMenuCommand('menu'), 'Should recognize "menu" command');
  assert(isMenuCommand('help'), 'Should recognize "help" command');
  assert(isPureGreeting('halo'), 'Should recognize "halo" greeting');
  assert(!isPureGreeting('mau ke senggigi'), 'Should not treat route question as greeting');

  const welcomeId = getWelcomeMenuText(true);
  const welcomeEn = getWelcomeMenuText(false);
  assert(welcomeId.includes('Daftar Tarif Rute Populer') && !welcomeId.includes('💨'), 'Welcome menu ID valid');
  assert(welcomeEn.includes('Popular Routes & Fixed Rates') && !welcomeEn.includes('💨'), 'Welcome menu EN valid');

  const m1 = matchStaticMenu('1', true);
  assert(m1 && m1.menuId === 1 && m1.type === 'reply' && !m1.content.includes('💨'), 'Menu 1 match valid');

  const m2 = matchStaticMenu('fasilitas', true);
  assert(m2 && m2.menuId === 2 && m2.type === 'reply' && !m2.content.includes('💨'), 'Menu 2 match valid');

  const m3 = matchStaticMenu('cara booking', true);
  assert(m3 && m3.menuId === 3 && m3.type === 'reply', 'Menu 3 match valid');

  const m4 = matchStaticMenu('4', true);
  assert(m4 && m4.menuId === 4 && m4.type === 'admin_handoff', 'Menu 4 must be admin handoff');

  const naturalQuery = matchStaticMenu('berapa jemput di bandara ke kuta lombok besok?', true);
  assert.strictEqual(naturalQuery, null, 'Natural query must return null to allow AI processing');
  console.log('✅ Static Menu Router checks passed (Menu 1-4, keywords, and AI fallback verified).');

  // Cleanup test DB
  if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
  }

  console.log('🎉 ALL SELF-CHECKS PASSED!');
}

runSelfCheck().catch((err) => {
  console.error('❌ Self-check failed:', err);
  process.exit(1);
});
