// Badges de succès dessinés en SVG (aucun emoji, aucune image externe).
// Forme du cadre = catégorie, couleur métal = rareté, centre = icône au trait fin ou grand chiffre.

// Catégories : forme du cadre (tracé plein cadre dans une boîte 0..100).
const CATEGORIES = {
  attaque: { label: 'Attaque', shape: '<circle cx="50" cy="50" r="48" vector-effect="non-scaling-stroke"/>' },
  defense: { label: 'Défense', shape: '<path d="M50 2L91.57 26V74L50 98L8.43 74V26Z" vector-effect="non-scaling-stroke"/>' },
  leadership: { label: 'Leadership', shape: '<path d="M50 2L92 14V48C92 74 74 90 50 98C26 90 8 74 8 48V14Z" vector-effect="non-scaling-stroke"/>' },
  assiduite: { label: 'Assiduité', shape: '<path d="M50 2L98 50L50 98L2 50Z" vector-effect="non-scaling-stroke"/>' },
};

// Raretés : une couleur métal (foncé / clair).
const TIERS = {
  bronze: { label: 'Bronze', dark: '#993C1D', light: '#F5C4B3' },
  argent: { label: 'Argent', dark: '#888780', light: '#F1EFE8' },
  or: { label: 'Or', dark: '#BA7517', light: '#FAC775', dotted: true },
  platine: { label: 'Platine', dark: '#B5D4F4', light: '#FFFFFF', dotted: true },
};
const LOCKED = { dark: '#3a3a3a', light: '#8a8a8a' };

// Icônes au trait fin, grille 24×24, dans le style Tabler Icons (outline).
const ICONS = {
  ball: '<circle cx="12" cy="12" r="9"/><path d="M12 7l4.76 3.45l-1.76 5.55h-6l-1.76-5.55z"/><path d="M12 7v-4m3 13l2.5 3m-.74-8.55l3.74-1.45m-11.44 7.05l-2.56 2.95m.74-8.55l-3.74-1.45"/>',
  calendar: '<path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2z"/><path d="M16 3v4M8 3v4M4 11h16"/><path d="M9 16l2 2l4-4"/>',
  assist: '<path d="M15 14l4-4l-4-4"/><path d="M19 10h-11a4 4 0 1 0 0 8h1"/>',
  bolt: '<path d="M13 3v7h6l-8 11v-7h-6l8-11"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10"/><path d="M17 4v8a5 5 0 0 1-10 0v-8"/><circle cx="5" cy="9" r="2"/><circle cx="19" cy="9" r="2"/>',
  shield: '<path d="M12 3a12 12 0 0 0 8.5 3a12 12 0 0 1-8.5 15a12 12 0 0 1-8.5-15a12 12 0 0 0 8.5-3"/>',
  star: '<path d="M12 17.75l-6.17 3.25l1.18-6.88l-5-4.87l6.9-1l3.09-6.25l3.09 6.25l6.9 1l-5 4.87l1.18 6.88z"/>',
  crown: '<path d="M12 6l4 6l5-4l-2 10h-14l-2-10l5 4z"/>',
  medal: '<path d="M12 4v3M8 4v6M16 4v6"/><path d="M12 18.5l-3 1.5l.5-3.5l-2-2l3-.5l1.5-3l1.5 3l3 .5l-2 2l.5 3.5z"/>',
  lock: '<path d="M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2z"/><path d="M11 16a1 1 0 1 0 2 0a1 1 0 0 0-2 0"/><path d="M8 11v-4a4 4 0 1 1 8 0v4"/>',
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let seq = 0;
const scaled = (k) => `transform="translate(50 50) scale(${k}) translate(-50 -50)"`;

// SVG d'un badge. b : { key, cat, tier, num?, icon?, earned, prog? } ; opts.progress : afficher l'anneau (verrouillé).
function svg(b, opts = {}) {
  const cat = CATEGORIES[b.cat] || CATEGORIES.attaque;
  const tier = TIERS[b.tier] || TIERS.bronze;
  const locked = !b.earned && !opts.forceEarned;
  const col = locked ? LOCKED : tier;
  const id = `bg${++seq}`;
  const ns = 'vector-effect="non-scaling-stroke"';
  const parts = [];
  parts.push(`<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${col.light}"/><stop offset="1" stop-color="${col.dark}"/></linearGradient></defs>`);
  // Trait extérieur fin (1px), puis cadre intérieur épais (2px) sur fond quasi noir.
  parts.push(`<g fill="none" stroke="${col.dark}" stroke-width="1">${cat.shape}</g>`);
  parts.push(`<g fill="#0c0c0c" stroke="url(#${id})" stroke-width="2" ${scaled(0.86)}>${cat.shape}</g>`);
  if (tier.dotted && !locked) parts.push(`<g fill="none" stroke="${col.light}" stroke-opacity=".7" stroke-width="1" stroke-dasharray="1 3" stroke-linecap="round" ${scaled(0.74)}>${cat.shape}</g>`);
  // Centre : cadenas si verrouillé, sinon grand chiffre ou icône.
  const small = b.cat === 'assiduite' ? 0.82 : 1;
  if (locked) {
    parts.push(`<svg x="36" y="36" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="${col.light}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS.lock}</svg>`);
  } else if (b.num !== undefined) {
    const n = String(b.num);
    const size = (n.length >= 3 ? 30 : n.length === 2 ? 40 : 48) * small;
    parts.push(`<text x="50" y="${b.cat === 'leadership' ? 50 : 52}" text-anchor="middle" dominant-baseline="central" class="bdg-num" font-size="${size}" fill="${col.light}">${esc(n)}</text>`);
  } else {
    const s = 34 * small;
    parts.push(`<svg x="${50 - s / 2}" y="${(b.cat === 'leadership' ? 48 : 50) - s / 2}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${col.light}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[b.icon] || ICONS.star}</svg>`);
  }
  // Anneau de progression (verrouillé) : stroke-dasharray sur une longueur normalisée à 100.
  if (locked && opts.progress !== false && b.prog) {
    const pct = Math.max(0, Math.min(100, Math.round((b.prog[0] / b.prog[1]) * 100)));
    parts.push(`<circle cx="50" cy="50" r="56" fill="none" stroke="#ffffff" stroke-opacity=".1" stroke-width="2" ${ns}/>`);
    if (pct > 0) parts.push(`<circle class="bdg-ring" cx="50" cy="50" r="56" fill="none" stroke="#bdbdbd" stroke-width="2" stroke-linecap="round" pathLength="100" stroke-dasharray="${pct} 100" transform="rotate(-90 50 50)" ${ns}/>`);
  }
  const title = opts.title === false ? '' : `<title>${esc(b.label)}${locked ? ' (verrouillé)' : ''}</title>`;
  return `<svg class="bdg-svg${locked ? ' locked' : ''}" viewBox="-10 -10 120 120" role="img" aria-label="${esc(b.label)}${locked ? ' (verrouillé)' : ''}" focusable="false">${title}${parts.join('')}</svg>`;
}

// Texte d'avancement d'un badge verrouillé, ex. « 64/100 matchs ».
function progressText(b) {
  if (!b.prog) return '';
  return `${Math.min(b.prog[0], b.prog[1])}/${b.prog[1]}${b.unit ? ' ' + b.unit : ''}`;
}

module.exports = { svg, progressText, CATEGORIES, TIERS, ICONS };
