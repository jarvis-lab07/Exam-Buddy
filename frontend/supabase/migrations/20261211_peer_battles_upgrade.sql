-- Idempotent upgrade for Peer Quiz Battle Arena (Subject/Topic config, Live Sync, Battle Stats)
-- Safe to run multiple times in Supabase SQL Editor.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS battle_wins INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS battle_losses INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS battle_ties INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS battle_points INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS battle_win_streak INT DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.peer_battles (
  room_code TEXT PRIMARY KEY,
  host_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  host_name TEXT NOT NULL,
  guest_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  guest_name TEXT,
  subject_name TEXT DEFAULT 'Computer Science',
  topic_name TEXT DEFAULT 'General Syllabus',
  difficulty TEXT DEFAULT 'medium',
  battle_mode TEXT DEFAULT 'classic' CHECK (battle_mode IN ('classic', 'blitz', 'sudden_death')),
  question_count INT DEFAULT 10,
  time_per_question INT DEFAULT 15,
  questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  host_score INT DEFAULT 0,
  guest_score INT DEFAULT 0,
  host_progress INT DEFAULT 0,
  guest_progress INT DEFAULT 0,
  host_streak INT DEFAULT 0,
  guest_streak INT DEFAULT 0,
  host_ready BOOLEAN DEFAULT FALSE,
  guest_ready BOOLEAN DEFAULT FALSE,
  host_answers JSONB DEFAULT '[]'::jsonb,
  guest_answers JSONB DEFAULT '[]'::jsonb,
  round_number INT DEFAULT 1,
  started_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'active', 'finished')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.peer_battles
  ADD COLUMN IF NOT EXISTS topic_name TEXT DEFAULT 'General Syllabus',
  ADD COLUMN IF NOT EXISTS difficulty TEXT DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS battle_mode TEXT DEFAULT 'classic',
  ADD COLUMN IF NOT EXISTS question_count INT DEFAULT 10,
  ADD COLUMN IF NOT EXISTS time_per_question INT DEFAULT 15,
  ADD COLUMN IF NOT EXISTS host_streak INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS guest_streak INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS host_ready BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS guest_ready BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS host_answers JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS guest_answers JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS round_number INT DEFAULT 1,
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;

-- If peer_battles previously had FK constraints to public.profiles(id) instead of auth.users(id),
-- keep existing constraints untouched or drop/recreate if needed; ensure Realtime delivers full rows:
ALTER TABLE public.peer_battles REPLICA IDENTITY FULL;
ALTER TABLE public.peer_battles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated students can view peer battles" ON public.peer_battles;
CREATE POLICY "Authenticated students can view peer battles" ON public.peer_battles
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Authenticated students can create peer battles" ON public.peer_battles;
CREATE POLICY "Authenticated students can create peer battles" ON public.peer_battles
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = host_id);

DROP POLICY IF EXISTS "Battle participants can update peer battles" ON public.peer_battles;
CREATE POLICY "Battle participants can update peer battles" ON public.peer_battles
  FOR UPDATE TO authenticated
  USING (
    (SELECT auth.uid()) = host_id
    OR (SELECT auth.uid()) = guest_id
    OR (status IN ('waiting', 'active') AND guest_id IS NULL)
  )
  WITH CHECK (
    (SELECT auth.uid()) = host_id
    OR (SELECT auth.uid()) = guest_id
  );

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.peer_battles;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;
