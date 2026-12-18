// Formatage des dates, échappement HTML et petits affichages (lib/format.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.TZ = 'Europe/Paris';
const fmt = require('../../lib/format');

test('dates en français', () => {
  assert.equal(fmt.dateLong('2026-12-19'), 'samedi 19 décembre 2026');
  assert.equal(fmt.dateShort('2026-12-19'), 'sam. 19 déc.');
  assert.equal(fmt.dateLong(''), '');
  assert.equal(fmt.timeFr('10:30'), '10h30');
});

test('champ datetime-local : aller-retour sans perte', () => {
  const ms = fmt.fromLocalInput('2026-12-19T09:05');
  assert.equal(fmt.toLocalInput(ms), '2026-12-19T09:05');
  assert.equal(fmt.fromLocalInput('pas une date'), null);
  assert.equal(fmt.fromLocalInput(''), null);
});

test('today() renvoie AAAA-MM-JJ', () => {
  assert.match(fmt.today(), /^\d{4}-\d{2}-\d{2}$/);
});

test('échappement HTML : pas d’injection possible', () => {
  assert.equal(fmt.esc('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(fmt.esc(null), '');
  assert.ok(!fmt.jsonScript({ a: '</script>' }).includes('</script>'), 'JSON intégrable dans une balise <script>');
});

test('lien joueur : membre, invité, pseudo dangereux', () => {
  assert.equal(fmt.plink({ pseudo: 'DeZed', user_id: 1 }), '<a href="/joueur/DeZed">DeZed</a>');
  assert.ok(fmt.plink({ pseudo: 'Copain', user_id: null, guest_name: 'Copain' }).includes('invité'));
  assert.ok(!fmt.plink({ pseudo: '<b>x</b>', user_id: 2 }).includes('<b>'));
});

test('postes préférés : seuls G, D, M, A sont affichés', () => {
  const html = fmt.pos('GAZ');
  assert.ok(html.includes('pos-G') && html.includes('pos-A'));
  assert.ok(!html.includes('pos-Z'));
});
