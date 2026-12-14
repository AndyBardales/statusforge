-- IdeaForge schema: notes, attachments, AI audit runs, RLS, Storage RLS, and Realtime

-- 1. Core tables
CREATE TABLE public.notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  content TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'idea' CHECK (category IN ('idea', 'nota', 'tarea', 'proyecto')),
  tags TEXT[] NOT NULL DEFAULT '{}',
  ai_summary TEXT,
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  color TEXT NOT NULL DEFAULT 'amber' CHECK (color IN ('amber', 'emerald', 'sky', 'rose', 'violet', 'slate')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.note_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id UUID NOT NULL REFERENCES public.notes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  file_size BIGINT NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  storage_key TEXT NOT NULL,
  storage_url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.note_ai_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id UUID REFERENCES public.notes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('summarize', 'extract_tags', 'expand_idea', 'action_items')),
  mode TEXT NOT NULL CHECK (mode IN ('openrouter', 'local-edge-fallback')),
  model TEXT,
  output TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Indexes for RLS and query performance
CREATE INDEX idx_notes_user_pinned_updated
  ON public.notes (user_id, is_pinned DESC, updated_at DESC);

CREATE INDEX idx_note_attachments_note_id
  ON public.note_attachments (note_id);

CREATE INDEX idx_note_attachments_user_id
  ON public.note_attachments (user_id);

CREATE INDEX idx_note_ai_runs_user_created
  ON public.note_ai_runs (user_id, created_at DESC);

CREATE INDEX idx_note_ai_runs_note_id
  ON public.note_ai_runs (note_id);

-- 3. Integrity triggers
CREATE OR REPLACE FUNCTION public.prevent_user_id_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'user_id cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER notes_updated_at
  BEFORE UPDATE ON public.notes
  FOR EACH ROW
  EXECUTE FUNCTION system.update_updated_at();

CREATE TRIGGER notes_immutable_owner
  BEFORE UPDATE ON public.notes
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_user_id_change();

CREATE TRIGGER note_attachments_immutable_owner
  BEFORE UPDATE ON public.note_attachments
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_user_id_change();

-- 4. Row Level Security on application tables
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.note_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.note_ai_runs ENABLE ROW LEVEL SECURITY;

-- Restrict anon; grant authenticated explicitly
REVOKE ALL ON public.notes FROM anon;
REVOKE ALL ON public.note_attachments FROM anon;
REVOKE ALL ON public.note_ai_runs FROM anon;

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notes TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.note_attachments TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.note_ai_runs TO authenticated;

-- Notes policies
CREATE POLICY notes_owner_select ON public.notes
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY notes_owner_insert ON public.notes
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY notes_owner_update ON public.notes
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY notes_owner_delete ON public.notes
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- Helper for checking note ownership without recursive RLS
CREATE OR REPLACE FUNCTION public.owns_note(target_note_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.notes
    WHERE id = target_note_id AND user_id = auth.uid()
  );
$$;

-- Note attachments policies
CREATE POLICY note_attachments_owner_select ON public.note_attachments
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY note_attachments_owner_insert ON public.note_attachments
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND public.owns_note(note_id)
  );

CREATE POLICY note_attachments_owner_delete ON public.note_attachments
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- AI runs policies
CREATE POLICY note_ai_runs_owner_select ON public.note_ai_runs
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY note_ai_runs_owner_insert ON public.note_ai_runs
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (note_id IS NULL OR public.owns_note(note_id))
  );

CREATE POLICY note_ai_runs_owner_delete ON public.note_ai_runs
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- 5. Storage RLS (owner-only private attachments bucket)
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS storage_objects_owner_select ON storage.objects;
DROP POLICY IF EXISTS storage_objects_owner_insert ON storage.objects;
DROP POLICY IF EXISTS storage_objects_owner_update ON storage.objects;
DROP POLICY IF EXISTS storage_objects_owner_delete ON storage.objects;

CREATE POLICY storage_objects_owner_select ON storage.objects
  FOR SELECT TO authenticated
  USING (uploaded_by = (SELECT auth.jwt() ->> 'sub'));

CREATE POLICY storage_objects_owner_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (uploaded_by = (SELECT auth.jwt() ->> 'sub'));

CREATE POLICY storage_objects_owner_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (uploaded_by = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK (uploaded_by = (SELECT auth.jwt() ->> 'sub'));

CREATE POLICY storage_objects_owner_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (uploaded_by = (SELECT auth.jwt() ->> 'sub'));

GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;

-- 6. Realtime channel + live DB trigger
INSERT INTO realtime.channels (pattern, description, enabled)
VALUES ('notes:%', 'Live per-user notes synchronization', true)
ON CONFLICT (pattern) DO UPDATE
SET description = EXCLUDED.description,
    enabled = EXCLUDED.enabled;

ALTER TABLE realtime.channels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_subscribe_own_notes ON realtime.channels;

CREATE POLICY users_subscribe_own_notes
  ON realtime.channels
  FOR SELECT TO authenticated
  USING (
    pattern = 'notes:%'
    AND split_part(realtime.channel_name(), ':', 2) = (SELECT auth.uid())::text
  );

CREATE OR REPLACE FUNCTION public.notify_notes_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, realtime, pg_temp
AS $$
DECLARE
  target_user UUID;
  target_id UUID;
BEGIN
  target_user := COALESCE(NEW.user_id, OLD.user_id);
  target_id := COALESCE(NEW.id, OLD.id);

  PERFORM realtime.publish(
    'notes:' || target_user::text,
    'notes_changed',
    jsonb_build_object(
      'op', TG_OP,
      'id', target_id,
      'updated_at', NOW()
    )
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER notes_realtime_trigger
  AFTER INSERT OR UPDATE OR DELETE ON public.notes
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_notes_change();
