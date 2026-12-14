import { createClient } from '@insforge/sdk';

const baseUrl = import.meta.env.VITE_INSFORGE_URL || 'http://localhost:7130';
const anonKey = import.meta.env.VITE_INSFORGE_ANON_KEY || '';

export const INSFORGE_URL = baseUrl;

export const insforge = createClient({
  baseUrl,
  anonKey,
});

export type MonitorStatus = 'pending' | 'operational' | 'degraded' | 'down' | 'paused';
export type KeywordMode = 'contains' | 'not_contains';
export type IncidentSeverity = 'minor' | 'major' | 'critical';
export type IncidentStatus = 'investigating' | 'identified' | 'monitoring' | 'resolved';

export interface AuthUser {
  id: string;
  email: string;
  profile?: {
    name?: string;
    avatar_url?: string;
  };
}

export interface StatusPage {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  description: string;
  brand_color: string;
  logo_url: string | null;
  logo_key: string | null;
  is_public: boolean;
  created_at: string;
  updated_at: string;
}

export interface Monitor {
  id: string;
  status_page_id: string;
  owner_id: string;
  name: string;
  url: string;
  method: 'GET' | 'HEAD';
  group_name: string;
  expected_status: number;
  expected_keyword: string | null;
  keyword_mode: KeywordMode;
  timeout_ms: number;
  failure_threshold: number;
  is_active: boolean;
  show_on_status_page: boolean;
  current_status: MonitorStatus;
  last_status_code: number | null;
  last_latency_ms: number | null;
  last_checked_at: string | null;
  consecutive_failures: number;
  created_at: string;
  updated_at: string;
}

export interface Heartbeat {
  id: number;
  monitor_id?: string;
  status_page_id?: string;
  is_up: boolean;
  status_code: number | null;
  latency_ms: number;
  error_message: string | null;
  checked_at: string;
}

export interface IncidentUpdate {
  id: string;
  incident_id?: string;
  status_page_id?: string;
  status: IncidentStatus;
  message: string;
  created_at: string;
}

export interface Incident {
  id: string;
  status_page_id: string;
  monitor_id: string | null;
  owner_id?: string;
  title: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  auto_opened: boolean;
  started_at: string;
  resolved_at: string | null;
  created_at?: string;
  updated_at?: string;
  updates?: IncidentUpdate[];
}

export interface AlertWebhook {
  id: string;
  status_page_id: string;
  owner_id: string;
  name: string;
  target_url: string;
  secret_header: string | null;
  is_active: boolean;
  last_triggered_at: string | null;
  last_status_code: number | null;
  created_at: string;
}

export interface PublicMonitorProjection {
  id: string;
  name: string;
  group_name: string;
  url: string;
  method: 'GET' | 'HEAD';
  has_keyword_check?: boolean;
  is_active: boolean;
  current_status: MonitorStatus;
  last_status_code: number | null;
  last_latency_ms: number | null;
  last_checked_at: string | null;
  uptime_pct: number;
  avg_latency_ms: number;
  heartbeats: Heartbeat[];
}

export interface PublicStatusPagePayload {
  page: {
    id: string;
    name: string;
    slug: string;
    description: string;
    brand_color: string;
    logo_url: string | null;
    updated_at: string;
  };
  monitors: PublicMonitorProjection[];
  incidents: Incident[];
}

export interface PublicPageSummary {
  slug: string;
  name: string;
  description: string;
  brand_color: string;
  logo_url: string | null;
  monitor_count: number;
  down_count: number;
}

export function computeUptimePct(heartbeats: Heartbeat[]): number {
  if (!heartbeats.length) return 100;
  const up = heartbeats.filter((h) => h.is_up).length;
  return Math.round((up / heartbeats.length) * 10000) / 100;
}

export function computeAvgLatency(heartbeats: Heartbeat[]): number {
  const up = heartbeats.filter((h) => h.is_up && h.latency_ms > 0);
  if (!up.length) return 0;
  return Math.round(up.reduce((acc, h) => acc + h.latency_ms, 0) / up.length);
}
