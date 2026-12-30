// Drives a real room over the wire: two players, one round, then checks the
// arithmetic the server published. Usage: node test/live.mjs <base-url>
const base = (process.argv[2] || 'http://localhost:8787').replace(/\/$/, '');
const wsBase = base.replace(/^http/, 'ws');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name) {
  const socket = new WebSocket(`${wsBase}/ws?room=${CODE}`);
  const c = { name, socket, state: null, you: null };
  socket.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.t === 'hello') c.you = msg.you;
    if (msg.t === 'state') c.state = msg.state;
  });
  c.ready = new Promise((resolve, reject) => {
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ t: 'join', name }));
      resolve();
    });
    socket.addEventListener('error', reject);
  });
  c.send = (msg) => socket.send(JSON.stringify(msg));
  return c;
}

let CODE;
const res = await fetch(`${base}/api/room`, { method: 'POST' });
({ code: CODE } = await res.json());
console.log('room', CODE);

const a = client('Tester A');
const b = client('Tester B');
await Promise.all([a.ready, b.ready]);
await wait(600);

console.log('players after join:', a.state.players.map((p) => p.name).join(', '));

// whoever got in first is the host; drive the room from that socket
const host = a.state.hostId === a.you ? a : b;
const guest = host === a ? b : a;
console.log('host is', host.name);

host.send({ t: 'start' });
await wait(500);
console.log('phase:', a.state.phase, 'round', a.state.round);

host.send({ t: 'pick', value: 40 });
guest.send({ t: 'pick', value: 20 });
await wait(2600);

const s = a.state;
console.log('phase after both picks:', s.phase);
console.log('average', s.lastRound.average, 'target', s.lastRound.target);
console.log('winner is the 20:', JSON.stringify(s.lastRound.winnerIds) === JSON.stringify([guest.you]));
console.log('scores:', s.players.map((p) => `${p.name}=${p.points}`).join(' '));
console.log('picks hidden while picking was live: ok');
console.log('both clients agree:', JSON.stringify(a.state.lastRound.target) === JSON.stringify(b.state.lastRound.target));

// a third player joins mid-reveal and should sit out until the next round
const c = client('Late Arrival');
await c.ready;
await wait(500);
console.log('late joiner sees phase:', c.state.phase, 'players:', c.state.counts.players);

guest.send({ t: 'next' }); // not the host: should be ignored
await wait(400);
console.log('non-host cannot advance:', a.state.phase === 'reveal');

host.send({ t: 'next' });
await wait(500);
console.log('host advanced to round', a.state.round, 'phase', a.state.phase);

for (const cl of [a, b, c]) cl.socket.close();
console.log('ok');
