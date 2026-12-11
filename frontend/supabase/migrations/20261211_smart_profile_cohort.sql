-- Smart Profile & Instant Same-Class Friend Auto-Connect Migration
-- Safe to run multiple times in Supabase SQL Editor.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS daily_goal_minutes INT DEFAULT 60,
  ADD COLUMN IF NOT EXISTS prn_number TEXT DEFAULT '';

-- Ensure semester column accepts readable labels like "Semester 6 (3rd Year)"
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'semester'
      AND data_type <> 'text'
  ) THEN
    ALTER TABLE public.profiles ALTER COLUMN semester TYPE TEXT USING semester::TEXT;
  ELSIF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'semester'
  ) THEN
    ALTER TABLE public.profiles ADD COLUMN semester TEXT DEFAULT '';
  END IF;
END $$;

-- Secure RPC: Automatically connects the authenticated student with classmates sharing the exact same cohort_key
CREATE OR REPLACE FUNCTION public.connect_same_class_friends()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me UUID := auth.uid();
  my_cohort TEXT;
  mate RECORD;
  connected_total INT := 0;
BEGIN
  IF me IS NULL THEN
    RETURN 0;
  END IF;

  SELECT cohort_key INTO my_cohort FROM public.profiles WHERE id = me;
  IF my_cohort IS NULL OR my_cohort = '' THEN
    RETURN 0;
  END IF;

  FOR mate IN
    SELECT id FROM public.profiles
    WHERE cohort_key = my_cohort AND id <> me
  LOOP
    -- Accept any existing pending connection or insert an accepted same-class connection
    IF EXISTS (
      SELECT 1 FROM public.friend_connections fc
      WHERE (fc.requester_id = me AND fc.addressee_id = mate.id)
         OR (fc.requester_id = mate.id AND fc.addressee_id = me)
    ) THEN
      UPDATE public.friend_connections
      SET status = 'accepted', updated_at = NOW()
      WHERE ((requester_id = me AND addressee_id = mate.id)
          OR (requester_id = mate.id AND addressee_id = me))
        AND status <> 'accepted';
    ELSE
      INSERT INTO public.friend_connections (requester_id, addressee_id, status)
      VALUES (me, mate.id, 'accepted')
      ON CONFLICT (requester_id, addressee_id) DO UPDATE
      SET status = 'accepted', updated_at = NOW();
    END IF;

    connected_total := connected_total + 1;
  END LOOP;

  RETURN connected_total;
END;
$$;

REVOKE ALL ON FUNCTION public.connect_same_class_friends() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.connect_same_class_friends() TO authenticated;
