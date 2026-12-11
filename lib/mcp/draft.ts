/* Pure canvas building for the Claude connector (MCP): creates new draft canvases, places captured
   pages into layouts or Media, updates canvas/layout/look, and formats a text summary. Pure: runs on
   the server and in unit tests without browser or store access. */
import {
  applyArrangement, arrange, ARRANGEMENT_NAMES, arrangementOf, defaultComposition, presetArrangements, presetOf,
} from '../arrange';
import { resizeCanvas } from '../canvas-size';
import { addMedia, putImage, slotFor } from '../media';
import { REF_PX, type Measure } from '../render/overlay-layout';
import { applyStyleTo, PRESETS, STYLES, type Composition, type MediaItem } from '../model';
import { BADGE_MAX_CHARS, HEADLINE_MAX_CHARS, overlaysOf, patchOverlay, type HeadlinePlace } from '../overlays';
import { cleanProductUrl, PIN_FIELDS, PIN_LABELS, PIN_LIMITS, pinTextOf, type PinField } from '../pin-text';

export const CANVASES = ['pin', 'story', 'etsy43', 'etsy11', 'p45', 'land169', 'sq11'] as const;
export type CanvasId = (typeof CANVASES)[number];

export class DraftError extends Error {}

/** A text measure for the server, where no font can be measured: an average advance per character
 *  for each bundled font (per REF_PX of font size, as a Measure answers). Close enough to leave a
 *  top or bottom headline its room; the editor draws the headline itself with the real fonts. */
export const roughMeasure: Measure = (text, font) => {
  const per = /Caslon Condensed/.test(font) ? 0.4 : /Anton/.test(font) ? 0.44 : /Serif/.test(font) ? 0.42 : /\b(700|800)\b/.test(font) ? 0.56 : 0.52;
  return text.length * per * REF_PX;
};

function findLook(name: string) {
  const q = name.trim().toLowerCase();
  const look = STYLES.find((s) => s.name.toLowerCase() === q);
  if (!look) {
    throw new DraftError(`There is no look called “${name}”. Available looks: ${STYLES.map((s) => s.name).join(', ')}.`);
  }
  return look;
}

/** A new draft composition for `canvas` (default `pin`), optionally styled with a named look. */
export function newDraft(canvas: CanvasId = 'pin', lookName?: string): Composition {
  const doc = defaultComposition();
  if (canvas !== 'pin') resizeCanvas(doc, PRESETS[canvas].w, PRESETS[canvas].h, roughMeasure, canvas);
  if (lookName) applyStyleTo(doc, findLook(lookName));
  return doc;
}

/** Places a captured page in the first sample layout or a new layout (up to 3), else in Media. */
export function addPageTo(doc: Composition, item: MediaItem): { where: 'layout'; index: number } | { where: 'media' } {
  const hasRoom = doc.count < 3 || doc.slots.slice(0, doc.count).some((s) => s.source.kind === 'sample');
  if (hasRoom) {
    const { i, added } = slotFor(doc, null);
    putImage(doc, i, item);
    if (added) doc.count = (i + 1) as 1 | 2 | 3;
    arrange(doc, doc.count, roughMeasure);
    addMedia(doc, [item]);
    return { where: 'layout', index: i };
  }
  addMedia(doc, [item]);
  return { where: 'media' };
}

/** Applies canvas, layout count, layout preset name, and look in order. */
export function setLayout(
  doc: Composition,
  opts: { layouts?: number; layout?: string; canvas?: CanvasId; look?: string },
): void {
  if (opts.canvas && opts.canvas !== doc.preset) {
    const p = PRESETS[opts.canvas];
    resizeCanvas(doc, p.w, p.h, roughMeasure, opts.canvas);
  }
  let layoutsChanged = false;
  if (opts.layouts != null) {
    if (opts.layouts !== 1 && opts.layouts !== 2 && opts.layouts !== 3) {
      throw new DraftError('Layouts must be 1, 2, or 3.');
    }
    if (opts.layouts !== doc.count) {
      doc.count = opts.layouts;
      layoutsChanged = true;
    }
  }
  if (opts.layout) {
    const offered = presetArrangements(doc.count);
    const q = opts.layout.trim().toLowerCase();
    const found = offered.find((a) => ARRANGEMENT_NAMES[a][doc.count].toLowerCase() === q);
    if (!found) {
      const names = offered.map((a) => ARRANGEMENT_NAMES[a][doc.count]).join(', ');
      throw new DraftError(`There is no layout called “${opts.layout}” for ${doc.count} ${doc.count === 1 ? 'layout' : 'layouts'}. Available: ${names}.`);
    }
    applyArrangement(doc, found, roughMeasure);
  } else if (layoutsChanged) {
    arrange(doc, doc.count, roughMeasure);
  }
  if (opts.look) applyStyleTo(doc, findLook(opts.look));
}

/* ---------------- words: pin text, the product page, headline and badge ---------------- */

const oneLine = (t: string) => t.replace(/\s+/g, ' ').trim();

export interface PinTextInput {
  title?: string;
  description?: string;
  alt?: string;
  link?: string;
  /** The product page the pin sells; the link follows it (with tracking tags) unless `link` is set. */
  productPage?: string;
}

/**
 * Writes pin text into the canvas, as typing in the export sheet does. A field left out stays as it
 * is; an empty string puts a field back on its suggestion (and clears the product page). Text over
 * Pinterest's limit is refused, never cut: the writer should shorten it.
 */
export function setPinText(doc: Composition, input: PinTextInput): void {
  if (input.productPage != null) {
    const clean = cleanProductUrl(input.productPage);
    if (input.productPage.trim() && !clean) throw new DraftError('The product page must be a web address, like https://shop.example/products/name.');
    if (clean) doc.product = clean;
    else delete doc.product;
  }
  for (const f of PIN_FIELDS) {
    const raw = input[f];
    if (raw == null) continue;
    const v = f === 'link' ? raw.trim() : raw.replace(/\r\n?/g, '\n').trim();
    if (!v) {
      if (doc.pin) delete doc.pin[f];
      continue;
    }
    if (v.length > PIN_LIMITS[f]) throw new DraftError(`${PIN_LABELS[f]} is ${v.length} characters; Pinterest allows ${PIN_LIMITS[f]}. Shorten it and try again.`);
    if (f === 'link' && !cleanProductUrl(v)) throw new DraftError('The link must be a web address.');
    doc.pin = { ...doc.pin, [f as PinField]: v };
  }
  if (doc.pin && !Object.keys(doc.pin).length) delete doc.pin;
}

export interface TextInput {
  /** The words on the image; '' takes the headline off. One or two lines ('\n' breaks). */
  headline?: string;
  headlinePlace?: string;
  /** The small label in a corner; '' takes it off. */
  badge?: string;
}

const PLACES: readonly HeadlinePlace[] = ['top', 'middle', 'bottom'];

/**
 * Sets the headline and badge words (their styling stays: the brand kit's, or the owner's). Turning
 * a top or bottom headline on or off, or moving it, changes the room the pages have, so the layout
 * preset is applied again then, sized with `measure`. Returns whether it re-arranged.
 */
export function setText(doc: Composition, input: TextInput, measure: Measure = roughMeasure): boolean {
  const before = overlaysOf(doc).headline;
  const was = { on: before.enabled, place: before.place };
  if (input.headlinePlace != null && !(PLACES as readonly string[]).includes(input.headlinePlace)) {
    throw new DraftError(`Headline place must be one of: ${PLACES.join(', ')}.`);
  }
  if (input.headline != null) {
    const lines = input.headline.replace(/\r\n?/g, '\n').split('\n').map(oneLine).filter(Boolean);
    if (lines.length > 2) throw new DraftError('A headline is one or two lines.');
    const text = lines.join('\n');
    if (text.length > HEADLINE_MAX_CHARS) throw new DraftError(`The headline is ${text.length} characters; the most is ${HEADLINE_MAX_CHARS}. Shorten it and try again.`);
    patchOverlay(doc, 'headline', text ? { enabled: true, text } : { enabled: false });
  }
  if (input.headlinePlace != null) patchOverlay(doc, 'headline', { place: input.headlinePlace as HeadlinePlace });
  if (input.badge != null) {
    const text = oneLine(input.badge);
    if (text.length > BADGE_MAX_CHARS) throw new DraftError(`The badge is ${text.length} characters; the most is ${BADGE_MAX_CHARS}. Shorten it and try again.`);
    patchOverlay(doc, 'badge', text ? { enabled: true, text } : { enabled: false });
  }
  const now = overlaysOf(doc).headline;
  const moved = was.on !== now.enabled || (now.enabled && was.place !== now.place);
  if (moved) applyArrangement(doc, arrangementOf(doc), measure);
  return moved;
}

/** A concise text summary of a draft project for Claude. */
export function describe(doc: Composition, name: string): string {
  const preset = PRESETS[doc.preset];
  const layoutName = ARRANGEMENT_NAMES[presetOf(arrangementOf(doc), doc.count)][doc.count];
  const shownIds = new Set(doc.slots.slice(0, doc.count).map((s) => s.imageId));
  const lines = [
    `Project: ${name}`,
    `Canvas: ${preset.label} (${doc.W}×${doc.H})`,
    `Layouts: ${doc.count} (${layoutName})`,
  ];
  for (let i = 0; i < doc.count; i++) {
    const s = doc.slots[i];
    const origin = s.source.kind === 'url' ? s.source.url : s.source.kind === 'sample' ? 'sample' : 'uploaded';
    lines.push(`  ${i + 1}. ${s.name} (${origin})`);
  }
  const waiting = (doc.media ?? []).filter((m) => !shownIds.has(m.imageId));
  if (waiting.length) {
    lines.push(`Media (not shown): ${waiting.map((m) => m.name).join(', ')}`);
  }
  lines.push(`Background: ${doc.background.type}`);
  const o = overlaysOf(doc);
  lines.push(`Headline: ${o.headline.enabled ? `“${oneLine(o.headline.text)}” (${o.headline.place})` : 'off'}`);
  lines.push(`Badge: ${o.badge.enabled ? `“${o.badge.text}”` : 'off'}`);
  lines.push(`Logo: ${o.watermark.enabled ? (o.watermark.kind === 'logo' ? o.watermark.imageName || 'on' : `“${o.watermark.text}”`) : 'off'}`);
  lines.push(`Product page: ${doc.product ?? 'not set (the pin has no link until it is)'}`);
  const { values, edited } = pinTextOf(doc);
  lines.push('Pin text:');
  for (const f of PIN_FIELDS) lines.push(`  ${PIN_LABELS[f]}${edited[f] ? '' : ' (suggested by rules, not written yet)'}: ${values[f] || '—'}`);
  return lines.join('\n');
}
