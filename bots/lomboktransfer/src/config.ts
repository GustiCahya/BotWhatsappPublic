import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const configSchema = z.object({
  PORT: z.coerce.number().default(3001),
  HOST: z.string().default('0.0.0.0'),
  
  // OpenWA
  OPENWA_API_URL: z.string().url().default('http://localhost:2785'),
  OPENWA_SESSION_ID: z.string().default('default'),
  OPENWA_API_KEY: z.string().default(''),
  OPENWA_WEBHOOK_SECRET: z.string().optional().default(''),
  
  // OpenRouter
  OPENROUTER_API_KEY: z.string().default(''),
  OPENROUTER_PRIMARY_MODEL: z.string().default('deepseek/deepseek-chat'),
  OPENROUTER_FALLBACK_MODELS: z.string().default('meta-llama/llama-3.3-70b-instruct,google/gemini-2.0-flash-001'),
  
  // Supabase (Dual-Key Support: Secret Key sb_secret_... with legacy Service Role Key fallback)
  SUPABASE_URL: z.string().url().default('https://injscuwpllomtdaixkuo.supabase.co'),
  SUPABASE_SECRET_KEY: z.string().optional().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(''),
  
  // Business Settings
  ADMIN_WA_NUMBER: z.string().default('6281234567890'),
  PUBLIC_SITE_URL: z.string().url().default('https://lomboktransfer.com'),
  DEBOUNCE_MS: z.coerce.number().default(750),

  // Demo Mode Settings
  DEMO_MODE: z.coerce.boolean().default(false),
  SQLITE_DB_PATH: z.string().default('./data/bot.db'),
});

const parsed = configSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid bot configuration:', parsed.error.format());
}

export const config = parsed.success ? parsed.data : configSchema.parse({});
export type Config = typeof config;

let warnedBotLegacyKey = false;

/**
 * Resolves the Supabase backend secret key for the WhatsApp bot.
 * Prioritizes SUPABASE_SECRET_KEY (sb_secret_...)
 * Falls back to legacy SUPABASE_SERVICE_ROLE_KEY with a single graceful deprecation warning.
 */
export function getBotSupabaseKey(): string {
  const secret = process.env.SUPABASE_SECRET_KEY || config.SUPABASE_SECRET_KEY;
  if (secret && secret.trim() !== '') {
    return secret.trim();
  }

  const legacy = process.env.SUPABASE_SERVICE_ROLE_KEY || config.SUPABASE_SERVICE_ROLE_KEY;
  if (legacy && legacy.trim() !== '') {
    if (!warnedBotLegacyKey) {
      warnedBotLegacyKey = true;
      console.warn(
        '⚠️ [Supabase Migration Warning - Bot] Using legacy SUPABASE_SERVICE_ROLE_KEY. ' +
        'Supabase is retiring legacy JWT keys in 2027. ' +
        'Please generate and switch to SUPABASE_SECRET_KEY (sb_secret_...) in your bot environment.'
      );
    }
    return legacy.trim();
  }

  return '';
}
