'use strict';
/* =========================================================
   Tier Potes — tier list multijoueur entre potes
   ========================================================= */

/* ---------- utils ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id' + Math.random().toString(36).slice(2) + Date.now().toString(36));
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const vibrate = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };
const hash = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
const MEDALS = ['🥇', '🥈', '🥉'];
let toastT;
function toast(msg) {
  const el = $('#toast'); if (!el) return;
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2400);
}
function boom(big) {
  if (!window.confetti) return;
  const c = window.confetti;
  c({ particleCount: big ? 160 : 110, spread: 80, origin: { y: 0.35 }, colors: ['#ff5470', '#ff9f43', '#ffd43b', '#69db7c', '#7c5cff', '#ff4fa3'] });
  setTimeout(() => c({ particleCount: 60, angle: 60, spread: 60, origin: { x: 0, y: 0.6 } }), 250);
  setTimeout(() => c({ particleCount: 60, angle: 120, spread: 60, origin: { x: 1, y: 0.6 } }), 400);
}

const THEMES = window.TIER_THEMES || [];
const THEME = Object.fromEntries(THEMES.map((t) => [t.id, t]));
const BANK = window.TIER_QUESTIONS || [];
const Q_PREFIX = 'Qui est le plus susceptible de ';

/* ---------- backend ---------- */
const CFG = window.TIER_CONFIG || {};
const params = new URLSearchParams(location.search);
const MOCK = params.has('mock') || !CFG.supabaseUrl || !CFG.supabaseKey || !window.supabase;

function makeSupabaseApi() {
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: false } });
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  const nowIso = () => new Date().toISOString();
  return {
    async listGroups() { return ok(await sb.from('groups').select('id,name,updated_at').order('updated_at', { ascending: false }).limit(50)); },
    async getGroup(id) { return ok(await sb.from('groups').select('*').eq('id', id).maybeSingle()); },
    async saveGroup(g) { return ok(await sb.from('groups').upsert({ id: g.id, name: g.name, people: g.people, updated_at: nowIso() }).select('id').single()); },
    async createRoom(r) { return ok(await sb.from('rooms').insert(r).select('code').single()); },
    async getRoom(code) { return ok(await sb.from('rooms').select('*').eq('code', code).maybeSingle()); },
    async updateRoom(code, patch) { return ok(await sb.from('rooms').update({ ...patch, updated_at: nowIso() }).eq('code', code)); },
    async upsertPlayer(p) { return ok(await sb.from('players').upsert(p, { onConflict: 'room_code,id' })); },
    async listPlayers(code) { return ok(await sb.from('players').select('*').eq('room_code', code).order('joined_at')); },
    async addQuestion(q) { return ok(await sb.from('questions').insert(q)); },
    async listQuestions(code) { return ok(await sb.from('questions').select('*').eq('room_code', code).order('created_at')); },
    async upsertVote(v) { return ok(await sb.from('votes').upsert(v, { onConflict: 'room_code,round,player_id' })); },
    async listVotes(code, round) { return ok(await sb.from('votes').select('*').eq('room_code', code).eq('round', round)); },
    subscribe(code, cb) {
      const ch = sb.channel('room-' + code + '-' + Math.random().toString(36).slice(2, 7));
      ['rooms', 'players', 'votes', 'questions'].forEach((t) =>
        ch.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: (t === 'rooms' ? 'code' : 'room_code') + '=eq.' + code }, cb));
      ch.subscribe();
      return () => sb.removeChannel(ch);
    },
  };
}

function makeMockApi() {
  const K = 'tl_mockdb';
  const listeners = new Set();
  let bc; try { bc = new BroadcastChannel('tl_mock'); bc.onmessage = () => listeners.forEach((f) => f()); } catch {}
  const load = () => store.get(K, { groups: {}, rooms: {}, players: [], questions: [], votes: [] });
  const save = (db) => { store.set(K, db); bc && bc.postMessage(1); setTimeout(() => listeners.forEach((f) => f()), 0); };
  const now = () => new Date().toISOString();
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  return {
    async listGroups() { return Object.values(load().groups).map(({ id, name, updated_at }) => ({ id, name, updated_at })).sort((a, b) => b.updated_at.localeCompare(a.updated_at)); },
    async getGroup(id) { return clone(load().groups[id] || null); },
    async saveGroup(g) { const db = load(); db.groups[g.id] = { id: g.id, name: g.name, people: g.people, updated_at: now() }; save(db); return { id: g.id }; },
    async createRoom(r) { const db = load(); if (db.rooms[r.code]) throw new Error('exists'); db.rooms[r.code] = { ...r, created_at: now() }; save(db); return { code: r.code }; },
    async getRoom(code) { return clone(load().rooms[code] || null); },
    async updateRoom(code, patch) { const db = load(); db.rooms[code] = { ...db.rooms[code], ...patch }; save(db); },
    async upsertPlayer(p) { const db = load(); const i = db.players.findIndex((x) => x.room_code === p.room_code && x.id === p.id); if (i >= 0) db.players[i] = { ...db.players[i], ...p }; else db.players.push({ ...p, joined_at: now() }); save(db); },
    async listPlayers(code) { return clone(load().players.filter((p) => p.room_code === code)); },
    async addQuestion(q) { const db = load(); db.questions.push({ id: uid(), ...q, created_at: now() }); save(db); },
    async listQuestions(code) { return clone(load().questions.filter((q) => q.room_code === code)); },
    async upsertVote(v) { const db = load(); const i = db.votes.findIndex((x) => x.room_code === v.room_code && x.round === v.round && x.player_id === v.player_id); if (i >= 0) db.votes[i] = { ...db.votes[i], ...v }; else db.votes.push({ ...v, created_at: now() }); save(db); },
    async listVotes(code, round) { return clone(load().votes.filter((v) => v.room_code === code && v.round === round)); },
    subscribe(code, cb) {
      listeners.add(cb);
      const f = (e) => { if (e.key === K) cb(); };
      addEventListener('storage', f);
      return () => { listeners.delete(cb); removeEventListener('storage', f); };
    },
  };
}

const api = MOCK ? makeMockApi() : makeSupabaseApi();

/* ---------- state ---------- */
const app = $('#app');
const ME_KEY = 'tl_me' + (MOCK && params.get('as') ? ':' + params.get('as') : ''); // ?as=x : plusieurs joueurs sur un appareil (démo)
const me = store.get(ME_KEY, null) || { id: uid(), name: '' };
store.set(ME_KEY, me);

const S = {
  view: 'home', bump: 0, code: null, room: null, players: [], votes: [], questions: [], group: null,
  groups: null, editGroup: null, afterSave: null,
  createOpts: { groupId: store.get('tl_lastGroup', null), rounds: 10, timer: 30, themes: THEMES.map((t) => t.id), selfVote: true, double: true },
  sel: [], selKey: null, dbl: false, editing: false,
  mountedKey: null, animDone: {}, unsub: null, poll: null, resolving: false, leaveArm: 0,
};

const st = () => (S.room && S.room.state) || {};
const isHost = () => !!S.room && S.room.host_id === me.id;
const people = () => (S.group && S.group.people) || [];
const personById = (id) => people().find((p) => p.id === id);
const P = (id) => personById(id) || { name: '?' };
const myPlayer = () => S.players.find((p) => p.id === me.id);
const playerById = (id) => S.players.find((p) => p.id === id);
function playerView(pl) { const p = pl && pl.person_id ? personById(pl.person_id) : null; return { name: (p && p.name) || (pl && pl.name) || '?', photo: (p && p.photo) || null }; }
const gameKey = () => (st().gid || 'g') + ':';

/* ---------- rendering helpers ---------- */
function safePhoto(u) { return typeof u === 'string' && (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(u) || /^https:\/\/[^"'<>\s]+$/.test(u)) ? u : null; }
function face(x, cls = '') {
  const ph = safePhoto(x && x.photo);
  const n = String((x && x.name) || '?').trim();
  const ini = esc(n.split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase() || '?');
  return ph ? `<span class="face ${cls}"><img src="${esc(ph)}" alt=""></span>` : `<span class="face ${cls}" style="--h:${hash(n) % 360}">${ini}</span>`;
}
function roomTop() {
  const sc = (st().scores || {})[me.id] || 0;
  return `<header class="top room"><button class="icon" data-act="leave" aria-label="Quitter">✕</button>
    <span class="codepill">#${esc(S.code)}${isHost() ? ' · 👑 hôte' : ''}</span>
    <span class="scorepill">⭐ ${sc}</span></header>`;
}
function tierize(ranking, pts) {
  const n = ranking.length; const order = ['S', 'A', 'B', 'C'];
  const qS = Math.max(1, Math.round(n * 0.17)), qA = Math.round(n * 0.25), qB = Math.round(n * 0.25);
  const tiers = { S: [], A: [], B: [], C: [] };
  let prevPts = null, prevTier = 'S';
  ranking.forEach((id, i) => {
    const v = pts[id] || 0; let t;
    if (v <= 0) t = 'C';
    else if (prevPts !== null && v === prevPts) t = prevTier;
    else {
      t = i < qS ? 'S' : i < qS + qA ? 'A' : i < qS + qA + qB ? 'B' : 'C';
      if (order.indexOf(t) < order.indexOf(prevTier)) t = prevTier;
    }
    tiers[t].push(id); prevPts = v; prevTier = t;
  });
  return tiers;
}
function tierHTML(t, pts) {
  return `<div class="tiers">${['S', 'A', 'B', 'C'].map((k, ri) => `<div class="tier" style="--i:${3 - ri}"><div class="tlabel t${k}">${k}</div><div class="tfaces">${(t[k] || []).map((id) => {
    const p = P(id);
    return `<span class="tf">${face(p, 'md')}<small>${esc(p.name)}</small>${pts ? `<i>${pts[id] || 0}</i>` : ''}</span>`;
  }).join('')}</div></div>`).join('')}</div>`;
}
function boardHTML(scores, prev, rp) {
  scores = scores || {};
  const ids = S.players.map((p) => p.id);
  const rankOf = (sc) => Object.fromEntries(ids.slice().sort((a, b) => (sc[b] || 0) - (sc[a] || 0)).map((id, i) => [id, i]));
  const now = rankOf(scores), before = prev ? rankOf(prev) : now;
  const streaks = st().streaks || {};
  return `<ol class="board">${ids.slice().sort((a, b) => now[a] - now[b]).map((id, i) => {
    const pv = playerView(playerById(id)); const d = before[id] - now[id]; const gain = rp && rp[id] ? rp[id].total : 0;
    return `<li class="${id === me.id ? 'me' : ''}"><span class="pos">${i < 3 ? MEDALS[i] : i + 1}</span>${face(pv, 'sm')}
      <span class="bn">${esc(pv.name)}${streaks[id] >= 2 ? ` <span class="fire">🔥${streaks[id]}</span>` : ''}</span>
      ${d > 0 ? `<span class="up">▲${d}</span>` : d < 0 ? `<span class="down">▼${-d}</span>` : ''}
      ${gain ? `<span class="gain">+${gain}</span>` : ''}<b>${scores[id] || 0}</b></li>`;
  }).join('')}</ol>`;
}
function timerHTML() { return `<div class="timerrow"><div class="timer" id="timer"><div class="fill" id="tFill"></div></div><span id="tSecs" class="secs"></span></div>`; }
const chip = (k, v, label, on) => `<button class="chip ${on ? 'on' : ''}" data-act="opt" data-k="${k}" data-v="${esc(v)}">${label}</button>`;

/* ---------- screens ---------- */
const SCREENS = {
  loading: { html: () => `<main class="screen center-screen"><div class="spinner"></div><p class="muted">Connexion à la partie…</p></main>` },

  home: {
    html() {
      const last = store.get('tl_room', null);
      return `<main class="screen home">
        <div class="hero">
          <div class="logo-tiers"><b class="tS">S</b><b class="tA">A</b><b class="tB">B</b><b class="tC">C</b></div>
          <h1>Tier Potes</h1>
          <p class="tag">Classez vos potes. Sans pitié.</p>
        </div>
        ${last ? `<button class="btn resume" data-act="resume">↩️ Reprendre la partie <b>#${esc(last)}</b></button>` : ''}
        <button class="btn primary big" data-act="newGame">🎮 Créer une partie</button>
        <form class="joinrow" data-form="join">
          <input id="joinCode" maxlength="4" placeholder="CODE" autocomplete="off" autocapitalize="characters" spellcheck="false">
          <button class="btn" type="submit">Rejoindre</button>
        </form>
        <button class="btn ghost" data-act="groups">👥 Gérer les groupes &amp; photos</button>
        <details class="howto"><summary>📖 Les règles du jeu</summary>
          <ol>
            <li>Chaque manche, une question tombe : <i>« Qui est le plus susceptible de… »</i></li>
            <li>Chacun choisit son <b>top 3</b> en secret : 🥇 3 pts · 🥈 2 pts · 🥉 1 pt.</li>
            <li>Les points reçus classent les potes en tiers <b class="cS">S</b> <b class="cA">A</b> <b class="cB">B</b> <b class="cC">C</b>.</li>
            <li>Toi, tu marques en <b>devinant le groupe</b> :<br>🎯 ton 🥇 = n°1 du groupe : +3<br>🏅 chaque pote de ton top sur le podium : +1<br>🏇 tiercé dans l'ordre : +5</li>
            <li>🎲 <b>Double ou rien</b> : ×2 si ton 🥇 est le bon… sinon 0.</li>
            <li>⚡ Le plus rapide : +1 · 🔥 Série de bons n°1 : bonus qui grimpe.</li>
            <li>Fin de partie : tier list officielle + badges 🎖️</li>
          </ol>
        </details>
        <p class="install">📲 Installe l'app : <b>Partager → Sur l'écran d'accueil</b></p>
        ${MOCK ? '<p class="demo">⚠️ Mode démo : les parties restent sur cet appareil.</p>' : ''}
      </main>`;
    },
  },

  groups: {
    html: () => `<main class="screen"><header class="top"><button class="icon" data-act="home">‹</button><h2>Groupes</h2><span></span></header>
      <div id="groupList" class="list"><p class="muted">Chargement…</p></div>
      <button class="btn primary" data-act="newGroup">＋ Nouveau groupe</button></main>`,
    async mount() {
      try { S.groups = await api.listGroups(); } catch (e) { console.error(e); S.groups = []; toast('Erreur de chargement'); }
      const el = $('#groupList'); if (!el) return;
      el.innerHTML = S.groups.length
        ? S.groups.map((g) => `<button class="row" data-act="editGroup" data-id="${esc(g.id)}"><span>👥 ${esc(g.name)}</span><span class="muted">Modifier ›</span></button>`).join('')
        : '<p class="muted">Aucun groupe pour l\'instant. Crée le tien avec les photos de tes potes 📸</p>';
    },
  },

  editGroup: {
    html() {
      const g = S.editGroup;
      return `<main class="screen">
        <header class="top"><button class="icon" data-act="${S.afterSave === 'create' ? 'newGame' : 'groups'}">‹</button><h2>${g.isNew ? 'Nouveau groupe' : 'Modifier le groupe'}</h2><span></span></header>
        <label class="field"><span>Nom du groupe</span><input id="gName" value="${esc(g.name)}" maxlength="40" placeholder="Les potes"></label>
        <p class="muted">${g.people.length} personne${g.people.length > 1 ? 's' : ''} · tape une bulle 📷 pour mettre la photo</p>
        <div class="people-edit">
          ${g.people.map((p, i) => `<div class="pe">
            <label class="pe-photo">${face(p, 'lg')}<input type="file" accept="image/*" data-photo="${i}" hidden><span class="cam">📷</span></label>
            <input class="pe-name" data-name="${i}" value="${esc(p.name)}" maxlength="24" placeholder="Prénom">
            <button class="pe-del" data-act="delPerson" data-i="${i}" aria-label="Retirer">✕</button></div>`).join('')}
          <button class="pe add" data-act="addPerson"><span class="face lg plus">＋</span><span>Ajouter</span></button>
        </div>
        <div class="dock"><button class="btn primary" data-act="saveGroup">💾 Enregistrer le groupe</button></div></main>`;
    },
  },

  create: {
    html() {
      const o = S.createOpts;
      return `<main class="screen">
        <header class="top"><button class="icon" data-act="home">‹</button><h2>Nouvelle partie</h2><span></span></header>
        <section class="card"><h3>👥 Le groupe à classer</h3><div id="grpPick" class="chips"><span class="muted">Chargement…</span></div>
          <button class="link" data-act="newGroupFromCreate">＋ Créer un groupe</button></section>
        <section class="card"><h3>🔁 Nombre de manches</h3><div class="chips">${[5, 8, 10, 15].map((n) => chip('rounds', n, n, o.rounds === n)).join('')}</div></section>
        <section class="card"><h3>⏱️ Temps pour voter</h3><div class="chips">${[20, 30, 45, 60].map((n) => chip('timer', n, n + ' s', o.timer === n)).join('')}</div></section>
        <section class="card"><h3>🎨 Thèmes des questions</h3><div class="chips">${THEMES.map((t) => chip('themes', t.id, t.e + ' ' + t.name, o.themes.includes(t.id))).join('')}</div>
          <p class="muted small">+ les questions secrètes écrites par les joueurs 🤫</p></section>
        <section class="card"><h3>⚙️ Règles</h3>
          <label class="switch"><input type="checkbox" data-opt="double" ${o.double ? 'checked' : ''}><span>🎲 Double ou rien</span></label>
          <label class="switch"><input type="checkbox" data-opt="selfVote" ${o.selfVote ? 'checked' : ''}><span>🙋 Voter pour soi-même autorisé</span></label>
        </section>
        <div class="dock"><button class="btn primary big" data-act="createRoom">🚀 Créer la partie</button></div></main>`;
    },
    async mount() {
      try { S.groups = await api.listGroups(); } catch (e) { console.error(e); S.groups = []; }
      const o = S.createOpts;
      if (!S.groups.some((g) => g.id === o.groupId)) o.groupId = S.groups[0] ? S.groups[0].id : null;
      const el = $('#grpPick'); if (!el) return;
      el.innerHTML = S.groups.length ? S.groups.map((g) => chip('groupId', g.id, '👥 ' + esc(g.name), o.groupId === g.id)).join('') : '<span class="muted">Crée d\'abord un groupe avec tes potes 👇</span>';
    },
  },

  identity: {
    html() {
      const taken = new Set(S.players.map((p) => p.person_id).filter(Boolean));
      return `<main class="screen">
        <header class="top"><button class="icon" data-act="leave">‹</button><h2>Qui es-tu ?</h2><span class="codepill">#${esc(S.code)}</span></header>
        <p class="muted center">Tape ta tête 👇</p>
        <div class="grid">${people().map((p) => `<button class="pcard ${taken.has(p.id) ? 'taken' : ''}" data-act="iam" data-id="${esc(p.id)}" ${taken.has(p.id) ? 'disabled' : ''}>${face(p, 'lg')}<span class="pname">${esc(p.name)}</span></button>`).join('')}</div>
        <form class="joinrow" data-form="iamOther"><input id="otherName" maxlength="20" placeholder="Pas dans la liste ? Ton prénom" value="${esc(me.name || '')}"><button class="btn" type="submit">OK</button></form>
      </main>`;
    },
  },

  lobby: {
    html() {
      const set = st().settings || {};
      return `<main class="screen lobby">${roomTop()}
        <section class="codebox"><p class="muted">Code de la partie</p><div class="bigcode">${esc(S.code)}</div>
          <button class="btn small" data-act="share">🔗 Inviter les potes</button></section>
        <section class="card"><h3>🙋 Joueurs <span id="pCount" class="count"></span></h3><div id="pList" class="faces-row"></div></section>
        <section class="card"><h3>🤫 Tes questions secrètes</h3>
          <p class="muted small">Propose 2-3 questions. Elles seront mélangées aux autres, personne ne saura que c'est toi.</p>
          <form class="qform" data-form="addQ"><textarea id="qText" maxlength="140" rows="2">${esc(Q_PREFIX)}</textarea><button class="btn" type="submit">Ajouter</button></form>
          <p id="qCount" class="muted small"></p></section>
        <section class="card"><h3>⚙️ La partie</h3><p class="small">${set.rounds} manches · ${set.timer} s par vote · ${(set.themes || []).map((t) => (THEME[t] || {}).e || '').join(' ')}${set.double ? ' · 🎲 Double ou rien' : ''}${set.selfVote ? '' : ' · 🚫 vote pour soi'}</p></section>
        <div class="dock" id="lobbyDock"></div></main>`;
    },
    update() {
      const pl = $('#pList'); if (!pl) return;
      pl.innerHTML = S.players.map((p) => { const v = playerView(p); return `<span class="fr">${face(v, 'md')}<small>${esc(v.name)}${p.id === S.room.host_id ? ' 👑' : ''}</small></span>`; }).join('');
      $('#pCount').textContent = S.players.length;
      const mine = S.questions.filter((q) => q.author_id === me.id).length;
      $('#qCount').textContent = `Tu en as proposé ${mine} · ${S.questions.length} au total dans le chapeau 🎩`;
      $('#lobbyDock').innerHTML = isHost()
        ? `<button class="btn primary big" data-act="start">🚀 Lancer la partie (${S.players.length} joueur${S.players.length > 1 ? 's' : ''})</button>`
        : `<div class="waitnote">⏳ En attente du lancement par l'hôte…</div>`;
    },
  },

  vote: {
    html() {
      const s = st(); ensureSel();
      const myPid = (myPlayer() || {}).person_id;
      const q = s.question || {};
      const th = THEME[q.theme];
      return `<main class="screen vote">${roomTop()}
        <div class="roundinfo"><span class="rpill">Manche ${s.round}/${s.total}</span>${q.src === 'player' ? '<span class="tag">🤫 Question d\'un joueur</span>' : th ? `<span class="tag">${th.e} ${th.name}</span>` : ''}</div>
        ${timerHTML()}
        <h2 class="question">${esc(q.text)}</h2>
        <p class="muted small center">Tape ton top 3 dans l'ordre 👇</p>
        <div class="grid">${people().map((p) => { const self = !s.settings.selfVote && p.id === myPid; return `<button class="pcard" data-act="pick" data-id="${esc(p.id)}" ${self ? 'disabled' : ''}>${face(p, 'lg')}<span class="pname">${esc(p.name)}</span><span class="rank"></span></button>`; }).join('')}</div>
        <div class="dock vote-dock">
          <div class="slots" id="slots"></div>
          ${s.settings.double ? `<button class="dbl" id="dblBtn" data-act="dbl"><span>🎲 Double ou rien</span><small>×2 si ton 🥇 est le n°1 du groupe, sinon 0</small></button>` : ''}
          <button class="btn primary" id="sendVote" data-act="sendVote">Valider mon top 3</button>
        </div></main>`;
    },
    update() {
      const need = Math.min(3, people().length);
      document.querySelectorAll('.vote .pcard').forEach((el) => {
        const i = S.sel.indexOf(el.dataset.id);
        el.classList.toggle('sel', i >= 0);
        el.querySelector('.rank').textContent = i >= 0 ? MEDALS[i] : '';
      });
      const slots = $('#slots');
      if (slots) slots.innerHTML = [0, 1, 2].slice(0, need).map((i) => { const id = S.sel[i]; return `<div class="slot ${id ? 'full' : ''}">${MEDALS[i]}${id ? face(P(id), 'sm') + `<small>${esc(P(id).name)}</small>` : '<small>—</small>'}</div>`; }).join('');
      const db = $('#dblBtn'); if (db) db.classList.toggle('on', S.dbl);
      const b = $('#sendVote'); if (b) { const exp = Date.now() > st().deadline; b.disabled = S.sel.length < need || exp; b.textContent = exp ? '⏰ Trop tard pour cette manche' : S.sel.length < need ? `Choisis encore ${need - S.sel.length}` : (S.editing ? '✅ Mettre à jour mon vote' : '✅ Valider mon top 3'); }
    },
  },

  waiting: {
    html() {
      const s = st(); const v = S.votes.find((x) => x.player_id === me.id) || {};
      return `<main class="screen waiting">${roomTop()}
        <div class="roundinfo"><span class="rpill">Manche ${s.round}/${s.total}</span></div>
        ${timerHTML()}
        <h2 class="question small">${esc((s.question || {}).text)}</h2>
        <section class="sent"><div class="big-emoji">🗳️</div><h3>Vote envoyé !</h3>
          <div class="mypicks">${(v.picks || []).map((id, i) => `<div class="mp">${MEDALS[i]} ${face(P(id), 'sm')}<span>${esc(P(id).name)}</span></div>`).join('')}</div>
          ${v.dbl ? '<p class="tag hot">🎲 Double ou rien activé — ça passe ou ça casse</p>' : ''}
          <button class="btn ghost small" data-act="editVote">✏️ Modifier mon vote</button></section>
        <section class="card"><h3>Qui a voté ? <span id="vCount" class="count"></span></h3><div id="voters" class="faces-row"></div></section>
        <div id="takeover"></div></main>`;
    },
    update() {
      const el = $('#voters'); if (!el) return;
      const voted = new Set(S.votes.map((v) => v.player_id));
      el.innerHTML = S.players.map((p) => { const pv = playerView(p); const ok = voted.has(p.id); return `<span class="fr ${ok ? 'ok' : 'wait'}">${face(pv, 'md')}<small>${ok ? '✅' : '⏳'} ${esc(pv.name)}</small></span>`; }).join('');
      $('#vCount').textContent = `${S.players.filter((p) => voted.has(p.id)).length}/${S.players.length}`;
      updateTakeover();
    },
  },

  reveal: {
    html() {
      const s = st(), L = s.last; const pod = L.podium || [];
      const col = (rank, cls, delay) => {
        const id = pod[rank - 1]; if (!id) return `<div class="pod ${cls}"></div>`;
        return `<div class="pod ${cls}" style="--d:${delay}s"><div class="pod-face">${face(P(id), rank === 1 ? 'xl' : 'lg')}</div><div class="pod-name">${esc(P(id).name)}</div><div class="pod-pts">${L.pts[id]} pts</div><div class="pod-block">${MEDALS[rank - 1]}</div></div>`;
      };
      const mine = L.players[me.id];
      return `<main class="screen reveal" id="animRoot">${roomTop()}
        <p class="kicker">Manche ${L.round}/${s.total} · ${L.voters} vote${L.voters > 1 ? 's' : ''}</p>
        <h2 class="question small">${esc(L.question.text)}</h2>
        ${L.voters ? `<div class="drum seq" style="--d:0s">🥁</div><div class="podium">${col(2, 'p2', 1.7)}${col(1, 'p1', 3.2)}${col(3, 'p3', 0.6)}</div>` : '<p class="muted center">Personne n\'a voté 😴</p>'}
        <section class="card seq" style="--d:4.4s"><h3>📊 La tier list de la manche</h3>${tierHTML(L.tiers, L.pts)}</section>
        ${mine ? `<section class="card seq mine" style="--d:5.2s"><h3>Tes points <span class="plus ${mine.total > 0 ? 'pos' : ''}">+${mine.total}</span></h3>
          <ul class="breakdown">${mine.b.length ? mine.b.map(([l, v]) => `<li><span>${esc(l)}</span><b class="${v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${v}</b></li>`).join('') : '<li><span>Raté cette fois… 🫠</span><b>0</b></li>'}</ul></section>` : ''}
        <section class="card seq" style="--d:6s"><h3>🏆 Classement des joueurs</h3>${boardHTML(s.scores, L.prevScores, L.players)}</section>
        <div class="dock" id="revealDock"></div>
        <button class="skip" data-act="skipAnim" aria-label="Passer l'animation">⏩</button></main>`;
    },
    mount() {
      const k = gameKey() + 'r' + st().last.round;
      if (S.animDone[k]) { $('#animRoot').classList.add('instant'); return; }
      S.animDone[k] = true; vibrate([20, 40, 20]);
      if (st().last.voters) S.fxT = setTimeout(() => { boom(); vibrate(120); }, 3400);
    },
    update() {
      const d = $('#revealDock'); if (!d) return;
      const s = st(); const last = s.round >= s.total;
      d.innerHTML = isHost()
        ? `<button class="btn primary big" data-act="next">${last ? '🏁 Voir le résultat final' : '▶️ Manche suivante'}</button>`
        : `<div class="waitnote">⏳ L'hôte lance la suite…</div>${takeoverBtn(60000)}`;
    },
  },

  end: {
    html() {
      const s = st(); const pt = s.personTotals || {};
      const ranking = people().map((p) => p.id).sort((a, b) => (pt[b] || 0) - (pt[a] || 0));
      const tiers = tierize(ranking, pt);
      const ids = S.players.map((p) => p.id).sort((a, b) => ((s.scores || {})[b] || 0) - ((s.scores || {})[a] || 0));
      const champ = playerView(playerById(ids[0]));
      return `<main class="screen end" id="animRoot">${roomTop()}
        <div class="champ seq" style="--d:.2s"><div class="crown">👑</div>${face(champ, 'xl')}<h2>${esc(champ.name)}</h2><p>remporte la partie avec <b>${(s.scores || {})[ids[0]] || 0} pts</b></p></div>
        <section class="card seq" style="--d:1.2s"><h3>🏆 Classement final</h3>${boardHTML(s.scores)}</section>
        <section class="card seq" style="--d:2s"><h3>📜 La tier list officielle</h3><p class="muted small">Cumul des points reçus sur toutes les manches</p>${tierHTML(tiers, pt)}</section>
        <section class="card seq" style="--d:2.8s"><h3>🎖️ Les badges</h3><div class="badges">${badges(s).map((b) => `<div class="badge"><span class="be">${b.e}</span><div><b>${esc(b.t)}</b><span>${b.whoHTML} <span class="muted">${esc(b.d)}</span></span></div></div>`).join('')}</div></section>
        <section class="card seq" style="--d:3.4s"><h3>🗂️ Récap des manches</h3><ul class="recap">${(s.history || []).map((h) => `<li>${h.podium && h.podium[0] ? face(P(h.podium[0]), 'sm') : '<span class="face sm">·</span>'}<span>${esc(h.q)}</span></li>`).join('')}</ul></section>
        <div class="dock" id="endDock"></div></main>`;
    },
    mount() {
      const k = gameKey() + 'end';
      if (S.animDone[k]) { $('#animRoot').classList.add('instant'); return; }
      S.animDone[k] = true; S.fxT = setTimeout(() => { boom(true); vibrate([60, 60, 120]); }, 500);
    },
    update() {
      const d = $('#endDock'); if (!d) return;
      d.innerHTML = `<div class="duo"><button class="btn" data-act="shareResult">📤 Partager</button>${isHost() ? '<button class="btn primary" data-act="replay">🔁 Rejouer</button>' : '<button class="btn" data-act="leave">🏠 Accueil</button>'}</div>`;
    },
  },
};

function badges(s) {
  const out = []; const pt = s.personTotals || {}; const ppl = people();
  const who = (x) => `${face(x, 'xs')} <b>${esc(x.name)}</b>`;
  if (ppl.length) {
    const srt = ppl.slice().sort((a, b) => (pt[b.id] || 0) - (pt[a.id] || 0));
    out.push({ e: '👑', t: 'Le plus ciblé', whoHTML: who(srt[0]), d: `${pt[srt[0].id] || 0} pts reçus` });
    const l = srt[srt.length - 1]; const lv = pt[l.id] || 0;
    out.push({ e: '👻', t: 'Intouchable', whoHTML: who(l), d: `${lv} pt${lv > 1 ? 's' : ''} seulement` });
    const sc = {}; (s.history || []).forEach((h) => (h.S || []).forEach((id) => (sc[id] = (sc[id] || 0) + 1)));
    const bs = Object.keys(sc).sort((a, b) => sc[b] - sc[a])[0];
    if (bs) out.push({ e: '💎', t: 'Abonné au tier S', whoHTML: who(P(bs)), d: `${sc[bs]} fois en S` });
  }
  const stats = s.stats || {};
  const best = (k, min = 1) => { let id = null, v = 0; for (const [pid, x] of Object.entries(stats)) if ((x[k] || 0) > v) { v = x[k]; id = pid; } return id && v >= min ? [id, v] : null; };
  const pv = (id) => playerView(playerById(id) || { name: '?' });
  [
    ['match', '🔮', 'Visionnaire', (v) => `${v} fois le bon n°1`, 1],
    ['podium', '🎯', 'Sniper', (v) => `${v} potes placés sur le podium`, 1],
    ['lonely', '🐺', 'Loup solitaire', (v) => `${v} n°1 que personne n'a suivi`, 1],
    ['speed', '⚡', 'Fusée', (v) => `${v} fois le plus rapide`, 1],
    ['best', '🔥', 'En feu', (v) => `série de ${v} bons n°1`, 2],
    ['dblWon', '🎲', 'Flambeur', (v) => `${v} double${v > 1 ? 's' : ''} gagné${v > 1 ? 's' : ''}`, 1],
  ].forEach(([k, e, t, d, min]) => { const b = best(k, min); if (b) out.push({ e, t, whoHTML: who(pv(b[0])), d: d(b[1]) }); });
  return out;
}

/* ---------- render loop ---------- */
function currentScreen() {
  if (S.view !== 'room') return { name: S.view, id: S.view + ':' + S.bump };
  if (!S.room || !S.group) return { name: 'loading', id: 'loading' };
  if (!myPlayer()) return { name: 'identity', id: 'identity:' + S.bump };
  const s = st();
  if (s.phase === 'lobby') return { name: 'lobby', id: 'lobby:' + S.bump };
  if (s.phase === 'vote') {
    const voted = S.votes.some((v) => v.player_id === me.id);
    const n = voted && !S.editing ? 'waiting' : 'vote';
    return { name: n, id: `${n}:${s.gid}:${s.round}:${S.bump}` };
  }
  if (s.phase === 'reveal') return { name: 'reveal', id: `reveal:${s.gid}:${s.round}` };
  if (s.phase === 'end') return { name: 'end', id: `end:${s.gid}` };
  return { name: 'loading', id: 'loading' };
}
function render() {
  const k = currentScreen(); const scr = SCREENS[k.name];
  if (S.mountedKey !== k.id) {
    clearTimeout(S.fxT);
    S.mountedKey = k.id;
    app.innerHTML = scr.html();
    window.scrollTo(0, 0);
    if (scr.mount) scr.mount();
  }
  if (scr.update) scr.update();
  tick();
}
const rerender = () => { S.bump++; render(); };
const go = (view) => { S.view = view; rerender(); };

/* ---------- timers ---------- */
function tick() {
  const s = st();
  const fill = $('#tFill');
  if (fill && s.deadline) {
    const total = (s.settings.timer || 30) * 1000; const rem = Math.max(0, s.deadline - Date.now());
    fill.style.width = (Math.min(1, rem / total) * 100).toFixed(1) + '%';
    const secs = Math.ceil(rem / 1000);
    $('#tSecs').textContent = rem > 0 ? secs + ' s' : '⏰';
    $('#timer').classList.toggle('urgent', rem < 6000);
    if (secs !== S.lastSec) { S.lastSec = secs; if (rem > 0 && secs <= 5 && currentScreen().name === 'vote') vibrate(15); }
  }
  if (currentScreen().name === 'vote') SCREENS.vote.update();
  if (currentScreen().name === 'waiting') updateTakeover();
}
function takeoverBtn(after) {
  const s = st();
  const ref = s.phase === 'vote' ? s.deadline : (s.revealAt || 0);
  if (isHost() || !ref || Date.now() < ref + after) return '';
  return `<button class="link takeover" data-act="takeover">🛟 L'hôte a disparu ? Prendre la main</button>`;
}
function updateTakeover() { const el = $('#takeover'); if (el) { const h = takeoverBtn(8000); if (el.innerHTML !== h) el.innerHTML = h; } }
setInterval(tick, 250);

/* host loop: closes the vote when everybody voted or time is up */
setInterval(() => {
  if (!isHost() || S.resolving) return;
  const s = st();
  if (s.phase !== 'vote') return;
  const voted = new Set(S.votes.filter((v) => v.round === s.round).map((v) => v.player_id));
  const all = S.players.length > 0 && S.players.every((p) => voted.has(p.id));
  if (all || Date.now() > s.deadline + 800) resolveRound();
}, 700);

/* ---------- room lifecycle ---------- */
let refreshing = false, again = false, refreshT;
const scheduleRefresh = () => { clearTimeout(refreshT); refreshT = setTimeout(refresh, 120); };
async function refresh() {
  if (!S.code) return;
  if (refreshing) { again = true; return; }
  refreshing = true;
  const code = S.code;
  try {
    const room = await api.getRoom(code);
    if (S.code !== code) return;
    if (!room) { toast('Partie introuvable 🤔'); leaveRoom(); return; }
    const s = room.state || {};
    const [players, questions, votes] = await Promise.all([
      api.listPlayers(code),
      s.phase === 'lobby' ? api.listQuestions(code) : Promise.resolve(S.questions),
      s.phase === 'vote' ? api.listVotes(code, s.round) : Promise.resolve([]),
    ]);
    if (!S.group || S.group.id !== room.group_id) S.group = await api.getGroup(room.group_id);
    if (S.code !== code) return;
    S.room = room; S.players = players || []; S.questions = questions || []; S.votes = votes || [];
    render();
  } catch (e) { console.error(e); }
  finally { refreshing = false; if (again) { again = false; refresh(); } }
}
function demoParams(sep) {
  if (!MOCK) return '';
  const q = [params.has('mock') ? 'mock' : '', params.get('as') ? 'as=' + encodeURIComponent(params.get('as')) : ''].filter(Boolean).join('&');
  return q ? sep + q : '';
}
function enterRoom(code) {
  leaveRoom(true);
  Object.assign(S, { code, room: null, group: null, players: [], votes: [], questions: [], view: 'room', editing: false });
  store.set('tl_room', code);
  history.replaceState(null, '', location.pathname + '?room=' + code + demoParams('&'));
  S.unsub = api.subscribe(code, scheduleRefresh);
  S.poll = setInterval(refresh, MOCK ? 1500 : 4000);
  rerender(); refresh();
}
function leaveRoom(silent) {
  if (S.unsub) { try { S.unsub(); } catch {} S.unsub = null; }
  clearInterval(S.poll); S.poll = null;
  if (silent) return;
  S.code = null; S.room = null; store.del('tl_room');
  history.replaceState(null, '', location.pathname + demoParams('?'));
  go('home');
}
async function setState(state, extra = {}) {
  S.room = { ...S.room, ...extra, state };
  render();
  await api.updateRoom(S.code, { state, ...extra });
}

/* ---------- game logic (host) ---------- */
async function startGame() {
  const s = st(); const set = s.settings;
  if (people().length < 3) return toast('Il faut au moins 3 personnes dans le groupe');
  const used = new Set(s.used || []);
  const qs = await api.listQuestions(S.code);
  const playerQs = shuffle(qs.filter((q) => !used.has(q.text)).map((q) => ({ text: q.text, src: 'player' })));
  const bank = shuffle(BANK.filter((q) => set.themes.includes(q.theme) && !used.has(q.text)).map((q) => ({ text: q.text, theme: q.theme, src: 'bank' })));
  const n = set.rounds;
  const deck = shuffle([...playerQs.slice(0, n), ...bank.slice(0, Math.max(0, n - playerQs.length))]).slice(0, n);
  if (!deck.length) return toast('Plus de questions dispo : ajoute-en ou choisis d\'autres thèmes');
  vibrate(40);
  await setState({
    ...s, gid: uid().slice(0, 8), phase: 'vote', round: 1, total: deck.length, deck, question: deck[0],
    deadline: Date.now() + set.timer * 1000 + 1500, scores: {}, streaks: {}, stats: {}, personTotals: {}, history: [], last: null,
  });
}

function computeRound(s, votes) {
  const ppl = people(); const ids = ppl.map((p) => p.id);
  const pts = {}, firsts = {}, seconds = {};
  ids.forEach((id) => { pts[id] = 0; firsts[id] = 0; seconds[id] = 0; });
  const valid = votes.filter((v) => Array.isArray(v.picks) && v.picks.length && S.players.some((p) => p.id === v.player_id));
  valid.forEach((v) => v.picks.slice(0, 3).forEach((id, i) => { if (id in pts) { pts[id] += 3 - i; if (i === 0) firsts[id]++; if (i === 1) seconds[id]++; } }));
  const ranking = ids.slice().sort((a, b) => pts[b] - pts[a] || firsts[b] - firsts[a] || seconds[b] - seconds[a] || P(a).name.localeCompare(P(b).name));
  const podium = valid.length ? ranking.slice(0, 3).filter((id) => pts[id] > 0) : [];
  const tiers = tierize(ranking, pts);
  const fastest = valid.length > 1 ? valid.slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0].player_id : null;

  const scores = { ...(s.scores || {}) }, streaks = { ...(s.streaks || {}) }, stats = JSON.parse(JSON.stringify(s.stats || {}));
  const out = {};
  for (const v of valid) {
    const pid = v.player_id;
    const x = (stats[pid] = stats[pid] || { match: 0, podium: 0, dbl: 0, dblWon: 0, speed: 0, best: 0, lonely: 0 });
    const b = []; let base = 0;
    const picks = v.picks.slice(0, 3);
    const hit1 = !!podium[0] && picks[0] === podium[0];
    if (hit1) { base += 3; b.push(['🎯 Ton 🥇 est le n°1 du groupe', 3]); x.match++; }
    const inPod = picks.filter((id) => podium.includes(id)).length;
    if (inPod) { base += inPod; b.push([`🏅 ${inPod} pote${inPod > 1 ? 's' : ''} de ton top sur le podium`, inPod]); x.podium += inPod; }
    if (podium.length === 3 && picks.length === 3 && picks.every((id, i) => id === podium[i])) { base += 5; b.push(["🏇 Tiercé dans l'ordre !", 5]); }
    if (v.dbl && s.settings.double) {
      x.dbl++;
      if (hit1) { b.push(['🎲 Double ou rien : GAGNÉ ×2', base]); base *= 2; x.dblWon++; }
      else { b.push(['🎲 Double ou rien : perdu', -base]); base = 0; }
    }
    let total = base;
    if (pid === fastest) { total += 1; b.push(['⚡ Le plus rapide', 1]); x.speed++; }
    streaks[pid] = hit1 ? (streaks[pid] || 0) + 1 : 0;
    if (streaks[pid] >= 2) { const bonus = streaks[pid] - 1; total += bonus; b.push([`🔥 Série de ${streaks[pid]} bons n°1`, bonus]); }
    x.best = Math.max(x.best, streaks[pid]);
    if (valid.length > 2 && firsts[picks[0]] === 1) x.lonely++;
    scores[pid] = (scores[pid] || 0) + total;
    out[pid] = { total, b };
  }
  S.players.forEach((p) => { if (!out[p.id]) { streaks[p.id] = 0; out[p.id] = { total: 0, b: [['😴 Pas de vote cette manche', 0]] }; } });
  const personTotals = { ...(s.personTotals || {}) };
  ids.forEach((id) => { personTotals[id] = (personTotals[id] || 0) + pts[id]; });
  return {
    last: { round: s.round, question: s.question, pts, ranking, podium, tiers, players: out, voters: valid.length, prevScores: s.scores || {} },
    scores, streaks, stats, personTotals,
    history: [...(s.history || []), { q: s.question.text, podium, S: tiers.S }],
  };
}

async function resolveRound() {
  S.resolving = true;
  try {
    const s = st();
    const votes = await api.listVotes(S.code, s.round);
    if (st().phase !== 'vote' || st().round !== s.round) return;
    const r = computeRound(s, votes);
    await setState({ ...s, ...r, phase: 'reveal', revealAt: Date.now() });
  } catch (e) { console.error(e); toast('Erreur réseau, nouvel essai…'); }
  finally { S.resolving = false; }
}

async function nextRound() {
  const s = st();
  if (s.round >= s.total) return setState({ ...s, phase: 'end', used: [...(s.used || []), ...s.deck.map((q) => q.text)] });
  await setState({ ...s, phase: 'vote', round: s.round + 1, question: s.deck[s.round], deadline: Date.now() + s.settings.timer * 1000 + 1500 });
}

function ensureSel() {
  const s = st(); const key = s.gid + ':' + s.round;
  if (S.selKey !== key) { S.selKey = key; S.sel = []; S.dbl = false; S.editing = false; }
}

/* ---------- actions ---------- */
const ACTIONS = {
  home: () => go('home'),
  groups: () => { S.afterSave = null; go('groups'); },
  newGame: () => go('create'),
  resume: () => { const c = store.get('tl_room', null); if (c) enterRoom(c); },
  newGroup: () => { S.editGroup = { id: uid(), name: '', people: Array.from({ length: 3 }, () => ({ id: uid(), name: '', photo: null })), isNew: true }; go('editGroup'); },
  newGroupFromCreate: () => { S.afterSave = 'create'; ACTIONS.newGroup(); },
  async editGroup(el) {
    try { const g = await api.getGroup(el.dataset.id); if (!g) return toast('Groupe introuvable'); S.editGroup = { ...g, people: g.people || [] }; go('editGroup'); }
    catch (e) { console.error(e); toast('Erreur de chargement'); }
  },
  addPerson() {
    S.editGroup.people.push({ id: uid(), name: '', photo: null }); rerender();
    const ins = document.querySelectorAll('.pe-name'); const last = ins[ins.length - 1]; if (last) { last.focus(); last.scrollIntoView({ block: 'center' }); }
  },
  delPerson(el) { S.editGroup.people.splice(+el.dataset.i, 1); rerender(); },
  async saveGroup() {
    const g = S.editGroup;
    g.name = (g.name || '').trim() || 'Les potes';
    const ppl = g.people.map((p) => ({ ...p, name: (p.name || '').trim() })).filter((p) => p.name);
    if (ppl.length < 3) return toast('Il faut au moins 3 personnes avec un prénom');
    try {
      await api.saveGroup({ id: g.id, name: g.name, people: ppl });
      toast('Groupe enregistré ✅'); store.set('tl_lastGroup', g.id); S.createOpts.groupId = g.id;
      go(S.afterSave === 'create' ? 'create' : 'groups'); S.afterSave = null;
    } catch (e) { console.error(e); toast('Échec de l\'enregistrement (photos trop lourdes ?)'); }
  },
  opt(el) {
    const o = S.createOpts; const k = el.dataset.k, v = el.dataset.v;
    if (k === 'themes') { o.themes = o.themes.includes(v) ? o.themes.filter((t) => t !== v) : [...o.themes, v]; }
    else if (k === 'groupId') o.groupId = v;
    else o[k] = +v;
    const y = window.scrollY; rerender(); window.scrollTo(0, y);
  },
  async createRoom() {
    const o = S.createOpts;
    if (!o.groupId) return toast('Choisis ou crée un groupe d\'abord 👥');
    if (!o.themes.length) return toast('Choisis au moins un thème');
    store.set('tl_lastGroup', o.groupId);
    const L = 'ABCDEFGHJKMNPQRSTUVWXYZ';
    for (let i = 0; i < 6; i++) {
      const code = Array.from({ length: 4 }, () => L[Math.floor(Math.random() * L.length)]).join('');
      try {
        await api.createRoom({ code, group_id: o.groupId, host_id: me.id, state: { phase: 'lobby', settings: { rounds: o.rounds, timer: o.timer, themes: o.themes, selfVote: o.selfVote, double: o.double }, round: 0, used: [] } });
        return enterRoom(code);
      } catch (e) { console.warn(e); }
    }
    toast('Impossible de créer la partie, réessaie');
  },
  async iam(el) {
    const p = personById(el.dataset.id); if (!p) return;
    me.name = p.name; store.set(ME_KEY, me);
    try { await api.upsertPlayer({ room_code: S.code, id: me.id, name: p.name, person_id: p.id }); vibrate(30); refresh(); } catch (e) { console.error(e); toast('Erreur, réessaie'); }
  },
  share() {
    const url = location.origin + location.pathname + '?room=' + S.code;
    const text = `🎮 Viens jouer à Tier Potes ! Code : ${S.code}`;
    if (navigator.share) navigator.share({ title: 'Tier Potes', text, url }).catch(() => {});
    else navigator.clipboard.writeText(text + '\n' + url).then(() => toast('Lien copié 📋'), () => toast(url));
  },
  start: () => startGame().catch((e) => { console.error(e); toast('Erreur au lancement'); }),
  pick(el) {
    if (Date.now() > st().deadline) return;
    const id = el.dataset.id; const i = S.sel.indexOf(id);
    if (i >= 0) S.sel.splice(i, 1);
    else if (S.sel.length < 3) S.sel.push(id);
    else { toast('Top 3 complet : retire quelqu\'un d\'abord'); return; }
    vibrate(12); SCREENS.vote.update();
  },
  dbl() { S.dbl = !S.dbl; vibrate(S.dbl ? [20, 30, 20] : 10); SCREENS.vote.update(); if (S.dbl) toast('🎲 Double ou rien ! Ça passe ou ça casse'); },
  async sendVote() {
    const s = st(); const need = Math.min(3, people().length);
    if (S.sel.length < need || Date.now() > s.deadline) return;
    const v = { room_code: S.code, round: s.round, player_id: me.id, picks: S.sel.slice(), dbl: !!S.dbl };
    try {
      await api.upsertVote(v);
      const i = S.votes.findIndex((x) => x.player_id === me.id);
      if (i >= 0) S.votes[i] = { ...S.votes[i], ...v }; else S.votes.push({ ...v, created_at: new Date().toISOString() });
      S.editing = false; vibrate([30, 30, 60]); render();
    } catch (e) { console.error(e); toast('Vote non envoyé, réessaie'); }
  },
  editVote() {
    const v = S.votes.find((x) => x.player_id === me.id);
    if (v) { S.sel = (v.picks || []).slice(); S.dbl = !!v.dbl; }
    S.editing = true; rerender();
  },
  next: () => nextRound().catch((e) => { console.error(e); toast('Erreur réseau'); }),
  skipAnim() { const r = $('#animRoot'); if (r) r.classList.add('instant'); clearTimeout(S.fxT); },
  async takeover() { try { await api.updateRoom(S.code, { host_id: me.id }); toast('Tu es maintenant l\'hôte 👑'); refresh(); } catch (e) { console.error(e); } },
  async replay() {
    const s = st();
    await setState({ phase: 'lobby', settings: s.settings, round: 0, used: s.used || [] });
    toast('Nouvelle partie ! Ajoutez des questions 🤫');
  },
  shareResult() {
    const s = st(); const pt = s.personTotals || {};
    const ranking = people().map((p) => p.id).sort((a, b) => (pt[b] || 0) - (pt[a] || 0));
    const t = tierize(ranking, pt);
    const text = '📜 La tier list officielle — Tier Potes\n' + ['S', 'A', 'B', 'C'].map((k) => `${k} : ${t[k].map((id) => P(id).name).join(', ') || '—'}`).join('\n');
    if (navigator.share) navigator.share({ title: 'Tier Potes', text }).catch(() => {});
    else navigator.clipboard.writeText(text).then(() => toast('Résultat copié 📋'), () => {});
  },
  leave() {
    const now = Date.now();
    if (S.view === 'room' && myPlayer() && now - S.leaveArm > 2500) { S.leaveArm = now; return toast('Tape encore ✕ pour quitter la partie'); }
    leaveRoom();
  },
};

const FORMS = {
  join() {
    const code = ($('#joinCode').value || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (code.length !== 4) return toast('Le code fait 4 lettres');
    enterRoom(code);
  },
  async iamOther() {
    const name = ($('#otherName').value || '').trim().slice(0, 20);
    if (!name) return toast('Entre ton prénom');
    me.name = name; store.set(ME_KEY, me);
    try { await api.upsertPlayer({ room_code: S.code, id: me.id, name, person_id: null }); refresh(); } catch (e) { console.error(e); toast('Erreur, réessaie'); }
  },
  async addQ() {
    const ta = $('#qText'); let text = (ta.value || '').trim().replace(/\s+/g, ' ').slice(0, 140);
    if (text.length < 12 || text === Q_PREFIX.trim()) return toast('Écris une vraie question 😉');
    if (!/[?？]$/.test(text)) text += ' ?';
    try {
      await api.addQuestion({ room_code: S.code, author_id: me.id, text });
      ta.value = Q_PREFIX; toast('🤫 Question glissée dans le chapeau'); vibrate(20); refresh();
    } catch (e) { console.error(e); toast('Erreur, réessaie'); }
  },
};

/* ---------- events ---------- */
app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const f = ACTIONS[el.dataset.act];
  if (f) { e.preventDefault(); f(el, e); }
});
app.addEventListener('submit', (e) => { e.preventDefault(); const f = FORMS[e.target.dataset.form]; if (f) f(e.target); });
app.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'gName') S.editGroup.name = t.value;
  else if (t.dataset.name !== undefined) S.editGroup.people[+t.dataset.name].name = t.value;
  else if (t.id === 'joinCode') t.value = t.value.toUpperCase().replace(/[^A-Z]/g, '');
});
app.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.dataset.opt) { S.createOpts[t.dataset.opt] = t.checked; return; }
  if (t.dataset.photo !== undefined && t.files && t.files[0]) {
    try { S.editGroup.people[+t.dataset.photo].photo = await compressImage(t.files[0]); rerender(); }
    catch (err) { console.error(err); toast('Photo illisible, essaie une autre'); }
  }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

async function compressImage(file, size = 240) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas'); c.width = c.height = size;
    c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.78);
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- boot ---------- */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
(function init() {
  const code = (params.get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (code.length === 4) enterRoom(code); else render();
})();
