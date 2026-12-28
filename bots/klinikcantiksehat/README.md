# 🌸 Bot WhatsApp Klinik Cantik Sehat (SQLite Dynamic Appointment)

Asisten WhatsApp AI untuk **Klinik Cantik Sehat** yang berjalan mandiri dengan OpenWA gateway. Dilengkapi dengan arsitektur **Dynamic Slot Appointment Engine (SQLite)**, anti-slop natural tone ("kak"), reservasi/reschedule/pembatalan real-time, dan notifikasi instan WhatsApp ke Admin.

---

## 🏛️ Arsitektur Sistem

```
                 ┌─────────────────────────────────┐
                 │       OpenWA Gateway (2785)     │
                 │  - Multi-Session WhatsApp       │
                 │  - Session: "default"           │
                 └──────────────┬──────────────────┘
                                │ Webhook
                                ▼
                 ┌─────────────────────────────────┐
                 │        klinik-bot (3002)        │
                 │ - Fastify + TypeScript (Node 22)│
                 │ - DeepSeek / OpenRouter LLM     │
                 │ - SQLite (node:sqlite)          │
                 │ - WhatsApp Admin Notifier       │
                 └─────────────────────────────────┘
```

---

## 📋 Fitur Utama

1. **Jadwal & Kuota Slot Dinamis:**
   * Jam operasional: 09:00 - 18:00 WIB (Senin - Minggu).
   * Slot reservasi default: **10:00**, **13:00**, dan **16:00 WIB**.
   * Kapasitas: Maksimal 2 pasien per slot waktu.
   * Cek ketersediaan slot real-time via `check_available_slots`.
2. **Booking & Kode Unik:**
   * Mengumpulkan: Nama lengkap, nomor WhatsApp, tanggal & jam, serta keluhan/layanan (Treatment Facial Rp 150.000).
   * Menghasilkan kode unik: `KCS-YYYY-XXXX` (contoh: `KCS-2026-A1B2`).
   * Mengirim notifikasi format rapi ke Admin WA (`6281234567890`).
3. **Reschedule & Pembatalan:**
   * Pasien cukup menyebutkan kode booking atau nomor WA untuk reschedule / batalkan janji.
4. **Tone & Anti-Slop:**
   * Sapaan ramah "kak", santun, empatik, tanpa kata kaku, tanpa emoji asap / berlebihan, tanpa disclaimer klise robotik.

---

## 📁 Struktur File

```
bots/klinikcantiksehat/
├── data/                    # Folder database SQLite (bot.db) - persisten
├── docs/
│   └── PRD.md               # Product Requirements Document
├── scripts/
│   └── test-clinic-bot.ts   # Script validasi otomatis fitur appointment
├── src/
│   ├── ai/
│   │   ├── agent.ts         # Agentic loop, tool calls, anti-slop sanitizer, admin alert
│   │   ├── prompt.ts        # Persona "Klinik Cantik Sehat" & aturan anti-slop
│   │   └── tools.ts         # Definisi tools (check slots, book, cancel, reschedule)
│   ├── clients/
│   │   ├── openrouter.ts    # Klien OpenRouter LLM (DeepSeek Chat, Llama fallback)
│   │   └── openwa.ts        # Klien REST API ke OpenWA gateway & typing indicator
│   ├── db/
│   │   └── sqlite.ts        # Schema appointment_slots & appointments (node:sqlite)
│   ├── services/
│   │   ├── appointmentService.ts # Logic reservasi, kuota slot, cancel & reschedule
│   │   ├── debouncer.ts     # Anti-spam debouncer
│   │   └── sessionService.ts# Manajemen riwayat chat & reset sesi
│   ├── config.ts            # Validasi konfigurasi environment (Zod)
│   └── index.ts             # Server Fastify & webhook handler
├── .env.example             # Template konfigurasi
├── Dockerfile               # Multi-stage Docker build Node 22 Alpine
├── package.json
└── tsconfig.json
```

---

## 🚀 Validasi & Pengujian

Jalankan test suite self-check untuk appointment:
```bash
cd bots/klinikcantiksehat
npx tsx scripts/test-clinic-bot.ts
```
