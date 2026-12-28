# Lombok Transfer WhatsApp Auto-Booking Bot 🚖💬

Enterprise-grade WhatsApp auto-booking bot for **Lombok Transfer** (https://lomboktransfer.com) powered by **OpenWA** (https://github.com/rmyndharis/OpenWA) and **DeepSeek V3** via **OpenRouter** with industry-standard resilience and human hand-off.

---

## 🌟 Key Features

1. **Official Catalog & Price Synchronization**:
   - Direct integration with Lombok Transfer's Supabase `routes` table (cached with 10-minute TTL).
   - Fixed pricing per vehicle (never per person).
   - Automatic calculation of **20% night surcharge** for pickups between 23:00 - 05:00 WITA.
   - Transparent all-inclusive guarantees (car, driver, petrol, parking, airport meet & greet).
2. **DeepSeek V3 + OpenRouter Multi-Model Fallback**:
   - Primary: `deepseek/deepseek-chat` (DeepSeek-V3).
   - Automatic multi-model fallback (`meta-llama/llama-3.3-70b-instruct`, `google/gemini-2.0-flash-001`).
   - Circuit-breaker & retry with exponential backoff.
3. **End-to-End Auto-Booking System**:
   - Tool calling automatically creates records in `guests`, `bookings` (status: `pending`, source: `whatsapp`), and `booking_trips`.
   - Generates unique booking reference (`LT-YYYY-XXXX`) and instant verification link (`https://lomboktransfer.com/verify/{booking_code}`).
   - Instant WhatsApp notification dispatched to Lombok Transfer Admin.
4. **Human Hand-Off & Fallback**:
   - Detects guest requests for human staff or custom unlisted routes.
   - Automatically pauses AI auto-replies for that customer and alerts the admin.
5. **Debouncing & Non-text Media Handling**:
   - Buffers rapid-fire multi-bubble WhatsApp messages (2.5s window).
   - Polite fallback prompt for voice notes / media.

---

## 🏗️ Architecture

```
[Customer WhatsApp]
       │
       ▼
 [OpenWA Gateway] (Docker / Self-hosted)
       │  POST /webhook
       ▼
[LombokTransfer Bot] (Fastify + TypeScript)
  ├── 1. Debouncer Queue (2.5s window)
  ├── 2. Session Manager (Supabase: `bot_conversations`)
  ├── 3. OpenRouter Client (DeepSeek V3 + Multi-Model Fallback)
  ├── 4. Tool Execution:
  │      ├── check_route_price    --> Supabase (`routes` table)
  │      ├── list_popular_routes  --> Supabase (`routes` table)
  │      ├── create_booking       --> Supabase (`bookings`, `booking_trips`)
  │      └── transfer_to_human    --> WhatsApp Admin Alert
  └── 5. Reply Sender (OpenWA REST API)
```

---

## 🚀 Getting Started

### 1. Prerequisites
- Node.js >= 18.0.0
- Running [OpenWA](https://github.com/rmyndharis/OpenWA) instance
- OpenRouter API Key (https://openrouter.ai)
- Supabase Project URL & Service Role Key

### 2. Database Migration
Run the SQL migration in your Supabase SQL Editor:
```sql
-- Located at: src/migrations/create_bot_conversations.sql
CREATE TABLE IF NOT EXISTS public.bot_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_wa text NOT NULL UNIQUE,
  chat_id text NOT NULL,
  guest_name text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'handoff', 'completed')),
  messages jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_interaction_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
```

### 3. Installation
Navigate to `d:\projects\lomboktransfer\bot`:
```bash
cd d:\projects\lomboktransfer\bot
npm install
```

### 4. Configuration
Copy `.env.example` to `.env` and fill in your keys:
```bash
cp .env.example .env
```

| Variable | Description | Default |
|---|---|---|
| `PORT` | Bot webhook server port | `3001` |
| `OPENWA_API_URL` | Base URL of OpenWA instance | `http://localhost:2785` |
| `OPENWA_SESSION_ID` | WhatsApp session identifier | `default` |
| `OPENWA_API_KEY` | OpenWA operator API key | `required` |
| `OPENROUTER_API_KEY` | OpenRouter API key | `required` |
| `OPENROUTER_PRIMARY_MODEL`| Primary LLM | `deepseek/deepseek-chat` |
| `SUPABASE_URL` | Supabase project URL | `required` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Service Role Key | `required` |
| `ADMIN_WA_NUMBER` | WhatsApp number for admin alerts | `6281234567890` |

### 5. Running the Bot
Development mode (auto-reload):
```bash
npm run dev
```

Production build & start:
```bash
npm run build
npm start
```

---

## 🔗 Connecting OpenWA to the Bot Webhook

Register this bot's webhook endpoint in your OpenWA instance:

```bash
curl -X POST http://YOUR_OPENWA_HOST:2785/api/sessions/{SESSION_ID}/webhooks \
  -H "Content-Type: application/json" \
  -H "X-API-Key: YOUR_OPENWA_API_KEY" \
  -d '{
    "url": "http://YOUR_BOT_SERVER_IP:3001/webhook",
    "events": ["message"],
    "enabled": true
  }'
```

---

## 🛠️ Management Endpoints

- **Health check**: `GET http://localhost:3001/health`
- **Force refresh route cache**: `POST http://localhost:3001/api/refresh-routes`
- **Resume bot for hand-off contact**: `POST http://localhost:3001/api/sessions/:phone/resume`

---

## 🚀 VPS Production Deployment

Proyek ini telah dideploy secara penuh ke VPS Debian 12 (`<VPS_IP>`) menggunakan Docker Compose.

- **Panduan Lengkap Operasional & Troubleshooting**: Baca [`bot/DEPLOYMENT.md`](./DEPLOYMENT.md)
- **Cek Status & Ambil QR WhatsApp**:
  ```bash
  python bot/scripts/check_status.py
  ```
- **Deploy Ulang Kode ke VPS**:
  ```bash
  python bot/scripts/deploy.py
  ```

