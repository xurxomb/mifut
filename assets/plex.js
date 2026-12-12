/* ==========================================================
   MiFU · grabar partidos en Plex (DVR)
   ----------------------------------------------------------
   · Inicio de sesión con el flujo oficial de Plex (PIN): el token se guarda
     solo en este navegador (localStorage), nunca sale a otro sitio.
   · Busca el partido en la guía de Live TV de tu servidor (equipos + hora)
     y crea la grabación fijada a ESE canal (prefs[lineupChannel]).
   ========================================================== */
(() => {
  'use strict';

  const K = 'mifut.plex.';
  const get = (k) => { try { return JSON.parse(localStorage.getItem(K + k)); } catch { return null; } };
  const set = (k, v) => { try { v == null ? localStorage.removeItem(K + k) : localStorage.setItem(K + k, JSON.stringify(v)); } catch { /* */ } };

  let cid = get('cid');
  if (!cid) { cid = 'mifut-' + (crypto.randomUUID?.() || Math.random().toString(36).slice(2)); set('cid', cid); }
  const HDR = { Accept: 'application/json', 'X-Plex-Product': 'MiFU', 'X-Plex-Client-Identifier': cid, 'X-Plex-Device-Name': 'MiFU' };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function req(url, { method = 'GET', token, timeout = 25000 } = {}) {
    const c = new AbortController(); const t = setTimeout(() => c.abort(), timeout);
    try {
      const r = await fetch(url, { method, signal: c.signal, headers: token ? { ...HDR, 'X-Plex-Token': token } : HDR });
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
      const txt = await r.text();
      return txt ? JSON.parse(txt) : {};
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Plex no responde (tiempo de espera agotado)');
      throw e;
    } finally { clearTimeout(t); }
  }

  // ---------- sesión ----------
  const connected = () => !!get('token');
  async function login() {
    // La ventana se abre YA (dentro del clic) para que el navegador no la bloquee
    const w = window.open('about:blank', 'plexauth', 'width=520,height=720');
    const pin = await req('https://plex.tv/api/v2/pins?strong=true', { method: 'POST' });
    const url = 'https://app.plex.tv/auth#?' + new URLSearchParams({ clientID: cid, code: pin.code, 'context[device][product]': 'MiFU' });
    if (w) w.location.href = url; else location.href = url;
    for (let i = 0; i < 150; i++) {       // ~5 min
      await sleep(2000);
      const p = await req(`https://plex.tv/api/v2/pins/${pin.id}`).catch(() => null);
      if (p?.authToken) { set('token', p.authToken); set('server', null); try { w?.close(); } catch { /* */ } return true; }
      if (w && w.closed && i > 5) break;
    }
    throw new Error('No se completó el inicio de sesión');
  }
  function logout() { set('token', null); set('server', null); set('recs', null); }

  // ---------- servidor ----------
  let srvCache = null;
  async function server() {
    if (srvCache) return srvCache;
    const token = get('token'); if (!token) throw new Error('Conecta primero con Plex');
    const res = await req('https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1', { token });
    const servers = res.filter((r) => /server/.test(r.provides) && r.owned);
    if (!servers.length) throw new Error('No encuentro tu servidor Plex');
    const saved = get('server');
    servers.sort((a, b) => (b.clientIdentifier === saved) - (a.clientIdentifier === saved) || (b.presence - a.presence));
    for (const s of servers) {
      const conns = [...s.connections].sort((a, b) => (b.local - a.local) || (a.relay - b.relay));
      for (const c of conns) {
        try {
          await req(c.uri + '/identity', { token: s.accessToken, timeout: c.local ? 3000 : 10000 });
          const dvrs = await req(c.uri + '/livetv/dvrs', { token: s.accessToken });
          const dvr = dvrs.MediaContainer?.Dvr?.[0];
          if (!dvr) continue;
          set('server', s.clientIdentifier);
          srvCache = { uri: c.uri, token: s.accessToken, name: s.name, epg: dvr.epgIdentifier, relay: c.relay, id: s.clientIdentifier };
          return srvCache;
        } catch { /* probamos la siguiente conexión */ }
      }
    }
    throw new Error('No llego a tu Plex (¿está encendido el Mac?)');
  }
  // Si cambias de red (wifi → 5G) la conexión guardada deja de valer: se busca otra y se reintenta una vez
  const api = async (path, opts = {}) => {
    const s = await server();
    try { return await req(s.uri + path, { token: s.token, ...opts }); } catch (e) {
      if (e.status) throw e;            // respuesta HTTP real de Plex (404, 400…): no es problema de red
      srvCache = null;
      const s2 = await server();
      return req(s2.uri + path, { token: s2.token, ...opts });
    }
  };

  // ---------- buscar el partido en la guía ----------
  const STOP = new Set(['fc', 'cf', 'cd', 'ud', 'sd', 'rcd', 'rc', 'ca', 'sad', 'club', 'de', 'del', 'la', 'el', 'balompie', 'futbol', 'afc', 'ac', 'as',
    'sc', 'fk', 'sk', 'ssc', 'calcio', 'football', 'the', 'cp', 'sv', 'bk', 'if', 'aif', 'kv', 'nk', 'gnk', 'hnk', 'jk', 'sl', 'cfc', 'ad', 'ue', 'ce',
    'scd', 'sdc', 'ssd', 'us', 'cs', 'fsv', 'tsg', 'vfb', 'vfl', 'osc', 'ogc', 'rb', 'psv', 'real', 'city', 'united']);
  const ALIAS = { at: 'atletico', atl: 'atletico', atleti: 'atletico', inter: 'internazionale', psg: 'paris', utd: 'united', munich: 'munchen',
    muenchen: 'munchen', oporto: 'porto', brujas: 'brugge', praga: 'praha', prague: 'praha', lisboa: 'lisbon', atenas: 'athens', bilbao: 'athletic',
    santander: 'racing', coruna: 'deportivo', napoles: 'napoli', naples: 'napoli', leverkusen: 'leverkusen', gladbach: 'monchengladbach' };
  const toks = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/).filter(Boolean).map((t) => ALIAS[t] || t);
  // fuerza con la que un equipo aparece en un título (0 = no aparece)
  function teamScore(names, titleToks) {
    const ts = new Set(titleToks); let best = 0;
    for (const n of names) {
      const all = toks(n); const key = all.filter((t) => !STOP.has(t) && t.length > 2);
      const use = key.length ? key : all.filter((t) => t.length > 2);
      if (!use.length) continue;
      const hit = use.filter((t) => ts.has(t) || [...ts].some((x) => x.length > 4 && t.length > 4 && (x.startsWith(t.slice(0, 5)) || t.startsWith(x.slice(0, 5))))).length;
      best = Math.max(best, hit / use.length + (hit ? 0.5 : 0));
    }
    return best;
  }

  // ---------- nombre real del canal ----------
  // «3 ES: MOVISTAR LALIGA 3 ᴴᴰ» → «Movistar LaLiga 3» (la calidad HD se da por hecha)
  const SUP = { 'ᵁᴴᴰ': 'UHD', 'ᴴᴰᴿ': 'HDR', 'ᴴᴰ': 'HD', 'ᴿᴬᵂ': 'RAW', 'ʰᵉᵛᶜ': 'HEVC', 'ᴸᴼᵂ': 'LOW', 'ᵁᴸᵀᴿᴬ': 'ULTRA', '⁽ᴮᴷ⁾': '(BK)' };
  const PAL = { LALIGA: 'LaLiga', 'PLUS+': 'Plus+', DE: 'de', DEL: 'del', Y: 'y' };
  const SIGLAS = new Set(['HD', 'UHD', 'SD', 'RAW', 'HEVC', 'HDR', 'LOW', 'TV', 'TV3', 'DAZN', 'M+', 'F1', 'AXN', 'AMC', 'TCM', 'ETB', 'DMAX', 'XTRM', 'BOM', '(BK)']);
  function chName(raw) {
    let t = String(raw || '').replace(/^\d+\s+/, '').replace(/^ES:\s*/, '');
    for (const [k, v] of Object.entries(SUP)) t = t.split(k).join(' ' + v);
    t = t.replace(/\bLA LIGA\b/gi, 'LALIGA').replace(/\(\s*SOLO EVENTOS\s*\)/i, '');
    const w = t.split(/\s+/).filter(Boolean).map((x) => { const u = x.toUpperCase();
      return PAL[u] || (SIGLAS.has(u) || /^\d+$/.test(x) ? u : x.toLowerCase().replace(/\p{L}/u, (c) => c.toUpperCase())); });
    if (w.length > 1 && w[w.length - 1] === 'HD') w.pop();
    return w.join(' ');
  }
  let chCache = null;
  async function channelNames() {
    if (chCache) return chCache;
    const s = await server(); const m = new Map();
    try { for (const c of (await api(`/${s.epg}/lineups/dvr/channels`)).MediaContainer?.Channel || []) m.set(String(c.vcn), chName(c.title || c.callSign)); } catch { /* sin nombres: se verá el número */ }
    return (chCache = m);
  }

  async function find(match, teams) {
    const s = await server();
    const k = Math.floor(Date.parse(match.d) / 1000);
    const q = `type=4&beginsAt%3E=${k - 5400}&beginsAt%3C=${k + 1800}`;
    const g = await api(`/${s.epg}/grid?${q}`);
    const items = g.MediaContainer?.Metadata || [];
    const out = [];
    for (const it of items) {
      const md = it.Media?.[0] || {};
      const ch = Number(md.channelVcn || md.channelIdentifier);
      const title = `${it.grandparentTitle || ''} ${it.title || ''}`;
      const tt = toks(title);
      const h = teamScore(teams.h, tt), a = teamScore(teams.a, tt);
      if (!h || !a) continue;
      const score = h + a + (/directo/i.test(title) ? 0.3 : 0) - (ch >= 900 ? 5 : 0) - Math.abs(md.beginsAt - k) / 36000;
      out.push({ it, ch, chName: chName(md.channelTitle || md.channelCallSign || ''), begins: md.beginsAt, ends: md.endsAt, title: it.grandparentTitle || it.title, score });
    }
    out.sort((x, y) => y.score - x.score);
    // un candidato por canal
    // los canales 900+ son señales de reserva: solo si no hay ningún canal principal
    const main = out.filter((c) => c.ch < 900);
    const seen = new Set();
    return (main.length ? main : out).filter((c) => !seen.has(c.ch) && seen.add(c.ch));
  }

  // ---------- grabar / cancelar ----------
  async function record(cand, prefs = {}) {
    const t = (await api('/media/subscriptions/template?guid=' + encodeURIComponent(cand.it.guid))).MediaContainer.SubscriptionTemplate[0].MediaSubscription[0];
    const p = new URLSearchParams(t.parameters);
    p.set('type', t.type); p.set('targetLibrarySectionID', t.targetLibrarySectionID);
    for (const st of t.Setting || []) p.set(`prefs[${st.id}]`, st.value);
    p.set('prefs[lineupChannel]', cand.it.Media[0].channelIdentifier); // fija el canal: Plex no puede irse a otro
    for (const [k, v] of Object.entries(prefs)) p.set(`prefs[${k}]`, v);   // p. ej. más margen final en eliminatorias
    const r = await api('/media/subscriptions?' + p + '&includeGrabs=1', { method: 'POST' });
    const sub = r.MediaContainer?.MediaSubscription?.[0];
    if (!sub) throw new Error('Plex no ha creado la grabación');
    return { key: sub.key, ch: cand.ch, chName: cand.chName, begins: cand.begins, ends: cand.ends, title: cand.title, extra: prefs.endOffsetMinutes || 0 };
  }
  async function cancel(key) { await api('/media/subscriptions/' + key, { method: 'DELETE' }); }
  async function exists(key) {
    try { await api('/media/subscriptions/' + key); return true; } catch (e) { if (e.status === 404) return false; throw e; }
  }
  // estado de la grabación: 'scheduled' / 'inprogress' / 'error' (+ con qué choca)
  async function status(key) {
    try {
      const r = await api('/media/subscriptions/' + key + '?includeGrabs=1');
      const g = r.MediaContainer?.MediaSubscription?.[0]?.MediaGrabOperation?.[0];
      if (!g) return { state: 'none' };
      const other = (g.Conflicts?.MediaGrabOperation || g.Conflicts || []).map?.((c) => c.Metadata?.grandparentTitle || c.Metadata?.title).filter(Boolean) || [];
      return { state: g.status, error: g.error || '', conflicts: other };
    } catch (e) { if (e.status === 404) return { state: 'gone' }; throw e; }
  }

  // Conflicto solo por los márgenes de seguridad: los programas no se pisan, pero los minutos extra sí.
  // Devuelve un plan para recortar los márgenes justo lo necesario, o null si el choque es real.
  async function marginFix(key) {
    const sub = async (k) => (await api(`/media/subscriptions/${k}?includeGrabs=1`)).MediaContainer?.MediaSubscription?.[0];
    const prefs = (s) => Object.fromEntries((s.Setting || []).map((x) => [x.id, Number(x.value) || 0]));
    const mine = await sub(key); const g = mine?.MediaGrabOperation?.[0];
    if (!g || g.status !== 'error') return null;
    const conf = g.Conflicts?.MediaGrabOperation || [];
    if (conf.length !== 1 || !conf[0].mediaSubscriptionID) return null;
    const other = await sub(conf[0].mediaSubscriptionID); const og = other?.MediaGrabOperation?.[0];
    if (!og) return null;
    const info = (s, gr) => { const md = gr.Metadata || {}; const me = md.Media?.[0] || {}; return { key: s.key, b: me.beginsAt, e: me.endsAt, p: prefs(s), title: md.grandparentTitle || md.title || '' }; };
    const A = info(mine, g), B = info(other, og);
    const [first, second] = A.b <= B.b ? [A, B] : [B, A];
    const gap = Math.floor((second.b - first.e) / 60);
    if (gap < 0) return null; // los partidos se solapan de verdad
    const s2 = Math.min(second.p.startOffsetMinutes || 0, gap), e1 = Math.max(0, gap - s2);
    const changes = [];
    if (e1 !== (first.p.endOffsetMinutes || 0)) changes.push({ key: first.key, endOffsetMinutes: e1 });
    if (s2 !== (second.p.startOffsetMinutes || 0)) changes.push({ key: second.key, startOffsetMinutes: s2 });
    if (!changes.length) return null;
    return { mineFirst: first === A, first, second, lostExtra: (first.p.endOffsetMinutes || 0) >= 45, firstEnd: first.e + e1 * 60, secondStart: second.b - s2 * 60, changes };
  }
  async function applyFix(plan) {
    for (const c of plan.changes) {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(c)) if (k !== 'key') p.set(`prefs[${k}]`, v);
      await api(`/media/subscriptions/${c.key}?${p}`, { method: 'PUT' });
    }
  }

  // grabaciones hechas desde MiFU: { idPartido: {key, ch, ...} }
  // todas las grabaciones programadas en Plex (hechas desde MiFU, el Apple TV o donde sea)
  async function scheduled() {
    const r = await api('/media/subscriptions?includeGrabs=1');
    const names = await channelNames();
    const out = [];
    for (const sub of r.MediaContainer?.MediaSubscription || []) {
      for (const g of sub.MediaGrabOperation || []) {
        const md = g.Metadata || {}; const me = md.Media?.[0] || {};
        const extra = Number((sub.Setting || []).find((x) => x.id === 'endOffsetMinutes')?.value) || 0;
        out.push({ key: sub.key, status: g.status, title: `${md.grandparentTitle || ''} ${md.title || ''}`, show: md.grandparentTitle || md.title || '',
          begins: me.beginsAt, ends: me.endsAt, ch: me.channelVcn || md.channelVcn || '', chName: names.get(String(me.channelVcn || md.channelVcn || '')) || '', extra: extra >= 30 ? extra : 0 });
      }
    }
    return out;
  }
  // ---------- grabaciones ya hechas (biblioteca de Plex) ----------
  // La revisión la escribe el revisor del Mac en la primera línea de la descripción:
  //   «✅ Grabación revisada: …»  o  «⚠️ Grabación con fallos: …»
  const REVIEW = /^(✅|⚠️) Grabación (revisada|con fallos): ?(.*)$/m;
  let libCache = null;
  async function recordings({ fresh = false } = {}) {
    if (libCache && !fresh && Date.now() - libCache.t < 60e3) return libCache.list;
    const s = await server();
    const names = await channelNames();
    const secs = ((await api('/library/sections')).MediaContainer?.Directory || []).filter((d) => d.type === 'show');
    const list = [];
    for (const d of secs) {
      const r = await api(`/library/sections/${d.key}/all?type=4&sort=addedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=300`);
      for (const it of r.MediaContainer?.Metadata || []) {
        const md = it.Media?.[0] || {}, part = md.Part?.[0] || {};
        if (md.origin && md.origin !== 'dvr') continue;
        const rv = REVIEW.exec(it.summary || '');
        list.push({
          rk: it.ratingKey, title: it.grandparentTitle || it.title || '', begins: Number(md.mediaGrabBeginsAt) || it.addedAt,
          dur: Math.round((it.duration || md.duration || 0) / 1000), status: md.mediaGrabStatus || '', ch: md.channelIdentifier || '', chName: names.get(String(md.channelIdentifier || '')) || '',
          size: part.size || 0, viewed: !!it.viewCount, lastViewed: it.lastViewedAt || 0, offset: Math.round((it.viewOffset || 0) / 1000), added: it.addedAt,
          review: rv ? { ok: rv[1] === '✅', text: rv[3].trim() } : null,
          url: `https://app.plex.tv/desktop/#!/server/${s.id}/details?key=${encodeURIComponent('/library/metadata/' + it.ratingKey)}`,
        });
      }
    }
    libCache = { t: Date.now(), list };
    return list;
  }
  // la grabación de un partido: mismo título de equipos y empezó entre 3 h antes y 1 h después
  async function recordingOf(match, teams) {
    const k = Date.parse(match.d) / 1000;
    const all = await recordings();
    return all.filter((r) => r.begins > k - 3 * 3600 && r.begins < k + 3600 && sameMatch(r.title, teams))
      .sort((a, b) => b.dur - a.dur)[0] || null;
  }
  // ---------- ver la grabación dentro de MiFU ----------
  // Plex prepara un vídeo HLS (la imagen tal cual, el audio convertido) que el iPhone y Safari
  // reproducen solos. Plex pide antes una «decisión» con la misma sesión; sin ella responde 400.
  const canHls = () => !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl');
  async function stream(rk) {
    const s = await server();
    const sess = (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now()).replace(/-/g, '');
    const q = new URLSearchParams({
      path: '/library/metadata/' + rk, protocol: 'hls', directPlay: 0, directStream: 1, directStreamAudio: 1, fastSeek: 1,
      mediaIndex: 0, partIndex: 0, offset: 0, subtitles: 'none', session: sess, 'X-Plex-Session-Identifier': sess,
      'X-Plex-Client-Identifier': cid, 'X-Plex-Product': 'Plex Web', 'X-Plex-Platform': 'Safari', 'X-Plex-Device': 'iPhone',
      // por el relay de Plex (fuera de casa y sin acceso directo) cabe poco: se rebaja la calidad
      ...(s.relay ? { maxVideoBitrate: 1800, videoResolution: '1280x720' } : {}),
      'X-Plex-Token': s.token,
    });
    const base = `${s.uri}/video/:/transcode/universal/`;
    await fetch(`${base}decision?${q}`, { headers: { Accept: 'application/json' } }).catch(() => {});
    return { src: `${base}start.m3u8?${q}`, sess };
  }
  // por dónde vas (para seguir luego y para marcarla como vista) y cerrar la sesión al salir
  async function progress(rk, sess, state, sec, dur) {
    const q = new URLSearchParams({ ratingKey: rk, key: '/library/metadata/' + rk, state, time: Math.round(sec * 1000), duration: Math.round(dur * 1000), 'X-Plex-Session-Identifier': sess });
    await api('/:/timeline?' + q).catch(() => {});
    if (state === 'stopped') { libCache = null; await api('/video/:/transcode/universal/stop?session=' + sess).catch(() => {}); }
  }
  async function remove(rk) { await api('/library/metadata/' + rk, { method: 'DELETE' }); libCache = null; }

  const sameMatch = (title, teams) => { const tt = toks(title); return teamScore(teams.h, tt) > 0 && teamScore(teams.a, tt) > 0; };
  const recs = () => get('recs') || {};
  const saveRec = (id, v) => { const r = recs(); if (v) r[id] = v; else delete r[id]; set('recs', r); };

  window.MiFuPlex = { connected, login, logout, server, find, record, cancel, exists, status, marginFix, applyFix, scheduled, sameMatch, chName, recs, saveRec, recordings, recordingOf, remove, canHls, stream, progress };
})();
