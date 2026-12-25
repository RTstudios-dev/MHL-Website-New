// Built from analysis/, match-view/ and mhl-match/ with: node mhl-match/build.mjs. Change the sources there, not this file.

// ../analysis/motion.js
var unturn = (q, o, x, y, z, out) => {
  const a = -q[o], b = -q[o + 1], c = -q[o + 2], w = q[o + 3];
  const tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
  out[0] = x + w * tx + b * tz - c * ty;
  out[1] = y + w * ty + c * tx - a * tz;
  out[2] = z + w * tz + a * ty - b * tx;
  return out;
};
function indexAt(track2, ms) {
  let low = -1, high = track2.count - 1;
  while (low < high) {
    const m = low + high + 1 >> 1;
    if (track2.times[m] <= ms) low = m;
    else high = m - 1;
  }
  return low;
}
function positionAt(track2, ms) {
  const i = indexAt(track2, ms);
  if (i < 0 || ms > track2.times[track2.count - 1] + 60) return null;
  const j = Math.min(i + 1, track2.count - 1), span = track2.times[j] - track2.times[i], f = span > 0 && span < 500 ? (ms - track2.times[i]) / span : 0;
  return [0, 1, 2].map((k) => track2.position[i * 3 + k] + (track2.position[j * 3 + k] - track2.position[i * 3 + k]) * f);
}
function flight(puck) {
  const { drag, gravity } = puck;
  const slowed = (t) => drag > 0 ? (1 - Math.exp(-drag * t)) / drag : t;
  return {
    /** Where it is t seconds later: [x, y, z]. low: the height it lies at. */
    at(p, v, t, low) {
      const s = slowed(t), y = p[1] + v[1] * s - (drag > 0 ? gravity / drag * (t - s) : gravity * t * t / 2);
      return [p[0] + v[0] * s, Math.max(low, y), p[2] + v[2] * s];
    },
    /** Seconds until it has gone this far at this speed, or Infinity when it stops before. */
    time(distance, speed) {
      if (speed <= 0 || distance < 0 || drag > 0 && distance >= speed / drag) return Infinity;
      return drag > 0 ? -Math.log(1 - distance * drag / speed) / drag : distance / speed;
    },
    /** Its speed t seconds earlier. */
    before: (speed, t) => speed * Math.exp(drag * t),
    /** Seconds until it is this slow. */
    until: (from, to) => from <= to ? 0 : drag > 0 ? Math.log(from / to) / drag : Infinity
  };
}

// ../analysis/touches.js
var STEPS = 6;
var SIZES = {
  stick: { blade: [[-0.04, -1.1], [0.13, -1.05], [0.5, -1.55], [0.3, -1.62]], half: 0.024, shaft: [-1.1, 1.18], shaftRadius: 0.03 },
  skater: { halfWidth: 0.38, height: 1.85, halfDepth: 0.35 },
  goalie: { halfWidth: 0.52, height: 1.85, halfDepth: 0.42 },
  down: { halfWidth: 1.35, height: 0.5, halfDepth: 0.35 }
  // a goalie on the ice, legs out to both sides
};
function toOutline(corners, y, z) {
  let inside = true, best = Infinity, side = 0;
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i], b = corners[(i + 1) % corners.length], dy = b[0] - a[0], dz = b[1] - a[1], py = y - a[0], pz = z - a[1];
    const turn = Math.sign(dy * pz - dz * py);
    if (turn) {
      if (side && turn !== side) inside = false;
      side = turn;
    }
    const f = Math.min(1, Math.max(0, (py * dy + pz * dz) / (dy * dy + dz * dz)));
    best = Math.min(best, Math.hypot(py - dy * f, pz - dz * f));
  }
  return inside ? 0 : best;
}
var toBox = (l, box) => Math.hypot(Math.max(0, Math.abs(l[0]) - box.halfWidth), Math.max(0, l[1] - box.height, -l[1]), Math.max(0, Math.abs(l[2]) - box.halfDepth));
var own = [0, 0, 0];
function stickGap(size, l) {
  const blade = Math.hypot(Math.max(0, Math.abs(l[0]) - size.half), toOutline(size.blade, l[1], l[2]));
  const z = Math.min(size.shaft[1], Math.max(size.shaft[0], l[2]));
  return Math.min(blade, Math.max(0, Math.hypot(l[0], l[1], l[2] - z) - size.shaftRadius));
}
function findTouches(puck, objects, game, sizes = SIZES) {
  const n2 = puck.count - 1, T = puck.times, P = puck.position, { radius, height, gravity, drag } = game.puck, low = height / 2;
  const V = new Float32Array(Math.max(0, n2) * 3), dt = (i) => Math.max(1e-3, (T[i + 1] - T[i]) / 1e3);
  for (let i = 0; i < n2; i++) for (let k = 0; k < 3; k++) V[i * 3 + k] = (P[i * 3 + 3 + k] - P[i * 3 + k]) / dt(i);
  const kink = new Float32Array(n2 + 1), rise = new Float32Array(n2 + 1);
  for (let i = 1; i < n2; i++) {
    const s = (dt(i) + dt(i - 1)) / 2, keep = Math.exp(-drag * s), a = i * 3, b = a - 3;
    kink[i] = Math.hypot(V[a] - V[b] * keep, V[a + 2] - V[b + 2] * keep);
    rise[i] = V[a + 1] - (V[b + 1] - gravity * s);
  }
  const speed = (i) => Math.hypot(V[i * 3], V[i * 3 + 1], V[i * 3 + 2]);
  const bump = (i) => i > 0 && i < n2 && kink[i] > 0.7 + 0.03 * speed(Math.max(0, i - 1));
  const at = [0, 0, 0];
  let first = 1;
  function gapIn(i, track2, gap) {
    const k = indexAt(track2, T[i]);
    if (k < 0 || track2.times[k] < T[i] - 100) return Infinity;
    const m = Math.min(k + 1, track2.count - 1), span = track2.times[m] - track2.times[k];
    const dx = P[i * 3] - track2.position[k * 3], dz = P[i * 3 + 2] - track2.position[k * 3 + 2], reach = 3.2 + speed(i) * dt(i);
    if (dx * dx + dz * dz > reach * reach) return Infinity;
    const knocked = bump(i) || bump(i + 1);
    let best = Infinity;
    for (let s = 0; s <= STEPS; s++) {
      const f = s / STEPS, ms = T[i] + (T[i + 1] - T[i]) * f, g = span > 0 ? Math.min(1, Math.max(0, (ms - track2.times[k]) / span)) : 0, near = g < 0.5 ? k : m;
      for (let way = 0; way < (knocked ? 3 : 1); way++) {
        if (way === 1 && i === 0 || way === 2 && i + 1 >= n2) continue;
        const t = way === 1 ? f * dt(i) : (f - 1) * dt(i);
        for (let c = 0; c < 3; c++) {
          const straight = P[i * 3 + c] + (P[i * 3 + 3 + c] - P[i * 3 + c]) * f;
          const p = way === 0 ? straight : way === 1 ? P[i * 3 + c] + V[i * 3 - 3 + c] * t : P[i * 3 + 3 + c] + V[i * 3 + 3 + c] * t;
          at[c] = (c === 1 ? Math.max(low, p) : p) - track2.position[k * 3 + c] - (track2.position[m * 3 + c] - track2.position[k * 3 + c]) * g;
        }
        const here = gap(unturn(track2.rotation, near * 4, at[0], at[1], at[2], own), track2, near);
        if (here < best - 0.02) {
          best = here;
          first = f;
        }
      }
    }
    return best;
  }
  const stick = (l) => stickGap(sizes.stick, l);
  const body = (l, track2, k) => {
    const goalie = track2.player && track2.player.goalie, stands = toBox(l, goalie ? sizes.goalie : sizes.skater);
    return goalie && track2.state && track2.state[k * 3] & 1 ? Math.min(stands, toBox(l, sizes.down)) : stands;
  };
  const posts = [];
  function frameGap(i, net) {
    let best = Infinity;
    for (let way = 0; way < 3; way++) for (let s = 0; s <= STEPS; s++) {
      if (way === 1 && i === 0 || way === 2 && i + 1 >= n2) continue;
      const f = s / STEPS, t = way === 1 ? f * dt(i) : (f - 1) * dt(i);
      const p = [0, 1, 2].map((c) => way === 0 ? P[i * 3 + c] + (P[i * 3 + 3 + c] - P[i * 3 + c]) * f : way === 1 ? P[i * 3 + c] + V[i * 3 - 3 + c] * t : P[i * 3 + 3 + c] + V[i * 3 + 3 + c] * t);
      const x = Math.abs(p[0] - net.x), y = Math.max(low, p[1]), z = p[2] - net.z;
      const post = y < net.height ? Math.hypot(x - net.halfWidth, z) - radius : Infinity, bar = x < net.halfWidth ? Math.hypot(y - net.height, z) - radius * 0.7 : Infinity;
      best = Math.min(best, (post < bar ? post : bar) - net.tube);
    }
    return best;
  }
  const touches = [], open = /* @__PURE__ */ new Map();
  for (let i = 0; i < n2; i++) {
    const knocked = bump(i) || bump(i + 1), hits = [];
    for (const track2 of objects) {
      const isStick = track2.kind === "stick", gap = gapIn(i, track2, isStick ? stick : body);
      if (gap > 0.7) continue;
      const skater = !isStick && !(track2.player && track2.player.goalie);
      const touching = gap < radius + (isStick ? 0.03 : -0.05) && (knocked || !skater), could = knocked && gap < radius + (isStick ? 0.16 : track2.player && track2.player.goalie ? 0.35 : 0.2);
      if (touching || could) hits.push({ track: track2, stick: isStick, gap, sure: touching, when: first });
    }
    for (const net of game.nets) if (knocked && Math.abs(P[i * 3 + 2] - net.z) < 2.5 && Math.abs(P[i * 3] - net.x) < net.halfWidth + 2) {
      const gap = frameGap(i, net);
      const sure = hits.some((h) => h.sure && h.gap < radius);
      if (gap < (sure ? 0.02 : 0.06)) {
        if (!posts.length || posts[posts.length - 1].i < i - 1) posts.push({ i, ms: T[i], net });
        if (!sure) hits.length = 0;
      }
    }
    if (!hits.some((h) => h.sure) && hits.length > 1) {
      hits.sort((a, b) => a.gap - b.gap);
      hits.length = 1;
    }
    for (const h of hits) {
      let t = open.get(h.track);
      if (!t || t.j < i - 1 && (T[i] - T[t.j + 1] > 100 || touches.some((o) => o !== t && o.j > t.j))) {
        t = { track: h.track, player: h.track.player, stick: h.stick, i, j: i, gap: h.gap, when: h.when };
        open.set(h.track, t);
        touches.push(t);
      }
      t.j = i;
      t.gap = Math.min(t.gap, h.gap);
    }
  }
  touches.sort((a, b) => a.i - b.i || a.when - b.when);
  return { velocity: V, kink, rise, bump, touches, posts, speed };
}

// ../analysis/shots.js
var BESIDE = 1.25;
var SLOW = 0.25;
var CONTROL = 500;
var REACH = 3;
var HANDS = 1.2;
var NOBODY = { count: 0, times: [], position: [] };
function findShots(game, puck, found, { inPlay, goals }) {
  const { velocity: V, kink, touches, posts } = found, T = puck.times, P = puck.position, n2 = puck.count - 1;
  const fly = flight(game.puck), low = game.puck.height / 2, shots = [];
  const bodies = game.tracks.filter((t) => t.kind === "body" && t.player && t.count);
  const bodyOf = (player, ms) => bodies.find((t) => t.player === player && t.times[0] <= ms && t.times[t.count - 1] >= ms - 60) || NOBODY;
  const place = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], move = (i) => [V[i * 3], V[i * 3 + 1], V[i * 3 + 2]];
  const netAgainst = (team) => game.nets.find((net) => net.team !== team);
  const line = (net) => net.z - net.facing * (net.line || 0);
  const ahead = (net, p) => (p[2] - line(net)) * net.facing, closing = (net, v) => -v[2] * net.facing;
  function crossing2(net, p, v) {
    const t = fly.time(ahead(net, p), closing(net, v));
    if (t === Infinity || t > fly.until(Math.hypot(v[0], v[2]), SLOW)) return null;
    const q = fly.at(p, v, t, low), side = Math.abs(q[0] - net.x), over = q[1] - (net.opening || net.height);
    return { x: q[0] - net.x, y: q[1], t, in: side <= net.halfWidth && over <= 0, near: side <= net.halfWidth + BESIDE && over <= BESIDE };
  }
  function leaving(j) {
    let a = Math.min(j, n2 - 1);
    while (a < n2 - 1 && a < j + 2 && !begins.has(a) && !begins.has(a + 1) && kink[a + 1] > 0.5 + 0.02 * found.speed(a)) a++;
    return { i: a, p: place(a), v: move(a) };
  }
  function passing(i) {
    const p = place(i), v = move(i), speed = Math.hypot(...v), from = positionAt(bodyOf(shot.player, T[i]), T[i]);
    if (speed < SLOW || from && Math.hypot(p[0] - from[0], p[1] - from[1] - HANDS, p[2] - from[2]) < REACH) return false;
    return bodies.some((t) => {
      if (t.player.team !== shot.player.team || t.player === shot.player) return false;
      const at = positionAt(t, T[i]);
      if (!at) return false;
      const go = ((at[0] - p[0]) * v[0] + (at[1] + HANDS - p[1]) * v[1] + (at[2] - p[2]) * v[2]) / speed;
      return go > 0 && Math.hypot(p[0] + v[0] / speed * go - at[0], p[1] + v[1] / speed * go - at[1] - HANDS, p[2] + v[2] / speed * go - at[2]) < REACH;
    });
  }
  let last = null, shot = null, stopper = null, isSave = false, flying = false, held = /* @__PURE__ */ new Set(), dead = null, now = 0;
  const lastOf = /* @__PURE__ */ new Map();
  const start = (touch, way, target, onTarget) => {
    if (shot && shot.player !== touch.player) commit();
    shot = { player: touch.player, touch, way, target, onTarget, post: null };
    flying = true;
  };
  function commit(result, by, endMs) {
    if (shot) shots.push({ ...shot, result: result || (shot.post ? "post" : "wide"), by: by || null, endMs: endMs ?? now });
    shot = null;
    flying = false;
  }
  function confirm() {
    const by = stopper, kind = isSave ? "saved" : by.player.goalie ? null : "blocked";
    stopper = null;
    commit(kind, by, by.ms);
  }
  function release(t, way) {
    const net = netAgainst(t.player.team), c = net && crossing2(net, way.p, way.v);
    if (c && c.near) start(t, way, c, c.in);
    else flying = false;
    return c;
  }
  const reset = () => {
    last = shot = stopper = null;
    flying = false;
  };
  const begins = /* @__PURE__ */ new Map(), ends = /* @__PURE__ */ new Map(), hits = new Map(posts.map((p) => [p.i, p]));
  for (const t of touches) {
    (begins.get(t.i) || begins.set(t.i, []).get(t.i)).push(t);
    (ends.get(t.j) || ends.set(t.j, []).get(t.j)).push(t);
  }
  const goalAt = /* @__PURE__ */ new Map();
  for (const goal of goals) goalAt.set(goal.i, goal);
  for (let i = 0; i < n2; i++) {
    now = T[i];
    const goal = goalAt.get(i);
    if (dead && !goal) {
      if (inPlay(T[i]) && ahead(dead, place(i)) < 3) continue;
      dead = null;
    }
    if (!inPlay(T[i]) && !goal) {
      if (stopper) confirm();
      if (shot) commit();
      reset();
      held.clear();
      continue;
    }
    if (hits.has(i) && shot && !stopper) shot.post = hits.get(i);
    const starting = begins.get(i) || [];
    const gone = starting.length && held.size === 1 && !shot && !stopper ? [...held][0] : null;
    if (gone && gone.j === i && starting.every((t) => t.player !== gone.player && (t.player.goalie || !t.stick))) {
      held.delete(gone);
      release(gone, { i, p: place(i), v: move(starting[0].when > 0.5 || i === 0 ? i : i - 1) });
    }
    for (const t of starting) {
      t.ms = T[i];
      const way = i > 0 ? { i: i - 1, p: place(i), v: move(i - 1) } : null;
      const again = shots[shots.length - 1];
      if (t.player.goalie && !flying && last && last.player.team !== t.player.team && way && !stopper && !(again && again.by && again.by.player === t.player && (again.touch === last || again.player === last.player && T[i] - again.endMs < 250))) {
        const c = crossing2(netAgainst(last.player.team), way.p, way.v);
        if (c && c.in) start(last, { ...leaving(last.j + 1), late: true }, c, true);
      }
      if (stopper && stopper.player !== t.player) {
        const c = !stopper.player.goalie && t.player.team === stopper.player.team && way && crossing2(netAgainst(shot.player.team), way.p, way.v);
        if (c && c.in) {
          stopper = null;
          flying = true;
          shot.onTarget = true;
          shot.target = c;
        } else confirm();
      }
      let stopped = false;
      if (flying && shot && shot.player.team !== t.player.team) {
        stopper = t;
        isSave = t.player.goalie && shot.onTarget;
        shot.stopWay = way;
        stopped = true;
      } else if (shot && !stopper) {
        if (flying && t.player !== shot.player) {
          shot = { ...shot, player: t.player, touch: t, tipped: true, way: { ...leaving(t.j + 1), i: t.j + 1 } };
        } else if (t.player === shot.player && flying) {
          shot = null;
        } else commit();
      }
      if (t.stick) {
        last = t;
        lastOf.set(t.player, t);
        held.add(t);
      }
      if (t.stick || stopped) flying = false;
    }
    if (goal) {
      if (stopper && goal.ms - stopper.ms > CONTROL) confirm();
      const scorer = goal.player, mine = scorer && lastOf.get(scorer);
      let made = shot && scorer && shot.player === scorer ? shot : mine ? { player: scorer, touch: mine, way: leaving(mine.j + 1), target: null, onTarget: true } : null;
      if (made && made.way.i >= i) made.way = { i, p: place(i), v: move(i) };
      if (shot && scorer && shot.player.team !== scorer.team) commit();
      const before = shots[shots.length - 1], same = before && made && before.touch === made.touch;
      if (same) shots.pop();
      shots.push({ ...made || { player: scorer, touch: null, way: null }, ...same ? { after: before.result, afterMs: before.endMs, afterBy: before.by, way: before.way } : {}, onTarget: true, result: "goal", by: null, endMs: goal.ms, goal });
      dead = goal.at !== null ? goal.net : null;
      reset();
      held.clear();
      continue;
    }
    for (const t of ends.get(i) || []) {
      if (!held.delete(t) || stopper) continue;
      if (!held.size) {
        release(t, leaving(i + 1));
        continue;
      }
      const [at] = held;
      if (held.size > 1 || !at.player.goalie || at.player.team === t.player.team) continue;
      const way = leaving(i + 1), net = netAgainst(t.player.team), c = net && crossing2(net, way.p, way.v);
      if (c && c.in) {
        start(t, way, c, true);
        at.ms = T[i + 1];
        stopper = at;
        isSave = true;
        shot.stopWay = way;
        flying = false;
      }
    }
    if (shot || stopper) {
      const net = netAgainst(shot.player.team), p = place(i + 1), v = i + 1 < n2 ? move(i + 1) : move(i);
      const threat = ahead(net, p) > 0 && closing(net, v) > SLOW;
      if (stopper) {
        if (!threat) confirm();
      } else if (flying && threat && !shot.onTarget && i > shot.way.i && i + 1 < n2 && passing(i + 1)) {
        shot = null;
        flying = false;
      } else if (flying ? !threat : !held.size) commit(null, null, T[i + 1]);
    }
  }
  if (stopper) confirm();
  if (shot) commit(null, null, T[n2]);
  return shots;
}

// ../analysis/hits.js
var DOWN = Math.cos(45 * Math.PI / 180);
var UP = Math.cos(35 * Math.PI / 180);
var FALL = 1e3;
var REACH2 = 1.5;
var SPEED = 7;
var CLOSING = 6;
var OFF_ICE = 0.25;
var upright = (t, i) => 1 - 2 * (t.rotation[i * 4] ** 2 + t.rotation[i * 4 + 2] ** 2);
function speedAt(t, i) {
  const a = Math.max(0, i - 2), s = (t.times[i] - t.times[a]) / 1e3;
  return s > 0 && s < 0.3 ? [0, 1, 2].map((k) => (t.position[i * 3 + k] - t.position[a * 3 + k]) / s) : [0, 0, 0];
}
function findHits(bodies, inPlay) {
  const hits = [];
  for (const target of bodies) for (let j = 1; j < target.count; j++) {
    if (upright(target, j) > DOWN || upright(target, j - 1) <= DOWN) continue;
    let best = null;
    for (const one of bodies) {
      if (one.player.team === target.player.team || one.times[one.count - 1] < target.times[j] - FALL) continue;
      for (let i = Math.max(0, indexAt(one, target.times[j] - FALL)); i < one.count && one.times[i] <= target.times[j]; i++) {
        const k = indexAt(target, one.times[i]);
        if (k < 0) continue;
        const d = [0, 1, 2].map((c) => target.position[k * 3 + c] - one.position[i * 3 + c]), far = Math.hypot(...d);
        if (far > REACH2) continue;
        const v = speedAt(one, i), w = speedAt(target, k), speed = Math.hypot(v[0], v[2]), closing = ((v[0] - w[0]) * d[0] + (v[2] - w[2]) * d[2]) / (Math.hypot(d[0], d[2]) || 1);
        if (one.position[i * 3 + 1] >= OFF_ICE && speed >= SPEED && speed >= Math.hypot(w[0], w[2]) && closing >= CLOSING && upright(target, k) > UP && inPlay(one.times[i]) && (!best || one.times[i] > best.ms))
          best = { ms: one.times[i], by: one.player, on: target.player, speed };
        break;
      }
    }
    if (best) hits.push(best);
  }
  return hits.sort((a, b) => a.ms - b.ms);
}

// ../analysis/play.js
var CELL = 0.5;
var KEPT = 1e3;
function people(objects) {
  const list = /* @__PURE__ */ new Map();
  for (const { player: p } of objects) {
    const key = p.team + "\n" + p.name, old = list.get(key);
    if (!old) list.set(key, { key, team: p.team, name: p.name, number: p.number ?? null, goalie: !!p.goalie, puck: /* @__PURE__ */ new Map() });
    else if (p.goalie) old.goalie = true;
  }
  return list;
}
function addPuckTime(list, puck, touches, inPlay) {
  const n2 = puck.count - 1, T = puck.times, P = puck.position, owner = new Array(Math.max(0, n2)).fill(null), shared = new Uint8Array(Math.max(0, n2));
  const sticks = touches.filter((t) => t.stick);
  for (const t of sticks) for (let k = t.i; k <= t.j && k < n2; k++) {
    if (owner[k] && owner[k] !== t.player) shared[k] = 1;
    owner[k] = t.player;
  }
  const others = touches.map((t) => [t.i, t.player]).sort((a, b) => a[0] - b[0]);
  let last = -1;
  for (let k = 0, o = 0; k < n2; k++) {
    if (!owner[k]) continue;
    if (last >= 0 && k > last + 1 && owner[last] === owner[k] && T[k] - T[last + 1] <= KEPT) {
      while (o < others.length && others[o][0] <= last) o++;
      let free = true;
      for (let q = o; q < others.length && others[q][0] < k; q++) if (others[q][1] !== owner[k]) free = false;
      if (free) for (let q = last + 1; q < k; q++) owner[q] = owner[k];
    }
    last = k;
  }
  for (let k = 0; k < n2; k++) {
    const span = T[k + 1] - T[k];
    if (!owner[k] || shared[k] || span > 200 || !inPlay(T[k])) continue;
    const { puck: squares } = list.get(owner[k].team + "\n" + owner[k].name), x = Math.floor((P[k * 3] + P[k * 3 + 3]) / 2 / CELL), z = Math.floor((P[k * 3 + 2] + P[k * 3 + 5]) / 2 / CELL), at = x + "," + z;
    squares.set(at, (squares.get(at) || 0) + span / 1e3);
  }
}
var puckMap = (squares) => ({
  size: CELL,
  seconds: Number([...squares.values()].reduce((a, b) => a + b, 0).toFixed(2)),
  cells: [...squares].map(([at, s]) => {
    const [x, z] = at.split(",").map(Number);
    return [(x + 0.5) * CELL, (z + 0.5) * CELL, Number(s.toFixed(3))];
  })
});
function goalieAt(objects, team, ms) {
  const t = objects.find((o) => o.kind === "body" && o.player.goalie && o.player.team === team && o.times[0] <= ms && o.times[o.count - 1] >= ms - 100);
  return t ? t.player : null;
}
function playingTime(game) {
  const { states, duration } = game, starts = [], sums = [], periods = [];
  let sum = 0;
  states.forEach((s, i) => {
    const ms = Math.min(duration, Math.max(0, s.ms)), end = i + 1 < states.length ? Math.min(duration, states[i + 1].ms) : duration, on = s.inPlay ?? s.playing, was = periods[periods.length - 1];
    if (s.period && on && (!was || was.period !== s.period || was.overtime !== !!s.overtime)) periods.push({ period: s.period, overtime: !!s.overtime, at: sum });
    starts.push(ms);
    sums.push([sum, on]);
    if (on) sum += Math.max(0, end - ms);
  });
  const at = (ms) => {
    if (!starts.length) return ms;
    let low = 0, high = starts.length - 1;
    while (low < high) {
      const m = low + high + 1 >> 1;
      if (starts[m] <= ms) low = m;
      else high = m - 1;
    }
    return sums[low][0] + (sums[low][1] ? Math.max(0, ms - starts[low]) : 0);
  };
  return { length: starts.length ? sum : duration, periods, at };
}

// ../analysis/index.js
var VERSION = 3;
var round = (v, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;
var PUCK = { radius: 0.152, height: 0.1, drag: 0.3, gravity: 9.81, fastest: 30 };
function cut(track2, fastest) {
  const { times: T, position: P, count } = track2, parts = [];
  let from = 0;
  for (let i = 1; i <= count; i++) {
    if (i < count && Math.hypot(P[i * 3] - P[i * 3 - 3], P[i * 3 + 1] - P[i * 3 - 2], P[i * 3 + 2] - P[i * 3 - 1]) <= fastest * Math.max(0.02, (T[i] - T[i - 1]) / 1e3)) continue;
    parts.push([from, i]);
    from = i;
  }
  return parts.length === 1 ? [track2] : parts.map(([a, b]) => ({ ...track2, times: T.slice(a, b), position: P.slice(a * 3, b * 3), rotation: null, count: b - a }));
}
function clockOf(game) {
  const { states } = game;
  const stateAt = (ms) => {
    let low = -1, high = states.length - 1;
    while (low < high) {
      const m = low + high + 1 >> 1;
      if (states[m].ms <= ms) low = m;
      else high = m - 1;
    }
    return states[low] || null;
  };
  return { stateAt, inPlay: (ms) => {
    if (!states.length) return true;
    const s = stateAt(ms);
    return !!s && (s.inPlay ?? s.playing);
  } };
}
function placeGoal(game, tracks, event) {
  let best = null;
  const nets = game.nets.filter((net) => net.team !== event.team);
  for (const puck2 of tracks) for (const net of nets) {
    const line = net.z - net.facing * (net.line || 0), T = puck2.times, P = puck2.position;
    for (let i2 = puck2.count - 2; i2 >= 0 && T[i2] > event.ms - 1500; i2--) {
      if (T[i2] > event.ms + 400) continue;
      const a = (P[i2 * 3 + 2] - line) * net.facing, b = (P[i2 * 3 + 5] - line) * net.facing;
      if (a <= 0 || b > 0) continue;
      const f = a / (a - b), x = P[i2 * 3] + (P[i2 * 3 + 3] - P[i2 * 3]) * f - net.x, y = P[i2 * 3 + 1] + (P[i2 * 3 + 4] - P[i2 * 3 + 1]) * f;
      if (Math.abs(x) > net.halfWidth + 0.1 || y > net.height + 0.1) continue;
      const ms = T[i2] + (T[i2 + 1] - T[i2]) * f, off = Math.abs(ms - event.ms);
      if (!best || off < best.off) best = { puck: puck2, i: i2, ms, at: { x, y }, net, off };
    }
  }
  if (best) return best;
  const puck = tracks.find((t) => t.times[0] <= event.ms && t.times[t.count - 1] >= event.ms - 1500) || null;
  if (!puck) return null;
  let i = 0;
  while (i < puck.count - 2 && puck.times[i + 1] < event.ms) i++;
  return { puck, i, ms: event.ms, at: null, net: nets[0] };
}
function analyse(input, { sizes = SIZES, debug = null } = {}) {
  const game = { ...input, puck: { ...PUCK, ...input.puck } };
  const clock = clockOf(game), fly = flight(game.puck);
  const pucks = game.tracks.filter((t) => t.kind === "puck").flatMap((t) => cut(t, game.puck.fastest * 1.5)).filter((t) => t.count > 2);
  const objects = game.tracks.filter((t) => t.kind !== "puck" && t.count && t.player && (t.player.team === "blue" || t.player.team === "red"));
  const players = [...new Set(objects.map((t) => t.player))];
  const first = game.states.length ? game.states[0].ms : -1, scored = game.events.filter((e) => e.type === "goal"), known = scored.filter((e) => e.ms > first);
  const scorerOf = (event) => {
    const there = players.filter((p) => p.name === event.scorer), on = (p) => objects.some((t) => t.player === p && t.times[0] <= event.ms && t.times[t.count - 1] >= event.ms - 5e3);
    return there.find((p) => p.team === event.team && on(p)) || there.find((p) => p.team === event.team) || there.find(on) || null;
  };
  const goals = known.map((event) => {
    const spot = placeGoal(game, pucks, event);
    return { ...spot, event, ms: spot ? spot.ms : event.ms, player: scorerOf(event) };
  });
  const shots = [], who = people(objects), short = (p) => p ? { player: p.id, name: p.name, number: p.number } : null;
  const add = (raw, puck) => {
    const { player, touch, way, result, goal } = raw, net = game.nets.find((n2) => n2.team !== (goal ? goal.event.team : player.team));
    const V = way && way.v, since = way && touch ? Math.max(0, (puck.times[way.i] - puck.times[Math.min(touch.j + 1, way.i)]) / 1e3 + 0.0167) : 0;
    const speed = V ? Math.min(game.puck.fastest, fly.before(Math.hypot(...V), since)) : null;
    let at = null;
    if (goal) at = goal.at && { x: round(goal.at.x), y: round(goal.at.y), estimated: false };
    else if (result === "saved") {
      const c = raw.stopWay && crossing(game, fly, net, raw.stopWay) || raw.target;
      at = c && { x: round(c.x), y: round(c.y), estimated: true };
    } else if (result === "wide" || result === "post") {
      const c = result === "post" && raw.post ? onFrame(puck, raw.post) : crossed(puck, net, way.i, raw.endMs) || raw.target;
      at = c && (c.seen || !c.in) ? { x: round(c.x), y: round(c.y), estimated: !c.seen } : null;
    }
    const from = way ? way.p : null, ms = way ? puck.times[way.i] : goal.ms, state = clock.stateAt(ms) || {};
    shots.push({
      ms: Math.round(ms),
      endMs: Math.round(goal ? goal.ms : raw.endMs ?? ms),
      period: state.period ?? null,
      overtime: !!state.overtime,
      clock: state.clock ?? null,
      team: goal ? goal.event.team : player.team,
      player: player ? player.id : null,
      name: player ? player.name : goal.event.scorer || "",
      number: player ? player.number : null,
      from: from && { x: round(from[0]), y: round(from[1]), z: round(from[2]) },
      distance: from && round(Math.hypot(from[0] - net.x, from[2] - net.z), 2),
      speed: speed == null ? null : round(speed, 2),
      result,
      onTarget: result === "goal" || result === "saved",
      at,
      by: short(raw.by && raw.by.player),
      tipped: !!raw.tipped,
      // A block is the hardest to tell: a puck that goes past a player looks much like one that hits them.
      estimated: result === "blocked",
      // Whom it was up to: the goalie who saved it, or who was on the ice when it went in.
      goalie: short(result === "saved" ? raw.by.player : goal ? goalieAt(objects, net.team, goal.ms) : null),
      ...goal ? { after: raw.after || null, afterMs: raw.after ? Math.round(raw.afterMs) : null, assists: goal.event.assists || [], score: goal.event.score } : {}
    });
  };
  for (const puck of pucks) {
    const found = findTouches(puck, objects, game, sizes);
    const mine = goals.filter((g) => g.puck === puck).map((g) => ({ ...g, i: g.i }));
    const raw = findShots(game, puck, found, { inPlay: clock.inPlay, goals: mine });
    if (debug) debug(puck, found, raw);
    for (const shot of raw) add(shot, puck);
    addPuckTime(who, puck, found.touches, clock.inPlay);
  }
  for (const goal of goals) if (!goal.puck) add({ player: goal.player, touch: null, way: null, result: "goal", goal }, null);
  shots.sort((a, b) => a.ms - b.ms || a.endMs - b.endMs);
  shots.forEach((s, i) => {
    s.id = i + 1;
  });
  const time = playingTime(game);
  const hits = findHits(objects.filter((t) => t.kind === "body"), clock.inPlay).map((h, i) => {
    const state = clock.stateAt(h.ms) || {};
    return { id: i + 1, ms: Math.round(h.ms), period: state.period ?? null, overtime: !!state.overtime, clock: state.clock ?? null, team: h.by.team, ...short(h.by), on: short(h.on), speed: round(h.speed, 2) };
  });
  return {
    version: VERSION,
    duration: game.duration,
    goalsBefore: scored.length - known.length,
    shots,
    hits,
    counts: countShots(shots),
    // As the game says them. at: playing time, without the breaks.
    goals: known.map((e) => {
      const state = clock.stateAt(e.ms) || {}, shot = shots.find((s) => s.result === "goal" && s.score === e.score);
      return { ms: Math.round(e.ms), at: Math.round(time.at(e.ms)), team: e.team, scorer: e.scorer || "", assists: e.assists || [], score: e.score, period: state.period ?? null, overtime: !!state.overtime, clock: state.clock ?? null, shot: shot ? shot.id : null };
    }),
    time: { length: Math.round(time.length), periods: time.periods.map((p) => ({ ...p, at: Math.round(p.at) })) },
    players: [...who.values()].map(({ puck, ...p }) => ({ ...p, puck: puckMap(puck) }))
  };
}
function crossing(game, fly, net, way) {
  const line = net.z - net.facing * (net.line || 0), t = fly.time((way.p[2] - line) * net.facing, -way.v[2] * net.facing);
  if (t === Infinity) return null;
  const q = fly.at(way.p, way.v, t, game.puck.height / 2);
  return { x: q[0] - net.x, y: q[1] };
}
function crossed(puck, net, from, endMs) {
  const P = puck.position, line = net.z - net.facing * (net.line || 0);
  for (let i = from; i < puck.count - 1 && puck.times[i] < (endMs ?? 0) + 100; i++) {
    const a = (P[i * 3 + 2] - line) * net.facing, b = (P[i * 3 + 5] - line) * net.facing;
    if (a > 0 && b <= 0) {
      const f = a / (a - b);
      return { x: P[i * 3] + (P[i * 3 + 3] - P[i * 3]) * f - net.x, y: P[i * 3 + 1] + (P[i * 3 + 4] - P[i * 3 + 1]) * f, seen: true };
    }
  }
  return null;
}
function onFrame(puck, post) {
  const i = post.i, near = Math.abs(puck.position[i * 3 + 2] - post.net.z) < Math.abs(puck.position[i * 3 + 5] - post.net.z) ? i : i + 1;
  return { x: puck.position[near * 3] - post.net.x, y: puck.position[near * 3 + 1], seen: true };
}
function countShots(shots) {
  const empty = () => ({ shots: 0, onTarget: 0, goals: 0, saved: 0, blocked: 0, wide: 0, post: 0 }), teams = { blue: empty(), red: empty() }, players = {};
  const KEY = { goal: "goals", saved: "saved", blocked: "blocked", wide: "wide", post: "post" };
  for (const s of shots) for (const c of [teams[s.team], s.player && (players[s.player] = players[s.player] || empty())]) if (c) {
    c.shots++;
    c[KEY[s.result]]++;
    if (s.onTarget) c.onTarget++;
  }
  return { teams, players };
}

// ../match-view/dom.js
var NS = "http://www.w3.org/2000/svg";
function element(name, attributes = {}, ...children) {
  const e = document.createElement(name);
  for (const [key, value] of Object.entries(attributes)) if (value !== null && value !== void 0 && value !== false) e.setAttribute(key, value === true ? "" : value);
  e.append(...children.filter((c) => c !== null && c !== void 0 && c !== ""));
  return e;
}
function draw(name, attributes = {}, parent = null) {
  const e = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) e.setAttribute(key, value);
  if (parent) parent.append(e);
  return e;
}
var n = (value) => Number(value.toFixed(2));

// ../rink-viewer/core/rink-shape.js
function outline(shape, extra = 0, steps = 14) {
  const w = shape.halfWidth + extra, l = shape.halfLength + extra, r = Math.min(shape.corner + extra, w, l), points = [];
  const corner = (cx, cz, from) => {
    for (let i = 0; i <= steps; i++) {
      const a = from + i / steps * Math.PI / 2, nx = Math.cos(a), nz = Math.sin(a);
      points.push({ x: cx + nx * r, z: cz + nz * r, nx, nz });
    }
  };
  corner(w - r, l - r, 0);
  corner(-w + r, l - r, Math.PI / 2);
  corner(-w + r, -l + r, Math.PI);
  corner(w - r, -l + r, Math.PI * 1.5);
  const clean = points.filter((p, i) => {
    const q = points[(i + points.length - 1) % points.length];
    return Math.hypot(p.x - q.x, p.z - q.z) > 1e-4;
  });
  if (shape.bay) for (const s of [1, -1]) {
    const b = shape.bay.halfWidth + extra, far = s * (shape.halfLength + shape.bay.depth + extra);
    const inside = (q) => Math.abs(q.x) < b && q.z * s > 0;
    const first = clean.findIndex((q, i) => inside(q) && !inside(clean[(i + clean.length - 1) % clean.length]));
    if (first < 0) continue;
    let n2 = 0;
    while (inside(clean[(first + n2) % clean.length])) n2++;
    const edge = clean[(first + clean.length - 1) % clean.length], z0 = edge.z, side = Math.sign(edge.x) || 1;
    const wall = (x, z, nx, nz) => ({ x, z, nx, nz });
    clean.splice(first, n2, wall(side * b, z0, side, 0), wall(side * b, far, side, 0), wall(side * b, far, 0, s), wall(-side * b, far, 0, s), wall(-side * b, far, -side, 0), wall(-side * b, z0, -side, 0));
  }
  if (shape.middle) for (const p of clean) p.x += shape.middle;
  let length = 0;
  clean.forEach((p, i) => {
    p.at = length;
    const q = clean[(i + 1) % clean.length];
    length += Math.hypot(q.x - p.x, q.z - p.z);
  });
  clean.length_ = length;
  return clean;
}

// ../match-view/shapes.js
var star = (r, inner = 0.45) => "M" + Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + i * Math.PI / 5, d = i % 2 ? r * inner : r;
  return (Math.cos(a) * d).toFixed(2) + "," + (Math.sin(a) * d).toFixed(2);
}).join("L") + "Z";
var circle = (r) => `M${-r},0a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
var square = (r) => `M${-r},${-r}H${r}V${r}H${-r}Z`;
var diamond = (r) => `M0,${-r}L${r},0L0,${r}L${-r},0Z`;
var SHAPES = {
  goal: { path: star(8.5), fill: "goal" },
  saved: { path: circle(5), fill: "team" },
  post: { path: diamond(6.5), fill: "ink" },
  blocked: { path: square(4), fill: "none", stroke: "ink", estimate: true },
  wide: { path: circle(4.5), fill: "none", stroke: "muted" }
};

// ../match-view/kit.js
var NEAR = 26;
var REST = 300;
function createKit({ root, id, game, theme, link, person, go }) {
  const { texts } = theme;
  const nameOf = (team) => game.teams && game.teams[team] && game.teams[team].name || team;
  const playerOf = (shot) => shot.name || (shot.result === "goal" ? texts.noScorer : texts.unknownPlayer);
  const clock = (seconds) => seconds === null || seconds === void 0 ? "" : Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
  const when = (shot) => [shot.period ? theme.period(shot.period, shot.overtime) : "", clock(shot.clock)].filter(Boolean).join(", ");
  const resultOf = (shot) => theme.results[shot.result] + (shot.estimated ? " " + texts.estimate : "");
  const nameTag = (name, team) => {
    const url = name && person ? person({ name, team }) : null;
    return url ? element("a", { href: url, class: "mv-name" }, name) : name;
  };
  function paint(mark, key, team) {
    const { fill, stroke } = SHAPES[key], color = (name) => name === "team" ? `var(--mv-${team || "ink"})` : name === "none" ? "transparent" : `var(--mv-${name})`;
    mark.style.setProperty("--fill", color(fill));
    if (stroke) mark.style.setProperty("--stroke", color(stroke));
  }
  function sample(key) {
    const svg = draw("svg", { viewBox: "-10 -10 20 20", "aria-hidden": "true", class: "mv-sample" });
    paint(draw("path", { d: SHAPES[key].path, class: "mv-shape" + (SHAPES[key].stroke ? " line" : "") + (SHAPES[key].estimate ? " guess" : "") }, svg), key, "");
    return svg;
  }
  const card = element("div", { class: "mv-card", hidden: true });
  let shown = null, pinned = false, since = 0;
  function tell(mark, pin) {
    const { shot, map } = mark;
    if (shown && shown !== mark) shown.group.classList.remove("on");
    if (shown !== mark) since = performance.now();
    shown = mark;
    pinned = pin;
    mark.group.classList.add("on");
    const extra = shot.result === "goal" ? shot.after && texts.after[shot.after] : shot.by && texts.by[shot.result] ? texts.by[shot.result](shot.by.name) : "";
    const line = (...parts) => {
      const text = parts.filter(Boolean).join(" · ");
      return text ? element("p", {}, text) : null;
    };
    card.replaceChildren(
      element("strong", {}, shot.name ? nameTag(shot.name, shot.team) : playerOf(shot)),
      element("p", { class: "mv-what" }, sampleFor(shot), element("span", {}, [resultOf(shot), extra].filter(Boolean).join(" ")), shot.speed ? element("b", {}, theme.speed(shot.speed)) : null),
      line(shot.distance === null ? "" : theme.distance(shot.distance), when(shot), shot.tipped && texts.tipped) || "",
      map === "net" && (mark.far || shot.at.estimated) ? line(mark.far, shot.at.estimated && texts.estimated) : "",
      ...pin && link ? [element("div", { class: "mv-act" }, element("a", { href: link(shot), class: "mv-open" }, texts.open), closing())] : []
    );
    card.classList.toggle("pinned", pin);
    card.classList.remove("ready");
    card.hidden = false;
    const frame = root.getBoundingClientRect(), at = mark.group.getBoundingClientRect(), wide = card.offsetWidth, high = card.offsetHeight;
    const x = at.left + at.width / 2 - frame.left, y = at.top - frame.top, below = at.top - high - 14 < 0;
    card.style.left = Math.max(4, Math.min(frame.width - wide - 4, x - wide / 2)) + "px";
    card.style.top = (below ? y + at.height + 10 : y - high - 10) + "px";
  }
  const sampleFor = (shot) => {
    const s = sample(shot.result);
    paint(s.firstChild, shot.result, shot.team);
    return s;
  };
  const closing = () => {
    const b = element("button", { type: "button" }, texts.close);
    b.addEventListener("click", hide);
    return b;
  };
  const rested = () => !!shown && !pinned && performance.now() - since > REST;
  function towards(event) {
    if (!rested()) return false;
    const box = card.getBoundingClientRect(), at = shown.group.getBoundingClientRect(), x = at.left + at.width / 2, below = box.top > at.top;
    return Math.abs(event.clientX - x) < 16 && (below ? event.clientY > at.bottom - 4 && event.clientY <= box.top + 1 : event.clientY < at.top + 4 && event.clientY >= box.bottom - 1);
  }
  let resting = 0;
  const rest = () => {
    clearTimeout(resting);
    resting = setTimeout(() => {
      if (rested()) card.classList.add("ready");
    }, REST + 20);
  };
  card.addEventListener("pointerleave", (event) => {
    if (!pinned && event.pointerType !== "touch") hide();
  });
  function hide() {
    if (shown) shown.group.classList.remove("on");
    shown = null;
    pinned = false;
    card.hidden = true;
    card.classList.remove("ready");
  }
  const outside = (event) => {
    if (pinned && !root.contains(event.target)) hide();
  };
  document.addEventListener("pointerdown", outside);
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });
  function mapOf(svg, kind, team) {
    const mine = [], layer = draw("g", {}, svg), top = draw("g", {}, svg);
    const put = (shot, x, y, more = {}) => {
      const a = draw("a", { class: "mv-mark", tabindex: -1, transform: `translate(${n(x)} ${n(y)})` }, shot.result === "goal" ? top : layer);
      if (link) a.setAttribute("href", link(shot));
      a.setAttribute("aria-label", [playerOf(shot), resultOf(shot), shot.speed && theme.speed(shot.speed), when(shot), link && texts.open].filter(Boolean).join(", "));
      const group = draw("g", { class: "mv-size" }, a), shape = SHAPES[shot.result];
      draw("path", { d: shape.path, class: "mv-ring" }, group);
      paint(draw("path", { d: shape.path, class: "mv-shape" + (shape.stroke ? " line" : "") + (more.estimated || shape.estimate ? " guess" : "") }, group), shot.result, shot.team);
      const mark = { shot, map: kind, a, group, x, y, ...more };
      a.addEventListener("focus", () => {
        if (a.matches(":focus-visible")) tell(mark, false);
      });
      a.addEventListener("blur", () => {
        if (!pinned) hide();
      });
      mine.push(mark);
      return mark;
    };
    const closest = (event) => {
      const box = svg.getBoundingClientRect(), scale = box.width / svg.viewBox.baseVal.width;
      let best = null, near = NEAR;
      for (const m of mine) if (!m.off) {
        const d = Math.hypot((m.x - svg.viewBox.baseVal.x) * scale + box.left - event.clientX, (m.y - svg.viewBox.baseVal.y) * scale + box.top - event.clientY);
        if (d < near) {
          near = d;
          best = m;
        }
      }
      return best;
    };
    svg.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch" || pinned) return;
      const m = closest(event);
      svg.style.cursor = m && link ? "pointer" : "";
      if (m !== shown && towards(event)) return;
      if (m) {
        if (m !== shown) {
          tell(m, false);
          rest();
        }
      } else if (shown) hide();
    });
    svg.addEventListener("pointerleave", (event) => {
      if (!pinned && !card.contains(event.relatedTarget)) hide();
    });
    let touch = false;
    svg.addEventListener("pointerdown", (event) => {
      touch = event.pointerType === "touch" || event.pointerType === "pen";
    });
    svg.addEventListener("click", (event) => {
      if (event.detail === 0) return;
      const m = closest(event);
      event.preventDefault();
      if (!m) return hide();
      if (touch) return tell(m, true);
      if (!link) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey) window.open(link(m.shot), "_blank", "noopener");
      else go(link(m.shot));
    });
    svg.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key], on = mine.filter((m) => !m.off), at = on.findIndex((m) => m.a === document.activeElement);
      if (!step || at < 0) return;
      event.preventDefault();
      const next = on[(at + step + on.length) % on.length];
      for (const m of mine) m.a.setAttribute("tabindex", m === next ? 0 : -1);
      next.a.focus();
    });
    const filter = (fits) => {
      let first = true;
      for (const m of mine) {
        m.off = !fits(m.shot);
        m.a.style.display = m.off ? "none" : "";
        m.a.setAttribute("tabindex", !m.off && first ? 0 : -1);
        if (!m.off) first = false;
      }
    };
    return { put, mine, filter };
  }
  const netAgainst = (team) => game.nets.find((x) => x.team !== team);
  let clips = 0;
  function rinkMap(team, label = texts.rink, kind = "rink") {
    const attacked = netAgainst(team), way = Math.sign(attacked.z) || 1, X = (x) => -way * x, Y = (z) => -way * z;
    const { rink } = game, edge = outline(rink), xs = edge.map((p) => X(p.x)), ys = edge.map((p) => Y(p.z)), gap = 1.2;
    const left = Math.min(...xs) - gap, top = Math.min(...ys) - gap, wide = Math.max(...xs) + gap - left, high = Math.max(...ys) + gap - top;
    const svg = draw("svg", { viewBox: [left, top, wide, high].map(n).join(" "), class: "mv-rink", role: "group", "aria-label": `${nameOf(team)}: ${label}` });
    svg.style.setProperty("--unit", wide / 330);
    const boards = "M" + edge.map((p) => n(X(p.x)) + "," + n(Y(p.z))).join("L") + "Z", clip = `${id}ice${++clips}`;
    draw("path", { d: boards }, draw("clipPath", { id: clip }, svg));
    draw("path", { d: boards, class: "mv-ice" }, svg);
    const under = draw("g", { "clip-path": `url(#${clip})` }, svg);
    const lines = draw("g", { class: "mv-lines", "clip-path": `url(#${clip})` }, svg), across = (z, kind2 = "") => draw("path", { d: `M${n(left)},${n(z)}H${n(left + wide)}`, class: kind2 }, lines);
    across(0, "middle");
    if (rink.center) draw("circle", { cx: n(X(rink.middle || 0)), cy: 0, r: rink.center }, lines);
    if (rink.blue) {
      across(rink.blue);
      across(-rink.blue);
    }
    if (rink.circles) for (const x of [1, -1]) for (const z of [1, -1]) draw("circle", { cx: x * rink.circles.x, cy: z * rink.circles.z, r: rink.circles.radius }, lines);
    for (const net of game.nets) {
      const y = Y(net.z), back = Math.sign(y), x = X(net.x || 0), w = net.halfWidth;
      if (!rink.noGoalLine) across(y);
      if (rink.crease) draw("path", { d: `M${n(x - rink.crease)},${n(y)}A${rink.crease},${rink.crease} 0 0 ${back < 0 ? 0 : 1} ${n(x + rink.crease)},${n(y)}`, class: "crease" }, lines);
      draw("path", { d: `M${n(x - w)},${n(y)}L${n(x - w * 0.75)},${n(y + back * net.depth)}H${n(x + w * 0.75)}L${n(x + w)},${n(y)}`, class: net === attacked ? "net target" : "net" }, svg);
    }
    draw("path", { d: boards, class: "mv-boards" }, svg);
    const map = mapOf(svg, kind, team);
    return { svg, ...map, put: (shot) => {
      if (shot.from) map.put(shot, X(shot.from.x), Y(shot.from.z));
    }, under, X, Y, area: { left, top, wide, high } };
  }
  function netMap(team) {
    const net = netAgainst(team), way = Math.sign(net.z) || 1;
    const side = net.halfWidth + 1.45, over = net.height + 0.95, low = 0.35;
    const svg = draw("svg", { viewBox: [-side, -over, side * 2, over + low].map(n).join(" "), class: "mv-net", role: "group", "aria-label": `${nameOf(team)}: ${texts.net}` });
    svg.style.setProperty("--unit", side * 2 / 290);
    draw("path", { d: `M${-side},0H${side}V${low}H${-side}Z`, class: "mv-floor" }, svg);
    const mesh = draw("g", { class: "mv-mesh" }, svg), w = net.halfWidth, h = net.height;
    for (let x = -w; x <= w + 0.01; x += w / 6) draw("path", { d: `M${n(x)},0V${n(-h)}` }, mesh);
    for (let y = 0; y <= h; y += h / 6) draw("path", { d: `M${n(-w)},${n(-y)}H${n(w)}` }, mesh);
    draw("path", { d: `M${n(-w)},0V${n(-h)}H${n(w)}V0`, class: "mv-frame", "stroke-width": net.tube * 2 }, svg);
    const map = mapOf(svg, "net", team), edge = 0.3;
    const put = (shot) => {
      if (!shot.at) return;
      const x = -way * shot.at.x, y = shot.at.y;
      const px = Math.max(-side + edge, Math.min(side - edge, x)), py = Math.min(over - edge, y);
      map.put(shot, px, -py, { estimated: shot.at.estimated, far: px !== x ? texts.far(theme.distance(Math.abs(x) - net.halfWidth)) : "" });
    };
    return { svg, ...map, put };
  }
  const figure = (svg, title, ...more) => element("figure", {}, element("figcaption", {}, title), svg, ...more);
  const figures = (list) => {
    const is = (v) => v !== null && v !== void 0, known = list.filter(([, own2, seen]) => is(own2) || is(seen)), others = known.filter(([, own2]) => !is(own2)).length;
    if (!known.length) return null;
    const mixed = others > 0 && others < known.length;
    return element(
      "div",
      { class: "mv-figures" },
      element("dl", {}, ...known.map(([label, own2, seen]) => element("div", {}, element("dt", {}, label + (mixed && !is(own2) ? " *" : "")), element("dd", {}, String(is(own2) ? own2 : seen))))),
      element("small", {}, mixed ? `${texts.official}. * ${texts.counted}` : others ? texts.counted : texts.official)
    );
  };
  const people2 = (label, groups, onChange) => {
    const box = element("select", {}, ...groups.filter(([, list]) => list.length).map(([team, list]) => element("optgroup", { label: nameOf(team) }, ...list.map((p) => element("option", { value: p.key }, p.name)))));
    box.addEventListener("change", () => onChange(box.value));
    return element("label", { class: "mv-choice" }, element("span", {}, label), box);
  };
  const watch = (shot, text = texts.open) => link ? element("a", { href: link(shot), class: "mv-watch" }, text) : null;
  return { root, game, theme, texts, link, nameOf, playerOf, nameTag, clock, when, resultOf, sample, sampleFor, card, hide, rinkMap, netMap, figure, figures, people: people2, watch, destroy: () => document.removeEventListener("pointerdown", outside) };
}

// ../match-view/goals.js
function goalsPart(kit, result, { allGoals = null, before = null } = {}) {
  const { theme, texts, nameOf, nameTag, clock } = kit, { goals, time } = result, box = element("section", { class: "mv-goals" });
  const title = element("h2", { class: "mv-title" }, texts.goalsTitle);
  box.append(element("div", { class: "mv-head" }, title, goals.length && allGoals ? element("a", { class: "mv-all", href: allGoals }, texts.playAll(goals.length)) : null));
  if (result.goalsBefore) box.append(element("p", { class: "mv-none" }, texts.goalsBefore(result.goalsBefore)));
  if (!goals.length) {
    box.append(element("p", { class: "mv-none" }, texts.noGoals));
    return box;
  }
  const start = (goal) => before ? before(goal) : kit.link ? kit.link(goal) : null;
  const when = (goal) => [goal.period ? theme.period(goal.period, goal.overtime) : "", clock(goal.clock)].filter(Boolean).join(", ");
  const part = (ms) => Math.min(100, Math.max(0, ms / Math.max(1, time.length) * 100)).toFixed(2) + "%";
  const track2 = element("div", { class: "mv-track" }), line = element("div", { class: "mv-line", "aria-hidden": "true" }, track2);
  const spans = time.periods.length ? time.periods : [{ at: 0, period: 0 }];
  spans.forEach((p, i) => {
    const end = i + 1 < spans.length ? spans[i + 1].at : time.length, span = element("div", { class: "mv-span" }, p.period ? element("span", {}, texts.shortPeriod(p.period, p.overtime)) : null);
    span.style.left = part(p.at);
    span.style.width = part(end - p.at);
    track2.append(span);
  });
  for (const team of ["blue", "red"]) line.append(element("b", { class: "mv-side-name " + team }, nameOf(team)));
  const rows = /* @__PURE__ */ new Map(), light = (goal, on) => {
    rows.get(goal).classList.toggle("on", on);
    marks.get(goal).classList.toggle("on", on);
  }, marks = /* @__PURE__ */ new Map();
  for (const goal of goals) {
    const url = start(goal), mark = element(url ? "a" : "span", { class: "mv-goal " + goal.team, href: url, tabindex: url ? -1 : null }, kit.sample("goal"), element("small", {}, `${goal.score.blue}:${goal.score.red}`));
    mark.style.left = part(goal.at);
    if (goals.some((g) => g.team === goal.team && g.at > goal.at && g.at - goal.at < time.length * 0.035)) mark.classList.add("tight");
    marks.set(goal, mark);
    track2.append(mark);
  }
  const list = element("ol", { class: "mv-goal-list" });
  for (const goal of goals) {
    const url = start(goal), who = goal.scorer || texts.noScorer;
    const names = goal.assists.flatMap((name, i) => [i ? ", " : "", nameTag(name, goal.team)]);
    const row = element(
      "li",
      { class: goal.team },
      element("strong", { class: "mv-score" }, element(goal.team === "blue" ? "b" : "span", {}, String(goal.score.blue)), ":", element(goal.team === "red" ? "b" : "span", {}, String(goal.score.red))),
      element("div", {}, element("p", { class: "mv-who" }, goal.scorer ? nameTag(goal.scorer, goal.team) : who), names.length ? element("p", {}, texts.assists + " ", ...names) : null, element("p", {}, [nameOf(goal.team), when(goal)].filter(Boolean).join(" · "))),
      url ? element("a", { class: "mv-watch", href: url, "aria-label": `${texts.watch}: ${goal.score.blue}:${goal.score.red}, ${who}` }, texts.watch) : null
    );
    rows.set(goal, row);
    list.append(row);
  }
  for (const goal of goals) for (const e of [rows.get(goal), marks.get(goal)]) {
    e.addEventListener("pointerenter", () => light(goal, true));
    e.addEventListener("pointerleave", () => light(goal, false));
  }
  box.append(line, list);
  return box;
}

// ../match-view/shots.js
var TEAMS = ["blue", "red"];
function shotsPart(kit, result, official) {
  const { theme, texts, nameOf, playerOf, when, sample } = kit, { shots } = result, order = Object.keys(theme.results), box = element("div");
  const chosen = { team: "", player: "", period: "", result: "" };
  const fits = (shot, but) => (but === "team" || !chosen.team || shot.team === chosen.team) && (but === "player" || !chosen.player || shot.team + "\n" + shot.name === chosen.player) && (but === "period" || !chosen.period || String(shot.overtime ? "ot" : shot.period) === chosen.period) && (but === "result" || !chosen.result || shot.result === chosen.result);
  const select = (key, label, options) => {
    const field = element("select", {}, ...options.map(([value, text]) => element("option", { value }, text)));
    field.addEventListener("change", () => {
      chosen[key] = field.value;
      update();
    });
    return element("label", { class: "mv-choice" }, element("span", {}, label), field);
  };
  const people2 = TEAMS.map((team) => [team, [...new Set(shots.filter((s) => s.team === team && s.name).map((s) => s.name))].sort((a, b) => a.localeCompare(b))]);
  const playerChoice = select("player", texts.player, [["", texts.allPlayers]]), playerBox = playerChoice.querySelector("select");
  for (const [team, names] of people2) if (names.length) playerBox.append(element("optgroup", { label: nameOf(team) }, ...names.map((name) => element("option", { value: team + "\n" + name }, name))));
  const periods = [...new Map(shots.filter((s) => s.period).map((s) => [String(s.overtime ? "ot" : s.period), theme.period(s.period, s.overtime)]))].sort((a, b) => a[0].localeCompare(b[0]));
  const teamChoice = select("team", texts.team, [["", texts.bothTeams], ...TEAMS.map((team) => [team, nameOf(team)])]);
  const resultButtons = /* @__PURE__ */ new Map(), legend = element("div", { class: "mv-results", role: "group", "aria-label": texts.result });
  for (const key of ["", ...order]) {
    const count = element("b"), label = key ? theme.results[key] + (SHAPES[key].estimate ? " " + texts.estimate : "") : texts.allResults;
    const button = element("button", { type: "button", "aria-pressed": "false" }, key ? sample(key) : null, element("span", {}, label), count);
    button.addEventListener("click", () => {
      chosen.result = chosen.result === key ? "" : key;
      update();
    });
    legend.append(button);
    resultButtons.set(key, { button, count });
  }
  box.append(element("div", { class: "mv-filters" }, teamChoice, playerChoice, periods.length > 1 ? select("period", texts.time, [["", texts.allPeriods], ...periods]) : null), legend);
  const teams = element("div", { class: "mv-teams" }), sections = /* @__PURE__ */ new Map();
  for (const team of TEAMS) {
    const own2 = shots.filter((s) => s.team === team), other = team === "blue" ? "red" : "blue", count = element("p", { class: "mv-count" }), notes = element("p", { class: "mv-notes" });
    const rink = kit.rinkMap(team), front = kit.netMap(team), seen = (f) => own2.filter(f).length;
    for (const shot of own2) {
      rink.put(shot);
      front.put(shot);
    }
    const real = official && official.teams || {}, mine = real[team] || {}, theirs = real[other] || {};
    const numbers = [[texts.shotsOnGoal, mine.shots, seen((s) => s.onTarget)], [texts.goalsLabel, mine.goals, seen((s) => s.result === "goal")], [texts.savesBy(nameOf(other)), theirs.saves, seen((s) => s.result === "saved")]];
    const section = element(
      "section",
      { class: "mv-team " + team, "aria-label": nameOf(team) },
      element("header", {}, element("h3", {}, nameOf(team)), kit.figures(numbers)),
      count,
      element("div", { class: "mv-maps" }, kit.figure(rink.svg, texts.rink), element("div", {}, kit.figure(front.svg, texts.net), notes))
    );
    sections.set(team, { section, count, notes, own: own2, maps: [rink, front] });
    teams.append(section);
  }
  const { columns } = texts, body = element("tbody"), rows = /* @__PURE__ */ new Map();
  for (const shot of shots) {
    const cells = [
      kit.link ? element("a", { href: kit.link(shot), "aria-label": `${texts.open}: ${when(shot)}, ${playerOf(shot)}` }, when(shot) || kit.clock(shot.ms / 1e3)) : when(shot),
      nameOf(shot.team),
      shot.name ? kit.nameTag(shot.name, shot.team) : playerOf(shot),
      kit.resultOf(shot),
      shot.speed ? theme.speed(shot.speed) : "–",
      shot.distance === null ? "–" : theme.distance(shot.distance)
    ];
    const row = element("tr", {}, ...cells.map((c) => element("td", {}, c)));
    rows.set(shot, row);
    body.append(row);
  }
  const list = element(
    "details",
    { class: "mv-list" },
    element("summary", {}, texts.list),
    element("div", { class: "mv-scroll" }, element("table", {}, element("thead", {}, element("tr", {}, ...["time", "team", "player", "result", "speed", "distance"].map((k) => element("th", { scope: "col" }, columns[k])))), body))
  );
  const none = element("p", { class: "mv-none", role: "status" });
  box.append(none, teams, list);
  function update() {
    kit.hide();
    let any = 0;
    for (const shot of shots) {
      const on = fits(shot);
      any += on;
      rows.get(shot).hidden = !on;
    }
    for (const [team, s] of sections) {
      for (const map of s.maps) map.filter((shot) => fits(shot));
      const on = s.own.filter((x) => fits(x));
      s.section.hidden = !!chosen.team && chosen.team !== team || !!chosen.player && !chosen.player.startsWith(team + "\n");
      s.count.textContent = on.length ? texts.onMap(on.length) : texts.noShots;
      const seen = (f) => on.filter(f).length, noPlace = seen((x) => !x.from), blocked = seen((x) => x.result === "blocked"), short = seen((x) => x.result === "wide" && !x.at);
      s.notes.replaceChildren(...[
        seen((x) => x.at && x.at.estimated) && texts.estimatedNote,
        s.maps.some((m) => m.mine.some((k) => !k.off && k.far)) && texts.beyond,
        blocked && texts.blockedNote(blocked),
        short && texts.shortNote(short),
        noPlace && texts.noPlace(noPlace)
      ].filter(Boolean).map((t) => element("span", {}, t)));
    }
    teams.classList.toggle("one", [...sections.values()].some((s) => s.section.hidden));
    for (const [key, { button, count }] of resultButtons) {
      button.setAttribute("aria-pressed", String(chosen.result === key));
      count.textContent = shots.filter((s) => fits(s, "result") && (!key || s.result === key)).length;
    }
    none.textContent = any ? "" : texts.none;
  }
  update();
  return box;
}

// ../match-view/player.js
var BLUR = 1.1;
var STEPS2 = 48;
function playerPart(kit, result, official) {
  const { theme, texts, nameOf, nameTag, when } = kit, box = element("div"), body = element("div");
  const sorted = (team) => result.players.filter((p) => p.team === team).sort((a, b) => a.name.localeCompare(b.name));
  const all = ["blue", "red"].map((team) => [team, sorted(team)]), shotsOf = (p) => result.shots.filter((s) => s.team === p.team && s.name === p.name);
  if (!result.players.length) return element("p", { class: "mv-none" }, texts.noPlayers);
  const choice = kit.people(texts.player, all, show), field = choice.querySelector("select");
  box.append(element("div", { class: "mv-filters" }, choice), body);
  function show(key) {
    kit.hide();
    const player = result.players.find((p) => p.key === key), own2 = shotsOf(player), { team } = player;
    const real = official && (official.players || []).find((p) => p.team === team && p.name === player.name) || {}, goals = result.goals.filter((g) => g.team === team && g.scorer === player.name).length;
    const helped = result.goals.filter((g) => g.team === team && g.assists.includes(player.name)).length;
    const figures = kit.figures([[texts.goalsLabel, real.goals, goals], [texts.assistsLabel, real.assists, helped], [texts.shotsOnGoal, real.shots, own2.filter((s) => s.onTarget).length]]);
    const hardest = own2.filter((s) => s.speed && !s.tipped).sort((a, b) => b.speed - a.speed)[0];
    const rink = kit.rinkMap(team), front = kit.netMap(team);
    for (const shot of own2) {
      rink.put(shot);
      front.put(shot);
    }
    rink.filter(() => true);
    front.filter(() => true);
    const notes = [own2.some((s) => s.at && s.at.estimated) && texts.estimatedNote, own2.some((s) => s.result === "blocked") && texts.blockedNote(own2.filter((s) => s.result === "blocked").length)].filter(Boolean);
    const shots = own2.length ? [kit.figure(rink.svg, texts.rink), element("div", {}, kit.figure(front.svg, texts.net), element("p", { class: "mv-notes" }, ...notes.map((t) => element("span", {}, t))))] : [element("p", { class: "mv-none" }, texts.noShotsBy(player.name))];
    body.replaceChildren(element(
      "section",
      { class: "mv-team wide " + team, "aria-label": player.name },
      element("header", {}, element("div", {}, element("h3", {}, nameTag(player.name, team)), element("p", { class: "mv-count" }, [nameOf(team), player.goalie ? texts.goalie : "", player.number ? "#" + player.number : ""].filter(Boolean).join(" · "))), figures),
      element("p", { class: "mv-count" }, own2.length ? texts.onMap(own2.length) : ""),
      hardest ? element("div", { class: "mv-hardest" }, element(
        "div",
        {},
        element("small", {}, texts.hardest),
        element("strong", {}, theme.speed(hardest.speed)),
        element("p", {}, kit.sampleFor(hardest), [kit.resultOf(hardest), when(hardest)].filter(Boolean).join(" · "))
      ), kit.watch(hardest)) : null,
      element("div", { class: "mv-maps three" }, ...shots, heat(player))
    ));
  }
  function heat(player) {
    const map = kit.rinkMap(player.team, texts.heat, "heat"), { cells, size } = player.puck;
    if (!cells.length) return element("div", {}, element("p", { class: "mv-none" }, texts.noPuck(player.name)));
    const { left, top, wide, high } = map.area, res = 0.25, w = Math.ceil(wide / res), h = Math.ceil(high / res), field2 = new Float32Array(w * h), reach = Math.ceil(BLUR * 3 / res);
    for (const [x, z, seconds] of cells) {
      const cx = (map.X(x) - left) / res, cy = (map.Y(z) - top) / res;
      for (let j = Math.max(0, Math.floor(cy - reach)); j <= Math.min(h - 1, cy + reach); j++) for (let i = Math.max(0, Math.floor(cx - reach)); i <= Math.min(w - 1, cx + reach); i++)
        field2[j * w + i] += seconds * Math.exp(-((i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2) * res * res / (2 * BLUR * BLUR + size * size / 6));
    }
    let most = 0;
    for (const v of field2) most = Math.max(most, v);
    const canvas = element("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
    canvas.width = w;
    canvas.height = h;
    const ramp = colours(ctx, player.team), image = ctx.createImageData(w, h);
    field2.forEach((v, i) => {
      const k = Math.round(Math.sqrt(v / most) * (STEPS2 - 1)) * 4;
      for (let c = 0; c < 4; c++) image.data[i * 4 + c] = ramp[k + c];
    });
    ctx.putImageData(image, 0, 0);
    draw("image", { x: n(left), y: n(top), width: n(w * res), height: n(h * res), href: canvas.toDataURL(), preserveAspectRatio: "none" }, map.under);
    return kit.figure(map.svg, texts.heat, element("p", { class: "mv-scale", "aria-hidden": "true" }, texts.less, element("i", { class: player.team }), texts.more), element("p", { class: "mv-notes" }, element("span", {}, texts.heatNote)));
  }
  function colours(ctx, team) {
    const w = STEPS2, across = ctx.createLinearGradient(0, 0, w, 0), { colors } = theme;
    ctx.clearRect(0, 0, w, 1);
    across.addColorStop(0, colors.surface);
    across.addColorStop(0.6, colors[team]);
    across.addColorStop(1, colors.ink);
    ctx.fillStyle = across;
    ctx.fillRect(0, 0, w, 1);
    const { data } = ctx.getImageData(0, 0, w, 1);
    for (let i = 0; i < w; i++) data[i * 4 + 3] = Math.round(Math.min(1, i / w / 0.35) * 255);
    return data;
  }
  const best = [...result.players].sort((a, b) => shotsOf(b).length - shotsOf(a).length)[0];
  field.value = best.key;
  show(best.key);
  return box;
}

// ../match-view/goalie.js
var ACROSS = 3;
var UP2 = 2;
function zonesOf(shots, net) {
  const zones = Array.from({ length: UP2 }, () => Array.from({ length: ACROSS }, () => ({ saved: 0, goal: 0 }))), way = Math.sign(net.z) || 1, high = net.opening || net.height;
  let unplaced = 0;
  for (const shot of shots) {
    if (!shot.at) {
      unplaced++;
      continue;
    }
    const part = (v, count) => Math.min(count - 1, Math.max(0, Math.floor(v * count)));
    zones[UP2 - 1 - part(shot.at.y / high, UP2)][part((-way * shot.at.x + net.halfWidth) / (2 * net.halfWidth), ACROSS)][shot.result]++;
  }
  return { zones, unplaced };
}
function goaliePart(kit, result, official) {
  const { texts, nameOf, nameTag } = kit, box = element("div"), body = element("div");
  const faced = (p) => result.shots.filter((s) => s.goalie && s.team !== p.team && s.goalie.name === p.name && (s.result === "saved" || s.result === "goal"));
  const goalies = ["blue", "red"].map((team) => [team, result.players.filter((p) => p.team === team && (p.goalie || faced(p).length))]), all = goalies.flatMap(([, list]) => list);
  if (!all.length) return element("p", { class: "mv-none" }, texts.noGoalies);
  const many = all.length > 2, choice = many ? kit.people(texts.goalie, goalies, (key) => show([all.find((p) => p.key === key)])) : null;
  box.append(...choice ? [element("div", { class: "mv-filters" }, choice)] : [], body);
  function show(list) {
    kit.hide();
    body.replaceChildren(element("div", { class: "mv-teams" + (list.length === 1 ? " one" : "") }, ...list.map(card)));
  }
  function card(goalie) {
    const shots = faced(goalie), other = goalie.team === "blue" ? "red" : "blue", net = kit.game.nets.find((x) => x.team === goalie.team), saved = shots.filter((s) => s.result === "saved").length, goals = shots.length - saved;
    const real = official && (official.players || []).find((p) => p.team === goalie.team && p.name === goalie.name) || {}, percent = real.savePercent;
    const figures = kit.figures([[texts.savesLabel, real.saves, saved], [texts.against, real.goalsAgainst, goals], [texts.savePercent, percent === void 0 || percent === null ? null : percent.toFixed(1) + "%"]]);
    const rink = kit.rinkMap(other), front = kit.netMap(other), { zones, unplaced } = zonesOf(shots, net);
    for (const shot of shots) {
      rink.put(shot);
      front.put(shot);
    }
    rink.filter(() => true);
    front.filter(() => true);
    return element(
      "section",
      { class: "mv-team " + goalie.team, "aria-label": goalie.name },
      element("header", {}, element("div", {}, element("h3", {}, nameTag(goalie.name, goalie.team)), element("p", { class: "mv-count" }, `${nameOf(goalie.team)} · ${texts.goalie}`)), figures),
      element("p", { class: "mv-count" }, texts.goalieMap(saved, goals)),
      element("div", { class: "mv-maps" }, kit.figure(rink.svg, texts.facedRink), element(
        "div",
        {},
        kit.figure(zoneNet(net, zones, goalie), texts.zones),
        element("p", { class: "mv-key" }, element("span", {}, savedSample(other), texts.savedShort), element("span", {}, kit.sample("goal"), texts.goalShort)),
        kit.figure(front.svg, texts.facedNet),
        element("p", { class: "mv-notes" }, shots.some((s) => s.at && s.at.estimated) ? element("span", {}, texts.estimatedNote) : null, unplaced ? element("span", {}, texts.unplaced(unplaced)) : null)
      ))
    );
  }
  const savedSample = (team) => {
    const s = kit.sampleFor({ result: "saved", team });
    s.firstChild.classList.add("guess");
    return s;
  };
  function zoneNet(net, zones, goalie) {
    const w = net.halfWidth, h = net.height, pad = 0.12, other = goalie.team === "blue" ? "red" : "blue", most = Math.max(1, ...zones.flat().map((z) => z.saved + z.goal));
    const svg = draw("svg", { viewBox: [-w - pad, -h - pad, 2 * (w + pad), h + pad * 2].map(n).join(" "), class: "mv-zones", role: "img" }), said = [];
    svg.style.setProperty("--unit", 2 * (w + pad) / 290);
    zones.forEach((row, r) => row.forEach((zone, c) => {
      const zw = 2 * w / ACROSS, zh = h / UP2, x = -w + c * zw, y = -h + r * zh, count = zone.saved + zone.goal;
      const cell = draw("rect", { x: n(x), y: n(y), width: n(zw), height: n(zh), class: "mv-zone" }, svg);
      cell.style.setProperty("--much", (count / most * 26).toFixed(0) + "%");
      said.push(`${texts.zoneNames[r][c]}: ${texts.goalieZone(zone.saved, zone.goal)}`);
      const line = (value, result2, dy) => {
        const g = draw("g", { transform: `translate(${n(x + zw / 2)} ${n(y + zh / 2)})`, class: value ? "" : "nothing" }, svg), inner = draw("g", { class: "mv-size" }, g);
        const mark = kit.sampleFor({ result: result2, team: other }).firstChild;
        if (result2 === "saved") mark.classList.add("guess");
        mark.setAttribute("transform", `translate(-11 ${dy})`);
        inner.append(mark);
        draw("text", { x: 4, y: dy + 5.5 }, inner).textContent = value;
      };
      line(zone.saved, "saved", -10);
      line(zone.goal, "goal", 11);
    }));
    draw("path", { d: `M${n(-w)},0V${n(-h)}H${n(w)}V0`, class: "mv-frame", "stroke-width": net.tube * 2 }, svg);
    svg.setAttribute("aria-label", said.join(". "));
    return svg;
  }
  if (many) {
    const first = [...all].sort((a, b) => faced(b).length - faced(a).length)[0];
    choice.querySelector("select").value = first.key;
    show([first]);
  } else show(all);
  return box;
}

// ../match-view/theme.js
var theme_default = {
  colors: { blue: "#3987e5", red: "#e66767", goal: "#f0c05a", ink: "#eef1f4", muted: "#9aa3ad", line: "#39414a", surface: "#171b20", panel: "#1e2329" },
  results: { goal: "Goal", saved: "Saved", post: "Post", blocked: "Blocked", wide: "Missed" },
  // also the order in the legend
  speed: (metresPerSecond) => Math.round(metresPerSecond * 3.6) + " km/h",
  distance: (metres) => metres.toFixed(metres < 10 ? 1 : 0) + " m",
  period: (period, overtime) => overtime ? "Overtime" : "Period " + period,
  texts: {
    goalsTitle: "Goals",
    mapsTitle: "Shot map",
    tabs: { shots: "All shots", player: "Player", goalie: "Goalies" },
    team: "Team",
    player: "Player",
    goalie: "Goalie",
    time: "Period",
    result: "Result",
    bothTeams: "Both teams",
    allPlayers: "All players",
    allPeriods: "Whole game",
    allResults: "All",
    // big numbers
    official: "Official stats",
    counted: "Counted from the recording",
    shotsOnGoal: "Shots on goal",
    goalsLabel: "Goals",
    assistsLabel: "Assists",
    savesLabel: "Saves",
    savesBy: (team) => "Saves by " + team,
    against: "Goals against",
    savePercent: "Save percentage",
    // goals
    playAll: (n2) => n2 === 1 ? "Play the goal" : `Play all ${n2} goals`,
    watch: "Watch",
    noGoals: "No goals.",
    assists: "Assists:",
    shortPeriod: (period, overtime) => overtime ? "OT" : "P" + period,
    goalsBefore: (n2) => n2 === 1 ? "1 goal was scored before the recording began. It is not shown here." : n2 + " goals were scored before the recording began. They are not shown here.",
    // maps
    rink: "Shot from here, shooting upwards",
    net: "Where they went, seen from the front",
    onMap: (n2) => n2 === 1 ? "On the maps: 1 shot, also counting misses" : `On the maps: ${n2} shots, also counting misses`,
    noShots: "No shots.",
    open: "Watch in 3D",
    close: "Close",
    list: "All shots as a list",
    none: "No shots match these filters.",
    by: { saved: (name) => "by " + name, blocked: (name) => "by " + name },
    after: { saved: "after a save", post: "off the post", blocked: "after a block", wide: "after a miss" },
    tipped: "tipped in front",
    estimate: "(estimate)",
    estimated: "estimated spot",
    estimatedNote: "Dashed on the net: an estimate. The puck was stopped first, this is where it was heading.",
    unknownPlayer: "Unknown player",
    noScorer: "No scorer",
    far: (metres) => metres + " beside the net",
    noPlace: (n2) => n2 === 1 ? "1 goal is not on the rink: the recording does not show where the shot came from." : n2 + " goals are not on the rink: the recording does not show where those shots came from.",
    blockedNote: (n2) => (n2 === 1 ? "1 blocked shot never got to the net." : n2 + " blocked shots never got to the net.") + " Blocks are estimates: some may be missing or wrong.",
    shortNote: (n2) => n2 === 1 ? "1 missed shot did not get as far as the net." : n2 + " missed shots did not get as far as the net.",
    beyond: "At the edge: further out than shown.",
    columns: { time: "Time", team: "Team", player: "Player", result: "Result", speed: "Speed", distance: "Distance" },
    // one player
    noPlayers: "The recording has no players.",
    hardest: "Hardest shot",
    noShotsBy: (name) => name + " has no shot in this recording.",
    heat: "Where they had the puck, attacking upwards",
    less: "Less",
    more: "More",
    heatNote: "An estimate from the recording.",
    noPuck: (name) => name + " did not have the puck in this recording.",
    // one goalie
    noGoalies: "Nobody played in goal.",
    goalieMap: (saved, goals) => `On the maps: ${saved} ${saved === 1 ? "save" : "saves"}, ${goals} ${goals === 1 ? "goal" : "goals"}`,
    facedRink: "Shots on this goalie, shot upwards",
    facedNet: "Every shot, seen from the front",
    zones: "By zone, seen from the front",
    savedShort: "Saved (zone is an estimate)",
    goalShort: "Goal",
    zoneNames: [["Top left", "Top middle", "Top right"], ["Bottom left", "Bottom middle", "Bottom right"]],
    goalieZone: (saved, goals) => `${saved} saved, ${goals} in`,
    unplaced: (n2) => n2 === 1 ? "1 of them has no known spot on the net." : n2 + " of them have no known spot on the net."
  }
};

// ../match-view/index.js
var views = 0;
var merge = (theme) => ({ ...theme_default, ...theme, colors: { ...theme_default.colors, ...theme.colors }, results: theme.results || theme_default.results, texts: { ...theme_default.texts, ...theme.texts } });
function createMatchView({ parent, game, result, official = null, theme: given = {}, link = null, goalLink = null, allGoals = null, person = null, go = (url) => location.assign(url) }) {
  const theme = merge(given), { texts } = theme, id = "mv" + ++views, root = element("div", { class: "mv" });
  for (const [key, value] of Object.entries(theme.colors)) root.style.setProperty("--mv-" + key, value);
  const kit = createKit({ root, id, game, theme, link, person, go });
  root.append(goalsPart(kit, result, { allGoals, before: goalLink }), element("h2", { class: "mv-title" }, texts.mapsTitle));
  const parts = { shots: shotsPart, player: playerPart, goalie: goaliePart }, tabs = element("div", { class: "mv-tabs", role: "tablist", "aria-label": texts.mapsTitle }), panels = {}, buttons = {};
  const open = (name, focus) => {
    kit.hide();
    if (!panels[name].firstChild) panels[name].append(parts[name](kit, result, official));
    for (const key of Object.keys(parts)) {
      panels[key].hidden = key !== name;
      buttons[key].setAttribute("aria-selected", String(key === name));
      buttons[key].tabIndex = key === name ? 0 : -1;
    }
    if (focus) buttons[name].focus();
  };
  for (const name of Object.keys(parts)) {
    buttons[name] = element("button", { type: "button", role: "tab", id: `${id}-${name}`, "aria-controls": `${id}-${name}-panel` }, texts.tabs[name]);
    buttons[name].addEventListener("click", () => open(name));
    panels[name] = element("div", { role: "tabpanel", id: `${id}-${name}-panel`, "aria-labelledby": `${id}-${name}` });
    tabs.append(buttons[name]);
  }
  tabs.addEventListener("keydown", (event) => {
    const names = Object.keys(parts), step = { ArrowRight: 1, ArrowLeft: -1 }[event.key], at = names.findIndex((k) => buttons[k] === document.activeElement);
    if (step && at >= 0) {
      event.preventDefault();
      open(names[(at + step + names.length) % names.length], true);
    }
  });
  root.append(tabs, ...Object.values(panels), kit.card);
  parent.append(root);
  open("shots");
  return { element: root, open, destroy: () => {
    kit.destroy();
    root.remove();
  } };
}

// ../rink-viewer/core/goalie-pose.js
var SLIDING = 1;
var EXTEND_LEFT = 2;
var EXTEND_RIGHT = 4;
var FREE_LOOK = 8;
var SPRINT = 16;
var STATE_SIZE = 3;

// ../rink-viewer/adapters/mhl.js
var BODY = 1;
var STICK = 2;
var POSITION = 512;
var BLADE_STEP = 12.5 * Math.PI / 180;
var BLADE_PIVOT = [0, 0.118, -1.328];
var GOALIE_PIVOT = [0, 0.0902, -1.337];
var TEAMS2 = { 1: "blue", 2: "red" };
var POSTS_BEFORE_LINE = 0.414;
var NET = { halfWidth: 1.62, height: 1.685, tube: 0.065, depth: 1.84, topDepth: 1, opening: 1.49 };
var RINKS = {
  // creaseForward: how far the crease's circle is moved towards the middle. scene: which of the theme's scenes it is.
  // The edges are those of the boards in r_607's bundles, which are also what the game collides with; Square stands 10 cm to one side.
  smallrink: { scene: "stubby", creaseForward: 0.04, halfWidth: 22.5, halfLength: 35.75, corner: 12.75, line: 30.309, ice: 0.0366, circles: { x: 10.3, z: 19.8, radius: 6.5 }, center: 6.4, crease: 3.7 },
  sqaurerink: { scene: "square", creaseForward: -0.23, middle: 0.1, halfWidth: 22.49, halfLength: 23.14, corner: 12.75, line: 17.459, ice: 0.0366, circles: null, center: 6.4, crease: 3.7 },
  circlerink: { scene: "circle", creaseForward: -0.23, halfWidth: 27.31, halfLength: 27.31, corner: 27.31, line: 27.799, ice: 0.0108, circles: null, center: 6.4, crease: 3.7, noGoalLine: true, bay: { halfWidth: 2.05, depth: 2.76 } }
};
var FULL = { halfWidth: 22.5, halfLength: 45.75, corner: 12.75, line: 40.259, ice: 0.0366, circles: { x: 10.06, z: 29.73, radius: 6.7 }, center: 6.57, crease: 3.7, blue: 13.27 };
var median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s[s.length >> 1];
};
function rinkOf(replay) {
  const name = String(replay.header.rink || "").toLowerCase();
  let far = 0;
  const depths = [];
  const pucks = replay.segments.filter((s) => s.kind !== BODY && s.kind !== STICK);
  for (const s of pucks) for (const v of s.values) far = Math.max(far, Math.abs(v[2]) / POSITION);
  for (const goal of replay.goals) for (const s of pucks) {
    let k = s.ms.findIndex((ms) => ms >= goal.ms - 40);
    if (k > 0 && s.ms[k] < goal.ms + 80 && Math.abs(s.values[k][0]) / POSITION < 1.7) depths.push(Math.abs(s.values[k][2]) / POSITION);
  }
  let rink = RINKS[name] || (far > 37 ? FULL : RINKS.smallrink);
  const inNet = depths.filter((d) => d > 12 && d < 45);
  if (inNet.length) {
    const seen = median(inNet);
    if (seen < rink.line - 0.6 || seen > rink.line + 2.2) {
      const other = [rink, ...Object.values(RINKS), FULL].find((r) => seen > r.line - 0.6 && seen < r.line + 2.2);
      rink = { ...rink, line: other ? other.line : seen - 0.3 };
      if (rink.line > rink.halfLength) rink = FULL;
    }
  }
  return rink;
}
function track(kind, segment, id) {
  return {
    id,
    kind,
    player: null,
    times: new Float64Array(64),
    position: new Float32Array(192),
    rotation: new Float32Array(256),
    state: kind === "body" ? new Int16Array(64 * STATE_SIZE) : null,
    count: 0,
    done: 0,
    segment
  };
}
var grown = (old, size) => {
  const next = new old.constructor(size);
  next.set(old);
  return next;
};
var cross = (q, v) => {
  const tx = 2 * (q[1] * v[2] - q[2] * v[1]), ty = 2 * (q[2] * v[0] - q[0] * v[2]), tz = 2 * (q[0] * v[1] - q[1] * v[0]);
  return [v[0] + q[3] * tx + q[1] * tz - q[2] * ty, v[1] + q[3] * ty + q[2] * tx - q[0] * tz, v[2] + q[3] * tz + q[0] * ty - q[1] * tx];
};
function extend(t, ice, body) {
  const { ms, values } = t.segment;
  if (ms.length > t.times.length) {
    const size = Math.ceil(ms.length * 1.5);
    t.times = grown(t.times, size);
    t.position = grown(t.position, size * 3);
    t.rotation = grown(t.rotation, size * 4);
    if (t.state) t.state = grown(t.state, size * STATE_SIZE);
  }
  let k = 0;
  for (let i = t.count; i < ms.length; i++) {
    const v = values[i];
    t.times[i] = ms[i];
    let x = v[0] / POSITION, y = v[1] / POSITION - ice, z = -v[2] / POSITION;
    const n2 = 1 / (Math.hypot(v[3], v[4], v[5], v[6]) || 1);
    let q = [-v[3] * n2, -v[4] * n2, v[5] * n2, v[6] * n2];
    if (t.kind === "stick" && body) {
      const times = body.ms;
      if (times[i] === ms[i]) k = i;
      else {
        while (k + 1 < times.length && times[k + 1] <= ms[i]) k++;
        while (k > 0 && times[k] > ms[i]) k--;
      }
      const steps = body.values[Math.min(k, body.values.length - 1)][10];
      if (steps) {
        const a = steps * BLADE_STEP / 2, s = Math.sin(a), c = Math.cos(a);
        const pivot = t.player && t.player.goalie ? GOALIE_PIVOT : BLADE_PIVOT;
        const turned = cross([0, 0, s, c], pivot), o = cross(q, [pivot[0] - turned[0], pivot[1] - turned[1], 0]);
        x += o[0];
        y += o[1];
        z += o[2];
        q = [q[0] * c + q[1] * s, q[1] * c - q[0] * s, q[2] * c + q[3] * s, q[3] * c - q[2] * s];
      }
    }
    t.position[i * 3] = x;
    t.position[i * 3 + 1] = y;
    t.position[i * 3 + 2] = z;
    for (let j = 0; j < 4; j++) t.rotation[i * 4 + j] = q[j];
    if (t.state) {
      const f = v[7];
      t.state[i * STATE_SIZE] = (f & 2 ? SLIDING : 0) | (f & 8 ? EXTEND_LEFT : 0) | (f & 16 ? EXTEND_RIGHT : 0) | (f & 96 ? FREE_LOOK : 0) | (f & 1 ? SPRINT : 0);
      t.state[i * STATE_SIZE + 1] = Math.max(-720, Math.min(720, -v[9]));
      t.state[i * STATE_SIZE + 2] = Math.max(-360, Math.min(360, -v[8]));
    }
  }
  t.count = ms.length;
}
var PLAYING = [3, 4, 5, 6];
function mhlAdapter() {
  const tracks = /* @__PURE__ */ new Map(), players = /* @__PURE__ */ new Map();
  let rink = null;
  return function convert(replay, { live = false, teams = {} } = {}) {
    if (!rink || live) rink = rinkOf(replay);
    const ice = rink.ice, list = [];
    const bodies = replay.segments.filter((s) => s.kind === BODY);
    for (const segment of replay.segments) {
      const id = `${segment.kind}:${segment.key}:${segment.ms[0]}`;
      let t = tracks.get(id);
      if (!t) {
        t = track(segment.kind === BODY ? "body" : segment.kind === STICK ? "stick" : "puck", segment, id);
        tracks.set(id, t);
        if (segment.player) {
          const p = segment.player, key = [p.clientId, p.team, p.role].join(":");
          if (!players.has(key)) players.set(key, { id: key, team: TEAMS2[p.team] || "none", goalie: p.role === 2, hand: p.handedness === 2 ? -1 : 1, name: p.name, number: p.number });
          t.player = players.get(key);
          if (t.kind === "stick") {
            t.body = bodies.filter((b) => b.player && b.player.clientId === p.clientId && b.ms[0] <= segment.ms[0] + 200).sort((a, b) => b.ms[0] - a.ms[0])[0] || null;
          }
        }
      }
      t.segment = segment;
      if (segment.ms.length > t.count) extend(t, ice, t.body);
      list.push(t);
    }
    let played = null;
    const states = replay.states.map((s) => {
      if (s.phase === 4) played = s;
      return {
        ms: s.ms,
        period: s.period,
        overtime: s.overtime,
        score: { blue: s.blue, red: s.red },
        clock: played && played.period === s.period ? played.clock : null,
        playing: PLAYING.includes(s.phase),
        inPlay: s.phase === 4,
        // for the scoreboard, which shows the game's own timer whatever it counts. outside: before the game and after it
        timer: s.clock,
        warmup: s.phase === 1,
        outside: [0, 1, 2, 9, 10].includes(s.phase)
      };
    });
    const front = rink.line - POSTS_BEFORE_LINE;
    return {
      live,
      duration: replay.duration,
      tracks: list,
      states,
      teams: { blue: { name: "Blue", ...teams.blue }, red: { name: "Red", ...teams.red } },
      events: replay.goals.map((g) => ({ type: "goal", ms: g.ms, team: g.team, scorer: g.scorer, assists: g.assists, score: { blue: g.blue, red: g.red } })),
      rink: { ...rink, name: replay.header.rink },
      // The blue team's net is at the far end of the game's z axis, which is -z here. z: where the posts stand.
      nets: [{ team: "blue", x: 0, z: -front, facing: 1, line: POSTS_BEFORE_LINE, ...NET }, { team: "red", x: 0, z: front, facing: -1, line: POSTS_BEFORE_LINE, ...NET }],
      // drag and gravity: measured on a local server with the live servers' mods, 23 December 2026
      puck: { radius: 0.152, height: 0.1, drag: 0.3, gravity: 9.81 }
    };
  };
}

// theme.js
var theme_default2 = {
  colors: { blue: "#2f6fd0", red: "#cf3b32", goal: "#e0bf80", ink: "#ece6da", muted: "#a49c90", line: "#37343d", surface: "#151418", panel: "#1d1b21" },
  period: (period, overtime) => overtime ? "Overtime" : ["1st", "2nd", "3rd"][period - 1] ? ["1st", "2nd", "3rd"][period - 1] + " period" : "Period " + period,
  texts: { open: "Watch in 3D" }
};

// page.js
var LEAD = 3e3;
var GOAL_LEAD = 6e3;
function officialOf(match) {
  const row = (key) => (match.teamStats || []).find((r) => r.key === key) || {}, shots = row("shots"), saves = row("saves"), board = { blue: match.blueScore, red: match.redScore };
  const teams = Object.fromEntries(["blue", "red"].map((t) => [t, { goals: board[t], shots: shots[t], saves: saves[t] }]));
  const all = (match.players || []).map((p) => ({ ...p, team: String(p.team).toLowerCase(), gameName: p.gameName || p.name }));
  const alone = (p, key) => all.filter((q) => q.team === p.team && q[key] === p[key]).length === 1;
  return { teams, players: all.filter((p) => alone(p, "gameName") && alone(p, "name")) };
}
function rename(game, players) {
  const named = (name, team) => {
    const typed = String(name || "").trim(), p = players.find((q) => q.team === team && q.gameName === typed);
    return p ? p.name : typed;
  };
  for (const player of new Set(game.tracks.map((t) => t.player))) if (player) player.name = named(player.name, player.team);
  for (const e of game.events) {
    e.scorer = named(e.scorer, e.team);
    e.assists = (e.assists || []).map((name) => named(name, e.team));
  }
}
async function showShots(box, match) {
  const say = (text) => {
    const p = document.createElement("p");
    p.className = "mp-note";
    p.textContent = text;
    box.append(p);
    return p;
  };
  const title = document.createElement("h2");
  title.textContent = "Shot map";
  box.append(title);
  box.hidden = false;
  if (!match.replay) return say("There is no replay of this game, so there is no shot map.");
  if (!("DecompressionStream" in window)) return say("This browser is too old for the shot map. Update it and try again.");
  const note = say("The shot map is worked out from the 3D replay…");
  await new Promise((seen) => {
    const watcher = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        watcher.disconnect();
        seen();
      }
    }, { rootMargin: "300px" });
    watcher.observe(note);
  });
  const own2 = officialOf(match);
  let game, result;
  try {
    const response = await fetch("/replays/" + encodeURIComponent(match.id) + ".mhlr");
    if (!response.ok) throw new Error(response.status);
    const replay2 = await window.MHLR.read(await response.arrayBuffer());
    if (!replay2.segments.length || !replay2.duration) throw new Error("empty");
    const names = Object.fromEntries(["blue", "red"].filter((t) => match[t] && match[t].name).map((t) => [t, { name: match[t].name }]));
    game = mhlAdapter()(replay2, { teams: names });
    rename(game, own2.players);
    result = analyse(game);
  } catch (error) {
    console.error("[shot map]", error);
    note.textContent = "The shot map could not be loaded. Reload the page to try again.";
    return;
  }
  note.remove();
  title.remove();
  const maps = document.createElement("div");
  box.append(maps);
  const replay = `/replays?id=${encodeURIComponent(match.id)}`;
  createMatchView({
    parent: maps,
    game,
    result,
    theme: theme_default2,
    official: own2,
    go: (url) => window.MHLViewer ? MHLViewer.open(url) : location.assign(url),
    link: (shot) => `${replay}&t=${Math.max(0, shot.ms - LEAD)}`,
    goalLink: (goal) => `${replay}&t=${Math.max(0, goal.ms - GOAL_LEAD)}`,
    allGoals: `${replay}&play=goals`,
    // A name opens the player's profile, where the match page knows it.
    person: ({ name, team }) => {
      const p = own2.players.find((q) => q.team === team && q.name === name);
      return p && p.profile ? "/?player=" + encodeURIComponent(p.profile) : null;
    }
  });
  const official = (match.teamStats || []).find((row) => row.key === "shots"), found = result.counts.teams;
  const goals = ["blue", "red"].map((t) => found[t].goals), board = [match.blueScore, match.redScore];
  const parts = ["The maps are worked out from the 3D replay. The big numbers are the official stats where there are any."];
  const twice = (t) => result.shots.filter((s) => s.team === t && s.after === "saved").length, here = (t) => found[t].onTarget + twice(t);
  if (official && twice("blue") + twice("red")) parts.push("A shot that was saved and then went in is one shot here and two in the official stats.");
  if (official && (official.blue !== here("blue") || official.red !== here("red"))) parts.push(`Counted the official way the map has ${here("blue")} : ${here("red")} shots on goal, the official stats have ${official.blue} : ${official.red}.`);
  if (goals[0] !== board[0] || goals[1] !== board[1]) parts.push(`The replay has ${goals[0]} : ${goals[1]} of the goals, so it does not cover the whole game.`);
  say(parts.join(" "));
}
export {
  officialOf,
  rename,
  showShots
};
