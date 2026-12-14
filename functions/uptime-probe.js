// StatusForge Deno Edge Function: uptime-probe
// Executed by pg_cron every minute (CRON_SECRET) OR on-demand by an authenticated monitor owner.
// Includes strict SSRF protection, real HTTP timing, automatic incident lifecycle, and alert webhooks.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// Production-grade SSRF protection: block loopback, cloud metadata, RFC1918 private nets, and internal Docker names
function validateProbeUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'URL inválida' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Solo se permiten protocolos http:// o https://' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    return { ok: false, reason: 'Hostname vacío' };
  }

  // Block internal/single-label hostnames (e.g., localhost, postgres, postgrest, insforge, deno)
  if (!host.includes('.')) {
    return { ok: false, reason: `SSRF bloqueado: host interno "${host}" no permitido` };
  }

  const blockedSuffixes = ['.local', '.internal', '.localhost', '.lan', '.home.arpa'];
  if (blockedSuffixes.some((suffix) => host.endsWith(suffix))) {
    return { ok: false, reason: `SSRF bloqueado: dominio privado "${host}" no permitido` };
  }

  // IPv6 loopback / link-local / ULA
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd')
    ) {
      return { ok: false, reason: `SSRF bloqueado: dirección IPv6 privada "${host}"` };
    }
  }

  // IPv4 private / loopback / metadata ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    const isPrivate =
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) || // AWS/GCP/Azure metadata endpoint
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127); // CGNAT

    if (isPrivate) {
      return { ok: false, reason: `SSRF bloqueado: IP privada o de metadatos (${host})` };
    }
  }

  return { ok: true, parsed };
}

async function runSingleHttpCheck(monitor) {
  const validation = validateProbeUrl(monitor.url);
  if (!validation.ok) {
    return {
      is_up: false,
      status_code: null,
      latency_ms: 0,
      error_message: validation.reason,
      ssrf_blocked: true,
    };
  }

  const timeoutMs = Math.min(Math.max(Number(monitor.timeout_ms) || 8000, 1000), 15000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();

  try {
    const res = await fetch(monitor.url, {
      method: monitor.method === 'HEAD' ? 'HEAD' : 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'StatusForge-Monitor/1.0 (+https://statusforge.local)',
        Accept: '*/*',
      },
    });

    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const expected = Number(monitor.expected_status) || 200;
    const statusOk =
      expected === 200 ? res.status >= 200 && res.status < 400 : res.status === expected;

    if (!statusOk) {
      return {
        is_up: false,
        status_code: res.status,
        latency_ms: latencyMs,
        error_message: `HTTP ${res.status} (esperado ${expected})`,
        ssrf_blocked: false,
      };
    }

    // Optional GET body keyword assertion (detects silent failures returning HTTP 200)
    const keyword = (monitor.expected_keyword || '').trim();
    if (keyword && monitor.method !== 'HEAD') {
      const mode = monitor.keyword_mode === 'not_contains' ? 'not_contains' : 'contains';
      // Read safely capped at 128 KB to avoid unbounded memory usage on large pages
      let bodySample = '';
      try {
        const reader = res.body?.getReader?.();
        if (reader) {
          const decoder = new TextDecoder();
          let bytesRead = 0;
          const MAX_BYTES = 131072;
          while (bytesRead < MAX_BYTES) {
            const { value, done } = await reader.read();
            if (done) break;
            bytesRead += value.byteLength;
            bodySample += decoder.decode(value, { stream: true });
          }
          bodySample += decoder.decode();
          try {
            await reader.cancel();
          } catch {
            // ignore cancel error
          }
        } else {
          bodySample = (await res.text()).slice(0, 131072);
        }
      } catch {
        bodySample = '';
      }

      const found = bodySample.toLowerCase().includes(keyword.toLowerCase());
      if (mode === 'contains' && !found) {
        return {
          is_up: false,
          status_code: res.status,
          latency_ms: latencyMs,
          error_message: `HTTP ${res.status}: fallo en validación de contenido (palabra clave esperada ausente)`,
          ssrf_blocked: false,
        };
      }
      if (mode === 'not_contains' && found) {
        return {
          is_up: false,
          status_code: res.status,
          latency_ms: latencyMs,
          error_message: `HTTP ${res.status}: fallo en validación de contenido (patrón restringido detectado)`,
          ssrf_blocked: false,
        };
      }
    }

    return {
      is_up: true,
      status_code: res.status,
      latency_ms: latencyMs,
      error_message: null,
      ssrf_blocked: false,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const message =
      err && err.name === 'AbortError'
        ? `Timeout tras ${timeoutMs} ms`
        : err instanceof Error
          ? err.message.slice(0, 180)
          : 'Error de red';
    return {
      is_up: false,
      status_code: null,
      latency_ms: latencyMs,
      error_message: message,
      ssrf_blocked: false,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function dispatchWebhooks(adminClient, statusPageId, eventPayload) {
  const { data: webhooks } = await adminClient.database
    .from('alert_webhooks')
    .select('id, target_url, secret_header')
    .eq('status_page_id', statusPageId)
    .eq('is_active', true)
    .limit(10);

  if (!webhooks || webhooks.length === 0) return;

  for (const wh of webhooks) {
    const urlCheck = validateProbeUrl(wh.target_url);
    if (!urlCheck.ok) continue;

    const headers = { 'Content-Type': 'application/json' };
    if (wh.secret_header) {
      headers['X-StatusForge-Secret'] = wh.secret_header;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let code = null;
    try {
      const resp = await fetch(wh.target_url, {
        method: 'POST',
        headers,
        body: JSON.stringify(eventPayload),
        signal: controller.signal,
      });
      code = resp.status;
    } catch {
      code = 0;
    } finally {
      clearTimeout(timer);
    }

    await adminClient.database
      .from('alert_webhooks')
      .update({
        last_triggered_at: new Date().toISOString(),
        last_status_code: code,
      })
      .eq('id', wh.id);
  }
}

async function processMonitor(adminClient, monitor) {
  const result = await runSingleHttpCheck(monitor);
  const nowIso = new Date().toISOString();

  // 1. Insert append-only heartbeat
  await adminClient.database.from('heartbeats').insert([
    {
      monitor_id: monitor.id,
      status_page_id: monitor.status_page_id,
      owner_id: monitor.owner_id,
      is_up: result.is_up,
      status_code: result.status_code,
      latency_ms: result.latency_ms,
      error_message: result.error_message,
      checked_at: nowIso,
    },
  ]);

  // 2. Compute next monitor status & consecutive failures
  const nextFailures = result.is_up ? 0 : (Number(monitor.consecutive_failures) || 0) + 1;
  const threshold = Number(monitor.failure_threshold) || 2;
  let nextStatus = 'operational';
  if (!result.is_up) {
    nextStatus = nextFailures >= threshold ? 'down' : 'degraded';
  } else if (result.latency_ms > Math.round((Number(monitor.timeout_ms) || 8000) * 0.65)) {
    nextStatus = 'degraded';
  }

  await adminClient.database
    .from('monitors')
    .update({
      current_status: nextStatus,
      last_status_code: result.status_code,
      last_latency_ms: result.latency_ms,
      last_checked_at: nowIso,
      consecutive_failures: nextFailures,
    })
    .eq('id', monitor.id);

  // 3. Auto-open or auto-resolve incidents
  const { data: openIncidents } = await adminClient.database
    .from('incidents')
    .select('id, title, started_at')
    .eq('monitor_id', monitor.id)
    .neq('status', 'resolved')
    .order('started_at', { ascending: false })
    .limit(1);

  const activeIncident = openIncidents && openIncidents[0] ? openIncidents[0] : null;
  let incidentAction = 'none';

  if (nextStatus === 'down' && !activeIncident) {
    const title = `Interrupción detectada en ${monitor.name}`;
    const { data: createdRows } = await adminClient.database
      .from('incidents')
      .insert([
        {
          status_page_id: monitor.status_page_id,
          monitor_id: monitor.id,
          owner_id: monitor.owner_id,
          title,
          severity: 'critical',
          status: 'investigating',
          auto_opened: true,
          started_at: nowIso,
        },
      ])
      .select();

    const created = createdRows && createdRows[0];
    if (created) {
      await adminClient.database.from('incident_updates').insert([
        {
          incident_id: created.id,
          status_page_id: monitor.status_page_id,
          owner_id: monitor.owner_id,
          status: 'investigating',
          message: `StatusForge detectó ${nextFailures} fallos consecutivos (${result.error_message || 'sin respuesta'}). Monitoreando recuperación automáticamente.`,
        },
      ]);
      incidentAction = 'opened';

      await dispatchWebhooks(adminClient, monitor.status_page_id, {
        event: 'incident.opened',
        monitor: { id: monitor.id, name: monitor.name, url: monitor.url },
        incident: { id: created.id, title, severity: 'critical' },
        error: result.error_message,
        timestamp: nowIso,
      });
    }
  } else if (result.is_up && activeIncident) {
    const downSeconds = Math.max(
      1,
      Math.round((Date.now() - new Date(activeIncident.started_at).getTime()) / 1000)
    );
    await adminClient.database.from('incident_updates').insert([
      {
        incident_id: activeIncident.id,
        status_page_id: monitor.status_page_id,
        owner_id: monitor.owner_id,
        status: 'resolved',
        message: `Servicio recuperado (HTTP ${result.status_code} en ${result.latency_ms} ms). Duración aproximada: ${downSeconds}s.`,
      },
    ]);
    incidentAction = 'resolved';

    await dispatchWebhooks(adminClient, monitor.status_page_id, {
      event: 'incident.resolved',
      monitor: { id: monitor.id, name: monitor.name, url: monitor.url },
      incident: { id: activeIncident.id, title: activeIncident.title },
      latency_ms: result.latency_ms,
      downtime_seconds: downSeconds,
      timestamp: nowIso,
    });
  }

  return {
    monitor_id: monitor.id,
    name: monitor.name,
    url: monitor.url,
    status: nextStatus,
    is_up: result.is_up,
    status_code: result.status_code,
    latency_ms: result.latency_ms,
    error_message: result.error_message,
    ssrf_blocked: result.ssrf_blocked,
    incident_action: incidentAction,
  };
}

module.exports = async function (req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const baseUrl =
    Deno.env.get('INSFORGE_INTERNAL_URL') ||
    Deno.env.get('INSFORGE_BASE_URL') ||
    'http://insforge:7130';
  const apiKey = Deno.env.get('API_KEY');
  const cronSecret = Deno.env.get('CRON_SECRET');

  if (!apiKey) {
    return jsonResponse({ error: 'Server misconfiguration: missing API_KEY' }, 500);
  }

  const authHeader = req.headers.get('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  const isCron = Boolean(cronSecret && bearer && bearer === cronSecret);
  let callerUserId = null;

  if (!isCron) {
    if (!bearer) {
      return jsonResponse({ error: 'Authentication required' }, 401);
    }
    const userClient = createClient({ baseUrl, accessToken: bearer });
    const { data: userData, error: userErr } = await userClient.auth.getCurrentUser();
    if (userErr || !userData?.user?.id) {
      return jsonResponse({ error: 'Invalid or expired session' }, 401);
    }
    callerUserId = userData.user.id;
  }

  let body = {};
  try {
    const raw = await req.text();
    if (raw.trim()) body = JSON.parse(raw);
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  // Optional direct URL pre-flight validation endpoint (used by UI and SSRF security tests)
  if (body.validateUrl) {
    const check = validateProbeUrl(String(body.validateUrl));
    if (!check.ok) {
      return jsonResponse({ ok: false, error: check.reason }, 400);
    }
    return jsonResponse({ ok: true, hostname: check.parsed.hostname });
  }

  const adminClient = createClient({
    baseUrl,
    accessToken: apiKey,
    isServerMode: true,
  });

  let query = adminClient.database
    .from('monitors')
    .select(
      'id, status_page_id, owner_id, name, url, method, expected_status, expected_keyword, keyword_mode, timeout_ms, failure_threshold, is_active, consecutive_failures'
    );

  if (body.monitorId) {
    query = query.eq('id', body.monitorId);
  } else if (body.statusPageId) {
    query = query.eq('status_page_id', body.statusPageId).eq('is_active', true);
  } else if (isCron) {
    query = query.eq('is_active', true);
  } else {
    query = query.eq('owner_id', callerUserId).eq('is_active', true);
  }

  if (!isCron && callerUserId) {
    query = query.eq('owner_id', callerUserId);
  }

  const { data: monitors, error: monErr } = await query.limit(40);
  if (monErr) {
    return jsonResponse({ error: monErr.message || 'Failed to load monitors' }, 500);
  }

  if (!monitors || monitors.length === 0) {
    return jsonResponse({
      triggered_by: isCron ? 'pg_cron' : 'manual',
      checked: 0,
      results: [],
    });
  }

  // Probe monitors concurrently (bounded batch)
  const results = await Promise.all(monitors.map((m) => processMonitor(adminClient, m)));

  // If a single monitor was explicitly probed and was blocked by SSRF guard, return 400 clearly
  if (body.monitorId && results.length === 1 && results[0].ssrf_blocked) {
    return jsonResponse(
      {
        error: results[0].error_message,
        result: results[0],
      },
      400
    );
  }

  return jsonResponse({
    triggered_by: isCron ? 'pg_cron' : 'manual',
    checked: results.length,
    results,
    timestamp: new Date().toISOString(),
  });
};
