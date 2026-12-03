// Kotak Suara: everything players see (no networking here)
import { MAX_PLAYERS, OPTIONS } from './config.js';

export const $ = id => document.getElementById(id);

// ---------- small helpers ----------
export function toast(msg, ms = 2600){
  const t = $('toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}

export function show(screen){   // 'home' | 'room'
  ['home', 'room'].forEach(s => $(s).classList.toggle('hidden', s !== screen));
}

export function inRoom(){ return !$('room').classList.contains('hidden'); }

export function setButtonsBusy(busy){
  $('btnCreate').disabled = busy; $('btnJoin').disabled = busy;
}

export function setNet(state){   // 'online' | 'reconnecting' | 'off'
  const chip = $('netChip');
  if (state === 'off') return chip.classList.add('hidden');
  chip.classList.remove('hidden');
  chip.textContent = state === 'online' ? '● Online' : '● Menyambung…';
  chip.style.color = state === 'online' ? 'var(--ok)' : '#B36B00';
}

// ---------- room QR ----------
export function setQR(open){
  $('qrPanel').classList.toggle('hidden', !open);
  $('btnQR').textContent = open ? 'Sembunyikan QR' : 'Tampilkan QR';
}

function buildQR(code, link){
  try {
    const q = window.qrcode(0, 'M'); q.addData(link); q.make();
    $('qrSvg').innerHTML = q.createSvgTag(6, 2);
    const svg = $('qrSvg').querySelector('svg');
    if (svg) { svg.removeAttribute('width'); svg.removeAttribute('height'); }
    $('qrCode').textContent = code;
  } catch(e) { $('qrSvg').textContent = 'QR tidak tersedia'; }
}

// ---------- entering a room ----------
export function enterRoom({ code, isHost, link }){
  show('room'); $('roomCode').textContent = code;
  buildQR(code, link); setQR(isHost);
  $('hostChip').classList.toggle('hidden', !isHost);
  $('hostControls').classList.toggle('hidden', !isHost);
  $('waitHost').classList.toggle('hidden', isHost);
  setButtonsBusy(false);
}

// ---------- drawing the room state ----------
// view = { players, voted, round, revealed, tally, adj, myVote }
// ctx  = { isHost, onVote(n), onAdjust(index, delta) }
export function render(view, ctx){
  $('playersChip').textContent = `Pemain ${view.players}/${MAX_PLAYERS}`;
  $('roundChip').textContent = `Polemik #${view.round}`;
  $('counter').textContent = `Suara masuk: ${view.voted}/${view.players}`;
  $('btnReveal').disabled = view.revealed || view.voted === 0;
  $('waitHost').classList.toggle('hidden', ctx.isHost || view.revealed);
  renderWait(view); renderGrid(view, ctx); renderResult(view, ctx);
}

export function renderGrid(view, ctx){
  const g = $('grid'); g.innerHTML = '';
  for (let i = 1; i <= OPTIONS; i++) {
    const b = document.createElement('button');
    b.className = 'num' + (view.myVote === i ? ' sel' : '');
    b.textContent = i; b.setAttribute('aria-label', 'Pilih Kebijakan nomor ' + i);
    b.disabled = view.revealed;
    b.onclick = () => ctx.onVote(i);
    g.appendChild(b);
  }
  $('voteHint').textContent = view.revealed ? 'Voting ditutup'
    : view.myVote ? `Kamu memilih nomor ${view.myVote}. Ketuk nomor lain untuk mengganti.`
    : 'Pilih nomor Kebijakan terbaik';
}

export function renderWait(view){
  $('waitHost').textContent = view.myVote
    ? 'Suaramu tersimpan. Masih bisa diganti sebelum hasil dibuka.'
    : 'Menunggu pemilik room membuka hasil…';
}

let shownRound = null;   // animate the bars only the first time results appear in a round
function renderResult(view, ctx){
  const visible = !!(view.revealed && view.tally);
  $('resultPanel').classList.toggle('hidden', !visible);
  $('votePanel').classList.toggle('hidden', visible);
  $('adjHint').classList.toggle('hidden', !(visible && ctx.isHost));
  if (!visible) { shownRound = null; return; }

  const adj = view.adj || Array(OPTIONS).fill(0);
  const totals = view.tally.map((n, i) => n + adj[i]);
  const max = Math.max(...totals), bars = $('bars');
  const animate = shownRound !== view.round; shownRound = view.round;
  bars.innerHTML = '';

  totals.forEach((n, i) => {
    const row = document.createElement('div');
    row.className = 'bar' + (ctx.isHost ? ' ctl' : '') + (n === max && max > 0 ? ' win' : '');
    const d = adj[i];
    const tag = d ? `<span class="delta ${d > 0 ? 'up' : 'down'}"> (${d > 0 ? '+' : '−'}${Math.abs(d)})</span>` : '';
    const w = (max ? (n / max) * 100 : 0) + '%';
    row.innerHTML = `<span>${i + 1}</span><div class="track"><div class="fill" style="width:${animate ? '0%' : w}"></div></div><span class="tot">${n}${tag}</span>`;
    if (ctx.isHost) {
      const minus = document.createElement('button'), plus = document.createElement('button');
      minus.className = plus.className = 'adj';
      minus.textContent = '−'; plus.textContent = '+';
      minus.setAttribute('aria-label', 'Kurangi 1 suara nomor ' + (i + 1));
      plus.setAttribute('aria-label', 'Tambah 1 suara nomor ' + (i + 1));
      minus.onclick = () => ctx.onAdjust(i, -1); plus.onclick = () => ctx.onAdjust(i, 1);
      row.append(minus, plus);
    }
    bars.appendChild(row);
    if (animate) requestAnimationFrame(() => { row.querySelector('.fill').style.width = w; });
  });

  const winners = totals.map((n, i) => n === max ? i + 1 : null).filter(Boolean);
  $('winner').textContent = max === 0 ? 'Tidak ada suara'
    : winners.length > 1 ? `Seri: nomor ${winners.join(' & ')}` : `Pemenang: nomor ${winners[0]}`;
  $('mine').textContent = view.myVote ? `Suaramu: nomor ${view.myVote}` : 'Kamu tidak memilih di Polemik ini';
}

// ---------- the "join" link prefilled from a QR scan ----------
export function prefillJoin(code){
  $('codeIn').value = code;
  $('btnJoin').classList.add('primary'); $('btnCreate').classList.remove('primary');
  $('btnJoin').textContent = 'Gabung Room ' + code;
  setTimeout(() => $('btnJoin').scrollIntoView({ block: 'center', behavior: 'smooth' }), 100);
}
