import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

process.env.SQLITE_DB_PATH = './data/test_hotel.db';
process.env.ADMIN_WA_NUMBER = '6281234567890';
process.env.BUSINESS_NAME = 'AERIS Sky Homes';
process.env.DP_PERCENTAGE = '30';
process.env.RATE_LIMIT_PER_HOUR = '20';

import { getDatabase } from '../src/db/sqlite.js';
import {
  getPropertyInfo,
  listAvailableUnits,
  calculateQuote,
  createBooking,
  confirmBookingPayment,
  checkInBooking,
  cancelBooking,
  getAdminHelpText,
  getActiveBookingsSummary,
  checkRateLimit,
  getWitaTodayIso,
} from '../src/services/bookingService.js';
import { generateInvoicePdf } from '../src/services/invoicePdfService.js';
import { buildSystemPrompt } from '../src/ai/prompt.js';
import { sanitizeHotelReply, enforceInvoiceClaimAccuracy } from '../src/ai/agent.js';
import { formatChatId, cleanPhoneNumber } from '../src/clients/gowa.js';

function addDaysIso(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

async function runSelfCheck() {
  console.log('🧪 Starting AERIS Sky Homes Hotel & Villa Bot Self-Check...');

  const testDb = path.resolve('./data/test_hotel.db');
  if (fs.existsSync(testDb)) {
    fs.unlinkSync(testDb);
  }

  // 1. DB seed check
  const db = getDatabase();
  const info = getPropertyInfo();
  assert.strictEqual(info.brand, 'AERIS Sky Homes');
  assert.strictEqual(info.amenities.length, 4);

  const allUnits = listAvailableUnits(1);
  assert.strictEqual(allUnits.units.length, 4, 'Should seed all 4 AERIS Sky Homes units');
  assert(allUnits.units.every((u) => u.image_url.startsWith('https://')), 'All units must have valid image_url');
  const familyUnits = listAvailableUnits(5);
  assert.strictEqual(familyUnits.units.length, 1, 'Only Courtyard Garden Residence fits 5+ guests');
  assert.strictEqual(familyUnits.units[0].id, 'courtyard-garden-villa');
  console.log('✅ Seeded 4 units & capacity filtering verified.');

  // 2. Quote calculation (30% DP, 70% check-in, OTA savings)
  const today = getWitaTodayIso();
  const checkIn = addDaysIso(today, 2);
  const checkOut = addDaysIso(today, 5); // 3 nights
  const quote = calculateQuote('hilltop-ridge-villa', checkIn, checkOut);
  assert(quote.valid, 'Quote should be valid');
  assert.strictEqual(quote.nights, 3);
  assert.strictEqual(quote.totalDirect, 4200000 * 3);
  assert.strictEqual(quote.totalSavings, (5100000 - 4200000) * 3);
  assert.strictEqual(quote.dpAmount, Math.round(quote.totalDirect * 0.3));
  assert.strictEqual(quote.remainingAmount, quote.totalDirect - quote.dpAmount);
  assert.strictEqual(quote.isDateAvailable, true);
  console.log(`✅ Quote verified: 3 nights = Rp ${quote.totalDirect?.toLocaleString('id-ID')}, DP 30% = Rp ${quote.dpAmount?.toLocaleString('id-ID')}.`);

  // 3. Create booking + PDF Invoice
  const booking1 = createBooking({
    unit_id: 'hilltop-ridge-villa',
    guest_name: 'Raka Pratama',
    guest_phone: '6281234567890',
    check_in: checkIn,
    check_out: checkOut,
    guests: 4,
    notes: 'Jemput bandara pukul 15:00',
  });
  assert.strictEqual(booking1.code, 'AER-101');
  assert.strictEqual(booking1.status, 'pending');
  assert(booking1.invoice_number.startsWith('INV/AER/'));

  const pdfBuffer = await generateInvoicePdf(booking1);
  assert(Buffer.isBuffer(pdfBuffer) && pdfBuffer.length > 1000, 'PDF invoice should be > 1000 bytes');
  assert.strictEqual(pdfBuffer.subarray(0, 4).toString('utf8'), '%PDF', 'Output must be valid PDF');
  console.log(`✅ Booking ${booking1.code} & PDF Invoice (${pdfBuffer.length} bytes) verified.`);

  // 4. Date-overlap guard & listAvailableUnits exclusion
  const availDuringConflict = listAvailableUnits(2, addDaysIso(today, 3), addDaysIso(today, 4));
  assert(!availDuringConflict.units.some((u) => u.id === 'hilltop-ridge-villa'), 'Conflicting unit must be excluded');

  let overlapBlocked = false;
  try {
    createBooking({
      unit_id: 'hilltop-ridge-villa',
      guest_name: 'Tamu Bentrok',
      guest_phone: '628999888777',
      check_in: addDaysIso(today, 3),
      check_out: addDaysIso(today, 6),
      guests: 2,
    });
  } catch (err: any) {
    overlapBlocked = true;
    assert(err.message.includes('sudah ada reservasi'), 'Overlap error should explain conflict');
  }
  assert(overlapBlocked, 'Overlapping date booking must be rejected');
  console.log('✅ Date-overlap guard verified.');

  // 5. Admin workflow: #lunas -> #checkin -> #batal
  const lunasRes = await confirmBookingPayment(booking1.code);
  assert(lunasRes.success);
  assert.strictEqual(lunasRes.booking?.status, 'confirmed');

  const checkinRes = await checkInBooking(booking1.code);
  assert(checkinRes.success);
  assert.strictEqual(checkinRes.booking?.status, 'checked_in');

  const cancelRes = await cancelBooking(booking1.code);
  assert(cancelRes.success);
  assert.strictEqual(cancelRes.booking?.status, 'cancelled');

  // After cancel, dates are free again
  const availAfterCancel = listAvailableUnits(2, checkIn, checkOut);
  assert(availAfterCancel.units.some((u) => u.id === 'hilltop-ridge-villa'), 'Unit must be available again after cancel');
  console.log('✅ Admin #lunas, #checkin, #batal & date release verified.');

  // 6. Tap-to-copy admin help & active bookings summary
  const booking2 = createBooking({
    unit_id: 'sky-penthouse-52',
    guest_name: 'Nadia Putri',
    guest_phone: '6281234567890',
    check_in: checkIn,
    check_out: checkOut,
    guests: 2,
  });
  const help = getAdminHelpText();
  assert(help.includes('`#lunas <KODE>`'));
  assert(help.includes('`#checkin <KODE>`'));
  const summary = getActiveBookingsSummary();
  assert(summary.includes(`\`${booking2.code}\``));
  assert(summary.includes(`\`#lunas ${booking2.code}\``));
  console.log('✅ Tap-to-copy admin help & summary verified.');

  // 7. Rate limit (20/hr), Prompt, Anti-slop sanitizer, & GOWA JID
  for (let i = 0; i < 20; i++) {
    assert.strictEqual(checkRateLimit('628555666777').allowed, true);
  }
  assert.strictEqual(checkRateLimit('628555666777').allowed, false, '21st message in 1 hour should be blocked');

  const prompt = buildSystemPrompt({ phone_wa: '628123', name: 'Nadia', notes: '', total_conversations: 1, first_seen_at: '', last_seen_at: '' });
  assert(prompt.includes('AERIS Sky Homes'));
  assert(prompt.includes('30%'));

  assert.strictEqual(sanitizeHotelReply('Villa kosong — cek sekarang'), 'Villa kosong - cek sekarang');
  assert.strictEqual(sanitizeHotelReply('### Langkah selanjutnya:\n**Total**: Rp 100.000'), '*Langkah selanjutnya:*\n*Total*: Rp 100.000');
  assert.strictEqual(sanitizeHotelReply('- *Total: Rp 7.700.000 (DP 30%: **Rp 2.310.000*)'), '- Total: Rp 7.700.000 (DP 30%: Rp 2.310.000)');
  assert.strictEqual(sanitizeHotelReply('Terima kasih.\n\n(Pesanku akan otomatis terhapus dalam 24 jam, tapi kode booking tetap valid.)'), 'Terima kasih.');
  assert(enforceInvoiceClaimAccuracy('PDF invoice sudah terkirim ya.', false).includes('sedang diproses'));
  assert.strictEqual(formatChatId('6281234567890@c.us'), '6281234567890@s.whatsapp.net');
  assert.strictEqual(cleanPhoneNumber('6281234567890@s.whatsapp.net'), '6281234567890');
  console.log('✅ Rate limit, prompt, anti-slop sanitizer, & GOWA JID verified.');

  db.close();
  if (fs.existsSync(testDb)) {
    fs.unlinkSync(testDb);
  }
  console.log('🎉 ALL AERIS SKY HOMES HOTEL & VILLA SELF-CHECKS PASSED 100%!');
}

runSelfCheck().catch((err) => {
  console.error('❌ Self-check failed:', err);
  process.exit(1);
});
