// Game rules, kept free of anything Cloudflare-shaped so the tests can drive
// whole rounds without a network.

export const ROUNDS = 6;
export const PICK_MIN = 0;
export const PICK_MAX = 100;
export const PICK_SECONDS = 30;
export const REVEAL_SECONDS = 14;
export const BOTS = 3;

// Points are banded instead of rank based. In a room of forty, "closest takes
// it" leaves thirty-nine people with nothing to look at on the reveal; bands
// keep a dozen of them in the running without handing out points for noise.
const BANDS = [
  [2, 5],
  [5, 3],
  [10, 1],
];

export function pointsFor(distance) {
  for (const [band, points] of BANDS) {
    if (distance <= band + 1e-9) return points;
  }
  return 0;
}

export function scoreRound(picks) {
  const played = picks.filter((p) => Number.isFinite(p.value));
  if (!played.length) return null;
  const average = played.reduce((sum, p) => sum + p.value, 0) / played.length;
  const target = (average * 2) / 3;
  const rows = played.map((p) => {
    const distance = Math.abs(p.value - target);
    return { id: p.id, value: p.value, distance, points: pointsFor(distance) };
  });
  const best = Math.min(...rows.map((r) => r.distance));
  const winnerIds = rows.filter((r) => Math.abs(r.distance - best) < 1e-9).map((r) => r.id);
  return { average, target, rows, winnerIds };
}

export function standings(players) {
  return players
    .slice()
    .sort(
      (a, b) =>
        b.points - a.points ||
        a.totalDistance - b.totalDistance ||
        a.joinedAt - b.joinedAt,
    );
}

// Stand-ins exist so one person can open the link and still see the game work.
// They reason at a few different depths and drift lower as rounds go on.
const BOT_DEPTHS = [0.5, 0.33, 0.22, 0.15, 0.4];

export function botPick(round, seed) {
  const depth = BOT_DEPTHS[Math.floor(rand(seed) * BOT_DEPTHS.length)];
  const base = 100 * depth;
  const jitter = (rand(seed + 1) - 0.5) * 14 * (1 - (round - 1) / 12);
  const value = Math.round(Math.min(PICK_MAX, Math.max(PICK_MIN, base + jitter)));
  return value;
}

function rand(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export function roomCode(rand2 = Math.random) {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 4; i += 1) code += letters[Math.floor(rand2() * letters.length)];
  return code;
}

export function cleanName(raw, taken) {
  const base = String(raw || '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, 14) || 'Anonymous';
  let name = base;
  let n = 2;
  while (taken.includes(name.toLowerCase())) {
    name = `${base.slice(0, 12)} ${n}`;
    n += 1;
  }
  return name;
}
