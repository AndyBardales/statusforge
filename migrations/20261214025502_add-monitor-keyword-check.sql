-- Add GET response keyword assertion support to monitors
-- Enforces HTTP semantics at the database level: HEAD monitors cannot define a body keyword check.

ALTER TABLE public.monitors
  ADD COLUMN expected_keyword TEXT
    CHECK (expected_keyword IS NULL OR char_length(trim(expected_keyword)) BETWEEN 1 AND 120),
  ADD COLUMN keyword_mode TEXT NOT NULL DEFAULT 'contains'
    CHECK (keyword_mode IN ('contains', 'not_contains'));

ALTER TABLE public.monitors
  ADD CONSTRAINT monitors_keyword_requires_get
    CHECK (expected_keyword IS NULL OR method = 'GET');

-- Extend column-level UPDATE privileges for authenticated owners (telemetry remains protected)
GRANT UPDATE (expected_keyword, keyword_mode) ON public.monitors TO authenticated;

-- Update sanitized public projection RPC to expose only a safe boolean indicator (never leaking internal keywords)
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
        'has_keyword_check', (m.expected_keyword IS NOT NULL),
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
