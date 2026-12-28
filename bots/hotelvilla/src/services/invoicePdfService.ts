import PDFDocument from 'pdfkit';
import { BookingRecord } from '../services/bookingService.js';
import { config } from '../config.js';

export function generateInvoicePdf(booking: BookingRecord): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 40,
        info: {
          Title: `Invoice - ${booking.invoice_number}`,
          Author: config.BUSINESS_NAME,
          Subject: 'Invoice Reservasi Direct Booking',
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (err) => reject(err));

      // Palette: Deep Slate & Warm Sand
      const primarySlate = '#0F172A';
      const accentBg = '#F8FAFC';
      const darkText = '#1E293B';
      const grayText = '#475569';
      const borderGray = '#CBD5E1';
      const warningBg = '#FEF3C7';
      const warningText = '#92400E';
      const successBg = '#D1FAE5';
      const successText = '#065F46';

      // 1. Header Banner
      doc.rect(40, 40, 515, 76).fill(primarySlate);

      doc.fillColor('#FFFFFF')
        .fontSize(17)
        .font('Helvetica-Bold')
        .text(config.BUSINESS_NAME.toUpperCase(), 55, 52);

      doc.fontSize(8.5)
        .font('Helvetica')
        .fillColor('#CBD5E1')
        .text(config.PROPERTY_LOCATION, 55, 74)
        .text(`Check-in: ${config.CHECK_IN_TIME} | Check-out: ${config.CHECK_OUT_TIME}`, 55, 86)
        .text(`WhatsApp Concierge: +${config.ADMIN_WA_NUMBER}`, 55, 98);

      doc.fontSize(14)
        .font('Helvetica-Bold')
        .fillColor('#FFFFFF')
        .text('DIRECT BOOKING INVOICE', 310, 54, { align: 'right', width: 230 });

      doc.fontSize(9)
        .font('Helvetica')
        .fillColor('#CBD5E1')
        .text(booking.invoice_number, 310, 74, { align: 'right', width: 230 });

      // 2. Guest & Stay Info Box
      const gridY = 128;
      doc.rect(40, gridY, 515, 92).fillAndStroke(accentBg, borderGray);

      doc.fillColor(grayText).fontSize(8).font('Helvetica-Bold').text('DATA TAMU:', 55, gridY + 12);
      doc.fillColor(darkText).fontSize(10).font('Helvetica-Bold').text(booking.guest_name, 55, gridY + 25);
      doc.fillColor(grayText).fontSize(8.5).font('Helvetica').text(`WhatsApp: +${booking.guest_phone}`, 55, gridY + 40);
      doc.text(`Jumlah Tamu: ${booking.guests} orang`, 55, gridY + 53);
      if (booking.notes) {
        doc.fontSize(8).text(`Catatan: ${booking.notes}`, 55, gridY + 67, { width: 235 });
      }

      doc.fillColor(grayText).fontSize(8).font('Helvetica-Bold').text('RINCIAN INAP:', 310, gridY + 12);
      doc.fillColor(darkText).fontSize(9).font('Helvetica')
        .text('Kode Booking:', 310, gridY + 25)
        .font('Helvetica-Bold').text(booking.code, 395, gridY + 25);

      doc.font('Helvetica')
        .text('Check-in / Out:', 310, gridY + 39)
        .font('Helvetica-Bold').text(`${booking.check_in} s/d ${booking.check_out}`, 395, gridY + 39);

      doc.font('Helvetica')
        .text('Durasi Inap:', 310, gridY + 53)
        .font('Helvetica-Bold').text(`${booking.nights} malam`, 395, gridY + 53);

      const isConfirmed = booking.status === 'confirmed' || booking.status === 'checked_in';
      const statusLabel = isConfirmed
        ? `DP ${config.DP_PERCENTAGE}% TERVERIFIKASI`
        : `MENUNGGU TRANSFER DP (${config.DP_PERCENTAGE}%)`;
      doc.rect(310, gridY + 68, 220, 16).fill(isConfirmed ? successBg : warningBg);
      doc.fillColor(isConfirmed ? successText : warningText)
        .fontSize(7.5)
        .font('Helvetica-Bold')
        .text(`STATUS: ${statusLabel}`, 315, gridY + 72);

      // 3. Pricing Table
      const tableY = 236;
      doc.rect(40, tableY, 515, 24).fill('#E2E8F0');
      doc.fillColor(darkText).fontSize(8.5).font('Helvetica-Bold')
        .text('UNIT & KETERANGAN', 50, tableY + 8)
        .text('MALAM', 300, tableY + 8)
        .text('TARIF/MALAM', 360, tableY + 8)
        .text('SUBTOTAL', 460, tableY + 8, { align: 'right', width: 85 });

      const rowY = tableY + 32;
      doc.fillColor(darkText).fontSize(9.5).font('Helvetica-Bold').text(booking.unit_name, 50, rowY);
      doc.fillColor(grayText).fontSize(8).font('Helvetica')
        .text(`Direct Booking Rate (${booking.guests} tamu)`, 50, rowY + 14);

      doc.fillColor(darkText).fontSize(9).font('Helvetica')
        .text(`${booking.nights} malam`, 300, rowY + 4)
        .text(`Rp ${booking.direct_rate.toLocaleString('id-ID')}`, 360, rowY + 4)
        .font('Helvetica-Bold')
        .text(`Rp ${booking.total_direct.toLocaleString('id-ID')}`, 450, rowY + 4, { align: 'right', width: 95 });

      doc.moveTo(40, rowY + 34).lineTo(555, rowY + 34).strokeColor(borderGray).lineWidth(1).stroke();

      // 4. Payment Summary
      const sumY = rowY + 46;
      doc.fillColor(grayText).fontSize(9).font('Helvetica').text('Total Tarif Menginap', 300, sumY);
      doc.fillColor(darkText).font('Helvetica-Bold')
        .text(`Rp ${booking.total_direct.toLocaleString('id-ID')}`, 450, sumY, { align: 'right', width: 95 });

      doc.rect(295, sumY + 24, 260, 24).fill(primarySlate);
      doc.fillColor('#FFFFFF').fontSize(9.5).font('Helvetica-Bold')
        .text(`DP WAJIB (${config.DP_PERCENTAGE}%)`, 305, sumY + 31)
        .text(`Rp ${booking.dp_amount.toLocaleString('id-ID')}`, 445, sumY + 31, { align: 'right', width: 100 });

      doc.fillColor(grayText).fontSize(9).font('Helvetica')
        .text(`Sisa Pembayaran saat Check-in (${100 - config.DP_PERCENTAGE}%)`, 300, sumY + 58);
      doc.fillColor(darkText).font('Helvetica-Bold')
        .text(`Rp ${booking.remaining_amount.toLocaleString('id-ID')}`, 450, sumY + 58, { align: 'right', width: 95 });

      // 5. Bank Transfer Box
      const bankY = sumY + 102;
      doc.rect(40, bankY, 515, 76).fillAndStroke(accentBg, borderGray);
      doc.fillColor(darkText).fontSize(9).font('Helvetica-Bold')
        .text('INSTRUKSI PEMBAYARAN DP (TRANSFER BANK):', 55, bankY + 12);
      doc.fillColor(grayText).fontSize(9).font('Helvetica')
        .text(`Bank: ${config.BANK_NAME}`, 55, bankY + 28)
        .text(`No. Rekening: ${config.BANK_ACCOUNT_NUMBER}`, 55, bankY + 42)
        .text(`Atas Nama: ${config.BANK_ACCOUNT_NAME}`, 55, bankY + 56);

      doc.fillColor(grayText).fontSize(8).font('Helvetica')
        .text('Setelah transfer DP, kirimkan foto bukti transfer ke chat WhatsApp ini agar tim kami mengonfirmasi reservasi Anda.', 260, bankY + 30, { width: 280 });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
