/* global io, confetti */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const storage = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* abaikan */ } }
  };

  // Kunci admin untuk mengontrol server yang di-hosting: buka dashboard sekali dengan ?key=KUNCI, lalu disimpan di browser.
  const urlParams = new URLSearchParams(location.search);
  if (urlParams.has('key')) {
    storage.set('giveawayKey', urlParams.get('key'));
    urlParams.delete('key');
    const rest = urlParams.toString();
    history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  }
  // window.GIVEAWAY_SERVER diisi config.js (kosong = server yang sama dengan halaman ini).
  const socket = io(window.GIVEAWAY_SERVER || undefined, { auth: { key: storage.get('giveawayKey') || '' } });

  const params = new URLSearchParams(location.search);
  const participants = new Map();

  let state = null;
  let claimDeadline = 0;
  let claimTimerHandle = null;
  let lastBeepSecond = 0;
  let shownWinnerKey = '';     // drawId yang kartunya sedang tampil
  let celebratedDraw = '';
  let verifiedDraw = '';
  let expiredDraw = '';
  let elimDraw = '';        // drawId yang animasi eliminasinya sedang/sudah diputar
  let elimTimers = [];
  let elimView = null;
  let arenaNodes = null;    // kartu di arena sejak eliminasi dimulai (null = arena bukan hasil eliminasi)
  let arenaCount = 0;
  let idleQueued = false;
  let firstState = true;

  /* -------------------------------------------------------------- AUDIO */

  const audio = (() => {
    let ctx = null;
    let master = null;
    let muted = params.get('sound') === '0' || storage.get('muted') === '1';

    function ensure() {
      if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        ctx = new AudioCtx();
        master = ctx.createGain();
        master.gain.value = muted ? 0 : 0.7;
        master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }

    function tone(freq, { at = 0, dur = 0.12, type = 'sine', gain = 0.3, slideTo = null } = {}) {
      if (muted || !ensure() || ctx.state !== 'running') return;
      const t = ctx.currentTime + at;
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(gain, t + 0.01);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(amp).connect(master);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }

    function noise({ at = 0, dur = 0.05, gain = 0.2, freq = 180 } = {}) {
      if (muted || !ensure() || ctx.state !== 'running') return;
      const t = ctx.currentTime + at;
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
      const source = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const amp = ctx.createGain();
      source.buffer = buffer;
      filter.type = 'lowpass';
      filter.frequency.value = freq * 4;
      amp.gain.value = gain;
      source.connect(filter).connect(amp).connect(master);
      source.start(t);
    }

    return {
      unlock: ensure,
      get muted() { return muted; },
      toggle() {
        muted = !muted;
        storage.set('muted', muted ? '1' : '0');
        ensure();
        if (master) master.gain.value = muted ? 0 : 0.7;
        return muted;
      },
      join() {
        tone(320, { dur: 0.1, slideTo: 760, gain: 0.25 });                       // pop
        tone(988, { at: 0.08, dur: 0.09, type: 'square', gain: 0.09 });          // koin
        tone(1319, { at: 0.16, dur: 0.28, type: 'square', gain: 0.09 });
      },
      hop(progress) {
        tone(500 + progress * 700, { dur: 0.04, type: 'triangle', gain: 0.12 });
      },
      elim(progress) {
        tone(620 - progress * 240, { dur: 0.16, type: 'sawtooth', gain: 0.16, slideTo: 150 }); // tiket disobek
        noise({ dur: 0.09, gain: 0.16, freq: 700 });
      },
      drumroll(seconds) {
        for (let t = 0; t < seconds; t += 0.055) noise({ at: t, dur: 0.06, gain: 0.08 + 0.2 * (t / seconds) });
      },
      fanfare() {
        const notes = [[523, 0], [659, 0.13], [784, 0.26], [1047, 0.4], [784, 0.62], [1047, 0.76]];
        notes.forEach(([f, at]) => tone(f, { at, dur: 0.22, type: 'sawtooth', gain: 0.16 }));
        [523, 659, 784, 1047].forEach((f) => tone(f, { at: 0.95, dur: 1.1, type: 'triangle', gain: 0.2 }));
        noise({ at: 0.95, dur: 0.6, gain: 0.15, freq: 1500 });
      },
      verified() {
        [784, 988, 1319, 1568].forEach((f, i) => tone(f, { at: i * 0.09, dur: 0.3, type: 'triangle', gain: 0.25 }));
      },
      expired() {
        tone(220, { dur: 0.35, type: 'sawtooth', gain: 0.2, slideTo: 140 });
        tone(165, { at: 0.35, dur: 0.6, type: 'sawtooth', gain: 0.2, slideTo: 80 });
      },
      beep() { tone(1200, { dur: 0.09, type: 'square', gain: 0.1 }); }
    };
  })();

  // Browser baru mengizinkan suara setelah ada interaksi. OBS biasanya langsung mengizinkan.
  ['pointerdown', 'keydown'].forEach((name) => window.addEventListener(name, () => audio.unlock()));
  audio.unlock();

  /* ------------------------------------------------------------- HELPER */

  let toastTimer = null;
  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
  }

  function send(event, payload) {
    if (!socket.connected) {
      toast('Server tidak terhubung. Pastikan "npm start" masih berjalan.');
      return;
    }
    socket.emit(event, payload ?? {}, (result) => {
      if (result && !result.ok) toast(result.error);
    });
  }

  function initialAvatar(name) {
    const span = document.createElement('span');
    span.className = 'avatar';
    span.textContent = Array.from(name || '?')[0];
    return span;
  }

  function avatar(person) {
    if (!person.avatar) return initialAvatar(person.nickname);
    const img = document.createElement('img');
    img.className = 'avatar';
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.replaceWith(initialAvatar(person.nickname)), { once: true });
    img.src = person.avatar;
    return img;
  }

  function textEl(tag, text, className) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  /* ------------------------------------------------------------ PESERTA */

  function participantItem(person) {
    const li = document.createElement('li');
    li.title = `@${person.uniqueId}`;
    li.append(avatar(person), textEl('span', person.nickname));
    return li;
  }

  function updateCount() {
    const el = $('participantCount');
    el.textContent = participants.size;
    el.classList.remove('bump');
    void el.offsetWidth; // ulangi animasi
    el.classList.add('bump');
    $('participantEmpty').textContent = 'Belum ada peserta.';
    $('participantEmpty').hidden = participants.size > 0;
    updateControls();
    renderEstimate();
    queueIdleArena();
  }

  function floatBadge(person) {
    const layer = $('floatLayer');
    if (layer.childElementCount >= 7) layer.firstElementChild.remove();
    const badge = document.createElement('div');
    badge.className = 'float-badge';
    badge.append(avatar(person), textEl('span', `${person.nickname} ikut`, 'name'));
    badge.style.left = `${Math.random() * Math.max(0, window.innerWidth - 240) + 4}px`;
    badge.style.top = `${window.innerHeight * (0.55 + Math.random() * 0.32)}px`;
    badge.addEventListener('animationend', () => badge.remove());
    layer.append(badge);
  }

  socket.on('participants', (list) => {
    participants.clear();
    list.forEach((p) => participants.set(p.key, p));
    $('participantList').replaceChildren(...[...list].reverse().map(participantItem));
    updateCount();
  });

  let lastJoinSound = 0;
  socket.on('participant:joined', ({ participant }) => {
    if (participants.has(participant.key)) return;
    participants.set(participant.key, participant);
    $('participantList').prepend(participantItem(participant));
    updateCount();
    floatBadge(participant);
    if (Date.now() - lastJoinSound > 120) {
      lastJoinSound = Date.now();
      audio.join();
    }
  });

  /* ----------------------------------------------------------- ELIMINASI */

  function tileEl(person, className = '') {
    const tile = document.createElement('div');
    tile.className = `tile ${className}`.trim();
    if (person.key) tile.dataset.key = person.key;
    if (person.uniqueId) tile.title = `${person.nickname} (@${person.uniqueId})`;
    tile.append(avatar(person), textEl('span', person.nickname, 'nm'));
    return tile;
  }

  // Cari ukuran kotak persegi terbesar agar SEMUA kartu muat di arena tanpa scroll.
  function layoutArena() {
    const arena = $('arena');
    const count = Math.max(1, arenaCount);
    const style = getComputedStyle(arena);
    const width = arena.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height = arena.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (width <= 0 || height <= 0) return;
    const gap = count > 150 ? 2 : count > 60 ? 4 : 6;
    let best = { size: 0, cols: 1 };
    for (let cols = 1; cols <= count; cols += 1) {
      const rows = Math.ceil(count / cols);
      const size = Math.min((width - gap * (cols - 1)) / cols, (height - gap * (rows - 1)) / rows);
      if (size > best.size) best = { size, cols };
    }
    const size = Math.max(4, Math.min(140, Math.floor(best.size)));
    arena.style.setProperty('--s', `${size}px`);
    arena.style.setProperty('--gap', `${gap}px`);
    arena.style.gridTemplateColumns = `repeat(${best.cols}, ${size}px)`;
    arena.style.gridAutoRows = `${size}px`;
    arena.classList.toggle('compact', size < 66); // terlalu kecil untuk nama: tampil avatar saja (nama di tooltip)
  }

  function setArena(nodes) {
    arenaCount = nodes.length;
    $('arena').replaceChildren(...nodes);
    layoutArena();
  }

  function showIdleArena() {
    arenaNodes = null;
    const nodes = [...participants.values()].map((p) => tileEl(p));
    if (nodes.length === 0) nodes.push(tileEl({ nickname: 'Menunggu nama', avatar: '' }, 'ghost'));
    setArena(nodes);
    $('remainingBox').hidden = true;
    $('machineCaption').textContent = participants.size ? `${participants.size} peserta siap dielim` : 'Menunggu peserta...';
  }

  // Banyak peserta bisa masuk bersamaan: gabungkan jadi satu render per frame.
  function queueIdleArena() {
    if (idleQueued) return;
    idleQueued = true;
    requestAnimationFrame(() => {
      idleQueued = false;
      if (state && state.phase === 'idle') showIdleArena();
    });
  }

  function stopElimination() {
    elimTimers.forEach(clearTimeout);
    elimTimers = [];
    elimView = null;
    $('machine').classList.remove('eliminating');
  }

  const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Hapus kartu dari arena lalu hitung ulang ukuran kotak (yang tersisa membesar).
  // Posisi kartu yang tersisa dianimasikan (FLIP) supaya tidak melompat.
  function removeNodes(nodes, animate) {
    const arena = $('arena');
    const gone = new Set(nodes);
    const survivors = [...arena.children].filter((node) => !gone.has(node));
    const animated = animate && !prefersReducedMotion() && survivors.length <= 400;
    const before = animated ? new Map(survivors.map((node) => [node, node.getBoundingClientRect()])) : null;

    nodes.forEach((node) => node.remove());
    arenaCount = survivors.length;
    layoutArena();
    if (!before) return;

    survivors.forEach((node) => {
      const a = before.get(node);
      const b = node.getBoundingClientRect();
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      const scale = a.width / b.width;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(scale - 1) < 0.01) return;
      node.style.transition = 'none';
      node.style.transformOrigin = 'top left';
      node.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
    });
    arena.getBoundingClientRect(); // paksa browser menghitung posisi awal
    requestAnimationFrame(() => survivors.forEach((node) => {
      if (!node.style.transform) return;
      node.style.transition = 'transform 0.5s ease';
      node.style.transform = '';
    }));
  }

  const targetsFor = (from, to) => elimView.tiles
    .map((tile, i) => ({ tile, node: elimView.nodes[i] }))
    .filter(({ tile }) => tile.rank >= from && tile.rank < to)
    .map(({ node }) => node);

  function updateRemaining(count) {
    const left = elimView.total - count;
    const counter = $('remainingCount');
    counter.textContent = left;
    counter.classList.remove('bump');
    void counter.offsetWidth;
    counter.classList.add('bump');
    $('machineCaption').textContent = left === 1 ? 'Tinggal satu...' : 'Eliminasi berjalan...';
  }

  // Tersingkir sampai hitungan "count". animate=false untuk langkah yang sudah lewat (halaman dibuka terlambat).
  function eliminateUpTo(count, animate) {
    if (!elimView || count <= elimView.count) return;
    const batch = targetsFor(elimView.count, count);
    elimView.count = count;
    elimView.hop?.classList.remove('hop');
    batch.forEach((node) => {
      node.classList.remove('target', 'hop');
      node.dataset.out = '1';
    });
    updateRemaining(count);
    if (animate && !prefersReducedMotion()) {
      batch.forEach((node) => node.classList.add('out'));
      setTimeout(() => removeNodes(batch, true), 900);
    } else {
      removeNodes(batch, false);
    }
  }

  // Sorotan loncat acak di antara peserta yang masih ada, makin lambat, lalu mendarat di yang akan tersingkir.
  function runPick(targets, hopMs) {
    const pool = elimView.nodes.filter((node) => !node.dataset.out);
    const hops = Math.max(8, Math.min(28, Math.round(hopMs / 55)));
    let previous = null;
    for (let j = 1; j <= hops; j += 1) {
      const last = j === hops;
      elimTimers.push(setTimeout(() => {
        if (!elimView) return;
        let node = targets[0];
        if (!last) {
          do { node = pool[Math.floor(Math.random() * pool.length)]; } while (pool.length > 1 && node === previous);
        }
        previous?.classList.remove('hop');
        previous = node;
        node.classList.add('hop');
        elimView.hop = node;
        audio.hop(j / hops);
        if (last) {
          node.classList.remove('hop');
          showTargets(targets);
        }
      }, hopMs * (j / hops) ** 2.2));
    }
  }

  function showTargets(targets) {
    targets.forEach((node) => node.classList.add('target'));
  }

  function startElimination(elim, elapsedMs) {
    stopElimination();
    const { tiles, total, schedule } = elim;
    const nodes = tiles.map((person) => tileEl(person));
    arenaNodes = nodes;
    setArena(nodes);
    elimView = { tiles, total, nodes, count: 0, hop: null };

    $('remainingBox').hidden = false;
    $('remainingCount').textContent = total;
    $('machineCaption').textContent = 'Eliminasi berjalan...';
    $('machine').classList.add('eliminating');

    // Langkah yang sudah lewat (mis. halaman dibuka di tengah proses) langsung diterapkan tanpa animasi.
    const past = schedule.filter((step) => step.at <= elapsedMs);
    if (past.length) eliminateUpTo(past[past.length - 1].eliminated, false);

    let from = elimView.count;
    schedule.filter((step) => step.at > elapsedMs).forEach((step) => {
      const targets = targetsFor(from, step.eliminated);
      const pickMs = step.at - step.pickAt;
      const hopMs = Math.max(300, pickMs - 450); // 450 ms terakhir: sasaran berkedip sebelum tersingkir
      const untilPick = step.pickAt - elapsedMs;
      if (untilPick >= 0) {
        elimTimers.push(setTimeout(() => runPick(targets, hopMs), untilPick));
        if (pickMs >= 2000) elimTimers.push(setTimeout(() => audio.drumroll(Math.min(2.2, pickMs / 1000)), untilPick));
      } else {
        showTargets(targets); // sudah di tengah fase memilih: langsung tunjukkan sasarannya
      }
      elimTimers.push(setTimeout(() => {
        eliminateUpTo(step.eliminated, true);
        audio.elim(step.eliminated / Math.max(1, total - 1));
      }, step.at - elapsedMs));
      from = step.eliminated;
    });
    if (elapsedMs < 1000) audio.drumroll(1.0);
  }

  function showResultOnArena(winner) {
    $('remainingBox').hidden = true;
    if (arenaNodes) {
      // Arena masih menampilkan hasil eliminasi: sorot yang bertahan sampai akhir.
      arenaNodes.forEach((node) => {
        if (node.dataset.key === winner.key) node.classList.add('win');
      });
    } else {
      setArena([tileEl(winner, 'win')]);
    }
    $('machineCaption').textContent = `Bertahan sampai akhir: ${winner.nickname}`;
  }

  /* --------------------------------------------------- PEMENANG & TIMER */

  function fireConfetti() {
    if (typeof confetti !== 'function') return; // CDN tidak bisa dimuat (offline)
    const colors = ['#ffc933', '#ff6b57', '#f5f1e6'];
    const base = { colors, zIndex: 50, disableForReducedMotion: true };
    confetti({ ...base, particleCount: 160, spread: 100, origin: { y: 0.6 } });
    setTimeout(() => confetti({ ...base, particleCount: 80, angle: 60, spread: 70, origin: { x: 0, y: 0.75 } }), 300);
    setTimeout(() => confetti({ ...base, particleCount: 80, angle: 120, spread: 70, origin: { x: 1, y: 0.75 } }), 500);
  }

  function stopClaimTimer() {
    clearInterval(claimTimerHandle);
    claimTimerHandle = null;
  }

  function renderTimer() {
    const remaining = Math.max(0, claimDeadline - Date.now());
    const seconds = Math.ceil(remaining / 1000);
    const total = state.claimDuration * 1000;
    $('timerText').textContent = seconds;
    $('timerText').classList.toggle('urgent', seconds <= 5 && seconds > 0);
    $('timerBar').style.transform = `scaleX(${Math.min(1, remaining / total)})`;
    if (seconds <= 5 && seconds > 0 && seconds !== lastBeepSecond) {
      lastBeepSecond = seconds;
      audio.beep();
    }
  }

  function setBackgroundInert(value) {
    document.querySelector('header').inert = value;
    document.querySelector('main').inert = value;
  }

  function renderWinner() {
    const { phase, winner, drawId } = state;
    const visible = winner && (phase === 'claiming' || phase === 'verified' || phase === 'expired');
    const modal = $('winnerModal');

    if (!visible) {
      const wasOpen = !modal.hidden;
      modal.hidden = true;
      setBackgroundInert(false);
      if (wasOpen && !document.body.classList.contains('overlay')) setTimeout(() => $('drawBtn').focus(), 100);
      shownWinnerKey = '';
      stopClaimTimer();
      return;
    }

    const isNewCard = shownWinnerKey !== drawId;
    if (isNewCard) {
      shownWinnerKey = drawId;
      $('winnerAvatar').replaceChildren(avatar(winner));
      $('winnerName').textContent = winner.nickname;
      $('winnerUsername').textContent = `@${winner.uniqueId}`;
      showResultOnArena(winner);
    }
    modal.hidden = false;
    setBackgroundInert(true);
    // Fokus ke kartu, bukan ke tombol, agar Enter tidak memicu Elim ulang tanpa sengaja.
    if (isNewCard || !modal.contains(document.activeElement)) $('winnerCard').focus();

    $('claimBox').hidden = phase !== 'claiming';
    $('verifiedBox').hidden = phase !== 'verified';
    $('expiredBox').hidden = phase !== 'expired';
    $('againBtn').hidden = phase === 'verified';
    $('closeWinnerBtn').hidden = phase === 'claiming';
    $('cancelDrawBtn').hidden = phase !== 'claiming';

    stopClaimTimer();
    if (phase === 'claiming') {
      claimDeadline = Date.now() + state.claimRemainingMs;
      renderTimer();
      claimTimerHandle = setInterval(renderTimer, 100);
      if (celebratedDraw !== drawId) {
        celebratedDraw = drawId;
        lastBeepSecond = 0;
        audio.fanfare();
        fireConfetti();
      }
    } else if (phase === 'verified' && verifiedDraw !== drawId) {
      verifiedDraw = drawId;
      if (!firstState) {
        audio.verified();
        fireConfetti();
      }
    } else if (phase === 'expired' && expiredDraw !== drawId) {
      expiredDraw = drawId;
      if (!firstState) audio.expired();
    }
  }

  /* ----------------------------------------------------------- TAMPILAN */

  function renderHistory() {
    const items = state.history.map((h) => {
      const li = document.createElement('li');
      const time = new Date(h.wonAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      const who = textEl('span', h.nickname, 'who');
      who.title = `@${h.uniqueId}`;
      li.append(avatar(h), who, textEl('time', `Sah ${time}`));
      return li;
    });
    $('historyList').replaceChildren(...items);
    $('historyEmpty').hidden = items.length > 0;
  }

  function updateControls() {
    if (!state) return;
    const busy = state.phase === 'eliminating' || state.phase === 'claiming';
    const canDraw = !busy && participants.size > 0;
    const canAgain = (state.phase === 'claiming' || state.phase === 'expired') && participants.size > 0;
    $('drawBtn').disabled = !canDraw;
    $('againBtn').disabled = !canAgain;
  }

  // Perkiraan lama eliminasi; rumusnya sama dengan jadwal di server.js.
  function estimateSeconds(count, perRound, speed) {
    if (count < 2) return 0;
    const factor = { pelan: 1.6, normal: 1, cepat: 0.6 }[speed] ?? 1;
    let remaining = count;
    let t = Math.round(1200 * factor);
    let lastAt = 0;
    while (remaining > 1) {
      const last3 = remaining <= 3;
      const batch = last3 ? 1 : Math.max(1, Math.min(perRound, remaining - 3));
      lastAt = t + Math.round((last3 ? 2600 : 1600) * factor);
      t = lastAt + Math.round((last3 ? 1800 : 800) * factor);
      remaining -= batch;
    }
    return Math.round((lastAt + Math.round(2200 * factor)) / 1000);
  }

  function renderEstimate() {
    if (!state) return;
    const seconds = estimateSeconds(participants.size, state.perRound, state.speed);
    const text = seconds >= 90 ? `${Math.floor(seconds / 60)} mnt ${seconds % 60} dtk` : `${seconds} dtk`;
    $('estimateHint').textContent = seconds ? `Perkiraan durasi eliminasi: ${text} untuk ${participants.size} peserta.` : '';
  }

  function renderConnection() {
    const { status, message, viewers, username } = state.connection;
    const labels = { connected: 'Connected', connecting: 'Connecting...', disconnected: 'Disconnected', error: 'Error' };
    $('statusPill').className = `pill ${status}`;
    $('statusText').textContent = status === 'connected' ? `LIVE @${username}` : labels[status];
    $('viewerCount').textContent = viewers === null ? '–' : viewers.toLocaleString('id-ID');
    $('statusMessage').textContent = message;
    $('statusMessage').classList.toggle('is-error', status === 'error');
    $('connectBtn').disabled = status === 'connecting';
    $('disconnectBtn').disabled = status !== 'connected' && status !== 'connecting';
    if (username && document.activeElement !== $('usernameInput') && !$('usernameInput').value) {
      $('usernameInput').value = username;
    }
  }

  socket.on('state', (next) => {
    state = next;
    renderConnection();
    $('keywordLabel').textContent = state.keyword;
    if (document.activeElement !== $('keywordInput')) $('keywordInput').value = state.keyword;
    if (document.activeElement !== $('durationInput')) $('durationInput').value = state.claimDuration;
    if (document.activeElement !== $('speedInput')) $('speedInput').value = state.speed;
    if (document.activeElement !== $('perRoundInput')) $('perRoundInput').value = state.perRound;
    renderEstimate();
    renderHistory();

    if (state.phase === 'eliminating') {
      if (elimDraw !== state.drawId) {
        elimDraw = state.drawId;
        startElimination(state.elim, state.elimElapsedMs);
      }
    } else {
      stopElimination();
      if (state.phase === 'idle') {
        elimDraw = '';
        showIdleArena();
      }
    }

    renderWinner();
    updateControls();
    firstState = false;
  });

  socket.on('disconnect', () => {
    $('statusPill').className = 'pill error';
    $('statusText').textContent = 'Server terputus';
    $('serverNotice').hidden = false;
    stopClaimTimer();
    stopElimination();
  });

  // Tampilan yang dibuka lewat tunnel publik hanya bisa melihat; kontrol disembunyikan.
  socket.on('role', ({ canControl }) => document.body.classList.toggle('view-only', !canControl));

  socket.on('connect', () => {
    $('serverNotice').hidden = true;
    elimDraw = '';
  });

  /* ------------------------------------------------------------ OVERLAY */

  function setOverlay(mode) {
    const body = document.body;
    body.classList.remove('overlay', 'overlay-transparent', 'overlay-green');
    document.documentElement.style.colorScheme = mode ? 'normal' : '';
    if (mode) body.classList.add('overlay', `overlay-${mode}`);

    const url = new URL(location.href);
    if (mode) url.searchParams.set('overlay', mode);
    else url.searchParams.delete('overlay');
    history.replaceState(null, '', url);

    if (state && state.phase === 'idle') showIdleArena();
  }

  $('overlayTransparentBtn').addEventListener('click', () => setOverlay('transparent'));
  $('overlayGreenBtn').addEventListener('click', () => setOverlay('green'));
  // Tidak ada bar kontrol di overlay. Esc keluar dari mode overlay di tab dashboard.
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (document.body.classList.contains('overlay')) setOverlay(null);
    else if (!$('winnerModal').hidden) closeWinnerCard();
  });

  function closeWinnerCard() {
    if (state.phase !== 'claiming') send('winner:dismiss');
    else if (window.confirm('Batalkan undian ini? Pemenang dikembalikan ke daftar peserta.')) send('winner:cancel');
  }

  /* ------------------------------------------------------------ KONTROL */

  function renderMute() {
    ['muteBtn', 'cardMuteBtn'].forEach((id) => {
      $(id).textContent = audio.muted ? 'Suara: mati' : 'Suara: nyala';
      $(id).setAttribute('aria-pressed', String(audio.muted));
    });
  }
  [$('muteBtn'), $('cardMuteBtn')].forEach((btn) => btn.addEventListener('click', () => {
    audio.toggle();
    renderMute();
  }));

  $('connectForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const username = $('usernameInput').value.trim().replace(/^@+/, '');
    if (!username) {
      toast('Isi username TikTok dulu.');
      return;
    }
    $('usernameInput').value = username;
    send('tiktok:connect', { username });
  });
  $('disconnectBtn').addEventListener('click', () => send('tiktok:disconnect'));

  // Kata kunci tersimpan otomatis saat host selesai mengetik.
  let keywordTimer = null;
  $('keywordInput').addEventListener('input', () => {
    clearTimeout(keywordTimer);
    keywordTimer = setTimeout(() => {
      const keyword = $('keywordInput').value.trim();
      if (keyword) send('settings:update', { keyword });
    }, 600);
  });
  $('keywordInput').addEventListener('blur', () => {
    if (state && !$('keywordInput').value.trim()) $('keywordInput').value = state.keyword;
  });
  $('perRoundInput').addEventListener('change', () => send('settings:update', { perRound: $('perRoundInput').value }));
  $('speedInput').addEventListener('change', () => send('settings:update', { speed: $('speedInput').value }));
  $('durationInput').addEventListener('change', () => send('settings:update', { claimDuration: $('durationInput').value }));

  $('drawBtn').addEventListener('click', () => send('draw:start'));
  $('againBtn').addEventListener('click', () => send('draw:again'));
  $('closeWinnerBtn').addEventListener('click', () => send('winner:dismiss'));
  $('cancelDrawBtn').addEventListener('click', closeWinnerCard);
  $('resetBtn').addEventListener('click', () => {
    if (window.confirm('Hapus semua peserta ronde ini?')) send('participants:reset');
  });
  $('clearHistoryBtn').addEventListener('click', () => {
    if (window.confirm('Hapus riwayat pemenang? Mereka bisa ikut dan menang lagi.')) send('history:clear');
  });
  $('demoAddBtn').addEventListener('click', () => send('demo:add'));
  $('demoClaimBtn').addEventListener('click', () => send('demo:claim'));

  renderMute();
  new ResizeObserver(layoutArena).observe($('arena'));
  showIdleArena();
  const initialOverlay = params.get('overlay');
  if (initialOverlay === 'transparent' || initialOverlay === 'green') setOverlay(initialOverlay);
})();
