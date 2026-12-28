-- ========================================================
-- Migration: Create bot_conversations table
-- Run this in Supabase SQL Editor:
-- https://supabase.com/dashboard/project/injscuwpllomtdaixkuo/sql/new
-- ========================================================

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

-- Indexes for efficient lookup and state checking
CREATE INDEX IF NOT EXISTS idx_bot_conversations_phone ON public.bot_conversations(phone_wa);
CREATE INDEX IF NOT EXISTS idx_bot_conversations_status ON public.bot_conversations(status);
CREATE INDEX IF NOT EXISTS idx_bot_conversations_last_interaction ON public.bot_conversations(last_interaction_at);

-- RLS: Service role has full access
ALTER TABLE public.bot_conversations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow service role full access on bot_conversations"
  ON public.bot_conversations
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

