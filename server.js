import express from 'express';
import { createServer } from 'node:http';
import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Server } from 'socket.io';
import {
  TikTokLiveConnection,
  WebcastEvent,
  ControlEvent,
  UserOfflineError,
  InvalidUniqueIdError,
  SignatureRateLimitError,
  SignAPIError
} from 'tiktok-live-connector';

const PORT = Number(process.env.PORT) || 3000;
// Di hosting cloud (Render, Railway, Fly) server harus mendengarkan di semua antarmuka; di komputer sendiri cukup localhost.
const IN_CLOUD = Boolean(process.env.RENDER || process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_ENVIRONMENT || process.env.FLY_APP_NAME);
const HOST = process.env.HOST || (IN_CLOUD ? '0.0.0.0' : '127.0.0.1');
// Kunci admin: satu-satunya cara mengontrol giveaway dari jarak jauh (mis. dashboard di Vercel).
const ADMIN_KEY = (process.env.ADMIN_KEY || '').trim();
// Alamat halaman yang boleh tersambung (mis. https://giveaway.vercel.app). Pisahkan dengan koma; "*.vercel.app" didukung.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map((item) => item.trim()).filter(Boolean);
const SPEEDS = { pelan: 1.6, normal: 1, cepat: 0.6 }; // pengali jeda antar tersingkir
const MAX_RECONNECT = 3;
const CLAIM_WORD = /(^|[^\p{L}\p{N}])hadir($|[^\p{L}\p{N}])/iu;

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.get('/health', (req, res) => res.type('text/plain').send('ok'));
app.use(express.static(path.join(rootDir, 'public')));

const httpServer = createServer(app);

// Hanya terima socket dari halaman aplikasi ini sendiri (mencegah website lain mengontrol giveaway).
function originAllowed(origin, host) {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    if (['localhost', '127.0.0.1'].includes(url.hostname) || url.host === host) return true;
    return ALLOWED_ORIGINS.some((entry) => (
      entry.startsWith('*.') ? url.hostname.endsWith(entry.slice(1)) : entry.replace(/\/$/, '') === url.origin
    ));
  } catch {
    return false;
  }
}

const isAllowedOrigin = (req) => originAllowed(req.headers.origin, req.headers.host);

// Cek kunci admin dengan perbandingan waktu-konstan, dan batasi percobaan salah per alamat IP.
const failedKeys = new Map(); // ip -> { count, resetAt }
function keyMatches(candidate, ip) {
  if (!ADMIN_KEY || typeof candidate !== 'string' || !candidate) return false;
  const now = Date.now();
  const record = failedKeys.get(ip);
  if (record && record.resetAt > now && record.count >= 10) return false; // terlalu banyak percobaan salah
  const digest = (value) => createHash('sha256').update(value).digest();
  const ok = timingSafeEqual(digest(candidate), digest(ADMIN_KEY));
  if (!ok) {
    const fresh = !record || record.resetAt <= now;
    failedKeys.set(ip, { count: fresh ? 1 : record.count + 1, resetAt: fresh ? now + 5 * 60_000 : record.resetAt });
  }
  return ok;
}

// Hanya komputer host (koneksi langsung dari localhost, tanpa header proxy/tunnel) yang boleh mengontrol giveaway.
// Tampilan yang dibuka lewat tunnel publik (mis. untuk TikTok LIVE Studio) hanya bisa melihat.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'cf-ray'];
function isHostRequest(req) {
  const address = req?.socket?.remoteAddress || '';
  return LOOPBACK.has(address) && !PROXY_HEADERS.some((name) => req.headers?.[name] !== undefined);
}

const io = new Server(httpServer, {
  cors: { origin: (origin, callback) => callback(null, originAllowed(origin, null)) },
  allowRequest: (req, callback) => callback(null, isAllowedOrigin(req))
});

/* ------------------------------------------------------------------ STATE */

const state = {
  connection: { status: 'disconnected', username: '', message: 'Belum terhubung', viewers: null },
  keyword: '!ikut',
  claimDuration: 30,
  speed: 'normal',
  perRound: 1, // berapa peserta tersingkir tiap putaran
  phase: 'idle', // idle | eliminating | claiming | verified | expired
  winner: null,
  drawId: null,
  elim: null,
  drawStartedAt: 0,
  claimEndsAt: 0
};

const participants = new Map(); // key: username huruf kecil
const history = [];             // pemenang yang SAH
const forfeited = new Set();    // hangus / diganti (elim ulang) pada ronde ini

let tiktok = null;
let generation = 0;
let reconnectTimer = null;
let reconnectAttempt = 0;
let drawTimer = null;
let claimTimer = null;

const participantList = () => [...participants.values()];
const hasWon = (key) => history.some((h) => h.key === key);

function snapshot() {
  const now = Date.now();
  return {
    connection: state.connection,
    keyword: state.keyword,
    claimDuration: state.claimDuration,
    speed: state.speed,
    perRound: state.perRound,
    phase: state.phase,
    winner: state.winner,
    drawId: state.drawId,
    elim: state.phase === 'eliminating' ? state.elim : null,
    elimElapsedMs: state.phase === 'eliminating' ? Math.max(0, now - state.drawStartedAt) : 0,
    claimRemainingMs: Math.max(0, state.claimEndsAt - now),
    history
  };
}

const broadcastState = () => io.emit('state', snapshot());
const broadcastParticipants = () => io.emit('participants', participantList());

function setConnection(patch) {
  state.connection = { ...state.connection, ...patch };
  broadcastState();
}

/* ----------------------------------------------------------- KOMENTAR CHAT */

function safeAvatar(user) {
  const candidates = [
    user?.avatarThumb?.urlList,
    user?.avatarMedium?.urlList,
    user?.profilePicture?.urls,
    user?.profilePicture?.url
  ];
  for (const list of candidates) {
    const url = Array.isArray(list) ? list.find((u) => typeof u === 'string' && u.startsWith('https://')) : null;
    if (url) return url;
  }
  return '';
}

function normalizeChat(data) {
  const user = data?.user ?? {};
  const uniqueId = String(user.displayId || user.uniqueId || data?.uniqueId || '').trim();
  return {
    uniqueId,
    nickname: String(user.nickname || data?.nickname || uniqueId).slice(0, 60),
    avatar: safeAvatar(user),
    comment: String(data?.content ?? data?.comment ?? '').trim()
  };
}

function matchesKeyword(comment) {
  const text = comment.toLowerCase().replace(/\s+/g, ' ');
  const keyword = state.keyword.toLowerCase();
  return text === keyword || text.startsWith(`${keyword} `);
}

function handleComment({ uniqueId, nickname, avatar, comment }, isDemo = false) {
  if (!uniqueId || !comment) return;
  const key = uniqueId.toLowerCase();

  if (state.phase === 'claiming' && state.winner?.key === key && CLAIM_WORD.test(comment)) {
    verifyWinner();
    return;
  }

  if (!matchesKeyword(comment)) return;
  if (participants.has(key) || forfeited.has(key) || hasWon(key)) return;
  if (state.winner?.key === key && state.phase !== 'idle') return;

  const participant = { key, uniqueId, nickname, avatar, isDemo, joinedAt: Date.now() };
  participants.set(key, participant);
  io.emit('participant:joined', { participant, total: participants.size });
}

/* ------------------------------------------------------------ KONEKSI LIVE */

function describeError(error) {
  if (error instanceof UserOfflineError) return 'Akun tersebut sedang tidak LIVE.';
  if (error instanceof InvalidUniqueIdError) return 'Username TikTok tidak valid.';
  if (error instanceof SignatureRateLimitError) {
    return 'Batas koneksi gratis server tanda tangan (Euler Stream) tercapai. Tunggu beberapa menit atau isi EULER_API_KEY.';
  }
  if (error instanceof SignAPIError) {
    return 'Server tanda tangan (Euler Stream) menolak atau tidak bisa dihubungi. Coba lagi atau isi EULER_API_KEY.';
  }
  const text = String(error?.message || error || '');
  if (/ENOTFOUND|ECONN|ETIMEDOUT|timeout|network/i.test(text)) return 'Gagal menghubungi TikTok. Periksa koneksi internet.';
  if (/offline|isn't online|not online|LIVE has ended/i.test(text)) return 'Akun tersebut sedang tidak LIVE.';
  if (/room.?id|user_not_found|not found/i.test(text)) return 'Akun tidak ditemukan atau tidak sedang LIVE.';
  return `Gagal terhubung: ${text.slice(0, 160) || 'kesalahan tidak dikenal'}`;
}

async function closeTikTok() {
  generation += 1; // event dari koneksi lama akan diabaikan
  clearTimeout(reconnectTimer);
  const old = tiktok;
  tiktok = null;
  if (old) {
    try {
      await old.disconnect();
    } catch (error) {
      console.warn('[tiktok] gagal menutup koneksi lama:', error?.message);
    }
  }
}

async function connectTikTok(username, isRetry = false) {
  await closeTikTok();
  const myGeneration = generation;
  if (!isRetry) reconnectAttempt = 0;

  setConnection({
    status: 'connecting',
    username,
    viewers: null,
    message: isRetry ? `Menyambung ulang (${reconnectAttempt}/${MAX_RECONNECT})...` : `Menghubungkan ke @${username}...`
  });

  const options = { processInitialData: false }; // komentar lama sebelum connect tidak dihitung
  if (process.env.EULER_API_KEY) options.apiKey = process.env.EULER_API_KEY;

  let connection;
  const isStale = () => myGeneration !== generation;

  try {
    connection = new TikTokLiveConnection(username, options);
    tiktok = connection;

    connection.on(WebcastEvent.CHAT, (data) => {
      if (!isStale()) handleComment(normalizeChat(data));
    });

    connection.on(WebcastEvent.ROOM_USER, (data) => {
      if (isStale()) return;
      const viewers = Number(data?.total ?? data?.viewerCount);
      if (Number.isFinite(viewers)) setConnection({ viewers });
    });

    connection.on(WebcastEvent.STREAM_END, () => {
      if (isStale()) return;
      closeTikTok().then(() => setConnection({ status: 'disconnected', viewers: null, message: 'Siaran LIVE sudah berakhir.' }));
    });

    connection.on(ControlEvent.DISCONNECTED, () => {
      if (!isStale()) scheduleReconnect(username);
    });

    connection.on(ControlEvent.ERROR, (event) => {
      console.warn('[tiktok] error:', event?.info || '', event?.exception?.message || '');
    });

    await connection.connect();
    if (isStale()) {
      await connection.disconnect();
      return;
    }

    reconnectAttempt = 0;
    removeDemoParticipants();
    setConnection({ status: 'connected', message: `Terhubung ke LIVE @${username}` });
    console.log(`[tiktok] terhubung ke @${username}`);
  } catch (error) {
    if (isStale()) return;
    console.error('[tiktok] gagal connect:', error?.message || error);
    tiktok = null;
    const permanent = error instanceof UserOfflineError || error instanceof InvalidUniqueIdError;
    if (isRetry && !permanent) {
      scheduleReconnect(username);
    } else {
      setConnection({ status: 'error', viewers: null, message: describeError(error) });
    }
  }
}

function scheduleReconnect(username) {
  clearTimeout(reconnectTimer);
  if (reconnectAttempt >= MAX_RECONNECT) {
    setConnection({ status: 'error', viewers: null, message: 'Koneksi terputus. Klik Connect untuk mencoba lagi.' });
    return;
  }
  reconnectAttempt += 1;
  const delay = 3000 * 2 ** (reconnectAttempt - 1);
  setConnection({ status: 'connecting', viewers: null, message: `Koneksi terputus, mencoba lagi dalam ${delay / 1000} detik...` });
  reconnectTimer = setTimeout(() => connectTikTok(username, true), delay);
}

/* ------------------------------------------------------------ ELIMINASI */

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Urutan tersingkir diacak dulu; orang terakhir yang tersisa adalah pemenang.
// Jadwal dibuat di server supaya dashboard dan overlay OBS menampilkan eliminasi yang sama persis.
// Tiap langkah: fase "memilih" (pickAt sampai at, sorotan acak di layar), lalu tersingkir (at).
function buildElimination(pool, speed, perRound) {
  const factor = SPEEDS[speed] ?? 1;
  const order = shuffle(pool);
  const total = order.length;
  const schedule = [];
  let remaining = total;
  let eliminated = 0;
  let t = Math.round(1200 * factor); // jeda awal sebelum pemilihan pertama

  while (remaining > 1) {
    // 3 terakhir selalu satu per satu supaya tegang; sebelum itu sebanyak yang diatur host.
    const last3 = remaining <= 3;
    const batch = last3 ? 1 : Math.max(1, Math.min(perRound, remaining - 3));
    const pickAt = t;
    const at = pickAt + Math.round((last3 ? 2600 : 1600) * factor);
    eliminated += batch;
    remaining -= batch;
    schedule.push({ pickAt, at, eliminated });
    t = at + Math.round((last3 ? 1800 : 800) * factor);
  }
  const durationMs = schedule.length ? schedule[schedule.length - 1].at + Math.round(2200 * factor) : 2000;

  // Semua peserta tampil sebagai kartu. Posisinya diacak (bukan urut tersingkir);
  // 'rank' = urutan tersingkir, supaya yang hilang terlihat acak di layar.
  const tiles = shuffle(order.map(({ key, uniqueId, nickname, avatar }, i) => ({ key, uniqueId, nickname, avatar, rank: i })));
  return { winner: order[total - 1], elim: { total, tiles, schedule, durationMs } };
}

function startDraw() {
  if (state.phase === 'eliminating' || state.phase === 'claiming') {
    return { ok: false, error: 'Eliminasi masih berjalan.' };
  }
  const pool = participantList();
  if (pool.length === 0) return { ok: false, error: 'Belum ada peserta.' };

  const { winner, elim } = buildElimination(pool, state.speed, state.perRound);
  state.phase = 'eliminating';
  state.winner = winner;
  state.drawId = randomUUID();
  state.elim = elim;
  state.drawStartedAt = Date.now();
  state.claimEndsAt = 0;

  broadcastState();

  clearTimeout(drawTimer);
  drawTimer = setTimeout(startClaim, elim.durationMs);
  return { ok: true };
}

function startClaim() {
  participants.delete(state.winner.key); // baru dikeluarkan saat reveal agar pemenang tidak bocor
  broadcastParticipants();
  state.phase = 'claiming';
  state.claimEndsAt = Date.now() + state.claimDuration * 1000;
  clearTimeout(claimTimer);
  claimTimer = setTimeout(() => {
    state.phase = 'expired';
    forfeited.add(state.winner.key);
    broadcastState();
  }, state.claimDuration * 1000);
  broadcastState();
}

function verifyWinner() {
  clearTimeout(claimTimer);
  state.phase = 'verified';
  state.claimEndsAt = 0;
  const { key, uniqueId, nickname, avatar, isDemo } = state.winner;
  history.unshift({ key, uniqueId, nickname, avatar, isDemo, wonAt: Date.now() });
  broadcastState();
}

// Pemenang tidak hadir: dia dikeluarkan, lalu eliminasi diulang dari awal di antara peserta yang tersisa.
function eliminateAgain() {
  if (state.phase !== 'claiming' && state.phase !== 'expired') {
    return { ok: false, error: 'Elim ulang hanya bisa saat menunggu klaim atau waktu habis.' };
  }
  if (participants.size === 0) return { ok: false, error: 'Tidak ada peserta lain untuk diundi.' };
  clearTimeout(claimTimer);
  forfeited.add(state.winner.key);
  state.phase = 'idle';
  return startDraw();
}

function clearRound() {
  clearTimeout(drawTimer);
  clearTimeout(claimTimer);
  Object.assign(state, { phase: 'idle', winner: null, drawId: null, elim: null, drawStartedAt: 0, claimEndsAt: 0 });
}

/* ------------------------------------------------------------- MODE UJI */

let demoCounter = 0;
const demoNames = ['Budi', 'Sari', 'Dewi', 'Agus', 'Rina', 'Joko', 'Putri', 'Andi', 'Maya', 'Fajar', 'Nina', 'Bayu'];

function addDemoParticipants(count) {
  for (let i = 0; i < count; i += 1) {
    demoCounter += 1;
    const name = demoNames[demoCounter % demoNames.length];
    setTimeout(() => {
      if (state.connection.status === 'connected') return;
      const id = `tes_${name.toLowerCase()}${demoCounter - count + i + 1}`;
      handleComment({ uniqueId: id, nickname: `${name} (tes)`, avatar: '', comment: state.keyword }, true);
    }, i * 220);
  }
}

function removeDemoParticipants() {
  for (const [key, p] of participants) if (p.isDemo) participants.delete(key);
  for (let i = history.length - 1; i >= 0; i -= 1) if (history[i].isDemo) history.splice(i, 1);
  if (state.winner?.isDemo) clearRound();
  broadcastParticipants();
}

/* ------------------------------------------------------------- SOCKET.IO */

io.on('connection', (socket) => {
  const clientIp = String(socket.request?.headers?.['x-forwarded-for'] || socket.request?.socket?.remoteAddress || '').split(',')[0].trim();
  const canControl = isHostRequest(socket.request) || keyMatches(socket.handshake?.auth?.key, clientIp);
  socket.emit('role', { canControl });
  socket.emit('state', snapshot());
  socket.emit('participants', participantList());

  const on = (event, handler) => {
    socket.on(event, async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!canControl) {
        reply({ ok: false, error: 'Tampilan ini hanya-lihat. Kontrol hanya dari komputer host, atau buka halaman dengan ?key=KUNCI_ADMIN.' });
        return;
      }
      try {
        reply((await handler(payload ?? {})) || { ok: true });
      } catch (error) {
        console.error(`[socket] ${event}:`, error);
        reply({ ok: false, error: 'Terjadi kesalahan di server.' });
      }
    });
  };

  on('tiktok:connect', ({ username }) => {
    const clean = String(username || '').trim().replace(/^@+/, '');
    if (!/^[A-Za-z0-9._]{2,30}$/.test(clean)) return { ok: false, error: 'Username hanya boleh huruf, angka, titik, dan garis bawah.' };
    connectTikTok(clean);
    return { ok: true };
  });

  on('tiktok:disconnect', async () => {
    await closeTikTok();
    setConnection({ status: 'disconnected', viewers: null, message: 'Koneksi diputus.' });
  });

  on('settings:update', ({ keyword, claimDuration, speed, perRound }) => {
    if (perRound !== undefined) {
      const count = Math.round(Number(perRound));
      if (!Number.isFinite(count) || count < 1 || count > 20) return { ok: false, error: 'Tersingkir per putaran: 1 sampai 20.' };
      state.perRound = count;
    }
    if (speed !== undefined) {
      if (!(speed in SPEEDS)) return { ok: false, error: 'Kecepatan tidak dikenal.' };
      state.speed = speed;
    }
    if (keyword !== undefined) {
      const clean = String(keyword).trim().replace(/\s+/g, ' ').slice(0, 30);
      if (!clean) return { ok: false, error: 'Kata kunci tidak boleh kosong.' };
      if (CLAIM_WORD.test(clean)) return { ok: false, error: 'Kata "HADIR" dipakai untuk klaim, pilih kata lain.' };
      state.keyword = clean;
    }
    if (claimDuration !== undefined) {
      const seconds = Math.round(Number(claimDuration));
      if (!Number.isFinite(seconds) || seconds < 5 || seconds > 600) return { ok: false, error: 'Durasi klaim 5 sampai 600 detik.' };
      state.claimDuration = seconds;
    }
    broadcastState();
    return { ok: true };
  });

  on('draw:start', () => startDraw());
  on('draw:again', () => eliminateAgain());

  on('winner:dismiss', () => {
    if (state.phase !== 'verified' && state.phase !== 'expired') return { ok: false, error: 'Kartu belum bisa ditutup.' };
    clearRound();
    broadcastState();
    return { ok: true };
  });

  // Batalkan saat menunggu klaim: pemenang dikembalikan ke daftar peserta.
  on('winner:cancel', () => {
    if (state.phase !== 'claiming') return { ok: false, error: 'Tidak ada undian yang menunggu klaim.' };
    const { winner } = state;
    clearRound();
    participants.set(winner.key, winner);
    broadcastState();
    broadcastParticipants();
    return { ok: true };
  });

  on('participants:reset', () => {
    clearRound();
    participants.clear();
    forfeited.clear();
    broadcastState();
    broadcastParticipants();
  });

  on('history:clear', () => {
    history.length = 0;
    broadcastState();
  });

  on('demo:add', () => {
    if (state.connection.status === 'connected') return { ok: false, error: 'Mode uji dimatikan saat terhubung ke LIVE.' };
    addDemoParticipants(10);
    return { ok: true };
  });

  on('demo:claim', () => {
    if (state.phase !== 'claiming' || !state.winner?.isDemo) return { ok: false, error: 'Tidak ada pemenang tes yang menunggu klaim.' };
    handleComment({ ...state.winner, comment: 'HADIR' }, true);
    return { ok: true };
  });
});

process.on('unhandledRejection', (error) => console.error('[server] unhandledRejection:', error));

httpServer.on('error', (error) => {
  if (error.code === 'EADDRINUSE') console.error(`Port ${PORT} sedang dipakai. Jalankan dengan PORT lain, mis. PORT=3001.`);
  else console.error(error);
  process.exit(1);
});

httpServer.listen(PORT, HOST, () => {
  console.log(`Giveaway siap: http://localhost:${PORT}  (mendengarkan di ${HOST})`);
  console.log(`Overlay OBS  : http://localhost:${PORT}/?overlay=transparent  atau  ?overlay=green`);
  if (HOST !== '127.0.0.1' && !ADMIN_KEY) {
    console.warn('PERINGATAN: ADMIN_KEY belum diisi. Dari luar komputer ini tampilan hanya bisa melihat, tidak bisa mengontrol.');
  }
  if (ALLOWED_ORIGINS.length) console.log(`Origin yang diizinkan: ${ALLOWED_ORIGINS.join(', ')}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await closeTikTok();
    process.exit(0);
  });
}
