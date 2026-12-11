-- ====================================================================
-- Exam-Buddy Master Supabase PostgreSQL Schema
-- Includes pgvector extension, storage bucket, RLS policies,
-- authentication profile sync, spaced repetition tracking, RAG chunking,
-- classroom exam sync, and campus cohorts.
-- ====================================================================

-- 1. Enable Vector Extension for RAG
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Storage Bucket for Study Documents (PDFs, Slides, Notes)
INSERT INTO storage.buckets (id, name, public) 
VALUES ('study-documents', 'study-documents', true) 
ON CONFLICT (id) DO UPDATE SET public = true;

-- Storage RLS Policies
DO $$
BEGIN
  -- Allow public read of study-documents
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE policyname = 'Allow public read of study-documents'
  ) THEN
    CREATE POLICY "Allow public read of study-documents" ON storage.objects
      FOR SELECT USING (bucket_id = 'study-documents');
  END IF;

  -- Allow uploads to study-documents
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE policyname = 'Allow uploads to study-documents'
  ) THEN
    CREATE POLICY "Allow uploads to study-documents" ON storage.objects
      FOR INSERT WITH CHECK (bucket_id = 'study-documents');
  END IF;

  -- Allow delete of study-documents
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE policyname = 'Allow delete study-documents'
  ) THEN
    CREATE POLICY "Allow delete study-documents" ON storage.objects
      FOR DELETE USING (bucket_id = 'study-documents');
  END IF;
END $$;

-- 3. Profiles Table (Extends Supabase Auth users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  handle TEXT UNIQUE,
  avatar_url TEXT,
  college_name TEXT DEFAULT '',
  degree TEXT DEFAULT '',
  department TEXT DEFAULT '',
  branch TEXT DEFAULT '',
  year_or_semester TEXT DEFAULT '',
  daily_goal_minutes INT DEFAULT 60,
  study_streak INT DEFAULT 0,
  streak_count INT DEFAULT 0,
  total_study_minutes INT DEFAULT 0,
  quiz_accuracy INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3b. User Login History & Audit Table
CREATE TABLE IF NOT EXISTS public.user_logins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  provider TEXT DEFAULT 'google',
  user_agent TEXT,
  ip_address TEXT,
  login_at TIMESTAMPTZ DEFAULT NOW()
);

-- Automatic Google OAuth User Creation & Sync Trigger
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, avatar_url, updated_at)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1)),
    NEW.raw_user_meta_data->>'avatar_url',
    NOW()
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    avatar_url = COALESCE(EXCLUDED.avatar_url, public.profiles.avatar_url),
    updated_at = NOW();

  INSERT INTO public.user_logins (user_id, email, provider, login_at)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_app_meta_data->>'provider', 'google'),
    NOW()
  );

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT OR UPDATE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 4. Campus Cohorts Table
CREATE TABLE IF NOT EXISTS public.campus_cohorts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  college_name TEXT NOT NULL,
  department TEXT NOT NULL,
  degree TEXT NOT NULL,
  year_or_semester TEXT NOT NULL,
  member_count INT DEFAULT 1,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(college_name, department, degree, year_or_semester)
);

-- 5. Subjects Table
CREATE TABLE IF NOT EXISTS public.subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  code TEXT NOT NULL,
  degree TEXT NOT NULL DEFAULT 'Engineering',
  term TEXT NOT NULL DEFAULT 'Semester 5',
  color TEXT DEFAULT '#8b5cf6',
  exam_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Units Table
CREATE TABLE IF NOT EXISTS public.units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  unit_number INT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  topics TEXT[],
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. Documents & Note Ingestion Table
CREATE TABLE IF NOT EXISTS public.documents (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  subject_id TEXT,
  unit_id TEXT,
  file_name TEXT NOT NULL,
  file_url TEXT,
  file_size TEXT,
  file_type TEXT DEFAULT 'pdf',
  category TEXT DEFAULT 'Lecture Notes',
  chunk_count INT DEFAULT 0,
  uploaded_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. Document Chunks & High-Dimensional Embeddings (pgvector RAG)
CREATE TABLE IF NOT EXISTS public.document_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id TEXT NOT NULL,
  subject_id TEXT,
  unit_id TEXT,
  chunk_index INT NOT NULL,
  content TEXT NOT NULL,
  token_count INT DEFAULT 0,
  embedding vector(1536),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- High-Scale HNSW Vector Index for sub-10ms similarity search
CREATE INDEX IF NOT EXISTS document_chunks_embedding_hnsw_idx 
ON public.document_chunks 
USING hnsw (embedding vector_cosine_ops)
WITH (m = 16, ef_construction = 64);

-- 9. Classroom Exam Timetable Sync Table
CREATE TABLE IF NOT EXISTS public.classroom_exams (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subject_code TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  exam_date TEXT NOT NULL,
  room TEXT DEFAULT 'Main Exam Hall',
  cohort TEXT DEFAULT 'Computer Engineering (B.Tech - Sem 5)',
  units_covered TEXT DEFAULT 'Units 1 to 5',
  added_by TEXT DEFAULT 'Batch Student',
  synced_count INT DEFAULT 1,
  total_marks INT DEFAULT 50,
  exam_type TEXT DEFAULT 'Theory',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. Flashcard Decks Table
CREATE TABLE IF NOT EXISTS public.flashcard_decks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  subject_id TEXT,
  unit_id TEXT,
  title TEXT NOT NULL,
  card_count INT DEFAULT 0,
  tag TEXT DEFAULT 'General',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 11. Flashcards (SM-2 Spaced Repetition) Table
CREATE TABLE IF NOT EXISTS public.flashcards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deck_id UUID REFERENCES public.flashcard_decks(id) ON DELETE CASCADE,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  explanation TEXT,
  repetition_level INT DEFAULT 0,
  interval_days INT DEFAULT 1,
  ease_factor FLOAT DEFAULT 2.5,
  next_review_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 12. Quizzes Table
CREATE TABLE IF NOT EXISTS public.quizzes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  subject_id TEXT,
  title TEXT NOT NULL,
  score INT DEFAULT 0,
  total_questions INT DEFAULT 0,
  completed_at TIMESTAMPTZ DEFAULT NOW()
);

-- 13. Mistake Notebook (Error Log) Table
CREATE TABLE IF NOT EXISTS public.mistake_notebook (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  subject_id TEXT,
  question TEXT NOT NULL,
  user_wrong_answer TEXT NOT NULL,
  correct_answer TEXT NOT NULL,
  explanation TEXT,
  reviewed BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 14. Study Focus Logs Table
CREATE TABLE IF NOT EXISTS public.study_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  duration_minutes INT NOT NULL,
  session_type TEXT DEFAULT 'pomodoro',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 15. Study Tasks Table (Per-user planner queue)
CREATE TABLE IF NOT EXISTS public.study_tasks (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subject_id TEXT,
  subject_name TEXT DEFAULT 'General',
  subject_color TEXT DEFAULT '#6366F1',
  topic_title TEXT NOT NULL,
  task_type TEXT DEFAULT 'revision',
  due_text TEXT DEFAULT 'Today',
  is_high_priority BOOLEAN DEFAULT FALSE,
  completed BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ====================================================================
-- RAG VECTOR SIMILARITY SEARCH FUNCTIONS
-- ====================================================================

-- 1. match_document_sections (invoked by frontend rag-service.ts)
CREATE OR REPLACE FUNCTION match_document_sections(
  query_embedding vector(1536),
  match_threshold float DEFAULT 0.2,
  match_count int DEFAULT 5,
  filter_subject_id TEXT DEFAULT NULL,
  filter_unit_id TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  document_id TEXT,
  content TEXT,
  similarity float,
  subject_id TEXT,
  unit_id TEXT
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    document_chunks.id,
    document_chunks.document_id,
    document_chunks.content,
    1 - (document_chunks.embedding <=> query_embedding) AS similarity,
    document_chunks.subject_id,
    document_chunks.unit_id
  FROM document_chunks
  WHERE (1 - (document_chunks.embedding <=> query_embedding)) > match_threshold
    AND (filter_subject_id IS NULL OR document_chunks.subject_id = filter_subject_id)
    AND (filter_unit_id IS NULL OR document_chunks.unit_id = filter_unit_id)
  ORDER BY document_chunks.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- 2. match_documents (classic function compatibility)
CREATE OR REPLACE FUNCTION match_documents(
  query_embedding vector(1536),
  match_threshold float DEFAULT 0.2,
  match_count int DEFAULT 5,
  filter_subject_id TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  document_id TEXT,
  content TEXT,
  similarity float
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    document_chunks.id,
    document_chunks.document_id,
    document_chunks.content,
    1 - (document_chunks.embedding <=> query_embedding) AS similarity
  FROM document_chunks
  WHERE (1 - (document_chunks.embedding <=> query_embedding)) > match_threshold
    AND (filter_subject_id IS NULL OR document_chunks.subject_id = filter_subject_id)
  ORDER BY document_chunks.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- ====================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ====================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_logins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.classroom_exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mistake_notebook ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campus_cohorts ENABLE ROW LEVEL SECURITY;

-- Profiles: Only real authenticated registered students can view profiles; user manages own profile
DROP POLICY IF EXISTS "Public profiles can be viewed by all" ON public.profiles;
DROP POLICY IF EXISTS "Registered students can view profiles" ON public.profiles;
CREATE POLICY "Registered students can view profiles" ON public.profiles FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT WITH CHECK (auth.uid() = id);
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE USING (auth.uid() = id);

-- User Logins: Users can view and record their own login history
DROP POLICY IF EXISTS "Users can view own login history" ON public.user_logins;
CREATE POLICY "Users can view own login history" ON public.user_logins FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can insert own login history" ON public.user_logins;
CREATE POLICY "Users can insert own login history" ON public.user_logins FOR INSERT WITH CHECK (auth.uid() = user_id);

-- Campus Cohorts: Authenticated students can read and register cohorts
DROP POLICY IF EXISTS "Authenticated students can manage cohorts" ON public.campus_cohorts;
CREATE POLICY "Authenticated students can manage cohorts" ON public.campus_cohorts FOR ALL
  USING (auth.uid() IS NOT NULL)
  WITH CHECK (auth.uid() IS NOT NULL);

-- Subjects & Units: Strictly per-user
DROP POLICY IF EXISTS "Subjects are viewable by all" ON public.subjects;
DROP POLICY IF EXISTS "Users can manage own subjects" ON public.subjects;
CREATE POLICY "Users can manage own subjects" ON public.subjects FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Units are viewable by all" ON public.units;
DROP POLICY IF EXISTS "Users can manage units of own subjects" ON public.units;
CREATE POLICY "Users can manage units of own subjects" ON public.units FOR ALL
  USING (EXISTS (SELECT 1 FROM public.subjects s WHERE s.id = subject_id AND s.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.subjects s WHERE s.id = subject_id AND s.user_id = auth.uid()));

-- Documents & Document Chunks: Per-user documents
DROP POLICY IF EXISTS "Documents viewable by all" ON public.documents;
DROP POLICY IF EXISTS "Users can insert documents" ON public.documents;
DROP POLICY IF EXISTS "Users manage own documents" ON public.documents;
CREATE POLICY "Users manage own documents" ON public.documents FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Document chunks viewable by all" ON public.document_chunks;
CREATE POLICY "Document chunks viewable by all" ON public.document_chunks FOR SELECT USING (true);
DROP POLICY IF EXISTS "Users can insert document chunks" ON public.document_chunks;
CREATE POLICY "Users can insert document chunks" ON public.document_chunks FOR INSERT WITH CHECK (true);

-- Classroom Exams: Shared across campus cohorts
DROP POLICY IF EXISTS "Classroom exams viewable by all" ON public.classroom_exams;
CREATE POLICY "Classroom exams viewable by all" ON public.classroom_exams FOR SELECT USING (true);
DROP POLICY IF EXISTS "Classroom exams manageable by all" ON public.classroom_exams;
CREATE POLICY "Classroom exams manageable by all" ON public.classroom_exams FOR ALL USING (true);

-- Flashcards & Decks: Per-user
DROP POLICY IF EXISTS "Decks viewable by all" ON public.flashcard_decks;
DROP POLICY IF EXISTS "Users manage own decks" ON public.flashcard_decks;
CREATE POLICY "Users manage own decks" ON public.flashcard_decks FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Flashcards viewable by all" ON public.flashcards;
DROP POLICY IF EXISTS "Users manage own flashcards" ON public.flashcards;
CREATE POLICY "Users manage own flashcards" ON public.flashcards FOR ALL
  USING (EXISTS (SELECT 1 FROM public.flashcard_decks d WHERE d.id = deck_id AND d.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.flashcard_decks d WHERE d.id = deck_id AND d.user_id = auth.uid()));

-- Study Logs & Study Tasks: Per-user
DROP POLICY IF EXISTS "Users manage own study logs" ON public.study_logs;
DROP POLICY IF EXISTS "Study logs readable by all" ON public.study_logs;
CREATE POLICY "Users manage own study logs" ON public.study_logs FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users manage own study tasks" ON public.study_tasks;
CREATE POLICY "Users manage own study tasks" ON public.study_tasks FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Mistake Notebook: Personal error logs
ALTER TABLE public.mistake_notebook
  ADD COLUMN IF NOT EXISTS subject_code TEXT DEFAULT 'GEN',
  ADD COLUMN IF NOT EXISTS topic_name TEXT DEFAULT 'General';

DROP POLICY IF EXISTS "Users manage own mistake notebook" ON public.mistake_notebook;
CREATE POLICY "Users manage own mistake notebook" ON public.mistake_notebook FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Quizzes: Per-user quiz scores & history
DROP POLICY IF EXISTS "Users manage own quizzes" ON public.quizzes;
CREATE POLICY "Users manage own quizzes" ON public.quizzes FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Google Drive Integration (BYOS) Connections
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

ALTER TABLE public.user_drive_connections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage their own drive connection" ON public.user_drive_connections;
CREATE POLICY "Users can manage their own drive connection" 
  ON public.user_drive_connections FOR ALL 
  USING (auth.uid() = user_id);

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
  ADD COLUMN IF NOT EXISTS raw_text TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS download_count INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shared_at TIMESTAMPTZ;

-- ====================================================================
-- REAL REGISTERED COHORT, LIVE STUDY PRESENCE & FRIENDS SYSTEM
-- ====================================================================
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS division TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS semester TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS cohort_key TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_studying_now BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS current_study_subject TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS current_study_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS profiles_cohort_key_idx ON public.profiles (cohort_key);
CREATE INDEX IF NOT EXISTS profiles_studying_now_idx ON public.profiles (is_studying_now) WHERE is_studying_now = TRUE;
CREATE INDEX IF NOT EXISTS documents_shared_cohort_idx ON public.documents (cohort_key, is_shared) WHERE is_shared = TRUE;

-- 16. Friend Connections Table (Real registered students only)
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

-- Shared Documents RLS: Classmates in the same cohort_key OR accepted friends can view shared notes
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

-- Safe counter increment RPC for shared notes downloads / AI syncs
CREATE OR REPLACE FUNCTION public.increment_shared_doc_download(doc_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.documents
  SET download_count = COALESCE(download_count, 0) + 1
  WHERE id = doc_id AND is_shared = TRUE;
END;
$$;

-- 17. Direct Friend Chat Messages (Between accepted registered friends only)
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

-- ====================================================================
-- 18. AI Tutor Chat History Table (Per-user persistent conversations)
-- ====================================================================
CREATE TABLE IF NOT EXISTS public.chat_messages (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  model TEXT,
  latency_ms INT,
  rag_sources_count INT DEFAULT 0,
  subject_id TEXT,
  scope TEXT DEFAULT 'scope1_unit',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS chat_messages_user_created_idx ON public.chat_messages (user_id, created_at ASC);
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own chat messages" ON public.chat_messages;
CREATE POLICY "Users manage own chat messages" ON public.chat_messages FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ====================================================================
-- 19. YouTube AI Lecture Workspaces Table (Per-user cloud sync)
-- ====================================================================
CREATE TABLE IF NOT EXISTS public.lecture_workspaces (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  youtube_url TEXT NOT NULL,
  title TEXT NOT NULL,
  thumbnail_url TEXT,
  duration_sec INT DEFAULT 3600,
  last_watched_timestamp_sec INT DEFAULT 0,
  completion_percent INT DEFAULT 0,
  subject_name TEXT,
  topic_title TEXT,
  unit_title TEXT,
  bookmarks JSONB DEFAULT '[]'::jsonb,
  notes JSONB DEFAULT '[]'::jsonb,
  chat_history JSONB DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, video_id)
);

ALTER TABLE public.lecture_workspaces ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own lecture workspaces" ON public.lecture_workspaces;
CREATE POLICY "Users manage own lecture workspaces" ON public.lecture_workspaces FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ====================================================================
-- 20. Real-Time 1v1 Peer Quiz Battles Table & Profile Battle Stats
-- ====================================================================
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

