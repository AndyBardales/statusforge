// StatusForge Deno Edge Function: demo-seeder
// Lets any signed-in user bootstrap a realistic Status Page with 4 real endpoints,
// 45 historical heartbeats per service, and 1 resolved sample incident for portfolio demos.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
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
  const authHeader = req.headers.get('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!bearer) {
    return jsonResponse({ error: 'Authentication required' }, 401);
  }

  const userClient = createClient({ baseUrl, accessToken: bearer });
  const { data: userData, error: userErr } = await userClient.auth.getCurrentUser();
  if (userErr || !userData?.user?.id) {
    return jsonResponse({ error: 'Invalid or expired session' }, 401);
  }

  const userId = userData.user.id;
  const adminClient = createClient({
    baseUrl,
    accessToken: apiKey,
    isServerMode: true,
  });

  // Check if user already has a status page
  const { data: existingPages } = await adminClient.database
    .from('status_pages')
    .select('id, slug, name')
    .eq('owner_id', userId)
    .limit(1);

  let page = existingPages && existingPages[0];
  if (!page) {
    const suffix = Math.random().toString(36).slice(2, 6);
    const slug = `acme-cloud-${suffix}`;
    const { data: createdPages, error: pageErr } = await adminClient.database
      .from('status_pages')
      .insert([
        {
          owner_id: userId,
          name: 'Acme Cloud Platform',
          slug,
          description:
            'Estado en vivo de nuestra API principal, CDN global, registro de paquetes y servicios web.',
          brand_color: '#10b981',
          is_public: true,
        },
      ])
      .select();

    if (pageErr || !createdPages?.[0]) {
      return jsonResponse({ error: pageErr?.message || 'Could not create status page' }, 500);
    }
    page = createdPages[0];
  }

  // Avoid duplicating monitors if this page already has them
  const { data: existingMonitors } = await adminClient.database
    .from('monitors')
    .select('id')
    .eq('status_page_id', page.id)
    .limit(1);

  if (existingMonitors && existingMonitors.length > 0) {
    return jsonResponse({
      seeded: false,
      message: 'Esta página de estado ya tiene monitores configurados.',
      page,
    });
  }

  const demoMonitors = [
    {
      name: 'GitHub REST API',
      url: 'https://api.github.com/zen',
      method: 'GET',
      group_name: 'Core APIs',
      expected_status: 200,
      baseLatency: 135,
      jitter: 45,
      dipAt: null,
    },
    {
      name: 'Cloudflare Edge DNS',
      url: 'https://www.cloudflare.com/cdn-cgi/trace',
      method: 'GET',
      group_name: 'Edge & Network',
      expected_status: 200,
      expected_keyword: 'fl=',
      keyword_mode: 'contains',
      baseLatency: 42,
      jitter: 18,
      dipAt: null,
    },
    {
      name: 'NPM Package Registry',
      url: 'https://registry.npmjs.org/-/ping',
      method: 'GET',
      group_name: 'Core APIs',
      expected_status: 200,
      baseLatency: 165,
      jitter: 55,
      dipAt: 14, // brief past outage in history to showcase red bar + resolved incident
    },
    {
      name: 'HTTPBin Health Endpoint',
      url: 'https://httpbin.org/status/200',
      method: 'GET',
      group_name: 'Webhooks & Workers',
      expected_status: 200,
      baseLatency: 260,
      jitter: 95,
      dipAt: null,
    },
  ];

  const { data: createdMonitors, error: monErr } = await adminClient.database
    .from('monitors')
    .insert(
      demoMonitors.map((m) => ({
        status_page_id: page.id,
        owner_id: userId,
        name: m.name,
        url: m.url,
        method: m.method,
        group_name: m.group_name,
        expected_status: m.expected_status,
        expected_keyword: m.expected_keyword || null,
        keyword_mode: m.keyword_mode || 'contains',
        timeout_ms: 8000,
        failure_threshold: 2,
        is_active: true,
        show_on_status_page: true,
        current_status: 'operational',
        last_status_code: 200,
        last_latency_ms: m.baseLatency,
        last_checked_at: new Date().toISOString(),
        consecutive_failures: 0,
      }))
    )
    .select();

  if (monErr || !createdMonitors) {
    return jsonResponse({ error: monErr?.message || 'Failed creating monitors' }, 500);
  }

  // Generate 42 historical heartbeats (1 per minute over last 42 minutes)
  const now = Date.now();
  const heartbeatRows = [];
  let npmMonitorId = null;

  for (let i = 0; i < createdMonitors.length; i++) {
    const mon = createdMonitors[i];
    const spec = demoMonitors[i];
    if (spec.dipAt !== null) npmMonitorId = mon.id;

    for (let step = 42; step >= 1; step--) {
      const checkedAt = new Date(now - step * 60_000).toISOString();
      const isDip = spec.dipAt !== null && (step === spec.dipAt || step === spec.dipAt - 1);
      const latency = isDip
        ? 4200
        : Math.max(15, Math.round(spec.baseLatency + (Math.random() - 0.45) * spec.jitter * 2));

      heartbeatRows.push({
        monitor_id: mon.id,
        status_page_id: page.id,
        owner_id: userId,
        is_up: !isDip,
        status_code: isDip ? 503 : 200,
        latency_ms: latency,
        error_message: isDip ? 'HTTP 503 (esperado 200)' : null,
        checked_at: checkedAt,
      });
    }
  }

  await adminClient.database.from('heartbeats').insert(heartbeatRows);

  // Create 1 realistic resolved past incident with timeline updates
  if (npmMonitorId) {
    const startedAt = new Date(now - 14 * 60_000).toISOString();
    const identifiedAt = new Date(now - 13 * 60_000).toISOString();
    const resolvedAt = new Date(now - 12 * 60_000).toISOString();

    const { data: incRows } = await adminClient.database
      .from('incidents')
      .insert([
        {
          status_page_id: page.id,
          monitor_id: npmMonitorId,
          owner_id: userId,
          title: 'Elevada latencia y errores 503 en NPM Package Registry',
          severity: 'major',
          status: 'resolved',
          auto_opened: true,
          started_at: startedAt,
          resolved_at: resolvedAt,
        },
      ])
      .select();

    if (incRows?.[0]) {
      await adminClient.database.from('incident_updates').insert([
        {
          incident_id: incRows[0].id,
          status_page_id: page.id,
          owner_id: userId,
          status: 'investigating',
          message:
            'StatusForge detectó 2 fallos consecutivos (HTTP 503). Se abrió el incidente automáticamente.',
          created_at: startedAt,
        },
        {
          incident_id: incRows[0].id,
          status_page_id: page.id,
          owner_id: userId,
          status: 'identified',
          message:
            'Se identificó congestión temporal en el nodo upstream; el tráfico se está redirigiendo.',
          created_at: identifiedAt,
        },
        {
          incident_id: incRows[0].id,
          status_page_id: page.id,
          owner_id: userId,
          status: 'resolved',
          message:
            'Servicio recuperado por completo (HTTP 200 en 158 ms). Disponibilidad restaurada.',
          created_at: resolvedAt,
        },
      ]);
    }
  }

  return jsonResponse({
    seeded: true,
    page,
    monitors_created: createdMonitors.length,
    heartbeats_created: heartbeatRows.length,
  });
};
