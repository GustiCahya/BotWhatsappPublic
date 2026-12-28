import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const configSchema = z.object({
  PORT: z.coerce.number().default(3002),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.string().default('development'),

  // OpenWA Gateway
  OPENWA_API_URL: z.string().url().default('http://localhost:2785'),
  OPENWA_SESSION_ID: z.string().default('business2'),
  OPENWA_API_KEY: z.string().default(''),
  OPENWA_WEBHOOK_SECRET: z.string().optional().default(''),

  // OpenRouter LLM
  OPENROUTER_API_KEY: z.string().default(''),
  OPENROUTER_PRIMARY_MODEL: z.string().default('deepseek/deepseek-chat'),
  OPENROUTER_FALLBACK_MODELS: z.string().default('meta-llama/llama-3.3-70b-instruct,google/gemini-2.0-flash-001'),

  // Business Settings
  BUSINESS_NAME: z.string().default('Bisnis Dua'),
  ADMIN_WA_NUMBER: z.string().default('6281234567890'),
  DEBOUNCE_MS: z.coerce.number().default(2500),

  // SQLite Path
  SQLITE_DB_PATH: z.string().default('./data/bot.db'),
});

const parsed = configSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid bot configuration:', parsed.error.format());
}

export const config = parsed.success ? parsed.data : configSchema.parse({});
export type Config = typeof config;
