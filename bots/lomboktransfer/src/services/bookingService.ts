import { getSupabaseClient } from '../clients/supabase.js';
import { sendAdminAlert } from '../clients/openwa.js';
import { config } from '../config.js';
import { getDatabase, DemoBookingRecord } from '../db/sqlite.js';

export interface CreateBookingParams {
  guest_name: string;
  phone_wa: string;
  email?: string;
  trip_date: string; // YYYY-MM-DD
  pickup_time: string; // HH:mm
  service_name: string;
  service_description?: string;
  pickup_address: string;
  dropoff_address: string;
  route_id?: string;
  price: number;
  total_passengers?: number;
  total_luggage?: number;
  flight_number?: string;
  notes?: string;
  language_pref?: 'en' | 'id' | 'zh';
}

export interface BookingResult {
  bookingId: string;
  bookingCode: string;
  verifyUrl: string;
  price: number;
  tripDate: string;
  pickupTime: string;
  demoRecord?: DemoBookingRecord;
}

function sanitizeTime(timeStr: string): string {
  let clean = (timeStr || '').trim().replace('.', ':');
  if (/pm/i.test(clean)) {
    const parts = clean.replace(/[^0-9:]/g, '').split(':');
    let h = parseInt(parts[0], 10);
    const m = parts[1] || '00';
    if (h < 12) h += 12;
    return `${String(h).padStart(2, '0')}:${m.padStart(2, '0').slice(0, 2)}`;
  }
  if (/am/i.test(clean)) {
    const parts = clean.replace(/[^0-9:]/g, '').split(':');
    let h = parseInt(parts[0], 10);
    const m = parts[1] || '00';
    if (h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${m.padStart(2, '0').slice(0, 2)}`;
  }
  const match = clean.match(/^(\d{1,2}):(\d{2})/);
  if (match) {
    return `${match[1].padStart(2, '0')}:${match[2]}`;
  }
  return clean || '12:00';
}

function sanitizeDate(dateStr: string): string {
  const clean = (dateStr || '').trim();
  const match = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) {
    return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  }
  return clean;
}

function isValidUuid(val?: any): boolean {
  return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
}

async function generateUniqueCodes(supabase: any, year: number): Promise<{ bookingCode: string; receiptNumber: string }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const testCode = `LT-${year}-${randomSuffix}`;
    const testReceipt = `REC-${year}-${randomSuffix}`;

    const { data: existing } = await supabase
      .from('bookings')
      .select('id')
      .or(`booking_code.eq.${testCode},receipt_number.eq.${testReceipt}`)
      .maybeSingle();

    if (!existing) {
      return { bookingCode: testCode, receiptNumber: testReceipt };
    }
    console.warn(`⚠️ [BookingService] Collision detected for ${testCode} or ${testReceipt}, retrying generation...`);
  }

  // Fallback high-entropy suffix if multiple collisions happen
  const uniqueSuffix = `${Date.now().toString().slice(-4)}${Math.floor(10 + Math.random() * 90)}`;
  return {
    bookingCode: `LT-${year}-${uniqueSuffix}`,
    receiptNumber: `REC-${year}-${uniqueSuffix}`,
  };
}

export async function createDemoBooking(params: CreateBookingParams): Promise<BookingResult> {
  const db = getDatabase();
  const cleanDate = sanitizeDate(params.trip_date);
  const cleanTime = sanitizeTime(params.pickup_time);
  const safePrice = Number(params.price) || 0;

  // Generate unique demo booking code
  let bookingCode = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const testCode = `LT-DEMO-${randomSuffix}`;
    const existing = db.prepare('SELECT id FROM demo_bookings WHERE booking_code = ?').get(testCode);
    if (!existing) {
      bookingCode = testCode;
      break;
    }
  }
  if (!bookingCode) {
    bookingCode = `LT-DEMO-${Date.now().toString().slice(-4)}${Math.floor(10 + Math.random() * 90)}`;
  }

  const nowIso = new Date().toISOString();
  const insertStmt = db.prepare(`
    INSERT INTO demo_bookings (
      booking_code, guest_name, phone_wa, trip_date, pickup_time,
      pickup_address, dropoff_address, route_id, price,
      total_passengers, total_luggage, flight_number, notes,
      status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = insertStmt.run(
    bookingCode,
    params.guest_name,
    params.phone_wa,
    cleanDate,
    cleanTime,
    params.pickup_address,
    params.dropoff_address,
    params.route_id || null,
    safePrice,
    params.total_passengers || 1,
    params.total_luggage || 0,
    params.flight_number || null,
    params.notes || null,
    'confirmed',
    nowIso
  );

  console.log(`✅ [BookingService-Demo] Booking registered in SQLite: ${bookingCode} (RowID: ${info.lastInsertRowid})`);

  // Admin Notification Alert for Demo
  const alertText = [
    `✨ *[DEMO BOOKING DARI WHATSAPP AI]* ✨`,
    `📌 *Kode Booking:* ${bookingCode}`,
    `👤 *Nama Tamu:* ${params.guest_name}`,
    `📱 *WhatsApp:* +${params.phone_wa}`,
    `📅 *Tanggal & Jam:* ${cleanDate} jam ${cleanTime} WITA`,
    `📍 *Rute:* ${params.pickup_address} ➡️ ${params.dropoff_address}`,
    `👥 *Pax:* ${params.total_passengers || 1} orang | 🧳 ${params.total_luggage || 0} bagasi`,
    params.flight_number ? `✈️ *Flight:* ${params.flight_number}` : null,
    `💰 *Total Tagihan:* IDR ${safePrice.toLocaleString('id-ID')} (Cash on pickup)`,
    `📄 *Dokumen:* PDF E-Voucher otomatis dilampirkan ke chat tamu`,
  ]
    .filter(Boolean)
    .join('\n');

  sendAdminAlert(alertText).catch((e) =>
    console.error('Failed to notify admin WhatsApp:', e)
  );

  const demoRecord: DemoBookingRecord = {
    id: Number(info.lastInsertRowid),
    booking_code: bookingCode,
    guest_name: params.guest_name,
    phone_wa: params.phone_wa,
    trip_date: cleanDate,
    pickup_time: cleanTime,
    pickup_address: params.pickup_address,
    dropoff_address: params.dropoff_address,
    route_id: params.route_id || null,
    price: safePrice,
    total_passengers: params.total_passengers || 1,
    total_luggage: params.total_luggage || 0,
    flight_number: params.flight_number || null,
    notes: params.notes || null,
    status: 'confirmed',
    created_at: nowIso,
  };

  return {
    bookingId: String(info.lastInsertRowid),
    bookingCode,
    verifyUrl: '',
    price: safePrice,
    tripDate: cleanDate,
    pickupTime: cleanTime,
    demoRecord,
  };
}

export function listDemoBookings(): DemoBookingRecord[] {
  const db = getDatabase();
  const rows: any = db.prepare('SELECT * FROM demo_bookings ORDER BY id DESC').all();
  return rows as DemoBookingRecord[];
}

export function getDemoBookingByCode(code: string): DemoBookingRecord | null {
  const db = getDatabase();
  const row: any = db.prepare('SELECT * FROM demo_bookings WHERE booking_code = ?').get(code);
  return (row as DemoBookingRecord) || null;
}

export async function createAutoBooking(params: CreateBookingParams): Promise<BookingResult> {
  if (config.DEMO_MODE) {
    return createDemoBooking(params);
  }

  const supabase = getSupabaseClient();
  const year = new Date().getFullYear();

  const cleanDate = sanitizeDate(params.trip_date);
  const cleanTime = sanitizeTime(params.pickup_time);
  const safeRouteId = isValidUuid(params.route_id) ? params.route_id!.trim() : null;
  const safePrice = Number(params.price) || 0;

  try {
    // 1. Get or Create Guest
    let guestId: string;
    const { data: existingGuest, error: guestFindErr } = await supabase
      .from('guests')
      .select('id')
      .eq('phone_wa', params.phone_wa)
      .maybeSingle();

    if (existingGuest) {
      guestId = existingGuest.id;
      await supabase
        .from('guests')
        .update({
          full_name: params.guest_name,
          ...(params.email ? { email: params.email } : {}),
        })
        .eq('id', guestId);
    } else {
      const { data: newGuest, error: guestInsertErr } = await supabase
        .from('guests')
        .insert({
          full_name: params.guest_name,
          phone_wa: params.phone_wa,
          email: params.email || null,
          language: params.language_pref || 'en',
        })
        .select('id')
        .single();

      if (guestInsertErr || !newGuest) {
        throw new Error(`Failed to create guest record: ${guestInsertErr?.message}`);
      }
      guestId = newGuest.id;
    }

    // 2. Generate Guaranteed Unique Booking Code & Receipt Number
    const { bookingCode, receiptNumber } = await generateUniqueCodes(supabase, year);

    let pickupDateTime: string;
    try {
      pickupDateTime = new Date(`${cleanDate}T${cleanTime}:00+08:00`).toISOString();
    } catch {
      pickupDateTime = new Date().toISOString();
    }

    const standardInclusions = [
      'Private air-conditioned vehicle with driver',
      'Fuel, parking and road tolls included',
      'Airport meet & greet with name sign (if airport pickup)',
      'Luggage assistance',
      'WhatsApp support throughout the trip',
      'No hidden or additional charges',
    ];

    // 3. Create Booking Record
    const { data: booking, error: bookingErr } = await supabase
      .from('bookings')
      .insert({
        booking_code: bookingCode,
        receipt_number: receiptNumber,
        guest_id: guestId,
        source: 'whatsapp',
        status: 'pending',
        payment_method: 'cash',
        payment_status: 'unpaid',
        receipt_status: 'pending',
        gross_price: safePrice,
        net_price: safePrice,
        deposit_amount: 0,
        balance_due: safePrice,
        total_passengers: params.total_passengers || 1,
        total_luggage: params.total_luggage || 0,
        flight_number: params.flight_number || null,
        language_pref: params.language_pref || 'en',
        notes: params.notes || `Booked via WhatsApp AI Assistant`,
        pickup_datetime: pickupDateTime,
        pickup_address: params.pickup_address,
        dropoff_address: params.dropoff_address,
        route_id: safeRouteId,
        inclusions: standardInclusions,
        terms_notes: `Booking confirms request for private transfer. Payment of IDR ${safePrice.toLocaleString('id-ID')} to be settled upon pickup. Free cancellation up to 24 hours before pickup.`,
      })
      .select('id')
      .single();

    if (bookingErr || !booking) {
      throw new Error(`Failed to insert booking: ${bookingErr?.message || 'Database returned empty record'}`);
    }

    // 4. Create Booking Trip Record with retry mechanism
    let tripInserted = false;
    let lastTripErr: any = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const { error: tripErr } = await supabase.from('booking_trips').insert({
        booking_id: booking.id,
        trip_order: 1,
        trip_date: cleanDate,
        pickup_time: cleanTime,
        service_name: params.service_name,
        service_description: params.service_description || (params.flight_number ? `Flight: ${params.flight_number}` : null),
        pickup_address: params.pickup_address,
        dropoff_address: params.dropoff_address,
        route_id: safeRouteId,
        price: safePrice,
        status: 'confirmed',
        notes: params.notes || null,
      });

      if (!tripErr) {
        tripInserted = true;
        break;
      }
      lastTripErr = tripErr;
      console.error(`⚠️ [BookingService] Attempt ${attempt + 1} failed to insert booking_trip:`, tripErr.message);
    }

    if (!tripInserted) {
      // Rollback orphan booking record if trip failed
      await supabase.from('bookings').delete().eq('id', booking.id);
      throw new Error(`Failed to insert booking trips: ${lastTripErr?.message}`);
    }

    // 5. Verification Integrity Check: ensure booking is readable by verify endpoint
    const { data: verifiedBooking, error: verifyErr } = await supabase
      .from('bookings')
      .select('id, booking_code')
      .eq('id', booking.id)
      .single();

    if (verifyErr || !verifiedBooking || verifiedBooking.booking_code !== bookingCode) {
      throw new Error(`Integrity check failed: Booking was not persisted properly in database.`);
    }

    const verifyUrl = `${config.PUBLIC_SITE_URL}/verify/${bookingCode}`;

    // 6. Send Notification Alert to Admin WhatsApp (only after DB is 100% committed and verified)
    const alertText = [
      `✨ *BOOKING BARU DARI WHATSAPP AI* ✨`,
      `📌 *Kode Booking:* ${bookingCode}`,
      `👤 *Nama Tamu:* ${params.guest_name}`,
      `📱 *WhatsApp:* +${params.phone_wa}`,
      `📅 *Tanggal & Jam:* ${cleanDate} jam ${cleanTime} WITA`,
      `📍 *Rute:* ${params.pickup_address} ➡️ ${params.dropoff_address}`,
      `👥 *Pax:* ${params.total_passengers || 1} orang | 🧳 ${params.total_luggage || 0} bagasi`,
      params.flight_number ? `✈️ *Flight:* ${params.flight_number}` : null,
      `💰 *Total Tagihan:* IDR ${safePrice.toLocaleString('id-ID')} (Cash on pickup)`,
      `🔗 *Kwitansi & Verifikasi:* ${verifyUrl}`,
    ]
      .filter(Boolean)
      .join('\n');

    sendAdminAlert(alertText).catch((e) =>
      console.error('Failed to notify admin WhatsApp:', e)
    );

    return {
      bookingId: booking.id,
      bookingCode,
      verifyUrl,
      price: safePrice,
      tripDate: cleanDate,
      pickupTime: cleanTime,
    };
  } catch (err: any) {
    console.error('❌ [BookingService] Error in createAutoBooking:', err.message);
    sendAdminAlert(
      `🚨 *[GAGAL AUTO-BOOKING SYSTEM]*\n\n` +
      `👤 *Tamu:* ${params.guest_name}\n` +
      `📱 *WhatsApp:* +${params.phone_wa}\n` +
      `📍 *Rute:* ${params.pickup_address} ➡️ ${params.dropoff_address}\n` +
      `❌ *Error:* ${err.message}\n\n` +
      `_Tolong segera hubungi tamu via WhatsApp untuk konfirmasi manual!_`
    ).catch(() => {});
    throw err;
  }
}

