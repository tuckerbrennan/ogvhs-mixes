/* OGVHS Mixes player.
 * - One <audio> element lives outside #view, and links swap only #view, so a
 *   mix keeps playing while you browse.
 * - Media Session API gives lock-screen / notification controls and artwork.
 * - If playback stops for any reason other than you pressing pause (a call,
 *   another app, a notification, a network stall) it tries to resume right
 *   away and keeps retrying.
 */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const audio = $('#audio');
  const ui = {
    bar: $('#player'), art: $('#p-art'), title: $('#p-title'), cur: $('#p-cur'), dur: $('#p-dur'),
    toggle: $('#p-toggle'), back: $('#p-back'), fwd: $('#p-fwd'), seek: $('#p-seek'), status: $('#p-status'),
  };
  const LS = { last: 'ogvhs:last', pos: (s) => 'ogvhs:pos:' + s, queue: 'ogvhs:queue', quality: 'ogvhs:quality' };
  // Quality: 'full' (AAC 192k) or 'compressed' (AAC 128k, audio/lite/<slug>.m4a). Falls back to full if missing.
  // Default: Compressed on mobile data (or Data Saver), Full on Wi-Fi/wired/desktop.
  // Where the browser can't say (iPhone Safari, Firefox), phones and tablets get Compressed.
  // A choice made in the banner is remembered and wins over the default.
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  function defaultQuality() { return 'compressed'; } // Tucker: always default to Compressed; Full is opt-in via the banner.
  let quality = localStorage.getItem(LS.quality) || defaultQuality();
  let liteFailed = new Set();
  const srcFor = (m) => (quality === 'compressed' && !liteFailed.has(m.slug)) ? m.audio.replace('/audio/', '/audio/lite/') : m.audio;
  // Play queue: slugs to play back to back. Persists across reloads.
  let queue = [];
  try { queue = JSON.parse(localStorage.getItem(LS.queue) || '[]'); } catch (_) {}
  const saveQueue = () => { localStorage.setItem(LS.queue, JSON.stringify(queue)); renderQueue(); };

  let mixes = [];
  let current = null;          // mix object
  let wantPlaying = false;     // the listener's intent; only they turn it off
  let retryTimer = null, retryCount = 0, retryStarted = 0;
  let lastProgressAt = 0, lastTime = 0;
  let seekingByUser = false;

  // Safari 16.4+/iOS 17+: declare this page as a music player, not ambient sound,
  // so it isn't silenced by the ring switch and keeps playing when locked.
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}

  const fmt = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
  };
  const abs = (u) => (u && !/^https?:/.test(u) ? location.origin + u : u);
  const status = (msg) => { ui.status.textContent = msg || ''; };

  const ready = fetch('/mixes.json').then((r) => r.json()).then((d) => { mixes = d; }).catch(() => {});

  // ---------- playback ----------
  async function load(slug, seekTo) {
    await ready;
    const m = mixes.find((x) => x.slug === slug);
    if (!m || !m.audio) return null;
    if (!current || current.slug !== slug) {
      current = m;
      audio.src = srcFor(m);
      audio.load();
      const saved = seekTo != null ? seekTo : parseFloat(localStorage.getItem(LS.pos(slug)) || '0');
      if (saved > 5 && saved < (m.length || Infinity) - 10) {
        audio.addEventListener('loadedmetadata', () => { audio.currentTime = saved; }, { once: true });
      }
      localStorage.setItem(LS.last, slug);
      showBar();
      setMetadata();
    } else if (seekTo != null) {
      audio.currentTime = seekTo;
    }
    return m;
  }

  async function play(slug, seekTo) {
    if (slug) await load(slug, seekTo);
    if (!current) return;
    wantPlaying = true;
    tryPlay();
  }

  function pause() {
    wantPlaying = false;
    stopRetry();
    audio.pause();
    savePos();
  }

  function tryPlay() {
    if (!wantPlaying) return;
    const p = audio.play();
    if (p && p.catch) {
      p.then(() => { stopRetry(); status(''); }).catch((err) => {
        // NotAllowedError = the browser wants a tap first (iOS after a phone call).
        if (err && err.name === 'NotAllowedError') status('Tap play to resume');
        scheduleRetry();
      });
    }
  }

  // Keep retrying: fast at first, then every 5s, for up to 30 minutes.
  function scheduleRetry() {
    if (!wantPlaying) return;
    if (!retryStarted) retryStarted = Date.now();
    if (Date.now() - retryStarted > 30 * 60 * 1000) { status('Paused. Tap play to resume'); return; }
    clearTimeout(retryTimer);
    const delay = [250, 500, 1000, 2000, 3000][retryCount] || 5000;
    retryCount++;
    retryTimer = setTimeout(() => {
      if (!wantPlaying || !audio.paused) return;
      if (audio.error || audio.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) reloadSource();
      tryPlay();
    }, delay);
  }
  function stopRetry() { clearTimeout(retryTimer); retryTimer = null; retryCount = 0; retryStarted = 0; }

  // Re-open the stream at the same spot (network drop, stalled CDN connection).
  function reloadSource() {
    if (!current) return;
    const t = audio.currentTime || parseFloat(localStorage.getItem(LS.pos(current.slug)) || '0');
    const base = srcFor(current);
    audio.src = base + (base.includes('?') ? '&' : '?') + 'r=' + Date.now();
    audio.load();
    audio.addEventListener('loadedmetadata', () => { try { audio.currentTime = t; } catch (_) {} }, { once: true });
  }

  function savePos() {
    if (current && audio.currentTime > 0) localStorage.setItem(LS.pos(current.slug), String(audio.currentTime));
  }

  // ---------- events ----------
  audio.addEventListener('playing', () => { stopRetry(); status(''); lastProgressAt = Date.now(); syncUI(); });
  audio.addEventListener('pause', () => {
    syncUI();
    savePos();
    // Not the listener's doing (call, other app, notification, headphones, OS): resume.
    if (wantPlaying && !audio.ended) { status('Interrupted, resuming…'); tryPlay(); }
  });
  audio.addEventListener('ended', () => {
    if (current) localStorage.removeItem(LS.pos(current.slug));
    // Next queued mix starts straight away, on the same element, so it keeps going when locked.
    const next = queue.shift();
    if (next) { saveQueue(); play(next, 0); return; }
    wantPlaying = false; stopRetry();
    syncUI();
  });
  audio.addEventListener('error', () => {
    // Compressed copy missing for this mix: use the full file instead.
    if (current && audio.src.includes('/audio/lite/') && !liteFailed.has(current.slug)) {
      liteFailed.add(current.slug); reloadSource(); if (wantPlaying) tryPlay(); renderQuality(); return;
    }
    if (wantPlaying) { status('Connection lost, reconnecting…'); reloadSource(); scheduleRetry(); } });
  audio.addEventListener('stalled', () => { if (wantPlaying) scheduleRetry(); });
  audio.addEventListener('waiting', () => status('Buffering…'));
  audio.addEventListener('canplay', () => { if (!audio.paused) status(''); });
  audio.addEventListener('loadedmetadata', () => { ui.dur.textContent = fmt(audio.duration); });
  audio.addEventListener('timeupdate', () => {
    if (audio.currentTime !== lastTime) { lastTime = audio.currentTime; lastProgressAt = Date.now(); }
    if (!seekingByUser && audio.duration) ui.seek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
    ui.cur.textContent = fmt(audio.currentTime);
    if (Math.floor(audio.currentTime) % 5 === 0) { savePos(); positionState(); }
  });

  // Watchdog: "playing" but the clock hasn't moved for 10s = silently stalled stream.
  setInterval(() => {
    if (wantPlaying && !audio.paused && lastProgressAt && Date.now() - lastProgressAt > 10000) {
      lastProgressAt = Date.now();
      status('Stream stalled, reconnecting…');
      reloadSource(); tryPlay();
    }
  }, 3000);

  // Coming back to the page / regaining focus / network back: resume if we should be playing.
  const nudge = () => { if (wantPlaying && audio.paused) { retryCount = 0; tryPlay(); } };
  document.addEventListener('visibilitychange', nudge);
  window.addEventListener('focus', nudge);
  window.addEventListener('pageshow', nudge);
  window.addEventListener('online', () => { if (wantPlaying) { reloadSource(); tryPlay(); } });
  window.addEventListener('pagehide', savePos);

  // ---------- Media Session (lock screen, notification shade, headphones, car) ----------
  function setMetadata() {
    if (!('mediaSession' in navigator) || !current) return;
    const art = abs(current.art);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.name, artist: 'DJ OGVHS', album: 'OGVHS Mixes',
      artwork: art ? [96, 192, 256, 384, 512].map((s) => ({ src: art, sizes: `${s}x${s}`, type: 'image/jpeg' })) : [],
    });
  }
  function positionState() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState || !audio.duration) return;
    try {
      navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate,
        position: Math.min(audio.currentTime, audio.duration) });
    } catch (_) {}
  }
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch (_) {} };
    set('play', () => play());
    set('pause', () => pause());              // a deliberate pause from the lock screen
    set('stop', () => pause());
    set('seekbackward', (d) => { audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 15)); positionState(); });
    set('seekforward', (d) => { audio.currentTime = Math.min(audio.duration || 1e9, audio.currentTime + (d.seekOffset || 30)); positionState(); });
    set('seekto', (d) => { if (d.fastSeek && audio.fastSeek) audio.fastSeek(d.seekTime); else audio.currentTime = d.seekTime; positionState(); });
    set('previoustrack', () => step(-1));
    set('nexttrack', () => step(1));
  }
  function step(dir) {
    if (!current) return;
    if (dir > 0 && queue.length) { const n = queue.shift(); saveQueue(); play(n, 0); return; }
    if (dir < 0 && audio.currentTime > 10) { audio.currentTime = 0; return; }
    const playable = mixes.filter((m) => m.audio);
    const i = playable.findIndex((m) => m.slug === current.slug);
    const next = playable[(i + dir + playable.length) % playable.length];
    if (next) play(next.slug, 0);
  }

  // ---------- UI ----------
  function showBar() {
    ui.bar.hidden = false;
    document.body.classList.add('has-player');
    ui.title.textContent = current.name;
    ui.title.href = `/mix/${current.slug}/`;
    if (current.art) ui.art.src = current.art;
    ui.dur.textContent = fmt(current.length);
  }
  function syncUI() {
    const playing = !audio.paused;
    ui.toggle.innerHTML = playing ? '&#10074;&#10074;' : '&#9654;';
    ui.toggle.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    document.querySelectorAll('[data-play]').forEach((b) => {
      const on = current && b.dataset.play === current.slug && playing;
      b.classList.toggle('on', !!on);
      if (b.classList.contains('play-big')) b.innerHTML = on ? '&#10074;&#10074; Pause' : '&#9654; Play mix';
    });
    document.querySelectorAll('.tracklist li').forEach((li) => li.classList.remove('now'));
  }
  ui.toggle.addEventListener('click', () => (audio.paused ? play() : pause()));
  ui.back.addEventListener('click', () => { audio.currentTime = Math.max(0, audio.currentTime - 15); });
  ui.fwd.addEventListener('click', () => { audio.currentTime = Math.min(audio.duration || 1e9, audio.currentTime + 30); });
  ui.seek.addEventListener('input', () => { seekingByUser = true; if (audio.duration) ui.cur.textContent = fmt((ui.seek.value / 1000) * audio.duration); });
  ui.seek.addEventListener('change', () => { seekingByUser = false; if (audio.duration) audio.currentTime = (ui.seek.value / 1000) * audio.duration; });

  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-play]');
    if (b) {
      ev.preventDefault();
      if (current && current.slug === b.dataset.play && !audio.paused) pause(); else play(b.dataset.play);
      return;
    }
    const q = ev.target.closest('[data-queue]');
    if (q) { ev.preventDefault(); addToQueue(q.dataset.queue); return; }
    const rm = ev.target.closest('[data-unqueue]');
    if (rm) { ev.preventDefault(); queue.splice(+rm.dataset.unqueue, 1); saveQueue(); return; }
    if (ev.target.closest('#q-clear')) { queue = []; saveQueue(); return; }
    if (ev.target.closest('#p-queue')) { const pnl = $('#q-panel'); pnl.hidden = !pnl.hidden; return; }
    const t = ev.target.closest('[data-seek]');
    if (t) { ev.preventDefault(); play(t.dataset.slug, parseFloat(t.dataset.seek)); }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.code === 'Space' && current && !/INPUT|TEXTAREA|BUTTON/.test(document.activeElement.tagName)) {
      ev.preventDefault(); audio.paused ? play() : pause();
    }
  });

  // ---------- quality ----------
  // Banner at the top of every page; applies to every play.
  (function ensureTopQuality() {
    let d = $('#top-quality');
    if (!d) {
      const hdr = $('header.top'); if (!hdr) return;
      d = document.createElement('div'); d.id = 'top-quality'; hdr.after(d);
    } else if (d.parentElement && d.parentElement.matches('header.top')) {
      d.parentElement.after(d); // move out of the nav row into its own banner row
    }
    d.className = 'qbanner'; d.removeAttribute('role');
  })();
  function renderQuality() {
    const d = $('#top-quality');
    if (d) d.innerHTML = quality === 'full'
      ? '<div class="qb-row"><span>You are listening at full quality.</span><button type="button" data-q="compressed">Switch to compressed</button></div><div class="qb-sub">Full quality uses about 86 MB of data per hour. Compressed uses about 58 MB.</div>'
      : '<div class="qb-row"><span>To listen at full quality click here:</span><button type="button" data-q="full">Full quality</button></div><div class="qb-sub">Full quality uses a lot more data, about 86 MB per hour instead of 58 MB. Best on Wi-Fi.</div>';
    const b = $('#p-quality');
    if (!b) return;
    const eff = current && liteFailed.has(current.slug) && quality === 'compressed' ? ' (full for this mix)' : '';
    b.textContent = 'Quality: ' + (quality === 'full' ? 'Full' : 'Compressed') + eff;
  }
  function setQuality(q, remember = true) {
    quality = q; if (remember) localStorage.setItem(LS.quality, q); renderQuality();
    if (!current) return;
    const t = audio.currentTime, was = !audio.paused;
    audio.src = srcFor(current); audio.load();
    audio.addEventListener('loadedmetadata', () => { try { audio.currentTime = t; } catch (_) {} if (was) tryPlay(); }, { once: true });
  }
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('#p-quality')) setQuality(quality === 'full' ? 'compressed' : 'full');
    const qb = ev.target.closest('#top-quality [data-q]');
    if (qb && qb.dataset.q !== quality) setQuality(qb.dataset.q);
  });
  renderQuality();
  // Network changed (e.g. left Wi-Fi) and the listener hasn't picked: follow the default.
  if (conn && conn.addEventListener) conn.addEventListener('change', () => {
    if (localStorage.getItem(LS.quality)) return;
    const q = defaultQuality(); if (q !== quality) setQuality(q, false);
  });

  // ---------- queue ----------
  async function addToQueue(slug) {
    await ready;
    if (!current) { play(slug, 0); return; }        // nothing loaded yet: just play it
    queue.push(slug); saveQueue();
    status('Added to queue'); setTimeout(() => { if (ui.status.textContent === 'Added to queue') status(''); }, 1500);
  }
  function renderQueue() {
    const btn = $('#p-queue'), list = $('#q-list');
    if (!btn || !list) return;
    btn.textContent = queue.length ? `Queue (${queue.length})` : 'Queue';
    list.innerHTML = queue.length ? queue.map((s, i) => {
      const m = mixes.find((x) => x.slug === s);
      return `<li><span>${m ? m.name.replace(/</g, '&lt;') : s}</span><button data-unqueue="${i}" aria-label="Remove">&times;</button></li>`;
    }).join('') : '<li class="empty">Nothing queued. Tap + Queue on any mix.</li>';
  }
  ready.then(renderQueue);

  // ---------- in-page navigation (keeps the audio element alive) ----------
  async function navigate(url, push) {
    try {
      const res = await fetch(url, { headers: { 'X-Requested-With': 'nav' } });
      if (!res.ok && res.status !== 404) throw new Error(res.status);
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const view = doc.querySelector('#view');
      if (!view) throw new Error('no view');
      $('#view').innerHTML = view.innerHTML;
      document.title = doc.title;
      const ld = doc.querySelector('script[type="application/ld+json"]');
      document.querySelectorAll('head script[type="application/ld+json"]').forEach((s) => s.remove());
      if (ld) document.head.appendChild(ld.cloneNode(true));
      if (push) history.pushState({}, '', url);
      const u = new URL(url, location.href);
      if (u.hash) { const el = document.getElementById(u.hash.slice(1)); if (el) el.scrollIntoView(); } else window.scrollTo(0, 0);
      afterRender();
    } catch (_) {
      location.href = url; // fall back to a normal page load
    }
  }
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[href]');
    if (!a || ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    if (a.target === '_blank' || a.hasAttribute('download')) return;
    const u = new URL(a.href, location.href);
    if (u.origin !== location.origin || /\.(json|xml|txt|m4a|mp3|jpg|png)$/i.test(u.pathname)) return;
    if (u.pathname === location.pathname && u.hash) return;
    ev.preventDefault();
    navigate(u.href, true);
  });
  window.addEventListener('popstate', () => navigate(location.href, false));

  // ---------- search on the home page ----------
  function afterRender() {
    syncUI();
    const f = $('#filter');
    if (f) {
      f.addEventListener('input', async () => {
        await ready;
        const q = f.value.trim().toLowerCase();
        const hit = new Set(mixes.filter((m) => !q || m.search.includes(q) || m.name.toLowerCase().includes(q)).map((m) => m.slug));
        document.querySelectorAll('.grid .card').forEach((c) => {
          const slug = c.querySelector('[href^="/mix/"]').getAttribute('href').split('/')[2];
          c.hidden = !hit.has(slug);
        });
      });
    }
  }
  afterRender();

  // Restore the last mix (paused) so the bar is there after a reload.
  ready.then(() => { const last = localStorage.getItem(LS.last); if (last && !current) load(last).then(syncUI); });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

  window.ogvhsPlayer = { play, pause, audio };
})();

// ---------- share button (mix pages + cards) ----------
(() => {
  const SITE = 'https://mixes.ogvhs.com';
  const css = document.createElement('style');
  css.textContent = `
.share-btn{background:transparent;border:1px solid var(--line,#2c2925);color:var(--text,#f2ece2);border-radius:999px;padding:8px 16px;font:inherit;cursor:pointer}
.share-btn:hover{border-color:var(--accent,#e8b04b);color:var(--accent,#e8b04b)}
.share-btn.small{padding:4px 10px;font-size:.85em;margin-left:6px}
.share-menu{position:absolute;z-index:60;background:var(--panel,#1a1816);border:1px solid var(--line,#2c2925);border-radius:10px;padding:6px;min-width:170px;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.share-menu button{display:block;width:100%;text-align:left;background:none;border:0;color:var(--text,#f2ece2);font:inherit;padding:8px 10px;border-radius:6px;cursor:pointer}
.share-menu button:hover{background:var(--line,#2c2925)}
.share-toast{position:fixed;left:50%;bottom:calc(var(--bar,76px) + 28px);transform:translateX(-50%);background:var(--accent,#e8b04b);color:#0e0d0c;padding:8px 16px;border-radius:999px;font-weight:600;z-index:70}`;
  document.head.appendChild(css);

  const toast = (msg) => {
    const t = document.createElement('div');
    t.className = 'share-toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 2000);
  };
  const copy = async (url) => {
    try { await navigator.clipboard.writeText(url); }
    catch (_) {
      const ta = document.createElement('textarea'); ta.value = url; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (__) {} ta.remove();
    }
    toast('Link copied');
  };
  const closeMenu = () => document.querySelectorAll('.share-menu').forEach((m) => m.remove());

  function openMenu(btn) {
    closeMenu();
    const slug = btn.dataset.share, title = btn.dataset.title || document.title;
    const url = `${SITE}/mix/${slug}/`;
    const menu = document.createElement('div');
    menu.className = 'share-menu'; menu.setAttribute('role', 'menu');
    if (navigator.share) {
      const s = document.createElement('button'); s.textContent = 'Share…';
      s.onclick = () => { closeMenu(); navigator.share({ title, text: `${title} by DJ OGVHS`, url }).catch(() => {}); };
      menu.appendChild(s);
    }
    const c = document.createElement('button'); c.textContent = 'Copy link';
    c.onclick = () => { closeMenu(); copy(url); };
    menu.appendChild(c);
    document.body.appendChild(menu);
    const r = btn.getBoundingClientRect();
    const left = Math.min(r.left + scrollX, scrollX + document.documentElement.clientWidth - menu.offsetWidth - 8);
    menu.style.left = Math.max(8, left) + 'px';
    menu.style.top = (r.bottom + scrollY + 6) + 'px';
  }

  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-share]');
    if (btn) { ev.preventDefault(); ev.stopPropagation(); openMenu(btn); return; }
    if (!ev.target.closest('.share-menu')) closeMenu();
  }, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeMenu(); });

  const mk = (slug, title, small) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'share-btn' + (small ? ' small' : '');
    b.dataset.share = slug; b.dataset.title = title; b.textContent = 'Share';
    b.setAttribute('aria-label', `Share ${title}`);
    return b;
  };
  function addButtons() {
    const view = document.getElementById('view'); if (!view) return;
    const mix = view.querySelector('article.mix');
    const m = location.pathname.match(/^\/mix\/([^/]+)\/?$/);
    if (mix && m && !mix.querySelector('[data-share]')) {
      const h1 = mix.querySelector('h1'); const title = h1 ? h1.textContent : m[1];
      const anchor = mix.querySelector('.queue.big') || mix.querySelector('.play-big') || mix.querySelector('.mc-embed') || mix.querySelector('.hero-text .meta');
      const b = mk(m[1], title, false);
      if (anchor) anchor.insertAdjacentElement('afterend', b), b.insertAdjacentText('beforebegin', ' ');
      else (mix.querySelector('.hero-text') || mix).appendChild(b);
    }
    view.querySelectorAll('article.card').forEach((card) => {
      if (card.querySelector('[data-share]')) return;
      const a = card.querySelector('h2 a[href^="/mix/"]'); if (!a) return;
      const slug = a.getAttribute('href').split('/')[2];
      const body = card.querySelector('.card-body') || card;
      body.appendChild(mk(slug, a.textContent, true));
    });
  }
  addButtons();
  const v = document.getElementById('view');
  if (v) new MutationObserver(() => { closeMenu(); addButtons(); }).observe(v, { childList: true });
})();

// ---------- comments (mix pages; sign in with Google, Facebook, X or Apple) ----------
(() => {
  const css = document.createElement('style');
  css.textContent = `
.comments{margin:36px 0 12px;border-top:1px solid var(--line,#2c2925);padding-top:20px}
.comments h2{margin:0 0 12px}
.cm-signin{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0 18px}
.cm-signin button,.cm-form button,.cm-who button{background:transparent;border:1px solid var(--line,#2c2925);color:var(--text,#f2ece2);border-radius:999px;padding:8px 16px;font:inherit;cursor:pointer}
.cm-signin button:hover,.cm-who button:hover{border-color:var(--accent,#e8b04b);color:var(--accent,#e8b04b)}
.cm-form textarea{width:100%;box-sizing:border-box;min-height:84px;padding:10px 12px;border-radius:var(--radius,10px);border:1px solid var(--line,#2c2925);background:var(--panel,#1a1816);color:var(--text,#f2ece2);font:inherit;resize:vertical}
.cm-form .cm-row{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:8px 0 18px;flex-wrap:wrap}
.cm-form button.post{background:var(--accent,#e8b04b);color:#0e0d0c;border:0;font-weight:600}
.cm-form button.post:disabled{opacity:.6}
.cm-who{color:var(--dim,#a39a8c);font-size:.9rem}
.cm-who button{padding:2px 10px;font-size:.85rem;margin-left:6px}
.cm-list{list-style:none;margin:0;padding:0}
.cm-list li{display:flex;gap:12px;padding:12px 0;border-bottom:1px solid var(--line,#2c2925)}
.cm-av{width:36px;height:36px;border-radius:50%;flex:none;background:var(--line,#2c2925);object-fit:cover;display:flex;align-items:center;justify-content:center;font-weight:700;color:var(--dim,#a39a8c)}
.cm-body{flex:1;min-width:0}
.cm-meta{font-size:.85rem;color:var(--dim,#a39a8c)}
.cm-meta b{color:var(--text,#f2ece2);margin-right:6px}
.cm-text{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:2px}
.cm-del{background:none;border:0;color:var(--dim,#a39a8c);cursor:pointer;font:inherit;font-size:.8rem;margin-left:8px;padding:0}
.cm-del:hover{color:var(--accent,#e8b04b)}
.cm-note{color:var(--dim,#a39a8c)}
.cm-err{color:#ff8a7a;margin:6px 0}`;
  document.head.appendChild(css);

  const NAMES = { google: 'Google', facebook: 'Facebook', x: 'X', apple: 'Apple' };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const when = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch (_) { return ''; } };
  const api = async (url, opts = {}) => {
    const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...opts });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong');
    return d;
  };

  function renderComment(c, me) {
    const li = el('li');
    let av;
    if (c.avatar) { av = el('img', 'cm-av'); av.src = c.avatar; av.alt = ''; av.loading = 'lazy'; av.referrerPolicy = 'no-referrer'; }
    else av = el('div', 'cm-av', (c.name || '?').trim().charAt(0).toUpperCase());
    const body = el('div', 'cm-body');
    const meta = el('div', 'cm-meta');
    meta.append(el('b', '', c.name), document.createTextNode(`${when(c.at)} · via ${NAMES[c.provider] || c.provider}`));
    if (me && (me.id === c.user || me.admin)) {
      const del = el('button', 'cm-del', 'Delete');
      del.type = 'button';
      del.dataset.id = c.id;
      meta.append(del);
    }
    body.append(meta, el('div', 'cm-text', c.text));
    li.append(av, body);
    return li;
  }

  async function mount() {
    const m = location.pathname.match(/^\/mix\/([^/]+)\/?$/);
    const article = document.querySelector('#view article.mix');
    if (!m || !article || article.querySelector('.comments')) return;
    const slug = decodeURIComponent(m[1]);
    const sec = el('section', 'comments');
    sec.id = 'comments';
    sec.append(el('h2', '', 'Comments'));
    const top = el('div');
    const err = el('div', 'cm-err'); err.hidden = true;
    const list = el('ul', 'cm-list');
    sec.append(top, err, list);
    article.append(sec);
    if (location.hash === '#signin-failed') { err.textContent = 'Sign-in didn’t work. Please try again.'; err.hidden = false; }

    let me = null, providers = [], comments = [];
    const draw = () => {
      list.replaceChildren(...comments.map((c) => renderComment(c, me)));
      if (!comments.length) list.append(el('li', 'cm-note', 'No comments yet. Be the first.'));
    };
    const drawTop = () => {
      top.replaceChildren();
      if (me) {
        const form = el('form', 'cm-form');
        const ta = el('textarea'); ta.maxLength = 2000; ta.placeholder = 'Say something about this mix…'; ta.setAttribute('aria-label', 'Your comment');
        const row = el('div', 'cm-row');
        const who = el('span', 'cm-who', `Signed in as ${me.name} (${NAMES[me.provider] || me.provider})`);
        const out = el('button', '', 'Sign out'); out.type = 'button';
        out.onclick = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); me = null; drawTop(); draw(); };
        who.append(out);
        const post = el('button', 'post', 'Post'); post.type = 'submit';
        row.append(who, post);
        form.append(ta, row);
        form.onsubmit = async (ev) => {
          ev.preventDefault();
          const text = ta.value.trim();
          if (!text) return;
          post.disabled = true; err.hidden = true;
          try {
            const d = await api('/api/comments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug, text }) });
            comments.push(d.comment); ta.value = ''; draw();
          } catch (e) { err.textContent = e.message; err.hidden = false; }
          post.disabled = false;
        };
        top.append(form);
      } else if (providers.length) {
        const box = el('div', 'cm-signin');
        box.append(el('span', 'cm-note', 'Sign in to comment:'));
        for (const p of providers) {
          const b = el('button', '', NAMES[p] || p); b.type = 'button';
          b.onclick = () => { location.href = `/api/auth/${p}/start?return=${encodeURIComponent(location.pathname)}`; };
          box.append(b);
        }
        top.append(box);
      } else {
        top.append(el('p', 'cm-note', 'Commenting opens soon.'));
      }
    };
    list.addEventListener('click', async (ev) => {
      const b = ev.target.closest('.cm-del');
      if (!b) return;
      b.disabled = true;
      try {
        await api(`/api/comments?slug=${encodeURIComponent(slug)}&id=${encodeURIComponent(b.dataset.id)}`, { method: 'DELETE' });
        comments = comments.filter((c) => c.id !== b.dataset.id); draw();
      } catch (e) { err.textContent = e.message; err.hidden = false; b.disabled = false; }
    });
    try {
      const [a, b] = await Promise.all([api('/api/me'), api(`/api/comments?slug=${encodeURIComponent(slug)}`)]);
      me = a.user; providers = a.providers || []; comments = b.comments || [];
    } catch (_) { top.append(el('p', 'cm-note', 'Comments couldn’t load right now.')); }
    drawTop(); draw();
    if (location.hash === '#comments') sec.scrollIntoView();
  }
  const v = document.getElementById('view');
  if (v) new MutationObserver(() => mount()).observe(v, { childList: true });
  mount();
})();

// ---------- Chromecast + AirPlay ----------
// AirPlay (Safari, iPhone, iPad, Mac): the <audio> element itself plays on the AirPlay device,
// so every existing control keeps working. Chromecast (Chrome, Edge): Google Cast SDK with the
// Default Media Receiver; while casting, the player bar drives the Chromecast instead of this page.
// Fallback: Remote Playback API (Chrome on Android) if the Cast SDK isn't available.
(() => {
  const P = window.ogvhsPlayer; if (!P) return;
  const audio = P.audio, $ = (s) => document.querySelector(s);
  const bar = $('#player'); if (!bar) return;
  const ICON_CAST = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M1 18v3h3a3 3 0 0 0-3-3zm0-4v2a5 5 0 0 1 5 5h2a7 7 0 0 0-7-7zm0-4v2a9 9 0 0 1 9 9h2A11 11 0 0 0 1 10zm20-7H3a2 2 0 0 0-2 2v3h2V5h18v14h-7v2h7a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z"/></svg>';
  const ICON_AIR = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M6 22h12l-6-6-6 6zM21 3H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4v-2H3V5h18v12h-4v2h4a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z"/></svg>';
  const css = document.createElement('style');
  css.textContent = '.cast-btn{display:inline-flex;align-items:center;gap:6px}.cast-btn[hidden]{display:none}.cast-btn.on{color:var(--accent,#e8b04b);border-color:var(--accent,#e8b04b)}';
  document.head.appendChild(css);
  const mkBtn = (id, icon, label) => {
    const b = document.createElement('button');
    b.type = 'button'; b.id = id; b.className = 'q-btn cast-btn'; b.hidden = true;
    b.innerHTML = icon + '<span>' + label + '</span>'; b.setAttribute('aria-label', label);
    const anchor = $('#p-quality') || $('#p-queue');
    if (anchor) anchor.after(b); else bar.appendChild(b);
    return b;
  };
  const setStatus = (m) => { const s = $('#p-status'); if (s) s.textContent = m || ''; };
  const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };

  // ----- AirPlay -----
  if (window.WebKitPlaybackTargetAvailabilityEvent && audio.webkitShowPlaybackTargetPicker) {
    const air = mkBtn('p-airplay', ICON_AIR, 'AirPlay');
    audio.addEventListener('webkitplaybacktargetavailabilitychanged', (e) => { air.hidden = e.availability !== 'available'; });
    audio.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', () => {
      air.classList.toggle('on', !!audio.webkitCurrentPlaybackTargetIsWireless);
    });
    air.addEventListener('click', () => {
      // The picker needs a loaded source on some Safari versions.
      if (!audio.currentSrc && !audio.src) return setStatus('Pick a mix first, then AirPlay');
      if (audio.preload === 'none') audio.preload = 'metadata';
      try { audio.webkitShowPlaybackTargetPicker(); } catch (_) {}
    });
    return; // Safari has no Chromecast support
  }

  // ----- Chromecast -----
  const btn = mkBtn('p-cast', ICON_CAST, 'Cast');
  let mixes = [];
  fetch('/mixes.json').then((r) => r.json()).then((d) => { mixes = d; }).catch(() => {});
  const curSlug = () => localStorage.getItem('ogvhs:last');
  const cleanSrc = () => { const u = new URL(audio.currentSrc || audio.src || '', location.href); u.searchParams.delete('r'); return u.href; };
  const absUrl = (u) => new URL(u, location.href).href;
  const srcForSlug = (slug) => {
    const m = mixes.find((x) => x.slug === slug); if (!m || !m.audio) return null;
    const lite = (localStorage.getItem('ogvhs:quality') || 'compressed') === 'compressed';
    return { m, url: absUrl(lite ? m.audio.replace('/audio/', '/audio/lite/') : m.audio), full: absUrl(m.audio) };
  };

  let sdk = false, ctx = null, rp = null, rpc = null;
  const casting = () => !!(ctx && ctx.getCurrentSession());

  function castLoad(slug, start) {
    const s = ctx && ctx.getCurrentSession(); if (!s) return;
    const info = srcForSlug(slug);
    const url = slug === curSlug() && (audio.currentSrc || audio.src) ? cleanSrc() : info && info.url;
    if (!url) return;
    const m = info ? info.m : { name: document.title };
    const mi = new chrome.cast.media.MediaInfo(url, 'audio/mp4');
    mi.streamType = chrome.cast.media.StreamType.BUFFERED;
    const md = new chrome.cast.media.MusicTrackMediaMetadata();
    md.title = m.name; md.artist = 'DJ OGVHS'; md.albumName = 'OGVHS Mixes';
    if (m.art) md.images = [new chrome.cast.Image(absUrl(m.art))];
    mi.metadata = md;
    const req = new chrome.cast.media.LoadRequest(mi);
    req.autoplay = true; req.currentTime = start || 0;
    if (slug !== curSlug()) {
      localStorage.setItem('ogvhs:last', slug);
      const t = $('#p-title'); if (t) { t.textContent = m.name; t.href = `/mix/${slug}/`; }
      const a = $('#p-art'); if (a && m.art) a.src = m.art;
      bar.hidden = false; document.body.classList.add('has-player');
    }
    s.loadMedia(req).then(() => setStatus('Casting to ' + s.getCastDevice().friendlyName),
      () => {
        // Compressed copy missing: retry with the full file.
        if (info && url !== info.full) { mi.contentId = info.full; s.loadMedia(req).catch(() => setStatus('Could not cast this mix')); }
        else setStatus('Could not cast this mix');
      });
  }

  function syncFromRemote() {
    if (!rp || !casting()) return;
    const tg = $('#p-toggle'), seek = $('#p-seek');
    if (tg) { tg.innerHTML = rp.isPaused ? '&#9654;' : '&#10074;&#10074;'; tg.setAttribute('aria-label', rp.isPaused ? 'Play' : 'Pause'); }
    if (rp.duration) {
      $('#p-dur').textContent = fmt(rp.duration);
      $('#p-cur').textContent = fmt(rp.currentTime);
      if (seek && document.activeElement !== seek) seek.value = String(Math.round(rp.currentTime / rp.duration * 1000));
    }
  }

  // While casting, the player bar and play buttons drive the Chromecast (capture phase runs first).
  document.addEventListener('click', (ev) => {
    if (!casting() || !rpc) return;
    const t = ev.target;
    let hit = true;
    if (t.closest('#p-toggle')) rpc.playOrPause();
    else if (t.closest('#p-back')) { rp.currentTime = Math.max(0, rp.currentTime - 15); rpc.seek(); }
    else if (t.closest('#p-fwd')) { rp.currentTime = Math.min(rp.duration || 1e9, rp.currentTime + 30); rpc.seek(); }
    else if (t.closest('[data-play]')) {
      const slug = t.closest('[data-play]').dataset.play;
      if (slug === curSlug() && rp.isMediaLoaded) rpc.playOrPause(); else castLoad(slug, 0);
    } else if (t.closest('[data-seek]')) { const e = t.closest('[data-seek]'); castLoad(e.dataset.slug, parseFloat(e.dataset.seek)); }
    else hit = false;
    if (hit) { ev.preventDefault(); ev.stopImmediatePropagation(); }
  }, true);
  document.addEventListener('change', (ev) => {
    if (!casting() || !rpc || ev.target.id !== 'p-seek' || !rp.duration) return;
    ev.stopImmediatePropagation();
    rp.currentTime = (ev.target.value / 1000) * rp.duration; rpc.seek();
  }, true);

  function initCast() {
    if (sdk || !window.cast || !cast.framework) return;
    sdk = true;
    ctx = cast.framework.CastContext.getInstance();
    ctx.setOptions({ receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
    rp = new cast.framework.RemotePlayer();
    rpc = new cast.framework.RemotePlayerController(rp);
    const showState = () => {
      const st = ctx.getCastState();
      btn.hidden = st === cast.framework.CastState.NO_DEVICES_AVAILABLE;
      btn.classList.toggle('on', st === cast.framework.CastState.CONNECTED);
      btn.querySelector('span').textContent = st === cast.framework.CastState.CONNECTED ? 'Casting' : 'Cast';
    };
    ctx.addEventListener(cast.framework.CastContextEventType.CAST_STATE_CHANGED, showState); showState();
    ctx.addEventListener(cast.framework.CastContextEventType.SESSION_STATE_CHANGED, (e) => {
      const S = cast.framework.SessionState;
      if (e.sessionState === S.SESSION_STARTED) {
        const slug = curSlug(); const t = audio.currentTime || parseFloat(localStorage.getItem('ogvhs:pos:' + slug) || '0');
        P.pause();
        if (slug) castLoad(slug, t); else setStatus('Casting. Pick a mix to play');
      } else if (e.sessionState === S.SESSION_RESUMED) {
        P.pause(); setStatus('Casting to ' + e.session.getCastDevice().friendlyName);
      } else if (e.sessionState === S.SESSION_ENDING || e.sessionState === S.SESSION_ENDED) {
        // Pick up locally, paused, where the Chromecast left off.
        const t = rp.currentTime, slug = curSlug();
        if (slug && t) { localStorage.setItem('ogvhs:pos:' + slug, String(t)); try { audio.currentTime = t; } catch (_) {} }
        setStatus('Stopped casting');
        setTimeout(() => setStatus(''), 2000);
        const tg = $('#p-toggle'); if (tg) tg.innerHTML = '&#9654;';
      }
    });
    rpc.addEventListener(cast.framework.RemotePlayerEventType.ANY_CHANGE, (e) => {
      if (/currentTime|isPaused|duration|playerState/.test(e.field)) syncFromRemote();
      if (e.field === 'playerState' && e.value === 'IDLE' && rp.isConnected && !rp.isMediaLoaded) {
        // Finished: play the next queued mix on the Chromecast.
        let q = []; try { q = JSON.parse(localStorage.getItem('ogvhs:queue') || '[]'); } catch (_) {}
        const next = q.shift();
        if (next) { localStorage.setItem('ogvhs:queue', JSON.stringify(q)); localStorage.removeItem('ogvhs:pos:' + curSlug()); castLoad(next, 0); }
      }
    });
  }
  btn.addEventListener('click', () => {
    if (!ctx) return;
    if (casting()) { ctx.endCurrentSession(true); return; }
    ctx.requestSession().catch(() => {});
  });

  // Remote Playback API fallback (e.g. Chrome on Android without the Cast SDK).
  function initRemotePlayback() {
    if (sdk || !audio.remote || !audio.remote.watchAvailability) return;
    audio.remote.watchAvailability((a) => { if (!sdk) btn.hidden = !a; }).catch(() => {});
    audio.remote.addEventListener('connect', () => { btn.classList.add('on'); btn.querySelector('span').textContent = 'Casting'; });
    audio.remote.addEventListener('disconnect', () => { btn.classList.remove('on'); btn.querySelector('span').textContent = 'Cast'; });
    btn.addEventListener('click', () => {
      if (sdk) return;
      if (!audio.currentSrc && !audio.src) return setStatus('Pick a mix first, then Cast');
      audio.remote.prompt().catch(() => {});
    });
  }

  const isChromium = !!(navigator.userAgentData && navigator.userAgentData.brands &&
    navigator.userAgentData.brands.some((b) => /Chrom/.test(b.brand))) || /Chrome\//.test(navigator.userAgent);
  if (isChromium) {
    window.__onGCastApiAvailable = (ok) => { if (ok) initCast(); else initRemotePlayback(); };
    const s = document.createElement('script');
    s.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
    s.async = true; s.onerror = initRemotePlayback;
    document.head.appendChild(s);
    setTimeout(() => { if (!sdk) initRemotePlayback(); }, 6000);
  } else {
    initRemotePlayback();
  }
})();
