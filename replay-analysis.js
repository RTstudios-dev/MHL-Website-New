// Built from analysis/ with: node rink-viewer/build.mjs. Change the sources there, not this file.
(() => {
  // ../analysis/motion.js
  var unturn = (q, o, x, y, z, out) => {
    const a = -q[o], b = -q[o + 1], c = -q[o + 2], w = q[o + 3];
    const tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
    out[0] = x + w * tx + b * tz - c * ty;
    out[1] = y + w * ty + c * tx - a * tz;
    out[2] = z + w * tz + a * ty - b * tx;
    return out;
  };
  function indexAt(track, ms) {
    let low = -1, high = track.count - 1;
    while (low < high) {
      const m = low + high + 1 >> 1;
      if (track.times[m] <= ms) low = m;
      else high = m - 1;
    }
    return low;
  }
  function positionAt(track, ms) {
    const i = indexAt(track, ms);
    if (i < 0 || ms > track.times[track.count - 1] + 60) return null;
    const j = Math.min(i + 1, track.count - 1), span = track.times[j] - track.times[i], f = span > 0 && span < 500 ? (ms - track.times[i]) / span : 0;
    return [0, 1, 2].map((k) => track.position[i * 3 + k] + (track.position[j * 3 + k] - track.position[i * 3 + k]) * f);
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
    const n = puck.count - 1, T = puck.times, P = puck.position, { radius, height, gravity, drag } = game.puck, low = height / 2;
    const V = new Float32Array(Math.max(0, n) * 3), dt = (i) => Math.max(1e-3, (T[i + 1] - T[i]) / 1e3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) V[i * 3 + k] = (P[i * 3 + 3 + k] - P[i * 3 + k]) / dt(i);
    const kink = new Float32Array(n + 1), rise = new Float32Array(n + 1);
    for (let i = 1; i < n; i++) {
      const s = (dt(i) + dt(i - 1)) / 2, keep = Math.exp(-drag * s), a = i * 3, b = a - 3;
      kink[i] = Math.hypot(V[a] - V[b] * keep, V[a + 2] - V[b + 2] * keep);
      rise[i] = V[a + 1] - (V[b + 1] - gravity * s);
    }
    const speed = (i) => Math.hypot(V[i * 3], V[i * 3 + 1], V[i * 3 + 2]);
    const bump = (i) => i > 0 && i < n && kink[i] > 0.7 + 0.03 * speed(Math.max(0, i - 1));
    const at = [0, 0, 0];
    let first = 1;
    function gapIn(i, track, gap) {
      const k = indexAt(track, T[i]);
      if (k < 0 || track.times[k] < T[i] - 100) return Infinity;
      const m = Math.min(k + 1, track.count - 1), span = track.times[m] - track.times[k];
      const dx = P[i * 3] - track.position[k * 3], dz = P[i * 3 + 2] - track.position[k * 3 + 2], reach = 3.2 + speed(i) * dt(i);
      if (dx * dx + dz * dz > reach * reach) return Infinity;
      const knocked = bump(i) || bump(i + 1);
      let best = Infinity;
      for (let s = 0; s <= STEPS; s++) {
        const f = s / STEPS, ms = T[i] + (T[i + 1] - T[i]) * f, g = span > 0 ? Math.min(1, Math.max(0, (ms - track.times[k]) / span)) : 0, near = g < 0.5 ? k : m;
        for (let way = 0; way < (knocked ? 3 : 1); way++) {
          if (way === 1 && i === 0 || way === 2 && i + 1 >= n) continue;
          const t = way === 1 ? f * dt(i) : (f - 1) * dt(i);
          for (let c = 0; c < 3; c++) {
            const straight = P[i * 3 + c] + (P[i * 3 + 3 + c] - P[i * 3 + c]) * f;
            const p = way === 0 ? straight : way === 1 ? P[i * 3 + c] + V[i * 3 - 3 + c] * t : P[i * 3 + 3 + c] + V[i * 3 + 3 + c] * t;
            at[c] = (c === 1 ? Math.max(low, p) : p) - track.position[k * 3 + c] - (track.position[m * 3 + c] - track.position[k * 3 + c]) * g;
          }
          const here = gap(unturn(track.rotation, near * 4, at[0], at[1], at[2], own), track, near);
          if (here < best - 0.02) {
            best = here;
            first = f;
          }
        }
      }
      return best;
    }
    const stick = (l) => stickGap(sizes.stick, l);
    const body = (l, track, k) => {
      const goalie = track.player && track.player.goalie, stands = toBox(l, goalie ? sizes.goalie : sizes.skater);
      return goalie && track.state && track.state[k * 3] & 1 ? Math.min(stands, toBox(l, sizes.down)) : stands;
    };
    const posts = [];
    function frameGap(i, net) {
      let best = Infinity;
      for (let way = 0; way < 3; way++) for (let s = 0; s <= STEPS; s++) {
        if (way === 1 && i === 0 || way === 2 && i + 1 >= n) continue;
        const f = s / STEPS, t = way === 1 ? f * dt(i) : (f - 1) * dt(i);
        const p = [0, 1, 2].map((c) => way === 0 ? P[i * 3 + c] + (P[i * 3 + 3 + c] - P[i * 3 + c]) * f : way === 1 ? P[i * 3 + c] + V[i * 3 - 3 + c] * t : P[i * 3 + 3 + c] + V[i * 3 + 3 + c] * t);
        const x = Math.abs(p[0] - net.x), y = Math.max(low, p[1]), z = p[2] - net.z;
        const post = y < net.height ? Math.hypot(x - net.halfWidth, z) - radius : Infinity, bar = x < net.halfWidth ? Math.hypot(y - net.height, z) - radius * 0.7 : Infinity;
        best = Math.min(best, (post < bar ? post : bar) - net.tube);
      }
      return best;
    }
    const touches = [], open = /* @__PURE__ */ new Map();
    for (let i = 0; i < n; i++) {
      const knocked = bump(i) || bump(i + 1), hits = [];
      for (const track of objects) {
        const isStick = track.kind === "stick", gap = gapIn(i, track, isStick ? stick : body);
        if (gap > 0.7) continue;
        const skater = !isStick && !(track.player && track.player.goalie);
        const touching = gap < radius + (isStick ? 0.03 : -0.05) && (knocked || !skater), could = knocked && gap < radius + (isStick ? 0.16 : track.player && track.player.goalie ? 0.35 : 0.2);
        if (touching || could) hits.push({ track, stick: isStick, gap, sure: touching, when: first });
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
    const { velocity: V, kink, touches, posts } = found, T = puck.times, P = puck.position, n = puck.count - 1;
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
      let a = Math.min(j, n - 1);
      while (a < n - 1 && a < j + 2 && !begins.has(a) && !begins.has(a + 1) && kink[a + 1] > 0.5 + 0.02 * found.speed(a)) a++;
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
    for (let i = 0; i < n; i++) {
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
        const net = netAgainst(shot.player.team), p = place(i + 1), v = i + 1 < n ? move(i + 1) : move(i);
        const threat = ahead(net, p) > 0 && closing(net, v) > SLOW;
        if (stopper) {
          if (!threat) confirm();
        } else if (flying && threat && !shot.onTarget && i > shot.way.i && i + 1 < n && passing(i + 1)) {
          shot = null;
          flying = false;
        } else if (flying ? !threat : !held.size) commit(null, null, T[i + 1]);
      }
    }
    if (stopper) confirm();
    if (shot) commit(null, null, T[n]);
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
    const n = puck.count - 1, T = puck.times, P = puck.position, owner = new Array(Math.max(0, n)).fill(null), shared = new Uint8Array(Math.max(0, n));
    const sticks = touches.filter((t) => t.stick);
    for (const t of sticks) for (let k = t.i; k <= t.j && k < n; k++) {
      if (owner[k] && owner[k] !== t.player) shared[k] = 1;
      owner[k] = t.player;
    }
    const others = touches.map((t) => [t.i, t.player]).sort((a, b) => a[0] - b[0]);
    let last = -1;
    for (let k = 0, o = 0; k < n; k++) {
      if (!owner[k]) continue;
      if (last >= 0 && k > last + 1 && owner[last] === owner[k] && T[k] - T[last + 1] <= KEPT) {
        while (o < others.length && others[o][0] <= last) o++;
        let free = true;
        for (let q = o; q < others.length && others[q][0] < k; q++) if (others[q][1] !== owner[k]) free = false;
        if (free) for (let q = last + 1; q < k; q++) owner[q] = owner[k];
      }
      last = k;
    }
    for (let k = 0; k < n; k++) {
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
  function cut(track, fastest) {
    const { times: T, position: P, count } = track, parts = [];
    let from = 0;
    for (let i = 1; i <= count; i++) {
      if (i < count && Math.hypot(P[i * 3] - P[i * 3 - 3], P[i * 3 + 1] - P[i * 3 - 2], P[i * 3 + 2] - P[i * 3 - 1]) <= fastest * Math.max(0.02, (T[i] - T[i - 1]) / 1e3)) continue;
      parts.push([from, i]);
      from = i;
    }
    return parts.length === 1 ? [track] : parts.map(([a, b]) => ({ ...track, times: T.slice(a, b), position: P.slice(a * 3, b * 3), rotation: null, count: b - a }));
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
      const { player, touch, way, result, goal } = raw, net = game.nets.find((n) => n.team !== (goal ? goal.event.team : player.team));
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

  // ../analysis/worker.js
  self.onmessage = ({ data: { id, game } }) => {
    try {
      self.postMessage({ id, result: analyse(game) });
    } catch (error) {
      self.postMessage({ id, error: String(error && error.message || error) });
    }
  };
})();
