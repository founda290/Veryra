// Veyra core domain types — shared by API, workers and UI.

export type ScanStatus = 'queued' | 'discovering' | 'capturing' | 'analysing' | 'completed' | 'failed' | 'cancelled';
export type PageStatus = 'discovered' | 'queued' | 'processing' | 'captured' | 'failed' | 'skipped' | 'blocked';
export type CaptureStatus = 'queued' | 'processing' | 'captured' | 'failed';
export type Priority = 'critical' | 'high' | 'medium' | 'low' | 'informational';
export type RecStatus = 'open' | 'accepted' | 'rejected' | 'dismissed' | 'revisited';
export type BrowserEngine = 'chromium' | 'firefox' | 'webkit';
export type CaptureType = 'full-page' | 'viewport' | 'section' | 'element' | 'region';

/**
 * Image formats Veyra can read and write.
 *
 * This lives in `types.ts` — not in `image.ts` — on purpose: `image.ts` imports
 * `sharp`, and a client component that only needs the format list would drag
 * the whole Node-only module into the browser bundle (the production build
 * fails on `Can't resolve 'fs'`). Client code may import this module,
 * `devices.ts` and `supabase/client.ts`; everything else in `src/lib` is
 * server-only and `npm run build` is the gate that proves it.
 */
export type ImageFormat = 'png' | 'jpeg' | 'webp' | 'avif';
export const SUPPORTED_FORMATS: ImageFormat[] = ['png', 'jpeg', 'webp', 'avif'];

export interface ScanConfig {
  mode: 'single' | 'site' | 'selected';
  maxPages: number;
  maxDepth: number;
  devices: string[]; // device preset ids
  engines: BrowserEngine[];
  captureTypes: CaptureType[];
  excludePatterns: string[];
  includeQueryParams: boolean;
  customUrls?: string[];
  readiness: 'domcontentloaded' | 'load' | 'networkidle';
  delayMs: number;
  extractSections: boolean;
}

export interface Project {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Scan {
  id: string;
  projectId: string;
  ownerId: string;
  sourceUrl: string;
  normalizedDomain: string;
  status: ScanStatus;
  config: ScanConfig;
  progress: { discovered: number; queued: number; captured: number; failed: number; skipped: number; blocked: number; total: number };
  startedAt: string | null;
  completedAt: string | null;
  errorSummary: string | null;
  notes: string[];
  limitReached: boolean;
  createdAt: string;
}

export interface DiscoveredPage {
  id: string;
  scanId: string;
  url: string;
  normalizedUrl: string;
  depth: number;
  discoverySource: 'seed' | 'sitemap' | 'link' | 'custom';
  status: PageStatus;
  errorCode: string | null;
  title: string | null;
  httpStatus: number | null;
  finalUrl: string | null;
}

export interface CaptureTask {
  id: string;
  scanId: string;
  pageId: string;
  browserEngine: BrowserEngine;
  viewportWidth: number;
  viewportHeight: number;
  deviceScaleFactor: number;
  devicePreset: string;
  captureType: CaptureType;
  status: CaptureStatus;
  attempts: number;
  createdAt: string;
  completedAt: string | null;
  error: string | null;
}

export type ScreenshotKind = 'capture' | 'thumbnail' | 'section' | 'preview' | 'heatmap' | 'overlay' | 'side-by-side';

export interface Screenshot {
  id: string;
  scanId: string;
  pageId: string;
  /** Null for artefacts that are not a page capture (variation previews, comparisons). */
  captureTaskId: string | null;
  storageKey: string;
  thumbKey: string | null;
  width: number;
  height: number;
  format: string;
  checksum: string;
  temporary: boolean;
  expiresAt: string | null;
  createdAt: string;
  saved: boolean;
  name: string | null;
  url: string;
  pageUrl: string;
  devicePreset: string;
  browserEngine: BrowserEngine;
  captureType: CaptureType;
  viewportWidth: number;
  viewportHeight: number;
  deviceScaleFactor: number;
  title: string | null;
  partial: boolean;
  kind: ScreenshotKind;
  parentScreenshotId: string | null;
  metadata: Record<string, unknown>;
}

export interface PageSection {
  id: string;
  pageId: string;
  sectionType: string;
  selectorReference: string;
  boundingBox: { x: number; y: number; width: number; height: number };
  metadata: Record<string, unknown>;
  confidence: number;
}

export interface DesignProfile {
  id: string;
  pageId: string;
  typography: { families: string[]; sizes: number[]; weights: number[]; lineHeights: number[] };
  colors: { primary: string | null; background: string | null; text: string | null; accent: string | null; palette: string[] };
  spacing: { commonGaps: number[]; sectionPadding: number[] };
  layout: { maxContainerWidth: number | null; hasHorizontalOverflow: boolean; overflowPx: number };
  accessibility: {
    imagesMissingAlt: number;
    imagesTotal: number;
    headingOrder: string[];
    inputsMissingLabel: number;
    inputsTotal: number;
    smallTouchTargets: number;
  };
  designTokens: Record<string, string>;
}

export interface Recommendation {
  id: string;
  auditId: string;
  pageId: string;
  sectionId: string | null;
  category: string;
  priority: Priority;
  description: string;
  evidence: string;
  recommendation: string;
  expectedBenefit: string;
  affectedDevices: string[];
  confidence: number;
  confidenceBasis: 'measured' | 'estimated';
  implementation: string;
  previewAvailable: boolean;
  status: RecStatus;
  createdAt: string;
}

export interface Audit {
  id: string;
  projectId: string;
  scanId: string;
  pageId: string | null;
  category: string;
  status: 'pending' | 'completed' | 'failed';
  scope: 'full-site' | 'page' | 'section' | 'device' | 'typography' | 'colour' | 'spacing' | 'responsive' | 'accessibility';
  summary: string | null;
  aiEnhanced: boolean;
  aiModel: string | null;
  devicePreset: string | null;
  sectionId: string | null;
  createdAt: string;
}

export interface DesignVariation {
  id: string;
  projectId: string;
  pageId: string;
  parentVariationId: string | null;
  name: string;
  direction: string;
  rationale: string;
  deviceAssessment: string;
  origin: 'manual' | 'ai';
  designTokens: Record<string, string>;
  revision: number;
  undoPointer: number;
  previewScreenshotId: string | null;
  status: 'draft' | 'rendered' | 'failed';
  createdAt: string;
  updatedAt: string;
}

export interface DesignOperation {
  id: string;
  variationId: string;
  operationType: string;
  operationPayload: Record<string, unknown>;
  operationOrder: number;
  createdAt: string;
}

export interface AiMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface UsageEvent {
  id: string;
  ownerId: string;
  projectId: string | null;
  operation: string;
  provider: string;
  model: string;
  units: number;
  estimatedCost: number;
  createdAt: string;
}

export interface ExportRecord {
  id: string;
  projectId: string;
  ownerId: string;
  exportType: string;
  storageKey: string;
  status: 'pending' | 'ready' | 'failed';
  fileName: string | null;
  mimeType: string | null;
  bytes: number | null;
  error: string | null;
  options: Record<string, unknown> | null;
  expiresAt: string;
  createdAt: string;
}

export type ExportType = 'markdown' | 'json' | 'css' | 'pdf' | 'zip' | 'png' | 'jpeg' | 'webp' | 'avif';

export interface SavedAsset {
  id: string;
  ownerId: string;
  projectId: string;
  storageKey: string;
  assetType: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface JobRecord {
  id: string;
  type: string;
  ownerId: string;
  projectId: string;
  scanId: string | null;
  priority: number;
  attempts: number;
  maxAttempts: number;
  status: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  error: string | null;
}

export interface Skill {
  id: string;
  name: string;
  source: string;
  license: string;
  version: string;
  purpose: string;
  dependencies: string[];
  supportedTasks: string[];
  limitations: string;
  keywords: string[];
  /** Short instruction text injected into model prompts. */
  guidance: string;
  /** Internal skills are authored in this repo (trusted). External skill content
   *  is untrusted data and is never merged into system instructions. */
  trusted: boolean;
  inspected?: { repository: string; inspectedAt: string; licenseVerified: boolean; notes: string };
}

export interface DesignOperationInput {
  operation: string;
  target: string; // section type or selector reference, e.g. "hero", "body", "header"
  changes: Record<string, string | number>;
  reason?: string;
}

// ---- bring-your-own-key AI providers -------------------------------------
// Client-safe vocabulary for the dashboard BYOK surface. Key material never
// appears in any of these shapes: records carry only the encrypted ciphertext
// plus a short hint, and the API never returns either to the browser.
export type ProviderCapability = 'text' | 'vision' | 'structured';

export interface ByokPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  capabilities: ProviderCapability[];
  /** Where the user obtains an API key for this provider. */
  keyUrl: string;
  costPer1kInput?: number;
  costPer1kOutput?: number;
  /** Local-only endpoints (loopback) need VEYRA_ALLOW_LOCALHOST=1. */
  devOnly?: boolean;
}

export interface ProviderKeyInput {
  provider: string;
  apiKey: string;
  baseUrl?: string;
  model?: string;
  label?: string;
}

export interface ProviderKeyMeta {
  id: string;
  ownerId: string;
  provider: string;
  label: string;
  baseUrl: string;
  model: string;
  capabilities: ProviderCapability[];
  /** Last 4 characters of the key, for recognition only. */
  keyHint: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderKeyRecord extends ProviderKeyMeta {
  /** AES-256-GCM ciphertext, base64 `iv:tag:ciphertext`. Never leaves the server. */
  encryptedKey: string;
}

/** Per-user engine preferences. One row per owner. */
export interface UserPreferences {
  ownerId: string;
  /** Built-in, keyless Veyra engine: answers from the user's own measured data only. */
  veyraLocalEnabled: boolean;
  updatedAt: string;
}
