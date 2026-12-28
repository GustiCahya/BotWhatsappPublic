import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

// Force test DB
process.env.SQLITE_DB_PATH = './data/test_clinic.db';
process.env.ADMIN_WA_NUMBER = '6281234567890';
process.env.BUSINESS_NAME = 'Klinik Cantik Sehat';
process.env.DP_AMOUNT = '50000';
process.env.PAYMENT_WINDOW_MINUTES = '30';

import { getDatabase } from '../src/db/sqlite.js';
import {
  getAvailableSlots,
  createAppointment,
  cancelAppointment,
  rescheduleAppointment,
  confirmPayment,
  processExpiredBookings,
  resolveNaturalDate,
  sanitizeTime,
  getWitaDateTime,
  listAllAppointments,
  getAdminHelpText,
  getActiveBookingsSummary,
} from '../src/services/appointmentService.js';
import { generateInvoicePdf } from '../src/services/invoicePdfService.js';
import {
  generateGoogleCalendarUrl,
  calculateEndTime,
  syncAppointmentToGoogleCalendar,
} from '../src/services/googleCalendarService.js';
import { config } from '../src/config.js';
import { buildSystemPrompt } from '../src/ai/prompt.js';
import { sanitizeClinicReply, enforceInvoiceClaimAccuracy } from '../src/ai/agent.js';
import { formatChatId, cleanPhoneNumber } from '../src/clients/gowa.js';

async function runSelfCheck() {
  console.log('🧪 Starting Klinik Cantik Sehat Bot Self-Check...');

  const testDb = path.resolve('./data/test_clinic.db');
  if (fs.existsSync(testDb)) {
    fs.unlinkSync(testDb);
  }

  // 1. Check DB init & reset test state
  const db = getDatabase();
  assert(db, 'Database should be initialized');
  db.exec('DELETE FROM appointments; DELETE FROM appointment_slots;');
  console.log('✅ SQLite Database initialized and cleaned for testing.');

  // 2. Check Natural Date & Time resolution & WITA clock
  const nowWita = getWitaDateTime();
  assert(/^\d{4}-\d{2}-\d{2}$/.test(nowWita.dateStr), 'WITA date should be YYYY-MM-DD');
  assert(/^\d{2}:\d{2}$/.test(nowWita.timeStr), 'WITA time should be HH:mm');
  const tomorrowStr = resolveNaturalDate('besok');
  assert(/^\d{4}-\d{2}-\d{2}$/.test(tomorrowStr), 'Tomorrow should resolve to YYYY-MM-DD');
  assert.strictEqual(sanitizeTime('jam 1 siang'), '13:00');
  assert.strictEqual(sanitizeTime('10.00'), '10:00');
  assert.strictEqual(sanitizeTime('4 sore'), '16:00');
  console.log(`✅ WITA clock and Date/Time helpers verified (Now: ${nowWita.dateStr} ${nowWita.timeStr} WITA).`);

  // 3. Check Slot availability for Tomorrow vs Today
  const tomorrowSlots = getAvailableSlots('besok');
  assert(tomorrowSlots.slots.includes('10:00'), 'Tomorrow should offer 10:00');
  assert(tomorrowSlots.slots.includes('13:00'), 'Tomorrow should offer 13:00');
  assert(tomorrowSlots.slots.includes('16:00'), 'Tomorrow should offer 16:00');
  console.log(`✅ Available slots for tomorrow: ${tomorrowSlots.slots.join(', ')}`);

  const todaySlots = getAvailableSlots('hari ini');
  assert(todaySlots.isToday === true, 'isToday flag should be true');
  // Check that no returned slot for today is within 1 hour buffer of current time
  const minAllowedMinutes = nowWita.minutesFromMidnight + 60;
  for (const s of todaySlots.slots) {
    const [h, m] = s.split(':').map(Number);
    assert(h * 60 + m >= minAllowedMinutes, `Slot ${s} should be at least 60 mins from now (${nowWita.timeStr})`);
  }
  if (todaySlots.slots.length === 0) {
    assert(todaySlots.allPassedToday === true, 'Should mark allPassedToday when no slots left today');
    assert(todaySlots.nextAvailableSlots && todaySlots.nextAvailableSlots.length > 0, 'Should provide next day slots');
    console.log(`✅ Today all passed handling verified: offered tomorrow's slots (${todaySlots.nextAvailableSlots?.join(', ')}).`);
  } else {
    console.log(`✅ Available slots remaining today (min 1 hr buffer): ${todaySlots.slots.join(', ')}`);
  }

  // 4. Check Past Slot Rejection on Booking
  let pastSlotError = false;
  try {
    if (nowWita.minutesFromMidnight > 10 * 60) {
      await createAppointment({
        patient_name: 'Budi',
        phone_wa: '6281234567890',
        appointment_date: 'hari ini',
        appointment_time: '10:00',
      });
    } else {
      await createAppointment({
        patient_name: 'Budi',
        phone_wa: '6281234567890',
        appointment_date: '2020-01-01',
        appointment_time: '10:00',
      });
    }
  } catch (err: any) {
    pastSlotError = true;
    console.log(`✅ Past appointment rejection verified: "${err.message}"`);
  }
  assert(pastSlotError, 'Booking a past slot or past date should throw an error');

  // 5. Check Valid Booking Creation (Pending DP, 30m window)
  const testPhone = '6281234567890';
  const bookingRes = await createAppointment({
    patient_name: 'Sari',
    phone_wa: testPhone,
    treatment_name: 'Facial Treatment All-in-One',
    appointment_date: 'besok',
    appointment_time: '13:00',
    notes: 'Kulit sensitif',
  });

  assert(bookingRes.bookingCode.startsWith('KCS-'), 'Booking code should start with KCS-');
  assert(bookingRes.invoiceNumber.startsWith('INV/KCS/'), 'Invoice number should start with INV/KCS/');
  assert.strictEqual(bookingRes.patientName, 'Sari');
  assert.strictEqual(bookingRes.price, 150000);
  assert.strictEqual(bookingRes.dpAmount, 50000);
  assert.strictEqual(bookingRes.remainingAmount, 100000);
  assert.strictEqual(bookingRes.status, 'pending_payment');
  assert(bookingRes.expiresAt, 'Expires at should be set');
  console.log(`✅ Booking created: ${bookingRes.bookingCode} (${bookingRes.invoiceNumber}) [Status: ${bookingRes.status}, DP: Rp ${bookingRes.dpAmount}]`);

  // 5b. Check Invoice PDF Generator
  const pdfBuffer = await generateInvoicePdf(bookingRes.record);
  assert(Buffer.isBuffer(pdfBuffer), 'PDF should be a Buffer');
  assert(pdfBuffer.length > 1000, 'PDF should have substantive content');
  assert.strictEqual(pdfBuffer.subarray(0, 4).toString(), '%PDF', 'PDF buffer must start with %PDF magic bytes');
  console.log(`✅ Invoice PDF generated successfully: ${pdfBuffer.length} bytes (starts with %PDF).`);

  // 5c. Verify Slot Capacity 1: Second user attempting to book 13:00 tomorrow must fail with slot full error
  let duplicateSlotError = false;
  try {
    await createAppointment({
      patient_name: 'Dewi',
      phone_wa: '628999999999',
      treatment_name: 'Facial Treatment',
      appointment_date: 'besok',
      appointment_time: '13:00',
    });
  } catch (err: any) {
    duplicateSlotError = true;
    assert(err.message.includes('sudah penuh terisi'), 'Error should state slot is full');
    assert(err.message.includes('10:00') || err.message.includes('16:00'), 'Error should offer alternative slots');
    console.log(`✅ Slot capacity 1 verified: second booking rejected with message: "${err.message}"`);
  }
  assert(duplicateSlotError, 'Second booking on same slot should be rejected');

  // 5c-2. Verify Solusi 3: DB Partial Unique Index strictly blocks duplicate active slots
  let dbConstraintBlocked = false;
  try {
    db.prepare(`
      INSERT INTO appointments (
        booking_code, invoice_number, patient_name, phone_wa, treatment_name,
        appointment_date, appointment_time, price, dp_amount, remaining_amount,
        expires_at, status, created_at, updated_at
      ) VALUES ('KCS-TEST-RACE', 'INV/KCS/TEST/999', 'Dewi', '628999999999', 'Facial',
        ?, '13:00', 150000, 50000, 100000, ?, 'pending_payment', ?, ?)
    `).run(bookingRes.appointmentDate, bookingRes.expiresAt, new Date().toISOString(), new Date().toISOString());
  } catch (err: any) {
    dbConstraintBlocked = true;
    assert(err.message.includes('UNIQUE constraint failed'), 'Error should be a UNIQUE constraint violation');
    console.log(`✅ Solusi 3 (DB Partial Unique Index) verified: direct duplicate insert rejected: "${err.message}"`);
  }
  assert(dbConstraintBlocked, 'Database UNIQUE constraint must block duplicate active slot');

  // 5d. Check Admin Payment Confirmation (#lunas)
  const confirmRes = await confirmPayment(bookingRes.bookingCode);
  assert(confirmRes.success, 'Confirming payment should succeed');
  assert.strictEqual(confirmRes.appointment?.status, 'confirmed');
  console.log(`✅ Admin #lunas confirmation verified: ${confirmRes.message}`);

  // 5e. Check Google Calendar Integration & Fallback URL
  const endTime = calculateEndTime('13:00', 75);
  assert.strictEqual(endTime, '14:15', '13:00 + 75 minutes should be 14:15');

  const gcalUrl = generateGoogleCalendarUrl({
    bookingCode: bookingRes.bookingCode,
    patientName: 'Sari',
    phoneWa: testPhone,
    treatmentName: 'Facial Treatment All-in-One',
    date: bookingRes.appointmentDate,
    time: '13:00',
    durationMinutes: 75,
  });
  assert(gcalUrl.startsWith('https://calendar.google.com/calendar/render?action=TEMPLATE'), 'GCal URL must be TEMPLATE action');
  assert(gcalUrl.includes('Asia%2FMakassar'), 'GCal URL must specify Asia/Makassar timezone');
  assert(gcalUrl.includes(bookingRes.bookingCode), 'GCal URL must include booking code');
  console.log(`✅ Google Calendar 1-Click URL verified: ${gcalUrl.substring(0, 70)}...`);

  const syncRes = await syncAppointmentToGoogleCalendar(confirmRes.appointment!);
  assert(syncRes.fallbackUrl, 'Sync result must provide fallback 1-click Google Calendar URL');
  console.log(`✅ Google Calendar sync handler verified (mode: ${syncRes.success ? 'API' : 'fallback-url'}).`);

  // 6. Check Reschedule
  const rescheduleRes = await rescheduleAppointment(testPhone, 'besok', '16:00', bookingRes.bookingCode);
  assert(rescheduleRes.success, 'Reschedule should succeed');
  assert.strictEqual(rescheduleRes.appointment?.appointment_time, '16:00');
  console.log(`✅ Reschedule verified: moved to 16:00.`);

  // 7. Check Cancel
  const cancelRes = await cancelAppointment(testPhone, bookingRes.bookingCode);
  assert(cancelRes.success, 'Cancellation should succeed');
  console.log(`✅ Cancellation verified.`);

  // 7b. Check Cancellation by Booking Code directly (#batal KCS-XXXX-YYYY)
  const codeBooking = await createAppointment({
    patient_name: 'Doni',
    phone_wa: '6281234567890',
    appointment_date: 'besok',
    appointment_time: '16:00',
  });
  const cancelCodeRes = await cancelAppointment(codeBooking.bookingCode);
  assert(cancelCodeRes.success, 'Cancellation by booking code directly should succeed');
  console.log(`✅ Cancellation by booking code directly verified.`);

  // 8. Check Auto-Expiry Engine (Anti No-Show / Phantom Booking)
  console.log('Testing Auto-Expiry Engine...');
  // Book slot 10:00 tomorrow
  const phantomBooking = await createAppointment({
    patient_name: 'Iseng',
    phone_wa: '628777777777',
    appointment_date: 'besok',
    appointment_time: '10:00',
  });
  assert.strictEqual(phantomBooking.status, 'pending_payment');

  // Before expiry: slot 10:00 is taken
  const slotsBeforeExpiry = getAvailableSlots('besok');
  assert(!slotsBeforeExpiry.slots.includes('10:00'), 'Slot 10:00 should be taken by phantom booking');

  // Manually backdate expires_at to simulate passing 30 minutes
  const pastTimeIso = new Date(Date.now() - 35 * 60 * 1000).toISOString();
  db.prepare(`UPDATE appointments SET expires_at = ? WHERE booking_code = ?`).run(pastTimeIso, phantomBooking.bookingCode);

  // Run auto-expiry worker
  const expiredList = await processExpiredBookings();
  assert(expiredList.some((e) => e.booking_code === phantomBooking.bookingCode), 'Phantom booking should be expired');

  // After expiry: slot 10:00 MUST BE FREED AND AVAILABLE AGAIN!
  const slotsAfterExpiry = getAvailableSlots('besok');
  assert(slotsAfterExpiry.slots.includes('10:00'), 'Slot 10:00 must be freed and available again after auto-expiry');
  console.log(`✅ Auto-Expiry Engine verified: slot 10:00 automatically released and reopened for public!`);

  // 8b. Check Admin #lunas Revival of Expired Booking
  // Case A: Slot is free -> Admin confirms -> status becomes confirmed & slot re-locked!
  const reviveRes = await confirmPayment(phantomBooking.bookingCode);
  assert(reviveRes.success, 'Admin confirming expired booking when slot is free should succeed');
  assert.strictEqual(reviveRes.appointment?.status, 'confirmed');
  const slotsAfterRevive = getAvailableSlots('besok');
  assert(!slotsAfterRevive.slots.includes('10:00'), 'Slot 10:00 must be re-locked after admin confirms expired booking');
  console.log(`✅ Admin #lunas revival of expired booking verified (re-locked slot 10:00).`);

  // Case B: Slot is already taken by someone else -> Admin confirms expired booking -> fails gracefully
  db.prepare(`
    INSERT INTO appointments (
      booking_code, invoice_number, patient_name, phone_wa, treatment_name,
      appointment_date, appointment_time, price, dp_amount, remaining_amount,
      expires_at, status, created_at, updated_at
    ) VALUES ('KCS-EXPIRED-LATE', 'INV/KCS/TEST/002', 'Budi Late', '62888888888', 'Facial',
      ?, '10:00', 150000, 50000, 100000, ?, 'expired', ?, ?)
  `).run(phantomBooking.appointmentDate, pastTimeIso, new Date().toISOString(), new Date().toISOString());

  const lateConfirmRes = await confirmPayment('KCS-EXPIRED-LATE');
  assert(!lateConfirmRes.success, 'Confirming expired booking when slot is already taken should fail');
  assert(lateConfirmRes.message.includes('sudah terlanjur diisi'), 'Error message should inform that slot is already taken');
  console.log(`✅ Admin #lunas conflict rejection verified: "${lateConfirmRes.message}"`);

  // 9. Check System Prompt Persona, 24h Identity, & BCA Manual Transfer (No DOKU link)
  const prompt = buildSystemPrompt({ phone_wa: testPhone, name: 'Sari', total_conversations: 1 });
  assert(prompt.includes('Klinik Cantik Sehat'), 'Prompt should mention clinic name');
  assert(prompt.includes('24 Jam'), 'Prompt should mention 24 jam service');
  assert(prompt.includes('WITA'), 'Prompt should specify WITA timezone');
  assert(prompt.includes('DP Komitmen'), 'Prompt should mention DP Komitmen');
  assert(prompt.includes('kak'), 'Prompt should mandate calling "kak"');
  assert(prompt.includes('BCA'), 'Prompt should mention BCA bank transfer');
  assert(!prompt.includes('pay.doku.com'), 'Prompt should NOT contain any DOKU payment link');
  console.log('✅ System Prompt persona, 24h identity, DP terms, & BCA transfer verified.');

  // 10. Check Admin Help Cheatsheet & Active Bookings Summary
  const adminHelp = getAdminHelpText();
  assert(adminHelp.includes('/help') || adminHelp.includes('#help'), 'Admin help should explain help commands');
  assert(adminHelp.includes('`#lunas'), 'Admin help should explain #lunas command with tap-to-copy code format');
  assert(adminHelp.includes('`#batal'), 'Admin help should explain #batal command with tap-to-copy code format');
  assert(adminHelp.includes('`#jadwal`'), 'Admin help should explain #jadwal command with tap-to-copy code format');
  assert(adminHelp.includes('bisa langsung di-tap untuk disalin'), 'Admin help should include tap-to-copy tip');
  console.log('✅ Admin /help cheatsheet output verified.');

  const bookingsSummary = getActiveBookingsSummary();
  assert(typeof bookingsSummary === 'string' && bookingsSummary.length > 0, 'Bookings summary should return active bookings text');
  assert(bookingsSummary.includes('`KCS-'), 'Active bookings summary should format booking code in tap-to-copy code format');
  assert(bookingsSummary.includes('Tap teks perintah'), 'Active bookings summary should include tap tip');
  console.log('✅ Admin #jadwal active bookings summary verified.');

  // 11. Check Anti-slop Reply Sanitization
  const cleanReply = sanitizeClinicReply('Booking facial untuk Sari besok jam 13.00 sudah tercatat ya kak 🚗💨! Note: Jam buka 24 jam');
  assert(!cleanReply.includes('💨'), 'Smoke emoji should be stripped');
  assert(!cleanReply.includes('Note:'), 'Boilerplate notes should be stripped');
  console.log('✅ Anti-slop reply sanitization verified.');

  // 12. Check Invoice Claim Accuracy Enforcement ("Invoice resmi sudah terkirim" <=> PDF actually sent)
  const falseClaim1 = '📄 *Invoice resmi* sudah terkirim di chat ini.';
  const sanitized1 = enforceInvoiceClaimAccuracy(falseClaim1, false);
  assert(sanitized1.includes('sedang disiapkan'), 'False invoice claim should be rewritten when pdfSent is false');
  assert(!sanitized1.includes('sudah terkirim'), 'Claim of sudah terkirim should be removed when pdfSent is false');

  const trueClaim1 = enforceInvoiceClaimAccuracy(falseClaim1, true);
  assert.strictEqual(trueClaim1, falseClaim1, 'Accurate invoice claim should be preserved when pdfSent is true');

  const falseClaim2 = 'Halo kak Thomas! Invoice resmi sudah kami kirimkan di atas ya kak.';
  const sanitized2 = enforceInvoiceClaimAccuracy(falseClaim2, false);
  assert(sanitized2.includes('sedang disiapkan'), 'Variant 2 should be rewritten when pdfSent is false');
  console.log('✅ Invoice claim accuracy enforcement verified 100%.');

  // 13. Check GOWA JID formatting & normalization
  assert.strictEqual(formatChatId('6281234567890'), '6281234567890@s.whatsapp.net');
  assert.strictEqual(formatChatId('6281234567890@c.us'), '6281234567890@s.whatsapp.net');
  assert.strictEqual(formatChatId('12345@lid'), '12345@lid');
  assert.strictEqual(cleanPhoneNumber('6281234567890@s.whatsapp.net'), '6281234567890');
  console.log('✅ GOWA JID formatting & normalization verified.');

  // Cleanup test DB
  if (fs.existsSync(testDb)) {
    fs.unlinkSync(testDb);
  }

  console.log('🎉 ALL CLINIC BOT & INVOICE SELF-CHECKS PASSED 100%!');
}

runSelfCheck().catch((err) => {
  console.error('❌ Self-check failed:', err);
  process.exit(1);
});
