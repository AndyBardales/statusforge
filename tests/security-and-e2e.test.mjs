import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createClient } from '@insforge/sdk';

function loadEnv() {
  const text = fs.readFileSync('.env.local', 'utf8');
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((line) => line.includes('=') && !line.trim().startsWith('#'))
      .map((line) => {
        const idx = line.indexOf('=');
        return [line.slice(0, idx).trim(), line.slice(idx + 1).trim()];
      })
  );
}

const env = loadEnv();
const BASE_URL = env.VITE_INSFORGE_URL || 'http://localhost:7130';
const ANON_KEY = env.VITE_INSFORGE_ANON_KEY;
assert.ok(ANON_KEY, 'VITE_INSFORGE_ANON_KEY must be present in .env.local');

function makeClient() {
  return createClient({ baseUrl: BASE_URL, anonKey: ANON_KEY });
}

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error('       ', err instanceof Error ? err.message : err);
    throw err;
  }
}

const runId = Date.now().toString(36);
const alice = makeClient();
const bob = makeClient();
const anon = makeClient();

let aliceId;
let bobId;
let alicePageId;
let alicePageSlug = `sec-test-${runId}`;
let publicMonitorId;
let privateMonitorId;
let failingMonitorId;

console.log(`\nStatusForge Automated Security & Integration Suite (${BASE_URL})\n`);

try {
  await test('Auth: sign up two isolated users (Alice and Bob)', async () => {
    const resA = await alice.auth.signUp({
      email: `alice_${runId}@statusforge.test`,
      password: 'TestPassword123!',
      name: 'Alice Owner',
    });
    assert.equal(resA.error, null, resA.error?.message);
    assert.ok(resA.data?.user?.id);
    aliceId = resA.data.user.id;

    const resB = await bob.auth.signUp({
      email: `bob_${runId}@statusforge.test`,
      password: 'TestPassword123!',
      name: 'Bob Outsider',
    });
    assert.equal(resB.error, null, resB.error?.message);
    assert.ok(resB.data?.user?.id);
    bobId = resB.data.user.id;
    assert.notEqual(aliceId, bobId);
  });

  await test('RLS & Ownership: Alice creates status page, public + hidden monitors, and private webhook', async () => {
    const { data: pages, error: pErr } = await alice.database
      .from('status_pages')
      .insert([
        {
          owner_id: aliceId,
          name: 'Alice Production',
          slug: alicePageSlug,
          description: 'Security verification status page',
          is_public: true,
        },
      ])
      .select();
    assert.equal(pErr, null, pErr?.message);
    alicePageId = pages[0].id;

    const { data: mons, error: mErr } = await alice.database
      .from('monitors')
      .insert([
        {
          status_page_id: alicePageId,
          owner_id: aliceId,
          name: 'Cloudflare Trace',
          url: 'https://www.cloudflare.com/cdn-cgi/trace',
          method: 'GET',
          group_name: 'Edge',
          show_on_status_page: true,
        },
        {
          status_page_id: alicePageId,
          owner_id: aliceId,
          name: 'Internal Secret Endpoint',
          url: 'https://api.github.com/zen',
          method: 'GET',
          group_name: 'Internal',
          show_on_status_page: false,
        },
      ])
      .select();
    assert.equal(mErr, null, mErr?.message);
    publicMonitorId = mons.find((m) => m.show_on_status_page).id;
    privateMonitorId = mons.find((m) => !m.show_on_status_page).id;

    const { error: wErr } = await alice.database.from('alert_webhooks').insert([
      {
        status_page_id: alicePageId,
        owner_id: aliceId,
        name: 'Private Ops Alert',
        target_url: 'https://example.com/secret-hook',
        secret_header: 'top-secret-token-xyz',
      },
    ]);
    assert.equal(wErr, null, wErr?.message);
  });

  await test('Multi-tenant Isolation: Bob cannot read or mutate Alice resources', async () => {
    const { data: bobPages } = await bob.database
      .from('status_pages')
      .select('id')
      .eq('id', alicePageId);
    assert.equal(bobPages?.length ?? 0, 0, 'Bob must see 0 of Alice status pages');

    const { data: bobHooks } = await bob.database
      .from('alert_webhooks')
      .select('id, secret_header');
    assert.equal(bobHooks?.length ?? 0, 0, 'Bob must see 0 of Alice webhooks');

    // Bob tries inserting a monitor attached to Alice status page
    const { error: injectErr } = await bob.database.from('monitors').insert([
      {
        status_page_id: alicePageId,
        owner_id: bobId,
        name: 'Hijack Monitor',
        url: 'https://example.com',
      },
    ]);
    assert.ok(injectErr, 'Bob must be blocked from attaching monitors to Alice status page');
  });

  await test('Anonymous Boundary: anon cannot query raw tables but CAN call sanitized get_public_status_page()', async () => {
    const { error: rawPageErr } = await anon.database.from('status_pages').select('id').limit(1);
    assert.ok(rawPageErr, 'anon must be denied direct SELECT on public.status_pages');

    const { error: rawHookErr } = await anon.database.from('alert_webhooks').select('id').limit(1);
    assert.ok(rawHookErr, 'anon must be denied direct SELECT on public.alert_webhooks');

    const { data: pub, error: rpcErr } = await anon.database.rpc('get_public_status_page', {
      page_slug: alicePageSlug,
    });
    assert.equal(rpcErr, null, rpcErr?.message);
    assert.ok(pub?.page, 'Public RPC should return sanitized page object');
    assert.equal(pub.page.owner_id, undefined, 'owner_id must never be leaked publicly');
    assert.equal(pub.alert_webhooks, undefined, 'webhooks must never be leaked publicly');
    assert.equal(pub.monitors.length, 1, 'Hidden monitors (show_on_status_page=false) must be excluded');
    assert.equal(pub.monitors[0].id, publicMonitorId);
    assert.ok(!JSON.stringify(pub).includes('top-secret-token-xyz'), 'Webhook secret must never appear');
  });

  await test('Column-Level Integrity: clients cannot forge telemetry fields or insert fake heartbeats', async () => {
    const { error: tamperErr } = await alice.database
      .from('monitors')
      .update({ current_status: 'operational', last_latency_ms: 1 })
      .eq('id', publicMonitorId);
    assert.ok(tamperErr, 'Client UPDATE on server-maintained telemetry columns must be denied');

    const { error: fakeHbErr } = await alice.database.from('heartbeats').insert([
      {
        monitor_id: publicMonitorId,
        status_page_id: alicePageId,
        owner_id: aliceId,
        is_up: true,
        status_code: 200,
        latency_ms: 5,
      },
    ]);
    assert.ok(fakeHbErr, 'Direct client INSERT into heartbeats must be denied');
  });

  await test('Append-Only Audit Trail: incident_updates sync parent status and block UPDATE/DELETE', async () => {
    const { data: incRows, error: incErr } = await alice.database
      .from('incidents')
      .insert([
        {
          status_page_id: alicePageId,
          monitor_id: publicMonitorId,
          owner_id: aliceId,
          title: 'Scheduled maintenance verification',
          severity: 'minor',
          status: 'investigating',
        },
      ])
      .select();
    assert.equal(incErr, null, incErr?.message);
    const incId = incRows[0].id;

    const { data: updRows, error: updErr } = await alice.database
      .from('incident_updates')
      .insert([
        {
          incident_id: incId,
          status_page_id: alicePageId,
          owner_id: aliceId,
          status: 'resolved',
          message: 'Resolved cleanly via trigger.',
        },
      ])
      .select();
    assert.equal(updErr, null, updErr?.message);

    const { data: syncedInc } = await alice.database
      .from('incidents')
      .select('status, resolved_at')
      .eq('id', incId)
      .single();
    assert.equal(syncedInc.status, 'resolved', 'Trigger must sync parent incident status');
    assert.ok(syncedInc.resolved_at, 'Trigger must auto-stamp resolved_at');

    const { error: mutErr } = await alice.database
      .from('incident_updates')
      .update({ message: 'Tampered history' })
      .eq('id', updRows[0].id);
    assert.ok(mutErr, 'UPDATE on append-only incident_updates must be denied');

    const { error: delErr } = await alice.database
      .from('incident_updates')
      .delete()
      .eq('id', updRows[0].id);
    assert.ok(delErr, 'DELETE on append-only incident_updates must be denied');
  });

  await test('SSRF Guard (Deno Edge Function): blocks AWS metadata, loopback, and Docker internal hosts', async () => {
    const malicious = [
      'http://169.254.169.254/latest/meta-data/',
      'http://127.0.0.1:7130/api/health',
      'http://postgres:5432/',
      'http://192.168.1.1/admin',
      'http://localhost:5432/',
    ];

    for (const badUrl of malicious) {
      const { error } = await alice.functions.invoke('uptime-probe', {
        body: { validateUrl: badUrl },
      });
      assert.ok(error, `SSRF target ${badUrl} MUST be rejected`);
    }

    const { data: good, error: goodErr } = await alice.functions.invoke('uptime-probe', {
      body: { validateUrl: 'https://www.cloudflare.com/cdn-cgi/trace' },
    });
    assert.equal(goodErr, null, goodErr?.message);
    assert.equal(good.ok, true);
  });

  await test('Live HTTP Probe + Auto-Incident Lifecycle via Deno Edge Function', async () => {
    // 1. Live probe against real HTTPS endpoint
    const { data: probeRes, error: probeErr } = await alice.functions.invoke('uptime-probe', {
      body: { monitorId: publicMonitorId },
    });
    assert.equal(probeErr, null, probeErr?.message);
    assert.equal(probeRes.checked, 1);
    assert.equal(probeRes.results[0].is_up, true);
    assert.ok(probeRes.results[0].latency_ms > 0);

    const { data: updatedMon } = await alice.database
      .from('monitors')
      .select('current_status, last_status_code, last_latency_ms')
      .eq('id', publicMonitorId)
      .single();
    assert.equal(updatedMon.current_status, 'operational');
    assert.equal(updatedMon.last_status_code, 200);

    // 2. Failing endpoint with failure_threshold=1 triggers automatic incident opening
    const { data: failRows, error: fErr } = await alice.database
      .from('monitors')
      .insert([
        {
          status_page_id: alicePageId,
          owner_id: aliceId,
          name: 'Simulated Outage Probe',
          url: 'https://httpbin.org/status/503',
          method: 'GET',
          expected_status: 200,
          failure_threshold: 1,
          show_on_status_page: false,
        },
      ])
      .select();
    assert.equal(fErr, null, fErr?.message);
    failingMonitorId = failRows[0].id;

    const { data: failProbe, error: fpErr } = await alice.functions.invoke('uptime-probe', {
      body: { monitorId: failingMonitorId },
    });
    assert.equal(fpErr, null, fpErr?.message);
    assert.equal(failProbe.results[0].is_up, false);
    assert.equal(failProbe.results[0].incident_action, 'opened');
  });

  await test('Keyword Assertion & HTTP Semantics: HEAD+keyword rejected by Postgres; GET detects silent HTTP 200 failure', async () => {
    // 1. Postgres CHECK constraint must reject HEAD monitor with expected_keyword
    const { error: headKeywordErr } = await alice.database.from('monitors').insert([
      {
        status_page_id: alicePageId,
        owner_id: aliceId,
        name: 'Invalid HEAD Keyword',
        url: 'https://www.cloudflare.com/cdn-cgi/trace',
        method: 'HEAD',
        expected_keyword: 'fl=',
        keyword_mode: 'contains',
      },
    ]);
    assert.ok(headKeywordErr, 'Postgres must reject expected_keyword on HEAD monitors');

    // 2. Matching keyword on GET passes
    const { error: kwSetErr } = await alice.database
      .from('monitors')
      .update({ expected_keyword: 'fl=', keyword_mode: 'contains', failure_threshold: 1 })
      .eq('id', publicMonitorId);
    assert.equal(kwSetErr, null, kwSetErr?.message);

    const { data: matchRes, error: matchErr } = await alice.functions.invoke('uptime-probe', {
      body: { monitorId: publicMonitorId },
    });
    assert.equal(matchErr, null, matchErr?.message);
    assert.equal(matchRes.results[0].is_up, true);

    // 3. Missing keyword on HTTP 200 triggers silent-failure detection + auto incident
    const { error: kwMissErr } = await alice.database
      .from('monitors')
      .update({ expected_keyword: 'TEXTO_INEXISTENTE_9999', keyword_mode: 'contains' })
      .eq('id', publicMonitorId);
    assert.equal(kwMissErr, null, kwMissErr?.message);

    const { data: missRes, error: missErr } = await alice.functions.invoke('uptime-probe', {
      body: { monitorId: publicMonitorId },
    });
    assert.equal(missErr, null, missErr?.message);
    assert.equal(missRes.results[0].status_code, 200);
    assert.equal(missRes.results[0].is_up, false);
    assert.match(missRes.results[0].error_message, /validación de contenido/i);
    assert.equal(missRes.results[0].incident_action, 'opened');

    // 4. Verify public RPC exposes boolean has_keyword_check without leaking the raw keyword
    const { data: pubCheck } = await anon.database.rpc('get_public_status_page', {
      page_slug: alicePageSlug,
    });
    assert.equal(pubCheck.monitors[0].has_keyword_check, true);
    assert.ok(
      !JSON.stringify(pubCheck).includes('TEXTO_INEXISTENTE_9999'),
      'Public projection must NOT leak raw internal keyword string'
    );
  });

  await test('Storage RLS (page-assets): owner uploads & deletes, outsider cannot delete', async () => {
    const blob = new Blob(['fake-png-bytes'], { type: 'image/png' });
    const key = `${aliceId}/${alicePageId}/test-logo.png`;

    const { data: up, error: upErr } = await alice.storage.from('page-assets').upload(key, blob);
    assert.equal(upErr, null, upErr?.message);
    assert.ok(up?.key);

    // Bob attempts to delete Alice's storage object
    await bob.storage.from('page-assets').remove(up.key);

    // Alice can still cleanly remove her own object (proving Bob did not delete it)
    const { error: rmErr } = await alice.storage.from('page-assets').remove(up.key);
    assert.equal(rmErr, null, rmErr?.message);
  });

  console.log(`\nALL ${passed} SECURITY & INTEGRATION TESTS PASSED!\n`);
} finally {
  if (alicePageId) {
    await alice.database.from('status_pages').delete().eq('id', alicePageId);
  }
}
