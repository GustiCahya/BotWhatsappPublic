# 📘 Panduan Deployment VPS: WhatsApp Bot & OpenWA Gateway (Lombok Transfer)

Dokumen ini ditujukan sebagai **panduan operasional dan referensi teknis lengkap** bagi pengembang maupun AI Agent selanjutnya mengenai arsitektur, konfigurasi, prosedur pemeliharaan, dan deployment ke VPS untuk stack **OpenWA Gateway** dan **Lombok Transfer WhatsApp AI Bot**.

---

## 🖥️ 1. Informasi Server & Akses VPS

- **Alamat IP**: `<VPS_IP>`
- **Port SSH**: `22`
- **User**: `root`
- **Sistem Operasi**: `Debian GNU/Linux 12 (bookworm)`
- **Spesifikasi**: 2.0 GiB RAM, 4.0 GiB Swap, 40 GB NVMe Disk
- **Direktori Proyek di VPS**: `/opt/lomboktransfer-bot`

---

## 🏗️ 2. Topologi & Arsitektur Deployment

Stack berjalan menggunakan **Docker Compose** dalam satu private bridge network (`bot-network`):

```
                        [ Internet / Smartphone ]
                                    │
                                    ▼ (Port 2785)
                     ┌───────────────────────────────┐
                     │    OpenWA Gateway Container   │
                     │  - Headless Chromium Engine   │
                     │  - React Dashboard & REST API │
                     │  - Volume: ./openwa-data      │
                     └──────────────┬────────────────┘
                                    │
               Internal Webhook     │ Event: message.received
               (http://bot:3001)    │
                                    ▼
                     ┌───────────────────────────────┐
                     │    LombokTransfer Bot         │
                     │  - Fastify + TypeScript       │
                     │  - Runtime: Node.js 22 LTS    │
                     │  - DeepSeek V3 (OpenRouter)   │
                     │  - Supabase Database 2027 Key │
                     └───────────────────────────────┘
```

### Rincian Container:

| Container Name | Image / Build | Port Host:Container | Peran |
| :--- | :--- | :--- | :--- |
| `openwa-gateway` | `rmyndharis/openwa:latest` | `0.0.0.0:2785:2785` | Gateway WhatsApp Web, endpoint QR Code, webhook dispatcher, dashboard web UI |
| `lomboktransfer-bot` | Built from `bot/Dockerfile` | `0.0.0.0:3001:3001` | Fastify backend bot, AI agent, route lookup, database bookings |

---

## 🔑 3. Konfigurasi Kredensial & Security Parameters

Semua konfigurasi aktif disimpan di `/opt/lomboktransfer-bot/.env` dan `docker-compose.yml`:

### A. OpenWA Security Constraints:
1. **API_MASTER_KEY Minimum Length**:
   - OpenWA versi produksi **menolak** API Key dengan panjang di bawah 32 karakter.
   - Master Key yang dikonfigurasi saat ini:
     `your_master_key_here` (64 hex characters).
2. **SSRF Protection (Server-Side Request Forgery)**:
   - Secara default, OpenWA memblokir pengiriman webhook ke hostname internal/private IP (seperti `http://bot:3001/webhook`).
   - Wajib ditambahkan di environment OpenWA:
     `SSRF_ALLOWED_HOSTS=bot,localhost,127.0.0.1`

### B. Supabase New 2027 Key Architecture:
- `SUPABASE_URL=https://<your-project>.supabase.co`
- `SUPABASE_SECRET_KEY=sb_secret_your_supabase_secret_key`
- Menggunakan standar scoped Secret Key Supabase terbaru (bukan JWT service role lama yang akan retired pada 2027).

### C. OpenRouter AI:
- `OPENROUTER_PRIMARY_MODEL=deepseek/deepseek-chat`
- `OPENROUTER_FALLBACK_MODELS=meta-llama/llama-3.3-70b-instruct,google/gemini-2.0-flash-001`

---

## 🔄 4. Prosedur Auto-Provisioning WhatsApp Session

Saat server dideploy atau di-reset, sesi WhatsApp dan webhook di-wire menggunakan langkah API berikut:

1. **Cek/Buat Sesi WhatsApp**:
   - `GET http://localhost:2785/api/sessions` (Header: `X-API-Key: <MASTER_KEY>`)
   - Jika belum ada, buat via `POST http://localhost:2785/api/sessions` dengan body `{"name": "default"}`.
   - Dapatkan `id` (UUID sistem, contoh: `<session-uuid>`).
2. **Jalankan Sesi (Headless Chromium)**:
   - `POST http://localhost:2785/api/sessions/<SESSION_ID>/start`
   - Sesi akan berubah status dari `created` &rarr; `initializing` &rarr; `qr_ready`.
3. **Daftarkan Webhook Bot**:
   - `POST http://localhost:2785/api/sessions/<SESSION_ID>/webhooks`
   - Body: `{"url": "http://bot:3001/webhook"}`
4. **Ambil QR Code untuk Scan**:
   - `GET http://localhost:2785/api/sessions/<SESSION_ID>/qr`
   - Mengembalikan JSON: `{"qrCode": "data:image/png;base64,...", "status": "qr_ready"}`.

---

## 🛠️ 5. Perintah Operasional di VPS

Jalankan perintah ini melalui terminal SSH di `/opt/lomboktransfer-bot`:

### Cek Status Layanan:
```bash
cd /opt/lomboktransfer-bot
docker compose ps
```

### Cek Log Realtime:
```bash
# Log OpenWA (melihat aktivitas koneksi WhatsApp & Chromium)
docker compose logs -f openwa

# Log Bot AI (melihat percakapan, booking, dan tool calls)
docker compose logs -f bot
```

### Health Check Internal:
```bash
# Cek bot
curl -s http://localhost:3001/health

# Cek sesi OpenWA
curl -s -H "X-API-Key: your_master_key_here" http://localhost:2785/api/sessions
```

### Deploy Ulang / Perbarui Kode:
Jika ada perubahan kode di folder `src/` atau `docker-compose.yml`:
```bash
cd /opt/lomboktransfer-bot
docker compose up -d --build
```

---

## 🌐 6. Akses Firewall & Dashboard

### A. Tencent Cloud Security Group (Inbound Rules):
VPS berada di jaringan Tencent Cloud. Jika ingin membuka dashboard ke publik:
- Buka port `2785` (TCP) untuk Web UI OpenWA.
- Buka port `3001` (TCP) jika ingin endpoint health check bot dapat diakses publik.

### B. SSH Port Forwarding (Alternatif Tanpa Membuka Port Publik):
Jalankan dari komputer lokal:
```powershell
ssh -L 2785:localhost:2785 root@<VPS_IP>
```
Lalu buka browser lokal di `http://localhost:2785/` dan masukkan API Key:
`your_master_key_here`.

---

## 🚨 7. Troubleshooting Cepat untuk AI Agent Selanjutnya

| Gejala Masalah | Penyebab Umum | Solusi Cepat |
| :--- | :--- | :--- |
| `Destination address is not allowed (400)` saat daftar webhook | Fitur SSRF OpenWA memblokir private hostname | Pastikan `SSRF_ALLOWED_HOSTS=bot,localhost,127.0.0.1` ada di environment OpenWA |
| OpenWA crash loop: `below 32-character minimum` | API_MASTER_KEY kurang dari 32 karakter | Gunakan API Key hex 64-karakter |
| Bot crash: `Node.js detected but native WebSocket not found` | Menggunakan image Node 20 atau di bawahnya | Wajib gunakan `node:22-alpine` di `Dockerfile` |
| Pesan WhatsApp masuk tetapi bot tidak merespons | Sesi terputus atau webhook belum terdaftar | Cek `docker compose logs bot` dan periksa `GET /api/sessions/<id>/webhooks` |
| Sesi WhatsApp logout mendadak | Pengguna menekan logout di ponsel atau nomor diblokir | Hapus session di OpenWA dashboard atau via API, lalu scan QR code baru |

