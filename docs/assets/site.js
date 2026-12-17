(function () {
  'use strict';
  var REPO = 'nisalya44/UniDesk_App', root = document.documentElement;

  /* Light / dark switch. The saved choice wins; otherwise the device setting is used. */
  var btn = document.querySelector('.theme-toggle');
  function paint(t) {
    root.dataset.theme = t;
    var m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'light' ? '#f5f4fc' : '#0c0f20';
    if (btn) { btn.setAttribute('aria-label', t === 'light' ? 'Switch to dark mode' : 'Switch to light mode'); btn.title = btn.getAttribute('aria-label'); }
  }
  paint(root.dataset.theme || 'dark');
  if (btn) btn.addEventListener('click', function () {
    var next = root.dataset.theme === 'light' ? 'dark' : 'light';
    try { localStorage.setItem('ud-theme', next); } catch (e) { /* private mode: still switch for this visit */ }
    paint(next);
  });
  try {
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', function (e) {
      if (!localStorage.getItem('ud-theme')) paint(e.matches ? 'light' : 'dark');
    });
  } catch (e) { /* older browsers */ }

  /* Mobile menu */
  var mb = document.querySelector('.menu-btn'), nav = document.querySelector('.site-nav');
  if (mb && nav) {
    mb.addEventListener('click', function () { var o = nav.classList.toggle('open'); mb.setAttribute('aria-expanded', o); });
    nav.addEventListener('click', function (e) { if (e.target.tagName === 'A') { nav.classList.remove('open'); mb.setAttribute('aria-expanded', 'false'); } });
  }

  /* Missing screenshots show a tidy placeholder instead of a broken image. */
  document.querySelectorAll('.shot img').forEach(function (img) {
    var fail = function () { img.parentElement.classList.add('missing'); };
    if (img.complete && img.naturalWidth === 0) fail();
    img.addEventListener('error', fail);
  });
  var dlg = document.getElementById('zoom');
  if (dlg) {
    var big = dlg.querySelector('img');
    document.addEventListener('click', function (e) {
      var img = e.target.closest && e.target.closest('.shot img');
      if (img && typeof dlg.showModal === 'function') { big.src = img.currentSrc || img.src; big.alt = img.alt; dlg.showModal(); }
    });
    dlg.addEventListener('click', function () { dlg.close(); });
  }

  /* Highlight the current chapter in the table of contents. */
  var links = [].slice.call(document.querySelectorAll('.toc a[href^="#"]'));
  if (links.length && 'IntersectionObserver' in window) {
    var map = {}; links.forEach(function (a) { map[a.getAttribute('href').slice(1)] = a; });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting && map[en.target.id]) { links.forEach(function (a) { a.classList.remove('on'); }); map[en.target.id].classList.add('on'); }
      });
    }, { rootMargin: '-90px 0px -70% 0px' });
    Object.keys(map).forEach(function (id) { var s = document.getElementById(id); if (s) io.observe(s); });
  }

  /* Download buttons follow the newest GitHub release. If GitHub cannot be reached they open the releases page. */
  var needsRelease = document.querySelector('.js-download,.js-releases,.js-version');
  if (!needsRelease || !window.fetch) return;
  function fmtSize(b) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  function fmtDate(s) { try { return new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }); } catch (e) { return ''; } }
  fetch('https://api.github.com/repos/' + REPO + '/releases?per_page=10', { headers: { Accept: 'application/vnd.github+json' } })
    .then(function (r) { if (!r.ok) throw new Error('lookup failed'); return r.json(); })
    .then(function (list) {
      list = list.filter(function (r) { return !r.draft; });
      function has(r, re) { return (r.assets || []).some(function (a) { return re.test(a.name); }); }

      /* Android: the release that carries the APK (tag android-latest). It is kept out of every Windows lookup below. */
      var apkRel = list.filter(function (r) { return has(r, /\.apk$/i); })[0];
      var apk = apkRel && apkRel.assets.filter(function (a) { return /\.apk$/i.test(a.name); })[0];
      if (apk) {
        document.querySelectorAll('.js-apk').forEach(function (a) { a.href = apk.browser_download_url; });
        document.querySelectorAll('.js-apk-meta').forEach(function (m) { m.textContent = 'Android 6.0 or newer. The APK is ' + fmtSize(apk.size) + ', last built ' + fmtDate(apkRel.published_at) + '.'; });
      }

      /* Windows: the newest stable release that has the setup file, so an Android release can never take its place. */
      list = list.filter(function (r) { return has(r, /\.exe$/i); });
      var rel = list.filter(function (r) { return !r.prerelease; })[0] || list[0];
      if (!rel) return;
      var asset = (rel.assets || []).filter(function (a) { return /setup.*\.exe$/i.test(a.name); })[0];
      var v = String(rel.tag_name || '').replace(/^v/i, '');
      if (asset) {
        document.querySelectorAll('.js-download').forEach(function (a) { a.href = asset.browser_download_url; });
        document.querySelectorAll('.js-label').forEach(function (s) { s.textContent = 'Download for Windows' + (v ? ' (v' + v + ')' : ''); });
        document.querySelectorAll('.js-meta').forEach(function (m) { m.textContent = 'Windows 10 or 11, 64-bit. The setup file is ' + fmtSize(asset.size) + ' and downloads the app while it installs.'; });
      }
      document.querySelectorAll('.js-version').forEach(function (s) { s.textContent = v ? 'v' + v : ''; });
      document.querySelectorAll('.js-date').forEach(function (s) { s.textContent = fmtDate(rel.published_at); });
      var box = document.querySelector('.js-releases');
      if (box) {
        box.textContent = '';
        list.forEach(function (r) {
          var d = document.createElement('div'); d.className = 'rel';
          var h = document.createElement('h3'); h.textContent = r.name || r.tag_name; d.appendChild(h);
          var w = document.createElement('div'); w.className = 'when'; w.textContent = fmtDate(r.published_at) + (r.prerelease ? ' (pre-release)' : ''); d.appendChild(w);
          var body = String(r.body || '').replace(/[#*`>]/g, '').replace(/\n{3,}/g, '\n\n').trim();
          if (body) { var p = document.createElement('pre'); p.textContent = body.length > 700 ? body.slice(0, 700).replace(/\s+\S*$/, '') + '…' : body; d.appendChild(p); }
          var as = document.createElement('div'); as.className = 'assets';
          (r.assets || []).filter(function (a) { return /\.exe$/i.test(a.name); }).forEach(function (a) {
            var l = document.createElement('a'); l.className = 'btn small'; l.href = a.browser_download_url; l.textContent = a.name + ' (' + fmtSize(a.size) + ')'; as.appendChild(l);
          });
          var n = document.createElement('a'); n.className = 'btn small'; n.href = r.html_url; n.textContent = 'Release page'; as.appendChild(n);
          d.appendChild(as); box.appendChild(d);
        });
      }
    })
    .catch(function () {
      var box = document.querySelector('.js-releases');
      if (box) box.innerHTML = '<p>Could not load the release list. See all versions on <a href="https://github.com/' + REPO + '/releases">GitHub</a>.</p>';
    });
})();
