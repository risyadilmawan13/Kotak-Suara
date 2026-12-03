// Kotak Suara: settings
// This is the only file you normally need to edit.

// ---------- game rules ----------
export const MAX_PLAYERS = 6;   // including the room creator
export const OPTIONS = 6;       // vote buttons 1..6

// ---------- room codes ----------
// Changing PREFIX starts a separate "network" of rooms (old and new versions won't see each other).
export const PREFIX = 'polsim-kotaksuara-v1-';
export const CODE_LENGTH = 4;
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no 0/O or 1/I/L to avoid mix-ups

// ---------- joining ----------
export const JOIN_TRIES = 3;          // attempts before showing an error
export const JOIN_TIMEOUT_MS = 12000; // per attempt

// ================= TURN RELAY =================
// Phones on mobile data often can't connect to each other directly; a TURN relay fixes that.
// Your relay username/password are NOT stored here. They live in Netlify environment variables
// and are handed to the app by the Netlify Function in netlify/functions/turn.mjs (see README).
export const TURN_ENDPOINT = '/.netlify/functions/turn';
export const TURN_FETCH_TIMEOUT_MS = 3000;   // if the function doesn't answer, continue without it
// ==============================================

const STUN_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];
// free shared fallback relay from PeerJS (often busy)
const FALLBACK_TURN = { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' };

// PeerJS options. relayServers = what the Netlify Function returned (may be empty).
// Add ?ps=host:port to the URL to use your own PeerServer (testing / offline LAN).
export function peerOptions(params, relayServers = []){
  const iceServers = [...STUN_SERVERS, ...relayServers, FALLBACK_TURN];
  const base = { debug: 0, config: { iceServers, sdpSemantics: 'unified-plan' } };
  const ps = params.get('ps');
  if (!ps) return base;
  const [host, port] = ps.split(':');
  return { ...base, host, port: Number(port || 9000), path: '/', secure: location.protocol === 'https:' && params.get('secure') !== '0' };
}
