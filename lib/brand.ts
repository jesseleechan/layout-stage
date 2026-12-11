/* The brand kit: the logo and the text styling (headline, badge, watermark) set once and used by
   every new project, in the editor and in the Claude connector's drafts. It is the Text & logo
   settings of a canvas, saved on their own: the headline's words stay with each canvas (a kit holds
   its styling, switched off), the badge and the logo come along as they are. Pure. */
import { clone, type Composition } from './model';
import { defaultOverlays, overlaysOf, sanitizeOverlays, type Overlays } from './overlays';

export interface BrandKit {
  v: 1;
  savedAt: number;
  overlays: Overlays;
}

/** The kit a canvas's Text & logo settings make. */
export function kitOf(doc: Pick<Composition, 'overlays'>, now: number): BrandKit {
  const overlays = clone(overlaysOf(doc));
  overlays.headline.enabled = false;
  overlays.headline.text = defaultOverlays().headline.text;
  return { v: 1, savedAt: now, overlays };
}

/** Puts the kit on a canvas: its styling, badge and logo; the canvas keeps its own headline words
 *  and whether the headline shows. Mutates. */
export function applyKit(doc: Composition, kit: BrandKit): void {
  const mine = overlaysOf(doc).headline;
  const overlays = clone(kit.overlays);
  overlays.headline.enabled = mine.enabled;
  overlays.headline.text = mine.text;
  doc.overlays = overlays;
}

/** The kit's logo image id, when its watermark is a logo. */
export function kitLogoId(kit: BrandKit | null): string | null {
  const w = kit?.overlays.watermark;
  return w && w.kind === 'logo' && w.imageId ? w.imageId : null;
}

/** A kit read back from storage; null when it isn't one. */
export function sanitizeKit(raw: unknown): BrandKit | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<BrandKit>;
  if (r.v !== 1 || !r.overlays || typeof r.overlays !== 'object') return null;
  const overlays = sanitizeOverlays(r.overlays);
  overlays.headline.enabled = false;
  const savedAt = typeof r.savedAt === 'number' && Number.isFinite(r.savedAt) && r.savedAt > 0 ? r.savedAt : 0;
  return { v: 1, savedAt, overlays };
}
