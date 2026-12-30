'use strict';
// Night Falls prototype server. Plain Node.js, no installs.
// TV page: /tv   Phone page: /j/CODE   Open rooms list: /join   Live updates: Server-Sent Events.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');

// Port 80 means the TV address is just the PC's IP (e.g. 192.168.18.13). Falls back to 3737 if 80 is taken.
let PORT = Number(process.env.PORT) || 80;
const base = ip => `http://${ip}${PORT === 80 ? '' : ':' + PORT}`;
const PUB = path.join(__dirname, 'public');
// Online settings (set on the host, e.g. Render): PUBLIC_URL=https://your-app.onrender.com  UNLOCK_CODES=CODE1,CODE2
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || (process.env.SPACE_HOST ? 'https://' + process.env.SPACE_HOST : '')).replace(/\/+$/, '');   // Render / Hugging Face set their address themselves
const ONLINE = !!PUBLIC_URL;
const UNLOCK = new Set(String(process.env.UNLOCK_CODES || '').split(/[\s,;]+/).map(s => s.trim().toUpperCase()).filter(Boolean));
const BOTS = !ONLINE || process.env.ALLOW_BOTS === '1';
const MAX_ROOMS = 400;
const hits = new Map();   // simple rate limits: key -> [timestamps]
function limited(key, max, ms) {
  const now = Date.now(), list = (hits.get(key) || []).filter(t => now - t < ms);
  list.push(now); hits.set(key, list);
  return list.length > max;
}
const ipOf = req => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || (req.socket.remoteAddress || '').replace('::ffff:', '');
const unlockOk = c => !UNLOCK.size || UNLOCK.has(String(c || '').trim().toUpperCase());
const rooms = new Map();
const pick = a => a[Math.floor(Math.random() * a.length)];
const newToken = () => crypto.randomBytes(12).toString('hex');
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const int = (v, lo, hi, d) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const str = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);

// ---------- network ----------
function lanIPs() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/vEthernet|VirtualBox|VMware|WSL|Hyper-V|Loopback|docker|vbox|Bluetooth/i.test(name)) continue;
    for (const a of list || []) if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.push(a.address);
  }
  const score = ip => ip.startsWith('192.168.') ? 3 : ip.startsWith('10.') ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 1 : 0;
  return out.sort((a, b) => score(b) - score(a));
}

// ---------- roles and setup ----------
const LIB = {
  mafia:     { name: 'Mafia',     team: 'mafia', ability: 'kill',        desc: 'Each night, the Mafia choose someone to eliminate. Take over the town without being caught.' },
  civilian:  { name: 'Civilian',  team: 'town',  ability: 'none',        desc: 'No night power. Find the Mafia and vote them out.' },
  police:    { name: 'Police',    team: 'town',  ability: 'arrest',      desc: 'Each night, catch one player. If they are Mafia they are arrested and out. If not, the town hears "Police caught the wrong person".' },
  doctor:    { name: 'Doctor',    team: 'town',  ability: 'protect',     desc: 'Each night, protect one player from the Mafia. Not the same person two nights running.' },
  detective: { name: 'Detective', team: 'town',  ability: 'investigate', desc: 'Each night, secretly check one player. Only you learn whether they are Mafia.' }
};
const ABILITIES = ['none', 'protect', 'arrest', 'investigate'];
const ORDER = { kill: 0, protect: 1, arrest: 2, investigate: 3 };
const autoMafia = n => n <= 6 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4;

function defaultCfg() {
  return {
    name: 'Night Falls', public: true, minPlayers: 5, maxPlayers: 16, lateJoin: false, hostPlays: false, rulesScreen: true,
    roles: [
      { key: 'mafia', ...LIB.mafia, count: 1, on: true },
      { key: 'civilian', ...LIB.civilian, count: 2, on: true },
      { key: 'police', ...LIB.police, count: 1, on: true },
      { key: 'doctor', ...LIB.doctor, count: 1, on: true },
      { key: 'detective', ...LIB.detective, count: 1, on: false }
    ],
    fillCivilians: true,
    winMafia: 'parity', winTown: 'allMafia', surviveDays: 4,
    mafiaPick: 'shared', reveal: 'team', deadTalk: false, allowSkip: true, tie: 'revote', secretVote: false, abilityUse: 'every',
    nightSecs: 25, discussionSecs: 180, voteSecs: 60, endEarly: true, hostControls: true,
    fast: false, showRoles: false
  };
}
function cleanCfg(c, old) {
  const n = { ...old };
  const b = k => { if (k in c) n[k] = !!c[k]; };
  const e = (k, list) => { if (list.includes(c[k])) n[k] = c[k]; };
  if ('name' in c) n.name = str(c.name, 30) || 'Night Falls';
  ['public', 'lateJoin', 'hostPlays', 'rulesScreen', 'fillCivilians', 'deadTalk', 'allowSkip', 'secretVote', 'endEarly', 'hostControls', 'fast', 'showRoles'].forEach(b);
  e('winMafia', ['parity', 'all']); e('winTown', ['allMafia', 'surviveDays']); e('mafiaPick', ['shared', 'votes']);
  e('reveal', ['role', 'team', 'none']); e('tie', ['none', 'revote', 'host']); e('abilityUse', ['every', 'once']);
  if ('minPlayers' in c) n.minPlayers = int(c.minPlayers, 3, 20, 5);
  if ('maxPlayers' in c) n.maxPlayers = int(c.maxPlayers, 3, 20, 16);
  if (n.maxPlayers < n.minPlayers) n.maxPlayers = n.minPlayers;
  if ('surviveDays' in c) n.surviveDays = int(c.surviveDays, 1, 15, 4);
  if ('nightSecs' in c) n.nightSecs = int(c.nightSecs, 10, 120, 25);
  if ('discussionSecs' in c) n.discussionSecs = int(c.discussionSecs, 30, 900, 180);
  if ('voteSecs' in c) n.voteSecs = int(c.voteSecs, 15, 300, 60);
  if (Array.isArray(c.roles)) {
    n.roles = c.roles.slice(0, 14).map((x, i) => {
      const lib = LIB[x.key];
      const base = lib ? { key: x.key, ...lib } : {
        key: /^c\d+$/.test(x.key) ? x.key : 'c' + (i + Date.now() % 1000), custom: true,
        name: str(x.name, 20), desc: str(x.desc, 160),
        team: x.team === 'mafia' ? 'mafia' : 'town', ability: ABILITIES.includes(x.ability) ? x.ability : 'none'
      };
      return { ...base, count: int(x.count, 0, 20, 0), on: !!x.on };
    });
    if (!n.roles.some(x => x.key === 'mafia')) n.roles.unshift({ key: 'mafia', ...LIB.mafia, count: 1, on: true });
    if (!n.roles.some(x => x.key === 'civilian')) n.roles.splice(1, 0, { key: 'civilian', ...LIB.civilian, count: 0, on: true });
  }
  return n;
}
const humans = r => r.players.filter(p => !p.bot);
function roleTotals(r) {
  const c = r.cfg, n = r.players.length;
  const active = c.roles.filter(x => x.on && x.count > 0);
  const nonCiv = active.filter(x => x.key !== 'civilian').reduce((s, x) => s + x.count, 0);
  const civ = c.fillCivilians ? Math.max(0, n - nonCiv) : (c.roles.find(x => x.key === 'civilian' && x.on) || { count: 0 }).count;
  const mafia = active.filter(x => x.team === 'mafia').reduce((s, x) => s + x.count, 0);
  return { nonCiv, civ, total: nonCiv + civ, mafia, players: n, usualMafia: autoMafia(Math.max(5, n)) };
}
function validate(r) {
  const c = r.cfg, t = roleTotals(r), out = [];
  const pl = n => `${n} player${n === 1 ? '' : 's'}`, rl = n => `${n} role${n === 1 ? '' : 's'}`, joined = `${t.players} ${t.players === 1 ? 'has' : 'have'} joined`;
  if (t.players < c.minPlayers) out.push(`You need at least ${c.minPlayers} players. ${joined}.`);
  if (t.players > c.maxPlayers) out.push(`This room allows at most ${c.maxPlayers} players. ${joined}.`);
  if (c.fillCivilians && t.nonCiv > t.players) out.push(`You have ${pl(t.players)} but selected ${rl(t.nonCiv)} before Civilians are added.`);
  if (!c.fillCivilians && t.total !== t.players) out.push(`You have ${pl(t.players)} but selected ${rl(t.total)}.`);
  if (t.mafia < 1) out.push('Add at least 1 Mafia role, or there is nobody to find.');
  const others = Math.min(t.total, t.players) - t.mafia;
  if (t.mafia >= 1 && (c.winMafia === 'parity' ? t.mafia >= others : others < 1)) out.push(`The Mafia would win straight away: ${t.mafia} Mafia against ${Math.max(0, others)} others. Use fewer Mafia or more players.`);
  c.roles.filter(x => x.custom && x.on && x.count > 0).forEach(x => { if (!x.name) out.push('A custom role has no name. Give it a name or turn it off.'); });
  const names = c.roles.filter(x => x.on && x.count > 0).map(x => x.name.toLowerCase());
  if (new Set(names).size !== names.length) out.push('Two roles have the same name. Rename one of them.');
  return out;
}
const roleDef = (r, key) => r.cfg.roles.find(x => x.key === key) || { key, ...LIB.civilian };

// ---------- rooms ----------
const CODE_CH = [...'ABCDEFGHJKLMNPQRTUVWXYZ'];
function newRoom(mode) {
  let code;
  do { code = Array.from({ length: 4 }, () => pick(CODE_CH)).join(''); } while (rooms.has(code));
  const cfg = defaultCfg();
  if (mode === 'phone') Object.assign(cfg, { hostPlays: true, public: false });
  const r = {
    code, mode: mode === 'phone' ? 'phone' : 'tv', hostKey: newToken(), cfg, players: [], phase: 'lobby', day: 0, step: 0, steps: [], ends: 0,
    timer: null, next: null, early: false, paused: false, pausedLeft: 0,
    night: null, lastSave: {}, ready: new Set(), morning: [], decide: {}, votes: {}, cands: [], runoff: false,
    result: null, winner: null, winReason: '', joinLog: [], conns: new Set(), touched: Date.now()
  };
  rooms.set(code, r);
  return r;
}
const P = (r, id) => r.players.find(p => p.id === id);
const alive = r => r.players.filter(p => p.alive);
const T = (r, k) => {
  const c = r.cfg, f = c.fast;
  return ({ rules: f ? 12 : 40, reveal: f ? 15 : 45, night: f ? 8 : c.nightSecs, morning: f ? 9 : 16, discussion: f ? 25 : c.discussionSecs,
    decide: f ? 10 : 20, decideResult: f ? 4 : 6, vote: f ? 20 : c.voteSecs, runoff: f ? 12 : Math.max(15, Math.round(c.voteSecs / 2)), voteResult: f ? 7 : 10 })[k] || 0;
};

// ---------- phase engine ----------
function go(r, phase, secs, next) {
  clearTimeout(r.timer);
  r.phase = phase; r.early = false; r.paused = false; r.ready = new Set();
  r.ends = secs ? Date.now() + secs * 1000 : 0;
  r.next = next || null;
  if (secs && next) r.timer = setTimeout(() => runNext(r), secs * 1000);
  push(r); botsAct(r);
}
function runNext(r) { clearTimeout(r.timer); r.timer = null; r.paused = false; const n = r.next; r.next = null; if (n) n(); }
function endSoon(r) { if (!r.cfg.endEarly || r.early || !r.next || r.paused) return; r.early = true; clearTimeout(r.timer); r.timer = setTimeout(() => runNext(r), 1200); }
function pause(r) {
  if (!r.next) return;
  if (!r.paused) { r.pausedLeft = Math.max(1000, r.ends - Date.now()); clearTimeout(r.timer); r.paused = true; r.ends = 0; }
  else { r.paused = false; r.ends = Date.now() + r.pausedLeft; r.timer = setTimeout(() => runNext(r), r.pausedLeft); }
  push(r);
}

function winCheck(r) {
  const al = alive(r), m = al.filter(p => p.team === 'mafia').length, o = al.length - m;
  if (m === 0) { r.winReason = 'Every Mafia member is out.'; return 'town'; }
  if (r.cfg.winMafia === 'parity' ? m >= o : o === 0) { r.winReason = r.cfg.winMafia === 'parity' ? 'The Mafia now equal or outnumber the town.' : 'The Mafia eliminated everyone else.'; return 'mafia'; }
  return null;
}

function start(r) {
  const problems = validate(r);
  if (problems.length) return { problems };
  const c = r.cfg, t = roleTotals(r), deck = [];
  c.roles.filter(x => x.on && x.count > 0 && x.key !== 'civilian').forEach(x => { for (let i = 0; i < x.count; i++) deck.push(x.key); });
  for (let i = 0; i < t.civ; i++) deck.push('civilian');
  shuffle(deck);
  r.players.forEach((p, i) => { const d = roleDef(r, deck[i]); Object.assign(p, { role: d.key, team: d.team, alive: true, seen: false, used: false, log: [] }); });
  const present = new Set(deck);
  r.steps = [];
  if (r.players.some(p => p.team === 'mafia')) r.steps.push({ key: '__mafia', name: 'Mafia', ability: 'kill' });
  c.roles.filter(x => present.has(x.key) && x.ability !== 'none' && x.key !== 'mafia' && x.ability !== 'kill')
    .sort((a, b) => ORDER[a.ability] - ORDER[b.ability]).forEach(x => r.steps.push({ key: x.key, name: x.name, ability: x.ability }));
  r.day = 0; r.lastSave = {}; r.winner = null; r.winReason = ''; r.morning = []; r.result = null; r.joinLog = [];
  if (c.rulesScreen) go(r, 'rules', T(r, 'rules'), () => reveal(r)); else reveal(r);
  return null;
}
function reveal(r) { go(r, 'reveal', T(r, 'reveal'), () => startNight(r)); }
function startNight(r) { r.day++; r.night = { shared: null, sharedBy: null, mafia: {}, acts: {}, decoy: {}, tapped: new Set() }; nightStep(r, 0); }
function nightStep(r, i) {
  r.step = i; r.night.tapped = new Set();
  if (!r.steps.length) return dawn(r);
  go(r, 'night', T(r, 'night'), () => i + 1 < r.steps.length ? nightStep(r, i + 1) : dawn(r));
}
function isActor(r, p, step) {
  if (!p.alive || !step) return false;
  if (step.key === '__mafia') return p.team === 'mafia';
  return p.role === step.key && !(r.cfg.abilityUse === 'once' && p.used);
}

function dawn(r) {
  const n = r.night, c = r.cfg, lines = [];
  let kill = null;
  if (c.mafiaPick === 'shared') kill = n.shared;
  else {
    const tally = {};
    for (const [pid, t] of Object.entries(n.mafia)) { const p = P(r, pid); if (p && p.alive && p.team === 'mafia') tally[t] = (tally[t] || 0) + 1; }
    const top = Math.max(0, ...Object.values(tally)), tops = Object.keys(tally).filter(k => tally[k] === top);
    if (top > 0 && tops.length === 1) kill = tops[0];
  }
  const actors = Object.entries(n.acts).map(([pid, t]) => ({ p: P(r, pid), t: P(r, t) })).filter(x => x.p && x.t && x.p.alive);
  const protectedIds = new Set();
  const arrested = new Set(); let wrong = false;
  for (const { p, t } of actors) {
    const ab = roleDef(r, p.role).ability;
    if (ab === 'protect') { protectedIds.add(t.id); r.lastSave[p.id] = t.id; }
    else if (ab === 'arrest') { p.log.push({ night: r.day, name: t.name, mafia: t.team === 'mafia', kind: 'arrest' }); if (t.team === 'mafia') arrested.add(t.id); else wrong = true; }
    else if (ab === 'investigate') p.log.push({ night: r.day, name: t.name, mafia: t.team === 'mafia', kind: 'check' });
    p.used = true;
  }
  r.players.filter(p => p.alive && roleDef(r, p.role).ability === 'protect' && !actors.some(a => a.p.id === p.id)).forEach(p => r.lastSave[p.id] = null);
  // Night report: what happened, never who did it (only the dead are named).
  const report = [];
  const hadMafia = r.steps.some(s => s.key === '__mafia');
  const saved = kill && protectedIds.has(kill);
  if (hadMafia) {
    if (!kill) report.push(c.mafiaPick === 'votes' && Object.keys(n.mafia).length ? 'The Mafia could not agree on a target. Nobody was attacked.' : 'The Mafia did not choose a target.');
    else if (saved) report.push('The Mafia attacked someone, but a protector got there first. They survived.');
    else report.push('The Mafia struck in the dark.');
  }
  const seenRoles = new Set();
  for (const s of r.steps.filter(s => s.key !== '__mafia')) {
    if (seenRoles.has(s.key)) continue; seenRoles.add(s.key);
    const did = actors.filter(a => a.p.role === s.key);
    // skip roles with nobody alive, or whose once-only power was spent on an earlier night
    // (a dead holder still gets a line unless roles are shown on elimination, or the missing line would give their role away)
    const holders = r.players.filter(p => (p.alive || c.reveal !== 'role') && p.role === s.key && (!(c.abilityUse === 'once' && p.used) || did.some(a => a.p.id === p.id)));
    if (!holders.length) continue;
    if (s.ability === 'protect') {
      if (!did.length) report.push(`The ${s.name} stayed home tonight.`);
      else if (!saved || !did.some(a => a.t.id === kill)) report.push(`The ${s.name} guarded someone who was never attacked.`);
      else report.push(`The ${s.name} was in the right place at the right time.`);
    } else if (s.ability === 'arrest') { if (!did.length) report.push(`The ${s.name} made no arrest.`); }
    else if (s.ability === 'investigate') report.push(did.length ? `The ${s.name} investigated someone. Only they know what they found.` : `The ${s.name} found nothing to look into.`);
  }
  if (kill && protectedIds.has(kill)) kill = null;
  const dead = kill ? P(r, kill) : null;
  const WHERE = ['was found at dawn by the old clock tower.', 'never made it home from the docks.', 'was found in the alley behind the bakery.', 'was discovered in the town square at sunrise.', 'did not answer the door this morning.', 'was last seen walking past the train station.', 'was found slumped over a cold cup of coffee.'];
  if (dead && dead.alive) { dead.alive = false; lines.push({ t: 'dead', id: dead.id, name: dead.name, where: pick(WHERE), ...revealOf(r, dead) }); } else lines.push({ t: 'quiet' });
  for (const id of arrested) { const a = P(r, id); if (a.alive) { a.alive = false; lines.push({ t: 'arrest', id: a.id, name: a.name, ...revealOf(r, a) }); } }
  if (wrong) lines.push({ t: 'wrong' });
  const left = alive(r).length;
  report.push(`${left} player${left === 1 ? '' : 's'} still standing.`);
  r.report = report;
  r.morning = lines;
  r.winner = winCheck(r);
  go(r, 'morning', T(r, 'morning'), () => r.winner ? end(r) : discussion(r));
}
function revealOf(r, p) {
  const c = r.cfg.reveal;
  return c === 'role' ? { shown: roleDef(r, p.role).name, team: p.team } : c === 'team' ? { team: p.team } : {};
}
function discussion(r) { go(r, 'discussion', T(r, 'discussion'), () => r.cfg.allowSkip ? decide(r) : vote(r, alive(r).map(p => p.id), false)); }
function decide(r) { r.decide = {}; r.result = null; go(r, 'decide', T(r, 'decide'), () => decideEnd(r)); }
function decideEnd(r) {
  const al = alive(r), yes = al.filter(p => r.decide[p.id] === 'vote').length;
  const pass = yes > al.length / 2;
  r.result = { kind: 'decide', yes, total: al.length, pass };
  go(r, 'decideResult', T(r, 'decideResult'), () => pass ? vote(r, al.map(p => p.id), false) : afterDay(r));
}
function vote(r, cands, runoff) { r.votes = {}; r.cands = cands; r.runoff = runoff; r.result = null; go(r, 'vote', T(r, runoff ? 'runoff' : 'vote'), () => voteEnd(r)); }
function voteEnd(r) {
  r.cands = r.cands.filter(id => { const q = P(r, id); return q && q.alive; });   // someone may have left mid-vote
  const counts = {}; r.cands.forEach(c => counts[c] = 0);
  for (const v of alive(r)) { const t = r.votes[v.id]; if (t && t in counts) counts[t]++; }
  const max = Math.max(0, ...Object.values(counts)), tops = r.cands.filter(c => counts[c] === max);
  const skips = r.cfg.allowSkip ? alive(r).filter(v => r.votes[v.id] === 'skip').length : 0;
  const res = { kind: 'vote', counts: r.cands.map(c => ({ id: c, name: P(r, c).name, n: counts[c] })), skips, runoff: r.runoff, votes: r.cfg.secretVote ? null : { ...r.votes } };
  let next;
  if (max > 0 && skips >= max) { res.outcome = 'none'; res.text = `${skips} voted to skip. No one is out.`; next = () => afterDay(r); }
  else if (max === 0) { res.outcome = 'none'; res.text = 'No votes against anyone. No one is out.'; next = () => afterDay(r); }
  else if (tops.length > 1) {
    const t = r.cfg.tie;
    if (t === 'revote' && !r.runoff) { res.outcome = 'tie'; res.tied = tops.map(id => P(r, id).name); next = () => vote(r, tops, true); }
    else if (t === 'host') { res.outcome = 'hosttie'; res.tied = tops.map(id => P(r, id).name); r.cands = tops; next = () => go(r, 'hostTie', 90, () => spareAll(r)); }
    else { res.outcome = 'none'; res.text = r.runoff ? 'Tied again. No one is out.' : 'A tie. No one is out.'; next = () => afterDay(r); }
  } else { next = eliminate(r, res, tops[0]); }
  r.result = res;
  go(r, 'voteResult', T(r, 'voteResult'), next);
}
function eliminate(r, res, id) {
  const out = P(r, id); out.alive = false;
  Object.assign(res, { outcome: 'out', id: out.id, name: out.name, ...revealOf(r, out) });
  r.winner = winCheck(r);
  return () => r.winner ? end(r) : afterDay(r);
}
function afterDay(r) {
  if (!r.winner && r.cfg.winTown === 'surviveDays' && r.day >= r.cfg.surviveDays) { r.winner = 'town'; r.winReason = `The town survived ${r.cfg.surviveDays} day${r.cfg.surviveDays === 1 ? "" : "s"}.`; return end(r); }
  startNight(r);
}
function end(r) { go(r, 'end', 0); }
function spareAll(r) {   // host tie: nobody leaves (also used when the host doesn't decide in time)
  const res = { kind: 'vote', counts: r.result ? r.result.counts : [], runoff: false, votes: r.result ? r.result.votes : null, hostPick: true, outcome: 'none', text: 'The host spared everyone. No one is out.' };
  r.result = res; go(r, 'voteResult', T(r, 'voteResult'), () => afterDay(r));
}
function backToLobby(r) {
  clearTimeout(r.timer); r.next = null;
  r.players = r.players.filter(p => p.bot || p.token);   // phones that left mid-game
  r.players.forEach(p => Object.assign(p, { role: null, team: null, alive: true, left: false, seen: false, used: false, log: [] }));
  r.day = 0; r.winner = null; r.result = null; r.morning = []; r.report = [];
  go(r, 'lobby', 0);
}

// ---------- player actions ----------
function act(r, p, a) {
  if (!p) return 'Unknown player';
  const ph = r.phase, c = r.cfg;
  if (a.type === 'leave') {
    if (ph !== 'lobby' && ph !== 'end') {   // mid-game: this phone is out for good (no longer counts as alive)
      p.token = null; p.conns = 0;
      if (p.alive) { p.alive = false; p.left = true; const w = winCheck(r); if (w) { r.winner = w; end(r); return null; } if (ph === 'night' && alive(r).every(x => r.night.tapped.has(x.id))) endSoon(r); }
      push(r); return null;
    }
    r.players = r.players.filter(x => x !== p);
    if (p.isHost && r.mode === 'phone') {
      const next = r.players.find(x => !x.bot && x.conns > 0) || r.players.find(x => !x.bot);
      if (next) next.isHost = true; else { clearTimeout(r.timer); push(r); rooms.delete(r.code); return null; }
    }
    push(r);
    return null;
  }
  if (a.type === 'ready' && (ph === 'rules' || ph === 'discussion')) {
    if (ph === 'discussion' && !p.alive) return 'Ghosts cannot vote to end discussion';
    r.ready.add(p.id);
    const need = ph === 'rules' ? r.players : alive(r);
    if (need.every(x => r.ready.has(x.id))) endSoon(r);
  } else if (a.type === 'seen' && ph === 'reveal') {
    p.seen = true;
    if (r.players.every(x => x.seen)) endSoon(r);
  } else if (a.type === 'night' && ph === 'night' && p.alive) {
    const step = r.steps[r.step], t = P(r, a.target);
    if (a.target === 'hold' && isActor(r, p, step) && step.key !== '__mafia' && c.abilityUse === 'once') { delete r.night.acts[p.id]; r.night.decoy[p.id] = 'hold'; }
    else if (!t || !t.alive) return 'Pick a living player';
    else if (!isActor(r, p, step)) r.night.decoy[p.id] = t.id;
    else if (step.key === '__mafia') {
      if (t.team === 'mafia') return 'Pick someone outside the Mafia';
      if (c.mafiaPick === 'shared') { r.night.shared = t.id; r.night.sharedBy = p.id; } else r.night.mafia[p.id] = t.id;
    } else {
      if (step.ability !== 'protect' && t.id === p.id) return 'Pick someone else';
      if (step.ability === 'protect' && c.abilityUse === 'every' && r.lastSave[p.id] === t.id) return "You can't protect the same person two nights running";
      r.night.acts[p.id] = t.id;
    }
    r.night.tapped.add(p.id);
    if (alive(r).every(x => r.night.tapped.has(x.id))) endSoon(r);
  } else if (a.type === 'decide' && ph === 'decide' && p.alive) {
    if (a.choice !== 'skip' && a.choice !== 'vote') return 'Bad choice';
    r.decide[p.id] = a.choice;
    if (alive(r).every(x => r.decide[x.id])) endSoon(r);
  } else if (a.type === 'vote' && ph === 'vote' && p.alive) {
    if (a.target === 'skip') { if (!c.allowSkip) return 'Skipping is off in this game'; }
    else if (!r.cands.includes(a.target) || a.target === p.id || !(P(r, a.target) || {}).alive) return 'Pick another player';
    r.votes[p.id] = a.target;
    if (alive(r).every(x => r.votes[x.id])) endSoon(r);
  } else return 'Not now';
  push(r);
  return null;
}

function botsAct(r) {
  const key = `${r.phase}|${r.day}|${r.step}|${r.runoff}`;
  const span = Math.max(1500, (r.ends - Date.now()) * 0.5);
  for (const b of r.players.filter(p => p.bot)) {
    if (!['rules', 'reveal'].includes(r.phase) && !b.alive) continue;
    let make = null;
    if (r.phase === 'rules') make = () => ({ type: 'ready' });
    else if (r.phase === 'reveal') make = () => ({ type: 'seen' });
    else if (r.phase === 'discussion') make = () => ({ type: 'ready' });
    else if (r.phase === 'night') make = () => {
      const step = r.steps[r.step], others = alive(r).filter(x => x.id !== b.id);
      let pool = others;
      if (isActor(r, b, step)) {
        if (step.key === '__mafia') {
          if (r.cfg.mafiaPick === 'shared' && r.night.shared) return { type: 'night', target: r.night.shared };
          const mate = Object.values(r.night.mafia)[0]; if (mate) return { type: 'night', target: mate };
          pool = others.filter(x => x.team !== 'mafia');
        } else if (step.ability === 'protect') pool = alive(r).filter(x => !(r.cfg.abilityUse === 'every' && r.lastSave[b.id] === x.id));
      }
      return pool.length ? { type: 'night', target: pick(pool).id } : null;
    };
    else if (r.phase === 'decide') make = () => ({ type: 'decide', choice: Math.random() < 0.65 ? 'vote' : 'skip' });
    else if (r.phase === 'vote') make = () => {
      const cands = r.cands.filter(id => id !== b.id);
      if (r.cfg.allowSkip && Math.random() < 0.1) return { type: 'vote', target: 'skip' };
      return cands.length ? { type: 'vote', target: pick(cands) } : null;
    };
    if (!make) continue;
    setTimeout(() => {
      if (`${r.phase}|${r.day}|${r.step}|${r.runoff}` !== key) return;
      const a = make(); if (a) act(r, b, a);
    }, 600 + Math.random() * span);
  }
}

// ---------- host actions ----------
const AVATARS = 16, COLORS = 8;
function host(r, a) {
  const lobby = r.phase === 'lobby';
  switch (a.type) {
    case 'addBots': {
      if (!BOTS) return 'Bots are off in the online version';
      if (!lobby) return 'Only in the lobby';
      for (let i = 0; i < (a.n || 1) && r.players.length < 20; i++) {
        const used = new Set(r.players.map(p => p.name));
        const name = ['Ava', 'Marco', 'Lena', 'Theo', 'Nadia', 'Omar', 'Iris', 'Felix', 'Zara', 'Hugo', 'Mila', 'Rex', 'Jade', 'Kai', 'Ruby', 'Sam', 'Noor', 'Leo', 'Ivy', 'Max'].find(n => !used.has(n)) || 'Bot ' + (r.players.length + 1);
        r.players.push({ id: newToken(), token: null, name, bot: true, alive: true, conns: 0, log: [], avatar: Math.floor(Math.random() * AVATARS), color: Math.floor(Math.random() * COLORS) });
      }
      break;
    }
    case 'kick': {
      if (!lobby) return 'Only in the lobby';
      const k = P(r, a.id); if (k && k.isHost && r.mode === 'phone') return "The host can't remove themselves";
      r.players = r.players.filter(p => p.id !== a.id); break;
    }
    case 'config': {
      if (!lobby) return 'Setup can only change in the lobby';
      const cfg = a.cfg || {};
      if (cfg.code !== undefined && cfg.code !== r.code) {
        const code = str(cfg.code, 6).toUpperCase();
        if (!/^[A-Z0-9]{4,6}$/.test(code)) return 'Join code must be 4 to 6 letters or numbers';
        if (rooms.has(code)) return 'That join code is already in use';
        if (humans(r).length) return 'Change the join code before any phones join';
        rooms.delete(r.code); r.code = code; rooms.set(code, r);
      }
      r.cfg = cleanCfg(cfg, r.cfg);
      if (r.mode === 'phone') Object.assign(r.cfg, { hostPlays: true, public: false, showRoles: false });
      break;
    }
    case 'balance': {
      if (!lobby) return 'Only in the lobby';
      const m = r.cfg.roles.find(x => x.key === 'mafia'); m.count = autoMafia(Math.max(5, r.players.length)); m.on = true;
      break;
    }
    case 'start': if (!lobby) return 'Already started'; return start(r);
    case 'skip': if (r.next) runNext(r); return null;
    case 'pause': pause(r); return null;
    case 'addTime': if (r.next && !r.paused) { clearTimeout(r.timer); r.ends += 30000; r.timer = setTimeout(() => runNext(r), r.ends - Date.now()); } break;
    case 'tieOut': {
      if (r.phase !== 'hostTie') return 'Not now';
      const res = { kind: 'vote', counts: r.result ? r.result.counts : [], runoff: false, votes: r.result ? r.result.votes : null, hostPick: true };
      if (a.id && r.cands.includes(a.id)) { const next = eliminate(r, res, a.id); r.result = res; go(r, 'voteResult', T(r, 'voteResult'), next); }
      else spareAll(r);
      return null;
    }
    case 'lobby': backToLobby(r); return null;
    default: return 'Unknown action';
  }
  push(r);
  return null;
}

// ---------- views ----------
function pub(r) {
  const ph = r.phase, step = ph === 'night' ? r.steps[r.step] : null, c = r.cfg;
  return {
    code: r.code, mode: r.mode, phase: ph, day: r.day, ends: r.ends, now: Date.now(), paused: r.paused,
    step: step ? { name: step.name, ability: step.ability, n: r.step + 1, of: r.steps.length } : null,
    cfg: { name: c.name, deadTalk: c.deadTalk, allowSkip: c.allowSkip, secretVote: c.secretVote, reveal: c.reveal, tie: c.tie, hostControls: c.hostControls, endEarly: c.endEarly, fast: c.fast,
      winMafia: c.winMafia, winTown: c.winTown, surviveDays: c.surviveDays, mafiaPick: c.mafiaPick, abilityUse: c.abilityUse,
      roles: c.roles.filter(x => x.on && (x.count > 0 || (x.key === 'civilian' && c.fillCivilians))).map(x => ({ key: x.key, name: x.name, desc: x.desc, team: x.team, ability: x.ability, count: x.key === 'civilian' ? roleTotals(r).civ : x.count })) },
    players: r.players.map(p => ({
      id: p.id, name: p.name, bot: !!p.bot, alive: p.alive !== false, online: p.bot || p.conns > 0, seen: !!p.seen, avatar: p.avatar, color: p.color, isHost: !!p.isHost,
      ready: r.ready.has(p.id) || (ph === 'night' && r.night && r.night.tapped.has(p.id)) || (ph === 'decide' && !!r.decide[p.id]) || (ph === 'vote' && !!r.votes[p.id])
    })),
    morning: r.morning, report: r.report || [], result: r.result, cands: r.cands, runoff: r.runoff, winner: r.winner, winReason: r.winReason,
    voteMap: ph === 'vote' && !c.secretVote ? r.votes : null,
    roles: ph === 'end' ? Object.fromEntries(r.players.map(p => [p.id, { name: roleDef(r, p.role).name, team: p.team }])) : null
  };
}
function tvView(r) {
  const v = pub(r), ips = ONLINE ? [] : lanIPs();
  v.joinUrl = ONLINE ? `${PUBLIC_URL}/j/${r.code}` : `${base(ips[0] || 'localhost')}/j/${r.code}`;
  v.hostUrl = r.cfg.hostPlays ? `${v.joinUrl}?host=${r.hostKey}` : null;
  v.otherUrls = ips.slice(1).map(ip => `${base(ip)}/j/${r.code}`);
  v.bots = BOTS;
  v.fullCfg = r.cfg;
  v.totals = roleTotals(r);
  v.problems = r.phase === 'lobby' ? validate(r) : [];
  if (r.cfg.showRoles && !r.cfg.hostPlays && r.players[0] && r.players[0].role) v.roles = Object.fromEntries(r.players.map(p => [p.id, { name: roleDef(r, p.role).name, team: p.team }]));
  return v;
}
function phoneView(r, p) {
  const v = pub(r), d = p.role ? roleDef(r, p.role) : null;
  const me = { id: p.id, name: p.name, avatar: p.avatar, color: p.color, isHost: !!p.isHost, alive: p.alive !== false, seen: !!p.seen, used: !!p.used, log: p.log || [],
    role: d ? { key: d.key, name: d.name, desc: d.desc, team: d.team, ability: d.ability } : null, readyMe: r.ready.has(p.id) };
  if (p.team === 'mafia') me.team = r.players.filter(x => x.team === 'mafia' && x.id !== p.id).map(x => ({ id: x.id, name: x.name, alive: x.alive, avatar: x.avatar, color: x.color }));
  if (r.phase === 'night' && r.night) {
    const step = r.steps[r.step];
    me.actor = isActor(r, p, step);
    if (me.actor && step.key === '__mafia') {
      me.myPick = r.cfg.mafiaPick === 'shared' ? r.night.shared : r.night.mafia[p.id];
      if (r.cfg.mafiaPick === 'shared') me.sharedBy = r.night.sharedBy ? P(r, r.night.sharedBy).name : null;
      else me.matePicks = Object.entries(r.night.mafia).filter(([id]) => id !== p.id).map(([id, t]) => ({ name: P(r, id).name, target: t }));
    } else if (me.actor) { me.myPick = r.night.acts[p.id] || (r.night.decoy[p.id] === 'hold' ? 'hold' : null); if (step.ability === 'protect' && r.cfg.abilityUse === 'every') me.blocked = r.lastSave[p.id] || null; }
    else me.myPick = r.night.decoy[p.id] !== 'hold' && r.night.decoy[p.id] || null;
    me.myStepLater = !me.actor && p.alive && d && d.ability !== 'none' && r.steps.some(s => s.key === p.role) && !(r.cfg.abilityUse === 'once' && p.used);
  }
  if (r.phase === 'decide') me.choice = r.decide[p.id] || null;
  if (r.phase === 'vote') me.vote = r.votes[p.id] || null;
  v.me = me;
  if (r.mode === 'phone' && p.isHost) { v.fullCfg = r.cfg; v.totals = roleTotals(r); v.problems = r.phase === 'lobby' ? validate(r) : []; v.bots = BOTS; }
  if (r.mode === 'phone') v.totals = v.totals || roleTotals(r);
  return v;
}
function push(r) {
  r.touched = Date.now();
  for (const c of r.conns) {
    const p = c.pid && P(r, c.pid);
    if (c.pid && !p) { c.res.write(`data: ${JSON.stringify({ gone: true })}\n\n`); continue; }
    c.res.write(`data: ${JSON.stringify(c.pid ? phoneView(r, p) : tvView(r))}\n\n`);
  }
}

// ---------- http ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ico': 'image/x-icon' };
function send(res, code, body, type = 'application/json') { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); }
function file(res, name) {
  const f = path.join(PUB, path.normalize(name).replace(/^(\.\.[\\/])+/, ''));
  if (!f.startsWith(PUB)) return send(res, 404, 'Not found', 'text/plain');
  fs.readFile(f, (e, d) => e ? send(res, 404, 'Not found', 'text/plain') : send(res, 200, d, TYPES[path.extname(f)] || 'application/octet-stream'));
}
function body(req) {
  return new Promise(ok => { let s = '', done = false; req.on('data', c => { s += c; if (s.length > 1e5 && !done) { done = true; ok({}); req.destroy(); } }); req.on('end', () => { if (done) return; done = true; try { ok(JSON.parse(s || '{}')); } catch { ok({}); } }); req.on('error', () => { if (!done) { done = true; ok({}); } }); });
}
const roomOf = c => rooms.get(String(c || '').toUpperCase());

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  if (req.method === 'GET') {
    if (p === '/') return file(res, ONLINE ? 'app.html' : 'tv.html');
    if (p === '/tv') return file(res, 'tv.html');
    if (p === '/app' || p === '/play') return file(res, 'app.html');
    if (p === '/join') return file(res, ONLINE ? 'app.html' : 'phone.html');
    if (/^\/j\/[A-Za-z0-9]{4,6}$/.test(p)) { const r = roomOf(p.slice(3)); return file(res, r && r.mode === 'tv' ? 'phone.html' : 'app.html'); }
    if (p === '/api/exists') {
      const r = roomOf(u.searchParams.get('code')), t = u.searchParams.get('token');
      return send(res, 200, { exists: !!r, player: !!(r && t && r.players.some(x => x.token === t)) });
    }
    if (p === '/api/info') {
      const home = ONLINE ? PUBLIC_URL.replace(/^https?:\/\//, '') : base(lanIPs()[0] || 'localhost').replace('http://', '');
      return send(res, 200, { tv: home, join: home + '/join', app: 'nightfalls', online: ONLINE, unlock: UNLOCK.size > 0, bots: BOTS });
    }
    if (p === '/api/rooms') return send(res, 200, ONLINE ? [] : [...rooms.values()].filter(r => r.mode === 'tv' && r.cfg.public && (r.phase === 'lobby' || r.cfg.lateJoin) && r.phase !== 'end')
      .map(r => ({ code: r.code, name: r.cfg.name, players: r.players.length, max: r.cfg.maxPlayers, started: r.phase !== 'lobby' })));
    if (p === '/events') {
      const r = roomOf(u.searchParams.get('code'));
      if (!r) return send(res, 404, { error: 'Room not found' });
      let conn;
      if (u.searchParams.get('hostKey') === r.hostKey) conn = { res, pid: null };
      else {
        const pl = r.players.find(x => x.token && x.token === u.searchParams.get('token'));
        if (!pl) return send(res, 404, { error: 'Player not found' });
        conn = { res, pid: pl.id }; pl.conns++; pl.lastSeen = Date.now();
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 1500\n\n');
      r.conns.add(conn); push(r);
      const beat = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => { clearInterval(beat); r.conns.delete(conn); const pl = conn.pid && P(r, conn.pid); if (pl) { pl.conns = Math.max(0, pl.conns - 1); pl.lastSeen = Date.now(); } push(r); });
      return;
    }
    return file(res, p.slice(1));
  }
  if (req.method === 'POST') {
    const b = await body(req);
    const ip = ipOf(req);
    if (p === '/api/unlock') {
      if (limited('unlock:' + ip, 15, 3600e3)) return send(res, 429, { error: 'Too many tries. Wait a while and try again.' });
      return unlockOk(b.unlock) ? send(res, 200, { ok: true }) : send(res, 403, { error: 'That unlock code is not right. Check your purchase receipt.' });
    }
    if (p === '/api/room') {
      if (!unlockOk(b.unlock)) { limited('unlock:' + ip, 15, 3600e3); return send(res, 403, { error: 'That unlock code is not right. Check your purchase receipt.', needUnlock: true }); }
      if (limited('room:' + ip, 30, 3600e3)) return send(res, 429, { error: 'Too many new rooms from this network. Try again later.' });
      if (rooms.size >= MAX_ROOMS) return send(res, 503, { error: 'The game is very busy right now. Try again in a few minutes.' });
      if (b.mode === 'phone') {
        const name = str(b.name, 14);
        if (!name) return send(res, 400, { error: 'Type your name' });
        const r = newRoom('phone');
        const pl = { id: newToken(), token: newToken(), name, bot: false, alive: true, conns: 0, log: [], isHost: true, lastSeen: Date.now(),
          avatar: int(b.avatar, 0, AVATARS - 1, 0), color: int(b.color, 0, COLORS - 1, 0) };
        r.players.push(pl);
        return send(res, 200, { code: r.code, token: pl.token });
      }
      const r = newRoom('tv'); return send(res, 200, { code: r.code, hostKey: r.hostKey });
    }
    const r = roomOf(b.code);
    if (!r) return send(res, 404, { error: 'Room not found. Check the code and try again.' });
    if (p === '/api/join') {
      if (limited('join:' + ip, 60, 600e3)) return send(res, 429, { error: 'Too many tries. Wait a minute.' });
      const name = str(b.name, 14);
      if (!name) return send(res, 400, { error: 'Type your name' });
      const started = r.phase !== 'lobby';
      if (started && (!r.cfg.lateJoin || r.phase === 'end')) return send(res, 400, { error: 'This room is locked because the game has started. Join the next game.' });
      if (r.players.length >= r.cfg.maxPlayers) return send(res, 400, { error: `Room is full (${r.cfg.maxPlayers} players)` });
      if (r.players.some(x => x.name.toLowerCase() === name.toLowerCase())) return send(res, 400, { error: 'That name is taken' });
      const pl = { id: newToken(), token: newToken(), name, bot: false, alive: true, conns: 0, log: [], lastSeen: Date.now(),
        avatar: int(b.avatar, 0, AVATARS - 1, 0), color: int(b.color, 0, COLORS - 1, 0), isHost: !!(r.cfg.hostPlays && b.hostKey && b.hostKey === r.hostKey) };
      if (started) Object.assign(pl, { role: 'civilian', team: 'town', seen: true, used: false });
      r.players.push(pl); push(r);
      return send(res, 200, { token: pl.token, late: started });
    }
    if (p === '/api/act') {
      const pl = r.players.find(x => x.token && x.token === b.token);
      const err = act(r, pl, b);
      return send(res, err ? 400 : 200, err ? { error: err } : { ok: true });
    }
    if (p === '/api/host') {
      const phoneHost = r.players.find(x => x.isHost && x.token && x.token === b.token);
      if (b.hostKey !== r.hostKey && !phoneHost) return send(res, 403, { error: 'Not the host' });
      if (phoneHost && r.mode === 'tv' && !['skip', 'pause', 'addTime', 'tieOut'].includes(b.type)) return send(res, 403, { error: 'Use the TV for that' });
      if (['skip', 'pause', 'addTime'].includes(b.type) && !r.cfg.hostControls && !r.cfg.fast) return send(res, 400, { error: 'Host pause and skip are turned off for this game' });
      const out = host(r, b);
      if (out && out.problems) return send(res, 400, { error: 'Setup problem', problems: out.problems });
      return send(res, out ? 400 : 200, out ? { error: out } : { ok: true, code: r.code });
    }
  }
  send(res, 404, { error: 'Not found' });
});

setInterval(() => { for (const [c, r] of rooms) if (Date.now() - r.touched > 6 * 3600e3 && !r.conns.size) { clearTimeout(r.timer); rooms.delete(c); } }, 600e3);
setInterval(() => {   // phone rooms: if the host's phone has been gone 60 s, hand hosting to someone who is still here
  for (const r of rooms.values()) {
    if (r.mode !== 'phone') continue;
    const h = r.players.find(p => p.isHost);
    if (h && (h.conns > 0 || Date.now() - (h.lastSeen || 0) < 60e3)) continue;
    const next = r.players.find(p => !p.bot && p.conns > 0 && p !== h);
    if (!next) continue;
    if (h) h.isHost = false;
    next.isHost = true; push(r);
  }
  for (const [k, list] of hits) if (!list.some(t => Date.now() - t < 3600e3)) hits.delete(k);
}, 15e3);

const openTV = () => { if (process.argv.includes('--open') && process.platform === 'win32') require('child_process').exec(`start "" "${base('localhost')}/tv"`); };
const seenIPs = new Set();
server.on('request', req => {   // log each new device once, to help with connection problems
  const a = (req.socket.remoteAddress || '').replace('::ffff:', '');
  if (a && a !== '127.0.0.1' && a !== '::1' && !seenIPs.has(a)) { seenIPs.add(a); console.log(`  Device connected: ${a}  (${req.url})`); }
});
server.on('listening', () => {
  if (ONLINE) { console.log(`Night Falls online at ${PUBLIC_URL} (port ${PORT}). Unlock codes: ${UNLOCK.size}. Bots: ${BOTS ? 'on' : 'off'}.`); return; }
  const ip = lanIPs()[0];
  // Also answer on 3737 so older links (...:3737) keep working.
  if (PORT === 80) { const alt = http.createServer((q, s) => server.emit('request', q, s)); alt.on('error', () => {}); alt.listen(3737, '0.0.0.0'); }
  console.log('\n  NIGHT FALLS prototype is running.\n');
  if (ip) {
    console.log(`  On the TV's web browser, type:   ${base(ip).replace('http://', '')}`);
    console.log(`  Phones (same Wi-Fi):             ${base(ip).replace('http://', '')}/join   or scan the QR on the TV`);
  }
  console.log(`  On this PC:                      ${base('localhost')}/tv`);
  console.log(`  Phones only, no TV (app):        ${ip ? base(ip).replace('http://', '') : base('localhost')}/app`);
  console.log('\n  Keep this window open while you play. Close it to stop the game.\n');
  openTV();
});
server.on('error', async e => {
  if (e.code === 'EADDRINUSE' || e.code === 'EACCES') {
    try {   // already running?
      const j = await (await fetch(`${base('localhost')}/api/info`)).json();
      if (j.app === 'nightfalls') { console.log(`\n  Night Falls is already running. On the TV type: ${j.tv}\n`); openTV(); return; }
    } catch {}
    if (PORT === 80 && !process.env.PORT) { PORT = 3737; return server.listen(PORT, '0.0.0.0'); }
    console.log(`\n  Port ${PORT} is busy. Close the other program or run with a different PORT.\n`);
  } else console.log(e);
});
server.listen(PORT, '0.0.0.0');
