import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const configSchema = z.object({
  PORT: z.coerce.number().default(3002),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.string().default('development'),

  // GOWA (go-whatsapp-web-multidevice) Gateway
  GOWA_API_URL: z.string().url().default('http://localhost:3000'),
  GOWA_DEVICE_ID: z.string().default(''),
  GOWA_BASIC_AUTH: z.string().default(''),
  GOWA_WEBHOOK_SECRET: z.string().optional().default(''),

  // OpenRouter LLM
  OPENROUTER_API_KEY: z.string().default(''),
  OPENROUTER_PRIMARY_MODEL: z.string().default('deepseek/deepseek-chat'),
  OPENROUTER_FALLBACK_MODELS: z.string().default('meta-llama/llama-3.3-70b-instruct,google/gemini-2.0-flash-001'),

  // Business & Clinic Settings
  BUSINESS_NAME: z.string().default('Klinik Cantik Sehat'),
  ADMIN_WA_NUMBER: z.string().default('6281234567890'),
  DEBOUNCE_MS: z.coerce.number().default(500),
  CLINIC_OPEN_HOUR: z.string().default('09:00'),
  CLINIC_CLOSE_HOUR: z.string().default('18:00'),
  TREATMENT_PRICE_FACIAL: z.coerce.number().default(150000),
  DP_AMOUNT: z.coerce.number().default(50000),
  PAYMENT_WINDOW_MINUTES: z.coerce.number().default(30),
  BANK_NAME: z.string().default('BCA'),
  BANK_ACCOUNT_NUMBER: z.string().default('1234567890'),
  BANK_ACCOUNT_NAME: z.string().default('Klinik Cantik Sehat'),
  CLINIC_LEGAL_PERMIT: z.string().default('No. Izin Klinik Pratama: 503/088/Dinkes-KCS'),
  CLINIC_ADDRESS: z.string().default('Jl. Raya Cantik Sehat No. 88, Mataram, Nusa Tenggara Barat'),

  // Google Calendar Integration
  GOOGLE_CALENDAR_ID: z.string().default('primary'),
  GOOGLE_SERVICE_ACCOUNT_KEY_PATH: z.string().default('./data/google-service-account.json'),

  // SQLite Path
  SQLITE_DB_PATH: z.string().default('./data/bot.db'),
});

const parsed = configSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid bot configuration:', parsed.error.format());
}

export const config = parsed.success ? parsed.data : configSchema.parse({});
export type Config = typeof config;
