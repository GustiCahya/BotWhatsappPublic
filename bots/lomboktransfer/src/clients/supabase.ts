import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { config, getBotSupabaseKey } from '../config.js';

let supabaseInstance: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!supabaseInstance) {
    const key = getBotSupabaseKey();
    if (!config.SUPABASE_URL || !key) {
      console.warn('⚠️ Supabase URL or Secret Key missing in bot config. Database operations may fail.');
    }
    supabaseInstance = createClient(config.SUPABASE_URL, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return supabaseInstance;
}
