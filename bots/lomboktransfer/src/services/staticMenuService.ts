export interface StaticMenuMatchResult {
  menuId: number;
  type: 'reply' | 'admin_handoff';
  title: string;
  content: string;
}

/**
 * Checks if incoming text is an explicit request for menu or a standard initial greeting.
 */
export function isMenuCommand(text: string): boolean {
  const clean = text.trim().toLowerCase();
  return /^(menu|help|bantuan|opsi|pilihan|layanan|info|start|\?|#)$/i.test(clean);
}

export function isPureGreeting(text: string): boolean {
  const clean = text.trim().toLowerCase();
  return /^(halo|hai|hi|hey|helo|selamat pagi|selamat siang|selamat sore|selamat malam|pagi|siang|sore|malam|assalamualaikum|ass|hello|good morning|good afternoon|good evening|tes|test|ping)[!.,? ]*$/i.test(clean);
}

/**
 * Returns the Welcome Menu message containing options 1 to 4.
 */
export function getWelcomeMenuText(isIndonesian: boolean): string {
  if (isIndonesian) {
    return (
      `Halo! Selamat datang di *Lombok Transfer* 🚗\n` +
      `"Lombok's Premier Travel Experience" — Layanan private transfer bandara, hotel, dan pelabuhan di Lombok.\n\n` +
      `Silakan pilih menu layanan cepat di bawah ini dengan membalas *angka (1-4)*:\n\n` +
      `*1.* 💰 *Daftar Tarif Rute Populer*\n` +
      `*2.* 🚘 *Fasilitas & Armada Mobil*\n` +
      `*3.* 📝 *Cara Booking / Pesan Transfer*\n` +
      `*4.* 👨‍💼 *Hubungi Admin / Customer Service*\n\n` +
      `_💡 Anda juga bisa langsung mengetik pertanyaan bebas atau rencana perjalanan Anda (contoh: "Berapa jemput di bandara ke Senggigi besok jam 2 siang?")._`
    );
  }

  return (
    `Hello! Welcome to *Lombok Transfer* 🚗\n` +
    `"Lombok's Premier Travel Experience" — Professional private airport, hotel & harbor transfers across Lombok.\n\n` +
    `Please choose a quick menu option below by replying with *number (1-4)*:\n\n` +
    `*1.* 💰 *Popular Routes & Fixed Rates*\n` +
    `*2.* 🚘 *Vehicle Fleet & Inclusions*\n` +
    `*3.* 📝 *How to Book a Transfer*\n` +
    `*4.* 👨‍💼 *Contact Human Support / Admin*\n\n` +
    `_💡 Or simply type your travel details naturally (e.g. "Airport to Kuta tomorrow at 10 AM, how much?")._`
  );
}

/**
 * Static response contents for Options 1, 2, 3, and 4.
 */
const MENU_RESPONSES = {
  1: {
    title: 'Daftar Tarif Rute Populer',
    id: (
      `💰 *DAFTAR TARIF PRIVATE TRANSFER POPULER*\n` +
      `_(Tarif per mobil, all-inclusive, max 4 orang + bagasi)_\n\n` +
      `• *Bandara (LOP) ⇄ Kuta Mandalika:* IDR 200.000 (~30 menit)\n` +
      `• *Bandara (LOP) ⇄ Selong Belanak:* IDR 250.000 (~40 menit)\n` +
      `• *Bandara (LOP) ⇄ Kota Mataram:* IDR 250.000 (~45 menit)\n` +
      `• *Bandara (LOP) ⇄ Pantai Senggigi:* IDR 350.000 (~60 menit)\n` +
      `• *Bandara (LOP) ⇄ Tetebatu:* IDR 350.000 (~60 menit)\n` +
      `• *Bandara (LOP) ⇄ Pelabuhan Bangsal (Gili):* IDR 400.000 (~90 menit)\n` +
      `• *Bandara (LOP) ⇄ Pelabuhan Teluk Nare:* IDR 400.000 (~85 menit)\n` +
      `• *Bandara (LOP) ⇄ Sembalun / Senaru (Rinjani):* IDR 650.000 (~150 menit)\n` +
      `• *Senggigi ⇄ Pelabuhan Bangsal:* IDR 250.000 (~40 menit)\n` +
      `• *Mataram ⇄ Pelabuhan Bangsal:* IDR 300.000 (~50 menit)\n` +
      `• *Senggigi ⇄ Kuta Mandalika:* IDR 400.000 (~75 menit)\n\n` +
      `✨ *Sudah Termasuk:* Mobil AC privat, driver ramah & profesional, BBM, tiket parkir & tol.\n` +
      `_Catatan: Tambahan 20% night surcharge berlaku untuk penjemputan jam 23:00 - 05:00 WITA._\n\n` +
      `_👉 Mau pesan sekarang? Ketik *3* untuk format booking, atau ketik *menu* untuk kembali._`
    ),
    en: (
      `💰 *POPULAR PRIVATE TRANSFER RATES*\n` +
      `_(Fixed rate per private car, all-inclusive, up to 4 pax + luggage)_\n\n` +
      `• *Airport (LOP) ⇄ Kuta Mandalika:* IDR 200,000 (~30 mins)\n` +
      `• *Airport (LOP) ⇄ Selong Belanak:* IDR 250,000 (~40 mins)\n` +
      `• *Airport (LOP) ⇄ Mataram City:* IDR 250,000 (~45 mins)\n` +
      `• *Airport (LOP) ⇄ Senggigi Beach:* IDR 350,000 (~60 mins)\n` +
      `• *Airport (LOP) ⇄ Tetebatu Village:* IDR 350,000 (~60 mins)\n` +
      `• *Airport (LOP) ⇄ Bangsal Harbor (Gilis):* IDR 400,000 (~90 mins)\n` +
      `• *Airport (LOP) ⇄ Teluk Nare Harbor:* IDR 400,000 (~85 mins)\n` +
      `• *Airport (LOP) ⇄ Sembalun / Senaru:* IDR 650,000 (~150 mins)\n` +
      `• *Senggigi ⇄ Bangsal Harbor:* IDR 250,000 (~40 mins)\n` +
      `• *Mataram ⇄ Bangsal Harbor:* IDR 300,000 (~50 mins)\n` +
      `• *Senggigi ⇄ Kuta Mandalika:* IDR 400,000 (~75 mins)\n\n` +
      `✨ *Includes:* Private AC vehicle, licensed driver, fuel, airport parking & tolls.\n` +
      `_Note: 20% night surcharge applies between 23:00 - 05:00 WITA._\n\n` +
      `_👉 Ready to book? Reply *3* for booking format, or reply *menu* to go back._`
    ),
  },
  2: {
    title: 'Fasilitas & Armada Mobil',
    id: (
      `🚘 *FASILITAS & ARMADA LOMBOK TRANSFER*\n\n` +
      `*Pilihan Armada:* Toyota Avanza, Mitsubishi Xpander, Toyota Innova Reborn, dan Toyota HiAce (untuk rombongan besar).\n\n` +
      `*Standar Kenyamanan & Fasilitas:*\n` +
      `✅ Mobil bersih, wangi, dan pendingin udara (AC) dingin prima.\n` +
      `✅ Driver lokal berpengalaman, berlisensi resmi, dan ramah.\n` +
      `✅ Layanan *Meet & Greet* di pintu kedatangan bandara membawa papan nama tamu.\n` +
      `✅ Bantuan bagasi penuh dari driver.\n` +
      `✅ Kapasitas mobil standar: 1 - 4 penumpang + 2-3 koper besar.\n` +
      `✅ Fleksibel untuk berhenti sejenak di ATM, minimarket, atau apotek tanpa biaya tambahan.\n\n` +
      `_👉 Mau pesan mobil? Ketik *3* untuk format pemesanan, atau ketik *menu* untuk kembali._`
    ),
    en: (
      `🚘 *LOMBOK TRANSFER VEHICLE FLEET & FACILITIES*\n\n` +
      `*Fleet Models:* Toyota Avanza, Mitsubishi Xpander, Toyota Innova Reborn, and Toyota HiAce (for groups).\n\n` +
      `*Standard Facilities & Comfort:*\n` +
      `✅ Clean, fresh, and cold air-conditioned private vehicle.\n` +
      `✅ Professional, licensed, and friendly local English-speaking drivers.\n` +
      `✅ Complimentary *Airport Meet & Greet* with your personalized name sign.\n` +
      `✅ Full luggage assistance upon arrival & departure.\n` +
      `✅ Standard car capacity: 1 - 4 passengers + 2-3 large suitcases.\n` +
      `✅ Free quick stop along the route for ATM, convenience store, or pharmacy.\n\n` +
      `_👉 Want to reserve? Reply *3* for booking steps, or reply *menu* to go back._`
    ),
  },
  3: {
    title: 'Cara Booking / Pesan Transfer',
    id: (
      `📝 *CARA PEMESANAN CEPAT*\n\n` +
      `Anda dapat langsung memesan dengan mengirimkan format chat berikut ke bot ini:\n\n` +
      `• *Nama Lengkap:*\n` +
      `• *Tanggal & Jam Jemput:* (contoh: 2026-11-20 jam 14:00 WITA)\n` +
      `• *Lokasi Jemput:* (contoh: Bandara Lombok LOP / Hotel X)\n` +
      `• *Tujuan:* (contoh: Hotel Katamaran Senggigi)\n` +
      `• *Jumlah Pax / Bagasi:* (contoh: 2 orang, 2 koper)\n` +
      `• *No. Penerbangan:* (jika penjemputan bandara, contoh: GA432)\n\n` +
      `💡 *Atau cukup ceritakan rencana Anda dengan kalimat biasa*, asisten kami akan langsung memandu dan menerbitkan E-Voucher resmi dalam format PDF!\n\n` +
      `_👉 Ketik *menu* untuk kembali ke pilihan utama._`
    ),
    en: (
      `📝 *HOW TO BOOK A TRANSFER*\n\n` +
      `You can book instantly by replying with this quick format:\n\n` +
      `• *Full Name:*\n` +
      `• *Date & Pickup Time:* (e.g. 2026-11-20 at 14:00 WITA)\n` +
      `• *Pickup Point:* (e.g. Lombok Airport / Hotel name)\n` +
      `• *Destination:* (e.g. Katamaran Resort Senggigi)\n` +
      `• *Passengers / Luggage:* (e.g. 2 adults, 2 bags)\n` +
      `• *Flight Number:* (if airport pickup, e.g. GA432)\n\n` +
      `💡 *Or simply tell us your plans in natural chat*, and our AI assistant will guide you and instantly attach your official PDF E-Voucher!\n\n` +
      `_👉 Reply *menu* to return to main options._`
    ),
  },
  4: {
    title: 'Hubungi Admin / Customer Service',
    id: (
      `👨‍💼 *MENGHUBUNGKAN KE ADMIN LOMBOK TRANSFER*\n\n` +
      `Permintaan Anda telah kami teruskan ke tim reservasi dan admin Lombok Transfer.\n` +
      `Admin kami akan segera membalas chat Anda di nomor WhatsApp ini secara langsung.\n\n` +
      `_Silakan ketik pertanyaan atau kebutuhan khusus Anda di bawah ini._ 🙏`
    ),
    en: (
      `👨‍💼 *CONNECTING TO LOMBOK TRANSFER SUPPORT*\n\n` +
      `Your request has been forwarded directly to our reservations team.\n` +
      `A human representative will reply directly here on WhatsApp shortly.\n\n` +
      `_Please feel free to type your question or custom request below._ 🙏`
    ),
  },
};

/**
 * Matches an incoming message to one of the 4 static menu options.
 */
export function matchStaticMenu(
  text: string,
  isIndonesian: boolean
): StaticMenuMatchResult | null {
  const clean = text.trim().toLowerCase();

  // 1. Check Menu 1 (Tarif / Rates)
  if (
    clean === '1' ||
    clean === '1.' ||
    clean === '#1' ||
    /^(daftar tarif|tarif|daftar harga|harga|price|prices|rates|pricing|biaya|ongkos)$/i.test(clean)
  ) {
    return {
      menuId: 1,
      type: 'reply',
      title: MENU_RESPONSES[1].title,
      content: isIndonesian ? MENU_RESPONSES[1].id : MENU_RESPONSES[1].en,
    };
  }

  // 2. Check Menu 2 (Fasilitas / Fleet)
  if (
    clean === '2' ||
    clean === '2.' ||
    clean === '#2' ||
    /^(fasilitas|armada|mobil|fleet|vehicle|vehicles|car|cars|inclusions|fasilitas mobil)$/i.test(clean)
  ) {
    return {
      menuId: 2,
      type: 'reply',
      title: MENU_RESPONSES[2].title,
      content: isIndonesian ? MENU_RESPONSES[2].id : MENU_RESPONSES[2].en,
    };
  }

  // 3. Check Menu 3 (Cara Booking)
  if (
    clean === '3' ||
    clean === '3.' ||
    clean === '#3' ||
    /^(cara booking|cara pesan|format booking|format pesan|how to book|booking info|format)$/i.test(clean)
  ) {
    return {
      menuId: 3,
      type: 'reply',
      title: MENU_RESPONSES[3].title,
      content: isIndonesian ? MENU_RESPONSES[3].id : MENU_RESPONSES[3].en,
    };
  }

  // 4. Check Menu 4 (Hubungi Admin / CS)
  if (
    clean === '4' ||
    clean === '4.' ||
    clean === '#4' ||
    /^(hubungi admin|admin|cs|customer service|bantuan admin|human|operator|contact support|support|bantuan)$/i.test(clean)
  ) {
    return {
      menuId: 4,
      type: 'admin_handoff',
      title: MENU_RESPONSES[4].title,
      content: isIndonesian ? MENU_RESPONSES[4].id : MENU_RESPONSES[4].en,
    };
  }

  return null;
}
