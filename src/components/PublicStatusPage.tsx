import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Loader2,
  Radio,
  RefreshCw,
  SearchCheck,
  ShieldAlert,
} from 'lucide-react';
import { insforge, PublicMonitorProjection, PublicStatusPagePayload } from '../lib/insforge';
import { IncidentStatusBadge, MonitorStatusBadge, SeverityBadge } from './StatusBadge';
import { UptimeBars } from './UptimeBars';
import { LatencyChart } from './LatencyChart';

interface PublicStatusPageProps {
  slug: string;
  onNavigate: (path: string) => void;
}

export function PublicStatusPage({ slug, onNavigate }: PublicStatusPageProps) {
  const [payload, setPayload] = useState<PublicStatusPagePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [realtimeLive, setRealtimeLive] = useState(false);
  const [expandedMonitorId, setExpandedMonitorId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadPage = useCallback(async () => {
    const { data, error } = await insforge.database.rpc('get_public_status_page', {
      page_slug: slug,
    });
    if (error || !data) {
      setNotFound(true);
      setPayload(null);
    } else {
      setNotFound(false);
      setPayload(data as PublicStatusPagePayload);
    }
    setLoading(false);
  }, [slug]);

  useEffect(() => {
    setLoading(true);
    void loadPage();
  }, [loadPage]);

  // Realtime WebSocket live subscription for public status page
  const pageId = payload?.page.id ?? null;
  useEffect(() => {
    if (!pageId) return;
    let disposed = false;
    const channel = `status-page:${pageId}`;

    const handleRefresh = () => {
      void loadPage();
    };

    async function connectRt() {
      try {
        await insforge.realtime.connect();
        if (disposed) return;
        const res = await insforge.realtime.subscribe(channel);
        if (disposed) return;
        if (res.ok) {
          setRealtimeLive(true);
          insforge.realtime.on('telemetry_updated', handleRefresh);
          insforge.realtime.on('incident_updated', handleRefresh);
        }
      } catch {
        if (!disposed) setRealtimeLive(false);
      }
    }

    void connectRt();
    return () => {
      disposed = true;
      insforge.realtime.off('telemetry_updated', handleRefresh);
      insforge.realtime.off('incident_updated', handleRefresh);
      insforge.realtime.unsubscribe(channel);
      setRealtimeLive(false);
    };
  }, [pageId, loadPage]);

  const groupedMonitors = useMemo(() => {
    const groups = new Map<string, PublicMonitorProjection[]>();
    for (const m of payload?.monitors ?? []) {
      const list = groups.get(m.group_name) ?? [];
      list.push(m);
      groups.set(m.group_name, list);
    }
    return [...groups.entries()];
  }, [payload?.monitors]);

  const overallState = useMemo(() => {
    const monitors = payload?.monitors ?? [];
    const activeIncidents = (payload?.incidents ?? []).filter((i) => i.status !== 'resolved');
    const anyDown = monitors.some((m) => m.current_status === 'down');
    const anyDegraded = monitors.some((m) => m.current_status === 'degraded');

    if (anyDown || activeIncidents.some((i) => i.severity === 'critical')) {
      return {
        label: 'Interrupción activa en uno o más servicios',
        bannerCls: 'bg-rose-500/15 border-rose-500/35 text-rose-200',
        icon: ShieldAlert,
        iconCls: 'text-rose-400',
      };
    }
    if (anyDegraded || activeIncidents.length > 0) {
      return {
        label: 'Rendimiento degradado en algunos servicios',
        bannerCls: 'bg-amber-500/15 border-amber-500/35 text-amber-200',
        icon: AlertTriangle,
        iconCls: 'text-amber-400',
      };
    }
    return {
      label: 'Todos los sistemas operacionales',
      bannerCls: 'bg-emerald-500/12 border-emerald-500/30 text-emerald-200',
      icon: CheckCircle2,
      iconCls: 'text-emerald-400',
    };
  }, [payload]);

  if (loading) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-400 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
        <span className="text-xs font-mono">Cargando página de estado...</span>
      </div>
    );
  }

  if (notFound || !payload) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-200 flex flex-col items-center justify-center p-8 text-center">
        <Activity className="w-10 h-10 text-zinc-600 mb-4" />
        <h1 className="text-2xl font-bold mb-2">Página de estado no encontrada</h1>
        <p className="text-sm text-zinc-400 max-w-md mb-6">
          El slug <span className="font-mono text-zinc-200">/status/{slug}</span> no existe o está
          configurado como privado.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold"
        >
          <ArrowLeft className="w-4 h-4" />
          Volver a StatusForge
        </button>
      </div>
    );
  }

  const OverallIcon = overallState.icon;
  const { page, monitors, incidents } = payload;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top public navbar */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {page.logo_url ? (
              <img
                src={page.logo_url}
                alt={page.name}
                className="w-9 h-9 rounded-lg object-cover border border-zinc-800 shrink-0"
              />
            ) : (
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center font-extrabold text-zinc-950 text-sm shrink-0"
                style={{ backgroundColor: page.brand_color }}
              >
                {page.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-white truncate">{page.name}</h1>
              <p className="text-xs text-zinc-400 truncate">{page.description}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-zinc-400">
              <Radio
                className={`w-3 h-3 ${realtimeLive ? 'text-emerald-400 animate-pulse' : 'text-zinc-600'}`}
              />
              {realtimeLive ? 'En vivo' : 'Conectando'}
            </span>

            <button
              type="button"
              onClick={() => {
                setRefreshing(true);
                void loadPage().finally(() => setRefreshing(false));
              }}
              title="Actualizar ahora"
              className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('/dashboard')}
              className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 transition"
            >
              Panel
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        {/* Global Status Hero Banner */}
        <section className={`p-5 sm:p-6 rounded-2xl border flex items-center justify-between gap-4 ${overallState.bannerCls}`}>
          <div className="flex items-center gap-3.5">
            <OverallIcon className={`w-7 h-7 shrink-0 ${overallState.iconCls}`} />
            <div>
              <h2 className="text-lg sm:text-xl font-bold">{overallState.label}</h2>
              <p className="text-xs opacity-80 mt-0.5 font-mono">
                Monitoreando {monitors.length} {monitors.length === 1 ? 'servicio' : 'servicios'} ·
                Actualización automática vía pg_cron y WebSockets
              </p>
            </div>
          </div>
        </section>

        {/* Grouped Services */}
        <section className="space-y-6">
          {groupedMonitors.length === 0 ? (
            <div className="p-8 rounded-2xl bg-zinc-900/50 border border-zinc-800 text-center text-sm text-zinc-400">
              Aún no hay servicios públicos configurados en esta página.
            </div>
          ) : (
            groupedMonitors.map(([groupName, groupItems]) => (
              <div key={groupName} className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 px-1">
                  {groupName}
                </h3>

                <div className="space-y-3">
                  {groupItems.map((monitor) => {
                    const expanded = expandedMonitorId === monitor.id;
                    return (
                      <div
                        key={monitor.id}
                        className="rounded-2xl bg-zinc-900/60 border border-zinc-800/90 p-5 space-y-4 hover:border-zinc-700/80 transition"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <h4 className="text-sm sm:text-base font-bold text-white">
                                {monitor.name}
                              </h4>
                              <MonitorStatusBadge status={monitor.current_status} />
                              {monitor.has_keyword_check && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/10 border border-sky-500/20 text-[10px] font-mono text-sky-300">
                                  <SearchCheck className="w-3 h-3" />
                                  Contenido verificado
                                </span>
                              )}
                            </div>
                            <p className="text-xs font-mono text-zinc-500 mt-1 truncate">
                              {monitor.url}
                            </p>
                          </div>

                          <div className="flex items-center gap-4 text-right font-mono tabular-nums">
                            <div>
                              <p className="text-sm font-bold text-emerald-400">
                                {Number(monitor.uptime_pct).toFixed(2)}%
                              </p>
                              <p className="text-[10px] text-zinc-500 uppercase">Uptime</p>
                            </div>
                            <div>
                              <p className="text-sm font-semibold text-zinc-200">
                                {monitor.last_latency_ms ?? monitor.avg_latency_ms} ms
                              </p>
                              <p className="text-[10px] text-zinc-500 uppercase">Latencia</p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedMonitorId(expanded ? null : monitor.id)
                              }
                              className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] font-sans font-semibold text-zinc-300 transition"
                            >
                              {expanded ? 'Ocultar gráfica' : 'Gráfica'}
                            </button>
                          </div>
                        </div>

                        <UptimeBars heartbeats={monitor.heartbeats} slots={48} />

                        {expanded && (
                          <LatencyChart
                            heartbeats={monitor.heartbeats}
                            accentColor={page.brand_color}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </section>

        {/* Incidents History */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-2">
              <Clock className="w-4 h-4" />
              Historial de incidentes
            </h3>
            <span className="text-xs font-mono text-zinc-500">
              {incidents.length} registrados
            </span>
          </div>

          {incidents.length === 0 ? (
            <div className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800/80 text-xs text-zinc-400">
              No se han reportado incidentes recientemente.
            </div>
          ) : (
            <div className="space-y-3">
              {incidents.map((inc) => (
                <article
                  key={inc.id}
                  className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800/90 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <SeverityBadge severity={inc.severity} />
                        <IncidentStatusBadge status={inc.status} />
                        {inc.auto_opened && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                            Auto-detectado
                          </span>
                        )}
                      </div>
                      <h4 className="text-sm sm:text-base font-bold text-white">{inc.title}</h4>
                    </div>
                    <span className="text-[11px] font-mono text-zinc-500">
                      {new Date(inc.started_at).toLocaleString('es-ES', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  {inc.updates && inc.updates.length > 0 && (
                    <ol className="relative border-l border-zinc-800 ml-2 pl-4 space-y-3">
                      {inc.updates.map((upd) => (
                        <li key={upd.id} className="relative">
                          <span className="absolute -left-[21px] top-1.5 w-2.5 h-2.5 rounded-full bg-zinc-700 border-2 border-zinc-950" />
                          <div className="flex items-center gap-2 text-[11px] text-zinc-400 mb-0.5">
                            <span className="font-semibold capitalize text-zinc-200">
                              {upd.status}
                            </span>
                            <span className="font-mono text-zinc-500">
                              {new Date(upd.created_at).toLocaleTimeString('es-ES', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-300 leading-relaxed">{upd.message}</p>
                        </li>
                      ))}
                    </ol>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        <footer className="pt-6 border-t border-zinc-900 flex items-center justify-between text-xs text-zinc-500">
          <span>Powered by StatusForge · InsForge Open-Source Stack</span>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="hover:text-zinc-300 transition"
          >
            Crear tu propia página de estado →
          </button>
        </footer>
      </main>
    </div>
  );
}
