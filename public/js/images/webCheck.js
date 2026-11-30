// webCheck.js - which figures go to the external image service (AI-generated image detection, reverse image search
// on the web). Its checks are paid per figure, and PJPS spends them only on scientific images and diagrams:
// histopathology / pathophysiology pictures, micrographs (light, fluorescence, SEM, TEM, AFM), photographs, blots and
// gels, schematic diagrams, graphical abstracts and study flowcharts. Graphs, plots, spectra, charts and tables are
// never sent (30 Nov 2026).
//
// A figure is sent when (a) its pixels are photographic: a panel whose smooth areas carry the noise every camera,
// scanner and microscope leaves (a drawn graph's fills and rendered colour gradients are exact), or (b) its caption
// names an image or a scientific diagram. Measured on 57 figures of PJPS manuscripts (30 Nov 2026): every histology,
// micrograph, photograph and blot figure and every diagram sent; none of the 24 response-surface / contour plots, the
// bar and line charts, the FTIR and TG curves or the tables.
import { resizeRGBA } from './engine.js';

// what a caption names: a picture of tissue, cells or material, or a drawn scientific diagram
const IMAGE_WORDS = /\b(?:histolog\w*|histopatholog\w*|patholog\w*|H\s*&\s*E|ha?ematoxylin|eosin|stain(?:ed|ing|s)?|immunohisto\w*|IHC|immunofluoresc\w*|confocal|micrographs?|microscop\w*|magnification|scanning electron|transmission electron|TEM|AFM|photographs?|photos?|images?|western blots?|immunoblots?|blots?|electrophoresis|agarose|(?:tissue|tissues|histological|paraffin|cross)[- ]sections?|morpholog\w*|lesions?|colon(?:y|ies)|scratch|smears?|fundus|radiograph\w*|x-ray|CT scans?|MRI|ultrasound|endoscop\w*|dermoscop\w*)\b|\b\d{2,4}\s?[x×]\b|\bSEM\s+(?:images?|micrographs?|analysis|photographs?|of)\b/i;
const DIAGRAM_WORDS = /\b(?:graphical abstract|graphical representation|schematic\w*|schemes?|diagrams?|illustrat\w*|mechanisms?|pathways?|pathophysiolog\w*|flow ?charts?|flow diagram|experimental design|study design|research design|workflow|overview of the study)\b/i;
const TABLE_CAPTION = /^\s*table\s*[\dIVX]+/i;
// "mean ± SEM" is the standard error, not a scanning electron microscope
const cleanCaption = t => String(t || '').replace(/(?:mean\s*)?(?:±|\+\/-|\+-)\s*(?:S\.?E\.?M\.?|SD)\b/gi, ' ').replace(/standard error of (?:the )?mean\s*\(SEM\)/gi, ' ');

const PHOTO_TYPES = new Set(['photo', 'histology', 'blot', 'fluorescence', 'grayscale']);

/**
 * Smooth areas of a panel: { flat: share of its non-white pixels in smooth areas, exact: share of those without any
 * noise, ink: share of non-white pixels }. A photograph's smooth areas are noisy (exact low) or it has no smooth area
 * at all (dense texture: tissue); a drawn graph's are exact.
 */
export function smoothness(img, box) {
  const k = Math.min(1, 600 / Math.max(box.w, box.h));
  const sm = resizeRGBA(img, Math.max(8, box.w * k), Math.max(8, box.h * k), box);
  const w = sm.width, h = sm.height, d = sm.data;
  let ink = 0, flat = 0, exact = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, p = i * 4;
    if (d[p] > 240 && d[p + 1] > 240 && d[p + 2] > 240) continue;
    ink++;
    let smooth = true, lap = 0;
    for (let c = 0; c < 3 && smooth; c++) {
      const v = d[p + c];
      let lo = v, hi = v;
      for (const q of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) { const u = d[q * 4 + c]; if (u < lo) lo = u; if (u > hi) hi = u; }
      if (hi - lo > 16) smooth = false;
      else lap = Math.max(lap, Math.abs(4 * v - d[(i - 1) * 4 + c] - d[(i + 1) * 4 + c] - d[(i - w) * 4 + c] - d[(i + w) * 4 + c]));
    }
    if (!smooth) continue;
    flat++;
    if (lap <= 2) exact++;
  }
  const inner = Math.max(1, (w - 2) * (h - 2));
  return { flat: ink ? flat / ink : 0, exact: flat ? exact / flat : 1, ink: ink / inner };
}

/** Is a panel photographic (camera, microscope or scanner) rather than drawn? */
export function photographic(img, box, type) {
  if (!PHOTO_TYPES.has(type)) return false;
  const s = smoothness(img, box);
  return s.flat >= 0.05 ? s.exact < 0.5 : s.ink > 0.4;
}

/**
 * Should this figure go to the external image service? img: the figure's pixels ({ width, height, data });
 * panels: its panels [{ box, type, blank }] (Module 5 analysis); captionText: its caption.
 * -> { send, kind: 'image' | 'diagram' | 'table' | 'graph', why }
 */
export function webCheckKind(img, panels = [], captionText = '') {
  const area = img.width * img.height || 1;
  let shots = 0, shotArea = 0;
  for (const p of panels) {
    if (p.blank || !p.box) continue;
    if (photographic(img, p.box, p.type)) { shots++; shotArea += p.box.w * p.box.h; }
  }
  if (shots >= 2 || shotArea >= 0.1 * area) return { send: true, kind: 'image', why: 'photographic panels (tissue, cells, material, blot or photograph)' };
  const cap = cleanCaption(captionText);
  if (TABLE_CAPTION.test(cap)) return { send: false, kind: 'table', why: 'a table' };
  if (DIAGRAM_WORDS.test(cap)) return { send: true, kind: 'diagram', why: 'a scientific diagram (from its caption)' };
  if (IMAGE_WORDS.test(cap)) return { send: true, kind: 'image', why: 'a scientific image (from its caption)' };
  return { send: false, kind: 'graph', why: 'a graph, chart or drawing' };
}
