import { Heartbeat } from '../lib/insforge';

interface LatencyChartProps {
  heartbeats: Heartbeat[];
  accentColor?: string;
}

export function LatencyChart({ heartbeats, accentColor = '#10b981' }: LatencyChartProps) {
  const points = heartbeats.slice(-40);
  if (points.length < 2) {
    return (
      <div className="h-20 rounded-xl bg-zinc-950/60 border border-zinc-800/80 flex items-center justify-center text-xs text-zinc-500">
        Esperando suficientes checks para graficar latencia...
      </div>
    );
  }

  const latencies = points.map((p) => p.latency_ms);
  const maxVal = Math.max(...latencies, 100);
  const minVal = Math.min(...latencies);
  const avgVal = Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length);
  const sorted = [...latencies].sort((a, b) => a - b);
  const p95Val = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];

  const width = 400;
  const height = 74;
  const padY = 8;

  const coords = points.map((p, idx) => {
    const x = (idx / (points.length - 1)) * width;
    const normalized = (p.latency_ms - minVal) / Math.max(maxVal - minVal, 1);
    const y = height - padY - normalized * (height - padY * 2);
    return { x, y, isUp: p.is_up };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;
  const gradId = `lat-grad-${points[0].id ?? 'default'}`;

  return (
    <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <span className="text-zinc-400">Latencia reciente</span>
        <div className="flex items-center gap-3 tabular-nums">
          <span className="text-zinc-400">
            min <strong className="text-zinc-200">{minVal}ms</strong>
          </span>
          <span className="text-zinc-400">
            avg <strong className="text-emerald-400">{avgVal}ms</strong>
          </span>
          <span className="text-zinc-400">
            p95 <strong className="text-amber-300">{p95Val}ms</strong>
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="w-full h-16 overflow-visible"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accentColor} stopOpacity="0.32" />
            <stop offset="100%" stopColor={accentColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        <path d={areaPath} fill={`url(#${gradId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={accentColor}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {coords.map(
          (c, i) =>
            !c.isUp && (
              <circle
                key={i}
                cx={c.x}
                cy={c.y}
                r="3.2"
                fill="#f43f5e"
                stroke="#09090b"
                strokeWidth="1.5"
              />
            )
        )}
      </svg>
    </div>
  );
}
