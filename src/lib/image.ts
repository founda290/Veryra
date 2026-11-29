// Image processing service (real pixel work via sharp).
// Handles validation, thumbnails, format conversion, comparison and heatmaps.
import sharp from 'sharp';
import { logger } from './logger';
import type { ImageFormat } from './types';

// Server-only module (imports sharp). The format vocabulary is defined in
// `types.ts` so client components can use it without bundling Node built-ins;
// it is re-exported here so server callers have one import site.
export { SUPPORTED_FORMATS } from './types';
export type { ImageFormat };

export const MAX_UPLOAD_BYTES = Number(process.env.MAX_IMAGE_BYTES || 25 * 1024 * 1024);
export const MAX_DIMENSION = Number(process.env.MAX_IMAGE_DIMENSION || 20000);

export interface ImageInfo {
  format: string;
  width: number;
  height: number;
  size: number;
  checksumOk: boolean;
}

/** Validate by actual content (magic bytes + decoder), never by filename. */
export async function inspectImage(buf: Buffer): Promise<ImageInfo | null> {
  if (buf.length > MAX_UPLOAD_BYTES) {
    logger.warn('image', 'rejected oversized image', { size: buf.length, limit: MAX_UPLOAD_BYTES });
    return null;
  }
  try {
    const meta = await sharp(buf).metadata();
    if (!meta.width || !meta.height || !meta.format) return null;
    if (meta.width > MAX_DIMENSION || meta.height > MAX_DIMENSION) {
      logger.warn('image', 'rejected image beyond dimension limit', { width: meta.width, height: meta.height });
      return null;
    }
    return { format: meta.format, width: meta.width, height: meta.height, size: buf.length, checksumOk: true };
  } catch {
    return null;
  }
}

export async function convert(buf: Buffer, format: ImageFormat, quality = 85): Promise<Buffer> {
  const s = sharp(buf);
  switch (format) {
    case 'jpeg':
      return s.flatten({ background: '#101310' }).jpeg({ quality, mozjpeg: true }).toBuffer();
    case 'webp':
      return s.webp({ quality }).toBuffer();
    case 'avif':
      return s.avif({ quality: Math.min(quality, 70) }).toBuffer();
    default:
      return s.png({ compressionLevel: 9 }).toBuffer();
  }
}

export async function thumbnail(buf: Buffer, width = 480): Promise<Buffer> {
  return sharp(buf).resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
}

/** Crop a region of a screenshot (used for section-only inspection). */
/**
 * Crop a region expressed in CSS pixels, scaled by the capture's device scale
 * factor. The region is clamped to the real image bounds — detected sections
 * routinely report boxes a pixel or two beyond the captured area (rounding,
 * scrollbars, partial captures), and a raw `extract` would fail the whole job.
 */
export async function cropRegion(buf: Buffer, region: { x: number; y: number; width: number; height: number }, scale = 1): Promise<Buffer> {
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    const v = region[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`Region ${key} must be a finite number, received ${String(v)}`);
  }
  if (region.width < 1 || region.height < 1) {
    throw new Error(`Region must be at least 1×1 CSS pixel (received ${region.width}×${region.height})`);
  }
  const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const meta = await sharp(buf).metadata();
  const imgW = meta.width || 0;
  const imgH = meta.height || 0;
  if (!imgW || !imgH) throw new Error('Cannot crop: source image has no decodable dimensions');

  const left = Math.min(Math.max(0, Math.round(region.x * factor)), imgW - 1);
  const top = Math.min(Math.max(0, Math.round(region.y * factor)), imgH - 1);
  const width = Math.max(1, Math.min(Math.round(region.width * factor), imgW - left));
  const height = Math.max(1, Math.min(Math.round(region.height * factor), imgH - top));
  if (width !== Math.round(region.width * factor) || height !== Math.round(region.height * factor)) {
    logger.warn('image', 'crop region clamped to image bounds', {
      requested: region,
      scale: factor,
      imageSize: { width: imgW, height: imgH },
      used: { left, top, width, height },
    });
  }
  return sharp(buf).extract({ left, top, width, height }).png().toBuffer();
}

export interface ComparisonOptions {
  /** Mask regions (dynamic content) in both images before comparing. */
  masks?: { x: number; y: number; width: number; height: number }[];
  /** Per-channel tolerance (0-255) before a pixel counts as changed. */
  tolerance?: number;
}

export interface ComparisonResult {
  width: number;
  height: number;
  changedPixels: number;
  totalPixels: number;
  diffPercentage: number;
  identical: boolean;
  dimensionMismatch: { a: [number, number]; b: [number, number] } | null;
  heatmapPng: Buffer;
  overlayPng: Buffer;
  sideBySidePng: Buffer;
  maskedRegions: number;
}

async function normalize(buf: Buffer, width: number, height: number): Promise<{ data: Buffer; channels: number }> {
  const img = sharp(buf).removeAlpha().resize({ width, height, fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  const { data, info } = await img;
  return { data, channels: info.channels };
}

function applyMasks(
  data: Buffer,
  width: number,
  height: number,
  channels: number,
  masks: { x: number; y: number; width: number; height: number }[],
): void {
  for (const m of masks) {
    const x0 = Math.max(0, Math.min(width - 1, Math.round(m.x)));
    const y0 = Math.max(0, Math.min(height - 1, Math.round(m.y)));
    const x1 = Math.max(x0, Math.min(width - 1, Math.round(m.x + m.width)));
    const y1 = Math.max(y0, Math.min(height - 1, Math.round(m.y + m.height)));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = (y * width + x) * channels;
        for (let c = 0; c < channels; c++) data[i + c] = 128;
      }
    }
  }
}

/** Pixel-level comparison with normalisation, masking, heatmap, overlay and side-by-side. */
export async function compareImages(aBuf: Buffer, bBuf: Buffer, opts: ComparisonOptions = {}): Promise<ComparisonResult> {
  const tolerance = opts.tolerance ?? 8;
  const masks = opts.masks ?? [];
  const ma = await sharp(aBuf).metadata();
  const mb = await sharp(bBuf).metadata();
  const width = Math.max(ma.width || 1, mb.width || 1);
  const height = Math.max(ma.height || 1, mb.height || 1);
  const dimensionMismatch =
    ma.width !== mb.width || ma.height !== mb.height
      ? { a: [ma.width || 0, ma.height || 0] as [number, number], b: [mb.width || 0, mb.height || 0] as [number, number] }
      : null;

  const a = await normalize(aBuf, width, height);
  const b = await normalize(bBuf, width, height);
  const channels = Math.min(a.channels, b.channels);

  if (masks.length) {
    applyMasks(a.data, width, height, a.channels, masks);
    applyMasks(b.data, width, height, b.channels, masks);
  }

  const heat = Buffer.alloc(width * height * 3);
  const overlay = Buffer.alloc(width * height * 3);
  let changedPixels = 0;
  for (let i = 0, px = 0; px < width * height; px++, i += channels) {
    const dr = Math.abs(a.data[i] - b.data[i]);
    const dg = Math.abs(a.data[i + 1] - b.data[i + 1]);
    const db = Math.abs(a.data[i + 2] - b.data[i + 2]);
    const delta = Math.max(dr, dg, db);
    const o = px * 3;
    if (delta > tolerance) {
      changedPixels++;
      const intensity = Math.min(255, 90 + delta * 2);
      heat[o] = intensity;
      heat[o + 1] = Math.round(intensity * 0.25);
      heat[o + 2] = Math.round(intensity * 0.2);
      // Overlay: original greyed + red where changed.
      overlay[o] = Math.min(255, Math.round(a.data[i] * 0.35) + 150);
      overlay[o + 1] = Math.round(a.data[i + 1] * 0.35);
      overlay[o + 2] = Math.round(a.data[i + 2] * 0.35);
    } else {
      heat[o] = 16;
      heat[o + 1] = 19;
      heat[o + 2] = 16;
      overlay[o] = a.data[i];
      overlay[o + 1] = a.data[i + 1];
      overlay[o + 2] = a.data[i + 2];
    }
  }

  const totalPixels = width * height;
  const heatmapPng = await sharp(heat, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
  const overlayPng = await sharp(overlay, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
  const sideBySidePng = await sharp({
    create: { width: width * 2 + 8, height, channels: 3, background: '#303832' },
  })
    .composite([
      { input: await sharp(aBuf).resize({ width, height, fit: 'fill' }).png().toBuffer(), left: 0, top: 0 },
      { input: await sharp(bBuf).resize({ width, height, fit: 'fill' }).png().toBuffer(), left: width + 8, top: 0 },
    ])
    .png()
    .toBuffer();

  return {
    width,
    height,
    changedPixels,
    totalPixels,
    diffPercentage: Math.round((changedPixels / totalPixels) * 10000) / 100,
    identical: changedPixels === 0,
    dimensionMismatch,
    heatmapPng,
    overlayPng,
    sideBySidePng,
    maskedRegions: masks.length,
  };
}

/** Detect the largest vertical blocks that differ (approximate layout-shift regions). */
export async function diffBands(
  aBuf: Buffer,
  bBuf: Buffer,
  bandHeight = 80,
): Promise<{ index: number; y: number; height: number; diffPercentage: number }[]> {
  const ma = await sharp(aBuf).metadata();
  const width = ma.width || 1;
  const height = Math.max(ma.height || 1, (await sharp(bBuf).metadata()).height || 1);
  const a = await normalize(aBuf, width, height);
  const b = await normalize(bBuf, width, height);
  const channels = Math.min(a.channels, b.channels);
  const bands: { index: number; y: number; height: number; diffPercentage: number }[] = [];
  const count = Math.ceil(height / bandHeight);
  for (let bi = 0; bi < count; bi++) {
    const y0 = bi * bandHeight;
    const y1 = Math.min(height, y0 + bandHeight);
    let changed = 0,
      total = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * channels;
        total++;
        if (Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2])) > 8)
          changed++;
      }
    }
    bands.push({ index: bi, y: y0, height: y1 - y0, diffPercentage: total ? Math.round((changed / total) * 10000) / 100 : 0 });
  }
  return bands;
}
