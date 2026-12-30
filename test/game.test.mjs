// Rules tests. No network, no Cloudflare: just the arithmetic a room depends on.
import assert from 'node:assert/strict';
import {
  ROUNDS,
  botPick,
  cleanName,
  pointsFor,
  roomCode,
  scoreRound,
  standings,
} from '../src/game.js';

const near = (a, b, tol = 1e-9) => Math.abs(a - b) < tol;

// two-thirds of the average
{
  const r = scoreRound([
    { id: 'a', value: 40 },
    { id: 'b', value: 20 },
  ]);
  assert.ok(near(r.average, 30));
  assert.ok(near(r.target, 20));
  assert.deepEqual(r.winnerIds, ['b']);
  assert.equal(r.rows.find((x) => x.id === 'b').points, 5);
}

// everyone picking zero makes zero the target and everyone scores
{
  const r = scoreRound([
    { id: 'a', value: 0 },
    { id: 'b', value: 0 },
    { id: 'c', value: 0 },
  ]);
  assert.equal(r.target, 0);
  assert.equal(r.winnerIds.length, 3);
  assert.ok(r.rows.every((x) => x.points === 5));
}

// bands: 2 -> 5, 5 -> 3, 10 -> 1, beyond -> 0
assert.equal(pointsFor(0), 5);
assert.equal(pointsFor(2), 5);
assert.equal(pointsFor(2.0001), 3);
assert.equal(pointsFor(5), 3);
assert.equal(pointsFor(5.5), 1);
assert.equal(pointsFor(10), 1);
assert.equal(pointsFor(10.4), 0);

// a tie at the top names both winners
{
  const r = scoreRound([
    { id: 'a', value: 10 },
    { id: 'b', value: 30 },
    { id: 'c', value: 20 },
  ]);
  assert.ok(near(r.target, 13.333333333333334));
  assert.deepEqual(r.winnerIds.sort(), ['a']);
}

// empty and single-pick rounds must not throw
assert.equal(scoreRound([]), null);
assert.ok(scoreRound([{ id: 'a', value: 50 }]));

// standings: points, then closeness, then arrival
{
  const rows = standings([
    { id: 'a', points: 6, totalDistance: 9, joinedAt: 1 },
    { id: 'b', points: 6, totalDistance: 3, joinedAt: 2 },
    { id: 'c', points: 11, totalDistance: 40, joinedAt: 3 },
  ]);
  assert.deepEqual(rows.map((r) => r.id), ['c', 'b', 'a']);
}

// bots stay in range and settle lower over time
{
  let early = 0;
  let late = 0;
  for (let seed = 0; seed < 400; seed += 1) {
    early += botPick(1, seed);
    late += botPick(ROUNDS, seed);
    const v = botPick(3, seed);
    assert.ok(Number.isInteger(v) && v >= 0 && v <= 100, `bot pick out of range: ${v}`);
  }
  assert.ok(late < early, `bots should drift lower (early ${early}, late ${late})`);
}

// names are trimmed, capped and de-duplicated
assert.equal(cleanName('  Priya  ', []), 'Priya');
assert.equal(cleanName('<script>', []), 'script');
assert.equal(cleanName('', []), 'Anonymous');
assert.equal(cleanName('Priya', ['priya']), 'Priya 2');
assert.ok(cleanName('x'.repeat(40), []).length <= 14);

// codes are four unambiguous letters
for (let i = 0; i < 200; i += 1) {
  assert.match(roomCode(), /^[A-HJ-NP-Z]{4}$/);
}

console.log('rules: all checks passed');
