// Formatage des dates et nombres en français (fuseau Europe/Paris par défaut).
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function parseDate(d) {
  const [y, m, day] = String(d).split('-').map(Number);
  return new Date(y, m - 1, day);
}
function dateLong(d) {
  if (!d) return '';
  const x = parseDate(d);
  return `${DAYS[x.getDay()]} ${x.getDate()} ${MONTHS[x.getMonth()]} ${x.getFullYear()}`;
}
function dateShort(d) {
  if (!d) return '';
  const x = parseDate(d);
  return `${DAYS[x.getDay()].slice(0, 3)}. ${x.getDate()} ${MONTHS_SHORT[x.getMonth()]}`;
}
const timeFr = (t) => (t ? String(t).replace(':', 'h') : '');
function dateTimeFr(ms) {
  if (!ms) return '';
  const x = new Date(ms);
  return `${DAYS[x.getDay()]} ${x.getDate()} ${MONTHS[x.getMonth()]} à ${String(x.getHours()).padStart(2, '0')}h${String(x.getMinutes()).padStart(2, '0')}`;
}
// Valeur pour un champ <input type="datetime-local">.
function toLocalInput(ms) {
  if (!ms) return '';
  const x = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`;
}
function fromLocalInput(v) {
  if (!v) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
}
const today = () => {
  const x = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
};
const num = (n, d = 2) => Number(n || 0).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON à placer dans une balise <script type="application/json"> (« < » échappé).
const jsonScript = (v) => JSON.stringify(v).replace(/</g, String.fromCharCode(92) + 'u003c');
// Étiquette « invité » : ses stats s'affichent dans le résultat du match mais ne comptent pas au classement.
const GUEST_TAG = '<span class="guest-tag" title="Invité : ses stats ne comptent pas au classement">invité</span>';
const isGuest = (r) => !!(r && (r.is_guest || (r.user_id === null && r.guest_name)));
// Nom d'un joueur : lien vers sa fiche, ou nom + étiquette « invité » pour un invité sans compte.
function plink(r) {
  if (!r || !r.pseudo) return '<span class="muted">?</span>';
  if (isGuest(r)) return `<span class="guest">${esc(r.pseudo)} ${GUEST_TAG}</span>`;
  return `<a href="/joueur/${encodeURIComponent(r.pseudo)}">${esc(r.pseudo)}</a>`;
}
// Petites étiquettes de postes préférés (G, D, M, A).
const POS_LABELS = { G: 'Gardien', D: 'Défense', M: 'Milieu', A: 'Attaque' };
function pos(p) {
  return String(p || '').split('').filter((k) => POS_LABELS[k]).map((k) => `<span class="pos pos-${k}" title="${POS_LABELS[k]}">${k}</span>`).join('');
}

module.exports = { esc, jsonScript, plink, isGuest, GUEST_TAG, pos, POS_LABELS, dateLong, dateShort, timeFr, dateTimeFr, toLocalInput, fromLocalInput, today, num };
