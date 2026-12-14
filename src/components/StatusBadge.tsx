import { IncidentSeverity, IncidentStatus, MonitorStatus } from '../lib/insforge';

const MONITOR_META: Record<
  MonitorStatus,
  { label: string; dot: string; pill: string; pulse?: boolean }
> = {
  operational: {
    label: 'Operacional',
    dot: 'bg-emerald-400',
    pill: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
    pulse: true,
  },
  degraded: {
    label: 'Degradado',
    dot: 'bg-amber-400',
    pill: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
  },
  down: {
    label: 'Caído',
    dot: 'bg-rose-500',
    pill: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    pulse: true,
  },
  paused: {
    label: 'Pausado',
    dot: 'bg-zinc-500',
    pill: 'bg-zinc-800 text-zinc-400 border-zinc-700',
  },
  pending: {
    label: 'Pendiente',
    dot: 'bg-sky-400',
    pill: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
  },
};

export function MonitorStatusBadge({ status }: { status: MonitorStatus }) {
  const meta = MONITOR_META[status] ?? MONITOR_META.pending;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${meta.pill}`}
    >
      <span className="relative flex h-2 w-2">
        {meta.pulse && (
          <span
            className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-60 ${meta.dot}`}
          />
        )}
        <span className={`relative inline-flex rounded-full h-2 w-2 ${meta.dot}`} />
      </span>
      {meta.label}
    </span>
  );
}

const INCIDENT_STATUS_META: Record<IncidentStatus, { label: string; cls: string }> = {
  investigating: {
    label: 'Investigando',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
  identified: {
    label: 'Identificado',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  monitoring: {
    label: 'Monitoreando',
    cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  resolved: {
    label: 'Resuelto',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
};

export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  const meta = INCIDENT_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${meta.cls}`}
    >
      {meta.label}
    </span>
  );
}

const SEVERITY_META: Record<IncidentSeverity, { label: string; cls: string }> = {
  minor: { label: 'Menor', cls: 'text-amber-300 bg-amber-500/10 border-amber-500/20' },
  major: { label: 'Mayor', cls: 'text-orange-300 bg-orange-500/10 border-orange-500/20' },
  critical: { label: 'Crítico', cls: 'text-rose-300 bg-rose-500/15 border-rose-500/30' },
};

export function SeverityBadge({ severity }: { severity: IncidentSeverity }) {
  const meta = SEVERITY_META[severity];
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border ${meta.cls}`}
    >
      {meta.label}
    </span>
  );
}
