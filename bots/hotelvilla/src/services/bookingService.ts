import { getDatabase, PROPERTY_AMENITIES } from '../db/sqlite.js';
import { config } from '../config.js';
import { sendTextMessage, sendAdminAlert } from '../clients/gowa.js';

export type BookingStatus = 'pending' | 'confirmed' | 'checked_in' | 'cancelled';

export interface ResidenceUnit {
  id: string;
  category: string;
  category_label: string;
  name: string;
  tagline: string;
  capacity_guests: number;
  capacity_label: string;
  area: string;
  direct_rate: number;
  ota_rate: number;
  availability: 'available' | 'full' | 'maintenance';
  image_url: string;
  image_alt: string;
  highlights: string[];
}

export interface BookingRecord {
  id: number;
  code: string;
  invoice_number: string;
  unit_id: string;
  unit_name: string;
  guest_name: string;
  guest_phone: string;
  check_in: string;
  check_out: string;
  nights: number;
  guests: number;
  direct_rate: number;
  total_direct: number;
  total_savings: number;
  dp_amount: number;
  remaining_amount: number;
  notes: string;
  status: BookingStatus;
  created_at: string;
  updated_at: string;
}

export function getWitaTodayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function parseIsoDate(dateStr: string): Date | null {
  const clean = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt;
}

export function computeNights(checkIn: string, checkOut: string): number {
  const d1 = parseIsoDate(checkIn);
  const d2 = parseIsoDate(checkOut);
  if (!d1 || !d2) return 0;
  return Math.round((d2.getTime() - d1.getTime()) / (24 * 60 * 60 * 1000));
}

function mapUnitRow(row: any): ResidenceUnit {
  return {
    ...row,
    highlights: JSON.parse(row.highlights || '[]'),
  };
}

export function getPropertyInfo() {
  return {
    brand: config.BUSINESS_NAME,
    location: config.PROPERTY_LOCATION,
    checkInTime: config.CHECK_IN_TIME,
    checkOutTime: config.CHECK_OUT_TIME,
    dpPercentage: config.DP_PERCENTAGE,
    bankName: config.BANK_NAME,
    bankAccountNumber: config.BANK_ACCOUNT_NUMBER,
    bankAccountName: config.BANK_ACCOUNT_NAME,
    todayWita: getWitaTodayIso(),
    amenities: PROPERTY_AMENITIES,
  };
}

export function getUnitByIdOrName(query: string): ResidenceUnit | null {
  const db = getDatabase();
  const clean = query.trim().toLowerCase();
  const rows = db.prepare('SELECT * FROM units').all() as any[];
  const exact = rows.find((r) => r.id.toLowerCase() === clean || r.name.toLowerCase() === clean);
  if (exact) return mapUnitRow(exact);
  const partial = rows.find(
    (r) => r.name.toLowerCase().includes(clean) || r.id.toLowerCase().includes(clean)
  );
  return partial ? mapUnitRow(partial) : null;
}

export function hasDateOverlap(unitId: string, checkIn: string, checkOut: string): boolean {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM bookings
       WHERE unit_id = ?
         AND status IN ('pending', 'confirmed', 'checked_in')
         AND check_in < ?
         AND check_out > ?`
    )
    .get(unitId, checkOut, checkIn) as { cnt: number };
  return row.cnt > 0;
}

export function listAvailableUnits(minGuests = 1, checkIn?: string, checkOut?: string): {
  units: ResidenceUnit[];
  checkedDates: boolean;
  message?: string;
} {
  const db = getDatabase();
  const rows = db
    .prepare(`SELECT * FROM units WHERE availability = 'available' AND capacity_guests >= ? ORDER BY direct_rate ASC`)
    .all(Math.max(1, minGuests)) as any[];

  let units = rows.map(mapUnitRow);
  let checkedDates = false;

  if (checkIn && checkOut) {
    const nights = computeNights(checkIn, checkOut);
    if (nights <= 0) {
      return {
        units: [],
        checkedDates: false,
        message: 'Tanggal check-out harus lebih besar dari tanggal check-in (minimal 1 malam).',
      };
    }
    checkedDates = true;
    units = units.filter((u) => !hasDateOverlap(u.id, checkIn, checkOut));
  }

  return { units, checkedDates };
}

export function calculateQuote(unitIdOrName: string, checkIn: string, checkOut: string) {
  const unit = getUnitByIdOrName(unitIdOrName);
  if (!unit) {
    return { valid: false, error: `Unit "${unitIdOrName}" tidak ditemukan.` };
  }
  if (unit.availability !== 'available') {
    return {
      valid: false,
      error: `${unit.name} sedang berstatus ${unit.availability} dan tidak tersedia saat ini.`,
    };
  }

  const today = getWitaTodayIso();
  if (checkIn < today) {
    return {
      valid: false,
      error: `Tanggal check-in (${checkIn}) sudah lewat (hari ini ${today} WITA).`,
    };
  }

  const nights = computeNights(checkIn, checkOut);
  if (nights <= 0) {
    return {
      valid: false,
      error: 'Tanggal check-out harus setelah tanggal check-in (minimal 1 malam).',
    };
  }

  const dateConflict = hasDateOverlap(unit.id, checkIn, checkOut);
  const totalDirect = unit.direct_rate * nights;
  const totalSavings = (unit.ota_rate - unit.direct_rate) * nights;
  const dpAmount = Math.round((totalDirect * config.DP_PERCENTAGE) / 100);
  const remainingAmount = totalDirect - dpAmount;

  return {
    valid: true,
    unitId: unit.id,
    unitName: unit.name,
    capacityLabel: unit.capacity_label,
    capacityGuests: unit.capacity_guests,
    area: unit.area,
    directRate: unit.direct_rate,
    otaRate: unit.ota_rate,
    nights,
    checkIn,
    checkOut,
    totalDirect,
    totalSavings,
    dpPercentage: config.DP_PERCENTAGE,
    dpAmount,
    remainingAmount,
    isDateAvailable: !dateConflict,
  };
}

function generateNextBookingCode(db: any): string {
  const row = db.prepare('SELECT MAX(id) as maxId FROM bookings').get() as { maxId: number | null };
  const nextNumber = 101 + (row?.maxId || 0);
  return `AER-${nextNumber}`;
}

function generateInvoiceNumber(checkIn: string): string {
  const datePart = checkIn.replace(/-/g, '');
  const randomDigits = Math.floor(1000 + Math.random() * 9000);
  return `INV/AER/${datePart}/${randomDigits}`;
}

export function createBooking(input: {
  unit_id: string;
  guest_name: string;
  guest_phone: string;
  check_in: string;
  check_out: string;
  guests: number;
  notes?: string;
}): BookingRecord {
  const db = getDatabase();
  const unit = getUnitByIdOrName(input.unit_id);
  if (!unit) {
    throw new Error(`Unit "${input.unit_id}" tidak ditemukan.`);
  }
  if (unit.availability !== 'available') {
    const alts = listAvailableUnits(input.guests, input.check_in, input.check_out).units;
    const altNames = alts.map((u) => u.name).join(', ');
    throw new Error(
      `${unit.name} saat ini berstatus ${unit.availability}.` +
        (altNames ? ` Unit lain yang tersedia: ${altNames}.` : '')
    );
  }
  if (input.guests > unit.capacity_guests) {
    const alts = listAvailableUnits(input.guests, input.check_in, input.check_out).units;
    const altNames = alts.map((u) => `${u.name} (${u.capacity_label})`).join(', ');
    throw new Error(
      `Kapasitas ${unit.name} maksimal ${unit.capacity_label}, tidak cukup untuk ${input.guests} tamu.` +
        (altNames ? ` Unit yang muat: ${altNames}.` : '')
    );
  }

  const today = getWitaTodayIso();
  if (input.check_in < today) {
    throw new Error(`Tanggal check-in (${input.check_in}) sudah lewat. Hari ini ${today} WITA.`);
  }

  const nights = computeNights(input.check_in, input.check_out);
  if (nights <= 0) {
    throw new Error('Tanggal check-out harus lebih besar dari tanggal check-in (minimal 1 malam).');
  }

  if (hasDateOverlap(unit.id, input.check_in, input.check_out)) {
    const alts = listAvailableUnits(input.guests, input.check_in, input.check_out).units;
    const altNames = alts.map((u) => u.name).join(', ');
    throw new Error(
      `${unit.name} sudah ada reservasi di tanggal ${input.check_in} s/d ${input.check_out}.` +
        (altNames ? ` Unit lain yang masih kosong di tanggal tersebut: ${altNames}.` : '')
    );
  }

  const totalDirect = unit.direct_rate * nights;
  const totalSavings = (unit.ota_rate - unit.direct_rate) * nights;
  const dpAmount = Math.round((totalDirect * config.DP_PERCENTAGE) / 100);
  const remainingAmount = totalDirect - dpAmount;
  const code = generateNextBookingCode(db);
  const invoiceNumber = generateInvoiceNumber(input.check_in);
  const nowIso = new Date().toISOString();

  db.prepare(`
    INSERT INTO bookings (
      code, invoice_number, unit_id, unit_name, guest_name, guest_phone,
      check_in, check_out, nights, guests, direct_rate, total_direct,
      total_savings, dp_amount, remaining_amount, notes, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(
    code,
    invoiceNumber,
    unit.id,
    unit.name,
    input.guest_name.trim(),
    input.guest_phone.trim(),
    input.check_in,
    input.check_out,
    nights,
    input.guests,
    unit.direct_rate,
    totalDirect,
    totalSavings,
    dpAmount,
    remainingAmount,
    (input.notes || '').trim(),
    nowIso,
    nowIso
  );

  const created = db.prepare('SELECT * FROM bookings WHERE code = ?').get(code) as unknown as BookingRecord;
  console.log(`✅ [BookingService] Created ${code} (${invoiceNumber}) for ${created.guest_name} at ${created.unit_name}`);
  return created;
}

export function getBookingByCodeOrPhone(query: string): BookingRecord | null {
  const db = getDatabase();
  const clean = query.trim().toUpperCase();
  const row = db
    .prepare(
      `SELECT * FROM bookings
       WHERE UPPER(code) = ? OR UPPER(invoice_number) = ? OR guest_phone LIKE ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(clean, clean, `%${clean}%`) as unknown as BookingRecord | undefined;
  return row || null;
}

export function listAllBookings(): BookingRecord[] {
  const db = getDatabase();
  return db.prepare('SELECT * FROM bookings ORDER BY id DESC LIMIT 100').all() as unknown as BookingRecord[];
}

export async function confirmBookingPayment(codeOrPhone: string): Promise<{
  success: boolean;
  message: string;
  booking?: BookingRecord;
}> {
  const db = getDatabase();
  const booking = getBookingByCodeOrPhone(codeOrPhone);
  if (!booking) {
    return { success: false, message: `Booking "${codeOrPhone}" tidak ditemukan.` };
  }
  if (booking.status === 'confirmed' || booking.status === 'checked_in') {
    return { success: true, message: `Booking ${booking.code} sudah berstatus ${booking.status}.`, booking };
  }
  if (booking.status === 'cancelled') {
    return { success: false, message: `Booking ${booking.code} sudah dibatalkan sebelumnya.` };
  }

  const nowIso = new Date().toISOString();
  db.prepare(`UPDATE bookings SET status = 'confirmed', updated_at = ? WHERE id = ?`).run(nowIso, booking.id);
  const updated = { ...booking, status: 'confirmed' as BookingStatus, updated_at: nowIso };

  const guestMsg =
    `Pembayaran DP untuk reservasi ${updated.code} telah kami terima.\n\n` +
    `Detail reservasi yang sudah dikonfirmasi:\n` +
    `• Unit: ${updated.unit_name}\n` +
    `• Tamu: ${updated.guest_name} (${updated.guests} orang)\n` +
    `• Check-in: ${updated.check_in} (${config.CHECK_IN_TIME})\n` +
    `• Check-out: ${updated.check_out} (${config.CHECK_OUT_TIME})\n` +
    `• DP terbayar: Rp ${updated.dp_amount.toLocaleString('id-ID')}\n` +
    `• Sisa saat check-in: Rp ${updated.remaining_amount.toLocaleString('id-ID')}\n\n` +
    `Jika butuh antar-jemput bandara atau permintaan khusus sebelum kedatangan, silakan balas pesan ini.`;

  sendTextMessage(updated.guest_phone, guestMsg).catch(() => {});

  sendAdminAlert(
    `✅ *[DP TERKONFIRMASI - ${updated.code}]*\n\n` +
      `📌 *Kode:* \`${updated.code}\`\n` +
      `🏡 *Unit:* ${updated.unit_name}\n` +
      `👤 *Tamu:* ${updated.guest_name} (+${updated.guest_phone})\n` +
      `📅 *Inap:* ${updated.check_in} s/d ${updated.check_out} (${updated.nights} malam)\n` +
      `💵 *DP (${config.DP_PERCENTAGE}%):* Rp ${updated.dp_amount.toLocaleString('id-ID')}\n` +
      `💰 *Sisa Check-in:* Rp ${updated.remaining_amount.toLocaleString('id-ID')}\n\n` +
      `👉 Tandai check-in saat tamu tiba:\n` +
      `\`#checkin ${updated.code}\``
  ).catch(() => {});

  return {
    success: true,
    message: `DP Rp ${updated.dp_amount.toLocaleString('id-ID')} untuk ${updated.code} (${updated.guest_name}) sudah dikonfirmasi.`,
    booking: updated,
  };
}

export async function checkInBooking(codeOrPhone: string): Promise<{
  success: boolean;
  message: string;
  booking?: BookingRecord;
}> {
  const db = getDatabase();
  const booking = getBookingByCodeOrPhone(codeOrPhone);
  if (!booking) {
    return { success: false, message: `Booking "${codeOrPhone}" tidak ditemukan.` };
  }
  if (booking.status === 'cancelled') {
    return { success: false, message: `Booking ${booking.code} sudah dibatalkan.` };
  }

  const nowIso = new Date().toISOString();
  db.prepare(`UPDATE bookings SET status = 'checked_in', updated_at = ? WHERE id = ?`).run(nowIso, booking.id);
  const updated = { ...booking, status: 'checked_in' as BookingStatus, updated_at: nowIso };
  return {
    success: true,
    message: `Tamu ${updated.guest_name} (${updated.code} - ${updated.unit_name}) ditandai sudah check-in.`,
    booking: updated,
  };
}

export async function cancelBooking(codeOrPhone: string): Promise<{
  success: boolean;
  message: string;
  booking?: BookingRecord;
}> {
  const db = getDatabase();
  const booking = getBookingByCodeOrPhone(codeOrPhone);
  if (!booking) {
    return { success: false, message: `Booking "${codeOrPhone}" tidak ditemukan.` };
  }
  if (booking.status === 'cancelled') {
    return { success: true, message: `Booking ${booking.code} memang sudah dibatalkan.`, booking };
  }

  const nowIso = new Date().toISOString();
  db.prepare(`UPDATE bookings SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(nowIso, booking.id);
  const updated = { ...booking, status: 'cancelled' as BookingStatus, updated_at: nowIso };

  sendTextMessage(
    updated.guest_phone,
    `Reservasi ${updated.code} (${updated.unit_name}, ${updated.check_in} s/d ${updated.check_out}) telah dibatalkan. Jika ingin menjadwalkan ulang tanggal lain, silakan beri tahu kami.`
  ).catch(() => {});

  return {
    success: true,
    message: `Booking ${updated.code} (${updated.guest_name}) dibatalkan dan tanggalnya sudah dibuka kembali.`,
    booking: updated,
  };
}

/**
 * Enforces PRD Section 8 rate limit (default 20 messages/hour per WhatsApp number).
 */
export function checkRateLimit(phoneWa: string): { allowed: boolean; remaining: number } {
  const db = getDatabase();
  const now = Date.now();
  const oneHourMs = 60 * 60 * 1000;
  const maxPerHour = config.RATE_LIMIT_PER_HOUR || 20;

  const row = db.prepare('SELECT * FROM rate_limits WHERE phone_wa = ?').get(phoneWa) as
    | { phone_wa: string; window_start: number; count: number }
    | undefined;

  if (!row || now - row.window_start >= oneHourMs) {
    db.prepare(`
      INSERT INTO rate_limits (phone_wa, window_start, count) VALUES (?, ?, 1)
      ON CONFLICT(phone_wa) DO UPDATE SET window_start = excluded.window_start, count = 1
    `).run(phoneWa, now);
    return { allowed: true, remaining: maxPerHour - 1 };
  }

  if (row.count >= maxPerHour) {
    return { allowed: false, remaining: 0 };
  }

  db.prepare('UPDATE rate_limits SET count = count + 1 WHERE phone_wa = ?').run(phoneWa);
  return { allowed: true, remaining: maxPerHour - (row.count + 1) };
}

export function getAdminHelpText(): string {
  return (
    `🏡 *PANDUAN ADMIN - ${config.BUSINESS_NAME.toUpperCase()}*\n` +
    `_(Ketik \`/help\` atau \`#help\` kapan saja)_\n\n` +
    `✅ *1. KONFIRMASI DP (30%)*\n` +
    `• Format: \`#lunas <KODE>\`\n` +
    `  Contoh: \`#lunas AER-101\`\n\n` +
    `🔑 *2. TANDAI CHECK-IN TAMU*\n` +
    `• Format: \`#checkin <KODE>\`\n` +
    `  Contoh: \`#checkin AER-101\`\n\n` +
    `❌ *3. BATALKAN RESERVASI*\n` +
    `• Format: \`#batal <KODE>\`\n` +
    `  Contoh: \`#batal AER-101\`\n\n` +
    `📅 *4. LIHAT RESERVASI AKTIF*\n` +
    `• Ketik: \`#jadwal\` atau \`#cek\`\n\n` +
    `🤖 *5. HANDOVER & AKTIFKAN AI*\n` +
    `• Balas chat tamu langsung untuk pause AI 12 jam.\n` +
    `• Aktifkan AI lagi: \`#bot\` atau \`#selesai\`\n\n` +
    `💡 *Tips:* Tap teks berlatar abu-abu (\`seperti ini\`) untuk langsung menyalin di WhatsApp.`
  );
}

export function getActiveBookingsSummary(): string {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM bookings
       WHERE status IN ('pending', 'confirmed', 'checked_in')
       ORDER BY check_in ASC
       LIMIT 20`
    )
    .all() as unknown as BookingRecord[];

  if (rows.length === 0) {
    return `🏡 Belum ada reservasi aktif saat ini. Semua unit berstatus tersedia.`;
  }

  let text = `📋 *DAFTAR RESERVASI AKTIF - ${config.BUSINESS_NAME.toUpperCase()}*\n\n`;
  for (const b of rows) {
    const label =
      b.status === 'checked_in' ? '🔑 CHECK-IN' : b.status === 'confirmed' ? '✅ CONFIRMED' : '⏳ PENDING DP';
    text += `• *${b.check_in} s/d ${b.check_out}* (${b.nights} malam)\n`;
    text += `  🏡 ${b.unit_name}\n`;
    text += `  👤 ${b.guest_name} (+${b.guest_phone}, ${b.guests} tamu)\n`;
    text += `  📌 Kode: \`${b.code}\` | [${label}]\n`;
    if (b.status === 'pending') {
      text += `  👉 Konfirmasi: \`#lunas ${b.code}\`\n`;
    } else if (b.status === 'confirmed') {
      text += `  👉 Check-in: \`#checkin ${b.code}\`\n`;
    }
    text += `\n`;
  }
  text += `💡 *Tips:* Tap perintah \`#lunas ...\`, \`#checkin ...\`, atau \`#batal ...\` untuk menyalin.`;
  return text;
}
