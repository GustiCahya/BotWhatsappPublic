# Multi-Bot WhatsApp AI Hub

> **Public Showcase Notice:** This repository is a sanitized public demonstration extracted from a private production monorepo for technical review and job applications. Client data, live server configurations, deployment scripts, and credentials have been removed or replaced with placeholders.

A containerized multi-tenant WhatsApp AI platform built with TypeScript, Fastify, Node 22 (`node:sqlite`), and a shared GOWA (`go-whatsapp-web-multidevice`) gateway. Each business domain runs in an isolated container with its own persona, tools, and persistent SQLite database while sharing a single low-memory WhatsApp gateway.

## Architecture

```
Internet (HTTPS / Caddy Reverse Proxy)
  ├── wa.example.com      -> gowa-gateway (port 3000)
  └── webhook.example.com -> hotel-bot (port 3003)
                                  │
                     ┌────────────┴────────────┐
                     ▼                         ▼
         Shared GOWA Gateway (3000)     Isolated Bot Services
         - Multi-device session         ├── bots/hotelvilla (3003, Active)
         - Webhook dispatch             ├── bots/klinikcantiksehat (3002, Profile: disabled)
                                        ├── bots/lomboktransfer (3001, Profile: disabled)
                                        └── bots/_template (Boilerplate)
```

## Included Bots

1. **`bots/hotelvilla` (Active Showcase)**
   - WhatsApp AI AutoBooking assistant for a hospitality demo (`AERIS Sky Homes`).
   - Handles availability inquiries, multi-language guest replies, PDF booking confirmation generation (`pdfkit`), and admin handoff.
2. **`bots/klinikcantiksehat` (Profile: `disabled`)**
   - Clinic appointment booking assistant backed by local SQLite and Google Calendar integration examples.
3. **`bots/lomboktransfer` (Profile: `disabled`)**
   - Transport and tour booking bot backed by Supabase with route/trip catalog lookup and demo mode.
4. **`bots/_template`**
   - Reusable starter template with SQLite Dual-Memory (`sessions`, `customer_profiles`, `customer_memories`) and strict silence / escalation guards.

## Key Engineering Patterns

- **Dual-Memory SQLite (`node:sqlite`):** Separates short-term sliding-window conversation state (auto-reset after 12 hours of inactivity) from long-term customer preferences saved via AI tool calls.
- **Strict Silence & Human Escalation:** When a guest request falls outside the bot's verified catalog or requires payment verification, the bot transfers the thread to an admin WhatsApp number instead of guessing.
- **Inbound Message Debouncing:** Batches rapid consecutive WhatsApp messages (`DEBOUNCE_MS`) into a single LLM turn to avoid fragmented replies and cut token overhead.
- **Non-Text Media Filtering:** Drops uncaptioned stickers, voice notes, or attachments silently while still processing images that include text captions.

## Directory Structure

```text
BotWhatsappPublic/
├── docker-compose.yml       # Caddy + GOWA + isolated bot services
├── Caddyfile                # Automatic HTTPS reverse proxy config
├── deploy.sh                # Server pull & rebuild script
├── .env.example             # Root GOWA auth & webhook placeholders
└── bots/
    ├── hotelvilla/          # Active Hotel & Villa AI booking bot
    ├── klinikcantiksehat/   # Clinic booking bot
    ├── lomboktransfer/      # Transport & tour booking bot
    └── _template/           # Boilerplate for new domain bots
```

## Running Locally

### 1. Configure Environment Variables

Copy `.env.example` at the root and inside the bot folder you want to run:

```bash
cp .env.example .env
cp bots/hotelvilla/.env.example bots/hotelvilla/.env
```

Fill in your LLM API key, `GOWA_BASIC_AUTH`, and `ADMIN_WA_NUMBER`.

### 2. Start with Docker Compose

```bash
docker compose up -d --build
```

To run one of the disabled profile bots (`bot-klinikcantiksehat` or `bot-lomboktransfer`), enable the profile or start the service directly in `docker-compose.yml`.

### 3. Build & Run a Single Bot Without Docker

Requires Node.js `>= 22.0.0`:

```bash
cd bots/hotelvilla
npm install
npm run build
npm run dev
```
