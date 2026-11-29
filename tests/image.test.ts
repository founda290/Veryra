import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { inspectImage, convert, thumbnail, cropRegion, compareImages, diffBands, SUPPORTED_FORMATS, MAX_DIMENSION } from '@/lib/image';

async function makePng(width = 120, height = 80, colour = { r: 47, g: 107, b: 69 }): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: colour },
  })
    .png()
    .toBuffer();
}

describe('inspectImage', () => {
  it('reports real dimensions and format from decoded content', async () => {
    const buf = await makePng(120, 80);
    const info = await inspectImage(buf);
    expect(info).not.toBeNull();
    expect(info?.width).toBe(120);
    expect(info?.height).toBe(80);
    expect(info?.format).toBe('png');
    expect(info?.size).toBe(buf.length);
  });

  it('rejects data that is not an image, whatever the caller named it', async () => {
    expect(await inspectImage(Buffer.from('this is not an image'))).toBeNull();
    expect(await inspectImage(Buffer.from('<html><body>hi</body></html>'))).toBeNull();
    expect(await inspectImage(Buffer.alloc(0))).toBeNull();
  });

  it('detects a mislabelled file by content, not extension', async () => {
    const png = await makePng(40, 40);
    const info = await inspectImage(png);
    expect(info?.format).toBe('png'); // would be "hero.jpg" on disk, still decoded as png
  });
});

describe('convert', () => {
  it('produces genuinely different encodings for each supported format', async () => {
    const png = await makePng(100, 60);
    for (const format of SUPPORTED_FORMATS) {
      const out = await convert(png, format, 85);
      const info = await inspectImage(out);
      expect(info, format).not.toBeNull();
      // sharp reports AVIF as its container format ("heif").
      const expected = format === 'avif' ? 'heif' : format;
      expect(info?.format, format).toBe(expected);
      expect(info?.width).toBe(100);
      expect(info?.height).toBe(60);
    }
  });

  it('preserves dimensions and does not upscale', async () => {
    const png = await makePng(64, 48);
    const webp = await convert(png, 'webp');
    const info = await inspectImage(webp);
    expect(info?.width).toBe(64);
    expect(info?.height).toBe(48);
  });

  it('flattens transparency for jpeg instead of failing', async () => {
    const transparent = await sharp({ create: { width: 50, height: 50, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .png()
      .toBuffer();
    const jpeg = await convert(transparent, 'jpeg');
    const info = await inspectImage(jpeg);
    expect(info?.format).toBe('jpeg');
  });
});

describe('thumbnail', () => {
  it('downscales to the requested width and encodes webp', async () => {
    const png = await makePng(1200, 800);
    const thumb = await thumbnail(png, 240);
    const info = await inspectImage(thumb);
    expect(info?.format).toBe('webp');
    expect(info?.width).toBe(240);
    expect(thumb.length).toBeLessThan(png.length);
  });

  it('never enlarges a smaller source', async () => {
    const png = await makePng(80, 60);
    const info = await inspectImage(await thumbnail(png, 480));
    expect(info?.width).toBe(80);
  });
});

describe('cropRegion', () => {
  it('crops in CSS pixels scaled by the device scale factor', async () => {
    const png = await makePng(200, 200);
    const crop = await cropRegion(png, { x: 10, y: 20, width: 50, height: 40 }, 1);
    const info = await inspectImage(crop);
    expect(info?.width).toBe(50);
    expect(info?.height).toBe(40);

    const retina = await cropRegion(png, { x: 10, y: 20, width: 50, height: 40 }, 2);
    const retinaInfo = await inspectImage(retina);
    expect(retinaInfo?.width).toBe(100);
    expect(retinaInfo?.height).toBe(80);
  });

  it('clamps regions that exceed the image instead of failing the job', async () => {
    const png = await makePng(100, 100);
    const crop = await cropRegion(png, { x: 80, y: 90, width: 500, height: 500 }, 1);
    const info = await inspectImage(crop);
    expect(info).not.toBeNull();
    expect(info?.width).toBe(20); // 100 - 80
    expect(info?.height).toBe(10); // 100 - 90
  });

  it('clamps a section box that starts beyond the capture', async () => {
    const png = await makePng(100, 100);
    const crop = await cropRegion(png, { x: 200, y: 0, width: 50, height: 50 }, 1);
    const info = await inspectImage(crop);
    expect(info?.width).toBe(1);
    expect(info?.height).toBe(50);
  });

  it('rejects a zero-sized or non-finite region with a clear error', async () => {
    const png = await makePng(100, 100);
    await expect(cropRegion(png, { x: 0, y: 0, width: 0, height: 0 }, 1)).rejects.toThrow(/at least 1×1/);
    await expect(cropRegion(png, { x: 0, y: 0, width: Number.NaN, height: 10 }, 1)).rejects.toThrow(/finite number/);
  });
});

describe('compareImages', () => {
  it('reports identical images as 0% different', async () => {
    const a = await makePng(80, 60, { r: 20, g: 40, b: 60 });
    const res = await compareImages(a, a);
    expect(res.identical).toBe(true);
    expect(res.diffPercentage).toBe(0);
    expect(res.changedPixels).toBe(0);
    expect(res.totalPixels).toBe(80 * 60);
  });

  it('measures a real change and produces heatmap, overlay and side-by-side artefacts', async () => {
    const a = await makePng(80, 60, { r: 20, g: 40, b: 60 });
    const b = await sharp(a)
      .composite([
        {
          input: await sharp({ create: { width: 40, height: 60, channels: 3, background: { r: 220, g: 60, b: 60 } } })
            .png()
            .toBuffer(),
          left: 0,
          top: 0,
        },
      ])
      .png()
      .toBuffer();

    const res = await compareImages(a, b);
    expect(res.identical).toBe(false);
    expect(res.diffPercentage).toBeGreaterThan(40);
    expect(res.diffPercentage).toBeLessThan(60); // half the width changed
    for (const artefact of [res.heatmapPng, res.overlayPng, res.sideBySidePng]) {
      const info = await inspectImage(artefact);
      expect(info).not.toBeNull();
      expect(info?.format).toBe('png');
    }
    const sideBySide = await inspectImage(res.sideBySidePng);
    expect(sideBySide?.width ?? 0).toBeGreaterThan(80);
  });

  it('normalises mismatched dimensions and says so', async () => {
    const a = await makePng(80, 60);
    const b = await makePng(100, 60);
    const res = await compareImages(a, b);
    expect(res.dimensionMismatch).toBeTruthy();
    expect(typeof res.diffPercentage).toBe('number');
  });

  it('honours mask regions over dynamic content', async () => {
    const a = await makePng(60, 40, { r: 10, g: 10, b: 10 });
    const b = await sharp(a)
      .composite([
        {
          input: await sharp({ create: { width: 20, height: 40, channels: 3, background: { r: 250, g: 250, b: 250 } } })
            .png()
            .toBuffer(),
          left: 0,
          top: 0,
        },
      ])
      .png()
      .toBuffer();

    const unmasked = await compareImages(a, b);
    const masked = await compareImages(a, b, { masks: [{ x: 0, y: 0, width: 20, height: 40 }] });
    expect(unmasked.diffPercentage).toBeGreaterThan(0);
    expect(masked.diffPercentage).toBe(0);
    expect(masked.identical).toBe(true);
    expect(masked.maskedRegions).toBe(1);
  });
});

describe('diffBands', () => {
  it('localises a change to the band that contains it', async () => {
    const a = await makePng(80, 240, { r: 30, g: 30, b: 30 });
    const b = await sharp(a)
      .composite([
        {
          input: await sharp({ create: { width: 80, height: 80, channels: 3, background: { r: 240, g: 240, b: 240 } } })
            .png()
            .toBuffer(),
          left: 0,
          top: 80,
        },
      ])
      .png()
      .toBuffer();

    const bands = await diffBands(a, b, 80);
    expect(bands.length).toBe(3);
    const changed = bands.filter((x) => x.diffPercentage > 0);
    expect(changed.length).toBe(1); // the change is aligned to band 1
    expect(changed[0].y).toBe(80);
    expect(changed[0].diffPercentage).toBeGreaterThan(90);
  });

  it('reports all-zero bands for identical images', async () => {
    const a = await makePng(40, 160);
    const bands = await diffBands(a, a, 80);
    expect(bands.every((x) => x.diffPercentage === 0)).toBe(true);
  });
});

describe('limits', () => {
  it('publishes a finite dimension ceiling', () => {
    expect(MAX_DIMENSION).toBeGreaterThan(0);
    expect(Number.isFinite(MAX_DIMENSION)).toBe(true);
  });
});
