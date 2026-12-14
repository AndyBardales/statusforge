import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Clock,
  ExternalLink,
  Globe,
  Loader2,
  Radio,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { insforge, INSFORGE_URL, PublicPageSummary } from '../lib/insforge';

interface AuthLandingProps {
  onNavigate: (path: string) => void;
}

export function AuthLanding({ onNavigate }: AuthLandingProps) {
  const { signIn, signUp, signInAsDemo } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publicPages, setPublicPages] = useState<PublicPageSummary[]>([]);

  useEffect(() => {
    async function loadPublicDirectory() {
      const { data } = await insforge.database.rpc('list_public_status_pages');
      if (Array.isArray(data)) {
        setPublicPages(data as PublicPageSummary[]);
      }
    }
    void loadPublicDirectory();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res =
        mode === 'login'
          ? await signIn(email.trim(), password)
          : await signUp(email.trim(), password, name.trim() || email.split('@')[0]);
      if (res.error) {
        setError(res.error);
      } else {
        onNavigate('/dashboard');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDemoClick() {
    setError(null);
    setDemoLoading(true);
    try {
      const res = await signInAsDemo();
      if (res.error) {
        setError(res.error);
      } else {
        onNavigate('/dashboard');
      }
    } finally {
      setDemoLoading(false);
    }
  }

  const capabilities = [
    {
      icon: Clock,
      title: 'pg_cron cada minuto',
      desc: 'Sondas HTTP reales programadas automáticamente en Postgres.',
    },
    {
      icon: ShieldCheck,
      title: 'RLS + Guardia SSRF',
      desc: 'Aislamiento por cuenta, telemetría inmutable y bloqueo de IPs privadas.',
    },
    {
      icon: Radio,
      title: 'WebSockets en vivo',
      desc: 'Actualización instantánea de incidentes y latencia sin recargar.',
    },
    {
      icon: Globe,
      title: 'Status Page pública',
      desc: 'Ruta /status/:slug servida mediante RPC sanitizado sin exponer webhooks.',
    },
  ];

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 grid lg:grid-cols-12 relative overflow-hidden">
      {/* Subtle radial glow */}
      <div
        className="pointer-events-none fixed -top-40 left-1/4 w-[520px] h-[520px] rounded-full opacity-15 blur-3xl"
        style={{ background: 'radial-gradient(circle, #10b981 0%, transparent 70%)' }}
      />

      {/* Left Showcase */}
      <div className="lg:col-span-7 p-8 sm:p-12 lg:p-16 flex flex-col justify-between relative z-10 border-b lg:border-b-0 lg:border-r border-zinc-800/80">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs font-medium mb-8">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            Observabilidad Full-Stack sobre InsForge + PostgreSQL 15
          </div>

          <div className="flex items-center gap-3 mb-4">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
              <Activity className="w-6 h-6" />
            </div>
            <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight">
              Status<span className="text-emerald-400">Forge</span>
            </h1>
          </div>

          <p className="text-zinc-400 text-base sm:text-lg max-w-xl leading-relaxed mb-8">
            Monitorea tus APIs y servicios web en tiempo real, detecta caídas automáticamente con{' '}
            <span className="text-zinc-200 font-semibold">pg_cron + Deno Edge Functions</span> y
            publica una página de estado profesional en segundos.
          </p>

          {/* 1-Click Demo CTA for recruiters */}
          <div className="mb-10 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={demoLoading}
              onClick={handleDemoClick}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-zinc-950 font-bold text-sm transition shadow-lg shadow-emerald-500/20"
            >
              {demoLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {demoLoading ? 'Preparando demo en vivo...' : 'Entrar en Modo Demo (1 clic)'}
            </button>

            <a
              href={INSFORGE_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 transition"
            >
              Panel InsForge
              <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
            </a>
          </div>

          {/* Engineering pillars */}
          <div className="grid sm:grid-cols-2 gap-3.5 max-w-2xl">
            {capabilities.map((c) => {
              const Icon = c.icon;
              return (
                <div
                  key={c.title}
                  className="p-4 rounded-xl bg-zinc-900/60 border border-zinc-800/80 hover:border-emerald-500/30 transition"
                >
                  <div className="flex items-center gap-2.5 mb-1.5">
                    <div className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
                      <Icon className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm font-semibold text-zinc-100">{c.title}</h3>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">{c.desc}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Live public status pages directory */}
        {publicPages.length > 0 && (
          <div className="mt-10 pt-6 border-t border-zinc-800/80">
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-3">
              Páginas de estado públicas activas (acceso anónimo vía RPC)
            </p>
            <div className="flex flex-wrap gap-2">
              {publicPages.map((p) => (
                <button
                  key={p.slug}
                  type="button"
                  onClick={() => onNavigate(`/status/${p.slug}`)}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 transition"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      p.down_count > 0 ? 'bg-rose-500' : 'bg-emerald-400'
                    }`}
                  />
                  <span className="font-semibold">{p.name}</span>
                  <span className="font-mono text-zinc-500">/status/{p.slug}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right Auth Form */}
      <div className="lg:col-span-5 flex items-center justify-center p-6 sm:p-12 relative z-10">
        <div className="w-full max-w-md bg-zinc-900/80 backdrop-blur border border-zinc-800 rounded-2xl p-8 shadow-2xl">
          <h2 className="text-2xl font-bold text-white mb-1">
            {mode === 'register' ? 'Crea tu cuenta' : 'Inicia sesión'}
          </h2>
          <p className="text-xs text-zinc-400 mb-6">
            {mode === 'register'
              ? 'Cada usuario tiene sus propios monitores y webhooks aislados por RLS.'
              : 'Accede a tu centro de monitoreo y gestiona tus incidentes.'}
          </p>

          <div className="grid grid-cols-2 p-1 rounded-xl bg-zinc-950 border border-zinc-800 mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-2 text-xs font-semibold rounded-lg transition ${
                mode === 'register'
                  ? 'bg-zinc-800 text-white shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Registrarse
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-2 text-xs font-semibold rounded-lg transition ${
                mode === 'login'
                  ? 'bg-zinc-800 text-white shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Iniciar sesión
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                  Nombre
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Tu nombre o equipo"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                Correo electrónico
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="sre@empresa.dev"
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                Contraseña
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
              />
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-60 text-zinc-950 font-bold text-sm flex items-center justify-center gap-2 transition"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  {mode === 'register' ? 'Crear cuenta y entrar' : 'Entrar al Dashboard'}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
