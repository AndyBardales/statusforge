import { useState } from 'react';
import { Heartbeat } from '../lib/insforge';

interface UptimeBarsProps {
  heartbeats: Heartbeat[];
  slots?: number;
}

export function UptimeBars({ heartbeats, slots = 48 }: UptimeBarsProps) {
  const [hovered, setHovered] = useState<Heartbeat | null>(null);

  const recent = heartbeats.slice(-slots);
  const paddingCount = Math.max(0, slots - recent.length);
  const padded: (Heartbeat | null)[] = [
    ...Array.from({ length: paddingCount }, () => null),
    ...recent,
  ];

  return (
    <div className="space-y-1.5">
      <div
        className="flex items-end gap-[3px] h-8 w-full"
        onMouseLeave={() => setHovered(null)}
      >
        {padded.map((hb, index) => {
          if (!hb) {
            return (
              <div
                key={`empty-${index}`}
                className="flex-1 h-7 rounded-[2px] bg-zinc-800/70"
                title="Sin datos aún"
              />
            );
          }

          const isSlow = hb.is_up && hb.latency_ms > 1500;
          const colorCls = !hb.is_up
            ? 'bg-rose-500 hover:bg-rose-400'
            : isSlow
              ? 'bg-amber-400 hover:bg-amber-300'
              : 'bg-emerald-500/90 hover:bg-emerald-400';

          return (
            <button
              key={hb.id ?? `${hb.checked_at}-${index}`}
              type="button"
              onMouseEnter={() => setHovered(hb)}
              onFocus={() => setHovered(hb)}
              className={`flex-1 h-7 rounded-[2px] transition-transform duration-100 hover:scale-y-110 focus:outline-none ${colorCls}`}
              aria-label={`Check ${hb.is_up ? 'OK' : 'Error'} ${hb.latency_ms}ms`}
            />
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 min-h-[16px]">
        {hovered ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-zinc-300">
            <span className={hovered.is_up ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
              {hovered.is_up ? `HTTP ${hovered.status_code ?? 200}` : hovered.error_message || 'Caído'}
            </span>
            <span className="tabular-nums">{hovered.latency_ms} ms</span>
            <span className="text-zinc-500">
              {new Date(hovered.checked_at).toLocaleString('es-ES', {
                day: '2-digit',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          </div>
        ) : (
          <>
            <span>Últimos {slots} checks</span>
            <span>Ahora</span>
          </>
        )}
      </div>
    </div>
  );
}
