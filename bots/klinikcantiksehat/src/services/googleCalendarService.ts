import fs from 'node:fs';
import path from 'node:path';
import { calendar, auth } from '@googleapis/calendar';
import { AppointmentRecord } from '../db/sqlite.js';
import { config } from '../config.js';

export interface CalendarEventResult {
  success: boolean;
  eventId?: string;
  htmlLink?: string;
  fallbackUrl: string;
  message?: string;
}

/**
 * Calculates end time (+75 minutes) given HH:mm time string.
 */
export function calculateEndTime(timeStr: string, durationMinutes = 75): string {
  const [h, m] = (timeStr || '10:00').split(':').map((x) => parseInt(x, 10));
  const totalMinutes = h * 60 + m + durationMinutes;
  const endH = Math.floor(totalMinutes / 60) % 24;
  const endM = totalMinutes % 60;
  return `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
}

/**
 * Generates a direct "Add to Google Calendar" web link for quick 1-click addition.
 */
export function generateGoogleCalendarUrl(booking: any): string {
  const dateStr = booking.appointment_date || booking.date || '';
  const timeStr = booking.appointment_time || booking.time || '10:00';
  const patientName = booking.patient_name || booking.patientName || 'Pasien';
  const bookingCode = booking.booking_code || booking.bookingCode || 'KCS';
  const phoneWa = booking.phone_wa || booking.phoneWa || '';
  const treatmentName = booking.treatment_name || booking.treatmentName || 'Facial Treatment';
  const price = booking.price || 150000;
  const dpAmount = booking.dp_amount || booking.dpAmount || 50000;
  const remainingAmount = booking.remaining_amount || booking.remainingAmount || 100000;
  const invoiceNumber = booking.invoice_number || booking.invoiceNumber || '-';

  const [y, m, d] = (dateStr || '2026-01-01').split('-');
  const [sh, sm] = (timeStr || '10:00').split(':');
  const endTime = calculateEndTime(timeStr);
  const [eh, em] = endTime.split(':');

  // Convert WITA (UTC+8) to UTC for google calendar TEMPLATE link format: YYYYMMDDTHHmmSSZ
  const startUtc = new Date(Date.UTC(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10), parseInt(sh, 10) - 8, parseInt(sm, 10), 0));
  const endUtc = new Date(Date.UTC(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10), parseInt(eh, 10) - 8, parseInt(em, 10), 0));

  const formatUtcIso = (date: Date) =>
    date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

  const datesParam = `${formatUtcIso(startUtc)}/${formatUtcIso(endUtc)}`;
  const title = encodeURIComponent(`💆‍♀️ Facial: ${patientName} (${bookingCode})`);
  const details = encodeURIComponent(
    `Jadwal Facial Treatment di ${config.BUSINESS_NAME}\n` +
    `👤 Pasien: ${patientName}\n` +
    `📱 WhatsApp: +${phoneWa}\n` +
    `💆‍♀️ Tindakan: ${treatmentName}\n` +
    `💰 Total: Rp ${price.toLocaleString('id-ID')} (DP Rp ${dpAmount.toLocaleString('id-ID')} LUNAS, Sisa Rp ${remainingAmount.toLocaleString('id-ID')} di kasir)\n` +
    `📌 Kode Booking: ${bookingCode}\n` +
    `📄 Invoice: ${invoiceNumber}`
  );
  const location = encodeURIComponent(config.CLINIC_ADDRESS);

  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${datesParam}&details=${details}&location=${location}&ctz=Asia%2FMakassar`;
}

/**
 * Synchronizes confirmed appointment to Google Calendar via Service Account API.
 * Gracefully falls back to 1-click calendar URL if credentials are not present.
 */
export async function syncAppointmentToGoogleCalendar(
  booking: AppointmentRecord
): Promise<CalendarEventResult> {
  const fallbackUrl = generateGoogleCalendarUrl(booking);
  const keyPath = path.resolve(config.GOOGLE_SERVICE_ACCOUNT_KEY_PATH);

  if (!fs.existsSync(keyPath)) {
    console.log(
      `ℹ️ [GoogleCalendar] Service account file not found at ${keyPath}. Using 1-click calendar link.`
    );
    return {
      success: false,
      fallbackUrl,
      message: 'Kredensial Service Account belum terpasang. Tautan kalender langsung disediakan.',
    };
  }

  try {
    const authClient = new auth.GoogleAuth({
      keyFile: keyPath,
      scopes: ['https://www.googleapis.com/auth/calendar.events'],
    });

    const calClient = calendar({ version: 'v3', auth: authClient });
    const endTime = calculateEndTime(booking.appointment_time);

    const startDateTime = `${booking.appointment_date}T${booking.appointment_time}:00+08:00`;
    const endDateTime = `${booking.appointment_date}T${endTime}:00+08:00`;

    const event = {
      summary: `💆‍♀️ Facial: ${booking.patient_name} (${booking.booking_code})`,
      description:
        `Jadwal Facial Treatment di ${config.BUSINESS_NAME}\n\n` +
        `👤 Pasien: ${booking.patient_name}\n` +
        `📱 WhatsApp: +${booking.phone_wa}\n` +
        `💆‍♀️ Tindakan: ${booking.treatment_name}\n` +
        `💰 Tarif: Rp ${booking.price.toLocaleString('id-ID')} (DP Rp ${booking.dp_amount.toLocaleString('id-ID')} LUNAS, Sisa Rp ${booking.remaining_amount.toLocaleString('id-ID')} di kasir)\n` +
        `📌 Kode Booking: ${booking.booking_code}\n` +
        `📄 Invoice: ${booking.invoice_number || '-'}\n` +
        `✅ Status: LUNAS / CONFIRMED`,
      location: config.CLINIC_ADDRESS,
      start: {
        dateTime: startDateTime,
        timeZone: 'Asia/Makassar',
      },
      end: {
        dateTime: endDateTime,
        timeZone: 'Asia/Makassar',
      },
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'popup', minutes: 120 }, // 2 hours before
          { method: 'popup', minutes: 30 },  // 30 mins before
        ],
      },
    };

    const res = await calClient.events.insert({
      calendarId: config.GOOGLE_CALENDAR_ID,
      requestBody: event,
    });

    console.log(`📅 [GoogleCalendar] Event created successfully! ID: ${res.data.id}`);

    return {
      success: true,
      eventId: res.data.id || undefined,
      htmlLink: res.data.htmlLink || undefined,
      fallbackUrl,
      message: 'Jadwal berhasil disinkronkan ke Google Calendar klinik.',
    };
  } catch (err: any) {
    console.warn(`⚠️ [GoogleCalendar] Failed to insert event into Google Calendar: ${err.message}`);
    return {
      success: false,
      fallbackUrl,
      message: `Sinkronisasi Google Calendar API gagal (${err.message}). Tautan kalender langsung disediakan.`,
    };
  }
}
