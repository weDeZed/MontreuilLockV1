// Mots de passe, jetons et redirections (lib/auth.js).
const h = require('./helpers');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../../lib/auth');

after(h.cleanup);

test('mot de passe haché et vérifié', () => {
  const stored = auth.hashPassword('motdepasse1');
  assert.ok(!stored.includes('motdepasse1'), 'jamais stocké en clair');
  assert.ok(auth.verifyPassword('motdepasse1', stored));
  assert.ok(!auth.verifyPassword('mauvais', stored));
  assert.ok(!auth.verifyPassword('motdepasse1', 'corrompu'));
});

test('deux hachages du même mot de passe diffèrent (sel aléatoire)', () => {
  assert.notEqual(auth.hashPassword('abc12345'), auth.hashPassword('abc12345'));
});

test('jetons aléatoires et uniques', () => {
  const a = auth.token(), b = auth.token();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]{20,}$/);
});

test('redirection après connexion : uniquement vers le site', () => {
  assert.equal(auth.safeNext('/compte'), '/compte');
  assert.equal(auth.safeNext('https://pirate.example'), '/');
  assert.equal(auth.safeNext('//pirate.example'), '/');
  assert.equal(auth.safeNext('/\\pirate.example'), '/');
  assert.equal(auth.safeNext(undefined), '/');
});
