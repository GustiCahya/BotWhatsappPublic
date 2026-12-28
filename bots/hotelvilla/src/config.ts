import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const configSchema = z.object({
  PORT: z.coerce.number().default(3003),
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

  // Property & Booking Settings
  BUSINESS_NAME: z.string().default('AERIS Sky Homes'),
  PROPERTY_LOCATION: z.string().default('Lombok & Bali Coastal Collection'),
  CHECK_IN_TIME: z.string().default('14:00 WITA'),
  CHECK_OUT_TIME: z.string().default('12:00 WITA'),
  ADMIN_WA_NUMBER: z.string().default('6281234567890'),
  DEBOUNCE_MS: z.coerce.number().default(500),
  RATE_LIMIT_PER_HOUR: z.coerce.number().default(60),
  DP_PERCENTAGE: z.coerce.number().default(30),

  // Bank Transfer Settings
  BANK_NAME: z.string().default('BCA'),
  BANK_ACCOUNT_NUMBER: z.string().default('1234567890'),
  BANK_ACCOUNT_NAME: z.string().default('AERIS Sky Homes'),

  // Developer Error & Health Alerts (Telegram)
  TELEGRAM_BOT_TOKEN: z.string().default(''),
  TELEGRAM_CHAT_ID: z.string().default(''),

  // SQLite Path
  SQLITE_DB_PATH: z.string().default('./data/bot.db'),
});

const parsed = configSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid bot configuration:', parsed.error.format());
}

export const config = parsed.success ? parsed.data : configSchema.parse({});
export type Config = typeof config;
