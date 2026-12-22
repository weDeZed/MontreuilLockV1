// Petits comportements côté navigateur : copier, compte à rebours, confirmations.
(function () {
  // Retour arrière (cache du navigateur) : on recharge pour afficher l'état réel de l'inscription.
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });

  function copyText(text, btn) {
    var done = function () {
      var old = btn.textContent;
      btn.textContent = 'Copié';
      btn.classList.add('copied');
      setTimeout(function () { btn.textContent = old; btn.classList.remove('copied'); }, 1600);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(text); done(); });
    } else { fallback(text); done(); }
  }
  function fallback(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-copy]');
    if (!btn) return;
    e.preventDefault();
    var src = document.getElementById(btn.getAttribute('data-copy'));
    if (src) copyText(src.value !== undefined && src.tagName !== 'DIV' ? src.value : src.textContent, btn);
  });

  document.addEventListener('submit', function (e) {
    var msg = (e.submitter && e.submitter.getAttribute('data-ask')) || e.target.getAttribute('data-confirm');
    if (msg && !confirm(msg)) { e.preventDefault(); return; }
    // Évite les doubles envois (clic répété sur « Je participe »).
    var b = e.target.querySelector('button[type=submit]:not([name]), button:not([type]):not([name])');
    if (b && e.target.hasAttribute('data-once')) { setTimeout(function () { b.disabled = true; }, 0); }
  });

  // Compte à rebours jusqu'à l'ouverture des inscriptions ; recharge la page à l'heure dite.
  var cds = document.querySelectorAll('[data-until]');
  if (cds.length) {
    var offset = 0;
    var srv = document.querySelector('meta[name=server-time]');
    if (srv) offset = parseInt(srv.content, 10) - Date.now();
    var tick = function () {
      var now = Date.now() + offset;
      cds.forEach(function (el) {
        var left = parseInt(el.getAttribute('data-until'), 10) - now;
        if (left <= 0) {
          if (!el.dataset.reloaded) { el.dataset.reloaded = '1'; el.textContent = 'C’est ouvert !'; setTimeout(function () { location.reload(); }, 400); }
          return;
        }
        var s = Math.floor(left / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
        var p = function (n) { return (n < 10 ? '0' : '') + n; };
        el.textContent = (d ? d + 'j ' : '') + p(h) + ':' + p(m) + ':' + p(sec);
      });
    };
    tick(); setInterval(tick, 1000);
  }


  // Feuille de match : buts et passes décisives un par un (BUT / PASSE / CONTRE SON CAMP), score et format en direct.
  var sheet = document.getElementById('sheet');
  if (sheet) {
    var teamSize = 11;
    var dataEl = document.getElementById('sheetPlayers');
    var players = dataEl ? JSON.parse(dataEl.textContent) : [];
    var other = function (k) { return k === 'A' ? 'B' : 'A'; };
    var fillSelect = function (sel, first, list, keep) {
      sel.innerHTML = '';
      sel.appendChild(new Option(first, ''));
      list.forEach(function (p) { sel.appendChild(new Option(p.name, String(p.id))); });
      sel.value = list.some(function (p) { return String(p.id) === keep; }) ? keep : '';
    };
    // Met une ligne en cohérence avec son type : BUT et PASSE → joueur de l'équipe choisie ;
    // CSC → auteur de l'équipe adverse (le but est accordé à l'équipe choisie).
    var WHO = { but: ['Buteur', 'Choisir le buteur…'], passe: ['Passeur', 'Choisir le passeur…'], csc: ['Auteur du CSC', 'Choisir l’auteur…'] };
    var syncRow = function (row) {
      var mode = row.querySelector('[name=g_mode]').value;
      var own = mode === 'csc';
      var team = row.querySelector('[name=g_team]').value;
      var whoTeam = own ? other(team) : team;
      row.classList.toggle('is-csc', own);
      row.classList.toggle('is-pass', mode === 'passe');
      row.querySelectorAll('[data-mode]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.mode === mode)); });
      row.querySelectorAll('[data-team]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.team === team)); });
      row.querySelector('[data-team-label]').textContent = own ? 'But accordé à' : 'Équipe';
      row.querySelector('[data-scorer-label]').textContent = WHO[mode][0] + (own ? ' (équipe ' + whoTeam + ')' : '');
      var sc = row.querySelector('[name=g_scorer]');
      fillSelect(sc, WHO[mode][1], players.filter(function (p) { return p.team === whoTeam || (isSwitched(p) && p.team !== whoTeam); }), sc.value);
    };
    // « A changé d'équipe » : le joueur est proposé dans les deux équipes, avec la mention « (A → B) ».
    var isSwitched = function (p) {
      var box = sheet.querySelector('[data-switch="' + p.id + '"]');
      return box ? box.checked : p.switched;
    };
    players.forEach(function (p) { p.base = p.name; });
    var relabel = function () {
      players.forEach(function (p) { p.name = p.base + (isSwitched(p) ? ' (' + p.team + ' → ' + other(p.team) + ')' : ''); });
    };
    relabel();
    var refresh = function () {
      ['A', 'B'].forEach(function (k) {
        var n = 0;
        sheet.querySelectorAll('#goalRows [data-goal]').forEach(function (row) {
          if (row.querySelector('[name=g_mode]').value !== 'passe' && row.querySelector('[name=g_team]').value === k) n++;
        });
        document.getElementById('live' + k).textContent = n;
      });
      var pa = sheet.querySelectorAll('.presence[data-team=A] input:checked').length;
      var pb = sheet.querySelectorAll('.presence[data-team=B] input:checked').length;
      var info = document.getElementById('formatInfo');
      if (pa !== teamSize || pb !== teamSize) {
        info.hidden = false;
        info.textContent = pa + ' contre ' + pb + ' présents : ce match ne comptera pas pour les stats ni le classement.';
      } else { info.hidden = true; }
    };
    sheet.addEventListener('click', function (e) {
      var row = e.target.closest('[data-goal]');
      var mode = e.target.closest('[data-mode]');
      var team = e.target.closest('[data-team]');
      if (row && mode) { row.querySelector('[name=g_mode]').value = mode.dataset.mode; syncRow(row); refresh(); return; }
      if (row && team) { row.querySelector('[name=g_team]').value = team.dataset.team; syncRow(row); refresh(); return; }
      var add = e.target.closest('[data-add-goal]');
      if (add) {
        var list = document.getElementById('goalRows');
        list.appendChild(document.getElementById('goalTpl').content.cloneNode(true));
        var added = list.lastElementChild;
        added.querySelector('[name=g_mode]').value = add.dataset.addGoal || 'but';
        syncRow(added); refresh();
        added.querySelector('[name=g_scorer]').focus();
        return;
      }
      var rm = e.target.closest('[data-remove-goal]');
      if (rm) { rm.closest('[data-goal]').remove(); refresh(); }
    });
    sheet.addEventListener('change', function (e) {
      if (e.target.name === 'g_scorer') syncRow(e.target.closest('[data-goal]'));
      if (e.target.dataset && e.target.dataset.switch) { relabel(); sheet.querySelectorAll('#goalRows [data-goal]').forEach(syncRow); }
      refresh();
    });
    refresh();
  }

  // Inscription groupée à la saison : « Tout cocher ».
  var checkAll = document.getElementById('checkAll');
  if (checkAll) {
    checkAll.addEventListener('change', function () {
      document.querySelectorAll('.bulk-check').forEach(function (c) { c.checked = checkAll.checked; });
    });
  }

  // Limite le nombre de candidats cochés.
  document.querySelectorAll('[data-max]').forEach(function (box) {
    var max = parseInt(box.getAttribute('data-max'), 10);
    var out = box.parentElement.querySelector('[data-count]');
    var upd = function () {
      var n = box.querySelectorAll('input:checked').length;
      box.querySelectorAll('input:not(:checked)').forEach(function (i) { i.disabled = n >= max; });
      if (out) out.textContent = n + '/' + max;
    };
    box.addEventListener('change', upd); upd();
  });

  // ---------- Thème : header, menu, apparitions au défilement ----------
  var hdr = document.getElementById('hdr');
  if (hdr && hdr.classList.contains('overlay')) {
    var onScroll = function () { hdr.classList.toggle('scrolled', window.scrollY > 40); };
    window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
  }
  var menuBtn = document.querySelector('.hdr-menu');
  var menu = document.getElementById('menu');
  if (menuBtn && menu) {
    var setMenu = function (open) {
      menu.classList.toggle('open', open);
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      document.body.classList.toggle('menu-open', open);
      if (hdr) hdr.classList.toggle('scrolled', open || window.scrollY > 40);
    };
    menuBtn.addEventListener('click', function (e) { e.stopPropagation(); setMenu(!menu.classList.contains('open')); });
    document.addEventListener('click', function (e) { if (menu.classList.contains('open') && !menu.contains(e.target)) setMenu(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setMenu(false); });
  }
  if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    var targets = document.querySelectorAll('main > .card, main > .grid, main > section:not(.hero-x), .reveal');
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    targets.forEach(function (t) { t.classList.add('reveal'); io.observe(t); });
  }
})();

// Modale de déblocage de badge : apparition en fondu + zoom, reflet diagonal, puis le nom s'écrit.
(function () {
  var box = document.getElementById('unlock');
  if (!box) return;
  var items = Array.prototype.slice.call(box.querySelectorAll('.unlock-item'));
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var csrf = document.querySelector('input[name=_csrf]');
  var timers = [];
  var idx = 0;
  var later = function (fn, ms) { timers.push(setTimeout(fn, ms)); };

  function typeName(el, done) {
    var text = el.getAttribute('data-text') || '';
    if (reduced) { el.textContent = text; done(); return; }
    el.textContent = ''; el.classList.add('typing');
    var i = 0;
    (function step() {
      el.textContent = text.slice(0, ++i);
      if (i < text.length) later(step, 55); else { el.classList.remove('typing'); done(); }
    })();
  }
  function show(i) {
    timers.forEach(clearTimeout); timers = [];
    items.forEach(function (it, j) { it.classList.toggle('on', j === i); it.classList.remove('play', 'done'); });
    var it = items[i];
    var name = it.querySelector('.unlock-name');
    name.textContent = '';
    void it.offsetWidth; // relance les animations CSS
    it.classList.add('play');
    // Fondu + zoom (0,9 s), reflet (0,95 → 2,05 s), puis le nom s'écrit.
    later(function () { typeName(name, function () { it.classList.add('done'); it.querySelector('[data-unlock-next]').focus(); }); }, reduced ? 0 : 2100);
  }
  function close() {
    timers.forEach(clearTimeout);
    box.classList.remove('open');
    document.body.style.overflow = '';
    setTimeout(function () { box.hidden = true; }, 400);
    if (!csrf) return;
    var body = new URLSearchParams();
    body.append('_csrf', csrf.value);
    items.forEach(function (it) { body.append('keys', it.getAttribute('data-key')); });
    fetch('/compte/badges/vus', { method: 'POST', body: body, credentials: 'same-origin' });
  }
  box.addEventListener('click', function (e) {
    if (!e.target.closest('[data-unlock-next]')) return;
    var it = items[idx];
    if (!it.classList.contains('done')) { // clic pendant l'animation : on termine tout de suite
      timers.forEach(clearTimeout); timers = [];
      var n = it.querySelector('.unlock-name'); n.textContent = n.getAttribute('data-text'); n.classList.remove('typing');
      it.classList.add('done');
      return;
    }
    if (idx < items.length - 1) show(++idx); else close();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !box.hidden) close(); });
  box.hidden = false;
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(function () { box.classList.add('open'); show(0); });
})();

// Carrousel de cartes : boutons précédent / suivant (défilement d'une carte)
document.querySelectorAll('.carousel').forEach(function (car) {
  var track = car.querySelector('.track-x');
  car.querySelectorAll('[data-car]').forEach(function (b) {
    b.addEventListener('click', function () {
      var card = track.querySelector('.ccard');
      var step = card ? card.getBoundingClientRect().width + 16 : track.clientWidth * .8;
      track.scrollBy({ left: step * Number(b.dataset.car), behavior: 'smooth' });
    });
  });
});
