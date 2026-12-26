/* ==========================================================
   MiFU · app
   ========================================================== */
(() => {
  'use strict';

  // ---------- utils ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const TZ = 'Europe/Madrid';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem('mifut.' + k)) ?? d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem('mifut.' + k, JSON.stringify(v)); } catch { /* */ } },
  };
  const F = {
    time: new Intl.DateTimeFormat('es-ES', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }),
    key: new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }),
    wd: new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', weekday: 'short' }),
    long: new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }),
    dm: new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', day: 'numeric', month: 'short' }),
    month: new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', month: 'long', year: 'numeric' }),
    mshort: new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', month: 'short' }),
    full: new Intl.DateTimeFormat('es-ES', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }),
  };
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const dayKey = (d) => F.key.format(d instanceof Date ? d : new Date(d));
  const keyDate = (k) => new Date(k + 'T12:00:00Z');
  const todayKey = () => dayKey(new Date());
  const addDays = (k, n) => { const d = keyDate(k); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const cdn = (p, s = 80) => (p ? `https://a.espncdn.com/combiner/i?img=${p}&w=${s}&h=${s}&scale=crop&cquality=80` : '');
  // Los logos oficiales traen texto (Champions, Supercopa) y el símbolo queda diminuto.
  // Se amplía y centra solo el símbolo para que todos ocupen lo mismo dentro del círculo.
  const LOGO_FIT = { ucl: [2.1, 24.8], super: [1.58, 13.2] };
  const compLogo = (c, cls = '') => {
    const f = LOGO_FIT[c.id];
    const st = f ? ` style="transform:scale(${f[0]}) translateY(${f[1]}%)"` : '';
    return `<span class="lg-w ${cls}"><img src="${cdn(c.logo, f ? 200 : 120)}" alt=""${st}></span>`;
  };
  const relTime = (iso) => {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return 'ahora mismo';
    if (m < 60) return `hace ${m} min`;
    const h = Math.round(m / 60);
    return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
  };
  const vt = (fn, dir = 1) => {
    document.documentElement.dataset.dir = String(dir);
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(fn);
    else fn();
  };
  const COMP_COLOR = { laliga: 'var(--laliga)', ucl: 'var(--ucl)', copa: 'var(--copa)', super: 'var(--super)', fav: 'var(--fav)' };
  // Mis equipos (por orden de preferencia): ids de ESPN
  const FAV = ['90', '83']; // Deportivo de La Coruña, FC Barcelona
  const favRank = (m) => { const r = Math.min(...[m.h, m.a].map((id) => { const i = FAV.indexOf(id); return i < 0 ? 99 : i; })); return r; };
  const isFav = (m) => favRank(m) < 99;

  // ---------- state ----------
  const S = {
    view: { stats: 'table' }[store.get('view', 'dates')] || store.get('view', 'dates'),
    tmode: store.get('view', '') === 'stats' ? 'stats' : store.get('tmode', 'table'),   // Tabla: clasificación o jugadores
    comp: store.get('comp', 'all'),
    rcomp: store.get('rcomp', 'laliga'),
    day: null,
    from: null, nDays: 8,   // primer día que pinta la lista continua y cuántos
    round: {},
    reveal: false,
    peek: new Set(),
    peekTable: new Set(),
    peekStats: new Set(),
    calMonth: null,
  };
  let DATA = null, T = {}, M = [], BY = new Map(), COMPS = {};

  // ---------- status ----------
  function phase(m) {
    const sn = m.sn || '';
    if (m.st === 'in') {
      if (sn === 'HALFTIME') return 'ht';
      if (/SHOOTOUT/.test(sn)) return 'pens';
      if (/END_OF_REGULATION|END_OF_EXTRATIME|END_OF_PERIOD|HALFTIME_ET|END_EXTRA/.test(sn)) return 'break';
      return 'live';
    }
    if (/POSTPONED/.test(sn)) return 'postponed';
    if (/CANCEL/.test(sn)) return 'canceled';
    if (/ABANDON|SUSPEND/.test(sn)) return 'susp';
    if (m.st === 'post') return 'ft';
    if (/DELAYED/.test(sn)) return 'delayed';
    return 'pre';
  }
  const isLive = (m) => ['live', 'ht', 'break', 'pens'].includes(phase(m));
  const hasScore = (m) => ['live', 'ht', 'break', 'pens', 'ft', 'susp'].includes(phase(m)) && Array.isArray(m.sc);
  const shown = (m) => S.reveal !== S.peek.has(m.id);

  function clockTxt(m) {
    let c = (m.clk || '').trim();
    if (!c || c === "0'") c = "1'";
    return c.replace(/\s+/g, '');
  }
  function statusPill(m) {
    switch (phase(m)) {
      case 'live': return `<span class="st live">${esc(clockTxt(m))}</span>`;
      case 'ht': return `<span class="st ht">HT</span>`;
      case 'break': return `<span class="st ht">DESCANSO</span>`;
      case 'pens': return `<span class="st live">PENALTIS</span>`;
      case 'ft': return `<span class="st ft">FINAL</span>`;
      case 'postponed': return `<span class="st warn">APLAZADO</span>`;
      case 'canceled': return `<span class="st warn">CANCELADO</span>`;
      case 'susp': return `<span class="st warn">SUSPENDIDO</span>`;
      case 'delayed': return `<span class="st warn">RETRASADO</span>`;
      default: return '';
    }
  }
  function scoreBtn(m) {
    if (!hasScore(m)) return '';
    if (!shown(m)) {
      return `<button class="score" data-reveal="${m.id}" aria-label="Ver resultado"><span class="q">?</span><span class="sep">–</span><span class="q">?</span><span class="hint">ver</span></button>`;
    }
    const pen = m.pen && (m.pen[0] || m.pen[1]) ? `<span class="pen">pen. ${m.pen[0]}–${m.pen[1]}</span>` : '';
    return `<button class="score shown" data-reveal="${m.id}" aria-label="Ocultar resultado"><span class="d">${m.sc[0]}</span><span class="sep">–</span><span class="d">${m.sc[1]}</span>${pen}</button>`;
  }
  // ● rojo = grabación programada en Plex (parpadea mientras graba; naranja = en conflicto)
  const REC = new Map();
  const recDot = (m) => {
    const st = REC.get(m.id); if (!st) return '';
    const cls = st === 'inprogress' ? ' on' : st === 'error' ? ' err' : '';
    const tip = st === 'inprogress' ? 'Grabando ahora' : st === 'error' ? 'Grabación en conflicto' : 'Grabación programada';
    return `<span class="rec-dot${cls}" title="${tip}" aria-label="${tip}"></span>`;
  };
  function midHtml(m, big = false) {
    const ph = phase(m);
    if (ph === 'pre' || ph === 'delayed' || ph === 'postponed' || ph === 'canceled' || !hasScore(m)) {
      const t = F.time.format(new Date(m.d));
      return `<div class="kick">${t}</div>${statusPill(m)}${recDot(m)}`;
    }
    return `${scoreBtn(m)}${statusPill(m)}${recDot(m)}`;
  }

  // ---------- pieces ----------
  function crest(id, size = 80) {
    const t = T[id] || {};
    const mono = esc((t.a || '?').slice(0, 3));
    if (!t.l) return `<span class="crest"><span class="mono" style="--tc:#${t.c || '333'}">${mono}</span></span>`;
    return `<span class="crest"><img loading="lazy" decoding="async" src="${cdn(t.l, size)}" alt="" onerror="this.outerHTML='<span class=&quot;mono&quot; style=&quot;--tc:#${t.c || '333'}&quot;>${mono}</span>'"></span>`;
  }
  function teamName(id) {
    const t = T[id] || {};
    const full = esc(t.n || '—'), short = esc(t.s || t.n || '—');
    const txt = full === short ? full : `<span class="full">${full}</span><span class="short">${short}</span>`;
    return FAV.includes(id) ? `<span class="is-fav">${txt}</span>` : txt;
  }
  const BRAND_ORDER = { movistar: 0, dazn: 1, rtve: 2, other: 3, ott: 4, orange: 5, stream: 6 };
  function tvList(m) {
    // Orange TV no se muestra: no lo tengo contratado
    return (m.tv || []).filter((c) => !/HDR/.test(c.n) && c.b !== 'orange' && !/orange/i.test(c.n))
      .map((c, i) => ({ c, i })).sort((a, b) => (BRAND_ORDER[a.c.b] ?? 3) - (BRAND_ORDER[b.c.b] ?? 3) || a.i - b.i).map((x) => x.c);
  }
  // Cada canal: icono cuadrado de su cadena + nombre corto del canal dentro de la cadena
  function chInfo(c) {
    const n = c.n.replace(/ · .*/, '').trim();
    const free = /gratis/i.test(c.n);
    let b = c.b, sub = n, mark = '', logo = '', wide = '';
    if (b === 'movistar') {
      logo = 'mplus';
      sub = n.replace(/^(Movistar\s*Plus\+|Movistar\+|M\+)\s*/i, '').replace(/Liga de Campeones/i, 'LdC').trim() || 'Plus+';
      wide = /^LdC/.test(sub) ? 'mplus-ldc' : /^LaLiga/i.test(sub) ? 'mplus-laliga' : 'mplus';
    } else if (b === 'dazn') {
      logo = wide = 'dazn';
      sub = free ? 'Gratis' : n.replace(/^DAZN\s*/i, '').trim();
    } else if (b === 'rtve') {
      logo = wide = /play/i.test(n) ? 'rtve-play' : /teledeporte/i.test(n) ? 'tdp' : 'la1';
      sub = /play/i.test(n) ? 'RTVE Play' : /teledeporte/i.test(n) ? 'Teledeporte' : 'La 1';
    } else if (b === 'orange') {
      logo = wide = 'orange';
      sub = n.replace(/^Orange\s*/i, '').trim();
    } else if (b === 'stream') {
      mark = '▶';
    } else {
      mark = esc((n.match(/[A-Za-z0-9]/g) || ['T', 'V']).slice(0, 3).join('').toUpperCase());
    }
    return { b, free, mark, logo, wide, sub, region: (c.n.match(/ · (.*)$/) || [])[1] || '', dl: (c.dl || '').split(' · ').filter((d) => !/orange/i.test(d)).join(' · ') };
  }
  const chImg = (f) => `<img src="assets/channels/${f}.svg" alt="" loading="lazy" decoding="async">`;
  const chIco = (x) => `<i class="ci ci-${x.logo || x.b}${x.free ? ' ci-free' : ''}" aria-hidden="true">${x.logo ? chImg(x.logo) : x.mark}</i>`;
  // Agrupa por cadena (lo gratuito aparte) conservando el orden
  function chGroups(m) {
    const g = new Map();
    for (const c of tvList(m)) {
      const x = chInfo(c);
      const k = x.b + (x.free ? '-free' : '');
      if (!g.has(k)) g.set(k, { x, subs: [], names: [], dl: x.dl });
      if (x.sub) g.get(k).subs.push(x.sub);
      g.get(k).names.push(c.n);
    }
    return [...g.values()];
  }
  // canal de un vistazo: icono de cada cadena, nombre corto y dial del principal
  function tvBadges(m) {
    const ph = phase(m);
    if (ph !== 'pre' && ph !== 'delayed' && !isLive(m)) return '';
    const gs = chGroups(m);
    if (!gs.length) return '<span class="canal tbc">Por confirmar</span>';
    const g = gs[0], dial = (g.dl.match(/\d+/) || [])[0];
    return `<span class="canal${g.x.free ? ' free' : ''}" title="${esc(gs.flatMap((x) => x.names).join(', '))}">${gs.slice(0, 3).map((x) => chIco(x.x)).join('')}${gs.length < 3 && g.subs[0] ? `<span>${esc(g.subs[0])}</span>` : ''}</span>${dial ? `<small>Dial ${dial}</small>` : ''}`;
  }
  function tvIcons(m, max = 3) {
    return chGroups(m).filter((g) => !g.x.free).slice(0, max).map((g) => chIco(g.x)).join('');
  }

  // las dos camisetas, partidas en diagonal, con los escudos encima
  const duo = (m, size) => `<span class="duo" aria-hidden="true"><i style="background:${Colores.camiseta(m.h, T[m.h])}">${crest(m.h, size)}</i><i style="background:${Colores.camiseta(m.a, T[m.a])}">${crest(m.a, size)}</i></span>`;
  const tintas = (m) => `--h:${Colores.de(m.h, T[m.h])};--a:${Colores.de(m.a, T[m.a])}`;
  function rowClass(m) {
    const ph = phase(m), on = hasScore(m) && shown(m) && ph === 'ft', d = on ? m.sc[0] - m.sc[1] || ((m.pen || [0, 0])[0] - (m.pen || [0, 0])[1]) : 0;
    return ['match', isLive(m) ? 'is-live' : '', ph === 'ht' ? 'is-ht' : '', isFav(m) ? 'fav' : '', d > 0 ? 'gana-h' : d < 0 ? 'gana-a' : ''].filter(Boolean).join(' ');
  }
  function rowScore(m) {
    if (!hasScore(m)) return '';
    if (!shown(m)) return `<button class="marca" data-reveal="${m.id}" aria-label="Ver resultado"><svg viewBox="0 0 24 24"><path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z"/><circle cx="12" cy="12" r="3"/></svg>Ver</button>`;
    const pen = m.pen && (m.pen[0] || m.pen[1]) ? m.pen : null;
    return `<button class="marca shown" data-reveal="${m.id}" aria-label="Ocultar resultado">${[0, 1].map((k) => `<span>${m.sc[k]}${pen ? `<small>(${pen[k]})</small>` : ''}</span>`).join('')}</button>`;
  }
  const rowMid = (m) => (['pre', 'delayed', 'postponed', 'canceled'].includes(phase(m)) ? `<b class="hora">${F.time.format(new Date(m.d))}</b>` : '') + statusPill(m).replace('PENALTIS', 'PEN.').replace('DESCANSO', 'DESC.') + recDot(m);
  function matchRow(m, i) {
    return `<article class="${rowClass(m)}" data-id="${m.id}" style="--i:${i};${tintas(m)}" tabindex="0">
      ${duo(m, 100)}
      <div class="names"><span class="n-h">${teamName(m.h)}</span><span class="n-a">${teamName(m.a)}</span></div>
      <div class="sc">${rowScore(m)}</div>
      <div class="cuando"><div class="mid">${rowMid(m)}</div><div class="meta">${tvBadges(m)}</div></div>
    </article>`;
  }

  // ---------- data access ----------
  const porDia = () => S.view === 'dates' || S.view === 'results';
  const filtered = (comp = porDia() ? S.comp : S.rcomp) => (comp === 'all' ? M : comp === 'fav' ? M.filter(isFav) : M.filter((m) => m.c === comp));
  function daysWith(list) {
    const map = new Map();
    for (const m of list) {
      const k = m._day;
      if (!map.has(k)) map.set(k, { k, comps: new Set(), live: false, n: 0 });
      const e = map.get(k); e.comps.add(m.c); e.n++; if (isLive(m)) e.live = true; if (isFav(m)) e.fav = true;
    }
    return [...map.values()].sort((a, b) => a.k.localeCompare(b.k));
  }
  function roundsOf(comp) {
    const map = new Map();
    for (const m of M) {
      if (m.c !== comp) continue;
      if (!map.has(m.rk)) map.set(m.rk, { k: m.rk, l: m.rl, s: m.rs, o: m.ro, ms: [] });
      map.get(m.rk).ms.push(m);
    }
    const arr = [...map.values()].sort((a, b) => a.o - b.o);
    for (const r of arr) {
      r.ms.sort((a, b) => a.d.localeCompare(b.d));
      const ds = r.ms.map((m) => Date.parse(m.d)).sort((a, b) => a - b);
      r.median = ds[Math.floor(ds.length / 2)];
      r.first = ds[0]; r.last = ds[ds.length - 1];
      r.done = r.ms.every((m) => ['ft', 'postponed', 'canceled'].includes(phase(m)));
      r.live = r.ms.some(isLive);
    }
    return arr;
  }
  function currentRound(rounds) {
    const live = rounds.find((r) => r.live);
    if (live) return live.k;
    const cut = Date.now() - 36 * 3600e3;
    const next = rounds.find((r) => r.median >= cut);
    return (next || rounds[rounds.length - 1] || {}).k;
  }
  function defaultDay(list) {
    const days = daysWith(list).map((d) => d.k);
    const t = todayKey();
    if (days.includes(t)) return t;
    return days.find((d) => d > t) || days[days.length - 1] || t;
  }

  // ---------- render: controls ----------
  function renderSeg() {
    $$('.seg [data-view]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === S.view)));
    $$('#tmodo button').forEach((b) => { b.setAttribute('aria-checked', String(b.dataset.tmodo === S.tmode)); b.disabled = !(b.dataset.tmodo === 'stats' ? hasStats(S.rcomp) : hasTable(S.rcomp)); });
  }
  function renderComps() {
    const cur = porDia() ? S.comp : S.rcomp;
    const items = [{ id: 'all', short: 'Todas' }, { id: 'fav', short: 'Mis equipos' }, ...DATA.comps];
    const upcoming = (id) => M.filter((m) => (id === 'all' || m.c === id || (id === 'fav' && isFav(m))) && (isLive(m) || (phase(m) === 'pre' && m._day === todayKey()))).length;
    $('#comps').innerHTML = items.map((c) => {
      const logo = c.id === 'fav'
        ? `<span class="c-logo fav"><svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8z"/></svg></span>`
        : c.id === 'all'
        ? `<span class="c-logo all"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8l3 2.2-1.2 3.6h-3.6L9 10.2z"/></svg></span>`
        : compLogo(c, 'c-logo');
      const n = upcoming(c.id);
      return `<button class="comp" role="radio" data-comp="${c.id}" style="--c:${COMP_COLOR[c.id] || 'var(--accent)'}" aria-checked="${c.id === cur}" ${(!porDia() && (c.id === 'all' || c.id === 'fav')) || (S.view === 'table' && !hasTable(c.id) && !hasStats(c.id)) ? 'hidden' : ''}>
        ${logo}<span>${esc(c.short)}</span>${n ? `<span class="c-count" title="Hoy">${n}</span>` : ''}</button>`;
    }).join('');
  }

  function renderStrip(scroll = 'instant') {
    const strip = $('#strip');
    if (S.view === 'table' || S.view === 'results') { strip.innerHTML = ''; return; }
    if (S.view === 'dates') {
      const days = daysWith(filtered());
      const t = todayKey();
      let lastMonth = '';
      strip.innerHTML = days.map((d) => {
        const date = keyDate(d.k);
        const mon = d.k.slice(0, 7);
        const sep = mon !== lastMonth ? `<span class="month-sep">${F.mshort.format(date).replace('.', '')}</span>` : '';
        lastMonth = mon;
        const dots = [...d.comps].map((c) => `<i style="--c:${COMP_COLOR[c]}"></i>`).join('');
        return `${sep}<button class="day ${d.k === t ? 'today' : ''} ${d.k < t ? 'past' : ''} ${d.live ? 'has-live' : ''} ${d.fav && S.comp !== 'fav' ? 'has-fav' : ''}" role="option" data-day="${d.k}" aria-selected="${d.k === S.day}" aria-label="${F.long.format(date)}${d.fav && S.comp !== 'fav' ? ', juegan tus equipos' : ''}"${d.fav && S.comp !== 'fav' ? ' title="Juegan tus equipos"' : ''}>
          <span class="wd">${d.k === t ? 'hoy' : F.wd.format(date).replace('.', '')}</span><span class="dn">${date.getUTCDate()}</span><span class="dots">${dots}</span></button>`;
      }).join('');
    } else {
      const rounds = roundsOf(S.rcomp);
      const cur = currentRound(rounds);
      strip.innerHTML = rounds.map((r) => `<button class="rnd ${r.done ? 'done' : ''} ${r.k === cur ? 'current' : ''} ${r.live ? 'has-live' : ''}" role="option" data-round="${r.k}" aria-selected="${r.k === S.round[S.rcomp]}" title="${esc(r.l)}">${esc(r.s)}</button>`).join('');
    }
    const sel = $('[aria-selected="true"]', strip);
    if (sel) {
      const left = sel.offsetLeft - strip.clientWidth / 2 + sel.clientWidth / 2;
      strip.scrollTo({ left, behavior: scroll });
    }
    updateNavBtns();
  }
  function updateNavBtns() {
    const opts = $$('#strip [role="option"]');
    const i = opts.findIndex((o) => o.getAttribute('aria-selected') === 'true');
    $('#prevBtn').disabled = i <= 0;
    $('#nextBtn').disabled = i < 0 || i >= opts.length - 1;
  }

  // ---------- render: hero ----------
  function heroCard(m, i) {
    const t = T[m.h] || {}, a = T[m.a] || {}, comp = COMPS[m.c], live = isLive(m), k = todayKey();
    const dia = m._day === k ? 'Hoy' : m._day === addDays(k, 1) ? 'Mañana' : cap(F.wd.format(keyDate(m._day)).replace('.', '')) + ' ' + keyDate(m._day).getUTCDate();
    const mid = live ? midHtml(m, true)
      : `<span class="hdate">${dia}</span><div class="kick">${F.time.format(new Date(m.d))}</div><span class="countdown" data-cd="${m.d}">${countdown(m.d)}</span>`;
    return `<article class="hcard ${live ? 'is-live' : ''}" data-id="${m.id}" style="--i:${i};${tintas(m)}" tabindex="0">
      ${duo(m, 240)}
      <div class="hcard-top"><span class="h-comp">${compLogo(comp)}${esc(comp.short)}</span>${recDot(m)}</div>
      <div class="hmid mid">${mid}</div>
      <div class="h-pie"><b>${esc(t.s || t.n)}</b><span class="h-tv">${tvBadges(m)}</span><b>${esc(a.s || a.n)}</b></div>
    </article>`;
  }
  function countdown(iso) {
    const ms = Date.parse(iso) - Date.now();
    if (ms <= 0) return 'a punto de empezar';
    const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    if (d >= 1) return `en ${d}d ${h}h`;
    if (h >= 1) return `en ${h}h ${String(mm).padStart(2, '0')}m`;
    return `en ${mm} min`;
  }
  let heroSig = '';
  function renderHero() {
    const live = M.filter(isLive).sort((a, b) => favRank(a) - favRank(b) || a.d.localeCompare(b.d));
    let list = live, title = '';
    if (live.length) {
      title = `<div class="hero-title"><span class="dot"></span>En directo · ${live.length}</div>`;
    } else {
      // próximo partido de cada uno de mis equipos, por orden de preferencia
      const now = Date.now(), seen = new Set();
      list = [];
      for (const id of FAV) {
        const m = M.find((x) => (x.h === id || x.a === id) && ['pre', 'delayed'].includes(phase(x)) && Date.parse(x.d) > now - 15 * 60e3);
        if (m && !seen.has(m.id)) { seen.add(m.id); list.push(m); }
      }
    }
    const sig = (live.length ? 'L' : 'N') + list.map((m) => m.id).join();
    if (sig === heroSig) return;
    heroSig = sig;
    $('#hero').innerHTML = list.length ? `${title}<div class="rail">${list.map(heroCard).join('')}</div>` : '';
  }

  // ---------- render: head + list ----------
  const tiles = (ms, i0) => `<div class="tiles">${ms.map((m, i) => matchRow(m, i0 + i)).join('')}</div>`;
  const diaTxt = (k) => {
    const t = todayKey(), l = F.long.format(keyDate(k)), rel = k === t ? 'Hoy' : k === addDays(t, 1) ? 'Mañana' : k === addDays(t, -1) ? 'Ayer' : '';
    return rel ? `${rel}, ${l}` : cap(l);
  };
  // un día con sus partidos, agrupados por competición
  function diaHtml(k, ms, i0) {
    const cs = DATA.comps.filter((c) => ms.some((m) => m.c === c.id));
    let i = i0;
    return `<section class="dia" data-dia="${k}"><h2>${diaTxt(k)}</h2>${cs.map((c) => {
      const g = ms.filter((m) => m.c === c.id), h = `<h3 style="--c:${COMP_COLOR[c.id]}">${compLogo(c)}<b>${esc(c.short)}</b><span>${esc([...new Set(g.map((m) => m.rl))].join(', '))}</span></h3>${tiles(g, i)}`;
      i += g.length; return h;
    }).join('')}</section>`;
  }
  const vacio = (b, t, btn = '') => `<div class="empty"><b>${b}</b>${t}${btn}</div>`;
  // los días de la lista continua: de S.from en adelante, o los ya jugados del más reciente al más antiguo
  function diasDe(desde, hasta) {
    const res = S.view === 'results', by = new Map();
    for (const m of filtered()) {
      if (res ? phase(m) !== 'ft' : m._day < S.from) continue;
      if (!by.has(m._day)) by.set(m._day, []);
      by.get(m._day).push(m);
    }
    const ks = [...by.keys()].sort(); if (res) ks.reverse();
    let i = 0;
    return { ks, html: ks.slice(desde, hasta).map((k) => { const ms = by.get(k).sort((a, b) => a.d.localeCompare(b.d)), h = diaHtml(k, ms, i); i += ms.length; return h; }).join('') };
  }
  const masBtn = (ks) => (ks.length > S.nDays ? '<button class="mas-dias" data-masdias>Ver más días</button>' : '');
  function renderList() {
    const list = $('#list'), head = $('#head');
    if (S.view === 'table') {
      const st = S.tmode === 'stats';
      if (st ? hasStats(S.rcomp) : hasTable(S.rcomp)) { if (st) return renderStats(list, head); head.innerHTML = ''; list.innerHTML = standingsHtml(); return; }
      head.innerHTML = ''; list.innerHTML = vacio(st ? 'Aún no hay estadísticas' : 'Aún no hay clasificación', 'Vuelve cuando haya empezado la competición.');
      return;
    }
    if (S.view === 'dates' || S.view === 'results') {
      const res = S.view === 'results', { ks, html } = diasDe(0, S.nDays);
      head.innerHTML = res && ks.length ? `<button class="tbl-hide" data-revealall>${S.reveal ? 'Ocultar resultados' : 'Ver todos los resultados'}</button>` : '';
      list.innerHTML = ks.length ? html + masBtn(ks)
        : res ? vacio('Aún no hay resultados', 'Aparecerán aquí cuando acabe el primer partido.')
        : vacio('No quedan partidos por delante', S.comp === 'fav' ? 'Ni el Dépor ni el Barça tienen partido con fecha.' : 'Prueba con otra competición.');
      vigila();
    } else {
      const rounds = roundsOf(S.rcomp);
      const r = rounds.find((x) => x.k === S.round[S.rcomp]) || rounds[0];
      if (!r) { head.innerHTML = ''; list.innerHTML = vacio('Aún no hay calendario', 'Vuelve más adelante.'); return; }
      const doneN = r.ms.filter((m) => phase(m) === 'ft').length;
      const nLive = r.ms.filter(isLive).length;
      const range = F.dm.format(keyDate(dayKey(r.first))) === F.dm.format(keyDate(dayKey(r.last)))
        ? F.dm.format(keyDate(dayKey(r.first)))
        : `${F.dm.format(keyDate(dayKey(r.first)))} – ${F.dm.format(keyDate(dayKey(r.last)))}`;
      head.innerHTML = `<h1>${esc(r.l)}</h1>
        <div class="sub"><span>${esc(COMPS[S.rcomp].name)}</span><span>${range.replace(/\./g, '')}</span>
        <span class="progress" title="${doneN} de ${r.ms.length} jugados"><i style="width:${(doneN / r.ms.length) * 100}%"></i></span><span>${doneN}/${r.ms.length}</span>
        ${nLive ? `<span class="pill-live">${nLive} en directo</span>` : ''}</div>`;
      const byDay = new Map();
      for (const m of r.ms) { if (!byDay.has(m._day)) byDay.set(m._day, []); byDay.get(m._day).push(m); }
      let html = '', idx = 0;
      for (const [k, ms] of byDay) { html += `<section class="dia"><h2>${diaTxt(k)}</h2>${tiles(ms, idx)}</section>`; idx += ms.length; }
      list.innerHTML = html;
    }
  }
  // la lista crece sola al llegar al final
  function masDias() {
    const b = $('.mas-dias'); if (!b) return;
    const n = S.nDays; S.nDays += 8;
    const { ks, html } = diasDe(n, S.nDays);
    b.outerHTML = html + masBtn(ks); vigila();
  }
  const masObs = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) masDias(); }, { rootMargin: '700px' });
  const vigila = () => { masObs.disconnect(); const b = $('.mas-dias'); if (b) masObs.observe(b); };

  // ---------- estadísticas de jugadores (ocultas por defecto: también delatan resultados) ----------
  const hasTable = (c) => !!(DATA && DATA.standings && DATA.standings[c]);
  const hasStats = (c) => !!(DATA && DATA.stats && DATA.stats[c] && DATA.stats[c].cats.length);
  function renderStats(list, head) {
    const comp = S.rcomp, st = DATA.stats && DATA.stats[comp];
    head.innerHTML = '';
    const open = S.reveal || S.peekStats.has(comp);
    if (!open) {
      list.innerHTML = `<section class="group"><button class="tbl-lock card" data-stats="${comp}">
          <span class="tbl-ghost" aria-hidden="true">${'<i></i>'.repeat(6)}</span>
          <span class="tbl-cta"><svg viewBox="0 0 24 24"><path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z"/><circle cx="12" cy="12" r="3"/></svg>Ver estadísticas</span>
          <small>Ocultas para no destripar resultados</small></button></section>`;
      return;
    }
    const tn = (id) => esc((T[id] || {}).s || (T[id] || {}).n || '');
    const fav = (id) => FAV.includes(id) ? ' p-fav' : '';
    const cards = st.cats.map((c, ci) => {
      const [top, ...rest] = c.rows;
      const sub = c.id === 'goals' || c.id === 'assists'
        ? (top.pj ? `${c.u} · ${top.pj} PJ` : c.u) : c.u;
      return `<section class="stat card" style="--c:${Colores.de(top.t, T[top.t])};--i:${ci}">
        <div class="stat-h"><b>${esc(c.l)}</b>${c.phase && st.phase ? `<span>${esc(st.phase)}</span>` : ''}</div>
        <div class="stat-top${fav(top.t)}">
          <span class="stat-crest" style="background:${Colores.camiseta(top.t, T[top.t])}">${crest(top.t, 160)}</span>
          <div class="stat-who"><b>${esc(top.p)}</b><span>${tn(top.t)}</span></div>
          <div class="stat-v"><b>${top.v}</b><small>${esc(sub)}</small></div>
        </div>
        <ol class="stat-rest" start="2">${rest.map((r, i) => `<li class="${fav(r.t)}"><i>${i + 2}</i>${crest(r.t, 48)}<span class="n">${esc(r.p)}<small>${tn(r.t)}</small></span><b>${r.v}</b></li>`).join('')}</ol>
      </section>`;
    }).join('');
    list.innerHTML = `<div class="stats-grid">${cards}</div>
      ${S.reveal ? '' : `<div class="stats-hide"><button class="tbl-hide" data-stats="${comp}">Ocultar estadísticas</button></div>`}`;
  }

  // ---------- clasificación (oculta por defecto: delata resultados) ----------
  function formOf(teamId, comp) {
    return M.filter((m) => m.c === comp && (m.h === teamId || m.a === teamId) && phase(m) === 'ft' && Array.isArray(m.sc))
      .sort((a, b) => b.d.localeCompare(a.d)).slice(0, 5).reverse()
      .map((m) => {
        const [gh, ga] = m.sc; const mine = m.h === teamId ? gh - ga : ga - gh;
        return mine > 0 ? 'w' : mine < 0 ? 'l' : 'd';
      });
  }
  function standingsHtml() {
    const comp = S.rcomp;
    const st = DATA.standings && DATA.standings[comp];
    if (!st) return '';
    const open = S.reveal || S.peekTable.has(comp);
    const head = `<div class="group-h" style="--c:${COMP_COLOR[comp]}"><span class="g-logo"><svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16M9 3v18"/></svg></span><b>Clasificación</b><span>${esc(COMPS[comp].name)}</span><span class="g-line"></span>
      ${open && !S.reveal ? `<button class="tbl-hide" data-table="${comp}">Ocultar</button>` : ''}</div>`;
    if (!open) {
      return `<section class="group standings" id="standings">${head}
        <button class="tbl-lock card" data-table="${comp}">
          <span class="tbl-ghost" aria-hidden="true">${'<i></i>'.repeat(6)}</span>
          <span class="tbl-cta"><svg viewBox="0 0 24 24"><path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z"/><circle cx="12" cy="12" r="3"/></svg>Ver clasificación</span>
          <small>Oculta para no destripar resultados</small>
        </button></section>`;
    }
    const rows = st.rows.map((r, i) => {
      const t = T[r.t] || {};
      const fav = FAV.includes(r.t);
      const form = formOf(r.t, comp).map((x) => `<i class="f-${x}">${x === 'w' ? 'G' : x === 'l' ? 'P' : 'E'}</i>`).join('');
      const dg = r.dg > 0 ? '+' + r.dg : String(r.dg);
      return `<tr class="${fav ? 'fav' : ''} ${r.z ? 'z-' + r.z : ''}" style="--i:${i}">
        <td class="pos"><span>${r.r}</span></td>
        <td class="tm"><div class="tmi"><span class="tm-kit" style="background:${Colores.camiseta(r.t, t)}"></span>${crest(r.t, 60)}<span class="${fav ? 'is-fav' : ''}">${esc(t.s || t.n)}</span></div></td>
        <td>${r.pj}</td><td class="wide">${r.g}</td><td class="wide">${r.e}</td><td class="wide">${r.p}</td>
        <td class="wide">${r.gf}:${r.gc}</td><td class="dg">${dg}</td><td class="pts">${r.pts}</td>
        <td class="form wide">${form}</td></tr>`;
    }).join('');
    const legend = st.zones.map((z) => `<span class="lg z-${z.z}"><i></i>${esc(z.l)}</span>`).join('');
    return `<section class="group standings" id="standings">${head}
      <div class="card tbl-wrap"><table class="tbl">
        <thead><tr><th class="pos">#</th><th class="tm">Equipo</th><th>PJ</th><th class="wide">G</th><th class="wide">E</th><th class="wide">P</th><th class="wide">Goles</th><th>DG</th><th class="pts">Pts</th><th class="form wide">Últimos</th></tr></thead>
        <tbody>${rows}</tbody></table>
        ${legend ? `<div class="legend">${legend}</div>` : ''}
      </div></section>`;
  }
  function renderStandings() {
    if (S.view !== 'table' || S.tmode !== 'table') return;
    const el = $('#standings');
    const html = standingsHtml();
    if (el) { if (html) el.outerHTML = html; else el.remove(); }
    else if (html) $('#list').insertAdjacentHTML('beforeend', html);
  }

  // ---------- render: side extra (desktop calendar / round grid) ----------
  function monthCal(monthKey) {
    const days = new Map(daysWith(filtered()).map((d) => [d.k, d]));
    const first = keyDate(monthKey + '-01');
    const startPad = (first.getUTCDay() + 6) % 7;
    const dim = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    const t = todayKey();
    let cells = ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((w) => `<span class="wh">${w}</span>`).join('');
    for (let i = 0; i < startPad; i++) cells += '<span></span>';
    for (let d = 1; d <= dim; d++) {
      const k = `${monthKey}-${String(d).padStart(2, '0')}`;
      const info = days.get(k);
      const dots = info ? [...info.comps].map((c) => `<i style="--c:${COMP_COLOR[c]}"></i>`).join('') : '';
      cells += `<button class="mcal-d ${info ? 'has' : ''} ${k === t ? 'today' : ''} ${k === S.day ? 'sel' : ''}" ${info ? `data-day="${k}"` : 'disabled'}>${d}<span class="dots">${dots}</span></button>`;
    }
    return `<div class="mcal"><div class="mcal-h"><button class="nav-btn" data-cal="-1" aria-label="Mes anterior"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
      <b>${cap(F.month.format(first))}</b><button class="nav-btn" data-cal="1" aria-label="Mes siguiente"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button></div>
      <div class="mcal-g">${cells}</div></div>`;
  }
  function renderSide() {
    const el = $('#sideExtra');
    if (S.view === 'table' || S.view === 'results') { el.innerHTML = ''; return; }
    if (S.view === 'dates') {
      S.calMonth = S.calMonth || S.day.slice(0, 7);
      el.innerHTML = monthCal(S.calMonth);
    } else {
      const rounds = roundsOf(S.rcomp);
      const cur = currentRound(rounds);
      const wide = rounds.some((r) => r.s.length > 4);
      el.innerHTML = `<div class="rgrid-t">${esc(COMPS[S.rcomp].name)} · rondas</div><div class="rgrid ${wide ? 'wide' : ''}">${rounds.map((r) => `<button class="rnd ${r.done ? 'done' : ''} ${r.k === cur ? 'current' : ''} ${r.live ? 'has-live' : ''}" data-round="${r.k}" aria-selected="${r.k === S.round[S.rcomp]}">${esc(r.s)}</button>`).join('')}</div>`;
    }
  }
  function renderFoot() {
    const badgeAsk = canBadge && window.Notification && Notification.permission === 'default'
      ? `<br><button class="foot-link" data-badge>Mostrar en el icono cuántos partidos tuyos hay hoy</button>` : '';
    const html = `<span class="upd${OFFLINE ? ' off' : ''}"><i></i>${OFFLINE ? 'Sin conexión · datos guardados ' : 'Datos '}${relTime(DATA.updated)}</span>${badgeAsk}<br>
      Temporada ${esc(DATA.season)} · Horario de España peninsular<br>
      Datos: ESPN · TV: futbolenlatv.es · Jornadas: openfootball<br>
      Atajos: <span class="kbd">R</span> resultados · <span class="kbd">←</span><span class="kbd">→</span> navegar`;
    $('#footSide').innerHTML = html;
    $('#footMain').innerHTML = html;
  }

  // ---------- número en el icono: partidos de tus equipos que quedan hoy ----------
  // En iPhone solo con la app añadida a la pantalla de inicio y permiso de avisos.
  // Se actualiza cada vez que abres o vuelves a la app.
  const canBadge = 'setAppBadge' in navigator;
  function updateBadge() {
    if (!canBadge || !M.length) return;
    const today = todayKey();
    const n = M.filter((m) => m._day === today && (FAV.includes(m.h) || FAV.includes(m.a)) && ['pre', 'delayed', 'live', 'ht', 'break', 'pens'].includes(phase(m))).length;
    (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  }
  async function askBadge() {
    try { await Notification.requestPermission(); } catch { /* */ }
    if (Notification.permission === 'granted') { updateBadge(); toast('Listo: verás el número en el icono'); } else toast('Sin permiso de avisos no se puede poner el número');
    renderFoot();
  }

  function renderAll({ animate = false, dir = 1, scroll = 'instant' } = {}) {
    document.body.dataset.view = S.view;
    renderSeg(); renderComps(); renderStrip(scroll); renderSide(); renderHero(); renderFoot(); updateBadge();
    if (animate) vt(renderList, dir); else renderList();
  }

  // ---------- patch (live updates without re-animating) ----------
  function patch(ids) {
    for (const id of ids) {
      const m = BY.get(id);
      $$(`[data-id="${id}"]`).forEach((el) => {
        if (el.classList.contains('match')) {
          el.className = rowClass(m);
          $('.mid', el).innerHTML = rowMid(m); $('.sc', el).innerHTML = rowScore(m); $('.meta', el).innerHTML = tvBadges(m);
        } else if (el.classList.contains('hcard')) {
          if (isLive(m)) $('.hmid', el).innerHTML = midHtml(m, true);
        }
      });
    }
  }
  function refreshReveal() {
    $('#revealBtn').setAttribute('aria-pressed', String(S.reveal));
    patch(M.filter(hasScore).map((m) => m.id));
    renderStandings();
    if (S.view === 'table' && S.tmode === 'stats') renderList();
    const ra = $('[data-revealall]'); if (ra) ra.textContent = S.reveal ? 'Ocultar resultados' : 'Ver todos los resultados';
    if (!$('#sheet').hidden && sheetId) openSheet(sheetId, true);
  }

  // ---------- alineaciones (ESPN summary; sólo nombres, dorsales y posiciones: nada que destripe) ----------
  const LU = new Map(), luBusy = new Set(), luRetry = new Set();
  const LU_EARLY = 90 * 60e3; // ESPN las publica ~1 h antes
  const hex = (c) => (/^[0-9a-f]{6}$/i.test(c || '') ? c.toLowerCase() : null);
  const lum = (c) => { const n = parseInt(c, 16), f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(n >> 16) + .7152 * f((n >> 8) & 255) + .0722 * f(n & 255); };
  const cdist = (a, b) => { const x = parseInt(a, 16), y = parseInt(b, 16); return Math.abs((x >> 16) - (y >> 16)) + Math.abs(((x >> 8) & 255) - ((y >> 8) & 255)) + Math.abs((x & 255) - (y & 255)); };
  function posKey(name = '') {
    const n = name.toLowerCase();
    const depth = n.includes('goalkeeper') ? 0 : n.includes('wing back') ? 1.5 : /defender|back/.test(n) ? 1 : n.includes('defensive') ? 2
      : n.includes('attacking') ? 4 : /forward|striker|winger/.test(n) ? 5 : 3;
    const lat = n.includes('center left') ? -.5 : n.includes('center right') ? .5 : n.includes('left') ? -1 : n.includes('right') ? 1 : 0;
    return { depth, lat };
  }
  function parseLineup(d) {
    const R = d.rosters || [];
    const sides = ['home', 'away'].map((ha) => {
      const r = R.find((x) => x.homeAway === ha); if (!r) return null;
      const pl = (r.roster || []).map((p) => ({ n: p.athlete?.shortName || p.athlete?.displayName || '', l: p.athlete?.lastName || p.athlete?.displayName || '', j: p.jersey || '', pos: p.position?.name || '', ab: p.position?.abbreviation || '', s: !!p.starter }));
      const xi = pl.filter((p) => p.s); if (xi.length !== 11) return null;
      const gk = xi.find((p) => posKey(p.pos).depth === 0) || xi[0];
      const out = xi.filter((p) => p !== gk).map((p) => ({ ...p, ...posKey(p.pos) })).sort((a, b) => a.depth - b.depth);
      let counts = String(r.formation || '').split('-').map(Number).filter((x) => x > 0);
      if (counts.reduce((a, b) => a + b, 0) !== 10) { const g = new Map(); out.forEach((p) => g.set(p.depth, (g.get(p.depth) || 0) + 1)); counts = [...g.values()]; }
      const lines = [[gk]]; let i = 0;
      for (const c of counts) { lines.push(out.slice(i, i + c).sort((a, b) => a.lat - b.lat)); i += c; }
      const team = (d.boxscore?.teams || []).find((t) => t.team?.id === r.team?.id)?.team || r.team || {};
      return { f: r.formation || counts.join('-'), lines, bench: pl.filter((p) => !p.s), kit: hex(r.uniform?.color) || hex(team.color) || 'cccccc', alt: hex(r.uniform?.alternateColor) || hex(team.alternateColor) };
    });
    if (!sides[0] || !sides[1]) return null;
    const [H, A] = sides; // si las equipaciones se confunden, el visitante usa su color alternativo
    if (A.alt && cdist(H.kit, A.kit) < 120) A.kit = A.alt;
    return sides;
  }
  function luDot(p, kit) {
    const ink = lum(kit) > .4 ? '#0b0c0b' : '#fff';
    return `<div class="lu-p" title="${esc(p.n)}"><span class="lu-dot" style="background:#${kit};color:${ink}">${esc(p.j)}</span><span class="lu-n">${esc(p.l)}</span></div>`;
  }
  function lineupHtml(m) {
    const L = LU.get(m.id);
    if (!L) {
      const soon = Date.parse(m.d) - Date.now() > LU_EARLY && phase(m) === 'pre';
      const msg = soon ? 'Se publican aprox. 1 h antes del inicio' : luBusy.has(m.id) ? 'Cargando…' : 'Aún no publicadas';
      return `<h3>Alineaciones</h3><div class="lu-empty">${msg}</div>`;
    }
    const [H, A] = L, t = T[m.h] || {}, a = T[m.a] || {};
    const half = (S_, top) => {
      const rows = top ? S_.lines : [...S_.lines].reverse();
      return `<div class="lu-half${top ? ' top' : ''}">${rows.map((r) => `<div class="lu-row">${(top ? [...r].reverse() : r).map((p) => luDot(p, S_.kit)).join('')}</div>`).join('')}</div>`;
    };
    const tag = (id, tm, S_) => `<div class="lu-tag">${crest(id, 60)}<b>${esc(tm.s || tm.n)}</b><span>${esc(S_.f)}</span></div>`;
    const bench = (S_, id, tm) => `<div class="lu-bc"><div class="lu-bh">${crest(id, 40)}${esc(tm.s || tm.n)}</div>${S_.bench.map((p) => `<div><i>${esc(p.j)}</i>${esc(p.n)}</div>`).join('')}</div>`;
    return `<h3>Alineaciones</h3>
      <div class="lu-pitch">${tag(m.h, t, H)}${half(H, true)}<div class="lu-mid"></div>${half(A, false)}${tag(m.a, a, A)}</div>
      ${H.bench.length || A.bench.length ? `<details class="lu-bench"><summary>Suplentes</summary><div class="lu-bg">${bench(H, m.h, t)}${bench(A, m.a, a)}</div></details>` : ''}`;
  }
  async function loadLineup(m) {
    if (LU.has(m.id) || luBusy.has(m.id)) return;
    if (phase(m) === 'pre' && Date.parse(m.d) - Date.now() > LU_EARLY) return;
    luBusy.add(m.id);
    try {
      const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${COMPS[m.c].espn}/summary?event=${m.id}&lang=es&region=es`);
      const L = parseLineup(await r.json());
      if (L) LU.set(m.id, L);
    } catch { /* sin red */ }
    luBusy.delete(m.id);
    if (!LU.has(m.id) && !luRetry.has(m.id)) { luRetry.add(m.id); setTimeout(() => { luRetry.delete(m.id); if (sheetId === m.id) loadLineup(m); }, 120e3); }
    const box = sheetId === m.id && $('#sdLineup');
    if (box) { const open = $('.lu-bench', box)?.open; box.innerHTML = lineupHtml(m); if (open) $('.lu-bench', box).open = true; }
  }

  // ---------- sheet ----------
  let sheetId = null, sheetMode = null;
  // goles y expulsados (solo si el resultado está a la vista)
  function eventsHtml(m) {
    const ev = m.ev || [];
    if (!ev.length) return (phase(m) === 'ft' && m.sc && m.sc[0] + m.sc[1] === 0) ? `<div class="sd-sec"><h3>Goles y expulsiones</h3><p class="ev-none">Sin goles</p></div>` : '';
    const ICON = {
      g: '<svg class="ev-ball" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7.5l3.4 2.5-1.3 4h-4.2l-1.3-4zM12 3v4.5M15.4 10l4.8-1.6M14.1 14l2.9 4.2M9.9 14l-2.9 4.2M8.6 10L3.8 8.4"/></svg>',
      r: '<i class="ev-red"></i>',
    };
    const TAG = { p: ' <small>(pen.)</small>', og: ' <small>(p.p.)</small>' };
    const rows = ev.map(([t, side, k, n]) => {
      const ico = k === 'r' ? ICON.r : ICON.g;
      const who = `<span class="ev-who">${ico}<span>${esc(n || '—')}${TAG[k] || ''}</span></span>`;
      return `<li class="ev-${side}${k === 'r' ? ' is-red' : ''}">${side === 'h' ? who : '<span></span>'}<b>${esc(t)}</b>${side === 'a' ? who : '<span></span>'}</li>`;
    }).join('');
    const reds = ev.filter((e) => e[2] === 'r').length;
    return `<div class="sd-sec"><h3>${reds ? 'Goles y expulsiones' : 'Goles'}</h3><ol class="evs">${rows}</ol></div>`;
  }
  function openSheet(id, refresh = false) {
    const m = BY.get(id); if (!m) return;
    sheetId = id; sheetMode = 'match';
    const benchOpen = refresh && !!$('#sdLineup .lu-bench')?.open;
    const t = T[m.h] || {}, a = T[m.a] || {}, comp = COMPS[m.c];
    const tv = tvList(m);
    // partido ya jugado: el canal solo como dato, en una línea discreta
    const past = phase(m) === 'ft';
    const aired = [...new Set(tv.map((c) => c.n.replace(/ · .*/, '').replace(/\s+\d+$/, '').trim()))].join(' · ');
    const isShown = shown(m);
    const BRAND_NAME = { movistar: 'Movistar Plus+', dazn: 'DAZN', rtve: 'RTVE', orange: 'Orange TV', stream: 'Streaming', ott: 'Plataforma' };
    const chs = tv.length ? `<div class="chs-grid">${tv.map((c) => {
      const x = chInfo(c);
      const full = c.n.replace(/ · .*/, '').replace(/\s*\(gratis\)/i, '').replace(/^Movistar\+$/, 'Movistar Plus+');
      const brand = x.free ? 'DAZN · gratis' : full !== x.sub ? full : BRAND_NAME[x.b] || 'TV';
      const dial = x.dl ? x.dl.split(' · ').map((d) => `<small>${esc(d)}</small>`).join('') : x.free ? '<small>Con registro en la app</small>' : x.region ? `<small>${esc(x.region)}</small>` : '';
      return `<div class="chq${x.free ? ' free' : ''}" title="${esc(c.n)}">${x.wide ? `<span class="chq-logo lg-${x.wide}">${chImg(x.wide)}</span>` : chIco(x)}<b>${esc(x.sub || c.n)}</b><span class="chq-br">${esc(brand)}</span>${dial}</div>`;
    }).join('')}</div>` : `<div class="ch"><span class="ch-ico">?</span><div><b>Canal por confirmar</b><small>Se actualiza automáticamente</small></div></div>`;
    $('#sheetBody').innerHTML = `
      <div class="sd-top">${compLogo(comp)}<span id="sheetTitle">${esc(comp.name)} · ${esc(m.rl)}</span></div>
      <div class="sd-hero" style="${tintas(m)}">
        ${duo(m, 240)}
        <div class="hmid mid" data-sheet-mid>${midHtml(m, true)}</div>
        <div class="h-pie"><b>${esc(t.n)}</b><b>${esc(a.n)}</b></div>
      </div>
      <div class="sd-when">${cap(F.full.format(new Date(m.d)))}</div>
      ${past && aired ? `<div class="sd-aired">Se emitió en ${esc(aired)}</div>` : ''}
      ${hasScore(m) && !isShown ? `<div class="sd-reveal"><button data-reveal="${m.id}">Ver resultado</button></div>` : ''}
      ${isShown && m.note ? `<div class="sd-note">${esc(m.note)}</div>` : ''}
      ${isShown ? eventsHtml(m) : ''}
      ${past ? '' : `<div class="sd-sec"><h3>Dónde verlo en España</h3><div class="chs">${chs}</div></div>`}
      ${['pre', 'delayed', 'live', 'ht', 'break', 'pens'].includes(phase(m)) && window.MiFuPlex ? `<div class="sd-sec"><h3>Grabar en Plex</h3><div class="plex" id="plexBox"></div><div class="ntfy" id="ntfyBox"></div></div>` : ''}
      ${past && window.MiFuPlex?.connected() && Date.now() - Date.parse(m.d) < 120 * 864e5 ? `<div class="sd-sec" id="recSec"><h3>Grabación en Plex</h3><div class="plex" id="plexRecBox"><p class="plex-tx"><span class="plex-spin"></span>Buscando la grabación…</p></div></div>` : ''}
      <div class="sd-sec" id="sdLineup">${lineupHtml(m)}</div>
      <div class="sd-sec"><h3>Información</h3><div class="info">
        <div><small>Competición</small><b>${esc(comp.name)}</b></div>
        <div><small>Ronda</small><b>${esc(m.rl)}</b></div>
        ${m.v ? `<div class="wide"><small>Estadio</small><b>${esc(m.v)}</b></div>` : ''}
      </div></div>
      <a class="sd-link" href="https://www.espn.com.mx/futbol/partido/_/juegoId/${m.id}" target="_blank" rel="noopener">Ficha en ESPN<svg viewBox="0 0 24 24" width="16" height="16"><path d="M7 17L17 7M9 7h8v8"/></svg></a>`;
    if (benchOpen) $('#sdLineup .lu-bench').open = true;
    if (!refresh) showSheet();
    if ($('#plexBox')) plexRender(m);
    if ($('#plexRecBox')) recRender(m);
    loadLineup(m);
  }

  // ---------- Plex: grabar el partido ----------
  let plexCands = [], plexPlan = null;
  const hm = (t) => F.time.format(new Date(t * 1000));
  const teamNames = (id) => { const x = T[id] || {}; return [x.n, x.s].filter(Boolean); };
  // ¿Puede haber prórroga? Eliminatorias de Champions, Copa y Supercopa, salvo los partidos de ida
  const mayGoExtra = (m) => m.c !== 'laliga' && !/^j\d/.test(m.rk || '') && !/-ida$/.test(m.rk || '');
  // «Movistar LaLiga 3» si se sabe el nombre del canal; si no, «canal 3»
  const chTxt = (o) => (o.chName && window.MiFuPlex?.chName(o.chName)) || `canal ${o.ch}`;
  const plexBtn = (act, txt, cls = '') => `<button class="plex-btn ${cls}" data-plex="${act}">${txt}</button>`;
  async function plexRender(m, msg = '') {
    const box = $('#plexBox'); if (!box || sheetId !== m.id) return;
    const P = window.MiFuPlex;
    ntfyRender();
    if (!P.connected()) {
      box.innerHTML = `<p class="plex-tx">Conecta tu cuenta de Plex una vez y podrás grabar cualquier partido desde aquí.</p>${plexBtn('login', 'Conectar con Plex')}`;
      return;
    }
    let rec = P.recs()[m.id];
    if (!rec && !msg) {
      box.innerHTML = `<p class="plex-tx"><span class="plex-spin"></span>Comprobando si ya está programado…</p>`;
      const g = await P.scheduled().then((gs) => grabOf(m, gs)).catch(() => null);
      if (sheetId !== m.id) return;
      if (g) { rec = adoptRec(m, g); if (!REC.has(m.id)) { REC.set(m.id, g.status); patch([m.id]); renderHero(); } }
    }
    if (rec) {
      box.innerHTML = `<p class="plex-tx">Comprobando la grabación…</p>`;
      const st = await P.status(rec.key).catch(() => null);
      if (sheetId !== m.id) return;
      if (st && (st.state === 'gone' || st.state === 'none')) {
        P.saveRec(m.id, null);
        // ¿la cambiaron por otra (p. ej. de canal) desde otro sitio? entonces se muestra esa
        const g = await P.scheduled().then((gs) => grabOf(m, gs)).catch(() => null);
        if (sheetId !== m.id) return;
        return g ? plexRender(m) : plexRender(m, 'La grabación ya no existe en Plex.');
      }
      if (st && st.state === 'error') {
        const con = st.conflicts?.length ? ` con «${esc(st.conflicts[0])}»` : '';
        plexPlan = await P.marginFix(rec.key).catch(() => null);
        if (sheetId !== m.id) return;
        if (plexPlan) {
          const x = plexPlan, o = x.mineFirst ? x.second : x.first;
          const what = x.mineFirst
            ? `Esta grabación terminará a las ${hm(x.firstEnd)} y la otra empezará a las ${hm(x.secondStart)}.`
            : `La otra grabación terminará a las ${hm(x.firstEnd)} y esta empezará a las ${hm(x.secondStart)}.`;
          box.innerHTML = `<div class="plex-ok plex-bad"><b>⚠ Choca solo por los márgenes</b><span>Los partidos no se pisan, pero los minutos extra de antes y después sí, con «${esc(o.title)}» (${hm(o.b)}–${hm(o.e)}). Puedo recortarlos para que se graben los dos.</span><small>${what}${x.lostExtra ? ' Se pierde el margen por prórroga del primero.' : ''}</small></div>${plexBtn('fix', 'Ajustar márgenes y grabar los dos')}${plexBtn('cancel', 'Cancelar esta grabación', 'ghost')}`;
          return;
        }
        box.innerHTML = `<div class="plex-ok plex-bad"><b>⚠ No se grabará</b><span>Coincide a la misma hora${con}. Solo hay 1 sintonizador: cancela una de las dos.</span><small>${esc(cap(chTxt(rec)))} · ${hm(rec.begins)}–${hm(rec.ends)}</small></div>${plexBtn('cancel', 'Cancelar esta grabación', 'ghost')}`;
        return;
      }
      const live = st?.state === 'inprogress';
      box.innerHTML = `<div class="plex-ok"><b>● ${live ? 'Grabando ahora' : 'Grabación programada'}</b><span>${esc(cap(chTxt(rec)))} · ${esc(rec.title)}</span><small>${hm(rec.begins)}–${hm(rec.ends)} + márgenes${rec.extra ? ` (${rec.extra} min al final por posible prórroga)` : ''}</small></div>${plexBtn('cancel', 'Cancelar grabación', 'ghost')}`;
      return;
    }
    box.innerHTML = `${msg ? `<p class="plex-tx">${esc(msg)}</p>` : ''}${plexBtn('find', 'Grabar en Plex')}<button class="plex-link" data-plex="logout">Desconectar Plex</button>`;
  }
  async function plexAction(act) {
    const m = BY.get(sheetId); const box = $('#plexBox'); if (!m || !box) return;
    const P = window.MiFuPlex;
    const busy = (t) => { box.innerHTML = `<p class="plex-tx"><span class="plex-spin"></span>${esc(t)}</p>`; };
    try {
      if (act === 'login') { busy('Inicia sesión en la ventana de Plex…'); await P.login(); toast('Plex conectado'); plexSync(); return plexRender(m); }
      if (act === 'logout') { await ntfySync(new Map()); P.logout(); toast('Plex desconectado'); const ids = [...REC.keys()]; REC.clear(); patch(ids); renderHero(); return plexRender(m); }
      if (act === 'cancel') {
        busy('Cancelando…'); await P.cancel(P.recs()[m.id].key); P.saveRec(m.id, null); ntfyDrop(m.id); toast('Grabación cancelada'); REC.delete(m.id); patch([m.id]); renderHero(); plexSync(); return plexRender(m);
      }
      if (act === 'fix' && plexPlan) {
        busy('Ajustando los márgenes…');
        await P.applyFix(plexPlan); plexPlan = null;
        await new Promise((r) => setTimeout(r, 2500)); // Plex tarda un momento en recalcular
        toast('Márgenes ajustados'); plexSync();
        return plexRender(m);
      }
      if (act === 'find') {
        busy('Buscando el partido en la guía de Plex…');
        plexCands = await P.find(m, { h: teamNames(m.h), a: teamNames(m.a) });
        if (sheetId !== m.id) return;
        if (!plexCands.length) {
          const days = (Date.parse(m.d) - Date.now()) / 864e5;
          return plexRender(m, days > 1.5
            ? `Este partido aún no aparece en la guía de Plex. Movistar y DAZN suelen publicar los partidos en sus canales entre 1 y 3 días antes: vuelve a intentarlo ${days > 4 ? 'más cerca de la fecha' : 'mañana'}.`
            : 'No encuentro este partido en la guía de Plex. Puede que el canal que lo emite no esté en tu lista de canales.');
        }
        if (plexCands.length === 1) return plexAction('pick:0');
        box.innerHTML = `<p class="plex-tx">Se emite en varios canales. ¿Cuál grabo?</p>` + plexCands.slice(0, 4).map((c, i) =>
          `<button class="plex-opt" data-plex="pick:${i}"><b>${esc(cap(chTxt(c)))}</b><span>${esc(c.title)}</span><small>${hm(c.begins)}–${hm(c.ends)}</small></button>`).join('');
        return;
      }
      if (act.startsWith('pick:')) {
        const c = plexCands[Number(act.slice(5))]; if (!c) return;
        busy(`Programando en ${chTxt(c)}…`);
        const rec = await P.record(c, mayGoExtra(m) ? { endOffsetMinutes: 45 } : {});
        P.saveRec(m.id, rec); toast(`Grabación programada en ${chTxt(c)}`); REC.set(m.id, 'scheduled'); patch([m.id]); renderHero(); plexSync();
        return plexRender(m);
      }
    } catch (e) {
      plexRender(m, e.message || 'Algo ha fallado con Plex');
    }
  }
  // ---------- Plex: ¿se grabó bien el partido? ----------
  const durTxt = (s) => { const h = Math.floor(s / 3600), mi = Math.round((s % 3600) / 60); return h ? `${h} h ${String(mi).padStart(2, '0')} min` : `${mi} min`; };
  // Cubre el partido si empieza antes del pitido (con 5 min de tolerancia) y dura al menos hasta el minuto 112.
  // No mira la prórroga a propósito: avisar de que falta la prórroga sería un spoiler.
  const recCovers = (m, r) => { const k = Date.parse(m.d) / 1000; return r.begins <= k + 300 && r.begins + r.dur >= k + 112 * 60; };
  function recCard(m, r) {
    const k = Date.parse(m.d) / 1000, end = r.begins + r.dur;
    const meta = `${esc(cap(chTxt(r)))} · ${hm(r.begins)}–${hm(end)} · ${durTxt(r.dur)}${r.viewed ? ' · visto' : r.offset > 60 ? ` · lo dejaste en el ${Math.round(r.offset / 60)}'` : ''}`;
    const notes = [];
    if (r.begins > k + 300) notes.push(`Empezó a grabar a las ${hm(r.begins)}: falta el principio.`);
    else if (end < k + 112 * 60) notes.push(`Se cortó a las ${hm(end)}: falta el final del partido.`);
    let cls = '', head;
    if (r.status && r.status !== 'complete') head = '● Grabando ahora';
    else if (r.review && !r.review.ok) { cls = 'plex-bad'; head = '⚠ Grabación con fallos'; notes.unshift(r.review.text); }
    else if (notes.length) { cls = 'plex-bad'; head = '⚠ Grabación incompleta'; }
    else if (r.review) { cls = 'rec-good'; head = '✓ Grabación correcta'; notes.unshift(r.review.text); }
    else head = 'Grabado · pendiente de revisar';
    return `<div class="plex-ok ${cls}"><b>${head}</b>${notes.map((n) => `<span>${esc(n)}</span>`).join('')}<small>${meta}</small></div>`;
  }
  async function recRender(m) {
    const box = $('#plexRecBox'); if (!box) return;
    const P = window.MiFuPlex;
    let r;
    try { r = await P.recordingOf(m, { h: teamNames(m.h), a: teamNames(m.a) }); } catch (e) {
      if (sheetId === m.id && $('#plexRecBox')) $('#plexRecBox').innerHTML = `<p class="plex-tx">${esc(e.message || 'No llego a Plex')}</p>`;
      return;
    }
    if (sheetId !== m.id || !$('#plexRecBox')) return;
    const asked = P.recs()[m.id];
    if (!r) {
      // Mientras graba, el archivo aún no está en la biblioteca: preguntamos a Plex por la grabación en curso
      // (puede haberse reprogramado con otra clave, así que se busca por partido y hora, no por la clave guardada).
      const k = Date.parse(m.d) / 1000;
      const ops = await P.scheduled().catch(() => null);
      if (sheetId !== m.id || !$('#plexRecBox')) return;
      const op = (ops || []).find((o) => Math.abs((o.begins || 0) - k) < 3 * 3600 && P.sameMatch(o.title, { h: teamNames(m.h), a: teamNames(m.a) }));
      if (op && (op.status === 'inprogress' || op.status === 'scheduled')) {
        const fin = (op.ends || 0) + (op.extra || 30) * 60;
        $('#plexRecBox').innerHTML = `<div class="plex-ok"><b>● ${op.status === 'inprogress' ? 'Grabando ahora' : 'Grabación programada'}</b><span>En ${esc(cap(chTxt(op)))}. El archivo aparecerá aquí cuando termine${fin ? `, hacia las ${hm(fin)}` : ''}.</span></div>`;
        return;
      }
      if (!asked && !op) { $('#recSec')?.remove(); return; }
      if (!ops) { $('#plexRecBox').innerHTML = '<p class="plex-tx">No llego a Plex para comprobar la grabación.</p>'; return; }
      // solo se afirma que no hay grabación cuando de verdad ya debería haber terminado
      if (Date.now() / 1000 < k + 4 * 3600) { $('#plexRecBox').innerHTML = '<p class="plex-tx">La grabación aún no está en la biblioteca de Plex. Vuelve a mirar en un rato.</p>'; return; }
      const how = op?.status === 'error' ? 'Plex dio un error al grabarlo' : 'en Plex no hay ningún archivo de este partido';
      $('#plexRecBox').innerHTML = `<div class="plex-ok plex-bad"><b>✕ No se ha grabado</b><span>Estaba programado${asked ? ` en ${esc(chTxt(asked))}` : ''}, pero ${how}.</span><small>Revisa el registro de Plex o la vigilancia del Mac.</small></div>`;
      return;
    }
    $('#plexRecBox').innerHTML = recCard(m, r) + `<a class="plex-btn rec-play" href="${esc(r.url)}" target="_blank" rel="noopener" data-play="${esc(r.rk)}" data-off="${r.viewed ? 0 : r.offset}">▶ Ver la grabación</a>`;
  }

  // ---------- Grabaciones: biblioteca de partidos grabados ----------
  const gb = (b) => (b / 1e9).toLocaleString('es-ES', { maximumFractionDigits: 1 }) + ' GB';
  const matchOfRec = (r) => M.find((m) => { const k = Date.parse(m.d) / 1000; return r.begins > k - 3 * 3600 && r.begins < k + 3600 && window.MiFuPlex.sameMatch(r.title, { h: teamNames(m.h), a: teamNames(m.a) }); });
  const AUTODEL = [[0, 'Nunca'], [1, 'Al día siguiente'], [3, 'A los 3 días'], [7, 'A la semana']];
  let recsList = [], recDelArm = null;
  async function openRecsSheet(fresh = true) {
    sheetMode = 'recs'; sheetId = null;
    const body = $('#sheetBody');
    if ($('#sheet').hidden) {
      body.innerHTML = `<div class="sd-top"><span id="sheetTitle">Grabaciones</span></div><p class="plex-tx"><span class="plex-spin"></span>Leyendo tu biblioteca de Plex…</p>`;
      showSheet();
    }
    try { recsList = (await window.MiFuPlex.recordings({ fresh })).slice().sort((a, b) => b.begins - a.begins); } catch (e) {
      if (sheetMode === 'recs') body.innerHTML = `<div class="sd-top"><span id="sheetTitle">Grabaciones</span></div><p class="plex-tx">${esc(e.message || 'No llego a Plex')}</p>`;
      return;
    }
    if (sheetMode === 'recs') renderRecs();
  }
  function renderRecs() {
    const total = recsList.reduce((n, r) => n + r.size, 0), seen = recsList.filter((r) => r.viewed).length;
    const ad = store.get('autoDel', 0);
    const items = recsList.map((r) => {
      const m = matchOfRec(r);
      const t = m ? T[m.h] || {} : null, a = m ? T[m.a] || {} : null;
      const name = m ? `${esc(t.s || t.n)} – ${esc(a.s || a.n)}` : esc(r.title);
      const when = cap(F.full.format(new Date(r.begins * 1000))).replace(/,? \d{1,2}:\d{2}$/, '');
      let st, cls;
      if (r.status && r.status !== 'complete') { st = '● Grabando'; cls = 'live'; }
      else if (r.review && !r.review.ok) { st = '⚠ Con fallos'; cls = 'bad'; }
      else if (m && !recCovers(m, r)) { st = '⚠ Incompleta'; cls = 'bad'; }
      else if (r.review) { st = '✓ Correcta'; cls = 'good'; }
      else { st = 'Sin revisar'; cls = ''; }
      const vw = r.viewed ? '<span class="rc-chip">Vista</span>' : r.offset > 60 ? `<span class="rc-chip">A medias · ${Math.round(r.offset / 60)}'</span>` : '';
      const arm = recDelArm === r.rk;
      return `<div class="rec-item${r.viewed ? ' seen' : ''}">
        <div class="rc-crests">${m ? crest(m.h, 80) + crest(m.a, 80) : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5.5" width="14" height="13" rx="3"/><path d="M16.5 10.5l5-3v9l-5-3"/></svg>'}</div>
        <div class="rc-main">
          <b>${name}</b>
          <small>${esc(when)} · ${hm(r.begins)}–${hm(r.begins + r.dur)} · ${durTxt(r.dur)} · ${gb(r.size)}</small>
          <div class="rc-chips"><span class="rc-chip ${cls}">${st}</span>${vw}</div>
          ${r.review && !r.review.ok ? `<small class="rc-why">${esc(r.review.text)}</small>` : ''}
        </div>
        <div class="rc-acts">
          <a class="rc-btn play" href="${esc(r.url)}" target="_blank" rel="noopener" data-play="${esc(r.rk)}" data-off="${r.viewed ? 0 : r.offset}" aria-label="Ver la grabación">▶</a>
          <button class="rc-btn del${arm ? ' armed' : ''}" data-recdel="${esc(r.rk)}" aria-label="Borrar grabación">${arm ? '¿Borrar?' : '🗑'}</button>
        </div>
      </div>`;
    }).join('');
    $('#sheetBody').innerHTML = `<div class="sd-top"><span id="sheetTitle">Grabaciones</span></div>
      <p class="recs-sum">${recsList.length ? `${recsList.length} grabaci${recsList.length > 1 ? 'ones' : 'ón'} · ${gb(total)}${seen ? ` · ${seen} vista${seen > 1 ? 's' : ''}` : ''}` : 'No hay ninguna grabación.'}</p>
      <div class="sd-sec"><h3>Borrar las ya vistas</h3><div class="seg-mini" role="radiogroup">${AUTODEL.map(([d, l]) => `<button role="radio" aria-checked="${ad === d}" data-autodel="${d}">${l}</button>`).join('')}</div>
      <small class="recs-note">Se borran solas cuando abres MiFU, contando desde que terminaste de verlas.</small></div>
      <div class="recs-list">${items}</div>`;
    Cristal.viaja($('#sheetBody .seg-mini'), '[aria-checked="true"]');
  }
  async function recDelete(rk) {
    if (recDelArm !== rk) { recDelArm = rk; renderRecs(); setTimeout(() => { if (recDelArm === rk) { recDelArm = null; if (sheetMode === 'recs') renderRecs(); } }, 4000); return; }
    recDelArm = null;
    try { await window.MiFuPlex.remove(rk); toast('Grabación borrada'); } catch (e) { toast(e.status === 401 || e.status === 403 ? 'Plex no permite borrar: activa «Permitir borrar contenido» en los ajustes del servidor' : 'No se pudo borrar'); }
    openRecsSheet(true);
  }
  // borrado automático de lo ya visto (si lo has activado)
  let cleaning = false;
  async function autoClean() {
    const days = store.get('autoDel', 0); if (!days || cleaning) return;
    cleaning = true;
    try {
      const old = (await window.MiFuPlex.recordings({ fresh: true })).filter((r) => r.viewed && r.lastViewed && Date.now() / 1000 - r.lastViewed > days * 86400);
      let n = 0;
      for (const r of old) { try { await window.MiFuPlex.remove(r.rk); n++; } catch { /* */ } }
      if (n) toast(`Borrada${n > 1 ? 's' : ''} ${n} grabaci${n > 1 ? 'ones' : 'ón'} que ya habías visto`);
    } catch { /* sin Plex: otra vez será */ } finally { cleaning = false; }
  }

  // ---------- avisos en ntfy cuando empieza una grabación ----------
  // Se programan en ntfy (máx. 3 días antes) con un id por partido: si la grabación
  // se cancela o cambia de hora, el aviso se borra o se reemplaza.
  const NTFY_MAX = 3 * 864e5 - 10 * 60e3;
  const ntfyUrl = () => { const v = store.get('ntfy', ''); return !v ? '' : /^https?:\/\//.test(v) ? v.replace(/\/+$/, '') : `https://ntfy.sh/${v}`; };
  const ntfySeq = (id) => `mifu-${id}`;
  let ntfyEdit = false;
  // opciones como parámetros de la URL: admiten tildes (las cabeceras HTTP no)
  async function ntfyPost(base, body, opt = {}) {
    const r = await fetch(`${base}?${new URLSearchParams(opt)}`, { method: 'POST', body });
    if (!r.ok) throw new Error(`ntfy respondió ${r.status}`);
  }
  async function ntfySchedule(base, m, g) {
    const t = T[m.h] || {}, a = T[m.a] || {}, comp = COMPS[m.c];
    await ntfyPost(base, `${comp.name}${g.ch ? ` · ${chTxt(g)}` : ''} · ${hm(g.begins)}`, {
      'sequence-id': ntfySeq(m.id), at: String(g.begins),
      title: `Empieza a grabarse ${t.s || t.n} – ${a.s || a.n}`,
      tags: 'red_circle', click: location.origin + location.pathname,
    });
  }
  // want: Map idPartido -> {begins, ch}; sent: { idPartido: begins } en este navegador
  async function ntfySync(want) {
    const base = ntfyUrl(); if (!base) return;
    const sent = store.get('ntfySent', {}), now = Date.now();
    for (const [id, g] of want) {
      const at = g.begins * 1000;
      if (at < now + 20e3 || at > now + NTFY_MAX || sent[id] === g.begins) continue;
      try { await ntfySchedule(base, BY.get(id), g); sent[id] = g.begins; } catch { /* reintento en la próxima sincronización */ }
    }
    for (const id of Object.keys(sent)) {
      if (sent[id] * 1000 < now) { delete sent[id]; continue; }
      if (!want.has(id)) { try { await fetch(`${base}/${ntfySeq(id)}`, { method: 'DELETE' }); delete sent[id]; } catch { /* */ } }
    }
    store.set('ntfySent', sent);
  }
  // al cancelar desde aquí, borra el aviso aunque lo programara otro dispositivo
  function ntfyDrop(id) {
    const base = ntfyUrl(); if (!base) return;
    fetch(`${base}/${ntfySeq(id)}`, { method: 'DELETE' }).catch(() => {});
    const sent = store.get('ntfySent', {}); delete sent[id]; store.set('ntfySent', sent);
  }
  function ntfyRender() {
    const box = $('#ntfyBox'); if (!box) return;
    if (!window.MiFuPlex?.connected()) { box.innerHTML = ''; return; }
    const v = store.get('ntfy', '');
    if (ntfyEdit) {
      const sug = v || `mifu-${Array.from(crypto.getRandomValues(new Uint8Array(14)), (b) => (b % 36).toString(36)).join('')}`;
      box.innerHTML = `<div class="ntfy-form"><label for="ntfyIn">Tema de ntfy</label>
        <input id="ntfyIn" value="${esc(sug)}" autocomplete="off" autocapitalize="off" spellcheck="false">
        <small>Suscríbete a este tema en tu app de ntfy (servidor ntfy.sh). Usa un nombre difícil de adivinar: quien lo sepa puede leer los avisos. Si tienes tu propio servidor, pega la URL completa del tema.</small>
        <div class="ntfy-acts"><button class="plex-btn" data-ntfy="save">Guardar y enviar prueba</button><button class="plex-btn ghost" data-ntfy="close">Cancelar</button></div></div>`;
      return;
    }
    box.innerHTML = v
      ? `<div class="ntfy-on"><span>Avisos de grabación en ntfy · <b>${esc(v.replace(/^https?:\/\//, ''))}</b></span><span class="ntfy-links"><button class="plex-link" data-ntfy="test">Probar</button><button class="plex-link" data-ntfy="edit">Cambiar</button><button class="plex-link" data-ntfy="off">Quitar</button></span></div>`
      : `<button class="plex-link" data-ntfy="edit">Avisarme en ntfy cuando empiece a grabar</button>`;
  }
  async function ntfyAction(act) {
    try {
      if (act === 'edit') { ntfyEdit = true; ntfyRender(); $('#ntfyIn')?.focus(); return; }
      if (act === 'close') { ntfyEdit = false; return ntfyRender(); }
      if (act === 'off') {
        const base = ntfyUrl(), sent = store.get('ntfySent', {});
        await Promise.all(Object.keys(sent).map((id) => fetch(`${base}/${ntfySeq(id)}`, { method: 'DELETE' }).catch(() => {})));
        store.set('ntfySent', {}); store.set('ntfy', ''); toast('Avisos de ntfy quitados'); return ntfyRender();
      }
      if (act === 'save') {
        const v = ($('#ntfyIn')?.value || '').trim();
        if (!/^https?:\/\/\S+\/[\w-]{1,64}$/.test(v) && !/^[\w-]{1,64}$/.test(v)) { toast('Tema no válido: solo letras, números, - y _'); return; }
        if (v !== store.get('ntfy', '')) await ntfySync(new Map()); // borra los avisos pendientes del tema anterior
        store.set('ntfy', v); ntfyEdit = false; ntfyRender();
        act = 'test';
      }
      if (act === 'test') {
        await ntfyPost(ntfyUrl(), 'Así te llegará el aviso cuando empiece a grabarse un partido.', { title: 'MiFU: avisos activados', tags: 'white_check_mark' });
        toast('Aviso de prueba enviado');
        plexSync();
      }
    } catch { toast('No he podido contactar con ntfy'); }
  }
  // la grabación de Plex que corresponde a un partido (hecha desde aquí, otro móvil, el Mac o el Apple TV)
  const grabOf = (m, grabs) => {
    const k = Date.parse(m.d), teams = { h: teamNames(m.h), a: teamNames(m.a) };
    return grabs.find((x) => Math.abs(x.begins * 1000 - k) < 2 * 36e5 && window.MiFuPlex.sameMatch(x.title, teams));
  };
  // si se programó desde otro sitio, la ficha la hace suya: así la ves programada y puedes cancelarla
  const adoptRec = (m, g) => {
    const P = window.MiFuPlex, mine = P.recs()[m.id];
    if (mine && mine.key === g.key && (mine.chName || !g.chName)) return mine;
    const rec = { key: g.key, ch: g.ch, chName: g.chName, begins: g.begins, ends: g.ends, title: g.show, extra: g.extra };
    P.saveRec(m.id, rec);
    return rec;
  };
  // lee de Plex qué partidos tienen grabación (de cualquier dispositivo) y pinta el punto rojo
  let syncing = false;
  async function plexSync() {
    const P = window.MiFuPlex;
    const rb = $('#recsBtn'); if (rb) rb.hidden = !(P && P.connected());
    if (!P || !P.connected() || syncing) return;
    const want = new Map();
    syncing = true;
    try {
      const grabs = await P.scheduled();
      const now = Date.now(), before = new Map(REC);
      REC.clear();
      for (const m of M) {
        const k = Date.parse(m.d);
        if (k < now - 4 * 36e5 || k > now + 10 * 864e5) continue;
        const g = grabOf(m, grabs);
        if (g) { REC.set(m.id, g.status); adoptRec(m, g); }
        if (g && g.begins * 1000 > now && !want.has(m.id)) want.set(m.id, g);
      }
      const changed = [...new Set([...before.keys(), ...REC.keys()])].filter((id) => before.get(id) !== REC.get(id));
      if (changed.length) { patch(changed); renderHero(); }
      await ntfySync(want);
      autoClean();
    } catch { /* sin conexión con Plex: no pasa nada */ } finally { syncing = false; }
  }
  function openCalSheet() {
    sheetMode = 'cal'; sheetId = null;
    S.calMonth = S.day.slice(0, 7);
    $('#sheetBody').innerHTML = `<div class="sd-top"><span id="sheetTitle">Elige un día</span></div>${monthCal(S.calMonth)}`;
    showSheet();
  }
  function showSheet() {
    const sh = $('#sheet');
    sh.hidden = false; sh.classList.remove('closing');
    document.body.style.overflow = 'hidden';
    setTimeout(() => $('.sheet-x').focus({ preventScroll: true }), 50);
  }
  function closeSheet() {
    const sh = $('#sheet');
    if (sh.hidden) return;
    sh.classList.add('closing');
    setTimeout(() => { sh.hidden = true; sh.classList.remove('closing'); document.body.style.overflow = ''; sheetId = null; sheetMode = null; }, 260);
  }

  // ---------- navigation ----------
  const quieto = matchMedia('(prefers-reduced-motion: reduce)');
  const techoTop = () => parseFloat(getComputedStyle($('#fijo')).top) || 0;
  const techo = () => techoTop() + $('#fijo').offsetHeight;   // hasta dónde tapa la barra fija
  let espiaOff = 0;
  // marca el día en la tira sin repintarla: así la lente viaja
  function markDay(k) {
    S.day = k; S.calMonth = k.slice(0, 7);
    const strip = $('#strip');
    $$('.day', strip).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.day === k)));
    const b = $('[aria-selected="true"]', strip);
    if (b) strip.scrollTo({ left: b.offsetLeft - strip.clientWidth / 2 + b.clientWidth / 2, behavior: quieto.matches ? 'instant' : 'smooth' });
    updateNavBtns(); renderSide();
  }
  function setDay(k, dir) {
    if (!k) return;
    const d = dir ?? (k > S.day ? 1 : -1), sec = $(`.dia[data-dia="${k}"]`);
    markDay(k); espiaOff = Date.now() + 900;
    if (sec) { scrollTo({ top: sec.getBoundingClientRect().top + scrollY - techo() - 4, behavior: quieto.matches ? 'instant' : 'smooth' }); return; }
    S.from = k; S.nDays = 8;
    vt(() => { renderList(); alPrincipio(); }, d);
  }
  // tras cambiar de lista, vuelve a su principio si ya se había bajado
  const alPrincipio = () => { const y = $('#list').getBoundingClientRect().top + scrollY - techo() - 8; if (scrollY > y) scrollTo({ top: Math.max(0, y), behavior: 'instant' }); };
  // al deslizar la lista, la tira va marcando el día que se está viendo
  let espiaRaf = 0;
  function espia() {
    espiaRaf = 0;
    if (S.view !== 'dates' || Date.now() < espiaOff) return;
    const y = techo() + 40; let k = null;
    for (const s of $$('.dia')) { if (s.getBoundingClientRect().top <= y || !k) k = s.dataset.dia; else break; }
    if (k && k !== S.day) markDay(k);
  }
  function setRound(k, dir) {
    const cur = S.round[S.rcomp];
    if (!k || k === cur) return;
    const rounds = roundsOf(S.rcomp);
    const d = dir ?? (rounds.findIndex((r) => r.k === k) > rounds.findIndex((r) => r.k === cur) ? 1 : -1);
    S.round[S.rcomp] = k;
    renderStrip('smooth'); renderSide();
    vt(() => { renderList(); alPrincipio(); }, d);
  }
  function step(dir) {
    if (S.view === 'table' || S.view === 'results') return;
    const opts = $$('#strip [role="option"]');
    const i = opts.findIndex((o) => o.getAttribute('aria-selected') === 'true');
    const next = opts[i + dir];
    if (!next) return;
    if (S.view === 'dates') setDay(next.dataset.day, dir); else setRound(next.dataset.round, dir);
  }
  const VIEWS = ['dates', 'results', 'rounds', 'table'];
  // la pestaña que ya está abierta vuelve a hoy, como en las apps del iPhone
  function aHoy() { S.from = S.day = defaultDay(filtered()); S.nDays = 8; renderAll(); scrollTo({ top: 0, behavior: quieto.matches ? 'instant' : 'smooth' }); espiaOff = Date.now() + 900; }
  function setView(v) {
    if (v === S.view) { aHoy(); return; }
    const prevView = S.view;
    S.view = v; store.set('view', v);
    if (v === 'rounds' && !S.round[S.rcomp]) S.round[S.rcomp] = currentRound(roundsOf(S.rcomp));
    S.nDays = 8;
    if (v === 'dates') S.from = S.day = defaultDay(filtered());
    if (v === 'table') { if (!hasTable(S.rcomp) && !hasStats(S.rcomp)) S.rcomp = Object.keys(DATA.standings || {})[0] || S.rcomp; ajustaTabla(); }
    renderAll({ animate: true, dir: VIEWS.indexOf(v) > VIEWS.indexOf(prevView) ? 1 : -1 });
    scrollTo({ top: 0, behavior: 'instant' }); espiaOff = Date.now() + 600;
  }
  const ajustaTabla = () => { if (!hasStats(S.rcomp)) S.tmode = 'table'; else if (!hasTable(S.rcomp)) S.tmode = 'stats'; };
  function setComp(c) {
    if (porDia()) {
      if (c === S.comp) return;
      S.comp = c; store.set('comp', c);
      S.from = S.day = defaultDay(filtered()); S.nDays = 8;
    } else {
      if (c === S.rcomp || c === 'all' || c === 'fav') return;
      S.rcomp = c; store.set('rcomp', c);
      if (!S.round[c]) S.round[c] = currentRound(roundsOf(c));
      if (S.view === 'table') ajustaTabla();
    }
    renderAll({ animate: true, dir: 0 }); alPrincipio(); espiaOff = Date.now() + 600;
  }

  let toastT;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1800);
  }

  // ---------- tema claro / oscuro ----------
  function syncThemeBtn() {
    const light = document.documentElement.dataset.theme === 'light';
    const b = $('#themeBtn');
    b.setAttribute('aria-label', light ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro');
    if (!document.documentElement.dataset.cine) $('meta[name=theme-color]').setAttribute('content', light ? '#f2f3ee' : '#0b0c0b');   // con fondo de cine lo pone fondo.js
  }
  function toggleTheme() {
    const root = document.documentElement;
    const next = root.dataset.theme === 'light' ? 'dark' : 'light';
    const b = $('#themeBtn');
    b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
    const apply = () => { root.dataset.theme = next; store.set('theme', next); syncThemeBtn(); };
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!document.startViewTransition || reduce) {
      root.classList.add('theme-fade'); apply(); setTimeout(() => root.classList.remove('theme-fade'), 500);
      return;
    }
    const r = b.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.classList.add('theme-vt');
    const t = document.startViewTransition(apply);
    t.ready.then(() => {
      root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
        { duration: 650, easing: 'cubic-bezier(.65,0,.25,1)', pseudoElement: '::view-transition-new(root)' });
    }).catch(() => {});
    t.finished.finally(() => root.classList.remove('theme-vt'));
  }

  // ---------- reproductor: la grabación se ve aquí mismo, sin pasar por la ficha de Plex ----------
  // Si el navegador no sabe reproducir HLS (Chrome/Firefox de ordenador) se abre Plex como antes.
  function playRec(a) {
    const P = window.MiFuPlex, rk = a.dataset.play, off = Number(a.dataset.off) || 0;
    if (!P.canHls()) return false;
    const ov = document.createElement('div');
    ov.className = 'player';
    ov.innerHTML = `<video controls playsinline autoplay preload="auto"></video>
      <button class="pl-x" aria-label="Cerrar">✕</button>
      <p class="pl-msg" hidden>No se pudo reproducir aquí. <a href="${esc(a.href)}" target="_blank" rel="noopener">Abrir en Plex</a></p>`;
    document.body.append(ov);
    const v = ov.querySelector('video');
    let st = null, sent = 0, done = false, moved = !(off > 60);
    P.stream(rk).then((x) => {
      if (done) return;
      st = x; v.src = st.src;
      v.play().catch(() => { /* si el navegador no deja arrancar solo, se pulsa play */ });
    }).catch(() => { ov.querySelector('.pl-msg').hidden = false; });
    const tick = (state) => { if (st && (v.currentTime > 1 || state === 'stopped')) P.progress(rk, st.sess, state, v.currentTime, v.duration || 0); };
    v.addEventListener('loadedmetadata', () => { if (!moved) { moved = true; v.currentTime = Math.max(0, off - 5); } });
    v.addEventListener('timeupdate', () => { if (Date.now() - sent > 10e3) { sent = Date.now(); tick('playing'); } });
    v.addEventListener('pause', () => { if (!v.ended) tick('paused'); });
    v.addEventListener('error', () => { ov.querySelector('.pl-msg').hidden = false; });
    const close = () => {
      if (done) return; done = true;
      tick('stopped'); v.pause(); v.removeAttribute('src'); v.load(); ov.remove();
      document.removeEventListener('keydown', esc_);
      if (sheetMode === 'recs') setTimeout(() => openRecsSheet(true), 800);
    };
    const esc_ = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc_);
    ov.querySelector('.pl-x').onclick = close;
    v.addEventListener('ended', close);
    v.addEventListener('webkitendfullscreen', () => { if (v.paused) close(); });   // iPhone: «Hecho» en pantalla completa
    return true;
  }

  // ---------- events ----------
  let hoyVisto = todayKey();   // si la app amanece abierta, salta sola al día nuevo
  function bind() {
    document.addEventListener('click', (e) => {
      const px = e.target.closest('[data-plex]');
      if (px) { e.stopPropagation(); plexAction(px.dataset.plex); return; }
      if (e.target.closest('[data-badge]')) { askBadge(); return; }
      if (e.target.closest('[data-revealall]')) { $('#revealBtn').click(); return; }
      if (e.target.closest('[data-masdias]')) { masDias(); return; }
      const tm = e.target.closest('[data-tmodo]');
      if (tm) { S.tmode = tm.dataset.tmodo; store.set('tmode', S.tmode); renderSeg(); vt(renderList, S.tmode === 'stats' ? 1 : -1); return; }
      if (e.target.closest('#recsBtn')) { recDelArm = null; openRecsSheet(); return; }
      const pl = e.target.closest('[data-play]');
      if (pl && playRec(pl)) { e.preventDefault(); e.stopPropagation(); return; }
      const rd = e.target.closest('[data-recdel]');
      if (rd) { e.stopPropagation(); recDelete(rd.dataset.recdel); return; }
      const adl = e.target.closest('[data-autodel]');
      if (adl) { store.set('autoDel', Number(adl.dataset.autodel)); adl.parentNode.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b === adl))); toast(Number(adl.dataset.autodel) ? 'Las grabaciones vistas se borrarán solas' : 'No se borrará nada solo'); autoClean(); return; }
      const nt = e.target.closest('[data-ntfy]');
      if (nt) { e.stopPropagation(); ntfyAction(nt.dataset.ntfy); return; }
      const el = e.target.closest('[data-stats],[data-table],[data-reveal],[data-view],[data-comp],[data-day],[data-round],[data-cal],[data-close],.match,.hcard,#themeBtn,#revealBtn,#prevBtn,#nextBtn,#calBtn');
      if (!el) return;
      if (el.id === 'themeBtn') { toggleTheme(); return; }
      if (el.id === 'revealBtn') {
        S.reveal = !S.reveal; S.peek.clear(); S.peekTable.clear(); S.peekStats.clear(); refreshReveal();
        toast(S.reveal ? 'Resultados visibles' : 'Resultados ocultos');
        return;
      }
      if (el.dataset.stats) {
        const c = el.dataset.stats;
        if (S.peekStats.has(c)) S.peekStats.delete(c); else S.peekStats.add(c);
        vt(renderList, 0);
        return;
      }
      if (el.dataset.table) {
        const c = el.dataset.table;
        if (S.peekTable.has(c)) S.peekTable.delete(c); else S.peekTable.add(c);
        renderStandings();
        return;
      }
      if (el.dataset.reveal) {
        e.stopPropagation();
        const id = el.dataset.reveal;
        if (S.peek.has(id)) S.peek.delete(id); else S.peek.add(id);
        patch([id]);
        if (!$('#sheet').hidden && sheetId === id) openSheet(id, true);
        return;
      }
      if (el.dataset.close !== undefined) return closeSheet();
      if (el.dataset.view) return setView(el.dataset.view);
      if (el.dataset.comp) return setComp(el.dataset.comp);
      if (el.dataset.cal) {
        const d = keyDate(S.calMonth + '-01'); d.setUTCMonth(d.getUTCMonth() + Number(el.dataset.cal));
        S.calMonth = d.toISOString().slice(0, 7);
        if (sheetMode === 'cal' && !$('#sheet').hidden) $('#sheetBody .mcal').outerHTML = monthCal(S.calMonth); else renderSide();
        return;
      }
      if (el.dataset.day) { const inSheet = !!el.closest('.sheet'); setDay(el.dataset.day); if (inSheet) closeSheet(); return; }
      if (el.dataset.round) return setRound(el.dataset.round);
      if (el.id === 'prevBtn') return step(-1);
      if (el.id === 'nextBtn') return step(1);
      if (el.id === 'calBtn') return openCalSheet();
      if (el.classList.contains('match') || el.classList.contains('hcard')) return openSheet(el.dataset.id);
    });
    document.addEventListener('keydown', (e) => {
      if (e.target.closest('input,textarea')) return;
      if (e.key === 'Escape') return closeSheet();
      if (!$('#sheet').hidden) return;
      if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey) $('#revealBtn').click();
      else if (e.key === 'Enter' && e.target.matches?.('.match, .hcard')) openSheet(e.target.dataset.id);
    });
    // swipe en la lista para cambiar día / jornada
    let sx = 0, sy = 0, st = 0;
    const list = $('#list');
    list.addEventListener('touchstart', (e) => { const p = e.touches[0]; sx = p.clientX; sy = p.clientY; st = Date.now(); }, { passive: true });
    list.addEventListener('touchend', (e) => {
      const p = e.changedTouches[0]; const dx = p.clientX - sx, dy = p.clientY - sy;
      if (Date.now() - st < 600 && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) step(dx < 0 ? 1 : -1);
    }, { passive: true });
    // arrastrar hoja hacia abajo para cerrar
    const panel = $('.sheet-panel');
    let py = null;
    panel.addEventListener('touchstart', (e) => { if (panel.scrollTop <= 0) py = e.touches[0].clientY; }, { passive: true });
    panel.addEventListener('touchmove', (e) => { if (py == null) return; const dy = e.touches[0].clientY - py; if (dy > 0) panel.style.transform = `translateY(${dy}px)`; }, { passive: true });
    panel.addEventListener('touchend', (e) => {
      if (py == null) return; const dy = e.changedTouches[0].clientY - py; py = null;
      panel.style.transition = 'transform .25s var(--ease)';
      if (dy > 110) { closeSheet(); setTimeout(() => { panel.style.transform = ''; panel.style.transition = ''; }, 300); }
      else { panel.style.transform = ''; setTimeout(() => { panel.style.transition = ''; }, 260); }
    });
    const baja = () => { espiaRaf ||= requestAnimationFrame(espia); document.body.classList.toggle('bajado', $('#fijo').getBoundingClientRect().top <= techoTop() + 1); };
    addEventListener('scroll', baja, { passive: true }); baja();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (hoyVisto !== todayKey()) { hoyVisto = todayKey(); if (S.view === 'dates') aHoy(); } pollLive(true); maybeReload(); plexSync(); updateBadge(); } });
  }

  // ---------- arrastrar hacia abajo para recargar ----------
  // Estilo "Dynamic Island": de la isla (o del borde superior si no hay) sale una gota negra
  // que se estira; al soltar se separa en un círculo con el indicador de carga y al terminar
  // vuelve a subir y se funde con la isla. El contenido baja un poco con el dedo.
  function pullToRefresh() {
    const NS = 'http://www.w3.org/2000/svg';
    const ind = document.createElement('div');
    ind.className = 'ptr'; ind.setAttribute('aria-hidden', 'true');
    const ticks = Array.from({ length: 8 }, (_, i) => `<line x1="0" y1="-7.5" x2="0" y2="-4" transform="rotate(${i * 45})" opacity="${(0.25 + 0.75 * (i / 7)).toFixed(2)}"/>`).join('');
    ind.innerHTML = `<svg xmlns="${NS}"><g class="blob"><path/><path/></g><g class="spinner"><g class="ticks">${ticks}</g></g></svg>`;
    document.body.appendChild(ind);
    const svg = $('svg', ind), blob = $('.blob', ind), spin = $('.spinner', ind);
    const root = document.documentElement;
    const R = 17, H = 220;
    let W = innerWidth, AY = 0;
    // ¿dónde termina la isla? safe-area 59–62 px en iPhone con Dynamic Island (isla de 37 px a 11–14 px del borde)
    const measure = () => {
      W = innerWidth; svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      const pr = document.createElement('div');
      pr.style.cssText = 'position:fixed;top:0;height:env(safe-area-inset-top,0px);visibility:hidden';
      document.body.appendChild(pr); const st = pr.getBoundingClientRect().height; pr.remove();
      const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
      AY = standalone && st >= 50 ? st - 11 : standalone && st > 20 ? st - 14 : 0;
      if (/[?&]island\b/.test(location.search)) AY = 48; // para previsualizar en el ordenador
    };
    measure(); addEventListener('resize', measure);
    // forma: círculo + cuello con curvas que arranca justo por encima del borde de la isla (queda tapado)
    const [pCircle, pNeck] = [...ind.querySelectorAll('.blob path')];
    const shape = (cy, r, neck) => {
      const cx = W / 2, top = AY - 1.5;
      pCircle.setAttribute('d', `M${cx - r},${cy} a${r},${r} 0 1,0 ${2 * r},0 a${r},${r} 0 1,0 ${-2 * r},0 Z`);
      if (neck > 0.3 && cy - r * 0.4 > top) {
        const nw = neck, fil = 5 + nw * 0.9;
        const yb = Math.max(top + fil, cy - r * 0.55);
        pNeck.setAttribute('d', `M${cx - nw - fil},${top} Q${cx - nw},${top} ${cx - nw},${Math.min(top + fil, yb)}
          C${cx - nw},${(top + yb) / 2} ${cx - r * 0.8},${yb - 2} ${cx - r * 0.86},${yb + 2}
          L${cx - r * 0.6},${cy} L${cx + r * 0.6},${cy} L${cx + r * 0.86},${yb + 2}
          C${cx + r * 0.8},${yb - 2} ${cx + nw},${(top + yb) / 2} ${cx + nw},${Math.min(top + fil, yb)}
          Q${cx + nw},${top} ${cx + nw + fil},${top} Z`);
      } else pNeck.setAttribute('d', '');
      spin.setAttribute('transform', `translate(${cx},${cy})`);
    };
    // s = cuánto ha bajado la gota desde dentro de la isla
    const S_MAX = 82, S_TRIG = 64, HOLD_S = 2 * R + 12;
    const geo = (s) => {
      const cy = AY - R + s;
      const gap = cy - R - AY;                    // separación entre isla y círculo
      const neck = gap <= 0 ? R * 0.8 : Math.max(2.6, R * 0.8 - gap * 0.4); // fino pero unido hasta soltar
      const r = R * (0.72 + 0.28 * Math.min(1, s / (2 * R)));
      return [cy, r, neck];
    };
    let y0 = null, x0 = 0, off = 0, sNow = 0, active = false, busy = false;
    const setContent = (v, anim) => {
      root.classList.toggle('ptr-anim', !!anim);
      if (v > 0) root.classList.add('ptr-on');
      root.style.setProperty('--ptr', v.toFixed(1) + 'px');
    };
    const tween = (from, to, ms, fn, ease = (k) => 1 - Math.pow(1 - k, 3)) => new Promise((res) => {
      const st = performance.now();
      const tick = (now) => { const k = Math.min((now - st) / ms, 1); fn(from + (to - from) * ease(k)); if (k < 1) requestAnimationFrame(tick); else res(); };
      requestAnimationFrame(tick);
    });
    const back = (k) => 1 + 2.4 * Math.pow(k - 1, 3) + 1.4 * Math.pow(k - 1, 2);
    const draw = (s) => { sNow = s; const [cy, r, n] = geo(s); shape(cy, r, n); ind.style.opacity = s > 1 ? '1' : '0'; };
    async function refresh() {
      busy = true;
      if (navigator.vibrate) navigator.vibrate(10);
      // la gota se suelta: el cuello desaparece y el círculo se queda flotando bajo la isla
      const s0 = sNow;
      const p1 = tween(s0, HOLD_S, 420, (s) => { const [cy] = geo(s); shape(cy, R, 0); sNow = s; }, back);
      setContent(24, true);
      ind.classList.add('loading');
      await p1;
      const minShow = new Promise((r) => setTimeout(r, 700));
      let hard = false;
      try {
        // ¿hay una versión nueva de la app? entonces sí, recarga completa
        const html = await fetch(`./?t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.text());
        const cur = ($('script[src*="app.js"]') || {}).src || '';
        const v = /app\.js\?v=(\w+)/.exec(html), vc = /app\.js\?v=(\w+)/.exec(cur);
        if (v && vc && v[1] !== vc[1]) hard = true;
      } catch { /* sin conexión: seguimos con los datos */ }
      if (hard) { await minShow; location.reload(); return; }
      let ok = true;
      try {
        const d = await loadData(); lastLoad = Date.now();
        const prev = BY; ingest(d);
        for (const m of M) { const p = prev.get(m.id); if (p && p._liveAt && p._liveAt > Date.parse(d.updated)) Object.assign(m, pickLive(p)); }
        await minShow;
        renderAll(); pollLive(true); plexSync();
      } catch { ok = false; await minShow; }
      ind.classList.remove('loading');
      // vuelve a subir y se funde con la isla
      setContent(0, true);
      await tween(HOLD_S, 0, 380, (s) => { const [cy, r, n] = geo(s); shape(cy, Math.max(r, R * 0.8), s < 2 * R ? n : 0); sNow = s; }, (k) => k * k * (3 - 2 * k));
      ind.style.opacity = '0';
      toast(ok ? 'Actualizado' : 'Sin conexión: no se pudo actualizar');
      setTimeout(() => { root.classList.remove('ptr-anim', 'ptr-on'); busy = false; }, 120);
    }
    addEventListener('touchstart', (e) => {
      if (busy || e.touches.length > 1 || !$('#sheet').hidden || window.scrollY > 2) { y0 = null; return; }
      y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; off = 0; active = false;
    }, { passive: true });
    addEventListener('touchmove', (e) => {
      if (y0 == null) return;
      const dy = e.touches[0].clientY - y0, dx = e.touches[0].clientX - x0;
      if (!active) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > dy) { y0 = null; return; } // gesto horizontal: no es recargar
        if (dy < -4) { y0 = null; return; }
        if (dy < 8) return;
        if (window.scrollY > 2) { y0 = null; return; }
        active = true; root.classList.remove('ptr-anim');
      }
      if (e.cancelable) e.preventDefault(); // sin el rebote nativo
      const d = Math.max(0, dy - 8);
      off = d < 90 ? d : 90 + (d - 90) * 0.4;   // resistencia
      const s = Math.min(S_MAX, off * 0.78);
      const armed = s >= S_TRIG;
      if (armed && !ind.classList.contains('armed') && navigator.vibrate) navigator.vibrate(6);
      ind.classList.toggle('armed', armed);
      draw(s);
      setContent(Math.min(off * 0.45, 60));
    }, { passive: false });
    const end = () => {
      if (y0 == null) return;
      y0 = null;
      if (!active) return;
      active = false;
      const armed = ind.classList.contains('armed');
      ind.classList.remove('armed');
      if (armed) { refresh(); return; }
      busy = true;
      setContent(0, true);
      tween(sNow, 0, 320, draw).then(() => { ind.style.opacity = '0'; root.classList.remove('ptr-anim', 'ptr-on'); busy = false; });
    };
    addEventListener('touchend', end, { passive: true });
    addEventListener('touchcancel', end, { passive: true });
  }

  // ---------- data loading & live ----------
  function ingest(d) {
    DATA = d; T = d.teams; M = d.matches; BY = new Map(M.map((m) => [m.id, m]));
    COMPS = Object.fromEntries(d.comps.map((c) => [c.id, c]));
    for (const m of M) m._day = dayKey(m.d);
  }
  async function loadData() {
    const src = new URLSearchParams(location.search).get('src') || 'data/matches.json';
    const r = await fetch(`${src}?t=${Math.floor(Date.now() / 60000)}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('No se pudieron cargar los datos');
    const was = OFFLINE; OFFLINE = r.headers.get('X-MiFU-Offline') === '1';
    if (OFFLINE && !was) setTimeout(() => toast('Sin conexión: te enseño los últimos datos guardados'), 600);
    return r.json();
  }
  let lastLoad = Date.now();
  let OFFLINE = false;
  async function maybeReload() {
    if (Date.now() - lastLoad < 8 * 60e3) return;
    try {
      const d = await loadData();
      lastLoad = Date.now();
      if (d.updated === DATA.updated) return;
      // conserva el estado en vivo más reciente que ya tengamos
      const prev = BY;
      ingest(d);
      for (const m of M) { const p = prev.get(m.id); if (p && p._liveAt && p._liveAt > Date.parse(d.updated)) Object.assign(m, pickLive(p)); }
      renderAll();
    } catch { /* ignore */ }
  }
  const pickLive = (p) => ({ st: p.st, sn: p.sn, clk: p.clk, sc: p.sc, pen: p.pen, note: p.note, ev: p.ev, _liveAt: p._liveAt });
  // mismo formato que el que genera scripts/build-data.mjs
  const keyEvents = (details, homeId) => (details || []).filter((x) => !x.shootout && (x.scoringPlay || x.redCard)).map((x) => {
    const who = (x.athletesInvolved || [])[0] || {};
    const k = x.redCard && !x.scoringPlay ? 'r' : x.ownGoal ? 'og' : x.penaltyKick ? 'p' : 'g';
    return [(x.clock && x.clock.displayValue) || '', String(x.team && x.team.id) === String(homeId) ? 'h' : 'a', k, who.displayName || who.shortName || ''];
  });

  // ESPN en directo desde el navegador (CORS abierto)
  const etDay = (iso) => new Date(Date.parse(iso) - 5 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
  let pollT = null;
  const NOLIVE = new URLSearchParams(location.search).has('nolive');
  async function pollLive(force = false) {
    clearTimeout(pollT);
    if (NOLIVE) return;
    const now = Date.now();
    const targets = M.filter((m) => {
      const t = Date.parse(m.d);
      if (isLive(m)) return true;
      const ph = phase(m);
      return (ph === 'pre' || ph === 'delayed') && now >= t - 10 * 60e3 && now <= t + 4 * 3600e3;
    });
    const recentFt = M.filter((m) => phase(m) === 'ft' && !m.sc && now - Date.parse(m.d) < 6 * 3600e3);
    const all = [...targets, ...recentFt];
    if (all.length) {
      const keys = new Set(all.map((m) => `${COMPS[m.c].espn}|${etDay(m.d)}`));
      const changed = [];
      await Promise.all([...keys].map(async (k) => {
        const [lg, day] = k.split('|');
        try {
          const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}&lang=es&region=es`, { cache: 'no-store' });
          const d = await r.json();
          for (const e of d.events || []) {
            const m = BY.get(e.id); if (!m) continue;
            const c = e.competitions[0];
            const st = c.status || e.status; const ty = st.type || {};
            const H = c.competitors.find((x) => x.homeAway === 'home'), A = c.competitors.find((x) => x.homeAway === 'away');
            const upd = { st: ty.state, sn: (ty.name || '').replace('STATUS_', ''), clk: st.displayClock, _liveAt: Date.now() };
            if (ty.state !== 'pre') {
              upd.sc = [Number(H.score) || 0, Number(A.score) || 0];
              upd.ev = keyEvents(c.details, H.team && H.team.id);
              if (H.shootoutScore != null || A.shootoutScore != null) upd.pen = [Number(H.shootoutScore) || 0, Number(A.shootoutScore) || 0];
            }
            const before = `${m.st}|${m.sn}|${m.clk}|${m.sc}|${(m.ev || []).length}`;
            Object.assign(m, upd);
            if (before !== `${m.st}|${m.sn}|${m.clk}|${m.sc}|${(m.ev || []).length}`) changed.push(m.id);
          }
        } catch { /* sin red: reintento luego */ }
      }));
      if (changed.length) {
        renderHero(); updateBadge();
        patch(changed);
        if (sheetId && changed.includes(sheetId)) openSheet(sheetId, true);
        renderComps(); updateStripLive();
        if (changed.some((id) => phase(BY.get(id)) === 'ft')) renderStandings();
      }
    }
    const anyLive = M.some(isLive) || targets.length;
    pollT = setTimeout(pollLive, anyLive ? 30e3 : 5 * 60e3);
    maybeReload();
  }
  function updateStripLive() {
    if (S.view !== 'dates') return;
    const liveDays = new Set(filtered().filter(isLive).map((m) => m._day));
    $$('#strip .day').forEach((b) => b.classList.toggle('has-live', liveDays.has(b.dataset.day)));
  }
  setInterval(() => {
    $$('[data-cd]').forEach((el) => { el.textContent = countdown(el.dataset.cd); });
    if (DATA) { const u = $('.upd'); if (u) renderFoot(); }
  }, 30e3);

  // ---------- boot ----------
  async function boot() {
    $('#list').innerHTML = '<div class="sk"></div><div class="sk"></div><div class="sk"></div><div class="sk"></div>';
    try {
      ingest(await loadData());
    } catch (e) {
      $('#list').innerHTML = `<div class="empty"><b>No hay conexión con los datos</b>${esc(e.message)}<br><button onclick="location.reload()">Reintentar</button></div>`;
      return;
    }
    if (!COMPS[S.comp] && S.comp !== 'all' && S.comp !== 'fav') S.comp = 'all';
    if (!COMPS[S.rcomp]) S.rcomp = 'laliga';
    if (S.view === 'table') { if (!hasTable(S.rcomp) && !hasStats(S.rcomp)) S.rcomp = 'laliga'; ajustaTabla(); }
    S.from = S.day = defaultDay(filtered(S.comp));
    for (const c of Object.keys(COMPS)) S.round[c] = currentRound(roundsOf(c));
    bind();
    syncThemeBtn();
    pullToRefresh();
    renderAll();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => renderStrip());
    addEventListener('load', () => renderStrip());
    pollLive();
    plexSync();
    if ('serviceWorker' in navigator && !new URLSearchParams(location.search).has('src')) navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  boot();
})();
