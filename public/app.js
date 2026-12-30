// All Hands — client. One screen at a time, driven by whatever the room says.

const $ = (id) => document.getElementById(id);
const SCREENS = ['screen-home', 'screen-name', 'screen-lobby', 'screen-play'];
const PICK_MS = 30000;
const REVEAL_MS = 14000;

const S = {
  code: null,
  mode: 'join',
  me: null,
  name: localStorage.getItem('ah:name') || '',
  state: null,
  ws: null,
  offset: 0,
  retries: 0,
  roundKey: null,
  pickDirty: false,
};

const params = new URLSearchParams(location.search);
const pidKey = (code) => `ah:pid:${code}`;

function show(id) {
  for (const s of SCREENS) $(s).hidden = s !== id;
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

function setConn(ok) {
  const el = $('conn');
  el.textContent = ok ? 'connected' : 'reconnecting';
  el.classList.toggle('is-off', !ok);
}

function send(msg) {
  if (S.ws && S.ws.readyState === WebSocket.OPEN) S.ws.send(JSON.stringify(msg));
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws?room=${S.code}`);
  S.ws = ws;
  ws.onopen = () => {
    S.retries = 0;
    setConn(true);
    send({ t: 'join', name: S.name, playerId: localStorage.getItem(pidKey(S.code)) || null });
  };
  ws.onmessage = (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    handle(msg);
  };
  ws.onclose = () => {
    setConn(false);
    if (S.retries < 15) {
      const wait = Math.min(6000, 400 * 2 ** S.retries);
      S.retries += 1;
      setTimeout(connect, wait);
    }
  };
}

function handle(msg) {
  if (msg.t === 'hello') {
    S.me = msg.you;
    localStorage.setItem(pidKey(S.code), msg.you);
    localStorage.setItem('ah:name', S.name);
    history.replaceState({}, '', `/?r=${S.code}`);
    return;
  }
  if (msg.t === 'gone') {
    S.ws.close();
    show('screen-home');
    $('home-note').textContent = `No room called ${S.code}. Check the code, or start your own.`;
    return;
  }
  if (msg.t === 'full') {
    show('screen-home');
    $('home-note').textContent = 'That room is full.';
    return;
  }
  if (msg.t === 'state') {
    S.offset = msg.state.now - Date.now();
    S.state = msg.state;
    render();
  }
}

function render() {
  const st = S.state;
  if (!st) return;
  if (st.phase === 'lobby') return renderLobby(st);
  renderPlay(st);
}

function me(st) {
  return st.players.find((p) => p.id === S.me) || null;
}

function hostName(st) {
  const h = st.players.find((p) => p.id === st.hostId);
  return h ? h.name : 'the host';
}

function isHost(st) {
  return st.hostId === S.me;
}

function renderLobby(st) {
  show('screen-lobby');
  $('lobby-code').textContent = st.code;
  $('lobby-count').textContent = String(st.counts.players);
  $('lobby-people').replaceChildren(
    ...st.players.map((p) => {
      const li = document.createElement('li');
      const left = document.createElement('span');
      left.textContent = p.name + (p.id === S.me ? ' (you)' : '');
      const right = document.createElement('span');
      right.className = 'tag';
      right.textContent = [p.host ? 'host' : '', p.standin ? 'stand-in' : '', p.connected ? '' : 'away']
        .filter(Boolean)
        .join(' · ');
      li.append(left, right);
      return li;
    }),
  );

  const actions = $('lobby-actions');
  actions.replaceChildren();
  if (isHost(st)) {
    const start = document.createElement('button');
    start.className = 'btn btn--wide';
    start.textContent = 'Start round 1';
    const enough = st.counts.players >= 2 || st.players.length >= 2;
    start.disabled = !enough;
    start.addEventListener('click', () => send({ t: 'start' }));
    actions.append(start);

    if (st.counts.players < 3) {
      const bots = document.createElement('button');
      bots.className = 'btn btn--ghost btn--small';
      bots.textContent = 'Add three stand-ins';
      bots.addEventListener('click', () => send({ t: 'standins' }));
      actions.append(bots);
    }
    $('lobby-note').textContent = enough
      ? 'Start when everyone has joined. Late arrivals sit out the round in progress.'
      : 'One person is not a room. Share the code, or add stand-ins to see how it plays.';
  } else {
    const wait = document.createElement('p');
    wait.className = 'fineprint';
    wait.textContent = `Waiting on ${hostName(st)} to start.`;
    actions.append(wait);
    $('lobby-note').textContent = '';
  }
}

function renderPlay(st) {
  show('screen-play');
  $('round-label').textContent = `Round ${Math.min(st.round, st.rounds)} of ${st.rounds}`;
  $('phase-pick').hidden = st.phase !== 'picking';
  $('phase-reveal').hidden = st.phase !== 'reveal';
  $('phase-final').hidden = st.phase !== 'final';
  $('clock').textContent = st.phase === 'picking' || st.phase === 'reveal' ? '—' : '';
  document.querySelector('.progress').hidden = st.phase === 'final';

  if (st.phase === 'picking') renderPick(st);
  if (st.phase === 'reveal') renderReveal(st);
  if (st.phase === 'final') renderFinal(st);
}

function renderPick(st) {
  const key = `${st.round}`;
  if (S.roundKey !== key) {
    S.roundKey = key;
    S.pickDirty = false;
    $('pick').value = '';
    $('pick-note').textContent = 'Somewhere between 0 and 100. You can change it until the round closes.';
    $('pick-submit').textContent = 'Lock in';
  }

  const mine = me(st);
  const picked = mine && mine.picked;
  $('pick-count').textContent = `${st.counts.picked} of ${st.players.filter((p) => p.connected || p.standin).length}`;
  $('pick-people').replaceChildren(
    ...st.players.map((p) => {
      const li = document.createElement('li');
      const left = document.createElement('span');
      left.textContent = p.name + (p.id === S.me ? ' (you)' : '');
      if (!p.connected && !p.standin) left.className = 'is-out';
      const right = document.createElement('span');
      right.className = 'tag';
      right.textContent = p.picked ? 'in' : 'thinking';
      li.append(left, right);
      return li;
    }),
  );

  if (picked && !S.pickDirty) {
    $('pick-submit').textContent = 'Change it';
    $('pick-note').textContent = `You're in with ${mine.pick}. Change it any time before the round closes.`;
  }
}

function renderReveal(st) {
  const r = st.lastRound;
  const mine = me(st);
  $('reveal-target').textContent = r ? r.target.toFixed(1) : '—';
  $('reveal-average').textContent = r
    ? `Average ${r.average.toFixed(1)} across ${r.rows.length} ${r.rows.length === 1 ? 'pick' : 'picks'}. Two-thirds of that is the target.`
    : 'Nobody picked.';

  const bars = $('chart-bars');
  const max = Math.max(1, ...(r ? r.buckets : [0]));
  bars.replaceChildren(
    ...(r ? r.buckets : []).map((count, i) => {
      const bar = document.createElement('span');
      bar.style.height = '0%';
      requestAnimationFrame(() => {
        bar.style.height = `${count ? Math.max(6, (count / max) * 100) : 0}%`;
      });
      bar.title = `${i * 10}–${i * 10 + 9}: ${count}`;
      return bar;
    }),
  );
  const marker = $('chart-marker');
  const pct = r ? Math.min(99.4, Math.max(0.6, r.target)) : 0;
  marker.style.left = `${pct}%`;
  $('chart-marker-label').textContent = r ? r.target.toFixed(1) : '';

  const winners = r ? st.players.filter((p) => r.winnerIds.includes(p.id)) : [];
  const winningRow = r && winners.length ? r.rows.find((row) => row.id === winners[0].id) : null;
  $('reveal-winner').textContent = winners.length
    ? `${winners.map((w) => w.name).join(' and ')}${winningRow ? ` — ${winningRow.value}, off by ${winningRow.distance.toFixed(1)}` : ''}`
    : 'Nobody';
  $('reveal-yours').textContent =
    mine && mine.pick != null
      ? `You picked ${mine.pick}${mine.lastPoints ? `, ${mine.lastPoints} ${mine.lastPoints === 1 ? 'point' : 'points'}` : ', nothing'}.`
      : 'You sat this round out.';

  $('reveal-standings').replaceChildren(...ledgerRows(st, 6));

  const actions = $('reveal-actions');
  actions.replaceChildren();
  if (isHost(st)) {
    const next = document.createElement('button');
    next.className = 'btn btn--wide';
    next.textContent = st.round >= st.rounds ? 'Final standings' : 'Next round';
    next.addEventListener('click', () => send({ t: 'next' }));
    actions.append(next);
  }
}

function renderFinal(st) {
  const top = st.players[0];
  const tied = st.players.filter((p) => top && p.points === top.points && p.points > 0);
  $('final-winner').textContent = top
    ? tied.length > 1
      ? tied.map((p) => p.name).join(' and ')
      : top.name
    : 'Nobody';
  const field = st.players.length;
  $('final-line').textContent = top
    ? `${top.points} ${top.points === 1 ? 'point' : 'points'} over ${st.rounds} rounds, from ${field} ${field === 1 ? 'player' : 'players'}.`
    : '';
  $('final-standings').replaceChildren(...ledgerRows(st, 40));

  const actions = $('final-actions');
  actions.replaceChildren();
  if (isHost(st)) {
    const again = document.createElement('button');
    again.className = 'btn btn--wide';
    again.textContent = 'Play again';
    again.addEventListener('click', () => send({ t: 'again' }));
    actions.append(again);
  } else {
    const wait = document.createElement('p');
    wait.className = 'fineprint';
    wait.textContent = `Waiting on ${hostName(st)} to call another round.`;
    actions.append(wait);
  }
}

function ledgerRows(st, limit) {
  const rows = st.players.slice(0, limit);
  const mine = me(st);
  if (mine && !rows.includes(mine)) rows.push(mine);
  return rows.map((p) => {
    const li = document.createElement('li');
    if (p.id === S.me) li.className = 'is-me';
    const pos = document.createElement('span');
    pos.className = 'pos';
    pos.textContent = String(p.rank).padStart(2, '0');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = p.name + (p.standin ? ' (stand-in)' : '');
    const lead = document.createElement('span');
    lead.className = 'lead';
    const pts = document.createElement('span');
    pts.className = 'pts';
    pts.textContent = String(p.points);
    li.append(pos, name, lead, pts);
    return li;
  });
}

function tick() {
  const st = S.state;
  if (!st) return;
  if (st.phase !== 'picking' && st.phase !== 'reveal') return;
  const total = st.phase === 'picking' ? PICK_MS : REVEAL_MS;
  const left = Math.max(0, st.endsAt - (Date.now() + S.offset));
  $('clock').textContent = st.phase === 'picking' ? `${Math.ceil(left / 1000)}s` : `${Math.ceil(left / 1000)}s`;
  $('timer-fill').style.width = `${Math.min(100, (left / total) * 100)}%`;
}

// --- wiring ---------------------------------------------------------------

$('create').addEventListener('click', async () => {
  $('create').disabled = true;
  try {
    const res = await fetch('/api/room', { method: 'POST' });
    const { code } = await res.json();
    S.code = code;
    S.mode = 'create';
    $('name-kicker').textContent = `Room ${code}`;
    $('name-submit').textContent = 'Open the room';
    show('screen-name');
    $('name').focus();
  } catch {
    $('home-note').textContent = 'Could not reach the server. Try again.';
  } finally {
    $('create').disabled = false;
  }
});

$('join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = $('code').value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) {
    $('home-note').textContent = 'Codes are four letters.';
    return;
  }
  S.code = code;
  S.mode = 'join';
  $('name-kicker').textContent = `Room ${code}`;
  $('name-submit').textContent = 'Enter the room';
  show('screen-name');
  $('name').focus();
});

$('name-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = $('name').value.trim();
  if (!name) {
    $('name').focus();
    return;
  }
  S.name = name;
  show('screen-lobby');
  $('lobby-code').textContent = S.code;
  connect();
});

$('pick-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const raw = $('pick').value.trim();
  const value = Number(raw);
  if (!/^\d{1,3}$/.test(raw) || value < 0 || value > 100) {
    $('pick-note').textContent = 'A whole number from 0 to 100.';
    return;
  }
  S.pickDirty = true;
  send({ t: 'pick', value });
  $('pick-note').textContent = 'Sending…';
  $('pick').blur();
});

$('pick').addEventListener('input', () => {
  S.pickDirty = true;
});

$('copy-link').addEventListener('click', async () => {
  const link = `${location.origin}/?r=${S.code}`;
  try {
    await navigator.clipboard.writeText(link);
    $('copy-link').textContent = 'Link copied';
  } catch {
    $('copy-link').textContent = link;
  }
});

setInterval(tick, 250);

// --- boot -----------------------------------------------------------------

(function boot() {
  const code = (params.get('r') || '').toUpperCase();
  $('name').value = S.name;
  if (code && /^[A-Z]{4}$/.test(code)) {
    S.code = code;
    S.mode = 'join';
    if (S.name && localStorage.getItem(pidKey(code))) {
      show('screen-lobby');
      $('lobby-code').textContent = code;
      connect();
    } else {
      $('name-kicker').textContent = `Room ${code}`;
      show('screen-name');
    }
  } else {
    show('screen-home');
  }
})();
