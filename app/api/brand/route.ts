/* The brand kit (lib/brand.ts) in the project store.
   GET → { kit, logo: { type, data (base64) } | null }; kit is null when none is saved or sync is off.
   PUT { kit, logo?: { type, data (base64) } } → { ok: true }. The logo is small (2 MB at most), so
   it travels in the JSON. Never cached. */
import { BadRequest } from '@/lib/projects/server/api';
import { MAX_LOGO_BYTES, readBrand, readBrandLogo, writeBrand } from '@/lib/projects/server/brand';
import { failure, fromError, isJson, json, readJsonBody, sameOrigin, syncOff } from '@/lib/projects/server/http';
import { projectStore } from '@/lib/projects/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    const store = await projectStore();
    if (!store) return json({ kit: null, logo: null });
    const brand = await readBrand(store);
    if (!brand) return json({ kit: null, logo: null });
    const logo = brand.logo ? await readBrandLogo(store, brand.logo) : null;
    return json({ kit: brand.kit, logo: logo && { type: logo.type, data: Buffer.from(logo.data).toString('base64') } });
  } catch (e) {
    return fromError(e);
  }
}

export async function PUT(request: Request): Promise<Response> {
  if (!sameOrigin(request) || !isJson(request)) return failure(400, 'bad_request', 'Expected JSON from the editor.');
  try {
    const store = await projectStore();
    if (!store) return syncOff();
    const body = (await readJsonBody(request, Math.ceil(MAX_LOGO_BYTES * 1.4) + 256 * 1024)) as { kit?: unknown; logo?: { type?: unknown; data?: unknown } | null } | null;
    if (!body || typeof body !== 'object') throw new BadRequest('Expected a brand kit.');
    let logo: { type: string; data: Uint8Array } | null = null;
    if (body.logo) {
      if (typeof body.logo.type !== 'string' || typeof body.logo.data !== 'string') throw new BadRequest('Bad logo.');
      logo = { type: body.logo.type, data: new Uint8Array(Buffer.from(body.logo.data, 'base64')) };
    }
    await writeBrand(store, body.kit, logo);
    return json({ ok: true });
  } catch (e) {
    return fromError(e);
  }
}
