// Kotak Suara: room logic
// The room creator's phone ("host") keeps the whole room state; other phones connect to it
// directly (peer-to-peer, via PeerJS). No server stores any votes.
import { MAX_PLAYERS, OPTIONS, PREFIX, CODE_LENGTH, CODE_ALPHABET, JOIN_TRIES, JOIN_TIMEOUT_MS,
         TURN_ENDPOINT, TURN_FETCH_TIMEOUT_MS, peerOptions } from './config.js';
import { $, toast, show, inRoom, setButtonsBusy, setNet, setQR, enterRoom, render, renderGrid, renderWait, prefillJoin } from './ui.js';

const Peer = window.Peer;
const params = new URLSearchParams(location.search);

// Ask the Netlify Function for the TURN relay settings once, when the page opens.
// If it isn't available (e.g. opened from GitHub Pages or locally), the app still works with its free fallback relay.
let relayServers = [];
const relayReady = (async () => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TURN_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(TURN_ENDPOINT, { signal: ctl.signal, cache: 'no-store' });
    if (res.ok) { const list = await res.json(); if (Array.isArray(list)) relayServers = list; }
  } catch(e) { /* no relay function: continue without it */ }
  clearTimeout(timer);
})();
const peerOpts = () => peerOptions(params, relayServers);

// A per-browser id, so a player who reloads gets their slot (and vote) back.
let token;
try { token = localStorage.getItem('polsim_token'); } catch(e) {}
if (!token) {
  token = Math.random().toString(36).slice(2) + Date.now().toString(36);
  try { localStorage.setItem('polsim_token', token); } catch(e) {}
}

// ---------- saved session (survives the phone locking, the tab being reloaded or discarded) ----------
const SESSION_KEY = 'polsim_session', HOST_KEY = 'polsim_host', SESSION_MAX_AGE = 6 * 60 * 60 * 1000;   // 6 hours
function saveSession(){ try { localStorage.setItem(SESSION_KEY, JSON.stringify({ code, isHost, ts: Date.now() })); } catch(e) {} }
function clearSession(){ try { localStorage.removeItem(SESSION_KEY); localStorage.removeItem(HOST_KEY); } catch(e) {} }
function loadSession(){
  try { const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); if (s && s.code && Date.now() - s.ts < SESSION_MAX_AGE) return s; } catch(e) {}
  return null;
}

// ---------- local state ----------
let peer = null, conn = null, isHost = false, code = '';
const emptyView = () => ({ players: 1, voted: 0, round: 1, revealed: false, tally: null, adj: null, myVote: null });
let view = emptyView();
const uiCtx = () => ({ isHost, onVote: vote, onAdjust: adjust });

function genCode(){
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return s;
}
function roomLink(){
  const p = new URLSearchParams(location.search); p.set('room', code);
  return location.origin + location.pathname + '?' + p.toString();
}
function applyState(s){
  const newRound = s.round !== view.round, local = view.myVote;
  view = { ...view, ...s };
  view.myVote = s.myVote || (newRound ? null : local);
  render(view, uiCtx());
}

// =====================================================================
// HOST: state that only lives on the room creator's phone
// =====================================================================
const H = { players: new Map(), round: 1, revealed: false, adj: Array(OPTIONS).fill(0) };   // players: token -> { conn, vote, online }

const onlineCount = () => { let n = 0; H.players.forEach(p => { if (p.online) n++; }); return n; };
const votedCount  = () => { let n = 0; H.players.forEach(p => { if (p.vote) n++; }); return n; };
function tally(){ const t = Array(OPTIONS).fill(0); H.players.forEach(p => { if (p.vote) t[p.vote - 1]++; }); return t; }

function snapshot(rec){
  return {
    t: 'state', players: onlineCount(), voted: votedCount(), round: H.round, revealed: H.revealed,
    tally: H.revealed ? tally() : null,          // hidden until the host reveals
    adj: H.revealed ? H.adj.slice() : null,
    myVote: rec ? rec.vote : null,               // each phone only learns its own vote
  };
}
function broadcast(){
  H.players.forEach(p => { if (p.conn && p.conn.open) { try { p.conn.send(snapshot(p)); } catch(e) {} } });
  applyState(snapshot(H.players.get(token)));
  saveHost();
}
// the host keeps a copy of the room on the phone, so a reload brings the same room (code, round, votes) back
function saveHost(){
  if (!isHost || !hostReady) return;
  const votes = {}; H.players.forEach((p, t) => { if (p.vote) votes[t] = p.vote; });
  try { localStorage.setItem(HOST_KEY, JSON.stringify({ code, round: H.round, revealed: H.revealed, adj: H.adj, votes, ts: Date.now() })); } catch(e) {}
  saveSession();
}
function loadHost(c){
  try { const s = JSON.parse(localStorage.getItem(HOST_KEY) || 'null'); if (s && s.code === c && Date.now() - s.ts < SESSION_MAX_AGE) return s; } catch(e) {}
  return null;
}

// heartbeat: a phone whose screen turns off often drops the link without any "closed" signal,
// so both sides ping every few seconds and treat a silent link as dead.
const PING_MS = 3000, DEAD_MS = 10000;

function hostHandle(c){
  c._seen = Date.now();
  c.on('data', msg => {
    c._seen = Date.now();
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'ping') { try { c.send({ t: 'pong' }); } catch(e) {} return; }
    if (msg.t === 'pong') return;
    if (msg.t === 'hello' && typeof msg.token === 'string') {
      let rec = H.players.get(msg.token);
      if (!rec && onlineCount() >= MAX_PLAYERS) { c.send({ t: 'full' }); setTimeout(() => c.close(), 300); return; }
      if (!rec) { rec = { vote: null }; H.players.set(msg.token, rec); }
      if (rec.conn && rec.conn !== c) { try { rec.conn.close(); } catch(e) {} }
      rec.conn = c; rec.online = true; c._token = msg.token;
      broadcast();
    } else if (msg.t === 'vote') {
      const rec = H.players.get(c._token), v = Number(msg.v);
      if (!rec || H.revealed || !(v >= 1 && v <= OPTIONS)) return;   // changing a vote is allowed until reveal
      rec.vote = v; broadcast();
    }
  });
  c.on('close', () => {
    const rec = H.players.get(c._token);
    if (rec && rec.conn === c) { rec.online = false; rec.conn = null; broadcast(); }
  });
  c.on('error', () => {});
}

let hostReady = false;
function createRoom(attempt = 0, fixedCode = null){
  teardown();
  isHost = true; code = fixedCode || genCode(); hostReady = false;
  setButtonsBusy(true); toast(fixedCode ? 'Memulihkan room ' + code + '…' : 'Membuat room…', 8000);
  const p = new Peer(PREFIX + code, peerOpts()); peer = p;

  p.on('open', () => {
    if (p !== peer) return;
    setNet('online');
    if (hostReady) { toast('Tersambung kembali'); return; }   // re-registered after a drop: keep the room as is
    hostReady = true;
    const saved = fixedCode ? loadHost(code) : null;
    H.players.clear(); H.round = 1; H.revealed = false; H.adj = Array(OPTIONS).fill(0);
    if (saved) {   // restore: players who come back get their slot and vote back
      H.round = saved.round || 1; H.revealed = !!saved.revealed;
      if (Array.isArray(saved.adj) && saved.adj.length === OPTIONS) H.adj = saved.adj;
      Object.entries(saved.votes || {}).forEach(([t, v]) => H.players.set(t, { vote: v, online: false, conn: null }));
    }
    const me = H.players.get(token) || { vote: null };
    H.players.set(token, { ...me, online: true, conn: null });
    enterRoom({ code, isHost, link: roomLink() }); broadcast(); keepAwake();
    toast(saved ? 'Room ' + code + ' dipulihkan' : 'Room siap. Bagikan kodenya!');
  });
  p.on('connection', c => { c.on('open', () => hostHandle(c)); });
  p.on('error', err => {
    if (p !== peer) return;
    if (!hostReady) {
      if (fixedCode && attempt < 30) {   // restoring: the server may still hold the old code for a moment
        toast('Memulihkan room ' + fixedCode + '… (' + (attempt + 1) + ')', 4000);
        return setTimeout(() => { if (peer === p) createRoom(attempt + 1, fixedCode); }, 3000);
      }
      if (err.type === 'unavailable-id' && attempt < 5) return createRoom(attempt + 1);   // code taken: pick another
      return fail('Gagal membuat room (' + (err.type || 'error') + '). Cek koneksi internet.');
    }
    // room already running: never close it because of a network hiccup
    if (err.type !== 'peer-unavailable') { setNet('reconnecting'); reconnectSignal(); }
  });
  p.on('disconnected', () => { if (p !== peer) return; setNet('reconnecting'); reconnectSignal(); });
}

setInterval(() => {   // host side of the heartbeat
  if (!isHost || !hostReady) return;
  let changed = false;
  H.players.forEach(p => {
    if (!p.conn) return;
    if (Date.now() - (p.conn._seen || 0) > DEAD_MS) {
      try { p.conn.close(); } catch(e) {}
      p.conn = null; p.online = false; changed = true;
    } else if (p.conn.open) { try { p.conn.send({ t: 'ping' }); } catch(e) {} }
  });
  if (changed) broadcast();
}, PING_MS);

function reveal(){
  if (!isHost) return;
  const total = onlineCount(), voted = votedCount();
  if (voted === 0) return toast('Belum ada suara masuk');
  if (voted < total && !confirm(`Baru ${voted} dari ${total} pemain yang memilih. Buka hasil sekarang?`)) return;
  H.revealed = true; broadcast();
}
function reset(){
  if (!isHost) return;
  H.round += 1; H.revealed = false; H.adj = Array(OPTIONS).fill(0);
  H.players.forEach((p, tok) => { if (!p.online && tok !== token) H.players.delete(tok); else p.vote = null; });
  broadcast(); toast('Polemik #' + H.round + ' dimulai');
}
function adjust(i, d){   // card effects after reveal: Domain bonus, Wawan +1, Ricko −1, ...
  if (!isHost || !H.revealed) return;
  if (tally()[i] + H.adj[i] + d < 0) return toast('Suara tidak bisa kurang dari 0');
  H.adj[i] += d; broadcast();
}

// =====================================================================
// GUEST: joining someone else's room
// =====================================================================
const G = { seq: 0, n: 0, timer: null, joined: false, bye: false, pending: 0, everJoined: false };   // everJoined: keep retrying instead of giving up

function joinRoom(){
  const c = $('codeIn').value.trim().toUpperCase();
  if (!new RegExp(`^[A-Z0-9]{${CODE_LENGTH}}$`).test(c)) return toast(`Kode room harus ${CODE_LENGTH} karakter`);
  teardown();
  isHost = false; code = c;
  setButtonsBusy(true); toast('Menghubungkan…', JOIN_TIMEOUT_MS);
  connectToHost(1);
}

function guestPeer(){
  const p = new Peer(undefined, peerOpts()); peer = p;
  p.on('open', () => { if (p !== peer) return; if (G.pending) { const n = G.pending; G.pending = 0; connectToHost(n); } });
  p.on('error', err => {
    if (p !== peer) return;
    if (err.type === 'peer-unavailable') return retryOrFail('notfound', G.seq);
    if (!G.joined && !p.open) return;   // broker not reachable yet: the attempt timer will retry
    reconnectSignal();                  // already joined: the direct link may still be fine
  });
  p.on('disconnected', () => { if (p === peer) reconnectSignal(); });
}

function connectToHost(n){
  G.n = n; const seq = ++G.seq;
  clearTimeout(G.timer); G.timer = setTimeout(() => retryOrFail('timeout', seq), JOIN_TIMEOUT_MS);
  if (!peer || peer.destroyed) { G.pending = n; guestPeer(); return; }
  if (!peer.open) { G.pending = n; if (peer.disconnected) { try { peer.reconnect(); } catch(e) {} } return; }

  try { conn && conn.close(); } catch(e) {}
  const c = peer.connect(PREFIX + code, { reliable: true }); conn = c;
  c.on('open', () => {
    if (c !== conn) return;
    clearTimeout(G.timer); G.joined = true; G.everJoined = true; G.seen = Date.now(); saveSession();
    c.send({ t: 'hello', token });
    const first = !inRoom();
    if (first) enterRoom({ code, isHost, link: roomLink() });
    setNet('online'); keepAwake();
    toast(first ? 'Terhubung ke room ' + code : 'Tersambung kembali');
  });
  c.on('data', msg => {
    if (c !== conn || !msg) return;
    G.seen = Date.now();
    if (msg.t === 'ping') { try { c.send({ t: 'pong' }); } catch(e) {} return; }
    if (msg.t === 'pong') return;
    if (msg.t === 'state') applyState(msg);
    else if (msg.t === 'full') { G.bye = true; fail(`Room penuh (maksimal ${MAX_PLAYERS} pemain).`); }
    else if (msg.t === 'bye')  { G.bye = true; fail('Room ditutup oleh pemiliknya.'); }
  });
  c.on('close', () => {
    if (c !== conn || G.bye) return;
    if (G.joined) { G.joined = false; setNet('reconnecting'); toast('Koneksi terputus, menyambung ulang…', 4000); connectToHost(1); }
  });
  c.on('error', () => {});
}

function linkLost(){   // the host went silent: drop the dead link and start reconnecting
  if (isHost || !G.joined || G.bye) return;
  G.joined = false; setNet('reconnecting'); toast('Koneksi terputus, menyambung ulang…', 4000);
  try { conn && conn.close(); } catch(e) {}
  connectToHost(1);
}
setInterval(() => {   // guest side of the heartbeat
  if (isHost || !G.joined || !conn) return;
  if (Date.now() - (G.seen || 0) > DEAD_MS) return linkLost();
  if (conn.open) { try { conn.send({ t: 'ping' }); } catch(e) {} }
}, PING_MS);

function retryOrFail(reason, seq){
  if (seq !== G.seq || G.joined || G.bye) return;
  clearTimeout(G.timer);
  if (G.everJoined) {   // already in this room: wait for the room creator's phone to wake up, however long it takes
    const n = G.n + 1;
    setNet('reconnecting'); toast('Menunggu HP pembuat room… mencoba lagi', 3000);
    G.seq++; setTimeout(() => { if (!G.bye && peer !== null) connectToHost(n); }, Math.min(1000 * n, 5000));
    return;
  }
  if (G.n < (reason === 'notfound' ? 2 : JOIN_TRIES)) {
    const n = G.n + 1;
    toast(`Belum terhubung, mencoba lagi (${n}/${JOIN_TRIES})…`, 3000);
    G.seq++; setTimeout(() => { if (!G.bye && peer !== null) connectToHost(n); }, 1500);
    return;
  }
  fail(reason === 'notfound'
    ? `Room ${code} tidak ditemukan. Pastikan HP pembuat room membuka halaman ini dan layarnya menyala.`
    : 'Tidak bisa terhubung ke HP pembuat room. Coba sambungkan semua HP ke Wi-Fi atau hotspot yang sama.');
}

// =====================================================================
// SHARED: voting, reconnecting, leaving
// =====================================================================
function vote(v){
  if (view.revealed || view.myVote === v) return;
  const changed = !!view.myVote;
  view.myVote = v; renderGrid(view, uiCtx()); renderWait(view);
  if (changed) toast('Suara diganti ke nomor ' + v, 1500);
  if (isHost) { const rec = H.players.get(token); if (!H.revealed) { rec.vote = v; broadcast(); } }
  else if (conn && conn.open) conn.send({ t: 'vote', v });
  else toast('Koneksi sedang menyambung ulang. Pilih lagi sebentar.', 3000);
}

let wakeLock = null;   // keep the screen on while in a room (locked screens drop the connection)
async function keepAwake(){
  try {
    if ('wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch(e) {}
}

let reconnectTimer = null;   // reconnect to the PeerJS broker with backoff (1s, 2s, 4s, 8s…)
function reconnectSignal(delay = 1000){
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    if (peer && !peer.destroyed && peer.disconnected) {
      try { peer.reconnect(); } catch(e) {}
      reconnectSignal(Math.min(delay * 2, 8000));
    }
  }, delay);
}

function teardown(){
  clearTimeout(G.timer); clearTimeout(reconnectTimer);
  G.seq++; G.joined = false; G.bye = false; G.pending = 0; G.everJoined = false; hostReady = false;
  const p = peer, c = conn; peer = null; conn = null;
  try { c && c.close(); } catch(e) {}
  try { p && p.destroy(); } catch(e) {}
  try { wakeLock && wakeLock.release(); } catch(e) {} wakeLock = null;
  setNet('off');
  view = emptyView();
}
function fail(msg){ clearSession(); teardown(); show('home'); setButtonsBusy(false); toast(msg, 5000); }
function resumeGuest(c){   // page was reloaded/discarded while in a room: go straight back in
  teardown();
  isHost = false; code = c; G.everJoined = true;
  enterRoom({ code, isHost, link: roomLink() }); setNet('reconnecting');
  toast('Menyambung ulang ke room ' + c + '…', 4000);
  connectToHost(1);
}
function leave(){
  if (isHost && onlineCount() > 1 && !confirm('Kamu pemilik room. Keluar akan menutup room untuk semua pemain. Lanjut?')) return;
  if (isHost) {   // tell everyone the room is closed on purpose, so they don't try to reconnect
    H.players.forEach(p => { if (p.conn && p.conn.open) { try { p.conn.send({ t: 'bye' }); } catch(e) {} } });
    clearSession(); setTimeout(() => { teardown(); show('home'); }, 400);
  } else { G.bye = true; clearSession(); teardown(); show('home'); }
}

// =====================================================================
// wiring
// =====================================================================
// wait (briefly) for the relay settings before the first connection
$('btnCreate').onclick = async () => { setButtonsBusy(true); await relayReady; createRoom(); };
$('btnJoin').onclick = async () => { setButtonsBusy(true); await relayReady; setButtonsBusy(false); joinRoom(); };
$('codeIn').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnJoin').click(); });
$('codeIn').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
$('btnReveal').onclick = reveal;
$('btnReset').onclick = reset;
$('btnLeave').onclick = leave;
$('btnQR').onclick = () => setQR($('qrPanel').classList.contains('hidden'));

window.addEventListener('beforeunload', e => { if (isHost && onlineCount() > 1) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if ((!peer || peer.destroyed) && inRoom()) {   // the browser killed the connection while the screen was off
    const s = loadSession(); if (s) { s.isHost ? createRoom(0, s.code) : resumeGuest(s.code); } return;
  }
  if (!peer || peer.destroyed) return;
  keepAwake();
  if (peer.disconnected) { setNet('reconnecting'); try { peer.reconnect(); } catch(e) {} reconnectSignal(); }
  if (!isHost && G.joined && Date.now() - (G.seen || 0) > DEAD_MS) linkLost();
  else if (!isHost && !G.joined && !G.bye && inRoom()) connectToHost(1);
});
window.addEventListener('online', () => { if (peer && !peer.destroyed && peer.disconnected) reconnectSignal(200); });

const pre = params.get('room');
const preCode = pre ? pre.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH) : '';
if (preCode) prefillJoin(preCode);
renderGrid(view, uiCtx());

// came back after a reload / the browser discarded the tab: rejoin the same room automatically
const resume = loadSession();
if (resume && (!preCode || preCode === resume.code)) {
  relayReady.then(() => { resume.isHost ? createRoom(0, resume.code) : resumeGuest(resume.code); });
}
