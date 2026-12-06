// Petits comportements côté navigateur : copier, compte à rebours, confirmations.
(function () {
  // Retour arrière (cache du navigateur) : on recharge pour afficher l'état réel de l'inscription.
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });

  function copyText(text, btn) {
    var done = function () {
      var old = btn.textContent;
      btn.textContent = 'Copié ✓';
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


  // Feuille de match : ajout/suppression de buts, score et format en direct.
  var sheet = document.getElementById('sheet');
  if (sheet) {
    var teamSize = 11;
    var refresh = function () {
      ['A', 'B'].forEach(function (k) {
        var n = sheet.querySelectorAll('#goals' + k + ' .goal-row').length;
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
      var add = e.target.closest('[data-add-goal]');
      if (add) {
        var k = add.getAttribute('data-add-goal');
        var tpl = document.getElementById('tpl' + k);
        document.getElementById('goals' + k).appendChild(tpl.content.cloneNode(true));
        refresh();
        return;
      }
      var rm = e.target.closest('[data-remove-goal]');
      if (rm) { rm.closest('.goal-row').remove(); refresh(); }
    });
    sheet.addEventListener('change', refresh);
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
