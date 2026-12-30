# All Hands

A game about reading the room. Everyone picks a whole number from 0 to 100, the target is two-thirds of the room's average, and the closest picks take the points. Six rounds, then someone is top of the room.

**Play it:** https://all-hands.rajashekarreddy99668.workers.dev

Start a room, share the four-letter code, everyone joins from their own phone. No account, no app install, no build step.

## Why this game

The brief asks for something that works for a small team and also survives the whole office. That rules out anything turn-based (one person plays while thirty watch) and anything that pairs people up (odd numbers, uneven rounds, someone always sits out). What scales is a round where every player answers the same question at the same moment with one thumb, and the answer is only interesting because of everyone else in the room.

Two-thirds of the average is the smallest game I know with that property. One number per person, no content to write, no waiting on stragglers: the room commits together and the reveal is about the room, not the app. It also has a real skill in it. Round one everyone aims at the obvious. By round four they are aiming at what they think the room will think.

Points are banded, not winner-takes-the-round: within 2 of the target scores 5, within 5 scores 3, within 10 scores 1. With forty people in a room, one winner per round leaves thirty-nine people with nothing to look at.

## How it works

- A Cloudflare Worker serves the page and upgrades a WebSocket per player. No framework, no build step, no dependencies in the client.
- One Durable Object per room holds that room: players, picks, scores, the clock. The average is computed in one place, so no phone is ever the referee and a dropped connection can't change anyone's score.
- The room runs itself: 30 seconds to pick, 14 seconds on the reveal, then the next round. It closes the round early once everyone is in. The host can skip the reveal, and the host role moves on if the host drops.
- Rejoining works. The browser keeps a player id, so a phone that sleeps mid-round comes back to the same score.
- A late joiner watches the round in progress and is dealt into the next one.

## What I'd do next

- Team scores, so departments can play against each other inside one room.
- A "join the biggest room" list, so an office of sixty doesn't have to read a code off a slide.
- A history screen for the round-by-round targets.

## Running it

```
npm install
npx wrangler dev      # local, http://localhost:8787
npx wrangler deploy   # needs a Cloudflare account
```

Tests:

```
node test/game.test.mjs                                   # the rules, no network
node test/live.mjs https://your-worker.workers.dev        # drives a real room over WebSocket
```

## One thing to know

A room with one person in it can add three stand-ins from the lobby, so you can see a round play without rounding up colleagues. They are labelled as stand-ins on the scoreboard, and their picks come from a few fixed depths of reasoning.
