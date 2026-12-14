import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  LogOut,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  SearchCheck,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  AlertWebhook,
  computeAvgLatency,
  computeUptimePct,
  Heartbeat,
  Incident,
  IncidentSeverity,
  IncidentStatus,
  IncidentUpdate,
  insforge,
  INSFORGE_URL,
  KeywordMode,
  Monitor,
  StatusPage,
} from '../lib/insforge';
import { IncidentStatusBadge, MonitorStatusBadge, SeverityBadge } from './StatusBadge';
import { UptimeBars } from './UptimeBars';
import { LatencyChart } from './LatencyChart';

interface DashboardProps {
  onNavigate: (path: string) => void;
}

type TabKey = 'monitors' | 'incidents' | 'webhooks' | 'settings';

interface Toast {
  id: number;
  message: string;
  type: 'success' | 'error';
}

const BRAND_SWATCHES = ['#10b981', '#06b6d4', '#6366f1', '#f59e0b', '#f43f5e', '#a855f7'];

function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
}

export function Dashboard({ onNavigate }: DashboardProps) {
  const { user, signOut } = useAuth();
  const [pages, setPages] = useState<StatusPage[]>([]);
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [heartbeatsByMonitor, setHeartbeatsByMonitor] = useState<Record<string, Heartbeat[]>>({});
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [webhooks, setWebhooks] = useState<AlertWebhook[]>([]);
  const [tab, setTab] = useState<TabKey>('monitors');

  const [loadingPages, setLoadingPages] = useState(true);
  const [loadingData, setLoadingData] = useState(false);
  const [realtimeLive, setRealtimeLive] = useState(false);
  const [probingAll, setProbingAll] = useState(false);
  const [probingMonitorId, setProbingMonitorId] = useState<string | null>(null);
  const [expandedChartId, setExpandedChartId] = useState<string | null>(null);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);

  // Create Page modal/inline form
  const [showNewPageForm, setShowNewPageForm] = useState(false);
  const [newPageName, setNewPageName] = useState('');
  const [newPageSlug, setNewPageSlug] = useState('');
  const [newPageDesc, setNewPageDesc] = useState('');

  // Create Monitor form
  const [showNewMonitor, setShowNewMonitor] = useState(false);
  const [monName, setMonName] = useState('');
  const [monUrl, setMonUrl] = useState('https://');
  const [monMethod, setMonMethod] = useState<'GET' | 'HEAD'>('GET');
  const [monGroup, setMonGroup] = useState('Core APIs');
  const [monExpected, setMonExpected] = useState(200);
  const [monKeyword, setMonKeyword] = useState('');
  const [monKeywordMode, setMonKeywordMode] = useState<KeywordMode>('contains');
  const [monThreshold, setMonThreshold] = useState(2);
  const [monPublic, setMonPublic] = useState(true);
  const [monSubmitting, setMonSubmitting] = useState(false);
  const [monError, setMonError] = useState<string | null>(null);

  // Inline keyword / method editor per monitor
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleMethod, setRuleMethod] = useState<'GET' | 'HEAD'>('GET');
  const [ruleKeyword, setRuleKeyword] = useState('');
  const [ruleKeywordMode, setRuleKeywordMode] = useState<KeywordMode>('contains');
  const [savingRule, setSavingRule] = useState(false);

  // Create Incident form
  const [showNewIncident, setShowNewIncident] = useState(false);
  const [incTitle, setIncTitle] = useState('');
  const [incSeverity, setIncSeverity] = useState<IncidentSeverity>('major');
  const [incMonitorId, setIncMonitorId] = useState<string>('');
  const [incMessage, setIncMessage] = useState('');
  const [updateDrafts, setUpdateDrafts] = useState<
    Record<string, { status: IncidentStatus; message: string }>
  >({});

  // Create Webhook form
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [whSecret, setWhSecret] = useState('');

  // Settings form
  const [editName, setEditName] = useState('');
  const [editSlug, setEditSlug] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editColor, setEditColor] = useState('#10b981');
  const [editPublic, setEditPublic] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    const id = Date.now();
    setToast({ id, message, type });
    setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 3800);
  }, []);

  const activePage = useMemo(
    () => pages.find((p) => p.id === selectedPageId) ?? null,
    [pages, selectedPageId]
  );

  // Sync settings form when active page changes
  useEffect(() => {
    if (!activePage) return;
    setEditName(activePage.name);
    setEditSlug(activePage.slug);
    setEditDesc(activePage.description);
    setEditColor(activePage.brand_color);
    setEditPublic(activePage.is_public);
  }, [activePage]);

  const loadPages = useCallback(async () => {
    if (!user) return;
    const { data, error } = await insforge.database
      .from('status_pages')
      .select(
        'id, owner_id, name, slug, description, brand_color, logo_url, logo_key, is_public, created_at, updated_at'
      )
      .order('created_at', { ascending: true })
      .limit(20);

    if (error) {
      showToast(`Error cargando páginas: ${error.message}`, 'error');
      setLoadingPages(false);
      return;
    }

    const list = (data as StatusPage[]) ?? [];
    setPages(list);
    setSelectedPageId((prev) => {
      if (prev && list.some((p) => p.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
    setLoadingPages(false);
  }, [user, showToast]);

  const loadPageDetails = useCallback(
    async (pageId: string) => {
      setLoadingData(true);
      try {
        const [monRes, hbRes, incRes, updRes, whRes] = await Promise.all([
          insforge.database
            .from('monitors')
            .select(
              'id, status_page_id, owner_id, name, url, method, group_name, expected_status, expected_keyword, keyword_mode, timeout_ms, failure_threshold, is_active, show_on_status_page, current_status, last_status_code, last_latency_ms, last_checked_at, consecutive_failures, created_at, updated_at'
            )
            .eq('status_page_id', pageId)
            .order('group_name', { ascending: true })
            .order('created_at', { ascending: true })
            .limit(50),
          insforge.database
            .from('heartbeats')
            .select('id, monitor_id, status_page_id, is_up, status_code, latency_ms, error_message, checked_at')
            .eq('status_page_id', pageId)
            .order('checked_at', { ascending: false })
            .limit(400),
          insforge.database
            .from('incidents')
            .select(
              'id, status_page_id, monitor_id, owner_id, title, severity, status, auto_opened, started_at, resolved_at, created_at, updated_at'
            )
            .eq('status_page_id', pageId)
            .order('started_at', { ascending: false })
            .limit(25),
          insforge.database
            .from('incident_updates')
            .select('id, incident_id, status_page_id, status, message, created_at')
            .eq('status_page_id', pageId)
            .order('created_at', { ascending: true })
            .limit(120),
          insforge.database
            .from('alert_webhooks')
            .select(
              'id, status_page_id, owner_id, name, target_url, secret_header, is_active, last_triggered_at, last_status_code, created_at'
            )
            .eq('status_page_id', pageId)
            .order('created_at', { ascending: false })
            .limit(20),
        ]);

        setMonitors((monRes.data as Monitor[]) ?? []);

        // Group heartbeats chronologically per monitor
        const groupedHb: Record<string, Heartbeat[]> = {};
        const rawHbs = ((hbRes.data as Heartbeat[]) ?? []).slice().reverse();
        for (const hb of rawHbs) {
          if (!hb.monitor_id) continue;
          if (!groupedHb[hb.monitor_id]) groupedHb[hb.monitor_id] = [];
          groupedHb[hb.monitor_id].push(hb);
        }
        setHeartbeatsByMonitor(groupedHb);

        // Attach timeline updates to each incident
        const updatesMap: Record<string, IncidentUpdate[]> = {};
        for (const u of (updRes.data as IncidentUpdate[]) ?? []) {
          if (!u.incident_id) continue;
          if (!updatesMap[u.incident_id]) updatesMap[u.incident_id] = [];
          updatesMap[u.incident_id].push(u);
        }
        const mergedIncidents = ((incRes.data as Incident[]) ?? []).map((inc) => ({
          ...inc,
          updates: updatesMap[inc.id] ?? [],
        }));
        setIncidents(mergedIncidents);

        setWebhooks((whRes.data as AlertWebhook[]) ?? []);
      } finally {
        setLoadingData(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadPages();
  }, [loadPages]);

  useEffect(() => {
    if (!selectedPageId) return;
    void loadPageDetails(selectedPageId);
  }, [selectedPageId, loadPageDetails]);

  // Realtime WebSocket subscription for live telemetry & incident updates
  useEffect(() => {
    if (!selectedPageId) return;
    let disposed = false;
    const channel = `status-page:${selectedPageId}`;

    const handleLiveEvent = () => {
      void loadPageDetails(selectedPageId);
    };

    async function subscribe() {
      try {
        await insforge.realtime.connect();
        if (disposed) return;
        const res = await insforge.realtime.subscribe(channel);
        if (disposed) return;
        if (res.ok) {
          setRealtimeLive(true);
          insforge.realtime.on('telemetry_updated', handleLiveEvent);
          insforge.realtime.on('incident_updated', handleLiveEvent);
        }
      } catch {
        if (!disposed) setRealtimeLive(false);
      }
    }

    void subscribe();
    return () => {
      disposed = true;
      insforge.realtime.off('telemetry_updated', handleLiveEvent);
      insforge.realtime.off('incident_updated', handleLiveEvent);
      insforge.realtime.unsubscribe(channel);
      setRealtimeLive(false);
    };
  }, [selectedPageId, loadPageDetails]);

  // KPIs
  const kpis = useMemo(() => {
    const activeMons = monitors.filter((m) => m.is_active);
    const upMons = activeMons.filter((m) => m.current_status === 'operational').length;
    const downMons = activeMons.filter((m) => m.current_status === 'down').length;
    const allHbs = Object.values(heartbeatsByMonitor).flat();
    const uptimePct = computeUptimePct(allHbs);
    const avgLatency = computeAvgLatency(allHbs);
    const openIncidents = incidents.filter((i) => i.status !== 'resolved').length;
    return {
      total: monitors.length,
      active: activeMons.length,
      upMons,
      downMons,
      uptimePct,
      avgLatency,
      openIncidents,
    };
  }, [monitors, heartbeatsByMonitor, incidents]);

  async function handleSeedDemo() {
    setSeedingDemo(true);
    try {
      const { data, error } = await insforge.functions.invoke('demo-seeder', { body: {} });
      if (error) throw new Error(error.message);
      const res = data as { page?: StatusPage; monitors_created?: number };
      showToast(
        res.monitors_created
          ? `Cargados ${res.monitors_created} servicios reales con historial de telemetría.`
          : 'Datos de demostración listos.'
      );
      await loadPages();
      if (res.page?.id) {
        setSelectedPageId(res.page.id);
        await loadPageDetails(res.page.id);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error cargando plantilla', 'error');
    } finally {
      setSeedingDemo(false);
    }
  }

  async function handleCreatePage(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    const cleanSlug = slugify(newPageSlug || newPageName);
    if (cleanSlug.length < 2) {
      showToast('El slug debe tener al menos 2 caracteres alfanuméricos.', 'error');
      return;
    }

    const { data, error } = await insforge.database
      .from('status_pages')
      .insert([
        {
          owner_id: user.id,
          name: newPageName.trim(),
          slug: cleanSlug,
          description:
            newPageDesc.trim() || 'Monitoreo en tiempo real del estado de nuestros servicios.',
        },
      ])
      .select();

    if (error) {
      showToast(`No se pudo crear la página: ${error.message}`, 'error');
      return;
    }

    const created = (data as StatusPage[] | null)?.[0];
    setShowNewPageForm(false);
    setNewPageName('');
    setNewPageSlug('');
    setNewPageDesc('');
    await loadPages();
    if (created) setSelectedPageId(created.id);
    showToast(`Página "/status/${cleanSlug}" creada.`);
  }

  async function handleProbeAll() {
    if (!activePage) return;
    setProbingAll(true);
    try {
      const { data, error } = await insforge.functions.invoke('uptime-probe', {
        body: { statusPageId: activePage.id },
      });
      if (error) throw new Error(error.message);
      const res = data as { checked: number; results: { is_up: boolean }[] };
      const okCount = (res.results ?? []).filter((r) => r.is_up).length;
      showToast(`Ping completado: ${okCount}/${res.checked} servicios respondieron OK.`);
      await loadPageDetails(activePage.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error ejecutando sondas', 'error');
    } finally {
      setProbingAll(false);
    }
  }

  async function handleProbeSingle(monitor: Monitor) {
    setProbingMonitorId(monitor.id);
    try {
      const { data, error } = await insforge.functions.invoke('uptime-probe', {
        body: { monitorId: monitor.id },
      });
      if (error) throw new Error(error.message);
      const res = data as { results?: { is_up: boolean; latency_ms: number; status_code: number | null; error_message: string | null }[] };
      const r = res.results?.[0];
      if (r) {
        showToast(
          r.is_up
            ? `${monitor.name}: HTTP ${r.status_code} en ${r.latency_ms} ms`
            : `${monitor.name}: ${r.error_message || 'Falló el check'}`,
          r.is_up ? 'success' : 'error'
        );
      }
      if (activePage) await loadPageDetails(activePage.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error sondeando monitor', 'error');
    } finally {
      setProbingMonitorId(null);
    }
  }

  async function handleCreateMonitor(e: React.FormEvent) {
    e.preventDefault();
    if (!activePage || !user) return;
    setMonError(null);
    setMonSubmitting(true);

    try {
      // Pre-validate URL with Deno SSRF guard before persisting
      const { error: ssrfErr } = await insforge.functions.invoke('uptime-probe', {
        body: { validateUrl: monUrl.trim() },
      });
      if (ssrfErr) {
        setMonError(ssrfErr.message || 'URL rechazada por la guardia SSRF');
        return;
      }

      const { data, error } = await insforge.database
        .from('monitors')
        .insert([
          {
            status_page_id: activePage.id,
            owner_id: user.id,
            name: monName.trim(),
            url: monUrl.trim(),
            method: monMethod,
            group_name: monGroup.trim() || 'Core Services',
            expected_status: Number(monExpected) || 200,
            expected_keyword: monMethod === 'GET' && monKeyword.trim() ? monKeyword.trim() : null,
            keyword_mode: monKeywordMode,
            failure_threshold: Number(monThreshold) || 2,
            show_on_status_page: monPublic,
          },
        ])
        .select();

      if (error) throw new Error(error.message);
      const created = (data as Monitor[] | null)?.[0];

      setShowNewMonitor(false);
      setMonName('');
      setMonUrl('https://');
      setMonKeyword('');
      setMonKeywordMode('contains');
      showToast(`Monitor "${monName.trim()}" creado. Ejecutando primer ping...`);

      if (created) {
        await insforge.functions.invoke('uptime-probe', { body: { monitorId: created.id } });
      }
      await loadPageDetails(activePage.id);
    } catch (err) {
      setMonError(err instanceof Error ? err.message : 'No se pudo crear el monitor');
    } finally {
      setMonSubmitting(false);
    }
  }

  async function handleToggleMonitor(monitor: Monitor) {
    const { error } = await insforge.database
      .from('monitors')
      .update({ is_active: !monitor.is_active })
      .eq('id', monitor.id);

    if (error) {
      showToast(error.message, 'error');
      return;
    }
    showToast(monitor.is_active ? `Monitor "${monitor.name}" pausado.` : `Monitor "${monitor.name}" reactivado.`);
    if (activePage) await loadPageDetails(activePage.id);
  }

  function openRuleEditor(monitor: Monitor) {
    if (editingRuleId === monitor.id) {
      setEditingRuleId(null);
      return;
    }
    setEditingRuleId(monitor.id);
    setRuleMethod(monitor.method);
    setRuleKeyword(monitor.expected_keyword ?? '');
    setRuleKeywordMode(monitor.keyword_mode ?? 'contains');
  }

  async function handleSaveRule(monitor: Monitor) {
    setSavingRule(true);
    try {
      const cleanedKeyword = ruleMethod === 'GET' && ruleKeyword.trim() ? ruleKeyword.trim() : null;
      const { error } = await insforge.database
        .from('monitors')
        .update({
          method: ruleMethod,
          expected_keyword: cleanedKeyword,
          keyword_mode: ruleKeywordMode,
        })
        .eq('id', monitor.id);

      if (error) throw new Error(error.message);
      setEditingRuleId(null);
      showToast('Regla actualizada. Ejecutando ping de verificación...');
      await handleProbeSingle({
        ...monitor,
        method: ruleMethod,
        expected_keyword: cleanedKeyword,
        keyword_mode: ruleKeywordMode,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'No se pudo actualizar la regla', 'error');
    } finally {
      setSavingRule(false);
    }
  }

  async function handleDeleteMonitor(monitor: Monitor) {
    if (!window.confirm(`¿Eliminar el monitor "${monitor.name}" y todo su historial?`)) return;
    const { error } = await insforge.database.from('monitors').delete().eq('id', monitor.id);
    if (error) {
      showToast(error.message, 'error');
      return;
    }
    showToast(`Monitor "${monitor.name}" eliminado.`);
    if (activePage) await loadPageDetails(activePage.id);
  }

  async function handleCreateIncident(e: React.FormEvent) {
    e.preventDefault();
    if (!activePage || !user) return;

    const { data, error } = await insforge.database
      .from('incidents')
      .insert([
        {
          status_page_id: activePage.id,
          monitor_id: incMonitorId || null,
          owner_id: user.id,
          title: incTitle.trim(),
          severity: incSeverity,
          status: 'investigating',
          auto_opened: false,
        },
      ])
      .select();

    if (error || !data?.[0]) {
      showToast(error?.message || 'Error creando incidente', 'error');
      return;
    }

    const created = (data as Incident[])[0];
    if (incMessage.trim()) {
      await insforge.database.from('incident_updates').insert([
        {
          incident_id: created.id,
          status_page_id: activePage.id,
          owner_id: user.id,
          status: 'investigating',
          message: incMessage.trim(),
        },
      ]);
    }

    setShowNewIncident(false);
    setIncTitle('');
    setIncMessage('');
    setIncMonitorId('');
    showToast('Incidente publicado en vivo.');
    await loadPageDetails(activePage.id);
  }

  async function handlePostIncidentUpdate(incident: Incident) {
    if (!activePage || !user) return;
    const draft = updateDrafts[incident.id] ?? { status: 'monitoring', message: '' };
    if (!draft.message.trim()) {
      showToast('Escribe un mensaje para la actualización.', 'error');
      return;
    }

    const { error } = await insforge.database.from('incident_updates').insert([
      {
        incident_id: incident.id,
        status_page_id: activePage.id,
        owner_id: user.id,
        status: draft.status,
        message: draft.message.trim(),
      },
    ]);

    if (error) {
      showToast(error.message, 'error');
      return;
    }

    setUpdateDrafts((prev) => ({
      ...prev,
      [incident.id]: { status: 'resolved', message: '' },
    }));
    showToast('Actualización añadida al historial inmutable.');
    await loadPageDetails(activePage.id);
  }

  async function handleCreateWebhook(e: React.FormEvent) {
    e.preventDefault();
    if (!activePage || !user) return;

    const { error: ssrfErr } = await insforge.functions.invoke('uptime-probe', {
      body: { validateUrl: whUrl.trim() },
    });
    if (ssrfErr) {
      showToast(ssrfErr.message || 'URL de webhook bloqueada por SSRF', 'error');
      return;
    }

    const { error } = await insforge.database.from('alert_webhooks').insert([
      {
        status_page_id: activePage.id,
        owner_id: user.id,
        name: whName.trim(),
        target_url: whUrl.trim(),
        secret_header: whSecret.trim() || null,
        is_active: true,
      },
    ]);

    if (error) {
      showToast(error.message, 'error');
      return;
    }

    setWhName('');
    setWhUrl('');
    setWhSecret('');
    showToast('Webhook privado registrado (protegido por RLS).');
    await loadPageDetails(activePage.id);
  }

  async function handleDeleteWebhook(id: string) {
    const { error } = await insforge.database.from('alert_webhooks').delete().eq('id', id);
    if (error) {
      showToast(error.message, 'error');
      return;
    }
    showToast('Webhook eliminado.');
    if (activePage) await loadPageDetails(activePage.id);
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!activePage) return;
    setSavingSettings(true);
    try {
      const cleanSlug = slugify(editSlug);
      const { error } = await insforge.database
        .from('status_pages')
        .update({
          name: editName.trim(),
          slug: cleanSlug,
          description: editDesc.trim(),
          brand_color: editColor,
          is_public: editPublic,
        })
        .eq('id', activePage.id);

      if (error) throw new Error(error.message);
      await loadPages();
      showToast('Configuración de página pública guardada.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error guardando ajustes', 'error');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activePage || !user) return;
    setUploadingLogo(true);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
      const key = `${user.id}/${activePage.id}/logo-${Date.now()}.${ext}`;
      const { data: uploaded, error: upErr } = await insforge.storage
        .from('page-assets')
        .upload(key, file);
      if (upErr || !uploaded) throw new Error(upErr?.message || 'Error subiendo logo');

      if (activePage.logo_key) {
        await insforge.storage.from('page-assets').remove(activePage.logo_key);
      }

      const { error: dbErr } = await insforge.database
        .from('status_pages')
        .update({ logo_url: uploaded.url, logo_key: uploaded.key })
        .eq('id', activePage.id);
      if (dbErr) throw new Error(dbErr.message);

      await loadPages();
      showToast('Logo subido a InsForge Storage (`page-assets`).');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error subiendo logo', 'error');
    } finally {
      setUploadingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  }

  async function handleRemoveLogo() {
    if (!activePage?.logo_key) return;
    await insforge.storage.from('page-assets').remove(activePage.logo_key);
    await insforge.database
      .from('status_pages')
      .update({ logo_url: null, logo_key: null })
      .eq('id', activePage.id);
    await loadPages();
    showToast('Logo eliminado de Storage.');
  }

  function copyPublicUrl() {
    if (!activePage) return;
    const url = `${window.location.origin}/status/${activePage.slug}`;
    void navigator.clipboard.writeText(url);
    setCopiedSlug(true);
    showToast(`Enlace copiado: ${url}`);
    setTimeout(() => setCopiedSlug(false), 1800);
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
                <Activity className="w-4 h-4" />
              </div>
              <span className="font-extrabold tracking-tight text-base">
                Status<span className="text-emerald-400">Forge</span>
              </span>
            </div>

            {pages.length > 0 && (
              <div className="flex items-center gap-1.5 pl-2 border-l border-zinc-800">
                <select
                  value={selectedPageId ?? ''}
                  onChange={(e) => setSelectedPageId(e.target.value)}
                  className="bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-zinc-200 focus:outline-none focus:border-emerald-500"
                >
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (/status/{p.slug})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowNewPageForm((v) => !v)}
                  title="Crear otra página de estado"
                  className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-zinc-400">
              <Radio
                className={`w-3 h-3 ${realtimeLive ? 'text-emerald-400 animate-pulse' : 'text-zinc-600'}`}
              />
              {realtimeLive ? 'Realtime activo' : 'Conectando...'}
            </span>

            {activePage && (
              <>
                <button
                  type="button"
                  disabled={probingAll}
                  onClick={() => void handleProbeAll()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-zinc-950 font-bold text-xs transition"
                >
                  {probingAll ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5" />
                  )}
                  Ping ahora
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate(`/status/${activePage.slug}`)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-200 transition"
                >
                  <Globe className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="hidden sm:inline">Página pública</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => void signOut()}
              title={`Cerrar sesión (${user?.email})`}
              className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-rose-400 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 flex-1 space-y-6">
        {/* Inline Create New Page drawer */}
        {showNewPageForm && (
          <form
            onSubmit={handleCreatePage}
            className="p-5 rounded-2xl bg-zinc-900 border border-zinc-800 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Nueva página de estado</h3>
              <button
                type="button"
                onClick={() => setShowNewPageForm(false)}
                className="text-xs text-zinc-400 hover:text-white"
              >
                Cancelar
              </button>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={newPageName}
                onChange={(e) => {
                  setNewPageName(e.target.value);
                  if (!newPageSlug) setNewPageSlug(slugify(e.target.value));
                }}
                placeholder="Nombre (ej. Mi SaaS Cloud)"
                className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
              <input
                type="text"
                required
                value={newPageSlug}
                onChange={(e) => setNewPageSlug(slugify(e.target.value))}
                placeholder="slug-publico"
                className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
              />
              <input
                type="text"
                value={newPageDesc}
                onChange={(e) => setNewPageDesc(e.target.value)}
                placeholder="Descripción breve (opcional)"
                className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-bold"
            >
              Crear página
            </button>
          </form>
        )}

        {loadingPages ? (
          <div className="py-20 flex items-center justify-center gap-2 text-zinc-400 text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
            Cargando tu centro de control...
          </div>
        ) : !activePage ? (
          /* First-time onboarding state */
          <div className="max-w-2xl mx-auto py-12 text-center space-y-6">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
              <Activity className="w-8 h-8" />
            </div>
            <div>
              <h2 className="text-2xl font-extrabold text-white mb-2">
                Bienvenido a StatusForge
              </h2>
              <p className="text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
                Carga una plantilla con 4 APIs reales y 42 checks históricos para ver gráficas y
                barras al instante, o crea tu propia página desde cero.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={seedingDemo}
                onClick={() => void handleSeedDemo()}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-zinc-950 font-bold text-sm transition"
              >
                {seedingDemo ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                Cargar 4 servicios reales + historial
              </button>
              <button
                type="button"
                onClick={() => setShowNewPageForm(true)}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 font-semibold text-sm transition"
              >
                <Plus className="w-4 h-4" />
                Crear página vacía
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Public URL strip + KPI Grid */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-zinc-900/60 border border-zinc-800/80">
              <div className="flex items-center gap-2.5 text-xs">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: activePage.brand_color }} />
                <span className="font-semibold text-white">{activePage.name}</span>
                <span className="text-zinc-600">·</span>
                <button
                  type="button"
                  onClick={() => onNavigate(`/status/${activePage.slug}`)}
                  className="font-mono text-emerald-400 hover:underline"
                >
                  /status/{activePage.slug}
                </button>
                <button
                  type="button"
                  onClick={copyPublicUrl}
                  className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white"
                  title="Copiar URL pública"
                >
                  {copiedSlug ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>

              <div className="flex items-center gap-3 text-[11px] font-mono text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-emerald-400" />
                  pg_cron: cada 1 min
                </span>
                <a
                  href={INSFORGE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 hover:text-zinc-200"
                >
                  InsForge Studio
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>

            {/* 4 Telemetry KPI cards */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800/90">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Servicios activos
                </p>
                <p className="text-2xl font-extrabold font-mono tabular-nums mt-1 text-white">
                  {kpis.upMons}
                  <span className="text-sm font-normal text-zinc-500"> / {kpis.active}</span>
                </p>
                <p className="text-[11px] text-zinc-400 mt-1">
                  {kpis.downMons > 0 ? (
                    <span className="text-rose-400 font-semibold">{kpis.downMons} caído(s)</span>
                  ) : (
                    <span className="text-emerald-400">Todos respondiendo OK</span>
                  )}
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800/90">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Disponibilidad
                </p>
                <p className="text-2xl font-extrabold font-mono tabular-nums mt-1 text-emerald-400">
                  {kpis.uptimePct.toFixed(2)}%
                </p>
                <p className="text-[11px] text-zinc-500 mt-1">Ventana reciente (Postgres)</p>
              </div>

              <div className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800/90">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Latencia media
                </p>
                <p className="text-2xl font-extrabold font-mono tabular-nums mt-1 text-white">
                  {kpis.avgLatency}
                  <span className="text-sm font-normal text-zinc-500"> ms</span>
                </p>
                <p className="text-[11px] text-zinc-500 mt-1">Pings HTTP reales desde Deno</p>
              </div>

              <div className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800/90">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Incidentes abiertos
                </p>
                <p
                  className={`text-2xl font-extrabold font-mono tabular-nums mt-1 ${
                    kpis.openIncidents > 0 ? 'text-rose-400' : 'text-white'
                  }`}
                >
                  {kpis.openIncidents}
                </p>
                <p className="text-[11px] text-zinc-500 mt-1">
                  {incidents.length} en historial total
                </p>
              </div>
            </section>

            {/* Navigation Tabs */}
            <nav className="flex items-center gap-1 border-b border-zinc-800/80 overflow-x-auto">
              {[
                { id: 'monitors' as TabKey, label: `Monitores (${monitors.length})`, icon: Activity },
                { id: 'incidents' as TabKey, label: `Incidentes (${incidents.length})`, icon: AlertTriangle },
                { id: 'webhooks' as TabKey, label: `Webhooks (${webhooks.length})`, icon: Bell },
                { id: 'settings' as TabKey, label: 'Página Pública & Marca', icon: Settings },
              ].map((t) => {
                const Icon = t.icon;
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`inline-flex items-center gap-2 px-4 py-3 text-xs font-semibold border-b-2 whitespace-nowrap transition ${
                      active
                        ? 'border-emerald-400 text-white'
                        : 'border-transparent text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </nav>

            {/* TAB 1: MONITORS */}
            {tab === 'monitors' && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-zinc-400">
                    La telemetría (`current_status`, `last_latency_ms`, `heartbeats`) es de solo
                    lectura para el navegador: solo la Edge Function puede escribirla.
                  </p>
                  <div className="flex items-center gap-2">
                    {monitors.length === 0 && (
                      <button
                        type="button"
                        disabled={seedingDemo}
                        onClick={() => void handleSeedDemo()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-emerald-300 transition"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Cargar servicios demo
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowNewMonitor((v) => !v);
                        setMonError(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-bold transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Nuevo monitor
                    </button>
                  </div>
                </div>

                {showNewMonitor && (
                  <form
                    onSubmit={handleCreateMonitor}
                    className="p-5 rounded-2xl bg-zinc-900 border border-zinc-800 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-white flex items-center gap-2">
                        <Shield className="w-4 h-4 text-emerald-400" />
                        Añadir endpoint HTTP (con protección SSRF en Deno)
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowNewMonitor(false)}
                        className="text-xs text-zinc-400 hover:text-white"
                      >
                        Cancelar
                      </button>
                    </div>

                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="sm:col-span-1">
                        <label className="block text-[11px] text-zinc-400 mb-1">Nombre</label>
                        <input
                          type="text"
                          required
                          value={monName}
                          onChange={(e) => setMonName(e.target.value)}
                          placeholder="API de Pagos"
                          className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-zinc-400 mb-1">
                          URL pública (prueba poner http://169.254.169.254 para ver el bloqueo SSRF)
                        </label>
                        <input
                          type="url"
                          required
                          value={monUrl}
                          onChange={(e) => setMonUrl(e.target.value)}
                          placeholder="https://api.tudominio.com/health"
                          className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">Grupo</label>
                        <input
                          type="text"
                          value={monGroup}
                          onChange={(e) => setMonGroup(e.target.value)}
                          placeholder="Core APIs"
                          className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">Método HTTP</label>
                        <select
                          value={monMethod}
                          onChange={(e) => {
                            const next = e.target.value as 'GET' | 'HEAD';
                            setMonMethod(next);
                            if (next === 'HEAD') setMonKeyword('');
                          }}
                          className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
                        >
                          <option value="GET">GET (con cuerpo · permite keyword)</option>
                          <option value="HEAD">HEAD (solo cabeceras · más liviano)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">HTTP esperado</label>
                        <input
                          type="number"
                          min={100}
                          max={599}
                          value={monExpected}
                          onChange={(e) => setMonExpected(Number(e.target.value))}
                          className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">
                          Fallos para incidente
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={monThreshold}
                          onChange={(e) => setMonThreshold(Number(e.target.value))}
                          className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white"
                        />
                      </div>

                      <label className="flex items-center gap-2 text-xs text-zinc-300 pb-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={monPublic}
                          onChange={(e) => setMonPublic(e.target.checked)}
                          className="accent-emerald-500"
                        />
                        Mostrar en página pública
                      </label>
                    </div>

                    {/* Keyword assertion row */}
                    <div className="p-3.5 rounded-xl bg-zinc-950/70 border border-zinc-800/90 space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                          <SearchCheck className="w-3.5 h-3.5 text-emerald-400" />
                          Validación de palabra clave en respuesta (opcional)
                        </span>
                        <span className="text-[11px] text-zinc-500">
                          {monMethod === 'HEAD'
                            ? 'HEAD no descarga cuerpo; cambia a GET para validar contenido.'
                            : 'Detecta caídas silenciosas incluso cuando el servidor devuelve HTTP 200.'}
                        </span>
                      </div>

                      <div className="grid sm:grid-cols-3 gap-2.5">
                        <select
                          disabled={monMethod === 'HEAD'}
                          value={monKeywordMode}
                          onChange={(e) => setMonKeywordMode(e.target.value as KeywordMode)}
                          className="px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white disabled:opacity-45"
                        >
                          <option value="contains">La respuesta DEBE contener</option>
                          <option value="not_contains">La respuesta NO debe contener</option>
                        </select>
                        <input
                          type="text"
                          disabled={monMethod === 'HEAD'}
                          maxLength={120}
                          value={monKeyword}
                          onChange={(e) => setMonKeyword(e.target.value)}
                          placeholder={
                            monMethod === 'HEAD'
                              ? 'Deshabilitado en modo HEAD'
                              : 'Ej. "status":"ok" o "fl=" o "Error de conexión"'
                          }
                          className="sm:col-span-2 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-mono text-white placeholder:text-zinc-600 disabled:opacity-45 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>

                    {monError && (
                      <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-medium">
                        {monError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={monSubmitting}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-zinc-950 text-xs font-bold"
                    >
                      {monSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Guardar y sondear ahora
                    </button>
                  </form>
                )}

                {loadingData && monitors.length === 0 ? (
                  <div className="py-12 text-center text-xs text-zinc-500">Cargando monitores...</div>
                ) : monitors.length === 0 ? (
                  <div className="p-10 rounded-2xl bg-zinc-900/40 border border-zinc-800 text-center text-sm text-zinc-400">
                    No hay monitores en esta página todavía. Crea uno o carga la plantilla de 4
                    servicios reales.
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {monitors.map((monitor) => {
                      const hbs = heartbeatsByMonitor[monitor.id] ?? [];
                      const uptime = computeUptimePct(hbs);
                      const chartOpen = expandedChartId === monitor.id;
                      const isProbing = probingMonitorId === monitor.id;

                      return (
                        <div
                          key={monitor.id}
                          className="p-5 rounded-2xl bg-zinc-900/65 border border-zinc-800/90 space-y-4 hover:border-zinc-700/80 transition"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-base font-bold text-white">{monitor.name}</h3>
                                <MonitorStatusBadge status={monitor.current_status} />
                                <span className="px-2 py-0.5 rounded bg-zinc-800 text-[10px] font-mono text-zinc-400">
                                  {monitor.group_name}
                                </span>
                                {!monitor.show_on_status_page && (
                                  <span className="px-2 py-0.5 rounded bg-zinc-800/80 text-[10px] font-mono text-amber-300">
                                    Privado
                                  </span>
                                )}
                                {monitor.expected_keyword && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/10 border border-sky-500/25 text-[10px] font-mono text-sky-300">
                                    <SearchCheck className="w-3 h-3" />
                                    {monitor.keyword_mode === 'not_contains' ? 'sin' : 'contiene'}{' '}
                                    "{monitor.expected_keyword}"
                                  </span>
                                )}
                              </div>
                              <p className="text-xs font-mono text-zinc-500 mt-1 truncate">
                                {monitor.method} {monitor.url}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-3">
                              <div className="flex items-center gap-4 font-mono tabular-nums text-right mr-1">
                                <div>
                                  <p className="text-sm font-bold text-emerald-400">
                                    {uptime.toFixed(2)}%
                                  </p>
                                  <p className="text-[10px] text-zinc-500 uppercase">Uptime</p>
                                </div>
                                <div>
                                  <p className="text-sm font-semibold text-zinc-200">
                                    {monitor.last_latency_ms ?? '—'} ms
                                  </p>
                                  <p className="text-[10px] text-zinc-500 uppercase">
                                    HTTP {monitor.last_status_code ?? '—'}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isProbing}
                                  onClick={() => void handleProbeSingle(monitor)}
                                  title="Ejecutar ping HTTP ahora"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 transition disabled:opacity-50"
                                >
                                  <RefreshCw
                                    className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin text-emerald-400' : ''}`}
                                  />
                                  Ping
                                </button>

                                <button
                                  type="button"
                                  onClick={() => openRuleEditor(monitor)}
                                  title="Configurar método GET/HEAD y validación de palabra clave"
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                                    editingRuleId === monitor.id
                                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/35'
                                      : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                                  }`}
                                >
                                  <SearchCheck className="w-3.5 h-3.5" />
                                  Keyword
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedChartId(chartOpen ? null : monitor.id)
                                  }
                                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-300 transition"
                                >
                                  {chartOpen ? 'Ocultar' : 'Latencia'}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => void handleToggleMonitor(monitor)}
                                  title={monitor.is_active ? 'Pausar monitor' : 'Reanudar monitor'}
                                  className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition"
                                >
                                  {monitor.is_active ? (
                                    <Pause className="w-3.5 h-3.5" />
                                  ) : (
                                    <Play className="w-3.5 h-3.5 text-emerald-400" />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => void handleDeleteMonitor(monitor)}
                                  title="Eliminar monitor"
                                  className="p-1.5 rounded-lg bg-zinc-800 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-400 transition"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>

                          {editingRuleId === monitor.id && (
                            <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-sky-500/30 space-y-3">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
                                  <SearchCheck className="w-3.5 h-3.5" />
                                  Regla de contenido y método HTTP
                                </span>
                                <span className="text-[11px] text-zinc-500">
                                  {ruleMethod === 'HEAD'
                                    ? 'HEAD solo verifica cabeceras (0 bytes de cuerpo).'
                                    : 'Deja el campo vacío para verificar solo el código HTTP.'}
                                </span>
                              </div>
                              <div className="grid sm:grid-cols-12 gap-2">
                                <select
                                  value={ruleMethod}
                                  onChange={(e) => {
                                    const next = e.target.value as 'GET' | 'HEAD';
                                    setRuleMethod(next);
                                    if (next === 'HEAD') setRuleKeyword('');
                                  }}
                                  className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-mono text-white"
                                >
                                  <option value="GET">GET</option>
                                  <option value="HEAD">HEAD</option>
                                </select>
                                <select
                                  disabled={ruleMethod === 'HEAD'}
                                  value={ruleKeywordMode}
                                  onChange={(e) =>
                                    setRuleKeywordMode(e.target.value as KeywordMode)
                                  }
                                  className="sm:col-span-3 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white disabled:opacity-40"
                                >
                                  <option value="contains">Debe contener</option>
                                  <option value="not_contains">No debe contener</option>
                                </select>
                                <input
                                  type="text"
                                  disabled={ruleMethod === 'HEAD'}
                                  maxLength={120}
                                  value={ruleKeyword}
                                  onChange={(e) => setRuleKeyword(e.target.value)}
                                  placeholder={
                                    ruleMethod === 'HEAD'
                                      ? 'Solo disponible con GET'
                                      : 'Texto esperado (ej. fl= o ok)'
                                  }
                                  className="sm:col-span-5 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-mono text-white disabled:opacity-40"
                                />
                                <button
                                  type="button"
                                  disabled={savingRule}
                                  onClick={() => void handleSaveRule(monitor)}
                                  className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-zinc-950 text-xs font-bold"
                                >
                                  {savingRule ? 'Guardando...' : 'Aplicar'}
                                </button>
                              </div>
                            </div>
                          )}

                          <UptimeBars heartbeats={hbs} slots={48} />

                          {chartOpen && (
                            <LatencyChart heartbeats={hbs} accentColor={activePage.brand_color} />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* TAB 2: INCIDENTS */}
            {tab === 'incidents' && (
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-zinc-400">
                    Las actualizaciones de incidentes (`incident_updates`) son inmutables
                    (*append-only*) y actualizan automáticamente el estado padre vía trigger SQL.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowNewIncident((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Declarar incidente
                  </button>
                </div>

                {showNewIncident && (
                  <form
                    onSubmit={handleCreateIncident}
                    className="p-5 rounded-2xl bg-zinc-900 border border-zinc-800 space-y-3"
                  >
                    <h3 className="text-sm font-bold text-white">Nuevo incidente público</h3>
                    <div className="grid sm:grid-cols-3 gap-3">
                      <input
                        type="text"
                        required
                        value={incTitle}
                        onChange={(e) => setIncTitle(e.target.value)}
                        placeholder="Ej. Latencia elevada en API principal"
                        className="sm:col-span-2 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
                      />
                      <select
                        value={incSeverity}
                        onChange={(e) => setIncSeverity(e.target.value as IncidentSeverity)}
                        className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
                      >
                        <option value="minor">Severidad: Menor</option>
                        <option value="major">Severidad: Mayor</option>
                        <option value="critical">Severidad: Crítico</option>
                      </select>
                    </div>
                    <div className="grid sm:grid-cols-3 gap-3">
                      <select
                        value={incMonitorId}
                        onChange={(e) => setIncMonitorId(e.target.value)}
                        className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
                      >
                        <option value="">Servicio general (sin monitor específico)</option>
                        {monitors.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        required
                        value={incMessage}
                        onChange={(e) => setIncMessage(e.target.value)}
                        placeholder="Mensaje inicial para los usuarios..."
                        className="sm:col-span-2 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold"
                      >
                        Publicar incidente
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowNewIncident(false)}
                        className="px-3 py-2 text-xs text-zinc-400 hover:text-white"
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                )}

                {incidents.length === 0 ? (
                  <div className="p-8 rounded-2xl bg-zinc-900/40 border border-zinc-800 text-center text-xs text-zinc-400">
                    No hay incidentes registrados. Cuando un monitor falle consecutivamente, se
                    abrirá uno automáticamente aquí.
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {incidents.map((inc) => {
                      const draft = updateDrafts[inc.id] ?? {
                        status: inc.status === 'resolved' ? 'investigating' : 'resolved',
                        message: '',
                      };
                      return (
                        <div
                          key={inc.id}
                          className="p-5 rounded-2xl bg-zinc-900/65 border border-zinc-800 space-y-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2 flex-wrap mb-1">
                                <SeverityBadge severity={inc.severity} />
                                <IncidentStatusBadge status={inc.status} />
                                {inc.auto_opened && (
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                                    Auto-abierto por pg_cron
                                  </span>
                                )}
                              </div>
                              <h4 className="text-base font-bold text-white">{inc.title}</h4>
                            </div>
                            <span className="text-[11px] font-mono text-zinc-500">
                              Inicio: {new Date(inc.started_at).toLocaleString('es-ES')}
                            </span>
                          </div>

                          {inc.updates && inc.updates.length > 0 && (
                            <ol className="relative border-l border-zinc-800 ml-2 pl-4 space-y-2.5">
                              {inc.updates.map((upd) => (
                                <li key={upd.id} className="relative">
                                  <span className="absolute -left-[21px] top-1.5 w-2.5 h-2.5 rounded-full bg-zinc-700 border-2 border-zinc-950" />
                                  <div className="flex items-center gap-2 text-[11px]">
                                    <span className="font-semibold capitalize text-zinc-200">
                                      {upd.status}
                                    </span>
                                    <span className="font-mono text-zinc-500">
                                      {new Date(upd.created_at).toLocaleTimeString('es-ES')}
                                    </span>
                                  </div>
                                  <p className="text-xs text-zinc-300">{upd.message}</p>
                                </li>
                              ))}
                            </ol>
                          )}

                          <div className="pt-3 border-t border-zinc-800/80 flex flex-wrap gap-2">
                            <select
                              value={draft.status}
                              onChange={(e) =>
                                setUpdateDrafts((prev) => ({
                                  ...prev,
                                  [inc.id]: {
                                    ...draft,
                                    status: e.target.value as IncidentStatus,
                                  },
                                }))
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
                            >
                              <option value="investigating">Investigando</option>
                              <option value="identified">Identificado</option>
                              <option value="monitoring">Monitoreando</option>
                              <option value="resolved">Resuelto</option>
                            </select>

                            <input
                              type="text"
                              value={draft.message}
                              onChange={(e) =>
                                setUpdateDrafts((prev) => ({
                                  ...prev,
                                  [inc.id]: { ...draft, message: e.target.value },
                                }))
                              }
                              placeholder="Añadir actualización al timeline inmutable..."
                              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
                            />

                            <button
                              type="button"
                              onClick={() => void handlePostIncidentUpdate(inc)}
                              className="px-3.5 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-bold"
                            >
                              Publicar
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* TAB 3: ALERT WEBHOOKS */}
            {tab === 'webhooks' && (
              <section className="space-y-4">
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-3 text-xs text-emerald-200">
                  <Shield className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <p>
                    Los webhooks viven en <code className="font-mono">public.alert_webhooks</code>{' '}
                    con RLS exclusivo del propietario y nunca se incluyen en la proyección pública{' '}
                    <code className="font-mono">get_public_status_page()</code>. Cuando se abre o
                    resuelve un incidente automáticamente, la Edge Function envía un POST firmado.
                  </p>
                </div>

                <form
                  onSubmit={handleCreateWebhook}
                  className="p-5 rounded-2xl bg-zinc-900 border border-zinc-800 grid sm:grid-cols-4 gap-3 items-end"
                >
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Nombre</label>
                    <input
                      type="text"
                      required
                      value={whName}
                      onChange={(e) => setWhName(e.target.value)}
                      placeholder="Discord Ops / Slack"
                      className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-zinc-400 mb-1">URL de destino</label>
                    <input
                      type="url"
                      required
                      value={whUrl}
                      onChange={(e) => setWhUrl(e.target.value)}
                      placeholder="https://webhook.site/tu-id-unico"
                      className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={whSecret}
                      onChange={(e) => setWhSecret(e.target.value)}
                      placeholder="Secreto opcional"
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-bold shrink-0"
                    >
                      Añadir
                    </button>
                  </div>
                </form>

                {webhooks.length === 0 ? (
                  <div className="p-8 rounded-2xl bg-zinc-900/40 border border-zinc-800 text-center text-xs text-zinc-400">
                    No tienes webhooks configurados aún. Puedes probar con una URL gratuita de{' '}
                    <span className="font-mono text-zinc-200">webhook.site</span> o Discord.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {webhooks.map((wh) => (
                      <div
                        key={wh.id}
                        className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white">{wh.name}</p>
                          <p className="text-xs font-mono text-zinc-400 truncate">
                            {wh.target_url}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 text-xs font-mono text-zinc-400">
                          {wh.last_triggered_at ? (
                            <span>
                              Último envío: HTTP {wh.last_status_code} ·{' '}
                              {new Date(wh.last_triggered_at).toLocaleTimeString('es-ES')}
                            </span>
                          ) : (
                            <span>Sin envíos aún</span>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteWebhook(wh.id)}
                            className="p-1.5 rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-400"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* TAB 4: BRANDING & STORAGE */}
            {tab === 'settings' && (
              <section className="grid lg:grid-cols-3 gap-6">
                <form
                  onSubmit={handleSaveSettings}
                  className="lg:col-span-2 p-6 rounded-2xl bg-zinc-900/70 border border-zinc-800 space-y-4"
                >
                  <h3 className="text-base font-bold text-white">Identidad y visibilidad pública</h3>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] uppercase tracking-wider text-zinc-400 mb-1.5">
                        Nombre de la página
                      </label>
                      <input
                        type="text"
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] uppercase tracking-wider text-zinc-400 mb-1.5">
                        Slug público (/status/...)
                      </label>
                      <input
                        type="text"
                        required
                        value={editSlug}
                        onChange={(e) => setEditSlug(slugify(e.target.value))}
                        className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm font-mono text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] uppercase tracking-wider text-zinc-400 mb-1.5">
                      Descripción
                    </label>
                    <textarea
                      rows={3}
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] uppercase tracking-wider text-zinc-400 mb-2">
                      Color de acento
                    </label>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      {BRAND_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setEditColor(hex)}
                          className={`w-7 h-7 rounded-full transition-transform ${
                            editColor === hex ? 'ring-2 ring-white ring-offset-2 ring-offset-zinc-900 scale-110' : 'opacity-75 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                      <input
                        type="text"
                        value={editColor}
                        onChange={(e) => setEditColor(e.target.value)}
                        className="w-24 px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={editPublic}
                      onChange={(e) => setEditPublic(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    Permitir acceso público anónimo en <span className="font-mono">/status/{editSlug}</span>
                  </label>

                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-xs transition"
                  >
                    {savingSettings && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Guardar cambios
                  </button>
                </form>

                {/* InsForge Storage Logo Upload */}
                <div className="p-6 rounded-2xl bg-zinc-900/70 border border-zinc-800 space-y-4">
                  <div>
                    <h3 className="text-base font-bold text-white">Logo en InsForge Storage</h3>
                    <p className="text-xs text-zinc-400 mt-1">
                      Bucket <code className="font-mono text-zinc-200">page-assets</code> con
                      lectura pública y escritura restringida por Storage RLS al propietario.
                    </p>
                  </div>

                  <div className="flex items-center gap-4">
                    {activePage.logo_url ? (
                      <img
                        src={activePage.logo_url}
                        alt={activePage.name}
                        className="w-16 h-16 rounded-xl object-cover border border-zinc-700"
                      />
                    ) : (
                      <div
                        className="w-16 h-16 rounded-xl flex items-center justify-center font-extrabold text-zinc-950 text-xl"
                        style={{ backgroundColor: activePage.brand_color }}
                      >
                        {activePage.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}

                    <div className="space-y-2">
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleLogoUpload}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={uploadingLogo}
                        onClick={() => logoInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white transition"
                      >
                        {uploadingLogo ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        Subir logo
                      </button>

                      {activePage.logo_key && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveLogo()}
                          className="block text-xs text-rose-400 hover:text-rose-300"
                        >
                          Quitar logo
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl border text-xs font-semibold shadow-2xl ${
            toast.type === 'error'
              ? 'bg-rose-950/95 border-rose-500/40 text-rose-200'
              : 'bg-zinc-900/95 border-emerald-500/30 text-zinc-100'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
