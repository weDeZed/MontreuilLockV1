// Outil de composition : deux terrains, glisser-déposer (souris et doigt) ou « toucher un joueur puis un poste ».
(function () {
  var root = document.getElementById('compo');
  if (!root) return;
  var data = JSON.parse(root.getAttribute('data-json'));
  var players = data.players;
  var formation = { A: data.formation.A, B: data.formation.B };
  var POS = { G: 'Gardien', D: 'Défense', M: 'Milieu', A: 'Attaque' };
  var form = document.getElementById('compoForm');
  var layoutInput = document.getElementById('layoutInput');
  var pool = document.getElementById('pool');
  var selected = null; // id du joueur sélectionné (mode toucher)
  var dirty = false;

  var byId = function (id) { return players.find(function (p) { return p.id === id; }); };
  var FREE = 'libre';
  var isFree = function (team) { return formation[team] === FREE; };
  var layoutOf = function (f) { return data.layouts[f] || data.layouts['4-4-2']; };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var at = function (team, slot) { return players.find(function (p) { return p.team === team && p.slot === slot; }); };
  var initials = function (name) {
    var parts = name.trim().split(/[\s_.\-]+/).filter(Boolean);
    if (parts.length === 1 && parts[0].length <= 3) return parts[0].toUpperCase();
    return ((parts[0] || '?')[0] + (parts[1] ? parts[1][0] : (parts[0] || '').slice(1, 2))).toUpperCase();
  };
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function posTags(p) {
    var wrap = el('span', 'chip-pos');
    p.pos.split('').forEach(function (k) { if (POS[k]) { var t = el('span', 'pos pos-' + k, k); t.title = POS[k]; wrap.appendChild(t); } });
    return wrap;
  }

  // ---------- Rendu ----------
  function chip(p) {
    var c = el('div', 'chip' + (p.guest ? ' guest' : '') + (p.team ? ' t' + p.team : '') + (p.wait ? ' wait' : '') + (selected === p.id ? ' sel' : ''));
    c.setAttribute('data-id', p.id);
    c.appendChild(el('span', 'chip-name', p.name));
    c.appendChild(posTags(p));
    return c;
  }

  function tokenFor(p, team, type) {
    var tok = el('div', 'token t' + team + (p.guest ? ' guest' : '') + (selected === p.id ? ' sel' : '') + (type && p.pos.indexOf(type) >= 0 ? ' fit' : ''));
    tok.setAttribute('data-id', p.id);
    tok.appendChild(el('span', 'token-dot', initials(p.name)));
    tok.appendChild(el('span', 'token-name', p.name));
    tok.title = p.name + (p.guest ? ' (invité)' : '') + (p.pos ? ' — postes : ' + p.pos.split('').map(function (k) { return POS[k]; }).join(', ') : '');
    return tok;
  }

  function renderPitch(team) {
    var pitch = root.querySelector('[data-pitch="' + team + '"]');
    pitch.querySelectorAll('.slot, .free-hint').forEach(function (n) { n.remove(); });
    pitch.classList.toggle('free', isFree(team));
    if (isFree(team)) {
      // Placement libre : chaque joueur est posé à ses coordonnées (en % du terrain).
      var def = layoutOf('4-4-2');
      var onPitch = players.filter(function (p) { return p.team === team && p.slot !== null; });
      onPitch.forEach(function (p) {
        var w = el('div', 'slot filled');
        w.style.left = (p.x !== null && p.x !== undefined ? p.x : def[p.slot].x) + '%';
        w.style.top = (p.y !== null && p.y !== undefined ? p.y : def[p.slot].y) + '%';
        w.appendChild(tokenFor(p, team, null));
        pitch.appendChild(w);
      });
      if (!onPitch.length) pitch.appendChild(el('div', 'free-hint', 'Placement libre : dépose ou touche n’importe où'));
      return;
    }
    layoutOf(formation[team]).forEach(function (s) {
      var p = at(team, s.slot);
      var slot = el('div', 'slot' + (p ? ' filled' : '') + (s.type === 'G' ? ' gk' : ''));
      slot.style.left = s.x + '%';
      slot.style.top = s.y + '%';
      slot.setAttribute('data-team', team);
      slot.setAttribute('data-slot', s.slot);
      if (p) {
        slot.appendChild(tokenFor(p, team, s.type));
      } else {
        slot.appendChild(el('span', 'slot-empty', s.type));
        slot.title = POS[s.type];
      }
      pitch.appendChild(slot);
    });
  }

  function render() {
    // Un joueur dont le poste n'existe plus dans le schéma part sur le banc de son équipe.
    players.forEach(function (p) { if (p.team && p.slot !== null && p.slot > 10) p.slot = null; });
    ['A', 'B'].forEach(function (team) {
      renderPitch(team);
      var bench = root.querySelector('.teambench[data-team="' + team + '"] .chips');
      bench.innerHTML = '';
      players.filter(function (p) { return p.team === team && p.slot === null; }).forEach(function (p) { bench.appendChild(chip(p)); });
      var n = players.filter(function (p) { return p.team === team; }).length;
      document.querySelectorAll('[data-count="' + team + '"]').forEach(function (c) { c.textContent = n; });
    });
    pool.innerHTML = '';
    var free = players.filter(function (p) { return !p.team; });
    free.forEach(function (p) { pool.appendChild(chip(p)); });
    if (!free.length) pool.appendChild(el('span', 'pool-empty', 'Tout le monde est placé.'));
    document.getElementById('poolCount').textContent = free.length;
    var sel = selected !== null ? byId(selected) : null;
    document.getElementById('poolTip').textContent = sel
      ? (sel.team ? 'Touche ici pour retirer ' + sel.name : 'Touche le terrain pour placer ' + sel.name)
      : 'Glisse un joueur sur un poste';
    root.classList.toggle('selecting', !!sel);
    root.querySelector('.compo-pool').classList.toggle('armed', !!(sel && sel.team));
    layoutInput.value = JSON.stringify(players.map(function (p) { return { id: p.id, team: p.team, slot: p.slot, x: p.x, y: p.y }; }));
  }

  // ---------- Déplacements ----------
  // target : { team, slot } (poste), { team, free, x, y } (terrain libre), { team, bench: true } (remplaçants) ou { pool: true }.
  function move(id, target) {
    var p = byId(id);
    if (!p) return;
    var from = { team: p.team, slot: p.slot, x: p.x, y: p.y };
    if (target.pool) { p.team = null; p.slot = null; }
    else if (target.bench) { p.team = target.team; p.slot = null; }
    else if (target.free) {
      if (!(p.team === target.team && p.slot !== null)) {
        var used = players.filter(function (q) { return q !== p && q.team === target.team && q.slot !== null; }).map(function (q) { return q.slot; });
        var idx = -1;
        for (var i = 0; i < 11; i++) if (used.indexOf(i) < 0) { idx = i; break; }
        if (idx < 0) { alert('11 joueurs maximum sur le terrain : mets-en un sur le banc d’abord.'); return; }
        p.team = target.team; p.slot = idx;
      }
      p.x = target.x; p.y = target.y;
    } else {
      var other = at(target.team, target.slot);
      if (other === p) return;
      if (other) { other.team = from.team; other.slot = from.slot; other.x = from.x; other.y = from.y; } // échange
      p.team = target.team; p.slot = target.slot;
    }
    selected = null;
    dirty = true;
    render();
  }

  function targetOf(node, cx, cy) {
    if (!node) return null;
    var fp = node.closest('.pitch.free');
    if (fp && root.contains(fp)) {
      var b = fp.getBoundingClientRect();
      return {
        team: fp.getAttribute('data-pitch'), free: true, node: fp,
        x: Math.round(clamp((cx - b.left) / b.width * 100, 5, 95) * 10) / 10,
        y: Math.round(clamp((cy - b.top) / b.height * 100, 4, 96) * 10) / 10,
      };
    }
    var slot = node.closest('.slot');
    if (slot) return { team: slot.getAttribute('data-team'), slot: parseInt(slot.getAttribute('data-slot'), 10), node: slot };
    var zone = node.closest('.dropzone');
    if (!zone || !root.contains(zone)) return null;
    if (zone.getAttribute('data-zone') === 'pool') return { pool: true, node: zone };
    return { team: zone.getAttribute('data-team'), bench: true, node: zone };
  }

  // ---------- Glisser-déposer (pointer events : souris, stylet et doigt) ----------
  var drag = null;
  var suppressClick = false;
  root.addEventListener('pointerdown', function (e) {
    var src = e.target.closest('[data-id]');
    if (!src || (e.pointerType === 'mouse' && e.button !== 0)) return;
    drag = { id: parseInt(src.getAttribute('data-id'), 10), src: src, x: e.clientX, y: e.clientY, pid: e.pointerId, active: false, ghost: null, over: null };
  });
  window.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.pid) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
      drag.active = true;
      var p = byId(drag.id);
      var g = el('div', 'drag-ghost t' + (p.team || 'x'));
      g.appendChild(el('span', 'token-dot', initials(p.name)));
      g.appendChild(el('span', 'token-name', p.name));
      document.body.appendChild(g);
      drag.ghost = g;
      drag.src.classList.add('dragging');
      root.classList.add('is-dragging');
      try { drag.src.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
    e.preventDefault();
    drag.ghost.style.transform = 'translate(' + (e.clientX - 26) + 'px,' + (e.clientY - 26) + 'px)';
    var t = targetOf(document.elementFromPoint(e.clientX, e.clientY), e.clientX, e.clientY);
    var node = t ? t.node : null;
    if (drag.over !== node) {
      if (drag.over) drag.over.classList.remove('over');
      if (node) node.classList.add('over');
      drag.over = node;
    }
  }, { passive: false });
  function endDrag(e, cancel) {
    if (!drag || e.pointerId !== drag.pid) return;
    var d = drag;
    drag = null;
    if (!d.active) return;
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 50);
    d.ghost.remove();
    d.src.classList.remove('dragging');
    root.classList.remove('is-dragging');
    if (d.over) d.over.classList.remove('over');
    if (cancel) return;
    var t = targetOf(document.elementFromPoint(e.clientX, e.clientY), e.clientX, e.clientY);
    if (t) move(d.id, t);
  }
  window.addEventListener('pointerup', function (e) { endDrag(e, false); });
  window.addEventListener('pointercancel', function (e) { endDrag(e, true); });

  // ---------- Toucher un joueur puis un poste ----------
  root.addEventListener('click', function (e) {
    if (suppressClick) return;
    var item = e.target.closest('[data-id]');
    var t = targetOf(e.target, e.clientX, e.clientY);
    if (item) {
      var id = parseInt(item.getAttribute('data-id'), 10);
      if (selected === id) { selected = null; render(); return; }
      // Joueur sélectionné + touche un joueur placé sur le terrain : échange.
      if (selected !== null && item.classList.contains('token') && t && t.slot !== undefined) { move(selected, t); return; }
      selected = id;
      render();
      return;
    }
    if (selected !== null && t) move(selected, t);
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && selected !== null) { selected = null; render(); } });

  // ---------- Schémas ----------
  root.querySelectorAll('[data-formation]').forEach(function (sel) {
    var team = sel.getAttribute('data-formation');
    data.formations.forEach(function (f) {
      var o = el('option', '', f === FREE ? 'Libre' : f);
      o.value = f;
      if (f === formation[team]) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', function () {
      var before = formation[team], after = sel.value;
      var onPitch = players.filter(function (p) { return p.team === team && p.slot !== null; });
      if (after === FREE && before !== FREE) {
        // On garde la forme du schéma comme point de départ du placement libre.
        var L = layoutOf(before);
        onPitch.forEach(function (p) { p.x = L[p.slot].x; p.y = L[p.slot].y; });
      } else if (before === FREE && after !== FREE) {
        // Retour à un schéma : chaque joueur prend le poste le plus proche, de l'arrière vers l'avant.
        var def = layoutOf('4-4-2');
        var py = function (p) { return p.y !== null && p.y !== undefined ? p.y : def[p.slot].y; };
        var px = function (p) { return p.x !== null && p.x !== undefined ? p.x : def[p.slot].x; };
        onPitch.sort(function (a, b) { return py(b) - py(a) || px(a) - px(b); });
        var slots = layoutOf(after).slice().sort(function (a, b) { return b.y - a.y || a.x - b.x; });
        onPitch.forEach(function (p, i) { p.slot = slots[i].slot; p.x = null; p.y = null; });
      }
      formation[team] = after;
      dirty = true;
      render();
    });
  });

  // ---------- Équipe affichée (téléphone) ----------
  document.querySelectorAll('[data-show]').forEach(function (b) {
    if (b === root) return;
    b.addEventListener('click', function () {
      root.setAttribute('data-show', b.getAttribute('data-show'));
      document.querySelectorAll('.compo-switch [data-show]').forEach(function (x) { x.classList.toggle('on', x === b); });
    });
  });

  document.getElementById('clearAll').addEventListener('click', function () {
    if (!confirm('Retirer tous les joueurs des équipes ?')) return;
    players.forEach(function (p) { p.team = null; p.slot = null; });
    selected = null;
    dirty = true;
    render();
  });

  // Confirmation des actions qui remplacent la composition, et alerte si on quitte sans enregistrer.
  // (la confirmation data-ask est gérée par app.js, qui annule l'envoi si besoin)
  form.addEventListener('submit', function (e) {
    var was = dirty;
    dirty = false;
    setTimeout(function () { if (e.defaultPrevented) dirty = was; }, 0);
  });
  window.addEventListener('beforeunload', function (e) { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  render();
})();
