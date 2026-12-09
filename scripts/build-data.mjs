#!/usr/bin/env node
// MiFU · generador de datos
// ------------------------------------------------------------
// Junta en un único JSON (data/matches.json):
//   · Calendario, estado y marcador  → API pública de ESPN (sin clave)
//   · Número de jornada de LaLiga    → openfootball (calendario oficial)
//   · Canales de TV en España         → futbolenlatv.es
// Se ejecuta en GitHub Actions cada ~15 min y también en local:
//   node scripts/build-data.mjs
// ------------------------------------------------------------
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'data/matches.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const now = new Date();
const madridMonth = Number(new Intl.DateTimeFormat('en', { timeZone: 'Europe/Madrid', month: 'numeric' }).format(now));
const madridYear = Number(new Intl.DateTimeFormat('en', { timeZone: 'Europe/Madrid', year: 'numeric' }).format(now));
const SEASON = Number(process.env.SEASON) || (madridMonth >= 7 ? madridYear : madridYear - 1);

const COMPS = [
  { id: 'laliga', espn: 'esp.1', name: 'LaLiga', short: 'LaLiga', fetv: 'la-liga', fetvLabel: /la ?liga ea|^la ?liga$/i },
  { id: 'ucl', espn: 'uefa.champions', name: 'Champions League', short: 'Champions', fetv: 'liga-campeones', fetvLabel: /champions|campeones/i },
  { id: 'copa', espn: 'esp.copa_del_rey', name: 'Copa del Rey', short: 'Copa', fetv: 'copa-del-rey', fetvLabel: /copa del rey/i },
  { id: 'super', espn: 'esp.super_cup', name: 'Supercopa de España', short: 'Supercopa', fetv: 'supercopa-espana', fetvLabel: /supercopa de espa/i },
];

const log = (...a) => console.log('·', ...a);

async function get(url, { json = true, tries = 3 } = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA, accept: json ? 'application/json' : 'text/html' } });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return json ? await r.json() : await r.text();
    } catch (e) {
      err = e;
      await new Promise((res) => setTimeout(res, 800 * (i + 1)));
    }
  }
  throw err;
}

// ---------- normalización de nombres de equipos ----------
const STOP = new Set(['fc', 'cf', 'cd', 'ud', 'sd', 'rcd', 'rc', 'ca', 'sad', 'club', 'de', 'del', 'la', 'el', 'balompie', 'futbol',
  'afc', 'ac', 'as', 'sc', 'fk', 'sk', 'ssc', 'calcio', 'football', 'the', 'cp', 'sv', 'bk', 'if', 'aif', 'kv', 'nk', 'gnk', 'hnk', 'jk',
  'sl', 'cfc', 'ad', 'ue', 'ce', 'scd', 'sdc', 'ssd', 'us', 'cs', 'fsv', 'tsg', 'vfb', 'vfl', 'osc', 'ogc', 'rb', 'psv']);
const ALIAS = {
  at: 'atletico', atl: 'atletico', atleti: 'atletico', inter: 'internazionale', psg: 'paris saint germain', utd: 'united',
  munich: 'munchen', muenchen: 'munchen', munchen: 'munchen', bayern: 'bayern', oporto: 'porto', brujas: 'brugge', praga: 'praha', prague: 'praha',
  milan: 'milan', glimt: 'glimt', bodo: 'bodo', lisboa: 'lisbon', estrella: 'crvena', roja: 'zvezda', dinamo: 'dinamo', dynamo: 'dinamo',
  bilbao: 'athletic', santander: 'racing',
};
function norm(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/&#39;|'/g, '').replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/).filter(Boolean).map((t) => ALIAS[t] || t).filter((t) => !STOP.has(t));
}
function bigrams(s) {
  const out = new Map();
  for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); out.set(g, (out.get(g) || 0) + 1); }
  return out;
}
function dice(a, b) {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const A = bigrams(a), B = bigrams(b); let inter = 0;
  for (const [g, n] of A) inter += Math.min(n, B.get(g) || 0);
  return (2 * inter) / (a.length - 1 + b.length - 1);
}
function sim(a, b) {
  let A = norm(a), B = norm(b);
  if (!A.length || !B.length) return 0;
  const ja = A.join(' '), jb = B.join(' ');
  if (ja === jb) return 1;
  const setB = new Set(B);
  A = [...new Set(A)]; B = [...setB];
  const inter = A.filter((t) => setB.has(t) || B.some((u) => (u.length > 3 && t.length > 3) && (u.startsWith(t) || t.startsWith(u)))).length;
  const jac = inter / (new Set([...A, ...B]).size);
  const contains = (ja.includes(jb) || jb.includes(ja)) ? 0.85 : 0;
  return Math.max(jac, contains, dice(ja.replace(/ /g, ''), jb.replace(/ /g, '')) * 0.9);
}

// ---------- ESPN ----------
const ROUND_LABELS = {
  'qualifying-round': 'Ronda previa', 'preliminary-round': 'Ronda previa', 'first-round': 'Primera ronda', 'second-round': 'Segunda ronda',
  'third-round': 'Tercera ronda', 'round-of-32': 'Dieciseisavos', 'knockout-round-playoffs': 'Playoff', 'round-of-16': 'Octavos',
  quarterfinals: 'Cuartos', semifinals: 'Semifinales', final: 'Final',
};
const ROUND_SHORT = {
  'qualifying-round': 'Previa', 'preliminary-round': 'Previa', 'first-round': '1ª ronda', 'second-round': '2ª ronda', 'third-round': '3ª ronda',
  'round-of-32': '1/16', 'knockout-round-playoffs': 'Playoff', 'round-of-16': 'Octavos', quarterfinals: 'Cuartos', semifinals: 'Semis', final: 'Final',
};

function translateNote(t) {
  if (!t) return '';
  return t
    .replace(/^(1st Leg|2nd Leg|Juego de Ida|Juego de Vuelta|Ida|Vuelta)\s*-?\s*/i, '')
    .replace(/Empatados en el global\s*-?\s*/i, 'Empate global · ')
    .replace(/en tiros de penal/i, 'en penaltis')
    .replace(/ Gana /g, ' gana ')
    .replace(/Tied on aggregate\s*-?\s*/i, 'Empate global · ')
    .replace(/(.+?) (?:advance|advances|win|wins) (\d+-\d+) on aggregate/i, '$1 pasa ($2 global)')
    .replace(/(.+?) (?:advance|advances|win|wins) (\d+-\d+) on penalties/i, '$1 gana $2 en penaltis')
    .replace(/(.+?) (?:advance|advances|win|wins) (?:on )?away goals/i, '$1 pasa por goles fuera')
    .replace(/(.+?) (?:advance|advances)\.?$/i, '$1 pasa')
    .trim();
}

const teams = {};
function addTeam(t) {
  if (!t) return null;
  const id = String(t.id);
  const logo = t.logo || (t.logos && t.logos[0] && t.logos[0].href) || '';
  teams[id] = {
    n: t.displayName || t.name,
    s: t.shortDisplayName || t.displayName,
    a: t.abbreviation || (t.displayName || '').slice(0, 3).toUpperCase(),
    l: logo ? logo.replace(/^https?:\/\/a\.espncdn\.com/, '') : '',
    c: t.color && t.color !== '000000' ? t.color : (t.alternateColor || '4b5563'),
    c2: t.alternateColor || 'ffffff',
  };
  return id;
}

function statusOf(st) {
  const t = (st && st.type) || {};
  return { st: t.state || 'pre', sn: (t.name || '').replace('STATUS_', ''), clk: st && st.displayClock, per: st && st.period };
}

// goles y expulsiones: [minuto, 'h'|'a', 'g' gol | 'p' penalti | 'og' en propia | 'r' roja, jugador]
function keyEvents(details, homeId) {
  return (details || []).filter((x) => !x.shootout && (x.scoringPlay || x.redCard)).map((x) => {
    const who = (x.athletesInvolved || [])[0] || {};
    const k = x.redCard && !x.scoringPlay ? 'r' : x.ownGoal ? 'og' : x.penaltyKick ? 'p' : 'g';
    return [(x.clock && x.clock.displayValue) || '', String(x.team && x.team.id) === String(homeId) ? 'h' : 'a', k, who.displayName || who.shortName || ''];
  });
}

async function loadEspn(comp) {
  const events = new Map();
  let league = null;
  for (const y of [SEASON, SEASON + 1]) {
    const d = await get(`https://site.api.espn.com/apis/site/v2/sports/soccer/${comp.espn}/scoreboard?dates=${y}&limit=1000&lang=es&region=es`);
    league = league || (d.leagues && d.leagues[0]);
    for (const e of d.events || []) {
      if (e.season && Number(e.season.year) === SEASON) events.set(e.id, e);
    }
  }
  const list = [...events.values()].sort((a, b) => a.date.localeCompare(b.date));
  log(comp.name, list.length, 'partidos (ESPN)');
  const logo = league && league.logos && (league.logos.find((l) => (l.rel || []).includes('dark')) || league.logos[0]);
  comp.logo = logo ? logo.href.replace(/^https?:\/\/a\.espncdn\.com/, '') : '';
  return list.map((e) => {
    const c = e.competitions[0];
    const H = c.competitors.find((x) => x.homeAway === 'home') || c.competitors[0];
    const A = c.competitors.find((x) => x.homeAway === 'away') || c.competitors[1];
    const status = statusOf(c.status || e.status);
    const noteRaw = (c.notes && c.notes[0] && c.notes[0].headline) || '';
    const leg = /^(1st Leg|Juego de Ida|Ida)\b/i.test(noteRaw) ? 'ida' : /^(2nd Leg|Juego de Vuelta|Vuelta)\b/i.test(noteRaw) ? 'vuelta' : '';
    const m = {
      id: e.id, c: comp.id, d: e.date,
      slug: (e.season && e.season.slug) || '', leg,
      h: addTeam(H.team), a: addTeam(A.team),
      v: c.venue ? [c.venue.fullName, c.venue.address && c.venue.address.city].filter(Boolean).join(' · ') : '',
      ...status,
    };
    if (status.st !== 'pre') {
      m.sc = [Number(H.score) || 0, Number(A.score) || 0];
      if (H.shootoutScore != null || A.shootoutScore != null) m.pen = [Number(H.shootoutScore) || 0, Number(A.shootoutScore) || 0];
      const sp = translateNote(noteRaw);
      if (sp) m.note = sp;
      const ev = keyEvents(c.details, H.team && H.team.id);
      if (ev.length) m.ev = ev;
    }
    return m;
  });
}

// ---------- Jornadas ----------
async function laligaRounds(matches) {
  const seasonTag = `${SEASON}-${String((SEASON + 1) % 100).padStart(2, '0')}`;
  let of = null;
  try {
    of = await get(`https://raw.githubusercontent.com/openfootball/football.json/master/${seasonTag}/es.1.json`);
  } catch (e) { log('openfootball no disponible:', e.message); }
  const byPair = new Map();
  if (of && of.matches) {
    const espnTeams = [...new Set(matches.flatMap((m) => [m.h, m.a]))];
    const ofTeams = [...new Set(of.matches.flatMap((m) => [m.team1, m.team2]))];
    const pairs = [];
    for (const id of espnTeams) for (const t of ofTeams) pairs.push([sim(teams[id].n, t), id, t]);
    pairs.sort((a, b) => b[0] - a[0]);
    const mapE = new Map(), usedO = new Set();
    for (const [s, id, t] of pairs) {
      if (mapE.has(id) || usedO.has(t) || s < 0.3) continue;
      mapE.set(id, t); usedO.add(t);
    }
    const ofIdx = new Map(of.matches.map((m) => [`${m.team1}|${m.team2}`, Number(String(m.round).replace(/\D+/g, ''))]));
    for (const m of matches) {
      const k = `${mapE.get(m.h)}|${mapE.get(m.a)}`;
      if (ofIdx.has(k)) byPair.set(m.id, ofIdx.get(k));
    }
    for (const id of espnTeams) if (!mapE.has(id)) log('  sin pareja openfootball:', teams[id].n);
    log('  parejas:', [...mapE].map(([id, t]) => `${teams[id].n}=${t}`).join(' | '));
    log('LaLiga jornadas por calendario oficial:', byPair.size, '/', matches.length);
  }
  // Respaldo: contador de partidos por equipo
  const played = {};
  for (const m of matches) {
    const fallback = Math.max(played[m.h] || 0, played[m.a] || 0) + 1;
    played[m.h] = (played[m.h] || 0) + 1; played[m.a] = (played[m.a] || 0) + 1;
    const n = byPair.get(m.id) || fallback;
    Object.assign(m, { rk: `j${String(n).padStart(2, '0')}`, rl: `Jornada ${n}`, rs: `J${n}`, ro: n });
  }
}

function madridWeekKey(iso) {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(iso));
  const local = new Date(ymd + 'T12:00:00Z');
  const day = (local.getUTCDay() + 6) % 7; // lunes = 0
  local.setUTCDate(local.getUTCDate() - day);
  return local.toISOString().slice(0, 10);
}

function cupRounds(matches, comp) {
  // vuelta sin nota todavía: existe la ida con los equipos invertidos
  const idas = new Set(matches.filter((m) => m.leg === 'ida').map((m) => `${m.slug}|${m.h}|${m.a}`));
  for (const m of matches) if (!m.leg && idas.has(`${m.slug}|${m.a}|${m.h}`)) m.leg = 'vuelta';
  const phaseWeeks = [...new Set(matches.filter((m) => /league-phase|group/.test(m.slug)).map((m) => madridWeekKey(m.d)))].sort();
  const firstDate = {};
  for (const m of matches) {
    if (/league-phase|group/.test(m.slug)) {
      const n = phaseWeeks.indexOf(madridWeekKey(m.d)) + 1;
      Object.assign(m, { rk: `j${String(n).padStart(2, '0')}`, rl: `Jornada ${n}`, rs: `J${n}` });
    } else {
      const base = ROUND_LABELS[m.slug] || m.slug.replace(/-/g, ' ');
      const short = ROUND_SHORT[m.slug] || base;
      const legTxt = m.leg ? ` · ${m.leg}` : '';
      Object.assign(m, { rk: `${m.slug}${m.leg ? '-' + m.leg : ''}`, rl: base + legTxt, rs: short + legTxt });
    }
    if (!firstDate[m.rk] || m.d < firstDate[m.rk]) firstDate[m.rk] = m.d;
  }
  const order = Object.keys(firstDate).sort((a, b) => firstDate[a].localeCompare(firstDate[b]));
  for (const m of matches) m.ro = order.indexOf(m.rk) + 1;
  log(comp.name, 'rondas:', order.length);
}

// ---------- Canales de TV (futbolenlatv.es) ----------
const EXCLUDE_CH = /bar\b|bar \d|vamos bar|laliga tv m\d|por confirmar|sin tv|ver en directo\)$|dispositivos|zapping|tv footballclub|web directo|^replay/i;
function parseChannel(raw) {
  let s = raw.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/:\s*VER PARTIDO/i, '').trim();
  if (EXCLUDE_CH.test(s)) return null;
  let dial = '';
  const mm = s.match(/\(([^)]*)\)\s*$/);
  if (mm) {
    const inside = mm[1].trim();
    if (/^(M\s?\d+|O\s?\d+|\d+)/.test(inside)) dial = inside.replace(/M\s?(\d+)/, 'Movistar $1').replace(/O\s?(\d+)/, 'Orange $1').replace(/\s+/g, ' ').replace(/(\d) (Orange)/, '$1 · $2');
    s = s.replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (/gratis/i.test(inside)) s += ' (gratis)';
    if (/cataluña|galicia|baleares|málaga/i.test(inside)) s += ` · ${inside}`;
  }
  s = s.replace(/^M\+ LALIGA/i, 'M+ LaLiga');
  const low = s.toLowerCase();
  const brand = /^m\+|movistar/.test(low) ? 'movistar' : /dazn/.test(low) ? 'dazn' : /tve|rtve|la 1|teledeporte/.test(low) ? 'rtve'
    : /orange/.test(low) ? 'orange' : /youtube|twitch|facebook|twitter/.test(low) ? 'stream' : /disney|prime|netflix/.test(low) ? 'ott' : 'other';
  if (dial && /^\d/.test(dial)) dial = (brand === 'orange' ? 'Orange ' : brand === 'movistar' ? 'Movistar ' : '') + dial;
  return { n: s, b: brand, ...(dial ? { dl: dial } : {}) };
}

function parseFetv(html) {
  const out = [];
  const rows = html.split(/<tr>\s*<td class="hora/).slice(1);
  for (const r of rows) {
    const start = (r.match(/itemprop="startDate" content="([^"]+)"/) || [])[1];
    if (!start) continue;
    const comp = (r.match(/<label title="([^"]+)"/) || [])[1] || '';
    const home = (r.match(/class="local"[\s\S]*?<span title="([^"]+)"/) || [])[1];
    const away = (r.match(/class="visitante"[\s\S]*?<span title="([^"]+)"/) || [])[1];
    const chs = [...(r.split('listaCanales')[1] || '').matchAll(/<li class="[^"]*" title="([^"]+)"/g)].map((x) => x[1]);
    if (!home || !away) continue;
    const parsed = [];
    for (const c of chs) { const p = parseChannel(c); if (p && !parsed.some((q) => q.n === p.n)) parsed.push(p); }
    out.push({ t: Date.parse(start.endsWith('Z') ? start : start + 'Z'), comp, home, away, tv: parsed, tbc: chs.some((c) => /por confirmar/i.test(c)) });
  }
  return out;
}

async function loadTv(matches) {
  const pages = [...COMPS.map((c) => `https://www.futbolenlatv.es/competicion/${c.fetv}`), 'https://www.futbolenlatv.es/'];
  const entries = [];
  for (const url of pages) {
    try {
      const html = await get(url, { json: false });
      const list = parseFetv(html);
      const comp = COMPS.find((c) => url.endsWith(c.fetv));
      for (const e of list) {
        const cc = comp || COMPS.find((c) => c.fetvLabel.test(e.comp));
        if (cc) entries.push({ ...e, c: cc.id });
      }
      log('TV', url.replace('https://www.futbolenlatv.es', '') || '/', list.length, 'filas');
    } catch (e) { log('TV fallo', url, e.message); }
    await new Promise((r) => setTimeout(r, 600));
  }
  // Emparejar con partidos de ESPN (misma competición, hora cercana, nombres parecidos)
  const cand = [];
  for (const e of entries) {
    for (const m of matches) {
      if (m.c !== e.c) continue;
      const dh = Math.abs(Date.parse(m.d) - e.t) / 3.6e6;
      if (dh > 30) continue;
      const s = sim(teams[m.h].n, e.home) + sim(teams[m.a].n, e.away);
      const sAlt = Math.max(sim(teams[m.h].s, e.home), 0) + Math.max(sim(teams[m.a].s, e.away), 0);
      const score = Math.max(s, sAlt) - dh * 0.02;
      if (score >= (dh < 0.1 ? 0.55 : 1.05)) cand.push([score, m, e]);
    }
  }
  cand.sort((a, b) => b[0] - a[0]);
  const usedM = new Set(), usedE = new Set(), tv = new Map();
  for (const [, m, e] of cand) {
    if (usedM.has(m.id) || usedE.has(e)) continue;
    usedM.add(m.id); usedE.add(e);
    if (e.tv.length) tv.set(m.id, e.tv);
    else if (e.tbc) tv.set(m.id, null);
  }
  const unmatched = entries.filter((e) => !usedE.has(e) && e.t > Date.now() - 864e5 && e.t < Date.now() + 14 * 864e5);
  if (unmatched.length) log('TV sin emparejar (próx. 14 días):', unmatched.slice(0, 12).map((e) => `${e.home}-${e.away}`).join(', '));
  log('TV emparejados:', tv.size);
  return tv;
}

async function previousTv() {
  const prev = new Map();
  const sources = [];
  if (process.env.PAGES_URL) sources.push(async () => get(`${process.env.PAGES_URL.replace(/\/$/, '')}/data/matches.json?t=${Date.now()}`));
  sources.push(async () => JSON.parse(await readFile(OUT, 'utf8')));
  for (const src of sources) {
    try {
      const d = await src();
      if (d.stats) PREV_STATS = d.stats;
      for (const m of d.matches || []) if (m.tv && m.tv.length) prev.set(m.id, m.tv);
      if (prev.size) { log('TV previa recuperada:', prev.size); break; }
    } catch { /* siguiente */ }
  }
  return prev;
}

// ---------- Clasificación ----------
function zoneOf(desc) {
  const d = (desc || '').toLowerCase();
  if (!d) return '';
  if (/relegation|descenso/.test(d)) return 'rel';
  if (/conference/.test(d)) return 'uecl';
  if (/europa league/.test(d)) return 'uel';
  if (/octavos|round of 16|qualif(y|ies) for/.test(d)) return 'r16';
  if (/playoff/.test(d)) return 'po';
  if (/champions/.test(d)) return 'ucl';
  if (/elimin/.test(d)) return 'out';
  return 'other';
}
const ZONE_LABEL = { ucl: 'Champions League', uel: 'Europa League', uecl: 'Conference League (previa)', rel: 'Descenso', r16: 'Octavos de final', po: 'Playoff de eliminatorias', out: 'Eliminado', other: '' };

async function loadStandings(comp) {
  try {
    const d = await get(`https://site.api.espn.com/apis/v2/sports/soccer/${comp.espn}/standings?season=${SEASON}&lang=es&region=es`);
    const group = (d.children || [])[0];
    if (!group || !group.standings || !group.standings.entries || !group.standings.entries.length) return null;
    const rows = group.standings.entries.map((e) => {
      const st = Object.fromEntries((e.stats || []).map((s) => [s.name, s]));
      const n = (k) => Number(st[k] && st[k].value != null ? st[k].value : (st[k] && st[k].displayValue) || 0) || 0;
      const id = addTeam(e.team);
      return {
        t: id, r: n('rank'), pj: n('gamesPlayed'), g: n('wins'), e: n('ties'), p: n('losses'),
        gf: n('pointsFor'), gc: n('pointsAgainst'), dg: n('pointDifferential'), pts: n('points'),
        z: zoneOf(e.note && e.note.description),
      };
    }).sort((a, b) => a.r - b.r);
    const zones = [...new Set(rows.map((r) => r.z).filter((z) => z && z !== 'other'))].map((z) => ({ z, l: ZONE_LABEL[z] }));
    log(comp.name, 'clasificación:', rows.length, 'equipos');
    return { name: group.standings.seasonDisplayName || group.name || comp.name, rows, zones };
  } catch (e) {
    log('Clasificación no disponible', comp.name, e.message);
    return null;
  }
}

// ---------- Estadísticas de jugadores (top 5 por categoría) ----------
let PREV_STATS = {};
const CORE = 'https://sports.core.api.espn.com/v2/sports/soccer/leagues';
// orden en que se muestran; goles y asistencias salen de la competición entera
const STAT_CATS = [
  { id: 'goals', l: 'Goleadores', u: 'goles' },
  { id: 'assists', l: 'Asistencias', u: 'asist.' },
  { id: 'accuratePasses', l: 'Pases precisos', u: 'pases' },
  { id: 'totalShots', l: 'Remates', u: 'remates' },
  { id: 'shotsOnTarget', l: 'Remates a puerta', u: 'a puerta' },
  { id: 'saves', l: 'Paradas', u: 'paradas' },
  { id: 'foulsSuffered', l: 'Faltas recibidas', u: 'faltas' },
  { id: 'yellowCards', l: 'Tarjetas amarillas', u: 'amarillas' },
  { id: 'redCards', l: 'Tarjetas rojas', u: 'rojas' },
];
const pj = (txt) => { const m = /(?:Partidos|Juegos|J)\s*:\s*(\d+)/i.exec(txt || ''); return m ? Number(m[1]) : null; };

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]).catch(() => null); } }));
  return out;
}

async function loadStats(comp) {
  const nameCache = new Map();
  for (const c of Object.values(PREV_STATS || {})) for (const cat of c.cats || []) for (const r of cat.rows || []) if (r.id) nameCache.set(r.id, { p: r.p, pos: r.pos });
  const cats = [];
  // 1) goles y asistencias: toda la competición (incluye eliminatorias)
  const site = await get(`https://site.api.espn.com/apis/site/v2/sports/soccer/${comp.espn}/statistics?lang=es&region=es`);
  for (const [name, id] of [['goalsLeaders', 'goals'], ['assistsLeaders', 'assists']]) {
    const list = ((site.stats || []).find((x) => x.name === name) || {}).leaders || [];
    const rows = list.filter((x) => x.value > 0).slice(0, 5).map((x) => {
      const a = x.athlete || {};
      const t = a.team ? (teams[String(a.team.id)] ? String(a.team.id) : addTeam(a.team)) : null;
      nameCache.set(String(a.id), { p: a.displayName });
      return { id: String(a.id), p: a.displayName, t, v: x.value, pj: pj(x.displayValue) };
    });
    if (rows.length) cats.push({ id, rows });
  }
  // 2) el resto de categorías: solo existen por fase (en Champions, la fase en curso)
  let phaseName = '';
  try {
    const types = (await get(`${CORE}/${comp.espn}/seasons/${SEASON}/types?lang=es&region=es`)).items || [];
    const tlist = (await pool(types, 4, (t) => get(t.$ref.replace(/^http:/, 'https:')))).filter(Boolean);
    const nowIso = new Date().toISOString();
    const cur = tlist.find((t) => t.startDate <= nowIso && nowIso <= t.endDate) || tlist[0];
    let lead = null, used = null;
    for (const t of [cur, ...tlist.filter((x) => x !== cur).reverse()]) {
      if (!t) continue;
      lead = await get(`${CORE}/${comp.espn}/seasons/${SEASON}/types/${t.id}/leaders?lang=es&region=es`, { tries: 1 }).catch(() => null);
      if (lead && (lead.categories || []).length) { used = t; break; }
    }
    // con una sola fase (LaLiga) vale para toda la temporada; en Champions solo se usa la fase de liga,
    // que es larga. En la Copa cada ronda va por separado y quedaría engañoso: ahí solo goles y asistencias.
    const usable = used && (tlist.length === 1 || /fase de liga|league phase/i.test(used.name || ''));
    if (lead && usable) {
      if (tlist.length > 1) phaseName = 'Fase de liga';
      const pending = [];
      for (const def of STAT_CATS.slice(2)) {
        const c = (lead.categories || []).find((x) => x.name === def.id);
        if (!c) continue;
        const rows = (c.leaders || []).filter((x) => x.value > 0).slice(0, 5).map((x) => {
          const aid = (/athletes\/(\d+)/.exec(x.athlete && x.athlete.$ref) || [])[1];
          const tid = (/teams\/(\d+)/.exec(x.team && x.team.$ref) || [])[1] || null;
          const r = { id: aid, p: '', t: tid && teams[tid] ? tid : null, v: x.value };
          if (aid) pending.push([r, x.athlete.$ref]);
          return r;
        });
        if (rows.length) cats.push({ id: def.id, phase: !!phaseName, rows });
      }
      const need = [...new Set(pending.map(([r]) => r.id).filter((id) => !nameCache.has(id)))];
      const got = await pool(need, 8, (id) => get(`${CORE}/${comp.espn}/seasons/${SEASON}/athletes/${id}?lang=es&region=es`, { tries: 2 }));
      need.forEach((id, i) => { if (got[i]) nameCache.set(id, { p: got[i].displayName, pos: got[i].position && got[i].position.abbreviation }); });
      for (const [r] of pending) r.p = (nameCache.get(r.id) || {}).p || '';
    }
  } catch (e) { log('Estadísticas por fase no disponibles', comp.name, e.message); }
  const order = new Map(STAT_CATS.map((c, i) => [c.id, i]));
  const out = cats.filter((c) => c.rows.every((r) => r.p)).sort((a, b) => order.get(a.id) - order.get(b.id))
    .map((c) => { const def = STAT_CATS[order.get(c.id)]; return { ...c, l: def.l, u: def.u }; });
  if (!out.length) return null;
  log(comp.name, 'estadísticas:', out.map((c) => c.id).join(', '));
  return { phase: phaseName, cats: out };
}

// ---------- main ----------
async function main() {
  log('Temporada', `${SEASON}/${SEASON + 1}`);
  const all = [];
  for (const comp of COMPS) {
    const list = await loadEspn(comp);
    if (comp.id === 'laliga') await laligaRounds(list); else cupRounds(list, comp);
    all.push(...list);
  }
  const standings = {};
  for (const comp of COMPS.filter((c) => ['laliga', 'ucl'].includes(c.id))) {
    const s = await loadStandings(comp);
    if (s) standings[comp.id] = s;
  }
  const [prev, tv] = [await previousTv(), await loadTv(all)];
  for (const m of all) {
    if (tv.has(m.id) && tv.get(m.id)) m.tv = tv.get(m.id);
    else if (prev.has(m.id)) m.tv = prev.get(m.id);
    delete m.slug;
    if (!m.leg) delete m.leg;
  }
  const stats = {};
  for (const comp of COMPS.filter((c) => ['laliga', 'ucl', 'copa'].includes(c.id))) {
    const st = await loadStats(comp).catch((e) => { log('Estadísticas no disponibles', comp.name, e.message); return null; });
    if (st) stats[comp.id] = st;
    else if (PREV_STATS && PREV_STATS[comp.id]) stats[comp.id] = PREV_STATS[comp.id];
  }
  all.sort((a, b) => a.d.localeCompare(b.d) || a.c.localeCompare(b.c));
  const data = {
    updated: new Date().toISOString(),
    season: `${SEASON}/${String((SEASON + 1) % 100).padStart(2, '0')}`,
    comps: COMPS.map(({ id, name, short, espn, logo }) => ({ id, name, short, espn, logo })),
    teams,
    standings,
    stats,
    matches: all,
  };
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data));
  log('OK →', OUT, all.length, 'partidos,', all.filter((m) => m.tv).length, 'con TV');
}

main().catch((e) => { console.error(e); process.exit(1); });
