// Persistence layer with two interchangeable backends:
//   • Postgres via Supabase (production; schema in supabase/migrations, RLS on)
//   • JSON file store in .data/ (local dev + tests; no Supabase env required)
// Both implement the same Store contract, so no feature is faked locally —
// the same code paths run against either backend.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { writableDir } from './runtime';
import crypto from 'node:crypto';
import type {
  Project,
  Scan,
  DiscoveredPage,
  CaptureTask,
  Screenshot,
  PageSection,
  DesignProfile,
  Recommendation,
  Audit,
  DesignVariation,
  DesignOperation,
  AiMessage,
  UsageEvent,
  ExportRecord,
  SavedAsset,
  AuditLog,
  JobRecord,
  ProviderKeyRecord,
  UserPreferences,
} from './types';

export interface Conversation {
  id: string;
  projectId: string;
  ownerId: string;
  createdAt: string;
}
export interface HtmlSnapshot {
  id: string;
  pageId: string;
  html: string;
  createdAt: string;
}

export function uid(): string {
  return crypto.randomUUID();
}
export function nowIso(): string {
  return new Date().toISOString();
}

export interface Store {
  readonly backend: 'postgres' | 'file';
  // projects
  listProjects(ownerId: string): Promise<Project[]>;
  getProject(id: string, ownerId: string): Promise<Project | null>;
  createProject(p: Project): Promise<Project>;
  updateProject(p: Project): Promise<void>;
  deleteProject(id: string, ownerId: string): Promise<void>;
  // scans
  createScan(s: Scan): Promise<Scan>;
  getScan(id: string, ownerId: string): Promise<Scan | null>;
  updateScan(s: Scan): Promise<void>;
  listScans(projectId: string, ownerId: string): Promise<Scan[]>;
  // pages
  addPage(p: DiscoveredPage): Promise<DiscoveredPage>;
  updatePage(p: DiscoveredPage): Promise<void>;
  listPages(scanId: string): Promise<DiscoveredPage[]>;
  getPage(id: string): Promise<DiscoveredPage | null>;
  // capture tasks
  addTask(t: CaptureTask): Promise<CaptureTask>;
  updateTask(t: CaptureTask): Promise<void>;
  listTasks(scanId: string): Promise<CaptureTask[]>;
  // screenshots
  addScreenshot(s: Screenshot): Promise<Screenshot>;
  getScreenshot(id: string): Promise<Screenshot | null>;
  listScreenshots(scanId: string): Promise<Screenshot[]>;
  updateScreenshot(s: Screenshot): Promise<void>;
  deleteScreenshot(id: string): Promise<void>;
  expiredScreenshots(now: string): Promise<Screenshot[]>;
  // sections + profiles + html
  addSections(sections: PageSection[]): Promise<void>;
  listSections(pageId: string): Promise<PageSection[]>;
  saveProfile(p: DesignProfile): Promise<void>;
  getProfile(pageId: string): Promise<DesignProfile | null>;
  saveHtmlSnapshot(pageId: string, html: string): Promise<void>;
  getHtmlSnapshot(pageId: string): Promise<string | null>;
  // audits + recommendations
  createAudit(a: Audit): Promise<Audit>;
  updateAudit(a: Audit): Promise<void>;
  listAudits(projectId: string): Promise<Audit[]>;
  getAudit(id: string): Promise<Audit | null>;
  addRecommendations(recs: Recommendation[]): Promise<void>;
  listRecommendations(auditId: string): Promise<Recommendation[]>;
  listProjectRecommendations(projectId: string): Promise<Recommendation[]>;
  updateRecommendation(r: Recommendation): Promise<void>;
  // variations + operations
  createVariation(v: DesignVariation): Promise<DesignVariation>;
  updateVariation(v: DesignVariation): Promise<void>;
  listVariations(projectId: string): Promise<DesignVariation[]>;
  getVariation(id: string): Promise<DesignVariation | null>;
  deleteVariation(id: string): Promise<void>;
  addOperation(o: DesignOperation): Promise<DesignOperation>;
  listOperations(variationId: string): Promise<DesignOperation[]>;
  deleteOperationsAfter(variationId: string, order: number): Promise<void>;
  // conversations
  ensureConversation(projectId: string, ownerId: string): Promise<string>;
  getConversation(id: string, ownerId: string): Promise<Conversation | null>;
  addMessage(m: AiMessage): Promise<void>;
  listMessages(conversationId: string): Promise<AiMessage[]>;
  // usage / exports / assets / logs / jobs
  addUsage(u: UsageEvent): Promise<void>;
  listUsage(ownerId: string): Promise<UsageEvent[]>;
  sumUsageUnits(ownerId: string, sinceIso: string): Promise<number>;
  listStaleProcessingJobs(cutoffIso: string, limit: number): Promise<JobRecord[]>;
  addExport(e: ExportRecord): Promise<ExportRecord>;
  getExport(id: string): Promise<ExportRecord | null>;
  listExports(projectId: string): Promise<ExportRecord[]>;
  updateExport(e: ExportRecord): Promise<void>;
  addAsset(a: SavedAsset): Promise<SavedAsset>;
  listAssets(projectId: string): Promise<SavedAsset[]>;
  deleteAsset(id: string): Promise<void>;
  addAuditLog(l: AuditLog): Promise<void>;
  addJob(j: JobRecord): Promise<JobRecord>;
  updateJob(j: JobRecord): Promise<void>;
  getJob(id: string): Promise<JobRecord | null>;
  findJobByIdempotencyKey(key: string): Promise<JobRecord | null>;
  listJobs(scanId: string): Promise<JobRecord[]>;
  listQueuedJobs(limit: number): Promise<JobRecord[]>;
  // byok provider keys
  listProviderKeys(ownerId: string): Promise<ProviderKeyRecord[]>;
  saveProviderKey(k: ProviderKeyRecord): Promise<void>;
  deleteProviderKey(id: string, ownerId: string): Promise<boolean>;
  // per-user engine preferences
  getUserPreferences(ownerId: string): Promise<UserPreferences | null>;
  saveUserPreferences(p: UserPreferences): Promise<void>;
}

// ==========================================================================
// Postgres (Supabase) backend
// ==========================================================================
interface TableSpec {
  table: string;
  json: string[];
  renames?: Record<string, string>;
}

const TABLES = {
  projects: { table: 'projects', json: [] },
  scans: { table: 'scans', json: ['config', 'progress', 'notes'], renames: { config: 'configuration' } },
  pages: { table: 'discovered_pages', json: [] },
  tasks: { table: 'capture_tasks', json: [] },
  screenshots: { table: 'screenshots', json: ['metadata'] },
  sections: { table: 'page_sections', json: ['boundingBox', 'metadata'] },
  profiles: { table: 'design_profiles', json: ['typography', 'colors', 'spacing', 'layout', 'accessibility', 'designTokens'] },
  audits: { table: 'audits', json: [] },
  recommendations: { table: 'recommendations', json: ['affectedDevices'] },
  variations: { table: 'design_variations', json: ['designTokens'] },
  operations: { table: 'design_operations', json: ['operationPayload'] },
  conversations: { table: 'ai_conversations', json: [] },
  messages: { table: 'ai_messages', json: ['metadata'] },
  usage: { table: 'usage_events', json: [] },
  exports: { table: 'exports', json: ['options'] },
  assets: { table: 'saved_assets', json: ['metadata'] },
  auditLogs: { table: 'audit_logs', json: ['metadata'] },
  jobs: { table: 'jobs', json: ['payload'] },
  htmlSnapshots: { table: 'html_snapshots', json: [] },
  providerKeys: { table: 'provider_keys', json: ['capabilities'] },
  userPreferences: { table: 'user_preferences', json: [] },
} satisfies Record<string, TableSpec>;

type EntityKey = keyof typeof TABLES;

function snake(key: string): string {
  return key.replace(/([A-Z])/g, (_m, c: string) => `_${c.toLowerCase()}`);
}
function camel(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
}

function supabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * One client per credential pair, reused for the lifetime of the process.
 * `createClient` is cheap but not free: it builds fetch wrappers and (for the
 * auth namespace) timers, and the Postgres adapter calls this on *every* query,
 * so a 40-page scan would otherwise construct hundreds of throwaway clients.
 * Keyed by URL + key so a test that swaps credentials gets a fresh client.
 */
async function buildClient() {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
type PgClient = Awaited<ReturnType<typeof buildClient>>;
const clientCache = new Map<string, PgClient>();

async function pgClient(): Promise<PgClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const cacheKey = `${url}|${key.slice(0, 12)}`;
  const cached = clientCache.get(cacheKey);
  if (cached) return cached;
  const client = await buildClient();
  clientCache.set(cacheKey, client);
  return client;
}

function toRow(spec: TableSpec, entity: Record<string, unknown>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(entity)) {
    if (v === undefined) continue;
    const col = spec.renames?.[k] ?? snake(k);
    row[col] = spec.json.includes(k) ? JSON.stringify(v ?? null) : v;
  }
  return row;
}

function fromRow<T>(spec: TableSpec, row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  const inverseRenames = Object.fromEntries(Object.entries(spec.renames || {}).map(([k, v]) => [v, k]));
  for (const [col, v] of Object.entries(row)) {
    const key = inverseRenames[col] ?? camel(col);
    if (spec.json.includes(key) && typeof v === 'string') {
      try {
        out[key] = JSON.parse(v);
      } catch {
        out[key] = v;
      }
    } else if (spec.json.includes(key) && typeof v === 'object') {
      out[key] = v; // driver already parsed jsonb
    } else {
      out[key] = v;
    }
  }
  return out as T;
}

function postgresStore(): Store {
  type Row = Record<string, unknown>;
  async function select<T>(
    key: EntityKey,
    filters: Record<string, unknown> = {},
    opts: { order?: string; limit?: number } = {},
  ): Promise<T[]> {
    const client = await pgClient();
    const spec = TABLES[key];
    let q = client.from(spec.table).select('*');
    for (const [f, v] of Object.entries(filters)) q = q.eq(snake(f), v as never);
    if (opts.order) q = q.order(snake(opts.order), { ascending: false });
    if (opts.limit) q = q.limit(opts.limit);
    const { data, error } = await q;
    if (error) throw new Error(`${spec.table} select failed: ${error.message}`);
    return ((data || []) as Row[]).map((r) => fromRow<T>(spec, r));
  }
  async function selectOne<T>(key: EntityKey, filters: Record<string, unknown>): Promise<T | null> {
    const rows = await select<T>(key, filters, { limit: 1 });
    return rows[0] ?? null;
  }
  async function insert<T>(key: EntityKey, entity: T): Promise<T> {
    const client = await pgClient();
    const spec = TABLES[key];
    const { data, error } = await client
      .from(spec.table)
      .insert(toRow(spec, entity as unknown as Row))
      .select('*')
      .single();
    if (error) throw new Error(`${spec.table} insert failed: ${error.message}`);
    return fromRow<T>(spec, data as unknown as Row);
  }
  async function upsert<T>(key: EntityKey, entity: T, conflict = 'id'): Promise<T> {
    const client = await pgClient();
    const spec = TABLES[key];
    const { data, error } = await client
      .from(spec.table)
      .upsert(toRow(spec, entity as unknown as Row), { onConflict: conflict })
      .select('*')
      .single();
    if (error) throw new Error(`${spec.table} upsert failed: ${error.message}`);
    return fromRow<T>(spec, data as unknown as Row);
  }
  async function update(key: EntityKey, id: string, entity: unknown): Promise<void> {
    const client = await pgClient();
    const spec = TABLES[key];
    const row = toRow(spec, entity as Row);
    delete row.id;
    const { error } = await client.from(spec.table).update(row).eq('id', id);
    if (error) throw new Error(`${spec.table} update failed: ${error.message}`);
  }
  async function remove(key: EntityKey, id: string): Promise<void> {
    const client = await pgClient();
    const spec = TABLES[key];
    const { error } = await client.from(spec.table).delete().eq('id', id);
    if (error) throw new Error(`${spec.table} delete failed: ${error.message}`);
  }

  return {
    backend: 'postgres',
    async listProjects(ownerId) {
      return select<Project>('projects', { ownerId }, { order: 'updatedAt' });
    },
    async getProject(id, ownerId) {
      return selectOne<Project>('projects', { id, ownerId });
    },
    async createProject(p) {
      return insert('projects', p);
    },
    async updateProject(p) {
      return update('projects', p.id, p as unknown as Row);
    },
    async deleteProject(id, ownerId) {
      const project = await selectOne<Project>('projects', { id, ownerId });
      if (!project) return;
      const client = await pgClient();
      const { error } = await client.from('projects').delete().eq('id', id).eq('owner_id', ownerId);
      if (error) throw new Error(`project delete failed: ${error.message}`);
    },
    async createScan(s) {
      return insert('scans', s);
    },
    async getScan(id, ownerId) {
      return selectOne<Scan>('scans', { id, ownerId });
    },
    async updateScan(s) {
      return update('scans', s.id, s as unknown as Row);
    },
    async listScans(projectId, ownerId) {
      return select<Scan>('scans', { projectId, ownerId }, { order: 'createdAt' });
    },
    async addPage(p) {
      return insert('pages', p);
    },
    async updatePage(p) {
      return update('pages', p.id, p as unknown as Row);
    },
    async listPages(scanId) {
      return select<DiscoveredPage>('pages', { scanId });
    },
    async getPage(id) {
      return selectOne<DiscoveredPage>('pages', { id });
    },
    async addTask(t) {
      return insert('tasks', t);
    },
    async updateTask(t) {
      return update('tasks', t.id, t as unknown as Row);
    },
    async listTasks(scanId) {
      return select<CaptureTask>('tasks', { scanId });
    },
    async addScreenshot(s) {
      return insert('screenshots', s);
    },
    async getScreenshot(id) {
      return selectOne<Screenshot>('screenshots', { id });
    },
    async listScreenshots(scanId) {
      return select<Screenshot>('screenshots', { scanId });
    },
    async updateScreenshot(s) {
      return update('screenshots', s.id, s as unknown as Row);
    },
    async deleteScreenshot(id) {
      return remove('screenshots', id);
    },
    async expiredScreenshots(now) {
      const client = await pgClient();
      const { data, error } = await client.from('screenshots').select('*').eq('temporary', true).eq('saved', false).lt('expires_at', now);
      if (error) throw new Error(`expired screenshots query failed: ${error.message}`);
      return ((data || []) as Row[]).map((r) => fromRow<Screenshot>(TABLES.screenshots, r));
    },
    async addSections(sections) {
      const client = await pgClient();
      const rows = sections.map((s) => toRow(TABLES.sections, s as unknown as Row));
      const { error } = await client.from('page_sections').insert(rows);
      if (error) throw new Error(`page_sections insert failed: ${error.message}`);
    },
    async listSections(pageId) {
      return select<PageSection>('sections', { pageId });
    },
    async saveProfile(p) {
      await upsert('profiles', p, 'page_id');
    },
    async getProfile(pageId) {
      return selectOne<DesignProfile>('profiles', { pageId });
    },
    async saveHtmlSnapshot(pageId, html) {
      const existing = await selectOne<HtmlSnapshot>('htmlSnapshots', { pageId });
      const rec: HtmlSnapshot = { id: existing?.id ?? uid(), pageId, html, createdAt: nowIso() };
      await upsert('htmlSnapshots', rec);
    },
    async getHtmlSnapshot(pageId) {
      return (await selectOne<HtmlSnapshot>('htmlSnapshots', { pageId }))?.html ?? null;
    },
    async createAudit(a) {
      return insert('audits', a);
    },
    async updateAudit(a) {
      return update('audits', a.id, a as unknown as Row);
    },
    async listAudits(projectId) {
      return select<Audit>('audits', { projectId }, { order: 'createdAt' });
    },
    async getAudit(id) {
      return selectOne<Audit>('audits', { id });
    },
    async addRecommendations(recs) {
      const client = await pgClient();
      const { error } = await client.from('recommendations').insert(recs.map((r) => toRow(TABLES.recommendations, r as unknown as Row)));
      if (error) throw new Error(`recommendations insert failed: ${error.message}`);
    },
    async listRecommendations(auditId) {
      return select<Recommendation>('recommendations', { auditId });
    },
    async listProjectRecommendations(projectId) {
      const audits = await select<Audit>('audits', { projectId });
      const client = await pgClient();
      if (!audits.length) return [];
      const { data, error } = await client
        .from('recommendations')
        .select('*')
        .in(
          'audit_id',
          audits.map((a) => a.id),
        );
      if (error) throw new Error(`recommendations select failed: ${error.message}`);
      return ((data || []) as Row[]).map((r) => fromRow<Recommendation>(TABLES.recommendations, r));
    },
    async updateRecommendation(r) {
      return update('recommendations', r.id, r as unknown as Row);
    },
    async createVariation(v) {
      return insert('variations', v);
    },
    async updateVariation(v) {
      return update('variations', v.id, v as unknown as Row);
    },
    async listVariations(projectId) {
      return select<DesignVariation>('variations', { projectId }, { order: 'createdAt' });
    },
    async getVariation(id) {
      return selectOne<DesignVariation>('variations', { id });
    },
    async deleteVariation(id) {
      return remove('variations', id);
    },
    async addOperation(o) {
      return insert('operations', o);
    },
    async listOperations(variationId) {
      const client = await pgClient();
      const { data, error } = await client
        .from('design_operations')
        .select('*')
        .eq('variation_id', variationId)
        .order('operation_order', { ascending: true });
      if (error) throw new Error(`design_operations select failed: ${error.message}`);
      return ((data || []) as Row[]).map((r) => fromRow<DesignOperation>(TABLES.operations, r));
    },
    async deleteOperationsAfter(variationId, order) {
      const client = await pgClient();
      const { error } = await client.from('design_operations').delete().eq('variation_id', variationId).gt('operation_order', order);
      if (error) throw new Error(`design_operations delete failed: ${error.message}`);
    },
    async ensureConversation(projectId, ownerId) {
      const existing = await selectOne<Conversation>('conversations', { projectId, ownerId });
      if (existing) return existing.id;
      const created = await insert('conversations', { id: uid(), projectId, ownerId, createdAt: nowIso() } as Conversation);
      return created.id;
    },
    async getConversation(id, ownerId) {
      return selectOne<Conversation>('conversations', { id, ownerId });
    },
    async addMessage(m) {
      await insert('messages', m);
    },
    async listMessages(conversationId) {
      const client = await pgClient();
      const { data, error } = await client
        .from('ai_messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: true });
      if (error) throw new Error(`ai_messages select failed: ${error.message}`);
      return ((data || []) as Row[]).map((r) => fromRow<AiMessage>(TABLES.messages, r));
    },
    async addUsage(u) {
      await insert('usage', u);
    },
    async listUsage(ownerId) {
      return select<UsageEvent>('usage', { ownerId }, { order: 'createdAt', limit: 500 });
    },
    async sumUsageUnits(ownerId, sinceIso) {
      // Summed in the application rather than an RPC so the policy stays in one
      // place; usage_events is indexed for this owner+time shape.
      const rows = await select<UsageEvent>('usage', { ownerId }, { order: 'createdAt', limit: 5000 });
      return rows.filter((r) => r.createdAt >= sinceIso).reduce((sum, r) => sum + (r.units || 0), 0);
    },
    async listStaleProcessingJobs(cutoffIso, limit) {
      const client = await pgClient();
      const { data, error } = await client
        .from('jobs')
        .select('*')
        .eq('status', 'processing')
        .lt('updatedAt', cutoffIso)
        .order('updatedAt', { ascending: true })
        .limit(limit);
      if (error) throw new Error(`jobs stale select failed: ${error.message}`);
      return ((data || []) as Row[]).map((r) => fromRow<JobRecord>(TABLES.jobs, r));
    },
    async addExport(e) {
      return insert('exports', e);
    },
    async getExport(id) {
      return selectOne<ExportRecord>('exports', { id });
    },
    async listExports(projectId) {
      return select<ExportRecord>('exports', { projectId }, { order: 'createdAt' });
    },
    async updateExport(e) {
      return update('exports', e.id, e as unknown as Row);
    },
    async addAsset(a) {
      return insert('assets', a);
    },
    async listAssets(projectId) {
      return select<SavedAsset>('assets', { projectId }, { order: 'createdAt' });
    },
    async deleteAsset(id) {
      return remove('assets', id);
    },
    async addAuditLog(l) {
      await insert('auditLogs', l);
    },
    async addJob(j) {
      return insert('jobs', j);
    },
    async updateJob(j) {
      return update('jobs', j.id, j as unknown as Row);
    },
    async getJob(id) {
      return selectOne<JobRecord>('jobs', { id });
    },
    async findJobByIdempotencyKey(key) {
      return selectOne<JobRecord>('jobs', { idempotencyKey: key });
    },
    async listJobs(scanId) {
      return select<JobRecord>('jobs', { scanId });
    },
    async listQueuedJobs(limit) {
      const client = await pgClient();
      const { data, error } = await client
        .from('jobs')
        .select('*')
        .eq('status', 'queued')
        .order('priority', { ascending: true })
        .limit(limit);
      if (error) throw new Error(`jobs select failed: ${error.message}`);
      return ((data || []) as Row[]).map((r) => fromRow<JobRecord>(TABLES.jobs, r));
    },
    async listProviderKeys(ownerId) {
      return select<ProviderKeyRecord>('providerKeys', { ownerId });
    },
    async saveProviderKey(k) {
      // One key per (owner, provider, base URL): re-saving replaces the stored
      // ciphertext and bumps updated_at.
      await upsert('providerKeys', k, 'owner_id,provider,base_url');
    },
    async deleteProviderKey(id, ownerId) {
      const client = await pgClient();
      const { data, error } = await client.from('provider_keys').delete().match({ id, owner_id: ownerId }).select('id');
      if (error) throw new Error(`provider_keys delete failed: ${error.message}`);
      return (data || []).length > 0;
    },
    async getUserPreferences(ownerId) {
      return selectOne<UserPreferences>('userPreferences', { ownerId });
    },
    async saveUserPreferences(p) {
      await upsert('userPreferences', p, 'owner_id');
    },
  };
}

// ==========================================================================
// Local file backend (development / tests)
// ==========================================================================
interface DbShape {
  projects: Project[];
  scans: Scan[];
  pages: DiscoveredPage[];
  tasks: CaptureTask[];
  screenshots: Screenshot[];
  sections: PageSection[];
  profiles: DesignProfile[];
  audits: Audit[];
  recommendations: Recommendation[];
  variations: DesignVariation[];
  operations: DesignOperation[];
  messages: AiMessage[];
  usage: UsageEvent[];
  exports: ExportRecord[];
  assets: SavedAsset[];
  auditLogs: AuditLog[];
  jobs: JobRecord[];
  conversations: Conversation[];
  htmlSnapshots: HtmlSnapshot[];
  providerKeys: ProviderKeyRecord[];
  userPreferences: UserPreferences[];
}

/**
 * A fresh, empty database shape.
 * This must be a factory, not a shared constant: a shallow copy of a constant
 * would hand every cache the *same* array instances, so rows written to one
 * data file (or before a resetStore()) would resurface in another.
 */
function emptyDb(): DbShape {
  return {
    projects: [],
    scans: [],
    pages: [],
    tasks: [],
    screenshots: [],
    sections: [],
    profiles: [],
    audits: [],
    recommendations: [],
    variations: [],
    operations: [],
    messages: [],
    usage: [],
    exports: [],
    assets: [],
    auditLogs: [],
    jobs: [],
    conversations: [],
    htmlSnapshots: [],
    providerKeys: [],
    userPreferences: [],
  };
}

function dataFile(): string {
  // writableDir() is /tmp/veyra on a serverless host, where process.cwd() is
  // read-only; .data/ everywhere else. Ephemeral by nature there — see
  // runtime.ts and the warning on /api/health.
  return process.env.VEYRA_DATA_FILE || path.join(writableDir(), 'veyra.json');
}

let cache: DbShape | null = null;
let writeChain: Promise<void> = Promise.resolve();

async function loadLocal(): Promise<DbShape> {
  if (cache) return cache;
  try {
    // VEYRA_DATA_FILE is a runtime path, so Turbopack cannot scope it; the
    // opt-out prevents the whole project from being traced into the output.
    const raw = await fs.readFile(/* turbopackIgnore: true */ dataFile(), 'utf8');
    cache = { ...emptyDb(), ...(JSON.parse(raw) as Partial<DbShape>) };
  } catch {
    cache = emptyDb();
  }
  return cache;
}

async function saveLocal(db: DbShape): Promise<void> {
  writeChain = writeChain
    .then(async () => {
      await fs.mkdir(path.dirname(dataFile()), { recursive: true });
      const tmp = `${dataFile()}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(db));
      await fs.rename(tmp, dataFile());
    })
    .catch(() => undefined);
  return writeChain;
}

async function mutate<T>(fn: (db: DbShape) => T): Promise<T> {
  const db = await loadLocal();
  const out = fn(db);
  await saveLocal(db);
  return out;
}

function replace<T extends { id: string }>(list: T[], item: T): void {
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) list[i] = item;
  else list.push(item);
}

function snapshot<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}

/**
 * The file store keeps one in-memory array per table. Handing those records out
 * by reference (or accepting callers' objects into them) lets one caller mutate
 * state another is still reading — an asynchronously running job could rewrite
 * the very snapshot a request handler returned. `isolated` deep-clones every
 * argument on the way in and every result on the way out, so each record is an
 * independent snapshot, the guarantee Postgres already gives us.
 */
function isolated<S extends object>(store: S): S {
  return new Proxy(store, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      const fn = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => Promise.resolve(fn.apply(target, args.map(snapshot))).then(snapshot);
    },
  }) as S;
}

function fileStore(): Store {
  return {
    backend: 'file',
    async listProjects(ownerId) {
      const db = await loadLocal();
      return db.projects.filter((p) => p.ownerId === ownerId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async getProject(id, ownerId) {
      const db = await loadLocal();
      return db.projects.find((p) => p.id === id && p.ownerId === ownerId) ?? null;
    },
    async createProject(p) {
      return mutate((db) => {
        db.projects.push(p);
        return p;
      });
    },
    async updateProject(p) {
      await mutate((db) => replace(db.projects, p));
    },
    async deleteProject(id, ownerId) {
      await mutate((db) => {
        const project = db.projects.find((p) => p.id === id && p.ownerId === ownerId);
        if (!project) return;
        db.projects = db.projects.filter((p) => p.id !== id);
        const scanIds = new Set(db.scans.filter((s) => s.projectId === id).map((s) => s.id));
        const pageIds = new Set(db.pages.filter((p) => scanIds.has(p.scanId)).map((p) => p.id));
        db.scans = db.scans.filter((s) => s.projectId !== id);
        db.pages = db.pages.filter((p) => !scanIds.has(p.scanId));
        db.tasks = db.tasks.filter((t) => !scanIds.has(t.scanId));
        db.screenshots = db.screenshots.filter((s) => !scanIds.has(s.scanId));
        db.sections = db.sections.filter((s) => !pageIds.has(s.pageId));
        db.profiles = db.profiles.filter((p) => !pageIds.has(p.pageId));
        db.htmlSnapshots = db.htmlSnapshots.filter((h) => !pageIds.has(h.pageId));
        db.audits = db.audits.filter((a) => a.projectId !== id);
        const auditIds = new Set(db.audits.map((a) => a.id));
        db.recommendations = db.recommendations.filter((r) => auditIds.has(r.auditId));
        db.variations = db.variations.filter((v) => v.projectId !== id);
        const variationIds = new Set(db.variations.map((v) => v.id));
        db.operations = db.operations.filter((o) => variationIds.has(o.variationId));
        db.exports = db.exports.filter((e) => e.projectId !== id);
        db.assets = db.assets.filter((a) => a.projectId !== id);
        db.jobs = db.jobs.filter((j) => j.projectId !== id);
      });
    },
    async createScan(s) {
      return mutate((db) => {
        db.scans.push(s);
        return s;
      });
    },
    async getScan(id, ownerId) {
      const db = await loadLocal();
      return db.scans.find((s) => s.id === id && s.ownerId === ownerId) ?? null;
    },
    async updateScan(s) {
      await mutate((db) => replace(db.scans, s));
    },
    async listScans(projectId, ownerId) {
      const db = await loadLocal();
      return db.scans
        .filter((s) => s.projectId === projectId && s.ownerId === ownerId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async addPage(p) {
      return mutate((db) => {
        db.pages.push(p);
        return p;
      });
    },
    async updatePage(p) {
      await mutate((db) => replace(db.pages, p));
    },
    async listPages(scanId) {
      const db = await loadLocal();
      return db.pages.filter((p) => p.scanId === scanId);
    },
    async getPage(id) {
      const db = await loadLocal();
      return db.pages.find((p) => p.id === id) ?? null;
    },
    async addTask(t) {
      return mutate((db) => {
        db.tasks.push(t);
        return t;
      });
    },
    async updateTask(t) {
      await mutate((db) => replace(db.tasks, t));
    },
    async listTasks(scanId) {
      const db = await loadLocal();
      return db.tasks.filter((t) => t.scanId === scanId);
    },
    async addScreenshot(s) {
      return mutate((db) => {
        db.screenshots.push(s);
        return s;
      });
    },
    async getScreenshot(id) {
      const db = await loadLocal();
      return db.screenshots.find((s) => s.id === id) ?? null;
    },
    async listScreenshots(scanId) {
      const db = await loadLocal();
      return db.screenshots.filter((s) => s.scanId === scanId);
    },
    async updateScreenshot(s) {
      await mutate((db) => replace(db.screenshots, s));
    },
    async deleteScreenshot(id) {
      await mutate((db) => {
        db.screenshots = db.screenshots.filter((s) => s.id !== id);
      });
    },
    async expiredScreenshots(now) {
      const db = await loadLocal();
      return db.screenshots.filter((s) => s.temporary && !s.saved && s.expiresAt && s.expiresAt < now);
    },
    async addSections(sections) {
      await mutate((db) => {
        db.sections.push(...sections);
      });
    },
    async listSections(pageId) {
      const db = await loadLocal();
      return db.sections.filter((s) => s.pageId === pageId);
    },
    async saveProfile(p) {
      await mutate((db) => {
        const i = db.profiles.findIndex((x) => x.pageId === p.pageId);
        if (i >= 0) db.profiles[i] = p;
        else db.profiles.push(p);
      });
    },
    async getProfile(pageId) {
      const db = await loadLocal();
      return db.profiles.find((p) => p.pageId === pageId) ?? null;
    },
    async saveHtmlSnapshot(pageId, html) {
      await mutate((db) => {
        const i = db.htmlSnapshots.findIndex((x) => x.pageId === pageId);
        const rec: HtmlSnapshot = { id: i >= 0 ? db.htmlSnapshots[i].id : uid(), pageId, html, createdAt: nowIso() };
        if (i >= 0) db.htmlSnapshots[i] = rec;
        else db.htmlSnapshots.push(rec);
      });
    },
    async getHtmlSnapshot(pageId) {
      const db = await loadLocal();
      return db.htmlSnapshots.find((h) => h.pageId === pageId)?.html ?? null;
    },
    async createAudit(a) {
      return mutate((db) => {
        db.audits.push(a);
        return a;
      });
    },
    async updateAudit(a) {
      await mutate((db) => replace(db.audits, a));
    },
    async listAudits(projectId) {
      const db = await loadLocal();
      return db.audits.filter((a) => a.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getAudit(id) {
      const db = await loadLocal();
      return db.audits.find((a) => a.id === id) ?? null;
    },
    async addRecommendations(recs) {
      await mutate((db) => {
        db.recommendations.push(...recs);
      });
    },
    async listRecommendations(auditId) {
      const db = await loadLocal();
      return db.recommendations.filter((r) => r.auditId === auditId);
    },
    async listProjectRecommendations(projectId) {
      const db = await loadLocal();
      const auditIds = new Set(db.audits.filter((a) => a.projectId === projectId).map((a) => a.id));
      return db.recommendations.filter((r) => auditIds.has(r.auditId));
    },
    async updateRecommendation(r) {
      await mutate((db) => replace(db.recommendations, r));
    },
    async createVariation(v) {
      return mutate((db) => {
        db.variations.push(v);
        return v;
      });
    },
    async updateVariation(v) {
      await mutate((db) => replace(db.variations, v));
    },
    async listVariations(projectId) {
      const db = await loadLocal();
      return db.variations.filter((v) => v.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getVariation(id) {
      const db = await loadLocal();
      return db.variations.find((v) => v.id === id) ?? null;
    },
    async deleteVariation(id) {
      await mutate((db) => {
        db.variations = db.variations.filter((v) => v.id !== id);
        db.operations = db.operations.filter((o) => o.variationId !== id);
      });
    },
    async addOperation(o) {
      return mutate((db) => {
        db.operations.push(o);
        return o;
      });
    },
    async listOperations(variationId) {
      const db = await loadLocal();
      return db.operations.filter((o) => o.variationId === variationId).sort((a, b) => a.operationOrder - b.operationOrder);
    },
    async deleteOperationsAfter(variationId, order) {
      await mutate((db) => {
        db.operations = db.operations.filter((o) => !(o.variationId === variationId && o.operationOrder > order));
      });
    },
    async ensureConversation(projectId, ownerId) {
      const db = await loadLocal();
      const existing = db.conversations.find((c) => c.projectId === projectId && c.ownerId === ownerId);
      if (existing) return existing.id;
      const created: Conversation = { id: uid(), projectId, ownerId, createdAt: nowIso() };
      await mutate((d) => {
        d.conversations.push(created);
      });
      return created.id;
    },
    async getConversation(id, ownerId) {
      const db = await loadLocal();
      return db.conversations.find((c) => c.id === id && c.ownerId === ownerId) ?? null;
    },
    async addMessage(m) {
      await mutate((db) => {
        db.messages.push(m);
      });
    },
    async listMessages(conversationId) {
      const db = await loadLocal();
      return db.messages.filter((m) => m.conversationId === conversationId);
    },
    async addUsage(u) {
      await mutate((db) => {
        db.usage.push(u);
      });
    },
    async listUsage(ownerId) {
      const db = await loadLocal();
      return db.usage
        .filter((u) => u.ownerId === ownerId)
        .slice(-500)
        .reverse();
    },
    async addExport(e) {
      return mutate((db) => {
        db.exports.push(e);
        return e;
      });
    },
    async getExport(id) {
      const db = await loadLocal();
      return db.exports.find((e) => e.id === id) ?? null;
    },
    async listExports(projectId) {
      const db = await loadLocal();
      return db.exports.filter((e) => e.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async updateExport(e) {
      await mutate((db) => replace(db.exports, e));
    },
    async addAsset(a) {
      return mutate((db) => {
        db.assets.push(a);
        return a;
      });
    },
    async listAssets(projectId) {
      const db = await loadLocal();
      return db.assets.filter((a) => a.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async deleteAsset(id) {
      await mutate((db) => {
        db.assets = db.assets.filter((a) => a.id !== id);
      });
    },
    async addAuditLog(l) {
      await mutate((db) => {
        db.auditLogs.push(l);
      });
    },
    async addJob(j) {
      return mutate((db) => {
        db.jobs.push(j);
        return j;
      });
    },
    async updateJob(j) {
      await mutate((db) => replace(db.jobs, j));
    },
    async getJob(id) {
      const db = await loadLocal();
      return db.jobs.find((j) => j.id === id) ?? null;
    },
    async findJobByIdempotencyKey(key) {
      const db = await loadLocal();
      return db.jobs.find((j) => j.idempotencyKey === key) ?? null;
    },
    async listJobs(scanId) {
      const db = await loadLocal();
      return db.jobs.filter((j) => j.scanId === scanId);
    },
    async listQueuedJobs(limit) {
      const db = await loadLocal();
      return db.jobs
        .filter((j) => j.status === 'queued')
        .sort((a, b) => a.priority - b.priority)
        .slice(0, limit);
    },
    async listProviderKeys(ownerId) {
      const db = await loadLocal();
      return db.providerKeys.filter((k) => k.ownerId === ownerId);
    },
    async saveProviderKey(k) {
      await mutate((db) => {
        const i = db.providerKeys.findIndex((x) => x.ownerId === k.ownerId && x.provider === k.provider && x.baseUrl === k.baseUrl);
        if (i >= 0) db.providerKeys[i] = k;
        else db.providerKeys.push(k);
      });
    },
    async deleteProviderKey(id, ownerId) {
      return mutate((db) => {
        const before = db.providerKeys.length;
        db.providerKeys = db.providerKeys.filter((k) => !(k.id === id && k.ownerId === ownerId));
        return db.providerKeys.length < before;
      });
    },
    async getUserPreferences(ownerId) {
      const db = await loadLocal();
      return db.userPreferences.find((p) => p.ownerId === ownerId) ?? null;
    },
    async saveUserPreferences(p) {
      await mutate((db) => {
        const i = db.userPreferences.findIndex((x) => x.ownerId === p.ownerId);
        if (i >= 0) db.userPreferences[i] = p;
        else db.userPreferences.push(p);
      });
    },
    async sumUsageUnits(ownerId, sinceIso) {
      const db = await loadLocal();
      return db.usage.filter((u) => u.ownerId === ownerId && u.createdAt >= sinceIso).reduce((sum, u) => sum + (u.units || 0), 0);
    },
    async listStaleProcessingJobs(cutoffIso, limit) {
      const db = await loadLocal();
      return db.jobs
        .filter((j) => j.status === 'processing' && j.updatedAt < cutoffIso)
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
        .slice(0, limit);
    },
  };
}

let storeInstance: Store | null = null;
export function getStore(): Store {
  if (!storeInstance) storeInstance = supabaseConfigured() ? postgresStore() : isolated(fileStore());
  return storeInstance;
}
export function resetStore(): void {
  storeInstance = null;
  cache = null;
  // Credentials may have changed between runs (tests swap them); a stale client
  // would keep talking to the old project.
  clientCache.clear();
}
export { supabaseConfigured, postgresStore, fileStore };
