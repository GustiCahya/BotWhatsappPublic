import PDFDocument from 'pdfkit';
import { DemoBookingRecord } from '../db/sqlite.js';

export function generateVoucherPdf(booking: DemoBookingRecord): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 40,
        info: {
          Title: `E-Voucher - ${booking.booking_code}`,
          Author: 'Lombok Transfer',
          Subject: 'WhatsApp Booking Confirmation (Demo)',
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (err) => reject(err));

      // Colors
      const primaryBlue = '#1E3A8A';
      const secondaryBlue = '#3B82F6';
      const lightBg = '#F3F4F6';
      const darkText = '#1F2937';
      const grayText = '#4B5563';
      const successGreen = '#059669';

      // 1. Top Header Banner
      doc.rect(40, 40, 515, 65).fill(primaryBlue);

      doc.fillColor('#FFFFFF')
        .fontSize(20)
        .font('Helvetica-Bold')
        .text('LOMBOK TRANSFER', 55, 52);

      doc.fontSize(9)
        .font('Helvetica')
        .fillColor('#93C5FD')
        .text("Lombok's Premier Travel Experience • Automated WhatsApp AI", 55, 75);

      doc.fontSize(12)
        .font('Helvetica-Bold')
        .fillColor('#FCD34D')
        .text('E-VOUCHER / CONFIRMATION', 330, 55, { align: 'right', width: 210 });

      doc.fontSize(9)
        .font('Helvetica')
        .fillColor('#FFFFFF')
        .text('( DEMO MODE )', 330, 75, { align: 'right', width: 210 });

      // 2. Booking Reference Card
      const cardY = 120;
      doc.rect(40, cardY, 515, 60).fillAndStroke(lightBg, '#E5E7EB');

      doc.fillColor(grayText).fontSize(8).font('Helvetica').text('BOOKING CODE', 55, cardY + 12);
      doc.fillColor(primaryBlue).fontSize(14).font('Helvetica-Bold').text(booking.booking_code, 55, cardY + 24);

      doc.fillColor(grayText).fontSize(8).font('Helvetica').text('BOOKING DATE & TIME', 230, cardY + 12);
      doc.fillColor(darkText).fontSize(10).font('Helvetica-Bold').text(booking.created_at, 230, cardY + 24);

      doc.fillColor(grayText).fontSize(8).font('Helvetica').text('STATUS', 410, cardY + 12);
      doc.fillColor(successGreen).fontSize(11).font('Helvetica-Bold').text('CONFIRMED (DEMO)', 410, cardY + 24);

      // 3. Passenger & Trip Details Section
      let currentY = 195;

      doc.fillColor(primaryBlue)
        .fontSize(12)
        .font('Helvetica-Bold')
        .text('TRIP & PASSENGER DETAILS', 40, currentY);

      doc.strokeColor(secondaryBlue).lineWidth(1).moveTo(40, currentY + 16).lineTo(555, currentY + 16).stroke();

      currentY += 26;

      const drawRow = (label: string, value: string, yPos: number, isRight = false, rightLabel = '', rightValue = '') => {
        doc.fillColor(grayText).fontSize(9).font('Helvetica').text(label, 40, yPos);
        doc.fillColor(darkText).fontSize(10).font('Helvetica-Bold').text(value, 150, yPos, { width: 170 });

        if (isRight) {
          doc.fillColor(grayText).fontSize(9).font('Helvetica').text(rightLabel, 330, yPos);
          doc.fillColor(darkText).fontSize(10).font('Helvetica-Bold').text(rightValue, 420, yPos, { width: 135 });
        }
      };

      drawRow('Guest Name:', booking.guest_name, currentY, true, 'WhatsApp:', `+${booking.phone_wa}`);
      currentY += 24;

      drawRow('Trip Date:', booking.trip_date, currentY, true, 'Pickup Time:', `${booking.pickup_time} WITA`);
      currentY += 24;

      drawRow('Pickup Point:', booking.pickup_address, currentY);
      currentY += 32;

      drawRow('Dropoff Point:', booking.dropoff_address, currentY);
      currentY += 32;

      drawRow(
        'Passengers / Luggage:',
        `${booking.total_passengers} Pax | ${booking.total_luggage} Bags`,
        currentY,
        true,
        'Flight Number:',
        booking.flight_number || 'N/A'
      );
      currentY += 24;

      if (booking.notes) {
        drawRow('Special Notes:', booking.notes, currentY);
        currentY += 24;
      }

      // 4. Payment & Pricing Section
      currentY += 10;
      doc.fillColor(primaryBlue)
        .fontSize(12)
        .font('Helvetica-Bold')
        .text('PRICING & PAYMENT', 40, currentY);

      doc.strokeColor(secondaryBlue).lineWidth(1).moveTo(40, currentY + 16).lineTo(555, currentY + 16).stroke();
      currentY += 24;

      // Price Box
      doc.rect(40, currentY, 515, 55).fillAndStroke('#EFF6FF', '#BFDBFE');
      doc.fillColor(grayText).fontSize(9).font('Helvetica').text('Service Description:', 55, currentY + 12);
      doc.fillColor(darkText).fontSize(10).font('Helvetica-Bold').text('Private Airport / Hotel Transfer (All-Inclusive)', 55, currentY + 28);

      doc.fillColor(grayText).fontSize(9).font('Helvetica').text('Total Price (IDR):', 370, currentY + 12);
      doc.fillColor(primaryBlue).fontSize(16).font('Helvetica-Bold').text(`IDR ${booking.price.toLocaleString('id-ID')}`, 370, currentY + 26);

      currentY += 68;

      // 5. Inclusions & Policies
      doc.fillColor(primaryBlue)
        .fontSize(11)
        .font('Helvetica-Bold')
        .text('STANDARD INCLUSIONS & POLICIES:', 40, currentY);

      currentY += 16;
      doc.fillColor(grayText).fontSize(8.5).font('Helvetica');
      const inclusions = [
        '• Private air-conditioned vehicle with licensed professional local driver.',
        '• All-inclusive pricing: includes vehicle fuel, parking tickets, and road toll fees.',
        '• Airport Meet & Greet with a personalized name sign at Lombok Arrival Hall.',
        '• Payment Method: Cash on pickup directly to your driver (Demo Simulation).',
        '• Free cancellation or reschedule up to 24 hours prior to scheduled pickup time.',
      ];

      for (const line of inclusions) {
        doc.text(line, 45, currentY);
        currentY += 14;
      }

      // 6. Watermark Stamp & Footer
      doc.save();
      doc.rotate(-20, { origin: [300, 480] });
      doc.fontSize(40).fillColor('#E5E7EB').opacity(0.35).font('Helvetica-Bold').text('DEMO VOUCHER', 120, 460);
      doc.restore();

      // Bottom footer bar
      const footerY = 740;
      doc.rect(40, footerY, 515, 1).fill('#E5E7EB');
      doc.fillColor(grayText)
        .fontSize(8)
        .font('Helvetica')
        .text(
          'Lombok Transfer • Customer Support WhatsApp: +62 817-777-480 • https://lomboktransfer.com',
          40,
          footerY + 10,
          { align: 'center', width: 515 }
        );
      doc.text(
        'This booking voucher is generated for demonstration and evaluation purposes.',
        40,
        footerY + 22,
        { align: 'center', width: 515 }
      );

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
