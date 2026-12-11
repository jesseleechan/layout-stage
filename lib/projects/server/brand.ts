/* The brand kit in the project store (lib/brand.ts): brand/kit.json and the logo beside it, so every
   device and the Claude connector start new projects from the same kit. A save is one or two uploads
   and one read; a read is one read (the Blob operation budget in api.ts). Server only. */
import { kitLogoId, sanitizeKit, type BrandKit } from '../../brand';
import { IMAGE_ID_RE, imageFileName, imageIdOf, imagePath, type RemoteImage } from '../model';
import { BadRequest } from './api';
import { PreconditionFailed, type ProjectStore } from './store';

export const BRAND_PATH = 'brand/kit.json';
export const brandImagePath = (fileName: string) => `brand/${fileName}`;
/** Largest logo a kit carries (it passes through a function, whose bodies are capped at 4.5 MB). */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const LOGO_TYPES = /^image\/(png|jpeg|webp|gif|avif|svg\+xml)$/;

interface BrandFile {
  kit: BrandKit;
  /** The logo's file beside kit.json, when the kit has one. */
  logo: RemoteImage | null;
}

export interface StoredBrand {
  kit: BrandKit;
  logo: RemoteImage | null;
}

export async function readBrand(store: ProjectStore): Promise<StoredBrand | null> {
  const f = await store.readJson<BrandFile>(BRAND_PATH);
  const kit = f && sanitizeKit(f.data.kit);
  if (!f || !kit) return null;
  const id = kitLogoId(kit);
  const logo = f.data.logo && typeof f.data.logo.name === 'string' && imageIdOf(f.data.logo.name) === id && id ? { name: f.data.logo.name, size: Number(f.data.logo.size) || 0 } : null;
  // A logo whose file never arrived: the kit without it.
  if (id && !logo) Object.assign(kit.overlays.watermark, { enabled: false, imageId: null, imageName: '', nw: 0, nh: 0 });
  return { kit, logo };
}

/** The stored logo's bytes and type, or null. */
export async function readBrandLogo(store: ProjectStore, logo: RemoteImage): Promise<{ data: Uint8Array; type: string } | null> {
  const f = await store.read(brandImagePath(logo.name));
  if (!f) return null;
  return { data: new Uint8Array(await new Response(f.body).arrayBuffer()), type: f.type };
}

/** Saves the kit, and its logo when one is sent (a logo already stored under the same id is kept). */
export async function writeBrand(store: ProjectStore, rawKit: unknown, logo: { type: string; data: Uint8Array } | null): Promise<StoredBrand> {
  const kit = sanitizeKit(rawKit);
  if (!kit) throw new BadRequest('Expected a brand kit.');
  const id = kitLogoId(kit);
  const cur = await store.readJson<BrandFile>(BRAND_PATH);
  let stored: RemoteImage | null = null;
  if (id) {
    if (!IMAGE_ID_RE.test(id)) throw new BadRequest('Bad logo id.');
    const had = cur?.data.logo && imageIdOf(cur.data.logo.name) === id ? cur.data.logo : null;
    if (logo) {
      if (!LOGO_TYPES.test(logo.type)) throw new BadRequest('The logo must be a PNG, JPG, WebP, GIF, AVIF or SVG image.');
      if (!logo.data.byteLength || logo.data.byteLength > MAX_LOGO_BYTES) throw new BadRequest('The logo is too big for a brand kit (2 MB at most).');
      const name = imageFileName(id, logo.type);
      await store.writeFile(brandImagePath(name), logo.data, logo.type);
      stored = { name, size: logo.data.byteLength };
    } else if (had) stored = { name: had.name, size: had.size };
    else throw new BadRequest('The kit’s logo wasn’t sent.');
  }
  try {
    await store.writeJson(BRAND_PATH, { kit, logo: stored } satisfies BrandFile, cur?.etag ?? null);
  } catch (e) {
    if (!(e instanceof PreconditionFailed)) throw e;
    // Another save got there first: the latest one wins.
    const again = await store.readJson<BrandFile>(BRAND_PATH);
    await store.writeJson(BRAND_PATH, { kit, logo: stored } satisfies BrandFile, again?.etag ?? null);
  }
  return { kit, logo: stored };
}

/** Copies the kit's logo into a project's images, so a canvas that uses the kit carries it like any
 *  image of its own. Returns the project's image entry, or null when the logo can't be read. */
export async function copyLogoTo(store: ProjectStore, projectId: string, brand: StoredBrand): Promise<RemoteImage | null> {
  if (!brand.logo) return null;
  const got = await readBrandLogo(store, brand.logo);
  if (!got) return null;
  await store.writeFile(imagePath(projectId, brand.logo.name), got.data, got.type);
  return { name: brand.logo.name, size: got.data.byteLength };
}
