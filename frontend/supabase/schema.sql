-- Exam-Buddy Master PostgreSQL Schema & Vector RAG Setup
-- Run this in your Supabase SQL Editor (https://supabase.com/dashboard/project/_/sql)

-- 1. Enable Vector Extension for RAG Search
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Student Profiles Table
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
  handle TEXT UNIQUE,
  full_name TEXT,
  avatar_url TEXT,
  college_name TEXT,
  degree TEXT,
  branch TEXT,
  semester INT DEFAULT 1,
  study_streak INT DEFAULT 1,
  total_study_minutes INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 3. Subjects Table
CREATE TABLE IF NOT EXISTS public.subjects (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  code TEXT NOT NULL,
  degree TEXT NOT NULL,
  term TEXT NOT NULL,
  color TEXT DEFAULT '#7C3AED',
  exam_date DATE,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 4. Syllabus Units Table
CREATE TABLE IF NOT EXISTS public.units (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  subject_id UUID REFERENCES public.subjects(id) ON DELETE CASCADE NOT NULL,
  number INT NOT NULL,
  title TEXT NOT NULL,
  topics TEXT[] DEFAULT '{}',
  pyq_count INT DEFAULT 0,
  status TEXT CHECK (status IN ('completed', 'in_progress', 'not_started')) DEFAULT 'not_started',
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 5. Uploaded Documents Table
CREATE TABLE IF NOT EXISTS public.documents (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  unit_id UUID REFERENCES public.units(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_size BIGINT NOT NULL,
  raw_text TEXT,
  status TEXT CHECK (status IN ('uploaded', 'processing', 'indexed', 'failed')) DEFAULT 'uploaded',
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 6. Document Section Chunks & Vector Embeddings for RAG
CREATE TABLE IF NOT EXISTS public.document_sections (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  document_id UUID REFERENCES public.documents(id) ON DELETE CASCADE NOT NULL,
  unit_id UUID REFERENCES public.units(id) ON DELETE CASCADE,
  subject_id UUID REFERENCES public.subjects(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  embedding vector(1536), -- Vector dimensions for text-embedding-3-small
  token_count INT,
  section_index INT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Index for fast vector similarity search
CREATE INDEX IF NOT EXISTS document_sections_embedding_idx 
  ON public.document_sections 
  USING ivfflat (embedding vector_cosine_ops) 
  WITH (lists = 100);

-- 7. Flashcard Decks & Cards Table
CREATE TABLE IF NOT EXISTS public.flashcard_decks (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  subject_id UUID REFERENCES public.subjects(id) ON DELETE CASCADE,
  unit_id UUID REFERENCES public.units(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  card_count INT DEFAULT 0,
  mastery_percentage INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.flashcards (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  deck_id UUID REFERENCES public.flashcard_decks(id) ON DELETE CASCADE NOT NULL,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  explanation TEXT,
  repetition_level INT DEFAULT 0,
  interval_days FLOAT DEFAULT 1,
  ease_factor FLOAT DEFAULT 2.5,
  next_review_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 8. Study Focus Logs
CREATE TABLE IF NOT EXISTS public.study_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  duration_minutes INT NOT NULL,
  session_type TEXT DEFAULT 'pomodoro', -- 'pomodoro', 'flashcards', 'quiz', 'ai_chat'
  completed_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 9. RLS (Row Level Security) Policies
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_logs ENABLE ROW LEVEL SECURITY;

-- Simple User Isolation Policies
CREATE POLICY "Users can manage their own profile" ON public.profiles FOR ALL USING (auth.uid() = id);
CREATE POLICY "Users can manage their own subjects" ON public.subjects FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users can access units of their subjects" ON public.units FOR ALL USING (
  EXISTS (SELECT 1 FROM public.subjects WHERE id = units.subject_id AND user_id = auth.uid())
);
CREATE POLICY "Users can manage their documents" ON public.documents FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users can access sections of their documents" ON public.document_sections FOR ALL USING (
  EXISTS (SELECT 1 FROM public.documents WHERE id = document_sections.document_id AND user_id = auth.uid())
);
CREATE POLICY "Users can manage flashcard decks" ON public.flashcard_decks FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users can manage flashcards" ON public.flashcards FOR ALL USING (
  EXISTS (SELECT 1 FROM public.flashcard_decks WHERE id = flashcards.deck_id AND user_id = auth.uid())
);
CREATE POLICY "Users can manage study logs" ON public.study_logs FOR ALL USING (auth.uid() = user_id);

-- 10. Vector Similarity Match Function for RAG Chat (4-Scope Engine)
CREATE OR REPLACE FUNCTION match_document_sections (
  query_embedding vector(1536),
  match_threshold float DEFAULT 0.5,
  match_count int DEFAULT 5,
  filter_subject_id uuid DEFAULT NULL,
  filter_unit_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  document_id uuid,
  content text,
  similarity float
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    ds.id,
    ds.document_id,
    ds.content,
    1 - (ds.embedding <=> query_embedding) AS similarity
  FROM public.document_sections ds
  JOIN public.documents d ON d.id = ds.document_id
  WHERE 
    d.user_id = auth.uid()
    AND (1 - (ds.embedding <=> query_embedding)) > match_threshold
    AND (filter_subject_id IS NULL OR ds.subject_id = filter_subject_id)
    AND (filter_unit_id IS NULL OR ds.unit_id = filter_unit_id)
  ORDER BY ds.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- 11. Google Drive Integration (BYOS) Connections
CREATE TABLE IF NOT EXISTS public.user_drive_connections (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL UNIQUE,
  google_user_email TEXT,
  google_account_id TEXT,
  scope TEXT DEFAULT 'https://www.googleapis.com/auth/drive.file',
  access_token_encrypted TEXT,
  refresh_token_encrypted TEXT,
  token_expiry TIMESTAMPTZ,
  is_connected BOOLEAN DEFAULT TRUE,
  last_synced_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Row-Level Security for Google Drive connections (User isolation)
ALTER TABLE public.user_drive_connections ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage their own drive connection" 
  ON public.user_drive_connections FOR ALL 
  USING (auth.uid() = user_id);

-- 12. Add Google Drive source tracking & Cohort Notes Sharing to documents table if missing
ALTER TABLE public.documents 
  ADD COLUMN IF NOT EXISTS source_type TEXT DEFAULT 'local_upload' CHECK (source_type IN ('local_upload', 'google_drive')),
  ADD COLUMN IF NOT EXISTS drive_file_id TEXT,
  ADD COLUMN IF NOT EXISTS drive_web_link TEXT,
  ADD COLUMN IF NOT EXISTS is_shared BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS cohort_key TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS college_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS branch TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS division TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS year_or_semester TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS shared_by_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS shared_by_handle TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS subject_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS subject_code TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS summary TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS download_count INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shared_at TIMESTAMPTZ;

-- 13. Real Registered Cohort, Live Study Presence & Friends System
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS department TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS division TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS year_or_semester TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS cohort_key TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS quiz_accuracy INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_studying_now BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS current_study_subject TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS current_study_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ DEFAULT NOW();

DROP POLICY IF EXISTS "Users can manage their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Registered students can view profiles" ON public.profiles;
CREATE POLICY "Registered students can view profiles" ON public.profiles FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT WITH CHECK (auth.uid() = id);
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE USING (auth.uid() = id);

CREATE TABLE IF NOT EXISTS public.friend_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  addressee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT friend_no_self CHECK (requester_id <> addressee_id),
  UNIQUE (requester_id, addressee_id)
);

ALTER TABLE public.friend_connections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own friend connections" ON public.friend_connections;
CREATE POLICY "Users can view their own friend connections" ON public.friend_connections
  FOR SELECT USING (auth.uid() = requester_id OR auth.uid() = addressee_id);

DROP POLICY IF EXISTS "Users can send friend requests" ON public.friend_connections;
CREATE POLICY "Users can send friend requests" ON public.friend_connections
  FOR INSERT WITH CHECK (auth.uid() = requester_id);

DROP POLICY IF EXISTS "Participants can update friend connections" ON public.friend_connections;
CREATE POLICY "Participants can update friend connections" ON public.friend_connections
  FOR UPDATE USING (auth.uid() = requester_id OR auth.uid() = addressee_id);

DROP POLICY IF EXISTS "Participants can delete friend connections" ON public.friend_connections;
CREATE POLICY "Participants can delete friend connections" ON public.friend_connections
  FOR DELETE USING (auth.uid() = requester_id OR auth.uid() = addressee_id);

DROP POLICY IF EXISTS "Cohort classmates and friends can view shared documents" ON public.documents;
CREATE POLICY "Cohort classmates and friends can view shared documents" ON public.documents
  FOR SELECT USING (
    auth.uid() IS NOT NULL
    AND is_shared = TRUE
    AND (
      (
        cohort_key <> ''
        AND cohort_key = (SELECT p.cohort_key FROM public.profiles p WHERE p.id = auth.uid())
      )
      OR EXISTS (
        SELECT 1 FROM public.friend_connections fc
        WHERE fc.status = 'accepted'
          AND (
            (fc.requester_id = auth.uid() AND fc.addressee_id = documents.user_id)
            OR (fc.addressee_id = auth.uid() AND fc.requester_id = documents.user_id)
          )
      )
    )
  );

-- 14. Direct Friend Chat Messages (Between accepted registered friends only)
CREATE TABLE IF NOT EXISTS public.friend_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES public.friend_connections(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  receiver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'note_share', 'study_invite')),
  shared_doc_id TEXT,
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS friend_messages_conn_idx ON public.friend_messages (connection_id, created_at ASC);
CREATE INDEX IF NOT EXISTS friend_messages_unread_idx ON public.friend_messages (receiver_id, is_read) WHERE is_read = FALSE;

ALTER TABLE public.friend_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Participants can view their friend messages" ON public.friend_messages;
CREATE POLICY "Participants can view their friend messages" ON public.friend_messages
  FOR SELECT USING (auth.uid() = sender_id OR auth.uid() = receiver_id);

DROP POLICY IF EXISTS "Accepted friends can send messages" ON public.friend_messages;
CREATE POLICY "Accepted friends can send messages" ON public.friend_messages
  FOR INSERT WITH CHECK (
    auth.uid() = sender_id
    AND EXISTS (
      SELECT 1 FROM public.friend_connections fc
      WHERE fc.id = connection_id
        AND fc.status = 'accepted'
        AND (
          (fc.requester_id = auth.uid() AND fc.addressee_id = receiver_id)
          OR (fc.addressee_id = auth.uid() AND fc.requester_id = receiver_id)
        )
    )
  );

DROP POLICY IF EXISTS "Receivers can mark messages read" ON public.friend_messages;
CREATE POLICY "Receivers can mark messages read" ON public.friend_messages
  FOR UPDATE USING (auth.uid() = receiver_id);

DROP POLICY IF EXISTS "Senders can delete own messages" ON public.friend_messages;
CREATE POLICY "Senders can delete own messages" ON public.friend_messages
  FOR DELETE USING (auth.uid() = sender_id);

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.friend_messages;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 15. Real-Time 1v1 Peer Quiz Battles & Battle Stats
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

