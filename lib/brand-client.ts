/* The brand kit in this browser (lib/brand.ts): kept in IndexedDB, held in memory once loaded, and
   shared through the project store (/api/brand) so other devices and the Claude connector use it too.
   A browser without a kit asks the store for one when the editor starts. Browser only. */
import { defaultComposition } from './arrange';
import { applyKit, kitLogoId, kitOf, sanitizeKit, type BrandKit } from './brand';
import { getImageBlob, hasImage, storeImage } from './images';
import type { Composition } from './model';
import { getValue, setValue } from './persist';

const K_BRAND = 'brandKit';
let kit: BrandKit | null = null;

export const brandKit = (): BrandKit | null => kit;

/** Image ids the kit needs kept in this browser (its logo). */
export const brandImageIds = (): string[] => {
  const id = kitLogoId(kit);
  return id ? [id] : [];
};

/** The canvas a new project starts with: the default one, with the brand kit when there is one. */
export function startingComposition(): Composition {
  const doc = defaultComposition();
  if (kit) applyKit(doc, kit);
  return doc;
}

const toBase64 = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (data: string, type: string): Blob => {
  const s = atob(data);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Blob([bytes], { type });
};

/** The kit the project store holds, with its logo put in this browser's image store; null when there
 *  is none or it can't be reached. */
async function fetchKit(): Promise<BrandKit | null> {
  try {
    const res = await fetch('/api/brand', { cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { kit?: unknown; logo?: { type?: string; data?: string } | null };
    const got = sanitizeKit(body.kit);
    if (!got) return null;
    const id = kitLogoId(got);
    if (id && !(await hasImage(id))) {
      if (!body.logo?.data || !body.logo.type) return null;
      await storeImage(id, fromBase64(body.logo.data, body.logo.type));
    }
    return got;
  } catch {
    return null;
  }
}

/** Loads the kit when the editor starts: this browser's. A browser without one (or whose copy lost
 *  its logo) asks the project store in the background, so starting never waits on the network; the
 *  kit it finds is there for the next new project. */
export async function loadBrand(): Promise<BrandKit | null> {
  const local = sanitizeKit(await getValue(K_BRAND));
  const id = kitLogoId(local);
  if (local && (!id || (await hasImage(id)))) return (kit = local);
  void fetchKit().then(async (remote) => {
    if (!remote || kit) return;
    kit = remote;
    await setValue(K_BRAND, remote);
  });
  return null;
}

/** Makes the canvas's Text & logo settings the kit: saved in this browser, then sent to the project
 *  store. `shared` says whether the store took it (false with sync off, offline, or a logo over 2 MB). */
export async function saveBrand(doc: Pick<Composition, 'overlays'>): Promise<{ saved: boolean; shared: boolean }> {
  const next = kitOf(doc, Date.now());
  if (!(await setValue(K_BRAND, next))) return { saved: false, shared: false };
  kit = next;
  try {
    const id = kitLogoId(next);
    const blob = id ? await getImageBlob(id) : null;
    if (id && !blob) return { saved: true, shared: false };
    const res = await fetch('/api/brand', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kit: next, logo: blob ? { type: blob.type || 'image/png', data: await toBase64(blob) } : null }),
    });
    return { saved: true, shared: res.ok };
  } catch {
    return { saved: true, shared: false };
  }
}
