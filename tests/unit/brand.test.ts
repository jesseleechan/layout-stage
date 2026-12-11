/* The brand kit (lib/brand.ts): what a canvas's Text & logo settings save, and what a kit puts on
   another canvas; the stored kit and its logo (lib/projects/server/brand.ts). */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultComposition } from '@/lib/arrange';
import { applyKit, kitLogoId, kitOf, sanitizeKit } from '@/lib/brand';
import { defaultOverlays } from '@/lib/overlays';
import { MAX_LOGO_BYTES, readBrand, readBrandLogo, writeBrand } from '@/lib/projects/server/brand';
import { fsStore, type FsStore } from '@/lib/projects/server/fs-store';

function styled() {
  const d = defaultComposition();
  Object.assign(d.overlays!.headline, { enabled: true, text: 'This canvas only', font: 'instrument-serif', size: 96 });
  Object.assign(d.overlays!.badge, { enabled: true, text: 'Showit', fillColor: '#224466' });
  Object.assign(d.overlays!.watermark, { enabled: true, kind: 'logo', imageId: 'img_logo-0002', imageName: 'mark.png', nw: 40, nh: 20 });
  return d;
}

describe('brand kit', () => {
  it('saves the styling, badge and logo, not the headline words', () => {
    const kit = kitOf(styled(), 5);
    expect(kit.overlays.headline).toMatchObject({ enabled: false, font: 'instrument-serif', size: 96, text: defaultOverlays().headline.text });
    expect(kit.overlays.badge).toMatchObject({ enabled: true, text: 'Showit' });
    expect(kitLogoId(kit)).toBe('img_logo-0002');
  });

  it('applied, a canvas keeps its headline words and whether the headline shows', () => {
    const kit = kitOf(styled(), 5);
    const d = defaultComposition();
    Object.assign(d.overlays!.headline, { enabled: true, text: 'Mine' });
    applyKit(d, kit);
    expect(d.overlays!.headline).toMatchObject({ enabled: true, text: 'Mine', font: 'instrument-serif' });
    expect(d.overlays!.badge.fillColor).toBe('#224466');
    const fresh = defaultComposition();
    applyKit(fresh, kit);
    expect(fresh.overlays!.headline.enabled).toBe(false);
    // The kit is copied, not shared.
    fresh.overlays!.badge.text = 'x';
    expect(kit.overlays.badge.text).toBe('Showit');
  });

  it('reads back only what is a kit', () => {
    expect(sanitizeKit(null)).toBeNull();
    expect(sanitizeKit({ v: 2, overlays: {} })).toBeNull();
    const kit = sanitizeKit(JSON.parse(JSON.stringify(kitOf(styled(), 5))))!;
    expect(kit.savedAt).toBe(5);
    expect(kit.overlays.badge.text).toBe('Showit');
    expect(sanitizeKit({ v: 1, overlays: { headline: { enabled: true } } })!.overlays.headline.enabled).toBe(false);
  });
});

describe('the stored brand kit', () => {
  let dir = '';
  let store: FsStore;
  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ls-brand-'));
    store = fsStore(dir);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('is empty until saved, then holds the kit and its logo', async () => {
    expect(await readBrand(store)).toBeNull();
    await writeBrand(store, kitOf(styled(), 5), { type: 'image/png', data: png });
    const got = (await readBrand(store))!;
    expect(got.logo).toEqual({ name: 'img_logo-0002.png', size: png.byteLength });
    expect(Array.from((await readBrandLogo(store, got.logo!))!.data)).toEqual(Array.from(png));
    // Saved again with the same logo, the bytes needn't be sent.
    const next = kitOf(styled(), 6);
    next.overlays.badge.text = 'Wix Studio';
    await writeBrand(store, next, null);
    const again = (await readBrand(store))!;
    expect(again.kit.overlays.badge.text).toBe('Wix Studio');
    expect(again.logo?.name).toBe('img_logo-0002.png');
  });

  it('refuses a kit whose logo is missing, too big or not an image', async () => {
    const kit = kitOf(styled(), 5);
    await expect(writeBrand(store, kit, null)).rejects.toThrow('wasn’t sent');
    await expect(writeBrand(store, kit, { type: 'text/html', data: png })).rejects.toThrow('must be');
    await expect(writeBrand(store, kit, { type: 'image/png', data: new Uint8Array(MAX_LOGO_BYTES + 1) })).rejects.toThrow('too big');
    await expect(writeBrand(store, { nope: true }, null)).rejects.toThrow('Expected a brand kit');
    expect(await readBrand(store)).toBeNull();
  });

  it('a kit without a logo needs none', async () => {
    const d = styled();
    Object.assign(d.overlays!.watermark, { kind: 'text', text: 'shop.example' });
    await writeBrand(store, kitOf(d, 5), null);
    expect((await readBrand(store))!.logo).toBeNull();
  });
});
