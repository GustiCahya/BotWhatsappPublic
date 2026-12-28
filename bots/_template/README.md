# 🤖 Boilerplate Bot WhatsApp Bisnis #2 (SQLite Dual-Memory)

Boilerplate asisten WhatsApp AI independen untuk bisnis kedua yang berjalan berdampingan dengan bot utama di gateway OpenWA yang sama. Dilengkapi dengan arsitektur **Dual-Memory SQLite** ("Jiwa & Memori"), kebijakan **Strict Silence**, dan siklus inaktivitas 12 jam.

---

## 🏛️ Arsitektur Sistem

```
                 ┌─────────────────────────────────┐
                 │       OpenWA Gateway (2785)     │
                 │  - Multi-Session WhatsApp       │
                 └──────────────┬──────────────────┘
                                │
        ┌───────────────────────┴───────────────────────┐
        ▼                                               ▼
┌─────────────────────────┐               ┌─────────────────────────┐
│ lomboktransfer-bot (3001)│               │    bisnis2-bot (3002)   │
│ - Nomor WA Bisnis 1     │               │ - Nomor WA Bisnis 2     │
│ - Katalog Rute & Trip   │               │ - SQLite Dual-Memory    │
│ - Supabase DB           │               │ - Custom Persona/Jiwa   │
└─────────────────────────┘               └─────────────────────────┘
```

---

## 🧠 Konsep "Jiwa & Memori" (SQLite)

Bot ini tidak memerlukan framework berat seperti LangGraph. "Jiwa" dan "Memori" dikelola secara instan, hemat token, dan cepat menggunakan **SQLite bawaan Node.js (`node:sqlite`)**:

### 1. "Jiwa" (Persona & Tone)
Dikonfigurasi di `src/ai/prompt.ts`:
* Mengatur nama brand (`config.BUSINESS_NAME`), kehangatan, keramahan, dan empati.
* Deteksi bahasa otomatis (membalas sesuai bahasa yang digunakan tamu, tanpa duplikasi terjemahan ganda).
* **Strict Silence Policy:** Bot tidak pernah mengatakan *"tidak tahu"* atau *"tidak ada data"*. Jika ada permintaan khusus di luar katalog, bot diam total dan mengeskalasi ke nomor WhatsApp Admin.

### 2. "Memori" (Dual-Memory System)
1. **Memori Jangka Pendek (Sesi Aktif):**
   * Disimpan di tabel `sessions`.
   * Mengingat konteks percakapan terakhir (*sliding window*).
   * Otomatis di-reset bersih jika tidak ada chat selama **12 jam** (sehingga ketika tamu chat kembali di masa depan, bot menyambut segar dari awal).
2. **Memori Jangka Panjang (Profil Tamu Permanen):**
   * Disimpan di tabel `customer_profiles` dan `customer_memories`.
   * Menyimpan fakta, kebiasaan, dan preferensi tamu (contoh: nama panggilan akrab, tipe kamar/produk favorit, alergi, dsb).
   * **AI Tool Otomatis (`save_customer_memory`):** Saat tamu bercerita atau menyebutkan preferensi, AI secara otomatis memanggil fungsi ini untuk mencatatnya ke SQLite.
   * Setiap kali tamu mengirim chat baru, riwayat preferensi ini otomatis disuntikkan ke memori AI.

---

## 📁 Struktur File

```
bot-business2/
├── data/                    # Folder database SQLite (bot.db) - terisolasi & persisten
├── src/
│   ├── ai/
│   │   ├── agent.ts         # Inti loop agen AI, eksekusi tool, dan silence policy
│   │   ├── prompt.ts        # Persona "jiwa" dan injeksi memori SQLite
│   │   └── tools.ts         # Definisi tools (save_customer_memory, transfer_to_human_agent)
│   ├── clients/
│   │   ├── openrouter.ts    # Klien OpenRouter LLM (DeepSeek, Llama, Gemini fallback)
│   │   └── openwa.ts        # Klien REST API ke OpenWA gateway
│   ├── db/
│   │   └── sqlite.ts        # Inisialisasi DatabaseSync, WAL mode, dan tabel
│   ├── services/
│   │   ├── debouncer.ts     # Anti-spam debouncer untuk pesan beruntun
│   │   └── sessionService.ts# Manajemen sesi 12 jam & CRUD memori pelanggan
│   ├── config.ts            # Validasi konfigurasi environment (Zod)
│   └── index.ts             # Server Fastify, webhook handler, & filter non-teks
├── .env.example             # Contoh template variabel lingkungan
├── Dockerfile               # Multi-stage Docker build berbasis node:22-alpine
├── docker-compose.yml       # Konfigurasi container service bisnis2-bot (Port 3002)
├── package.json
└── tsconfig.json
```

---

## ⚙️ Panduan Menghubungkan ke OpenWA

1. **Buat Session Baru di OpenWA:**
   * Buka Dashboard OpenWA di browser: `http://IP_VPS:2785`
   * Masukkan `API_MASTER_KEY` Anda.
   * Klik **Create Session** dan beri nama `business2`.
   * Scan QR code menggunakan aplikasi WhatsApp / WhatsApp Business untuk nomor kedua Anda.

2. **Daftarkan Webhook di OpenWA:**
   * Arahkan webhook sesi `business2` ke URL bot ini:
     * Jika di VPS (Docker network): `http://bisnis2-bot:3002/webhook`
     * Atau IP publik: `http://IP_VPS:3002/webhook`

3. **Konfigurasi `.env`:**
   Salin `.env.example` menjadi `.env` lalu sesuaikan isinya:
   ```env
   PORT=3002
   OPENWA_API_URL=http://localhost:2785
   OPENWA_SESSION_ID=business2
   OPENROUTER_API_KEY=your_api_key_here
   BUSINESS_NAME="Nama Bisnis Anda"
   ADMIN_WA_NUMBER=6281xxxxxxxx
   SQLITE_DB_PATH=./data/bot.db
   ```

---

## 🚀 Menjalankan Bot

### A. Menjalankan di Lokal (Development)
```bash
cd bot-business2
npm install
npm run dev
```

### B. Menjalankan di Docker / VPS
```bash
cd bot-business2
docker compose up -d --build
```
Log container dapat dicek dengan:
```bash
docker logs -f bisnis2-bot
```

---

## 🛠️ Perintah Pintas Admin (Manual Override)
Jika admin sedang mengobrol dengan tamu di WhatsApp dan ingin mengembalikan kendali ke bot seketika tanpa menunggu jeda 12 jam, cukup ketik salah satu kata ini di chat:
* `#bot`
* `#selesai`
* `#done`
* `mulai bot`
* `aktifkan bot`
