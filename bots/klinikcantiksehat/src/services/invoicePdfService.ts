import PDFDocument from 'pdfkit';
import { AppointmentRecord } from '../db/sqlite.js';
import { config } from '../config.js';

export function generateInvoicePdf(booking: AppointmentRecord): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 40,
        info: {
          Title: `Invoice - ${booking.invoice_number || booking.booking_code}`,
          Author: config.BUSINESS_NAME,
          Subject: 'Tagihan Resmi Reservasi Treatment',
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (err) => reject(err));

      // Color Palette
      const primaryRose = '#BE185D'; // Rose 700
      const accentPink = '#FDF2F8';  // Rose 50
      const darkText = '#1F2937';
      const grayText = '#4B5563';
      const borderGray = '#E5E7EB';
      const warningBg = '#FEF3C7';
      const warningText = '#92400E';
      const successBg = '#D1FAE5';
      const successText = '#065F46';

      // 1. Header Banner
      doc.rect(40, 40, 515, 75).fill(primaryRose);

      doc.fillColor('#FFFFFF')
        .fontSize(18)
        .font('Helvetica-Bold')
        .text(config.BUSINESS_NAME.toUpperCase(), 55, 52);

      doc.fontSize(8.5)
        .font('Helvetica')
        .fillColor('#FCE7F3')
        .text(config.CLINIC_LEGAL_PERMIT, 55, 74)
        .text(config.CLINIC_ADDRESS, 55, 86)
        .text(`WhatsApp: +${config.ADMIN_WA_NUMBER}`, 55, 98);

      doc.fontSize(14)
        .font('Helvetica-Bold')
        .fillColor('#FDF2F8')
        .text('INVOICE / TAGIHAN', 340, 55, { align: 'right', width: 200 });

      doc.fontSize(9)
        .font('Helvetica')
        .fillColor('#FCE7F3')
        .text(booking.invoice_number || `INV/KCS/${booking.booking_code}`, 340, 75, { align: 'right', width: 200 });

      // 2. Invoice & Patient Info Grid
      const gridY = 125;
      doc.rect(40, gridY, 515, 80).fillAndStroke(accentPink, borderGray);

      // Left Column: Patient Info
      doc.fillColor(grayText).fontSize(8).font('Helvetica-Bold').text('DATA PASIEN / CUSTOMER:', 55, gridY + 12);
      doc.fillColor(darkText).fontSize(10).font('Helvetica-Bold').text(booking.patient_name, 55, gridY + 25);
      doc.fillColor(grayText).fontSize(8.5).font('Helvetica').text(`WhatsApp: +${booking.phone_wa}`, 55, gridY + 40);
      if (booking.notes) {
        doc.fillColor(grayText).fontSize(8).text(`Catatan: ${booking.notes}`, 55, gridY + 54);
      }

      // Right Column: Booking Details
      doc.fillColor(grayText).fontSize(8).font('Helvetica-Bold').text('RINCIAN RESERVASI:', 310, gridY + 12);
      doc.fillColor(darkText).fontSize(9).font('Helvetica')
        .text(`Kode Booking  : `, 310, gridY + 25)
        .font('Helvetica-Bold').text(booking.booking_code, 395, gridY + 25);

      doc.font('Helvetica')
        .text(`Jadwal Tindakan: `, 310, gridY + 40)
        .font('Helvetica-Bold').text(`${booking.appointment_date} | ${booking.appointment_time} WITA`, 395, gridY + 40);

      const statusIsPaid = booking.status === 'confirmed';
      const statusLabel = statusIsPaid ? 'LUNAS (DP TERVERIFIKASI)' : 'MENUNGGU DP (BATAS 30 MENIT)';
      const statusBg = statusIsPaid ? successBg : warningBg;
      const statusColor = statusIsPaid ? successText : warningText;

      doc.rect(310, gridY + 56, 190, 16).fill(statusBg);
      doc.fillColor(statusColor).fontSize(7.5).font('Helvetica-Bold').text(`STATUS: ${statusLabel}`, 315, gridY + 60);

      // 3. Treatment Table Header
      const tableY = 220;
      doc.rect(40, tableY, 515, 24).fill(primaryRose);

      doc.fillColor('#FFFFFF').fontSize(8.5).font('Helvetica-Bold');
      doc.text('NO', 55, tableY + 7);
      doc.text('DESKRIPSI TINDAKAN / PERAWATAN', 90, tableY + 7);
      doc.text('JML', 340, tableY + 7);
      doc.text('TARIF', 390, tableY + 7, { width: 60, align: 'right' });
      doc.text('TOTAL', 480, tableY + 7, { width: 60, align: 'right' });

      // Table Row
      const rowY = tableY + 24;
      doc.rect(40, rowY, 515, 45).fillAndStroke('#FFFFFF', borderGray);

      doc.fillColor(darkText).fontSize(9).font('Helvetica');
      doc.text('1', 55, rowY + 10);
      doc.font('Helvetica-Bold').text(booking.treatment_name || 'Facial Treatment All-in-One', 90, rowY + 10);
      doc.font('Helvetica').fontSize(8).fillColor(grayText)
        .text('Deep cleansing, ekstraksi komedo, massage relaksasi, & masker serum vitamin', 90, rowY + 24);

      doc.fillColor(darkText).fontSize(9).text('1 Sesi', 340, rowY + 10);
      doc.text(`Rp ${booking.price.toLocaleString('id-ID')}`, 390, rowY + 10, { width: 60, align: 'right' });
      doc.font('Helvetica-Bold').text(`Rp ${booking.price.toLocaleString('id-ID')}`, 480, rowY + 10, { width: 60, align: 'right' });

      // 4. Payment Breakdown Box
      const breakdownY = rowY + 55;
      doc.rect(290, breakdownY, 265, 95).fillAndStroke('#F9FAFB', borderGray);

      doc.fillColor(grayText).fontSize(8.5).font('Helvetica');
      doc.text('Total Biaya Treatment:', 305, breakdownY + 12);
      doc.fillColor(darkText).font('Helvetica-Bold').text(`Rp ${booking.price.toLocaleString('id-ID')}`, 450, breakdownY + 12, { width: 90, align: 'right' });

      doc.fillColor(primaryRose).font('Helvetica-Bold');
      doc.text('Uang Muka / DP Komitmen:', 305, breakdownY + 30);
      doc.text(`Rp ${booking.dp_amount.toLocaleString('id-ID')}`, 450, breakdownY + 30, { width: 90, align: 'right' });

      doc.fillColor(grayText).font('Helvetica');
      doc.text('Sisa Pelunasan di Kasir Klinik:', 305, breakdownY + 48);
      doc.fillColor(darkText).font('Helvetica-Bold').text(`Rp ${booking.remaining_amount.toLocaleString('id-ID')}`, 450, breakdownY + 48, { width: 90, align: 'right' });

      doc.rect(305, breakdownY + 66, 235, 1).fill('#D1D5DB');
      doc.fillColor(grayText).fontSize(7.5).font('Helvetica')
        .text('Status: Menunggu Transfer Bukti DP', 305, breakdownY + 75);

      // 5. Bank Transfer Payment Box (Left Side)
      doc.rect(40, breakdownY, 240, 95).fillAndStroke('#FEF2F2', '#FECACA');
      doc.fillColor('#991B1B').fontSize(8.5).font('Helvetica-Bold').text('REKENING PEMBAYARAN RESMI DP:', 50, breakdownY + 10);

      doc.fillColor(darkText).fontSize(8.5).font('Helvetica-Bold')
        .text(`Bank Tujuan: ${config.BANK_NAME}`, 50, breakdownY + 26)
        .text(`No. Rekening: ${config.BANK_ACCOUNT_NUMBER}`, 50, breakdownY + 40)
        .text(`Atas Nama: ${config.BANK_ACCOUNT_NAME}`, 50, breakdownY + 54);

      doc.fillColor(grayText).fontSize(7).font('Helvetica')
        .text(`*Kirim foto/screenshot bukti transfer di WhatsApp ini dalam ${config.PAYMENT_WINDOW_MINUTES} menit agar slot terkunci permanen.`, 50, breakdownY + 70, { width: 220 });

      // 6. Anti No-Show & Legal Terms Box
      const termsY = breakdownY + 105;
      doc.rect(40, termsY, 515, 110).fillAndStroke('#F8FAFC', borderGray);

      doc.fillColor(darkText).fontSize(8.5).font('Helvetica-Bold').text('SYARAT, KETENTUAN, & KEBIJAKAN PRIVASI RESERVASI:', 55, termsY + 10);

      doc.fillColor(grayText).fontSize(7.5).font('Helvetica');
      const terms = [
        '1. Invoice ini adalah dokumen tagihan komersial sah dari Klinik Cantik Sehat.',
        `2. Kuota perawatan bersifat privat (1 pasien/jam). Slot diamankan sementara selama ${config.PAYMENT_WINDOW_MINUTES} menit sejak terbit.`,
        `3. Jika bukti pembayaran DP Rp ${booking.dp_amount.toLocaleString('id-ID')} belum diterima dalam ${config.PAYMENT_WINDOW_MINUTES} menit, sistem otomatis membatalkan slot ini demi kenyamanan pasien lain.`,
        `4. Sisa pelunasan sebesar Rp ${booking.remaining_amount.toLocaleString('id-ID')} wajib dibayarkan di kasir klinik (CASH / QRIS / DEBIT) setelah tindakan selesai.`,
        '5. Pasien diharapkan hadir 10 menit sebelum jam tindakan dimulai. Reschedule dapat dilakukan melalui asisten WhatsApp klinik.',
      ];

      let tY = termsY + 25;
      for (const t of terms) {
        doc.text(t, 55, tY, { width: 485 });
        tY += 14;
      }

      // 7. Footer & Digital Signature
      const footerY = termsY + 125;
      doc.fillColor(grayText).fontSize(7).font('Helvetica')
        .text(`Dokumen ini diterbitkan secara elektronik dan sah oleh Sistem Billing ${config.BUSINESS_NAME}.`, 40, footerY);

      doc.fillColor(darkText).fontSize(8).font('Helvetica-Bold')
        .text(config.BUSINESS_NAME, 400, footerY - 10, { align: 'center', width: 155 })
        .text('( Departemen Administrasi & Kasir )', 400, footerY + 18, { align: 'center', width: 155 });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
