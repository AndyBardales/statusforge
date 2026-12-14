-- StatusForge: Production-grade Uptime Monitor & Public Status Page schema
-- Cleanly retires the IdeaForge demo objects and provisions StatusForge.

-- 0. Retire IdeaForge demo objects
DROP TABLE IF EXISTS public.note_ai_runs, public.note_attachments, public.notes CASCADE;
DROP FUNCTION IF EXISTS public.owns_note(UUID), public.notify_notes_change(), public.prevent_user_id_change() CASCADE;
DELETE FROM realtime.channels WHERE pattern = 'notes:%';

-- 1. Core tables
CREATE TABLE public.status_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(slug) BETWEEN 2 AND 60),
  description TEXT NOT NULL DEFAULT 'Monitoreo en tiempo real del estado de nuestros servicios.',
  brand_color TEXT NOT NULL DEFAULT '#10b981' CHECK (brand_color ~ '^#[0-9a-fA-F]{6}$'),
  logo_url TEXT,
  logo_key TEXT,
  is_public BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.monitors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status_page_id UUID NOT NULL REFERENCES public.status_pages(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  url TEXT NOT NULL CHECK (url ~ '^https?://'),
  method TEXT NOT NULL DEFAULT 'GET' CHECK (method IN ('GET', 'HEAD')),
  group_name TEXT NOT NULL DEFAULT 'Core Services' CHECK (char_length(trim(group_name)) BETWEEN 1 AND 60),
  expected_status INTEGER NOT NULL DEFAULT 200 CHECK (expected_status BETWEEN 100 AND 599),
  timeout_ms INTEGER NOT NULL DEFAULT 8000 CHECK (timeout_ms BETWEEN 1000 AND 20000),
  failure_threshold INTEGER NOT NULL DEFAULT 2 CHECK (failure_threshold BETWEEN 1 AND 10),
  is_active BOOLEAN NOT NULL DEFAULT true,
  show_on_status_page BOOLEAN NOT NULL DEFAULT true,
  -- Server-maintained telemetry fields (client UPDATE revoked below)
  current_status TEXT NOT NULL DEFAULT 'pending' CHECK (current_status IN ('pending', 'operational', 'degraded', 'down', 'paused')),
  last_status_code INTEGER,
  last_latency_ms INTEGER CHECK (last_latency_ms IS NULL OR last_latency_ms >= 0),
  last_checked_at TIMESTAMPTZ,
  consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Append-only heartbeat telemetry (clients can only SELECT their own)
CREATE TABLE public.heartbeats (
  id BIGSERIAL PRIMARY KEY,
  monitor_id UUID NOT NULL REFERENCES public.monitors(id) ON DELETE CASCADE,
  status_page_id UUID NOT NULL REFERENCES public.status_pages(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  is_up BOOLEAN NOT NULL,
  status_code INTEGER,
  latency_ms INTEGER NOT NULL CHECK (latency_ms >= 0),
  error_message TEXT,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status_page_id UUID NOT NULL REFERENCES public.status_pages(id) ON DELETE CASCADE,
  monitor_id UUID REFERENCES public.monitors(id) ON DELETE SET NULL,
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 2 AND 160),
  severity TEXT NOT NULL DEFAULT 'major' CHECK (severity IN ('minor', 'major', 'critical')),
  status TEXT NOT NULL DEFAULT 'investigating' CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved')),
  auto_opened BOOLEAN NOT NULL DEFAULT false,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Append-only timeline updates for incidents
CREATE TABLE public.incident_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES public.incidents(id) ON DELETE CASCADE,
  status_page_id UUID NOT NULL REFERENCES public.status_pages(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved')),
  message TEXT NOT NULL CHECK (char_length(trim(message)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Strictly private alert webhooks (never exposed on public status pages)
CREATE TABLE public.alert_webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status_page_id UUID NOT NULL REFERENCES public.status_pages(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  target_url TEXT NOT NULL CHECK (target_url ~ '^https?://'),
  secret_header TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_triggered_at TIMESTAMPTZ,
  last_status_code INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Indexes for RLS, time-series lookups, and public page queries
CREATE INDEX idx_status_pages_owner ON public.status_pages (owner_id);
CREATE INDEX idx_status_pages_public_slug ON public.status_pages (slug) WHERE is_public = true;

CREATE INDEX idx_monitors_page ON public.monitors (status_page_id, group_name, created_at);
CREATE INDEX idx_monitors_owner ON public.monitors (owner_id);
CREATE INDEX idx_monitors_active ON public.monitors (is_active) WHERE is_active = true;

CREATE INDEX idx_heartbeats_monitor_checked ON public.heartbeats (monitor_id, checked_at DESC);
CREATE INDEX idx_heartbeats_page_checked ON public.heartbeats (status_page_id, checked_at DESC);
CREATE INDEX idx_heartbeats_owner ON public.heartbeats (owner_id);

CREATE INDEX idx_incidents_page_started ON public.incidents (status_page_id, started_at DESC);
CREATE INDEX idx_incidents_monitor_open ON public.incidents (monitor_id) WHERE status <> 'resolved';
CREATE INDEX idx_incidents_owner ON public.incidents (owner_id);

CREATE INDEX idx_incident_updates_incident ON public.incident_updates (incident_id, created_at ASC);
CREATE INDEX idx_incident_updates_owner ON public.incident_updates (owner_id);

CREATE INDEX idx_alert_webhooks_page ON public.alert_webhooks (status_page_id);
CREATE INDEX idx_alert_webhooks_owner ON public.alert_webhooks (owner_id);

-- 3. Integrity & Lifecycle Triggers
CREATE OR REPLACE FUNCTION public.prevent_owner_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'owner_id is immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_monitor_pause_state()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.is_active = false AND OLD.is_active = true THEN
    NEW.current_status := 'paused';
  ELSIF NEW.is_active = true AND OLD.is_active = false THEN
    NEW.current_status := 'pending';
    NEW.consecutive_failures := 0;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_incident_resolved_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'resolved' AND NEW.resolved_at IS NULL THEN
    NEW.resolved_at := NOW();
  ELSIF NEW.status <> 'resolved' AND NEW.resolved_at IS NOT NULL THEN
    NEW.resolved_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_incident_status_from_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.incidents
  SET status = NEW.status,
      resolved_at = CASE WHEN NEW.status = 'resolved' THEN COALESCE(resolved_at, NOW()) ELSE NULL END
  WHERE id = NEW.incident_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER status_pages_updated_at
  BEFORE UPDATE ON public.status_pages
  FOR EACH ROW EXECUTE FUNCTION system.update_updated_at();

CREATE TRIGGER status_pages_immutable_owner
  BEFORE UPDATE ON public.status_pages
  FOR EACH ROW EXECUTE FUNCTION public.prevent_owner_change();

CREATE TRIGGER monitors_updated_at
  BEFORE UPDATE ON public.monitors
  FOR EACH ROW EXECUTE FUNCTION system.update_updated_at();

CREATE TRIGGER monitors_immutable_owner
  BEFORE UPDATE ON public.monitors
  FOR EACH ROW EXECUTE FUNCTION public.prevent_owner_change();

CREATE TRIGGER monitors_pause_state
  BEFORE UPDATE ON public.monitors
  FOR EACH ROW EXECUTE FUNCTION public.sync_monitor_pause_state();

CREATE TRIGGER incidents_updated_at
  BEFORE UPDATE ON public.incidents
  FOR EACH ROW EXECUTE FUNCTION system.update_updated_at();

CREATE TRIGGER incidents_immutable_owner
  BEFORE UPDATE ON public.incidents
  FOR EACH ROW EXECUTE FUNCTION public.prevent_owner_change();

CREATE TRIGGER incidents_resolved_at
  BEFORE INSERT OR UPDATE ON public.incidents
  FOR EACH ROW EXECUTE FUNCTION public.sync_incident_resolved_at();

CREATE TRIGGER incident_updates_sync_parent
  AFTER INSERT ON public.incident_updates
  FOR EACH ROW EXECUTE FUNCTION public.sync_incident_status_from_update();

-- 4. SECURITY DEFINER Ownership Helpers (recursion-safe)
CREATE OR REPLACE FUNCTION public.owns_status_page(target_page_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.status_pages
    WHERE id = target_page_id AND owner_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.owns_incident(target_incident_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.incidents
    WHERE id = target_incident_id AND owner_id = auth.uid()
  );
$$;

-- 5. Row Level Security & Least-Privilege Column Grants
ALTER TABLE public.status_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.heartbeats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incident_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alert_webhooks ENABLE ROW LEVEL SECURITY;

-- Zero direct table access for anonymous visitors (they use sanitized RPCs)
REVOKE ALL ON public.status_pages FROM anon;
REVOKE ALL ON public.monitors FROM anon;
REVOKE ALL ON public.heartbeats FROM anon;
REVOKE ALL ON public.incidents FROM anon;
REVOKE ALL ON public.incident_updates FROM anon;
REVOKE ALL ON public.alert_webhooks FROM anon;

GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- status_pages
REVOKE ALL ON public.status_pages FROM authenticated;
GRANT SELECT, INSERT, DELETE ON public.status_pages TO authenticated;
GRANT UPDATE (name, slug, description, brand_color, logo_url, logo_key, is_public) ON public.status_pages TO authenticated;

CREATE POLICY status_pages_owner_select ON public.status_pages
  FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));
CREATE POLICY status_pages_owner_insert ON public.status_pages
  FOR INSERT TO authenticated WITH CHECK (owner_id = (SELECT auth.uid()));
CREATE POLICY status_pages_owner_update ON public.status_pages
  FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (owner_id = (SELECT auth.uid()));
CREATE POLICY status_pages_owner_delete ON public.status_pages
  FOR DELETE TO authenticated USING (owner_id = (SELECT auth.uid()));

-- monitors (client cannot update server-maintained telemetry columns!)
REVOKE ALL ON public.monitors FROM authenticated;
GRANT SELECT, INSERT, DELETE ON public.monitors TO authenticated;
GRANT UPDATE (
  name, url, method, group_name, expected_status,
  timeout_ms, failure_threshold, is_active, show_on_status_page
) ON public.monitors TO authenticated;

CREATE POLICY monitors_owner_select ON public.monitors
  FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));
CREATE POLICY monitors_owner_insert ON public.monitors
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND public.owns_status_page(status_page_id));
CREATE POLICY monitors_owner_update ON public.monitors
  FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (owner_id = (SELECT auth.uid()) AND public.owns_status_page(status_page_id));
CREATE POLICY monitors_owner_delete ON public.monitors
  FOR DELETE TO authenticated USING (owner_id = (SELECT auth.uid()));

-- heartbeats (read-only for authenticated owners; written only by server prober)
REVOKE ALL ON public.heartbeats FROM authenticated;
GRANT SELECT ON public.heartbeats TO authenticated;

CREATE POLICY heartbeats_owner_select ON public.heartbeats
  FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));

-- incidents
REVOKE ALL ON public.incidents FROM authenticated;
GRANT SELECT, INSERT, DELETE ON public.incidents TO authenticated;
GRANT UPDATE (title, severity, status, monitor_id) ON public.incidents TO authenticated;

CREATE POLICY incidents_owner_select ON public.incidents
  FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));
CREATE POLICY incidents_owner_insert ON public.incidents
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND public.owns_status_page(status_page_id));
CREATE POLICY incidents_owner_update ON public.incidents
  FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (owner_id = (SELECT auth.uid()) AND public.owns_status_page(status_page_id));
CREATE POLICY incidents_owner_delete ON public.incidents
  FOR DELETE TO authenticated USING (owner_id = (SELECT auth.uid()));

-- incident_updates (append-only: no client UPDATE/DELETE!)
REVOKE ALL ON public.incident_updates FROM authenticated;
GRANT SELECT, INSERT ON public.incident_updates TO authenticated;

CREATE POLICY incident_updates_owner_select ON public.incident_updates
  FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));
CREATE POLICY incident_updates_owner_insert ON public.incident_updates
  FOR INSERT TO authenticated
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND public.owns_status_page(status_page_id)
    AND public.owns_incident(incident_id)
  );

-- alert_webhooks (strictly private per owner)
REVOKE ALL ON public.alert_webhooks FROM authenticated;
GRANT SELECT, INSERT, DELETE ON public.alert_webhooks TO authenticated;
GRANT UPDATE (name, target_url, secret_header, is_active) ON public.alert_webhooks TO authenticated;

CREATE POLICY alert_webhooks_owner_select ON public.alert_webhooks
  FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));
CREATE POLICY alert_webhooks_owner_insert ON public.alert_webhooks
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND public.owns_status_page(status_page_id));
CREATE POLICY alert_webhooks_owner_update ON public.alert_webhooks
  FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (owner_id = (SELECT auth.uid()) AND public.owns_status_page(status_page_id));
CREATE POLICY alert_webhooks_owner_delete ON public.alert_webhooks
  FOR DELETE TO authenticated USING (owner_id = (SELECT auth.uid()));

-- 6. Sanitized Public Projection RPCs (never leak owner_id, private monitors, or webhooks)
CREATE OR REPLACE FUNCTION public.get_public_status_page(page_slug TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  target_page public.status_pages%ROWTYPE;
  monitors_json JSONB;
  incidents_json JSONB;
BEGIN
  SELECT * INTO target_page
  FROM public.status_pages
  WHERE slug = lower(trim(page_slug)) AND is_public = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(monitor_obj ORDER BY group_name, created_at), '[]'::jsonb)
  INTO monitors_json
  FROM (
    SELECT
      m.group_name,
      m.created_at,
      jsonb_build_object(
        'id', m.id,
        'name', m.name,
        'group_name', m.group_name,
        'url', m.url,
        'method', m.method,
        'is_active', m.is_active,
        'current_status', m.current_status,
        'last_status_code', m.last_status_code,
        'last_latency_ms', m.last_latency_ms,
        'last_checked_at', m.last_checked_at,
        'uptime_pct', COALESCE((
          SELECT ROUND((COUNT(*) FILTER (WHERE h.is_up)::numeric / NULLIF(COUNT(*), 0)) * 100, 2)
          FROM (
            SELECT is_up FROM public.heartbeats
            WHERE monitor_id = m.id
            ORDER BY checked_at DESC
            LIMIT 60
          ) h
        ), 100.00),
        'avg_latency_ms', COALESCE((
          SELECT ROUND(AVG(h.latency_ms))::integer
          FROM (
            SELECT latency_ms FROM public.heartbeats
            WHERE monitor_id = m.id AND is_up = true
            ORDER BY checked_at DESC
            LIMIT 60
          ) h
        ), 0),
        'heartbeats', COALESCE((
          SELECT jsonb_agg(hb ORDER BY checked_at ASC)
          FROM (
            SELECT
              checked_at,
              jsonb_build_object(
                'id', id,
                'is_up', is_up,
                'status_code', status_code,
                'latency_ms', latency_ms,
                'error_message', error_message,
                'checked_at', checked_at
              ) AS hb
            FROM public.heartbeats
            WHERE monitor_id = m.id
            ORDER BY checked_at DESC
            LIMIT 60
          ) recent
        ), '[]'::jsonb)
      ) AS monitor_obj
    FROM public.monitors m
    WHERE m.status_page_id = target_page.id
      AND m.show_on_status_page = true
  ) sub;

  SELECT COALESCE(jsonb_agg(inc_obj ORDER BY started_at DESC), '[]'::jsonb)
  INTO incidents_json
  FROM (
    SELECT
      i.started_at,
      jsonb_build_object(
        'id', i.id,
        'monitor_id', i.monitor_id,
        'title', i.title,
        'severity', i.severity,
        'status', i.status,
        'auto_opened', i.auto_opened,
        'started_at', i.started_at,
        'resolved_at', i.resolved_at,
        'updates', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', u.id,
              'status', u.status,
              'message', u.message,
              'created_at', u.created_at
            ) ORDER BY u.created_at ASC
          )
          FROM public.incident_updates u
          WHERE u.incident_id = i.id
        ), '[]'::jsonb)
      ) AS inc_obj
    FROM public.incidents i
    WHERE i.status_page_id = target_page.id
    ORDER BY i.started_at DESC
    LIMIT 15
  ) sub_inc;

  RETURN jsonb_build_object(
    'page', jsonb_build_object(
      'id', target_page.id,
      'name', target_page.name,
      'slug', target_page.slug,
      'description', target_page.description,
      'brand_color', target_page.brand_color,
      'logo_url', target_page.logo_url,
      'updated_at', target_page.updated_at
    ),
    'monitors', monitors_json,
    'incidents', incidents_json
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.list_public_status_pages()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT COALESCE(jsonb_agg(page_row ORDER BY updated_at DESC), '[]'::jsonb)
  FROM (
    SELECT
      sp.updated_at,
      jsonb_build_object(
        'slug', sp.slug,
        'name', sp.name,
        'description', sp.description,
        'brand_color', sp.brand_color,
        'logo_url', sp.logo_url,
        'monitor_count', (
          SELECT COUNT(*) FROM public.monitors m
          WHERE m.status_page_id = sp.id AND m.show_on_status_page = true
        ),
        'down_count', (
          SELECT COUNT(*) FROM public.monitors m
          WHERE m.status_page_id = sp.id AND m.show_on_status_page = true AND m.current_status = 'down'
        )
      ) AS page_row
    FROM public.status_pages sp
    WHERE sp.is_public = true
    ORDER BY sp.updated_at DESC
    LIMIT 12
  ) t;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_status_page(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_public_status_pages() TO anon, authenticated;

-- 7. Storage RLS (page-assets: public read for logos, owner-only writes)
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS storage_objects_owner_select ON storage.objects;
DROP POLICY IF EXISTS storage_objects_owner_insert ON storage.objects;
DROP POLICY IF EXISTS storage_objects_owner_update ON storage.objects;
DROP POLICY IF EXISTS storage_objects_owner_delete ON storage.objects;
DROP POLICY IF EXISTS storage_objects_public_read ON storage.objects;

CREATE POLICY storage_objects_public_read ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket = 'page-assets');

CREATE POLICY storage_objects_owner_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket = 'page-assets' AND uploaded_by = (SELECT auth.jwt() ->> 'sub'));

CREATE POLICY storage_objects_owner_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket = 'page-assets' AND uploaded_by = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK (bucket = 'page-assets' AND uploaded_by = (SELECT auth.jwt() ->> 'sub'));

CREATE POLICY storage_objects_owner_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket = 'page-assets' AND uploaded_by = (SELECT auth.jwt() ->> 'sub'));

GRANT USAGE ON SCHEMA storage TO anon, authenticated;
GRANT SELECT ON storage.objects TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON storage.objects TO authenticated;

-- 8. Realtime Channel + Live Telemetry & Incident Triggers
INSERT INTO realtime.channels (pattern, description, enabled)
VALUES ('status-page:%', 'Live uptime telemetry and incident updates per status page', true)
ON CONFLICT (pattern) DO UPDATE
SET description = EXCLUDED.description,
    enabled = EXCLUDED.enabled;

CREATE OR REPLACE FUNCTION public.can_subscribe_status_page(channel_str TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  raw_id TEXT;
  parsed_id UUID;
BEGIN
  raw_id := split_part(channel_str, ':', 2);
  IF raw_id IS NULL OR raw_id = '' THEN
    RETURN false;
  END IF;

  BEGIN
    parsed_id := raw_id::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;

  RETURN EXISTS (
    SELECT 1 FROM public.status_pages
    WHERE id = parsed_id
      AND (is_public = true OR owner_id = auth.uid())
  );
END;
$$;

ALTER TABLE realtime.channels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_subscribe_own_notes ON realtime.channels;
DROP POLICY IF EXISTS status_page_realtime_select ON realtime.channels;

CREATE POLICY status_page_realtime_select
  ON realtime.channels
  FOR SELECT TO anon, authenticated
  USING (
    pattern = 'status-page:%'
    AND public.can_subscribe_status_page(realtime.channel_name())
  );

CREATE OR REPLACE FUNCTION public.notify_status_page_telemetry()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, realtime, pg_temp
AS $$
BEGIN
  PERFORM realtime.publish(
    'status-page:' || NEW.status_page_id::text,
    'telemetry_updated',
    jsonb_build_object(
      'monitor_id', NEW.monitor_id,
      'is_up', NEW.is_up,
      'latency_ms', NEW.latency_ms,
      'status_code', NEW.status_code,
      'checked_at', NEW.checked_at
    )
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_status_page_incident()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, realtime, pg_temp
AS $$
BEGIN
  PERFORM realtime.publish(
    'status-page:' || NEW.status_page_id::text,
    'incident_updated',
    jsonb_build_object(
      'id', NEW.id,
      'status', NEW.status,
      'updated_at', NOW()
    )
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER heartbeats_realtime_trigger
  AFTER INSERT ON public.heartbeats
  FOR EACH ROW EXECUTE FUNCTION public.notify_status_page_telemetry();

CREATE TRIGGER incidents_realtime_trigger
  AFTER INSERT OR UPDATE ON public.incidents
  FOR EACH ROW EXECUTE FUNCTION public.notify_status_page_incident();

CREATE TRIGGER incident_updates_realtime_trigger
  AFTER INSERT ON public.incident_updates
  FOR EACH ROW EXECUTE FUNCTION public.notify_status_page_incident();
