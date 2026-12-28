import { getDatabase, AppointmentRecord } from '../db/sqlite.js';
import { config } from '../config.js';
import { sendTextMessage, sendAdminAlert } from '../clients/gowa.js';
import { syncAppointmentToGoogleCalendar } from './googleCalendarService.js';

export interface CreateAppointmentParams {
  patient_name: string;
  phone_wa: string;
  treatment_name?: string;
  appointment_date: string; // YYYY-MM-DD or natural expression
  appointment_time: string; // HH:mm
  notes?: string;
}

export interface AppointmentResult {
  bookingCode: string;
  invoiceNumber: string;
  patientName: string;
  phoneWa: string;
  treatmentName: string;
  appointmentDate: string;
  appointmentTime: string;
  price: number;
  dpAmount: number;
  remainingAmount: number;
  expiresAt: string;
  status: string;
  record: AppointmentRecord;
}

export const DEFAULT_CLINIC_SLOTS = ['10:00', '13:00', '16:00'];
const MAX_CAPACITY_PER_SLOT = 1; // Maksimal 1 pasien per slot jam (eksklusif/privat)
const MIN_BUFFER_MINUTES = 60; // Minimal buffer 1 jam sebelum slot dimulai untuk booking hari yang sama

/**
 * Gets the current date, time, and minutes from midnight in WITA (UTC+8, Asia/Makassar).
 */
export function getWitaDateTime(): { dateStr: string; timeStr: string; minutesFromMidnight: number } {
  const now = new Date();
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = dtf.formatToParts(now);
  const getPart = (type: string) => parts.find((p) => p.type === type)?.value || '00';

  const year = getPart('year');
  const month = getPart('month');
  const day = getPart('day');
  let hour = getPart('hour');
  if (hour === '24') hour = '00';
  const minute = getPart('minute');

  const dateStr = `${year}-${month}-${day}`;
  const timeStr = `${hour}:${minute}`;
  const minutesFromMidnight = parseInt(hour, 10) * 60 + parseInt(minute, 10);

  return { dateStr, timeStr, minutesFromMidnight };
}

/**
 * Resolves natural date terms into YYYY-MM-DD format (WITA / UTC+8 timezone).
 */
export function resolveNaturalDate(dateInput: string): string {
  const clean = (dateInput || '').trim().toLowerCase();
  const nowWita = getWitaDateTime();

  const formatDate = (d: Date) => {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const [y, m, d] = nowWita.dateStr.split('-').map(Number);
  // Noon in UTC avoids daylight/boundary shifting
  const baseDate = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));

  if (/^(hari ini|today)$/i.test(clean)) {
    return nowWita.dateStr;
  }

  if (/^(besok|tomorrow)$/i.test(clean)) {
    const tomorrow = new Date(baseDate.getTime() + 24 * 60 * 60 * 1000);
    return formatDate(tomorrow);
  }

  if (/^(lusa|day after tomorrow)$/i.test(clean)) {
    const lusa = new Date(baseDate.getTime() + 48 * 60 * 60 * 1000);
    return formatDate(lusa);
  }

  // Check if matches YYYY-MM-DD
  const isoMatch = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  // Check if matches DD-MM-YYYY or DD/MM/YYYY
  const idMatch = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (idMatch) {
    return `${idMatch[3]}-${idMatch[2].padStart(2, '0')}-${idMatch[1].padStart(2, '0')}`;
  }

  // Fallback to tomorrow if vague
  const defaultDate = new Date(baseDate.getTime() + 24 * 60 * 60 * 1000);
  return formatDate(defaultDate);
}

/**
 * Normalizes time string to HH:mm format (e.g. "10.00" -> "10:00", "jam 1 siang" -> "13:00").
 */
export function sanitizeTime(timeInput: string): string {
  let clean = (timeInput || '').trim().toLowerCase().replace('.', ':');

  if (/jam 1\b|1 siang|13/i.test(clean)) return '13:00';
  if (/jam 4\b|4 sore|16/i.test(clean)) return '16:00';
  if (/jam 10\b|10 pagi/i.test(clean)) return '10:00';

  const match = clean.match(/(\d{1,2}):(\d{2})/);
  if (match) {
    return `${match[1].padStart(2, '0')}:${match[2]}`;
  }

  const hourMatch = clean.match(/\b(\d{1,2})\b/);
  if (hourMatch) {
    let h = parseInt(hourMatch[1], 10);
    if (h < 7) h += 12; // e.g. "jam 1" -> 13:00
    return `${String(h).padStart(2, '0')}:00`;
  }

  return '10:00';
}

/**
 * Ensures standard slots are initialized for a specific date in SQLite.
 */
function ensureSlotsInitialized(dateStr: string): void {
  const db = getDatabase();

  // One-time auto migration in case existing records had max_capacity > 1
  try {
    db.prepare(`
      UPDATE appointment_slots
      SET max_capacity = ?
      WHERE max_capacity > ?
    `).run(MAX_CAPACITY_PER_SLOT, MAX_CAPACITY_PER_SLOT);
  } catch (e) {}

  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO appointment_slots (slot_date, slot_time, max_capacity, booked_count, is_active)
    VALUES (?, ?, ?, 0, 1)
  `);

  for (const t of DEFAULT_CLINIC_SLOTS) {
    insertStmt.run(dateStr, t, MAX_CAPACITY_PER_SLOT);
  }
}

export interface AvailableSlotsResult {
  resolvedDate: string;
  slots: string[];
  isToday: boolean;
  currentWitaTime: string;
  allPassedToday?: boolean;
  nextAvailableDate?: string;
  nextAvailableSlots?: string[];
  message?: string;
}

/**
 * Returns available time slots for a given date.
 * If date is TODAY, excludes slots that have passed or are within 1 hour buffer.
 * If all today's slots have passed, provides tomorrow's slots directly.
 */
export function getAvailableSlots(dateInput: string): AvailableSlotsResult {
  const resolvedDate = resolveNaturalDate(dateInput);
  const nowWita = getWitaDateTime();
  const isToday = resolvedDate === nowWita.dateStr;
  const isPastDate = resolvedDate < nowWita.dateStr;

  if (isPastDate) {
    const tomorrowStr = resolveNaturalDate('besok');
    const tomorrowRes = getAvailableSlots('besok');
    return {
      resolvedDate,
      slots: [],
      isToday: false,
      currentWitaTime: nowWita.timeStr,
      message: `Tanggal ${resolvedDate} sudah lewat kak.`,
      nextAvailableDate: tomorrowStr,
      nextAvailableSlots: tomorrowRes.slots,
    };
  }

  ensureSlotsInitialized(resolvedDate);

  const db = getDatabase();
  const rows: any = db.prepare(`
    SELECT slot_time FROM appointment_slots
    WHERE slot_date = ? AND booked_count < max_capacity AND is_active = 1
    ORDER BY slot_time ASC
  `).all(resolvedDate);

  let slots = rows.map((r: any) => r.slot_time as string);

  // If query is for TODAY, filter out past slots or slots within 1 hour preparation buffer
  if (isToday) {
    const cutoffMinutes = nowWita.minutesFromMidnight + MIN_BUFFER_MINUTES;

    slots = slots.filter((slotTime: string) => {
      const [sh, sm] = slotTime.split(':').map((x: string) => parseInt(x, 10));
      const slotMinutes = sh * 60 + sm;
      return slotMinutes >= cutoffMinutes;
    });

    if (slots.length === 0) {
      const tomorrowStr = resolveNaturalDate('besok');
      ensureSlotsInitialized(tomorrowStr);
      const tomorrowRows: any = db.prepare(`
        SELECT slot_time FROM appointment_slots
        WHERE slot_date = ? AND booked_count < max_capacity AND is_active = 1
        ORDER BY slot_time ASC
      `).all(tomorrowStr);
      const tomorrowSlots = tomorrowRows.map((r: any) => r.slot_time as string);

      return {
        resolvedDate,
        slots: [],
        isToday: true,
        currentWitaTime: nowWita.timeStr,
        allPassedToday: true,
        message: `Seluruh slot treatment untuk hari ini (${nowWita.dateStr}) sudah selesai atau tutup (saat ini pukul ${nowWita.timeStr} WITA).`,
        nextAvailableDate: tomorrowStr,
        nextAvailableSlots: tomorrowSlots,
      };
    }
  }

  return {
    resolvedDate,
    slots,
    isToday,
    currentWitaTime: nowWita.timeStr,
    allPassedToday: false,
  };
}

/**
 * Generates unique invoice number for Klinik Cantik Sehat (e.g. INV/KCS/20261117/4891).
 */
function generateUniqueInvoiceNumber(dateStr: string): string {
  const db = getDatabase();
  const cleanDate = dateStr.replace(/[^0-9]/g, '');
  for (let attempt = 0; attempt < 5; attempt++) {
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const code = `INV/KCS/${cleanDate}/${randomSuffix}`;
    const existing = db.prepare('SELECT id FROM appointments WHERE invoice_number = ?').get(code);
    if (!existing) {
      return code;
    }
  }
  return `INV/KCS/${cleanDate}/${Date.now().toString().slice(-4)}`;
}

/**
 * Generates unique booking code for Klinik Cantik Sehat (e.g. KCS-2026-4891).
 */
function generateUniqueCode(year: number): string {
  const db = getDatabase();
  for (let attempt = 0; attempt < 5; attempt++) {
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const code = `KCS-${year}-${randomSuffix}`;
    const existing = db.prepare('SELECT id FROM appointments WHERE booking_code = ?').get(code);
    if (!existing) {
      return code;
    }
  }
  return `KCS-${year}-${Date.now().toString().slice(-4)}`;
}

/**
 * Creates and registers an appointment in the clinic database (status: pending_payment, 30m window).
 */
export async function createAppointment(params: CreateAppointmentParams): Promise<AppointmentResult> {
  const db = getDatabase();
  const year = new Date().getFullYear();
  const nowWita = getWitaDateTime();
  const cleanDate = resolveNaturalDate(params.appointment_date);
  const cleanTime = sanitizeTime(params.appointment_time);
  const treatmentName = params.treatment_name || 'Facial Treatment All-in-One';
  const price = config.TREATMENT_PRICE_FACIAL || 150000;
  const dpAmount = config.DP_AMOUNT || 50000;
  const remainingAmount = Math.max(0, price - dpAmount);

  // 1. Validasi: Tolak tanggal lampau
  if (cleanDate < nowWita.dateStr) {
    throw new Error(`Tanggal ${cleanDate} sudah lewat kak. Silakan pilih tanggal hari ini atau besok ya.`);
  }

  // 2. Validasi: Untuk hari ini, tolak jam yang sudah lewat atau kurang dari 1 jam persiapan
  if (cleanDate === nowWita.dateStr) {
    const [sh, sm] = cleanTime.split(':').map((x) => parseInt(x, 10));
    const slotMinutes = sh * 60 + sm;
    const cutoffMinutes = nowWita.minutesFromMidnight + MIN_BUFFER_MINUTES;

    if (slotMinutes < cutoffMinutes) {
      if (slotMinutes <= nowWita.minutesFromMidnight) {
        throw new Error(
          `Slot jam ${cleanTime} untuk hari ini sudah lewat (saat ini pukul ${nowWita.timeStr} WITA) kak. Silakan pilih jadwal lain atau untuk besok ya.`
        );
      } else {
        throw new Error(
          `Untuk reservasi hari ini batas minimal 1 jam sebelum jadwal kak (saat ini pukul ${nowWita.timeStr} WITA). Slot jam ${cleanTime} sudah ditutup agar terapis sempat persiapan. Silakan pilih slot berikutnya ya.`
        );
      }
    }
  }

  ensureSlotsInitialized(cleanDate);

  // Solusi 1: Atomic conditional update (kunci slot secara atomik jika kuota masih cukup)
  const claimRes = db.prepare(`
    UPDATE appointment_slots
    SET booked_count = booked_count + 1
    WHERE slot_date = ? AND slot_time = ? AND booked_count < max_capacity AND is_active = 1
  `).run(cleanDate, cleanTime);

  if (claimRes.changes === 0) {
    const remaining = getAvailableSlots(cleanDate);
    if (remaining.slots.length > 0) {
      throw new Error(
        `Slot jam ${cleanTime} untuk tanggal ${cleanDate} sudah penuh terisi kak. Slot lain yang masih tersedia: jam ${remaining.slots.join(', ')} WITA. Mau pilih jam yang mana kak? ✨`
      );
    } else if (remaining.nextAvailableSlots && remaining.nextAvailableDate) {
      throw new Error(
        `Slot jam ${cleanTime} dan seluruh slot pada tanggal ${cleanDate} sudah penuh terisi kak. Untuk tanggal ${remaining.nextAvailableDate} masih tersedia slot jam ${remaining.nextAvailableSlots.join(', ')} WITA. Mau ambil jadwal besok kak? ✨`
      );
    } else {
      throw new Error(`Slot jam ${cleanTime} untuk tanggal ${cleanDate} sudah penuh terisi kak. Silakan pilih tanggal lain ya kak.`);
    }
  }

  const bookingCode = generateUniqueCode(year);
  const invoiceNumber = generateUniqueInvoiceNumber(cleanDate);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + (config.PAYMENT_WINDOW_MINUTES || 30) * 60 * 1000).toISOString();

  // Solusi 3: Insert appointment dilindungi partial UNIQUE index (idx_unique_active_appointment_slot)
  const insertStmt = db.prepare(`
    INSERT INTO appointments (
      booking_code, invoice_number, patient_name, phone_wa, treatment_name,
      appointment_date, appointment_time, price, dp_amount, remaining_amount,
      expires_at, status, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?, ?, ?)
  `);

  try {
    insertStmt.run(
      bookingCode,
      invoiceNumber,
      params.patient_name,
      params.phone_wa,
      treatmentName,
      cleanDate,
      cleanTime,
      price,
      dpAmount,
      remainingAmount,
      expiresAt,
      params.notes || '',
      nowIso,
      nowIso
    );
  } catch (err: any) {
    // Rollback atomic slot reservation jika insert gagal
    db.prepare(`
      UPDATE appointment_slots
      SET booked_count = MAX(0, booked_count - 1)
      WHERE slot_date = ? AND slot_time = ?
    `).run(cleanDate, cleanTime);

    if (err.message && err.message.includes('UNIQUE constraint failed')) {
      const remaining = getAvailableSlots(cleanDate);
      throw new Error(
        `Slot jam ${cleanTime} untuk tanggal ${cleanDate} sudah baru saja dipesan oleh pasien lain kak. Slot lain yang masih tersedia: jam ${remaining.slots.join(', ')} WITA. Mau pilih jam yang mana kak? ✨`
      );
    }
    throw err;
  }

  const record: AppointmentRecord = {
    booking_code: bookingCode,
    invoice_number: invoiceNumber,
    patient_name: params.patient_name,
    phone_wa: params.phone_wa,
    treatment_name: treatmentName,
    appointment_date: cleanDate,
    appointment_time: cleanTime,
    price,
    dp_amount: dpAmount,
    remaining_amount: remainingAmount,
    expires_at: expiresAt,
    status: 'pending_payment',
    notes: params.notes || '',
    created_at: nowIso,
    updated_at: nowIso,
  };

  console.log(`✅ [AppointmentService] Booked (Pending DP): ${bookingCode} (${invoiceNumber}) for ${params.patient_name} on ${cleanDate} at ${cleanTime}`);

  return {
    bookingCode,
    invoiceNumber,
    patientName: params.patient_name,
    phoneWa: params.phone_wa,
    treatmentName,
    appointmentDate: cleanDate,
    appointmentTime: cleanTime,
    price,
    dpAmount,
    remainingAmount,
    expiresAt,
    status: 'pending_payment',
    record,
  };
}

/**
 * Cancels an active appointment (confirmed or pending) and frees up the slot.
 */
export async function cancelAppointment(
  phoneOrCode: string,
  bookingCode?: string
): Promise<{ success: boolean; message: string; appointment?: AppointmentRecord }> {
  const db = getDatabase();

  let appointment: any = null;
  const targetCode = bookingCode || (phoneOrCode && (phoneOrCode.toUpperCase().startsWith('KCS-') || phoneOrCode.includes('-')) ? phoneOrCode : undefined);
  if (targetCode) {
    appointment = db.prepare(`
      SELECT * FROM appointments WHERE booking_code = ? AND status IN ('confirmed', 'pending_payment')
    `).get(targetCode.toUpperCase().trim());
  } else {
    appointment = db.prepare(`
      SELECT * FROM appointments WHERE phone_wa = ? AND status IN ('confirmed', 'pending_payment')
      ORDER BY id DESC LIMIT 1
    `).get(phoneOrCode);
  }

  if (!appointment) {
    return {
      success: false,
      message: 'Tidak ditemukan jadwal booking aktif atas nomor atau kode ini.',
    };
  }

  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE appointments
    SET status = 'cancelled', updated_at = ?
    WHERE id = ?
  `).run(nowIso, appointment.id);

  // Decrement slot booked count
  db.prepare(`
    UPDATE appointment_slots
    SET booked_count = MAX(0, booked_count - 1)
    WHERE slot_date = ? AND slot_time = ?
  `).run(appointment.appointment_date, appointment.appointment_time);

  console.log(`❌ [AppointmentService] Cancelled booking: ${appointment.booking_code}`);

  return {
    success: true,
    message: `Booking ${appointment.booking_code} atas nama ${appointment.patient_name} pada ${appointment.appointment_date} jam ${appointment.appointment_time} berhasil dibatalkan.`,
    appointment: appointment as AppointmentRecord,
  };
}

/**
 * Reschedules an active appointment to a new date/time.
 */
export async function rescheduleAppointment(
  phoneWa: string,
  newDateInput: string,
  newTimeInput: string,
  bookingCode?: string
): Promise<{ success: boolean; message: string; appointment?: AppointmentRecord }> {
  const db = getDatabase();

  let appointment: any = null;
  if (bookingCode) {
    appointment = db.prepare(`
      SELECT * FROM appointments WHERE booking_code = ? AND status IN ('confirmed', 'pending_payment')
    `).get(bookingCode);
  } else {
    appointment = db.prepare(`
      SELECT * FROM appointments WHERE phone_wa = ? AND status IN ('confirmed', 'pending_payment')
      ORDER BY id DESC LIMIT 1
    `).get(phoneWa);
  }

  if (!appointment) {
    return {
      success: false,
      message: 'Tidak ditemukan jadwal booking aktif untuk di-reschedule.',
    };
  }

  const nowWita = getWitaDateTime();
  const newDate = resolveNaturalDate(newDateInput);
  const newTime = sanitizeTime(newTimeInput);

  // 1. Validasi: Tolak tanggal lampau
  if (newDate < nowWita.dateStr) {
    return {
      success: false,
      message: `Tanggal ${newDate} sudah lewat kak. Silakan pilih tanggal hari ini atau besok ya.`,
    };
  }

  // 2. Validasi: Untuk hari ini, tolak jam yang sudah lewat atau kurang dari 1 jam persiapan
  if (newDate === nowWita.dateStr) {
    const [sh, sm] = newTime.split(':').map((x) => parseInt(x, 10));
    const slotMinutes = sh * 60 + sm;
    const cutoffMinutes = nowWita.minutesFromMidnight + MIN_BUFFER_MINUTES;

    if (slotMinutes < cutoffMinutes) {
      return {
        success: false,
        message: `Slot jam ${newTime} untuk hari ini sudah tidak tersedia karena jadwal sudah lewat atau kurang dari batas persiapan 1 jam (saat ini pukul ${nowWita.timeStr} WITA) kak.`,
      };
    }
  }

  ensureSlotsInitialized(newDate);

  // Solusi 1: Atomic conditional update on the new slot
  const claimRes = db.prepare(`
    UPDATE appointment_slots
    SET booked_count = booked_count + 1
    WHERE slot_date = ? AND slot_time = ? AND booked_count < max_capacity AND is_active = 1
  `).run(newDate, newTime);

  if (claimRes.changes === 0) {
    const remaining = getAvailableSlots(newDate);
    const altText =
      remaining.slots.length > 0
        ? `Slot yang masih kosong: jam ${remaining.slots.join(', ')} WITA.`
        : remaining.nextAvailableSlots && remaining.nextAvailableDate
        ? `Untuk tanggal ${remaining.nextAvailableDate} tersedia jam ${remaining.nextAvailableSlots.join(', ')} WITA.`
        : 'Silakan pilih tanggal lain ya kak.';
    return {
      success: false,
      message: `Maaf kak, slot tanggal ${newDate} jam ${newTime} sudah penuh terisi. ${altText}`,
    };
  }

  const nowIso = new Date().toISOString();

  // Solusi 3: Try updating appointment with rollback if constraint fails
  try {
    db.prepare(`
      UPDATE appointments
      SET appointment_date = ?, appointment_time = ?, updated_at = ?
      WHERE id = ?
    `).run(newDate, newTime, nowIso, appointment.id);
  } catch (err: any) {
    // Rollback new slot claim if update fails
    db.prepare(`
      UPDATE appointment_slots
      SET booked_count = MAX(0, booked_count - 1)
      WHERE slot_date = ? AND slot_time = ?
    `).run(newDate, newTime);

    return {
      success: false,
      message: `Maaf kak, slot tanggal ${newDate} jam ${newTime} baru saja dipesan oleh pasien lain. Silakan pilih jadwal lain ya.`,
    };
  }

  // Free old slot
  db.prepare(`
    UPDATE appointment_slots
    SET booked_count = MAX(0, booked_count - 1)
    WHERE slot_date = ? AND slot_time = ?
  `).run(appointment.appointment_date, appointment.appointment_time);

  console.log(`🔄 [AppointmentService] Rescheduled booking: ${appointment.booking_code} to ${newDate} at ${newTime}`);

  return {
    success: true,
    message: `Jadwal ${appointment.booking_code} atas nama ${appointment.patient_name} berhasil dipindah ke ${newDate} jam ${newTime} WITA.`,
    appointment: {
      ...appointment,
      appointment_date: newDate,
      appointment_time: newTime,
      updated_at: nowIso,
    },
  };
}

export function listAllAppointments(): AppointmentRecord[] {
  const db = getDatabase();
  const rows: any = db.prepare(`SELECT * FROM appointments ORDER BY id DESC`).all();
  return rows as AppointmentRecord[];
}

/**
 * Confirms payment for an appointment (admin verification shortcut #lunas or automated).
 */
export async function confirmPayment(
  codeOrPhone: string
): Promise<{ success: boolean; message: string; appointment?: AppointmentRecord }> {
  const db = getDatabase();
  const clean = codeOrPhone.trim().toUpperCase();

  // Try matching by booking_code, invoice_number, or phone (both pending_payment and expired)
  let appointment: any = db.prepare(`
    SELECT * FROM appointments
    WHERE (booking_code = ? OR invoice_number = ? OR phone_wa LIKE ?)
      AND status IN ('pending_payment', 'expired')
    ORDER BY id DESC LIMIT 1
  `).get(clean, clean, `%${clean}%`);

  if (!appointment) {
    const already: any = db.prepare(`
      SELECT * FROM appointments
      WHERE (booking_code = ? OR invoice_number = ? OR phone_wa LIKE ?)
        AND status = 'confirmed'
      ORDER BY id DESC LIMIT 1
    `).get(clean, clean, `%${clean}%`);

    if (already) {
      return {
        success: true,
        message: `Booking ${already.booking_code} atas nama ${already.patient_name} sudah berstatus LUNAS/CONFIRMED sebelumnya.`,
        appointment: already as AppointmentRecord,
      };
    }

    return {
      success: false,
      message: `Tidak ditemukan booking aktif berstatus pending DP atau expired untuk "${codeOrPhone}".`,
    };
  }

  const wasExpired = appointment.status === 'expired';

  // If the booking was expired, its slot was previously released back to public.
  // We MUST atomically try to re-claim the slot before confirming!
  if (wasExpired) {
    ensureSlotsInitialized(appointment.appointment_date);
    const claimRes = db.prepare(`
      UPDATE appointment_slots
      SET booked_count = booked_count + 1
      WHERE slot_date = ? AND slot_time = ? AND booked_count < max_capacity AND is_active = 1
    `).run(appointment.appointment_date, appointment.appointment_time);

    if (claimRes.changes === 0) {
      return {
        success: false,
        message: `⚠️ Gagal konfirmasi booking ${appointment.booking_code} (status sebelumnya expired): Slot tanggal ${appointment.appointment_date} jam ${appointment.appointment_time} WITA sudah terlanjur diisi oleh reservasi lain. Silakan tawarkan jadwal lain (reschedule) ke kak ${appointment.patient_name}.`,
      };
    }
  }

  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE appointments
    SET status = 'confirmed', updated_at = ?
    WHERE id = ?
  `).run(nowIso, appointment.id);

  appointment.status = 'confirmed';
  appointment.updated_at = nowIso;

  console.log(`✅ [AppointmentService] Payment CONFIRMED for ${appointment.booking_code} (${appointment.patient_name}) [WasExpired: ${wasExpired}]`);

  // 1. Sync to Google Calendar
  const calRes = await syncAppointmentToGoogleCalendar(appointment);
  const calNote = calRes.success
    ? `\n📅 *Google Calendar:* Jadwal telah otomatis tersimpan di kalender Google klinik.`
    : `\n📅 *Simpan ke Google Calendar:* ${calRes.fallbackUrl}`;

  // 2. Send confirmation message to patient via WhatsApp
  const patientMsg =
    `🌸 *ALHAMDULILLAH, PEMBAYARAN DP TERVERIFIKASI!* ✨\n\n` +
    `Halo kak *${appointment.patient_name}*, pembayaran DP komitmen sebesar *Rp ${appointment.dp_amount.toLocaleString('id-ID')}* telah diverifikasi.\n\n` +
    `📌 *Kode Booking:* ${appointment.booking_code}\n` +
    `💆‍♀️ *Treatment:* ${appointment.treatment_name}\n` +
    `📅 *Jadwal:* ${appointment.appointment_date} pukul ${appointment.appointment_time} WITA\n` +
    `💰 *Sisa Tagihan di Kasir:* Rp ${appointment.remaining_amount.toLocaleString('id-ID')}\n` +
    `${calNote}\n\n` +
    `Slot kakak telah *resmi terkunci 100%*. Mohon hadir 10 menit sebelum jadwal ya kak. Sampai jumpa di Klinik Cantik Sehat! 💆‍♀️✨`;

  sendTextMessage(appointment.phone_wa, patientMsg).catch(() => {});

  // 3. Alert WhatsApp Admin
  sendAdminAlert(
    `✅ *[PEMBAYARAN DP TERKONFIRMASI]*\n\n` +
    `📌 *Kode Booking:* \`${appointment.booking_code}\`\n` +
    `👤 *Pasien:* ${appointment.patient_name}\n` +
    `📱 *WhatsApp:* +${appointment.phone_wa}\n` +
    `📅 *Jadwal:* ${appointment.appointment_date} jam ${appointment.appointment_time} WITA\n` +
    `💵 *DP Lunas:* Rp ${appointment.dp_amount.toLocaleString('id-ID')}\n` +
    `💰 *Sisa di Kasir:* Rp ${appointment.remaining_amount.toLocaleString('id-ID')}\n` +
    `📅 *Google Calendar:* ${calRes.message || 'Tersimpan'}` +
    (wasExpired ? `\nℹ️ *Catatan:* Booking sebelumnya expired, slot berhasil direbut/dikunci kembali.` : '')
  ).catch(() => {});

  const statusNote = wasExpired
    ? ` (Slot sebelumnya expired berhasil diklaim kembali & terkunci).`
    : ` Slot resmi terkunci permanen.`;

  return {
    success: true,
    message: `Pembayaran DP Rp ${appointment.dp_amount.toLocaleString('id-ID')} untuk booking ${appointment.booking_code} (${appointment.patient_name}) berhasil diverifikasi!${statusNote}`,
    appointment: appointment as AppointmentRecord,
  };
}

/**
 * Background auto-expiry worker to cancel unconfirmed bookings after PAYMENT_WINDOW_MINUTES,
 * freeing up the slot in SQLite so serious customers can book.
 */
export async function processExpiredBookings(): Promise<AppointmentRecord[]> {
  const db = getDatabase();
  const nowIso = new Date().toISOString();

  // Expire overdue bookings
  const expiredRows: any[] = db.prepare(`
    SELECT * FROM appointments
    WHERE status = 'pending_payment' AND expires_at IS NOT NULL AND expires_at <= ?
  `).all(nowIso);

  if (!expiredRows || expiredRows.length === 0) {
    return [];
  }

  const expiredList: AppointmentRecord[] = [];

  for (const row of expiredRows) {
    // 1. Mark status as expired
    db.prepare(`
      UPDATE appointments
      SET status = 'expired', updated_at = ?
      WHERE id = ?
    `).run(nowIso, row.id);

    // 2. Decrement slot booked_count to release the slot back to the public
    db.prepare(`
      UPDATE appointment_slots
      SET booked_count = MAX(0, booked_count - 1)
      WHERE slot_date = ? AND slot_time = ?
    `).run(row.appointment_date, row.appointment_time);

    console.log(`⏰ [AutoExpiry] Booking ${row.booking_code} expired. Freed slot ${row.appointment_date} ${row.appointment_time}.`);

    // 3. Patient notification is SILENT (per clinic policy: do not send message to client on expiry)

    // 4. Alert Admin with note that admin can still confirm if patient transfers late
    sendAdminAlert(
      `⏰ *[SLOT EXPIRED & DILEPAS KEMBALI]*\n\n` +
      `📌 *Kode Booking:* \`${row.booking_code}\`\n` +
      `👤 *Pasien:* ${row.patient_name}\n` +
      `📱 *WA:* +${row.phone_wa}\n` +
      `📅 *Jadwal:* ${row.appointment_date} jam ${row.appointment_time} WITA\n` +
      `⚠️ *Keterangan:* Melewati batas waktu ${config.PAYMENT_WINDOW_MINUTES} menit tanpa transfer DP. Kuota slot otomatis dibuka kembali untuk umum.\n\n` +
      `ℹ️ *Info Admin:* Jika pasien transfer terlambat, admin tetap bisa konfirmasi via:\n` +
      `\`#lunas ${row.booking_code}\`\n` +
      `_(selama slot belum diisi orang lain)_`
    ).catch(() => {});

    expiredList.push(row as AppointmentRecord);
  }

  return expiredList;
}

export function getAppointmentByCodeOrPhone(query: string): AppointmentRecord | null {
  const db = getDatabase();
  const clean = query.trim().toUpperCase();
  const row: any = db.prepare(`
    SELECT * FROM appointments
    WHERE booking_code = ? OR invoice_number = ? OR phone_wa LIKE ?
    ORDER BY id DESC LIMIT 1
  `).get(clean, clean, `%${clean}%`);
  return (row as AppointmentRecord) || null;
}

/**
 * Returns formatted Admin cheatsheet for /help or #help command.
 */
export function getAdminHelpText(): string {
  return (
    `🌸 *PANDUAN PERINTAH ADMIN - KLINIK CANTIK SEHAT* 🌸\n` +
    `_(Ketik \`/help\` atau \`#help\` kapan saja untuk membuka panduan ini)_\n\n` +
    `✅ *1. KONFIRMASI PEMBAYARAN DP*\n` +
    `• Format: \`#lunas <KODE_BOOKING>\`\n` +
    `  Contoh: \`#lunas KCS-2026-9068\`\n` +
    `  Fungsi: Mengunci slot privat 100%, memasukkan jadwal ke Google Calendar, dan mengirim pesan sukses ke pasien.\n\n` +
    `❌ *2. PEMBATALAN BOOKING*\n` +
    `• Format: \`#batal <KODE_BOOKING>\`\n` +
    `  Contoh: \`#batal KCS-2026-9068\`\n` +
    `  Fungsi: Membatalkan reservasi dan otomatis melepaskan slot kembali agar bisa dibooking pasien lain.\n\n` +
    `📅 *3. CEK DAFTAR JADWAL AKTIF*\n` +
    `• Ketik: \`#jadwal\` atau \`#cek\`\n` +
    `  Fungsi: Menampilkan seluruh reservasi aktif hari ini dan mendatang beserta status pembayarannya.\n\n` +
    `👤 *4. AMBIL ALIH CHAT (HUMAN HANDOVER)*\n` +
    `• Cukup balas chat pasien langsung. Bot otomatis diam selama 12 jam.\n` +
    `• Untuk mengaktifkan bot kembali kapan saja, ketik: \`#bot\` atau \`#selesai\`.\n\n` +
    `💡 *Tips:* Semua teks berlatar abu-abu (\`seperti ini\`) bisa langsung di-tap untuk disalin di WhatsApp!`
  );
}

/**
 * Summarizes all upcoming active appointments for admin review.
 */
export function getActiveBookingsSummary(): string {
  const db = getDatabase();
  const rows: any[] = db.prepare(`
    SELECT * FROM appointments
    WHERE status IN ('pending_payment', 'confirmed')
    ORDER BY appointment_date ASC, appointment_time ASC
    LIMIT 20
  `).all();

  if (rows.length === 0) {
    return '🌸 Saat ini belum ada reservasi aktif (hari ini / mendatang). Seluruh slot masih terbuka.';
  }

  let text = `📋 *DAFTAR RESERVASI AKTIF - KLINIK CANTIK SEHAT* 💆‍♀️\n\n`;
  for (const b of rows) {
    const statusLabel = b.status === 'confirmed' ? '✅ LUNAS DP' : '⏳ PENDING DP';
    text += `• *${b.appointment_date}* jam *${b.appointment_time} WITA*\n`;
    text += `  👤 Pasien: ${b.patient_name} (+${b.phone_wa})\n`;
    text += `  💆‍♀️ Treatment: ${b.treatment_name}\n`;
    text += `  📌 Kode: \`${b.booking_code}\` | [${statusLabel}]\n`;
    if (b.status === 'pending_payment') {
      text += `  👉 Konfirmasi: \`#lunas ${b.booking_code}\`\n`;
    }
    text += `\n`;
  }
  text += `💡 *Tips:* Tap teks perintah \`#lunas ...\` atau \`#batal ...\` untuk langsung menyalin.`;
  return text;
}
