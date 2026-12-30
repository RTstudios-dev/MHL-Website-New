// Built from rink-viewer/ with: node rink-viewer/build.mjs. Change the sources there, not this file.

// core/index.js
import * as THREE15 from "/three.module.min.js";

// core/playback.js
var GAP = 500;
var JUMP = 4;
function indexAt(track2, ms) {
  const times = track2.times;
  let low = 0, high = track2.count - 1;
  const hint = track2.hint || 0;
  if (hint < high && times[hint] <= ms && ms < times[hint + 1]) return hint;
  while (low < high) {
    const middle = low + high + 1 >> 1;
    if (times[middle] <= ms) low = middle;
    else high = middle - 1;
  }
  track2.hint = low;
  return low;
}
var present = (track2, ms) => track2.count > 0 && ms >= track2.times[0] && ms <= track2.times[track2.count - 1] + 60;
var jumped = (p, a, b) => {
  const x = p[b * 3] - p[a * 3], y = p[b * 3 + 1] - p[a * 3 + 1], z = p[b * 3 + 2] - p[a * 3 + 2];
  return x * x + y * y + z * z > JUMP * JUMP;
};
var joined = (track2, a) => a >= 0 && a + 1 < track2.count && track2.times[a + 1] - track2.times[a] < GAP && !jumped(track2.position, a, a + 1);
function slerp(r, a, b, f, out) {
  let ax = r[a], ay = r[a + 1], az = r[a + 2], aw = r[a + 3], bx = r[b], by = r[b + 1], bz = r[b + 2], bw = r[b + 3];
  let cos = ax * bx + ay * by + az * bz + aw * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  let u = 1 - f, v = f;
  if (cos < 0.9995) {
    const angle = Math.acos(cos), s = Math.sin(angle);
    u = Math.sin(u * angle) / s;
    v = Math.sin(v * angle) / s;
  }
  ax = ax * u + bx * v;
  ay = ay * u + by * v;
  az = az * u + bz * v;
  aw = aw * u + bw * v;
  const n = 1 / Math.sqrt(ax * ax + ay * ay + az * az + aw * aw);
  out[0] = ax * n;
  out[1] = ay * n;
  out[2] = az * n;
  out[3] = aw * n;
}
function smooth(track2, a, f, span, out) {
  const p = track2.position, t = track2.times, before = joined(track2, a - 1), after = joined(track2, a + 1);
  const f2 = f * f, f3 = f2 * f, h1 = f3 - 2 * f2 + f, h2 = f3 - f2, h3 = 3 * f2 - 2 * f3;
  for (let i = 0; i < 3; i++) {
    const p1 = p[a * 3 + i], p2 = p[a * 3 + 3 + i], straight = p2 - p1;
    const v1 = before ? (p2 - p[a * 3 - 3 + i]) / (t[a + 1] - t[a - 1]) * span : straight;
    const v2 = after ? (p[a * 3 + 6 + i] - p1) / (t[a + 2] - t[a]) * span : straight;
    out[i] = p1 + straight * h3 + v1 * h1 + v2 * h2;
  }
}
var hit = { at: 0, x: 0, y: 0, z: 0, sharp: false };
function findHit(track2, a, span) {
  hit.sharp = false;
  if (!joined(track2, a - 1) || !joined(track2, a + 1)) return false;
  const p = track2.position, t = track2.times, i = a * 3;
  const s1 = span / (t[a] - t[a - 1]), s2 = span / (t[a + 2] - t[a + 1]);
  const ux = (p[i] - p[i - 3]) * s1, uy = (p[i + 1] - p[i - 2]) * s1, uz = (p[i + 2] - p[i - 1]) * s1;
  const wx = (p[i + 6] - p[i + 3]) * s2, wy = (p[i + 7] - p[i + 4]) * s2, wz = (p[i + 8] - p[i + 5]) * s2;
  const dx = wx - ux, dy = wy - uy, dz = wz - uz, change = dx * dx + dy * dy + dz * dz;
  if (change < 0.0225) return false;
  hit.sharp = true;
  if (track2.held && track2.held(a)) return false;
  const gx = p[i + 3] - p[i] - wx, gy = p[i + 4] - p[i + 1] - wy, gz = p[i + 5] - p[i + 2] - wz;
  const f = -(gx * dx + gy * dy + gz * dz) / change;
  if (!(f > 0.02 && f < 0.98)) return false;
  const miss = Math.hypot(gx + dx * f, gy + dy * f, gz + dz * f);
  if (miss > 0.12 + 0.2 * Math.sqrt(change)) return false;
  hit.at = f;
  hit.x = p[i] + (ux * f + gx + wx * f) / 2;
  hit.y = p[i + 1] + (uy * f + gy + wy * f) / 2;
  hit.z = p[i + 2] + (uz * f + gz + wz * f) / 2;
  return true;
}
function poseAt(track2, ms, out) {
  if (!present(track2, ms)) return false;
  const a = indexAt(track2, ms), p = track2.position;
  out.index = a;
  if (!joined(track2, a)) {
    for (let i = 0; i < 3; i++) out.position[i] = p[a * 3 + i];
    for (let i = 0; i < 4; i++) out.rotation[i] = track2.rotation[a * 4 + i];
    return true;
  }
  const span = track2.times[a + 1] - track2.times[a], f = Math.min(1, Math.max(0, (ms - track2.times[a]) / span));
  if (track2.kind === "puck" && findHit(track2, a, span)) {
    const first = f < hit.at, g = first ? f / hit.at : (f - hit.at) / (1 - hit.at), j = first ? a * 3 : a * 3 + 3;
    const from = first ? 1 - g : g;
    out.position[0] = p[j] * from + hit.x * (1 - from);
    out.position[1] = p[j + 1] * from + hit.y * (1 - from);
    out.position[2] = p[j + 2] * from + hit.z * (1 - from);
  } else if (track2.kind === "puck" && hit.sharp) {
    for (let i = 0; i < 3; i++) out.position[i] = p[a * 3 + i] * (1 - f) + p[a * 3 + 3 + i] * f;
  } else smooth(track2, a, f, span, out.position);
  slerp(track2.rotation, a * 4, a * 4 + 4, f, out.rotation);
  return true;
}
var pose = () => ({ position: [0, 0, 0], rotation: [0, 0, 0, 1], index: 0 });

// core/contacts.js
var STEP = 1e3 / 120;
var BLOCK = 60;
var SMOOTH = [0.06, 0.12, 0.2, 0.24, 0.2, 0.12, 0.06];
var SKIN = 15e-4;
function plate(corners, half) {
  let y = 0, z = 0, reach = 0;
  for (const c of corners) {
    y += c[0] / corners.length;
    z += c[1] / corners.length;
  }
  for (const c of corners) reach = Math.max(reach, Math.hypot(c[0] - y, c[1] - z));
  const edges = corners.map((c, i) => {
    const n = corners[(i + 1) % corners.length], dy = n[0] - c[0], dz = n[1] - c[1], l = Math.hypot(dy, dz) || 1;
    return [dy / l, dz / l];
  });
  return { corners, edges, half, y, z, reach: reach + half };
}
var turn = (q, x, y, z, out) => {
  const tx = 2 * (q[1] * z - q[2] * y), ty = 2 * (q[2] * x - q[0] * z), tz = 2 * (q[0] * y - q[1] * x);
  out[0] = x + q[3] * tx + q[1] * tz - q[2] * ty;
  out[1] = y + q[3] * ty + q[2] * tx - q[0] * tz;
  out[2] = z + q[3] * tz + q[0] * ty - q[1] * tx;
  return out;
};
var back = [0, 0, 0, 1];
var unturn = (q, x, y, z, out) => {
  back[0] = -q[0];
  back[1] = -q[1];
  back[2] = -q[2];
  back[3] = q[3];
  return turn(back, x, y, z, out);
};
var push = [0, 0, 0];
function overlap(piece, puck, c, a) {
  const { corners, edges, half } = piece;
  let best = Infinity, bx = 0, by = 0, bz = 0;
  const test = (x, y, z, sideOnly) => {
    const l = Math.hypot(x, y, z);
    if (l < 1e-6) return true;
    x /= l;
    y /= l;
    z /= l;
    const along = x * a[0] + y * a[1] + z * a[2];
    const reach = puck.radius * Math.sqrt(Math.max(0, 1 - along * along)) + puck.height / 2 * Math.abs(along);
    const center = x * c[0] + y * c[1] + z * c[2];
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < corners.length; i++) {
      const d = y * corners[i][0] + z * corners[i][1];
      if (d < low) low = d;
      if (d > high) high = d;
    }
    const thick = Math.abs(x) * half;
    const up = high + thick - (center - reach), down = center + reach - (low - thick);
    if (up <= 0 || down <= 0) return false;
    if (sideOnly) return true;
    if (up < best) {
      best = up;
      bx = x;
      by = y;
      bz = z;
    }
    if (down < best) {
      best = down;
      bx = -x;
      by = -y;
      bz = -z;
    }
    return true;
  };
  if (!test(1, 0, 0)) return false;
  if (!test(a[0], a[1], a[2])) return false;
  for (let i = 0; i < edges.length; i++) {
    const ey = edges[i][0], ez = edges[i][1];
    if (!test(0, -ez, ey)) return false;
    if (!test(a[1] * ez - a[2] * ey, -a[0] * ez, a[0] * ey)) return false;
  }
  for (let i = 0; i < corners.length; i++) for (let s = -1; s < 2; s += 2) {
    const x = s * half - c[0], y = corners[i][0] - c[1], z = corners[i][1] - c[2], t = x * a[0] + y * a[1] + z * a[2];
    if (!test(x - a[0] * t, y - a[1] * t, z - a[2] * t)) return false;
  }
  if (!test(0, a[2], -a[1])) return false;
  push[0] = bx * (best + SKIN);
  push[1] = by * (best + SKIN);
  push[2] = bz * (best + SKIN);
  return true;
}
function createContacts(world) {
  const { puck } = world, cache = /* @__PURE__ */ new WeakMap(), stickPose = pose(), puckPose = pose(), raw = pose();
  const axis = [0, 0, 0], c = [0, 0, 0], a = [0, 0, 0], v = [0, 0, 0], near = [];
  const list = [];
  function stickAt(track2, ms, out) {
    if (!poseAt(track2, ms, out)) return false;
    const parts2 = world.sticks(track2);
    if (!parts2) return true;
    let low = 0;
    for (const part of parts2) for (const corner of part.corners) for (let s = -1; s < 2; s += 2) {
      turn(out.rotation, s * part.half, corner[0], corner[1], v);
      if (out.position[1] + v[1] < low) low = out.position[1] + v[1];
    }
    if (low < 0) out.position[1] -= low;
    for (let round = 0; round < 3; round++) {
      let deep = 5e-4, px = 0, py = 0, pz = 0;
      const each = (check) => {
        for (const part of parts2) for (let c2 = 0; c2 < part.corners.length; c2++) {
          const a2 = part.corners[c2], b = part.corners[(c2 + 1) % part.corners.length], n = Math.ceil(Math.hypot(a2[0] - b[0], a2[1] - b[1]) / 0.04);
          for (let i = 0; i < n; i++) {
            turn(out.rotation, 0, a2[0] + (b[0] - a2[0]) * i / n, a2[1] + (b[1] - a2[1]) * i / n, v);
            check(out.position[0] + v[0], out.position[1] + v[1], out.position[2] + v[2], part.half);
          }
        }
      };
      for (const post of world.posts || []) {
        if (Math.abs(out.position[0] - post.x) > 2 || Math.abs(out.position[2] - post.z) > 2) continue;
        each((x, y, z, half) => {
          const dx = x - post.x, dz = z - post.z, d = Math.hypot(dx, dz), o = post.radius + half - d;
          if (y < post.height && o > deep && d > 1e-3) {
            deep = o;
            px = dx / d;
            py = 0;
            pz = dz / d;
          }
        });
      }
      for (const bar2 of world.bars || []) {
        if (Math.abs(out.position[2] - bar2.z) > 2 || Math.abs(out.position[0] - bar2.x) > bar2.halfWidth + 1.7) continue;
        each((x, y, z, half) => {
          const dy = y - bar2.y, dz = z - bar2.z, d = Math.hypot(dy, dz), o = bar2.radius + half - d;
          if (Math.abs(x - bar2.x) < bar2.halfWidth && o > deep && d > 1e-3) {
            deep = o;
            px = 0;
            py = dy / d;
            pz = dz / d;
          }
        });
      }
      if (!px && !py && !pz) break;
      out.position[0] += px * deep;
      out.position[1] += py * deep;
      out.position[2] += pz * deep;
    }
    return true;
  }
  function gather(sticks, ms, p) {
    near.length = 0;
    for (const track2 of sticks) {
      if (!present(track2, ms) || !stickAt(track2, ms, stickPose)) continue;
      const parts2 = world.sticks(track2);
      if (!parts2) continue;
      const dx = stickPose.position[0] - p[0], dy = stickPose.position[1] - p[1], dz = stickPose.position[2] - p[2];
      if (dx * dx + dy * dy + dz * dz > 5) continue;
      const slot = list[near.length] || (list[near.length] = { p: [0, 0, 0], q: [0, 0, 0, 1], parts: null, track: null, move: [0, 0, 0] });
      for (let i = 0; i < 3; i++) {
        slot.p[i] = stickPose.position[i];
        slot.move[i] = 0;
      }
      for (let i = 0; i < 4; i++) slot.q[i] = stickPose.rotation[i];
      slot.parts = parts2;
      slot.track = track2;
      near.push(slot);
    }
  }
  function outOfStick(stick, p, move) {
    let touched = false;
    for (const piece of stick.parts) {
      unturn(stick.q, p[0] - stick.p[0] - stick.move[0], p[1] - stick.p[1] - stick.move[1], p[2] - stick.p[2] - stick.move[2], c);
      const gap = Math.hypot(c[1] - piece.y, c[2] - piece.z);
      if (Math.abs(c[0]) > piece.half + 0.2 || gap > piece.reach + 0.2) continue;
      unturn(stick.q, axis[0], axis[1], axis[2], a);
      if (!overlap(piece, puck, c, a)) continue;
      turn(stick.q, push[0], push[1], push[2], v);
      const target = move ? stick.move : p, sign = move ? -1 : 1;
      for (let i = 0; i < 3; i++) target[i] += sign * v[i];
      touched = true;
    }
    return touched;
  }
  const lift = () => {
    const up = Math.abs(axis[1]);
    return puck.height / 2 * up + puck.radius * Math.sqrt(Math.max(0, 1 - up * up));
  };
  function intoRink(p, ms, pads) {
    const low = lift();
    if (p[1] < low) p[1] = low;
    if (world.rink) {
      const by = world.rink.inside(p[0], p[2], puck.radius);
      if (by) {
        p[0] += by[0];
        p[2] += by[1];
      }
    }
    for (const post of world.posts || []) {
      if (p[1] - puck.height / 2 > post.height) continue;
      const x = p[0] - post.x, z = p[2] - post.z, d = Math.hypot(x, z), need = post.radius + puck.radius;
      if (d < need && d > 1e-4) {
        p[0] += x / d * (need - d);
        p[2] += z / d * (need - d);
      }
    }
    for (const bar2 of world.bars || []) {
      if (Math.abs(p[0] - bar2.x) > bar2.halfWidth + puck.radius) continue;
      const y = p[1] - bar2.y, z = p[2] - bar2.z, need = bar2.radius + low, flat3 = bar2.radius + puck.radius;
      const d = Math.hypot(y / need, z / flat3);
      if (d < 1 && d > 1e-4) {
        p[1] += y * (1 / d - 1);
        p[2] += z * (1 / d - 1);
      }
    }
    for (const pad of pads) {
      unturn(pad.q, p[0] - pad.p[0], p[1] - pad.p[1], p[2] - pad.p[2], c);
      unturn(pad.q, axis[0], axis[1], axis[2], a);
      const r = (i) => puck.radius * Math.sqrt(Math.max(0, 1 - a[i] * a[i])) + puck.height / 2 * Math.abs(a[i]);
      let least = Infinity, which = 0, sign = 1;
      for (let i = 0; i < 3; i++) {
        const o = pad.half[i] + r(i) - Math.abs(c[i]);
        if (o <= 0) {
          least = 0;
          break;
        }
        if (o < least) {
          least = o;
          which = i;
          sign = c[i] < 0 ? -1 : 1;
        }
      }
      if (least <= 0) continue;
      turn(pad.q, which === 0 ? sign * least : 0, which === 1 ? sign * least : 0, which === 2 ? sign * least : 0, v);
      p[0] += v[0];
      p[1] += v[1];
      p[2] += v[2];
    }
    if (p[1] < low) p[1] = low;
  }
  function free(p, ms, pads) {
    for (let round = 0; round < 6; round++) {
      let touched = false;
      for (const stick of near) if (outOfStick(stick, p, false)) touched = true;
      intoRink(p, ms, pads);
      if (!touched) return;
    }
    for (let round = 0; round < 4; round++) {
      let touched = false;
      for (const stick of near) if (outOfStick(stick, p, true)) touched = true;
      if (!touched) return;
    }
  }
  const spot = [0, 0, 0];
  function offsetAt(track2, sticks, ms, out, o) {
    out[o] = out[o + 1] = out[o + 2] = 0;
    if (!poseAt(track2, ms, puckPose)) return;
    gather(sticks, ms, puckPose.position);
    turn(puckPose.rotation, 0, 1, 0, axis);
    for (let i = 0; i < 3; i++) spot[i] = puckPose.position[i];
    free(spot, ms, world.pads ? world.pads(ms, spot) : []);
    for (let i = 0; i < 3; i++) out[o + i] = spot[i] - puckPose.position[i];
  }
  function block(track2, sticks, index) {
    let kept = cache.get(track2);
    if (!kept) cache.set(track2, kept = /* @__PURE__ */ new Map());
    let values = kept.get(index);
    const end = (index + 1) * BLOCK * STEP;
    if (values && (values.full || values.count === track2.count)) return values;
    values = new Float32Array(BLOCK * 3);
    for (let i = 0; i < BLOCK; i++) offsetAt(track2, sticks, (index * BLOCK + i) * STEP, values, i * 3);
    values.count = track2.count;
    values.full = track2.times[track2.count - 1] > end + 200;
    if (kept.size > 400) kept.clear();
    kept.set(index, values);
    return values;
  }
  function watchSticks(track2, sticks) {
    const known = [];
    track2.held = (a2) => {
      if (known[a2] === void 0) {
        known[a2] = false;
        for (const i of [a2, a2 + 1]) for (const stick of sticks()) {
          if (known[a2] || !poseAt(stick, track2.times[i], stickPose)) continue;
          const parts2 = world.sticks(stick);
          if (!parts2) continue;
          for (let k = 0; k < 3; k++) spot[k] = track2.position[i * 3 + k] - stickPose.position[k];
          unturn(stickPose.rotation, spot[0], spot[1], spot[2], c);
          if (parts2.some((part) => Math.hypot(c[0], c[1] - part.y, c[2] - part.z) < part.reach + 0.35)) known[a2] = true;
        }
      }
      return known[a2];
    };
  }
  let current = [];
  const valueAt = (track2, sticks, step, i) => block(track2, sticks, Math.floor(step / BLOCK))[step % BLOCK * 3 + i];
  return {
    stickAt,
    // The puck where it is drawn, into out. moves: Map stick track -> [x, y, z], filled for sticks that had to give way.
    place(track2, sticks, ms, out, moves) {
      current = sticks;
      if (!track2.held) watchSticks(track2, () => current);
      if (!poseAt(track2, ms, out)) return false;
      const at = ms / STEP, step = Math.floor(at), f = at - step;
      raw.position[0] = out.position[0];
      raw.position[1] = out.position[1];
      raw.position[2] = out.position[2];
      for (let i = 0; i < 3; i++) {
        let sum = 0;
        for (let k = 0; k < SMOOTH.length; k++) {
          const s = step + k - 3;
          if (s < 0) continue;
          sum += SMOOTH[k] * (valueAt(track2, sticks, s, i) * (1 - f) + valueAt(track2, sticks, s + 1, i) * f);
        }
        out.position[i] += sum;
      }
      gather(sticks, ms, raw.position);
      turn(out.rotation, 0, 1, 0, axis);
      free(out.position, ms, world.pads ? world.pads(ms, out.position) : []);
      if (moves) {
        for (const stick of near) if (stick.move[0] || stick.move[1] || stick.move[2]) moves.set(stick.track, [...stick.move]);
      }
      return true;
    }
  };
}

// core/rink-shape.js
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
    let n = 0;
    while (inside(clean[(first + n) % clean.length])) n++;
    const edge = clean[(first + clean.length - 1) % clean.length], z0 = edge.z, side = Math.sign(edge.x) || 1;
    const wall = (x, z, nx, nz) => ({ x, z, nx, nz });
    clean.splice(first, n, wall(side * b, z0, side, 0), wall(side * b, far, side, 0), wall(side * b, far, 0, s), wall(-side * b, far, 0, s), wall(-side * b, far, -side, 0), wall(-side * b, z0, -side, 0));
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
function insider(shape) {
  const { halfWidth: w, halfLength: l, corner: r, bay, middle = 0 } = shape;
  return (x, z, margin) => {
    x -= middle;
    const ax = Math.abs(x), az = Math.abs(z), sx = x < 0 ? -1 : 1, sz = z < 0 ? -1 : 1;
    if (bay && ax < bay.halfWidth - margin && az < l + bay.depth - margin) return null;
    const qx = ax - (w - r), qz = az - (l - r), room = r - margin;
    let dx = 0, dz = 0;
    if (qx > 0 && qz > 0) {
      const d = Math.hypot(qx, qz);
      if (d <= room) return null;
      dx = qx / d * (room - d);
      dz = qz / d * (room - d);
    } else {
      if (qx > room) dx = room - qx;
      if (qz > room) dz = room - qz;
      if (!dx && !dz) return null;
    }
    return [dx * sx, dz * sz];
  };
}

// core/goalie-pose.js
var SLIDING = 1;
var EXTEND_LEFT = 2;
var EXTEND_RIGHT = 4;
var FREE_LOOK = 8;
var SPRINT = 16;
var STATE_SIZE = 3;
var TURN = 150;
var POSES = {
  idle: [[0.375, 0, -0.2], [0, 0, 0.1132, 0.99357]],
  butterfly: [[0.9, 0.175, -0.05], [-0.12279, -0.12279, 0.69636, 0.69636]],
  extended: [[1.35, 0.175, -0.05], [-0.12279, -0.12279, 0.69636, 0.69636]]
};
var PAD = { halfWidth: 0.19, height: 0.91, front: 0.028, back: 0.11 };
var kind = (flags, side) => !(flags & SLIDING) ? "idle" : flags & (side < 0 ? EXTEND_LEFT : EXTEND_RIGHT) ? "extended" : "butterfly";
function padPose(track2, ms, side, out) {
  let now = "idle", before = "idle", f = 1;
  if (track2.state) {
    const i = indexAt(track2, ms), at = (k) => kind(track2.state[k * STATE_SIZE], side);
    now = before = at(i);
    for (let k = i; k > 0 && ms - track2.times[k] < TURN; k--) if (at(k - 1) !== now) {
      before = at(k - 1);
      f = (ms - track2.times[k]) / TURN;
      break;
    }
  }
  f = 1 - (1 - f) * (1 - f);
  const a = POSES[before], b = POSES[now];
  for (let i = 0; i < 3; i++) out.position[i] = (a[0][i] + (b[0][i] - a[0][i]) * f) * (i === 0 ? side : 1);
  let n = 0;
  for (let i = 0; i < 4; i++) {
    const v = (a[1][i] + (b[1][i] - a[1][i]) * f) * (side < 0 && (i === 1 || i === 2) ? -1 : 1);
    out.rotation[i] = v;
    n += v * v;
  }
  n = Math.sqrt(n);
  for (let i = 0; i < 4; i++) out.rotation[i] /= n;
  out.down = (before === "idle" ? 0 : 1) * (1 - f) + (now === "idle" ? 0 : 1) * f;
  return out;
}
var mul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];
var rotate = (q, v) => {
  const tx = 2 * (q[1] * v[2] - q[2] * v[1]), ty = 2 * (q[2] * v[0] - q[0] * v[2]), tz = 2 * (q[0] * v[1] - q[1] * v[0]);
  return [v[0] + q[3] * tx + q[1] * tz - q[2] * ty, v[1] + q[3] * ty + q[2] * tx - q[0] * tz, v[2] + q[3] * tz + q[0] * ty - q[1] * tx];
};
var own = { position: [0, 0, 0], rotation: [0, 0, 0, 1], down: 0 };
function padInRink(track2, ms, side, body) {
  padPose(track2, ms, side, own);
  const n = Math.hypot(body.rotation[1], body.rotation[3]) || 1, yaw = [0, body.rotation[1] / n, 0, body.rotation[3] / n];
  const p = rotate(yaw, own.position);
  return { p: [body.position[0] + p[0], Math.max(0, body.position[1]) + p[1], body.position[2] + p[2]], q: mul(yaw, own.rotation), down: own.down };
}

// core/world.js
function worldOf(game, stickParts) {
  const goalies = game.tracks.filter((t) => t.kind === "body" && t.player && t.player.goalie), body = pose();
  return {
    puck: game.puck,
    sticks: stickParts,
    rink: { inside: insider(game.rink) },
    posts: game.nets.flatMap((n) => [-1, 1].map((s) => ({ x: n.x + s * n.halfWidth, z: n.z, radius: n.tube, height: n.height }))),
    bars: game.nets.map((n) => ({ x: n.x, y: n.height, z: n.z, halfWidth: n.halfWidth, radius: n.tube })),
    pads(ms, at) {
      const boxes = [];
      for (const track2 of goalies) {
        if (!present(track2, ms) || !poseAt(track2, ms, body)) continue;
        if (Math.hypot(body.position[0] - at[0], body.position[2] - at[2]) > 2) continue;
        for (const side of [-1, 1]) {
          const pad = padInRink(track2, ms, side, body), middle = rotate(pad.q, [0, PAD.height / 2, (PAD.back - PAD.front) / 2]);
          boxes.push({ p: [pad.p[0] + middle[0], pad.p[1] + middle[1], pad.p[2] + middle[2]], q: pad.q, half: [PAD.halfWidth, PAD.height / 2, (PAD.back + PAD.front) / 2] });
        }
      }
      return boxes;
    }
  };
}

// core/parts.js
import * as THREE2 from "/three.module.min.js";

// core/glb.js
function readGlb(buffer) {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 1179937895) throw new Error("Not a .glb file.");
  const length = view.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length)));
  const start = 20 + length + 8, primitive = json.meshes[0].primitives[0];
  const read = (index) => {
    const a = json.accessors[index], b = json.bufferViews[a.bufferView], size2 = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const bytes2 = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }[a.componentType], step = b.byteStride || size2 * bytes2;
    const from = start + (b.byteOffset || 0) + (a.byteOffset || 0), out = a.componentType === 5126 ? new Float32Array(a.count * size2) : new Uint32Array(a.count * size2);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < size2; k++) {
      const at = from + i * step + k * bytes2;
      out[i * size2 + k] = a.componentType === 5126 ? view.getFloat32(at, true) : bytes2 === 4 ? view.getUint32(at, true) : bytes2 === 2 ? view.getUint16(at, true) : view.getUint8(at);
    }
    return out;
  };
  return { position: read(primitive.attributes.POSITION), normal: primitive.attributes.NORMAL !== void 0 ? read(primitive.attributes.NORMAL) : null, index: primitive.indices !== void 0 ? read(primitive.indices) : null };
}

// core/plates.js
function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const r = [];
    for (const q of list) {
      while (r.length > 1 && turn2(r[r.length - 2], r[r.length - 1], q) <= 1e-7) r.pop();
      r.push(q);
    }
    r.pop();
    return r;
  };
  return [...half(p), ...half([...p].reverse())];
}
function platesOf(positions, split = -0.68) {
  let half = 0;
  const blade = [], shaft = [];
  for (let i = 0; i < positions.length; i += 3) {
    half = Math.max(half, Math.abs(positions[i]));
    const corner = [positions[i + 1], positions[i + 2]];
    if (corner[1] < split + 0.02) blade.push(corner);
    if (corner[1] > split - 0.02) shaft.push(corner);
  }
  return [blade, shaft].filter((c) => c.length > 2).map((c) => plate(hull(c), half));
}

// core/shapes.js
import * as THREE from "/three.module.min.js";
var white = new THREE.Color(1, 1, 1);
function paint(geometry, { color = white, tint = 0, rough = 0.85 } = {}) {
  const n = geometry.attributes.position.count, c = new THREE.Color(color);
  const colors = new Float32Array(n * 3), extra = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
    extra[i * 2] = tint;
    extra[i * 2 + 1] = rough;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("look", new THREE.BufferAttribute(extra, 2));
  return geometry;
}
function repaint(geometry, rule) {
  const p = geometry.attributes.position, color = geometry.attributes.color, look = geometry.attributes.look, c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const r = rule(p.getX(i), p.getY(i), p.getZ(i));
    if (!r) continue;
    if (r.color !== void 0) {
      c.set(r.color);
      color.setXYZ(i, c.r, c.g, c.b);
    }
    if (r.tint !== void 0) look.setX(i, r.tint);
    if (r.rough !== void 0) look.setY(i, r.rough);
  }
  return geometry;
}
function backPlate(body, { width, height, y }) {
  const nx = 8, ny = 8, p = body.attributes.position, position = [], uv = [], index = [];
  const depth = (px, py) => {
    let best = -Infinity;
    for (let i = 0; i < p.count; i += 3) {
      const ax = p.getX(i), ay = p.getY(i), bx = p.getX(i + 1), by = p.getY(i + 1), cx = p.getX(i + 2), cy = p.getY(i + 2);
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(d) < 1e-10) continue;
      const a = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d, b = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d, c = 1 - a - b;
      if (a < -1e-4 || b < -1e-4 || c < -1e-4) continue;
      best = Math.max(best, a * p.getZ(i) + b * p.getZ(i + 1) + c * p.getZ(i + 2));
    }
    return best;
  };
  let last = 0.1;
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = (i / nx - 0.5) * width, h = y + (0.5 - j / ny) * height, z = depth(x, h);
    if (z > -Infinity) last = z;
    position.push(x, h, last + 4e-3);
    uv.push(i / nx, 1 - j / ny);
    if (i < nx && j < ny) {
      const a = j * (nx + 1) + i, b = a + nx + 1;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
function figureMaterial(theme) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.9 });
  const uniforms = { stripeColor: { value: new THREE.Color(theme.stripe || "#f4f6f8") } };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 look;\n#ifdef STRIPES\nvarying vec3 vHere;\n#endif\nvarying float vRough;").replace("#include <color_vertex>", `vColor = color; vRough = look.y;
#ifdef USE_INSTANCING_COLOR
vColor = mix( vColor, vColor * instanceColor, look.x );
#endif
#ifdef STRIPES
vHere = position;
#endif`);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vRough;\n#ifdef STRIPES\nvarying vec3 vHere;\nuniform vec3 stripeColor;\n#endif").replace("#include <color_fragment>", `#include <color_fragment>
#ifdef STRIPES
{ float e = fwidth( vHere.y ) + 0.0005;
  float white = smoothstep( 0.074 - e, 0.074 + e, vHere.y ) * ( 1.0 - smoothstep( 0.122 - e, 0.122 + e, vHere.y ) );
  float black = smoothstep( 0.05 - e, 0.05 + e, vHere.y ) * ( 1.0 - smoothstep( 0.062 - e, 0.062 + e, vHere.y ) );
  float r = length( vHere.xz * vec2( 1.0, 1.25 ) ); float w = fwidth( r ) + 0.0005;
  white = max( white, smoothstep( 0.52, 0.54, vHere.y ) * ( 1.0 - smoothstep( 0.215 - w, 0.215 + w, r ) ) );
  diffuseColor.rgb = mix( mix( diffuseColor.rgb, stripeColor, white ), vec3( 0.015 ), black ); }
#endif`).replace("#include <roughnessmap_fragment>", "float roughnessFactor = vRough;");
  };
  return material;
}

// core/parts.js
var DARK = "#15171b";
var SKIN2 = "#f0d3b2";
var tape = (geometry, blade = -0.95, grip = 0.62) => repaint(geometry, (x, y, z) => z < blade ? { color: DARK, tint: 0, rough: 0.95 } : z > grip ? { color: "#24262b", tint: 0, rough: 0.95 } : null);
function cut(geometry, at) {
  const p = geometry.attributes.position.array, n = geometry.attributes.normal.array, P = [], N = [];
  const put = (v) => {
    P.push(v[0], v[1], v[2]);
    N.push(v[3], v[4], v[5]);
  };
  for (let i = 0; i < p.length; i += 9) {
    const v = [0, 3, 6].map((k) => [p[i + k], p[i + k + 1], p[i + k + 2], n[i + k], n[i + k + 1], n[i + k + 2]]);
    for (const side of [1, -1]) {
      const poly = [];
      for (let k = 0; k < 3; k++) {
        const a = v[k], b = v[(k + 1) % 3], da = (a[2] - at) * side, db = (b[2] - at) * side;
        if (da >= 0) poly.push(a);
        if (da * db < 0) {
          const f = da / (da - db);
          const m = a.map((x, j) => x + (b[j] - x) * f);
          m[2] = at + side * 1e-5;
          poly.push(m);
        }
      }
      for (let k = 1; k + 1 < poly.length; k++) {
        put(poly[0]);
        put(poly[k]);
        put(poly[k + 1]);
      }
    }
  }
  const g = new THREE2.BufferGeometry();
  g.setAttribute("position", new THREE2.Float32BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE2.Float32BufferAttribute(N, 3));
  return g;
}
var stickLook = (g) => {
  g.plates = platesOf(g.attributes.position.array);
  return g;
};
async function modelParts(models) {
  const axes = models.axes || ["x", "y", "z"], out = {};
  const pick = axes.map((a) => ({ sign: a[0] === "-" ? -1 : 1, from: "xyz".indexOf(a[a.length - 1]) }));
  const swap = pick[0].sign * pick[1].sign * pick[2].sign * ([[0, 1, 2], [1, 2, 0], [2, 0, 1]].some((o) => o.every((v, i) => v === pick[i].from)) ? 1 : -1) < 0;
  const mapped = (source) => {
    const r = new Float32Array(source.length);
    for (let i = 0; i < r.length; i += 3) for (let k = 0; k < 3; k++) r[i + k] = pick[k].sign * source[i + pick[k].from];
    return r;
  };
  await Promise.all(Object.entries(models.files).map(async ([name, file]) => {
    const response = await fetch(models.base + encodeURIComponent(file));
    if (!response.ok) throw new Error("Model not available: " + name);
    const mesh = readGlb(await response.arrayBuffer());
    if (swap) for (let i = 0; i < mesh.index.length; i += 3) {
      const t = mesh.index[i + 1];
      mesh.index[i + 1] = mesh.index[i + 2];
      mesh.index[i + 2] = t;
    }
    let g = new THREE2.BufferGeometry();
    g.setAttribute("position", new THREE2.BufferAttribute(mapped(mesh.position), 3));
    if (mesh.normal) g.setAttribute("normal", new THREE2.BufferAttribute(mapped(mesh.normal), 3));
    else g.computeVertexNormals();
    g.setIndex(new THREE2.BufferAttribute(mesh.index, 1));
    out[name] = g.toNonIndexed();
  }));
  paint(out.helmet, { color: "#0d0f12", rough: 0.2 });
  paint(out.head, { color: SKIN2, rough: 0.8 });
  paint(out.torso, { tint: 1, rough: 0.9 });
  paint(out.groin, { tint: 1, rough: 0.9 });
  out.stick = stickLook(tape(paint(cut(cut(out.stick, -0.95), 0.62), { tint: 1, rough: 0.42 })));
  return out;
}

// core/figures.js
import * as THREE3 from "/three.module.min.js";
var MAX = 24;
var SIDES = [-1, 1];
var RAD = Math.PI / 180;
var GROIN = 0.48;
var TORSO = 0.55;
var HEAD = 0.62;
var UP = new THREE3.Vector3(0, 1, 0);
var ONE = new THREE3.Vector3(1, 1, 1);
function createFigures(parts2, theme, scene) {
  const plainGoalies = theme.goalies === "game";
  const material = figureMaterial(theme), striped = figureMaterial(theme);
  striped.defines = { ...striped.defines, STRIPES: "" };
  striped.customProgramCacheKey = () => "striped";
  const group = new THREE3.Group(), sets = {}, white2 = new THREE3.Color(1, 1, 1);
  const two2 = /* @__PURE__ */ new Set(["thigh", "sleeve", "cuff", "pad"]);
  const pieces = Object.entries(parts2).flatMap(([name, part]) => Array.isArray(part) ? part.map((p2, i) => ({ name, key: name + i, ...p2 })) : [{ name, key: name, geometry: part }]);
  const slots = {};
  for (const { name, key, geometry, material: own2, team: team2 } of pieces) {
    const mesh = new THREE3.InstancedMesh(geometry, own2 || (name === "torso" ? striped : material), MAX * (two2.has(name) ? 2 : 1));
    mesh.instanceMatrix.setUsage(THREE3.DynamicDrawUsage);
    mesh.setColorAt(0, white2);
    mesh.instanceColor.setUsage(THREE3.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = !(own2 && own2.transparent);
    mesh.receiveShadow = name !== "cage";
    mesh.count = 0;
    mesh.name = name;
    group.add(mesh);
    sets[key] = mesh;
    mesh.userData = { team: team2, own: !!own2 };
    (slots[name] || (slots[name] = [])).push(mesh);
  }
  scene.add(group);
  const plate2 = theme.backs ? backPlate(Array.isArray(parts2.torso) ? parts2.torso[0].geometry.toNonIndexed() : parts2.torso, theme.backs) : null, backs = /* @__PURE__ */ new Map();
  const backOf = (player) => {
    const key = player.number + "|" + player.name;
    let back3 = backs.get(key);
    if (back3) return back3;
    const canvas = document.createElement("canvas"), g = canvas.getContext("2d"), look = theme.backs;
    canvas.width = 256;
    canvas.height = Math.round(256 * look.height / look.width);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    const write = (text3, y, size2, weight, wide, edge) => {
      g.font = `${weight} ${size2}px ${look.font || theme.font}`;
      g.strokeStyle = look.edge;
      g.lineWidth = edge;
      g.strokeText(text3, 128, y, wide);
      g.strokeStyle = g.fillStyle = look.color;
      g.lineWidth = edge * 0.45;
      g.strokeText(text3, 128, y, wide);
      g.fillText(text3, 128, y, wide);
    };
    write(String(player.name || "").toUpperCase(), canvas.height * 0.11, 38, 900, 240, 7);
    if (player.number !== void 0 && player.number !== null && player.number !== "") write(String(player.number), canvas.height * 0.6, canvas.height * 0.76, 900, 224, 18);
    const map = new THREE3.CanvasTexture(canvas);
    map.colorSpace = THREE3.SRGBColorSpace;
    map.anisotropy = 4;
    const mesh = new THREE3.Mesh(plate2, new THREE3.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    group.add(mesh);
    backs.set(key, mesh);
    return mesh;
  };
  const colors = {};
  const colorOf = (team2) => colors[team2] || (colors[team2] = new THREE3.Color((theme.teams[team2] || {}).color || "#8a9099"));
  let team = null;
  const put = (name, matrix, color) => {
    for (const mesh of slots[name] || []) {
      if (mesh.count >= mesh.instanceMatrix.count || mesh.userData.team && mesh.userData.team !== team) continue;
      mesh.setMatrixAt(mesh.count, matrix);
      mesh.setColorAt(mesh.count++, mesh.userData.own ? white2 : color);
    }
  };
  const B = new THREE3.Matrix4(), T = new THREE3.Matrix4(), H = new THREE3.Matrix4(), M = new THREE3.Matrix4(), S = new THREE3.Matrix4(), I = new THREE3.Matrix4();
  const q = new THREE3.Quaternion(), q2 = new THREE3.Quaternion(), p = new THREE3.Vector3(), a = new THREE3.Vector3(), b = new THREE3.Vector3(), c = new THREE3.Vector3(), w = new THREE3.Vector3(), e = new THREE3.Euler();
  const memory = /* @__PURE__ */ new WeakMap();
  const between4 = (name, from, to, color) => {
    w.copy(to).sub(from);
    const length = w.length() || 0.01;
    q.setFromUnitVectors(UP, w.divideScalar(length));
    put(name, M.compose(from, q, a.set(1, length, 1)), color);
  };
  return {
    group,
    material,
    begin() {
      for (const name in sets) sets[name].count = 0;
      for (const b2 of backs.values()) b2.visible = false;
    },
    end() {
      for (const name in sets) {
        const mesh = sets[name];
        mesh.visible = mesh.count > 0;
        if (!mesh.count) continue;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
      }
    },
    // body and stick: poses in the rink. step: milliseconds since the last picture, 0 after a jump in time.
    player(track2, ms, body, stick, step, fine) {
      const color = colorOf(track2.player.team), goalie = track2.player.goalie;
      team = track2.player.team;
      let kept = memory.get(track2);
      const flags = track2.state ? track2.state[indexAt(track2, ms) * STATE_SIZE] : 0;
      const stretch = flags & SLIDING ? 0.95 : 1;
      B.compose(p.fromArray(body.position), q.fromArray(body.rotation), ONE);
      let yaw = 0, pitch = 0;
      if (flags & FREE_LOOK) {
        const i = indexAt(track2, ms) * STATE_SIZE;
        yaw = track2.state[i + 1] / 4 * RAD;
        pitch = track2.state[i + 2] / 4 * RAD;
      } else if (stick) {
        a.set(0, 0.13, -1.32).applyQuaternion(q2.fromArray(stick.rotation)).add(b.fromArray(stick.position)).applyMatrix4(I.copy(B).invert());
        a.y -= (GROIN + TORSO) * stretch;
        yaw = Math.atan2(-a.x, -a.z);
        pitch = Math.atan2(a.y, Math.hypot(a.x, a.z));
      }
      yaw = Math.max(-90 * RAD, Math.min(90 * RAD, yaw));
      pitch = Math.max(-90 * RAD, Math.min(22.5 * RAD, pitch));
      if (!kept || !step) memory.set(track2, kept = { yaw, pitch, stretch });
      const f = 1 - Math.exp(-step / 100);
      kept.yaw += (yaw - kept.yaw) * f;
      kept.pitch += (pitch - kept.pitch) * f;
      kept.stretch += (stretch - kept.stretch) * f;
      q.setFromEuler(e.set(kept.pitch / 2, kept.yaw / 2, 0, "YXZ"));
      put("groin", M.copy(B).multiply(T.makeTranslation(0, GROIN * kept.stretch, 0)), color);
      T.compose(p.set(0, (GROIN + TORSO) * kept.stretch, 0), q, ONE).premultiply(B);
      put("torso", T, color);
      if (plate2) {
        const back3 = backOf(track2.player);
        back3.visible = true;
        back3.matrix.copy(T);
        back3.matrixWorldNeedsUpdate = true;
      }
      H.compose(p.set(0, HEAD * kept.stretch, 0), q, ONE).premultiply(T);
      put("head", H, color);
      put(goalie && slots.goalieHelmet ? "goalieHelmet" : "helmet", H, color);
      const own2 = goalie && slots.goalieStick;
      if (stick) put(own2 ? "goalieStick" : "stick", S.compose(p.fromArray(stick.position), q2.fromArray(stick.rotation), ONE), own2 ? white2 : colorOf(track2.player.team + "Stick"));
      if (!goalie) return;
      if (fine) put("cage", H, color);
      for (const side of SIDES) {
        const pad = padInRink(track2, ms, side, body);
        q.fromArray(pad.q);
        put(slots.pad ? "pad" : side < 0 ? "padLeft" : "padRight", M.compose(p.fromArray(pad.p), q, ONE), color);
        if (plainGoalies) continue;
        b.set(0, 0.55, PAD.back).applyQuaternion(q).add(p);
        c.set(side * 0.1, (GROIN + 0.2) * kept.stretch, 0.02).applyMatrix4(B);
        between4("thigh", c, b, color);
      }
      if (plainGoalies) return;
      const hand = track2.player.hand || -1;
      if (stick) {
        c.set(hand * 0.33, 0.43, 0.02).applyMatrix4(T);
        let best = 9, z = 0.5;
        for (let i = 0.05; i < 1.1; i += 0.05) {
          const d = Math.abs(b.set(0, 0, i).applyMatrix4(S).distanceTo(c) - 0.56);
          if (d < best) {
            best = d;
            z = i;
          }
        }
        if (kept.grip === void 0 || !step) kept.grip = z;
        kept.grip += (z - kept.grip) * f;
        b.set(0, 0, kept.grip).applyMatrix4(S);
        w.set(0, 0, 1).applyQuaternion(q2);
        a.set(hand * 0.35, 0.1, -1).transformDirection(B);
        a.addScaledVector(w, -a.dot(w)).normalize().negate();
        const x = p.crossVectors(w, a).normalize();
        I.makeBasis(x, w, a);
        q.setFromRotationMatrix(I);
        const grip = new THREE3.Vector3().copy(b);
        put("blocker", M.compose(grip, q, ONE), color);
        w.copy(c).sub(grip).normalize();
        const wrist2 = grip.clone().addScaledVector(w, 0.05), elbow = grip.clone().addScaledVector(w, 0.14), shoulder2 = c.clone();
        between4("cuff", elbow, wrist2, color);
        between4("sleeve", shoulder2, elbow, color);
      }
      const down = flags & SLIDING ? 1 : 0;
      kept.down = kept.down === void 0 || !step ? down : kept.down + (down - kept.down) * f;
      const wrist = new THREE3.Vector3(-hand * (0.6 + 0.08 * kept.down), 0.06 + 0.06 * kept.down, -0.34).applyMatrix4(T);
      const shoulder = c.set(-hand * 0.33, 0.43, 0.02).applyMatrix4(T).clone();
      q.setFromEuler(e.set(-0.12, hand * 0.22, hand * 0.5, "YXZ")).premultiply(q2.setFromRotationMatrix(T));
      put("glove", M.compose(wrist, q, ONE), color);
      const cuff = shoulder.clone().sub(wrist).normalize().multiplyScalar(0.12).add(wrist);
      between4("cuff", cuff, wrist, color);
      between4("sleeve", shoulder, cuff, color);
    },
    setStickColor(team2, color) {
      colors[team2 + "Stick"] = new THREE3.Color(color);
    }
  };
}
function createLabels(theme, scene) {
  const labels = /* @__PURE__ */ new Map(), seen = new THREE3.Vector3();
  let wanted = [], boxes = [];
  const make = (player) => {
    const canvas = document.createElement("canvas"), g = canvas.getContext("2d"), text3 = (player.number ? "#" + player.number + " " : "") + player.name;
    const font = `600 40px ${theme.font || "system-ui, sans-serif"}`;
    g.font = font;
    canvas.width = Math.min(640, Math.ceil(g.measureText(text3).width) + 28);
    canvas.height = 60;
    g.font = font;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    g.lineWidth = 7;
    g.strokeStyle = "rgba(8,10,14,.8)";
    g.strokeText(text3, canvas.width / 2, 31, canvas.width - 14);
    g.fillStyle = "#fff";
    g.fillText(text3, canvas.width / 2, 31, canvas.width - 14);
    const map = new THREE3.CanvasTexture(canvas);
    map.colorSpace = THREE3.SRGBColorSpace;
    const sprite = new THREE3.Sprite(new THREE3.SpriteMaterial({ map, depthTest: false, depthWrite: false, transparent: true, fog: false }));
    sprite.renderOrder = 20;
    sprite.userData.wide = canvas.width / canvas.height;
    scene.add(sprite);
    return sprite;
  };
  return {
    begin() {
      for (const s of labels.values()) s.visible = false;
      wanted = [];
      boxes = [];
    },
    // whole: in a film a name is there completely or not at all, never under what lies over the top of the picture and never over another name.
    // first: of two names in the same place this one stays.
    show(player, position, camera, zoom, whole = null, first = false) {
      let sprite = labels.get(player.id);
      if (!sprite) labels.set(player.id, sprite = make(player));
      const distance = camera.position.distanceTo(sprite.position.set(position[0], position[1] + 2.28, position[2]));
      const size2 = Math.min(whole ? 2.6 : 1.25, Math.max(0.16, distance * 0.024 * zoom)) * (whole ? camera.aspect < 0.7 ? 1.15 : 1 : 1);
      sprite.position.y += size2 * 0.5;
      if (whole) {
        const at = seen.copy(sprite.position).applyMatrix4(camera.matrixWorldInverse.copy(camera.matrixWorld).invert()), high = Math.max(0.1, -at.z) * Math.tan(camera.fov * Math.PI / 360), wide = high * camera.aspect, half = size2 * sprite.userData.wide / 2, { top, bottom, left, right } = whole.safe, least = wide * (2 * left - 1) + half, most = wide * (1 - 2 * right) - half;
        const x = Math.min(most, Math.max(least, at.x));
        if (at.z > -0.5 || most < least || Math.abs(x - at.x) > half + size2 * 0.3 || at.y + size2 / 2 > high * (1 - 2 * top) || at.y - size2 / 2 < high * (2 * bottom - 1)) return;
        const y = at.y, moved = x - at.x;
        if (moved) sprite.position.addScaledVector(seen.setFromMatrixColumn(camera.matrixWorld, 0), moved);
        wanted.push({ sprite, first, distance, box: { left: (1 + (x - half) / wide) / 2, right: (1 + (x + half) / wide) / 2, top: (1 - (y + size2 * 0.4) / high) / 2, bottom: (1 - (y - size2 * 0.4) / high) / 2 } });
      }
      sprite.scale.set(size2 * sprite.userData.wide, size2, 1);
      sprite.material.opacity = Math.min(1, Math.max(0, (distance - 1.2) / 1.5));
      sprite.visible = true;
    },
    // Where names meet, the first one stays, then the one that was there before (so that they do not take turns), then the nearest. jumped: nothing was there before.
    // clear, optional: a box in which there must not be a name, the puck.
    end(jumped2, clear = null) {
      const free = (box3) => !clear || !(clear.left < box3.right && clear.right > box3.left && clear.top < box3.bottom && clear.bottom > box3.top);
      const was = (w) => !jumped2 && w.sprite.userData.shown === true;
      for (const w of wanted.sort((a, b) => b.first - a.first || was(b) - was(a) || a.distance - b.distance)) {
        w.sprite.visible = free(w.box) && !boxes.some((b) => b.left < w.box.right && b.right > w.box.left && b.top < w.box.bottom && b.bottom > w.box.top);
        if (w.sprite.visible) boxes.push(w.box);
      }
      for (const s of labels.values()) s.userData.shown = s.visible;
    },
    /** A name in front of the puck lets it shine through. */
    aside(puck, camera) {
      for (const s of labels.values()) if (s.visible) {
        seen.copy(s.position).applyMatrix4(camera.matrixWorldInverse.copy(camera.matrixWorld).invert());
        const x = seen.x / -seen.z, y = seen.y / -seen.z, away = -seen.z;
        seen.copy(puck).applyMatrix4(camera.matrixWorldInverse);
        if (Math.abs(x - seen.x / -seen.z) * away < s.scale.x / 2 + 0.15 && Math.abs(y - seen.y / -seen.z) * away < s.scale.y / 2 + 0.15) s.material.opacity *= 0.25;
      }
    },
    /** In a film: where the names of the last picture are, 0 to 1 from the left and the top. */
    get boxes() {
      return boxes;
    },
    clear() {
      for (const s of labels.values()) {
        scene.remove(s);
        s.material.map.dispose();
        s.material.dispose();
      }
      labels.clear();
    }
  };
}

// core/net.js
import * as THREE4 from "/three.module.min.js";
function netHit(net, ms, path) {
  const facing = net.facing;
  let best = null, before = null, speed = 0;
  for (let t = ms - 250; t < ms + 700; t += 10) {
    const p = path(t);
    if (!p) continue;
    const deep = (net.z - p[2]) * facing;
    if (before) speed = Math.max(speed, Math.hypot(p[0] - before[0], p[2] - before[2]) * 100);
    before = [...p];
    if (deep < 0 || deep > net.depth + 0.6 || Math.abs(p[0] - net.x) > net.halfWidth + 0.4) continue;
    if (!best || deep > best.deep + 0.02) best = { deep, ms: t, p: [...p] };
  }
  if (!best) return null;
  const local = [(best.p[0] - net.x) * facing, Math.max(0.32, best.p[1]), (best.p[2] - net.z) * facing];
  const side = Math.abs(local[0]) > net.halfWidth - 0.35 && best.deep < net.depth - 0.5;
  return { ms: best.ms, at: local, way: side ? [Math.sign(local[0]), 0.1, -0.3] : [0, 0.12, -1], power: Math.min(0.6, 0.25 + speed * 0.02) };
}

// core/puck.js
import * as THREE5 from "/three.module.min.js";
var SEEN = { puck: 0.026, trail: 0.018, ring: 0.075 };
var MOST = 2;
function createPuck(size2, theme, scene, body) {
  const { radius: r, height } = size2, h = height / 2;
  const drop = theme.puck.drop ? { line: new THREE5.PlaneGeometry(1, 1).translate(0, 0.5, 0), material: new THREE5.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE5.DoubleSide,
    uniforms: { color: { value: new THREE5.Color(theme.puck.drop) }, reach: { value: 1 } },
    vertexShader: "varying float vY; uniform float reach; void main() { vY = position.y * reach; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }",
    fragmentShader: "varying float vY; uniform vec3 color; void main() { if ( fract( vY / 0.16 ) > 0.62 ) discard; gl_FragColor = vec4( color, 0.85 );\n#include <colorspace_fragment>\n}"
  }) } : null;
  const pool = [];
  const POINTS = 26;
  const trailMaterial = new THREE5.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE5.DoubleSide,
    uniforms: { color: { value: new THREE5.Color(theme.puck.trail) } },
    vertexShader: "attribute float fade; varying float vFade; varying float vSide; attribute float side; void main() { vFade = fade; vSide = side; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 ); }",
    fragmentShader: "uniform vec3 color; varying float vFade; varying float vSide; void main() { float a = vFade * ( 1.0 - vSide * vSide ); if ( a < 0.004 ) discard; gl_FragColor = vec4( color, a );\n#include <colorspace_fragment>\n}"
  });
  const ringMaterial = new THREE5.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: { color: { value: new THREE5.Color(theme.puck.marker) }, power: { value: 0 } },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }",
    fragmentShader: "uniform vec3 color; uniform float power; varying vec2 vUv; void main() { float d = length( vUv ), w = fwidth( d ); float a = smoothstep( 0.80 - w, 0.80 + w, d ) * ( 1.0 - smoothstep( 0.93 - w, 0.93 + w, d ) ) * power; if ( a < 0.004 ) discard; gl_FragColor = vec4( color, a );\n#include <colorspace_fragment>\n}"
  });
  const filmTrail = trailMaterial.clone();
  const haloMaterial = new THREE5.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: { color: { value: new THREE5.Color(theme.puck.marker) }, edge: { value: new THREE5.Color("#ffffff") } },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }",
    fragmentShader: "uniform vec3 color; uniform vec3 edge; varying vec2 vUv; void main() { float d = length( vUv ), w = fwidth( d ); float all = smoothstep( 0.66 - w, 0.66 + w, d ) * ( 1.0 - smoothstep( 0.97 - w, 0.97 + w, d ) ), dark = smoothstep( 0.72 - w, 0.72 + w, d ) * ( 1.0 - smoothstep( 0.91 - w, 0.91 + w, d ) ); if ( all < 0.004 ) discard; gl_FragColor = vec4( mix( edge, color, dark ), all * 0.95 );\n#include <colorspace_fragment>\n}"
  });
  const edgeMaterial = new THREE5.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    vertexShader: haloMaterial.vertexShader,
    fragmentShader: "varying vec2 vUv; void main() { float d = length( vUv ), w = fwidth( d ); float inner = 1.0 - smoothstep( 0.68 - w, 0.68 + w, d ), all = 1.0 - smoothstep( 0.96 - w, 0.96 + w, d ); if ( all < 0.004 ) discard; gl_FragColor = vec4( mix( vec3( 1.0 ), vec3( 0.01 ), inner ), all * mix( 0.95, 0.6, inner ) );\n#include <colorspace_fragment>\n}"
  });
  const hidden = new THREE5.CylinderGeometry(r * 0.98, r * 0.98, h * 1.96, 28), hiddenMaterial = new THREE5.MeshBasicMaterial({ color: "#eef3f8", blending: THREE5.CustomBlending, blendSrcAlpha: THREE5.ZeroFactor, blendDstAlpha: THREE5.OneFactor, opacity: 0.92, depthWrite: false, depthFunc: THREE5.GreaterDepth, fog: false, toneMapped: false });
  const make = () => {
    const mesh = body.make();
    mesh.renderOrder = 2;
    const strip = new THREE5.BufferGeometry(), index = [], side2 = new Float32Array(POINTS * 2);
    strip.setAttribute("position", new THREE5.BufferAttribute(new Float32Array(POINTS * 6), 3).setUsage(THREE5.DynamicDrawUsage));
    strip.setAttribute("fade", new THREE5.BufferAttribute(new Float32Array(POINTS * 2), 1).setUsage(THREE5.DynamicDrawUsage));
    for (let i = 0; i < POINTS; i++) {
      side2[i * 2] = -1;
      side2[i * 2 + 1] = 1;
      if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
    }
    strip.setAttribute("side", new THREE5.BufferAttribute(side2, 1));
    strip.setIndex(index);
    const trail = new THREE5.Mesh(strip, trailMaterial), ring = new THREE5.Mesh(new THREE5.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), ringMaterial.clone());
    trail.frustumCulled = false;
    trail.renderOrder = 4;
    ring.renderOrder = 5;
    const fall = drop ? new THREE5.Mesh(drop.line, drop.material.clone()) : new THREE5.Object3D();
    fall.visible = false;
    fall.renderOrder = 4;
    const halo = new THREE5.Mesh(new THREE5.PlaneGeometry(2, 2), haloMaterial);
    halo.renderOrder = 20;
    halo.visible = false;
    const glow = new THREE5.Mesh(halo.geometry, edgeMaterial);
    glow.renderOrder = 19;
    glow.visible = false;
    const through = new THREE5.Mesh(hidden, hiddenMaterial);
    through.renderOrder = 1;
    through.visible = false;
    scene.add(mesh, trail, ring, fall, halo, glow, through);
    return { mesh, trail, ring, fall, halo, glow, through };
  };
  let used = 0;
  const from = new THREE5.Vector3(), here = new THREE5.Vector3(), last = new THREE5.Vector3(), eye = new THREE5.Vector3(), way = new THREE5.Vector3(), side = new THREE5.Vector3();
  return {
    begin() {
      used = 0;
    },
    // path(ms) -> [x, y, z] or null: where the puck was. always: it is seen through whoever stands in front of it. only, in a film: { trail, ring, glow, tall }: the first three true or false, tall: the height of the picture through the shorter side of it. There the
    // trail and the ring never get smaller on the screen than can be seen on a phone, and the ring goes round the puck, in the net and in the air too.
    // With the ring or the glow the puck itself does not get too small either; without both there is only the puck as it is in the game
    show(pose2, ms, path, camera, zoom, only = null, always = false) {
      const item = pool[used] || (pool[used] = make());
      used++;
      item.mesh.visible = true;
      item.mesh.position.fromArray(pose2.position);
      item.mesh.quaternion.fromArray(pose2.rotation);
      const across = only ? camera.position.distanceTo(item.mesh.position) * Math.tan(camera.fov * Math.PI / 360) * 2 / only.tall : 0;
      item.mesh.scale.setScalar(only && (only.ring || only.glow) ? Math.min(MOST, Math.max(1, across * SEEN.puck / 2 / r)) : 1);
      if (item.mesh.scale.x > 1) item.mesh.position.y += h * (item.mesh.scale.x - 1);
      item.trail.material = only ? filmTrail : trailMaterial;
      const at = item.trail.geometry.attributes.position, fade = item.trail.geometry.attributes.fade;
      let any = false, stopped = false;
      last.copy(item.mesh.position);
      for (let i = 0; i < POINTS; i++) {
        const point = stopped ? null : path(ms - i * 9);
        if (point) here.fromArray(point);
        else stopped = true;
        way.copy(last).sub(here);
        const length = way.length(), speed = i ? length / 9e-3 : 0;
        if (length > 1.5) {
          stopped = true;
          here.copy(last);
        }
        eye.copy(camera.position).sub(here);
        side.crossVectors(way, eye);
        if (side.lengthSq() < 1e-10) side.copy(from);
        else side.normalize();
        from.copy(side);
        const wide = Math.max(r * 0.8, across * SEEN.trail / 2) * (1 - i / POINTS * 0.75);
        at.setXYZ(i * 2, here.x + side.x * wide, here.y + side.y * wide, here.z + side.z * wide);
        at.setXYZ(i * 2 + 1, here.x - side.x * wide, here.y - side.y * wide, here.z - side.z * wide);
        const power2 = stopped || i < 2 ? 0 : Math.min(1, Math.max(0, only ? (speed - 6) / 6 : (speed - 11) / 12)) * (1 - i / (POINTS - 1)) * (only ? 0.9 : theme.puck.trailPower);
        fade.setX(i * 2, power2);
        fade.setX(i * 2 + 1, power2);
        if (power2 > 0.01) any = true;
        last.copy(here);
      }
      item.trail.visible = any && !(only && !only.trail);
      at.needsUpdate = fade.needsUpdate = true;
      const high = pose2.position[1] - h, falls = !!drop && high > 0.25 && !(only && !only.ring), distance = camera.position.distanceTo(item.mesh.position);
      const power = only ? 0 : Math.max(falls ? Math.min(1, (high - 0.25) / 0.2) * theme.puck.markerPower : 0, Math.min(1, Math.max(0, (distance * zoom - 13) / 9)) * theme.puck.markerPower);
      item.fall.visible = falls;
      if (falls) {
        item.fall.position.set(pose2.position[0], 0.01, pose2.position[2]);
        item.fall.scale.set(Math.max(0.018, distance * zoom * 11e-4), high, 1);
        item.fall.rotation.y = Math.atan2(camera.position.x - pose2.position[0], camera.position.z - pose2.position[2]);
        item.fall.material.uniforms.reach.value = high;
      }
      item.ring.visible = power > 0.01;
      item.ring.material.uniforms.power.value = power;
      item.ring.position.set(pose2.position[0], 0.01, pose2.position[2]);
      item.ring.scale.setScalar(Math.min(1.1, Math.max(0.34, distance * 0.0135 * zoom)));
      item.halo.visible = !!only && only.ring;
      item.glow.visible = !!only && only.glow;
      item.through.visible = always && !only;
      if (item.through.visible) {
        item.through.position.copy(item.mesh.position);
        item.through.quaternion.copy(item.mesh.quaternion);
      }
      if (only) for (const [mark2, size3] of [[item.halo, Math.max(r * item.mesh.scale.x * 1.9, across * SEEN.ring / 2)], [item.glow, r * item.mesh.scale.x * 1.45]]) {
        mark2.position.copy(item.mesh.position);
        mark2.quaternion.copy(camera.quaternion);
        mark2.scale.setScalar(size3);
      }
    },
    end() {
      for (let i = used; i < pool.length; i++) for (const k of ["mesh", "trail", "ring", "fall", "halo", "glow", "through"]) pool[i][k].visible = false;
    },
    get meshes() {
      return pool.map((p) => p.mesh);
    },
    get through() {
      return pool.map((p) => p.through);
    },
    dispose() {
      for (const p of pool) {
        scene.remove(p.mesh, p.trail, p.ring, p.fall, p.halo, p.glow, p.through);
        p.trail.geometry.dispose();
      }
      body.dispose();
      hidden.dispose();
      hiddenMaterial.dispose();
    }
  };
}

// core/puck-logo.js
import * as THREE6 from "/three.module.min.js";
function dress(material, picture2, there, size2, width) {
  const made2 = material.clone(), before = material.onBeforeCompile;
  made2.onBeforeCompile = (shader, renderer) => {
    before.call(made2, shader, renderer);
    Object.assign(shader.uniforms, { puckLogo: { value: picture2 }, puckLogoThere: there });
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vOnPuck;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvOnPuck = position;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vOnPuck; uniform sampler2D puckLogo; uniform float puckLogoThere;").replace("#include <color_fragment>", `#include <color_fragment>
{ vec2 at = vec2( vOnPuck.z, vOnPuck.y > 0.0 ? vOnPuck.x : - vOnPuck.x ) / ${(size2.radius * 2 * width).toFixed(5)} + 0.5;
  vec4 print = texture2D( puckLogo, at );
  vec2 inside = step( vec2( 0.0 ), at ) * step( at, vec2( 1.0 ) );
  diffuseColor.rgb = mix( diffuseColor.rgb, print.rgb, print.a * inside.x * inside.y * step( ${(size2.height * 0.4).toFixed(5)}, abs( vOnPuck.y ) ) * puckLogoThere ); }`);
  };
  made2.customProgramCacheKey = () => "puck-logo " + size2.radius + " " + width + before;
  return made2;
}
function withLogo(body, logo, size2, renderer) {
  const there = { value: 0 }, dressed = /* @__PURE__ */ new Map();
  const picture2 = new THREE6.TextureLoader().load(logo.url, () => {
    there.value = 1;
  }, void 0, () => {
  });
  Object.assign(picture2, { colorSpace: THREE6.SRGBColorSpace, generateMipmaps: true, minFilter: THREE6.LinearMipmapLinearFilter, magFilter: THREE6.LinearFilter, anisotropy: renderer.capabilities.getMaxAnisotropy() });
  return {
    make() {
      const mesh = body.make();
      if (!dressed.has(mesh.material)) dressed.set(mesh.material, dress(mesh.material, picture2, there, size2, logo.width || 0.65));
      mesh.material = dressed.get(mesh.material);
      return mesh;
    },
    dispose() {
      picture2.dispose();
      for (const m of dressed.values()) m.dispose();
      body.dispose();
    }
  };
}

// core/scenery.js
import * as THREE8 from "/three.module.min.js";

// core/scene-file.js
import * as THREE7 from "/three.module.min.js";
var SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
var ARRAY = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
async function readScene(buffer, { textures = true, textureSize = 4096 } = {}) {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 1179937895) throw new Error("Not a .glb file.");
  const length = view.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length))), start = 20 + length + 8;
  const accessors = /* @__PURE__ */ new Map();
  const attribute = (index) => {
    if (accessors.has(index)) return accessors.get(index);
    const a = json.accessors[index], b = json.bufferViews[a.bufferView], size2 = SIZE[a.type], Type = ARRAY[a.componentType], step = (b.byteStride || 0) / Type.BYTES_PER_ELEMENT;
    const from = start + (b.byteOffset || 0) + (a.byteOffset || 0);
    let made2;
    if (step && step !== size2) made2 = new THREE7.InterleavedBufferAttribute(new THREE7.InterleavedBuffer(new Type(buffer.slice(from, from + a.count * b.byteStride)), step), size2, 0, !!a.normalized);
    else made2 = new THREE7.BufferAttribute(new Type(buffer.slice(from, from + a.count * size2 * Type.BYTES_PER_ELEMENT)), size2, !!a.normalized);
    accessors.set(index, made2);
    return made2;
  };
  const maps = await Promise.all((textures && json.images || []).map(async (image) => {
    const b = json.bufferViews[image.bufferView], blob = new Blob([new Uint8Array(buffer, start + (b.byteOffset || 0), b.byteLength)], { type: image.mimeType });
    let bitmap = await createImageBitmap(blob);
    const most = Math.max(bitmap.width, bitmap.height);
    if (most > textureSize) {
      const f = textureSize / most, small = await createImageBitmap(bitmap, { resizeWidth: Math.round(bitmap.width * f), resizeHeight: Math.round(bitmap.height * f), resizeQuality: "high" });
      bitmap.close();
      bitmap = small;
    }
    const map = new THREE7.Texture(bitmap);
    map.flipY = false;
    map.colorSpace = THREE7.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE7.RepeatWrapping;
    map.anisotropy = 4;
    map.needsUpdate = true;
    return map;
  }));
  const materials = (json.materials || []).map((m) => {
    const p = m.pbrMetallicRoughness || {}, c = p.baseColorFactor || [1, 1, 1, 1], unlit = m.extensions && m.extensions.KHR_materials_unlit, side = m.doubleSided ? THREE7.DoubleSide : THREE7.FrontSide;
    const made2 = unlit ? new THREE7.MeshBasicMaterial({ side }) : new THREE7.MeshLambertMaterial({ side });
    made2.name = m.name || "";
    made2.color.setRGB(c[0], c[1], c[2], THREE7.LinearSRGBColorSpace);
    if (p.baseColorTexture) {
      const texture = json.textures[p.baseColorTexture.index], source = texture.source !== void 0 ? texture.source : texture.extensions && texture.extensions.EXT_texture_webp && texture.extensions.EXT_texture_webp.source;
      made2.map = maps[source] || null;
    }
    made2.userData = { file: m, maps: (json.textures || []).map((t) => maps[t.source !== void 0 ? t.source : (t.extensions && t.extensions.EXT_texture_webp || {}).source]) };
    if (m.emissiveFactor && !unlit) made2.emissive.setRGB(...m.emissiveFactor, THREE7.LinearSRGBColorSpace);
    return made2;
  });
  const meshes = json.meshes.map((mesh) => ({ name: mesh.name, parts: mesh.primitives.map((p) => {
    const geometry = new THREE7.BufferGeometry();
    geometry.setAttribute("position", attribute(p.attributes.POSITION));
    if (p.attributes.NORMAL !== void 0) geometry.setAttribute("normal", attribute(p.attributes.NORMAL));
    if (p.attributes.TEXCOORD_0 !== void 0) geometry.setAttribute("uv", attribute(p.attributes.TEXCOORD_0));
    if (p.attributes.TANGENT !== void 0) geometry.setAttribute("tangent", attribute(p.attributes.TANGENT));
    if (p.attributes._MOVE !== void 0) geometry.setAttribute("loose", attribute(p.attributes._MOVE));
    if (p.indices !== void 0) geometry.setIndex(attribute(p.indices));
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    return { geometry, material: materials[p.material] };
  }) }));
  const nodes = [];
  const walk = (index, parent) => {
    const n = json.nodes[index], own2 = new THREE7.Matrix4();
    if (n.matrix) own2.fromArray(n.matrix);
    else own2.compose(new THREE7.Vector3(...n.translation || [0, 0, 0]), new THREE7.Quaternion(...n.rotation || [0, 0, 0, 1]), new THREE7.Vector3(...n.scale || [1, 1, 1]));
    own2.premultiply(parent);
    if (n.mesh !== void 0) nodes.push({ name: n.name || "", mesh: n.mesh, matrix: own2, scene: n.extras && n.extras.scene || "" });
    for (const child of n.children || []) walk(child, own2);
  };
  for (const root of json.scenes[json.scene || 0].nodes) walk(root, new THREE7.Matrix4());
  return { nodes, meshes, materials, maps };
}
function baked(items) {
  let vertices = 0, corners = 0;
  const textured = items.some((i) => i.geometry.attributes.uv);
  for (const { geometry: g } of items) {
    vertices += g.attributes.position.count;
    corners += g.index ? g.index.count : g.attributes.position.count;
  }
  const position = new Float32Array(vertices * 3), normal = new Float32Array(vertices * 3), uv = textured ? new Float32Array(vertices * 2) : null, index = new Uint32Array(corners);
  const p = new THREE7.Vector3(), turn2 = new THREE7.Matrix3();
  let v = 0, k = 0;
  for (const { geometry: g, matrix } of items) {
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, count = P.count, corner = g.index ? g.index.count : count, flip = matrix.determinant() < 0;
    turn2.getNormalMatrix(matrix);
    for (let i = 0; i < count; i++) {
      p.fromBufferAttribute(P, i).applyMatrix4(matrix).toArray(position, (v + i) * 3);
      p.fromBufferAttribute(N, i).applyMatrix3(turn2).normalize().toArray(normal, (v + i) * 3);
      if (uv && U) {
        uv[(v + i) * 2] = U.getX(i);
        uv[(v + i) * 2 + 1] = U.getY(i);
      }
    }
    for (let i = 0; i < corner; i += 3) for (let j = 0; j < 3; j++) {
      const from = i + (flip && j ? 3 - j : j);
      index[k + i + j] = v + (g.index ? g.index.getX(from) : from);
    }
    v += count;
    k += corner;
  }
  const made2 = new THREE7.BufferGeometry();
  made2.setAttribute("position", new THREE7.BufferAttribute(position, 3));
  made2.setAttribute("normal", new THREE7.BufferAttribute(normal, 3));
  if (uv) made2.setAttribute("uv", new THREE7.BufferAttribute(uv, 2));
  made2.setIndex(new THREE7.BufferAttribute(index, 1));
  made2.computeBoundingSphere();
  return made2;
}
function placeScene(file, { keep = () => true, material = () => void 0, shadow = false } = {}) {
  const group = new THREE7.Group(), sets = /* @__PURE__ */ new Map();
  for (const node of file.nodes) {
    if (!keep(node)) continue;
    for (const part of file.meshes[node.mesh].parts) {
      const other2 = material(part.material.name, node.name, part.material);
      if (other2 === null) continue;
      const used = other2 || part.material, mirrored = node.matrix.determinant() < 0;
      if (!sets.has(used)) sets.set(used, /* @__PURE__ */ new Map());
      const byShape = sets.get(used), key = mirrored ? node : part.geometry;
      if (!byShape.has(key)) byShape.set(key, []);
      byShape.get(key).push({ geometry: part.geometry, matrix: node.matrix });
    }
  }
  for (const [used, byShape] of sets) {
    const single = [];
    for (const items of byShape.values()) {
      if (items.length < 8) {
        single.push(...items);
        continue;
      }
      const mesh = new THREE7.InstancedMesh(items[0].geometry, used, items.length);
      items.forEach((item, i) => mesh.setMatrixAt(i, item.matrix));
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
    if (single.length) group.add(new THREE7.Mesh(baked(single), used));
  }
  group.traverse((o) => {
    if (o.isMesh) {
      o.receiveShadow = true;
      o.castShadow = shadow;
      o.matrixAutoUpdate = false;
    }
  });
  return group;
}
function disposeScene(file, group) {
  if (group) group.traverse((o) => {
    if (o.isMesh) {
      o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();
    }
  });
  for (const m of file.meshes) for (const p of m.parts) p.geometry.dispose();
  for (const m of file.materials) m.dispose();
  for (const t of file.maps) {
    if (t.image && t.image.close) t.image.close();
    t.dispose();
  }
}

// core/scenery.js
var HOLE = [0.22, 0.42];
var OVER = [0.16, 0.21];
var LOW = [1.5, 2.3];
var between = (from, to, v) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
function boardsBetween(points, puck, camera) {
  const x = camera.x - puck.x, z = camera.z - puck.z, away = Math.hypot(x, z), up = camera.y - puck.y;
  if (away < 0.01 || up <= 0) return 0;
  const dx = x / away, dz = z / away;
  let most = 0;
  for (let aside = -0.7; aside < 0.71; aside += 0.05) {
    const here = 1 - between(0.1, 0.7, Math.abs(aside)), px = puck.x - dz * aside, pz = puck.z + dx * aside;
    if (here > most) for (let i = 0; i < points.length; i++) {
      const p = points[i], q = points[(i + 1) % points.length], facing = (dx * (p.nx + q.nx) + dz * (p.nz + q.nz)) / 2;
      if (facing <= 0) continue;
      const ex = q.x - p.x, ez = q.z - p.z, cross2 = dx * ez - dz * ex, ax = p.x - px, az = p.z - pz, far = (ax * ez - az * ex) / cross2, along = (ax * dz - az * dx) / cross2;
      if (!(along >= 0 && along <= 1 && far > -0.5 && far < away)) continue;
      most = Math.max(most, here * between(0.05, 0.45, facing) * between(-0.5, -0.1, far) * (1 - between(...LOW, puck.y + Math.max(0, far) * up / away)));
    }
  }
  return most;
}
function createScenery(look, scene, changed, smooth3 = false) {
  const files = /* @__PURE__ */ new Map(), glass = look.glass ? new THREE8.MeshLambertMaterial({ color: look.glass.color, transparent: true, opacity: look.glass.opacity, side: THREE8.DoubleSide, depthWrite: false }) : null;
  let shown = null, wanted = "", sky = null;
  const from = { value: new THREE8.Vector3() }, to = { value: new THREE8.Vector3() }, power = { value: new THREE8.Vector2() }, walls = /* @__PURE__ */ new Map();
  const half = { value: new THREE8.Vector3(1, 1, 1) }, shine = look.shine && { near: { value: new THREE8.Vector3(...look.shine.near) }, far: { value: new THREE8.Vector3(...look.shine.far) } };
  const wallsOf = (rink) => {
    if (!walls.has(rink)) walls.set(rink, outline(rink));
    return walls.get(rink);
  };
  const seeThrough = (material) => {
    if (material.userData.seeThrough) return;
    material.userData.seeThrough = true;
    const solid = !material.transparent, shines = !!shine && solid && material.isMeshLambertMaterial;
    if (solid && smooth3) Object.assign(material, { alphaToCoverage: true, blending: THREE8.CustomBlending, blendSrc: THREE8.OneFactor, blendDst: THREE8.ZeroFactor, blendSrcAlpha: THREE8.ZeroFactor, blendDstAlpha: THREE8.OneFactor });
    material.customProgramCacheKey = () => "see-through " + solid + smooth3 + shines;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { seeFrom: from, seeTo: to, seePower: power });
      if (shines) Object.assign(shader.uniforms, { shineHalf: half, shineNear: shine.near, shineFar: shine.far });
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vSeePlace;").replace("#include <project_vertex>", "#include <project_vertex>\nvec4 seePlace = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\nseePlace = instanceMatrix * seePlace;\n#endif\nvSeePlace = ( modelMatrix * seePlace ).xyz;");
      if (shines) shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec3 shineHalf; uniform vec3 shineNear; uniform vec3 shineFar;").replace("#include <opaque_fragment>", `
          float shineAway = length( max( abs( vSeePlace.xz ) - shineHalf.xy + shineHalf.z, 0.0 ) ) - shineHalf.z;
          float shineFlat = 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
          outgoingLight += mix( shineNear, shineFar, smoothstep( ${look.shine.from[0].toFixed(1)}, ${look.shine.from[1].toFixed(1)}, shineAway ) ) * mix( 0.04, 0.5, pow( shineFlat, 4.0 ) ) * smoothstep( 0.6, 1.2, shineAway );
          #include <opaque_fragment>`);
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vSeePlace; uniform vec3 seeFrom; uniform vec3 seeTo; uniform vec2 seePower;").replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
          float seeLeft = 1.0;
          if ( seePower.y > 0.0 && vSeePlace.y > 0.03 ) {
            vec3 way = seeTo - seeFrom; float t = dot( vSeePlace - seeFrom, way ) / dot( way, way );
            float seeFar = distance( vSeePlace, seeFrom + way * t ), seeFront = ( 1.0 - t ) * length( way ) * step( 0.0, t );
            float open = ( 1.0 - smoothstep( ${HOLE[0].toFixed(2)}, ${HOLE[1].toFixed(2)}, seeFar ) ) * step( 0.0, t ) * step( t, 1.0 );
            open *= smoothstep( 0.0, 0.1, dot( vSeePlace.xz - seeTo.xz, - way.xz ) / max( 0.01, length( way.xz ) ) ) * mix( seePower.x, seePower.y, smoothstep( 1.5, 2.5, vSeePlace.y ) );
            open = max( open, ( 1.0 - smoothstep( ${OVER[0].toFixed(3)}, ${OVER[1].toFixed(3)}, seeFar ) ) * smoothstep( 0.05, 0.12, seeFront ) );
            float seeNoise = fract( 52.9829189 * fract( dot( floor( gl_FragCoord.xy ), vec2( 0.06711056, 0.00583715 ) ) ) );
            seeLeft = 1.0 - open;
            ${solid ? smooth3 ? "if ( open > 0.0 ) seeLeft = clamp( seeLeft + ( seeNoise - 0.5 ) * 0.25, 0.0, 1.0 );" : "if ( open > seeNoise ) discard;" : ""}
            if ( seeLeft <= 0.0 ) discard;
          }`).replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragColor.a = " + (solid ? "seeLeft;" : "gl_FragColor.a * seeLeft;"));
    };
  };
  const nameOf = (rink, which) => {
    const own2 = look.files[rink.scene];
    return own2[which] || own2[look.start];
  };
  const load = (name) => {
    if (!files.has(name)) files.set(name, fetch(look.base + encodeURIComponent(name)).then((r) => {
      if (!r.ok) throw new Error("Not available: " + name);
      return r.arrayBuffer();
    }).catch((e) => {
      files.delete(name);
      throw e;
    }));
    return files.get(name);
  };
  async function loadSky() {
    const bitmap = await createImageBitmap(new Blob([await load(look.sky)]), { imageOrientation: "flipY" });
    sky = new THREE8.Texture(bitmap);
    sky.flipY = false;
    sky.mapping = THREE8.EquirectangularReflectionMapping;
    sky.colorSpace = THREE8.SRGBColorSpace;
    sky.needsUpdate = true;
    scene.background = sky;
  }
  const remove = (old) => {
    if (old) {
      scene.remove(old.group);
      disposeScene(old.file, old.group);
    }
  };
  return {
    has: (rink) => !!look.files[rink.scene],
    get shown() {
      return !!shown;
    },
    /** The scenes there are of a rink; empty when it always looks the same. */
    scenes(rink) {
      const names = Object.keys(look.files[rink.scene] || {}).filter((name) => look.names[name]);
      return names.length > 1 ? names : [];
    },
    /** Shows a rink in one of its scenes. The old one stays until the new one is there. Resolves to false when it is not. */
    async show(rink, which, detail2) {
      const key = JSON.stringify([rink.scene, which, detail2.textures, detail2.distant]);
      if (key === wanted) return this.busy;
      wanted = key;
      return this.busy = (async () => {
        try {
          if (look.sky && !sky) loadSky().catch(() => {
          });
          const file = await readScene(await load(nameOf(rink, which)).catch(
            () => load(nameOf(rink, look.start))
            /* rather that one than no rink */
          ), { textureSize: detail2.textures });
          if (wanted !== key) {
            disposeScene(file);
            return this.busy;
          }
          const group = placeScene(file, {
            keep: (n) => (!n.scene || n.scene === which) && !(look.distant.test(n.name) && Math.hypot(n.matrix.elements[12], n.matrix.elements[14]) > detail2.distant),
            material: (material, name) => glass && material === look.glass.material && !look.glass.not.test(name) ? glass : void 0
          });
          group.position.y = -(rink.ice || 0);
          group.traverse((o) => {
            if (o.isMesh) seeThrough(o.material);
          });
          group.updateMatrixWorld(true);
          half.value.set(rink.halfWidth, rink.halfLength, Math.min(rink.corner, rink.halfWidth, rink.halfLength));
          remove(shown);
          scene.add(group);
          shown = { group, file };
          changed();
          return true;
        } catch {
          if (wanted === key) wanted = "";
          return false;
        }
      })();
    },
    /** Whatever of this rink stands between these two places fades. No puck: nothing does. */
    clear(rink, camera, puck) {
      power.value.set(puck ? boardsBetween(wallsOf(rink), puck, camera) : 0, puck ? 1 : 0);
      if (puck) {
        from.value.copy(camera);
        to.value.copy(puck);
      }
    },
    dispose() {
      remove(shown);
      shown = null;
      if (sky) sky.dispose();
      if (glass) glass.dispose();
      files.clear();
    }
  };
}

// core/model-set.js
import * as THREE9 from "/three.module.min.js";
function materialOf(source, tangents) {
  const m = source.userData.file, p = m.pbrMetallicRoughness || {}, made2 = new THREE9.MeshStandardMaterial({ side: source.side, map: source.map, roughness: p.roughnessFactor ?? 1, metalness: p.metallicFactor ?? 1 });
  made2.name = source.name;
  made2.color.copy(source.color);
  if (m.normalTexture) {
    made2.normalMap = source.userData.maps[m.normalTexture.index];
    made2.normalMap.colorSpace = THREE9.NoColorSpace;
    if (!tangents) made2.normalScale.set(1, -1);
  }
  if (m.alphaMode === "MASK") {
    made2.alphaTest = m.alphaCutoff ?? 0.5;
    made2.alphaToCoverage = true;
  }
  if (m.alphaMode === "BLEND") {
    made2.opacity = (p.baseColorFactor || [1, 1, 1, 1])[3];
    Object.assign(made2, { transparent: true, depthWrite: false, blending: THREE9.CustomBlending, blendSrc: THREE9.OneFactor, blendDst: THREE9.OneMinusSrcAlphaFactor });
  }
  return made2;
}
function loosen(material) {
  const uniforms = { hit: { value: new THREE9.Vector3() }, push: { value: new THREE9.Vector3() } };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>", THREE9.ShaderChunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0"));
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float loose; uniform vec3 hit; uniform vec3 push;").replace("#include <begin_vertex>", "vec3 transformed = position;\n{ vec3 gap = position - hit; transformed += push * loose * ( exp( -dot( gap, gap ) * 2.0 ) + 0.22 * sin( length( gap ) * 7.0 ) ); }");
  };
  return uniforms;
}
async function modelSet(models, { textureSize = 2048 } = {}) {
  const response = await fetch(models.base + encodeURIComponent(models.file));
  if (!response.ok) throw new Error("Models not available.");
  const file = await readScene(await response.arrayBuffer(), { textureSize }), looks = /* @__PURE__ */ new Map(), slots = {};
  const lookOf = (source, geometry) => {
    if (!looks.has(source)) looks.set(source, materialOf(source, !!geometry.attributes.tangent));
    return looks.get(source);
  };
  for (const node of file.nodes) {
    const [name, team] = node.name.split(":");
    for (const part of file.meshes[node.mesh].parts) (slots[name] || (slots[name] = [])).push({ geometry: part.geometry, material: lookOf(part.material, part.geometry), team });
  }
  const { puck, goal, net: cloth, ...parts2 } = slots;
  for (const name of ["head", "helmet", "torso", "groin", "stick"]) if (!parts2[name]) throw new Error("Missing in the models: " + name);
  if (!puck || !goal || !cloth) throw new Error("Missing in the models: puck, goal or net");
  for (const name of ["stick", "goalieStick"]) if (parts2[name]) parts2[name].plates = platesOf(parts2[name][0].geometry.attributes.position.array);
  return {
    parts: parts2,
    puck: () => ({
      make() {
        const mesh = new THREE9.Mesh(puck[0].geometry, puck[0].material);
        mesh.castShadow = mesh.receiveShadow = true;
        return mesh;
      },
      dispose() {
      }
    }),
    net(net) {
      const group = new THREE9.Group(), material = cloth[0].material.clone(), uniforms = loosen(material);
      group.position.set(net.x, 0, net.z);
      if (net.facing < 0) group.rotation.y = Math.PI;
      for (const p of goal) if (!p.team || p.team === net.team) group.add(new THREE9.Mesh(p.geometry, p.material));
      const strings = new THREE9.Mesh(cloth[0].geometry, material);
      strings.frustumCulled = false;
      group.add(strings);
      for (const mesh of group.children) mesh.castShadow = mesh.receiveShadow = true;
      return {
        group,
        // hit: the place in the net's own space; since: milliseconds after it, or null for a net at rest.
        move(hit2, since) {
          if (!hit2 || since === null || since < 0 || since > 1800) {
            uniforms.push.value.set(0, 0, 0);
            return;
          }
          const s = since / 1e3, power = hit2.power * Math.min(1, s / 0.05) * Math.exp(-s * 2.6) * Math.cos(s * 11);
          uniforms.hit.value.set(...hit2.at);
          uniforms.push.value.set(hit2.way[0] * power, hit2.way[1] * power, hit2.way[2] * power);
        },
        dispose() {
          material.dispose();
        }
      };
    }
  };
}

// core/marks.js
import * as THREE10 from "/three.module.min.js";
var line = (points, color) => new THREE10.Line(new THREE10.BufferGeometry().setFromPoints(points.map((p) => new THREE10.Vector3(...p))), new THREE10.LineBasicMaterial({ color }));
function markRink(rink) {
  const points = outline(rink).map((p) => [p.x, 0, p.z]), group = new THREE10.Group();
  for (const y of [0, 1.2]) group.add(line([...points, points[0]].map(([x, , z]) => [x, y, z]), "#8a9099"));
  group.add(line([[-rink.halfWidth, 0, 0], [rink.halfWidth, 0, 0]], "#8a9099"));
  return { group, dispose() {
    for (const l of group.children) {
      l.geometry.dispose();
      l.material.dispose();
    }
  } };
}

// core/cameras.js
import * as THREE11 from "/three.module.min.js";
var TURN2 = 1.9;
var NEAR = [2.4, 7.5];
var AHEAD = 450;
var STEP2 = 50;
var ROOM = 0.78;
var between2 = (from, to, v) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
function toNearBoards(rink, x, z) {
  x -= rink.middle || 0;
  const r = Math.min(rink.corner, rink.halfWidth, rink.halfLength), ax = x - (rink.halfWidth - r), az = Math.abs(z) - (rink.halfLength - r);
  return ax > (rink.bay ? -3 : 0) && az > 0 ? r - Math.hypot(ax, az) : rink.halfWidth - x;
}
function spring(value, speed, target, seconds, time) {
  const w = 2 / seconds, e = Math.exp(-w * time);
  for (const k of ["x", "y", "z"]) {
    const d = value[k] - target[k], t = (speed[k] + w * d) * time;
    speed[k] = (speed[k] - w * t) * e;
    value[k] = target[k] + (d + t) * e;
  }
}
function createCameras(theme) {
  const camera = new THREE11.PerspectiveCamera(42, 16 / 9, 0.25, 600), look = theme.cameras;
  const aim = new THREE11.Vector3(), aimSpeed = new THREE11.Vector3(), at = new THREE11.Vector3(), atSpeed = new THREE11.Vector3(), want = new THREE11.Vector3(), see = new THREE11.Vector3(), seen = new THREE11.Vector3(), seenSpeed = new THREE11.Vector3();
  const orbit = { yaw: Math.PI / 2, pitch: 0.7, distance: 34 };
  const behind = new THREE11.Vector3(1, 0, 0);
  const rope = new THREE11.Vector3(0.78, 0, 0.62), pull = new THREE11.Vector3();
  const calmed = new THREE11.Vector3(), wasAt = new THREE11.Vector3();
  let swing = 0, tight = 0;
  const spare = pose(), turned = new THREE11.Quaternion(), across = new THREE11.Vector3(1, 0, 0), upward = new THREE11.Vector3(0, 1, 0);
  let pucks = [], close = /* @__PURE__ */ new Map();
  const inFor = (x, z) => {
    const { rink } = game, r = Math.min(rink.corner, rink.halfWidth, rink.halfLength), ax = x - (rink.middle || 0) - (rink.halfWidth - r), az = Math.abs(z) - (rink.halfLength - r);
    return (1 - between2(...NEAR, toNearBoards(rink, x, z))) * (az <= 0 ? 1 : rink.bay ? between2(-3, -2, ax) : ax > 0 ? between2(0, 0.3, ax / Math.hypot(ax, az)) : 0);
  };
  const inAt = (step) => {
    if (!close.has(step)) {
      let most = null;
      for (const t of pucks) if (present(t, step * STEP2) && poseAt(t, step * STEP2, spare)) most = Math.max(most || 0, inFor(spare.position[0], spare.position[2]));
      if (close.size > 4e3) close.clear();
      close.set(step, most);
    }
    return close.get(step);
  };
  const calmIn = (ms) => {
    const n = Math.round(AHEAD / STEP2), mid = ms / STEP2, first = Math.floor(mid) - 2 * n, list = Array.from({ length: 4 * n + 2 }, (_, i) => inAt(first + i));
    let sum = 0, all = 0;
    for (let i = n; i < list.length - n; i++) {
      const w = Math.max(0, 1 - Math.abs(first + i - mid) / n);
      if (!w) continue;
      let most = 0;
      for (let k = i - n; k <= i + n; k++) most = Math.max(most, list[k] || 0);
      sum += most * w;
      all += w;
    }
    return all ? sum / all : 0;
  };
  const calmPuck = (ms, to) => {
    let all = 0;
    to.set(0, 0, 0);
    const track2 = ms !== null && pucks.find((t) => present(t, ms));
    if (!track2) return null;
    for (const way of [-1, 1]) for (let i = way < 0 ? 1 : 0, last = null; i <= 8; i++) {
      if (!present(track2, ms + way * i * STEP2) || !poseAt(track2, ms + way * i * STEP2, spare)) break;
      const [x, y, z] = spare.position;
      if (last && Math.hypot(x - last[0], z - last[2]) > 3) break;
      const w = Math.cos(i / 9 * Math.PI / 2) ** 2;
      to.x += x * w;
      to.y += y * w;
      to.z += z * w;
      all += w;
      last = [x, y, z];
    }
    return all ? to.divideScalar(all) : null;
  };
  function keepIn(puck) {
    const high = Math.tan(camera.fov * Math.PI / 360) * Math.min(ROOM, (1 - below - above) * 0.95), wide = Math.tan(camera.fov * Math.PI / 360) * ROOM * camera.aspect;
    see.copy(puck).sub(camera.position).applyQuaternion(turned.copy(camera.quaternion).invert());
    const away = Math.max(0.5, -see.z), x = see.x / away, y = see.y / away;
    const right = Math.atan(x) - Math.atan(Math.min(wide, Math.max(-wide, x))), up = Math.atan(y) - Math.atan(Math.min(high, Math.max(-high, y)));
    if (right) camera.quaternion.multiply(turned.setFromAxisAngle(upward, -right));
    if (up) camera.quaternion.multiply(turned.setFromAxisAngle(across, up));
  }
  let below = 0, above = 0;
  let name = "broadcast", game = null, inside = null, end = 0, snap = true;
  return {
    camera,
    orbit,
    get name() {
      return name;
    },
    use(next) {
      if (next !== name) {
        name = next;
        snap = true;
      }
    },
    setGame(next) {
      game = next;
      pucks = (game.tracks || []).filter((t) => t.kind === "puck");
      close.clear();
      inside = insider({ ...game.rink, bay: null });
    },
    snap() {
      snap = true;
    },
    cover(bottom, top) {
      const most = Math.max(1, (bottom + top) / 0.6);
      bottom /= most;
      top /= most;
      if (bottom === below && top === above) return;
      below = bottom;
      above = top;
      if (bottom || top) camera.setViewOffset(1, 1, 0, (bottom - top) / 2, 1, 1);
      else camera.clearViewOffset();
    },
    turn(dx, dy) {
      orbit.yaw -= dx * 6e-3;
      orbit.pitch = Math.min(1.5, Math.max(0.04, orbit.pitch + dy * 5e-3));
    },
    zoom(factor) {
      orbit.distance = Math.min(120, Math.max(3, orbit.distance * factor));
    },
    // focus: the puck's place. time: seconds since the last picture.
    // puck: where it is. ms: the moment of the game, so that the broadcast camera can see what comes.
    update(focus, time, aspect, puck = null, ms = null) {
      const like = name === "player" ? "follow" : name;
      const { rink, nets } = game, narrow = Math.min(1, aspect / 1.6);
      const steady = name === "follow" && calmPuck(ms, calmed), here = steady || focus;
      if (like === "follow" && wasAt.distanceTo(here) > 2 + 60 * time) snap = true;
      wasAt.copy(here);
      const jump = snap;
      if (steady) {
        aim.copy(steady);
        aimSpeed.set(0, 0, 0);
      } else if (jump) {
        aim.copy(focus);
        aimSpeed.set(0, 0, 0);
      } else spring(aim, aimSpeed, focus, look.calm[like] || 0.3, time);
      let fov = look.fov[like] || 42, place = 0.45, sight = 0.12;
      camera.up.set(0, 1, 0);
      if (name === "top") {
        const wide = aspect >= 1, long2 = rink.halfLength + (rink.bay ? rink.bay.depth : 0) + 1.5, short2 = rink.halfWidth + 1.5, half = Math.tan(fov * Math.PI / 360);
        want.set(0, Math.max((wide ? short2 : long2) / half / (1 - below - above), (wide ? long2 : short2) / half / aspect), 1e-3);
        see.set(0, 0, 0);
        camera.up.set(wide ? -1 : 0, 0, wide ? 0 : -1);
        place = 0;
      } else if (name === "behind") {
        if (jump || !end) end = aim.z < 0 ? -1 : 1;
        else if (aim.z * end < -7) {
          end = -end;
          snap = true;
          return this.update(focus, 0, aspect, puck, ms);
        }
        const net = nets.find((n) => Math.sign(n.z) === end) || nets[0];
        want.set(net.x + aim.x * 0.22, look.behind.height, net.z + end * Math.min(look.behind.distance, rink.halfLength + (rink.bay ? rink.bay.depth : 0) - Math.abs(net.z) - 0.35));
        see.set(net.x + (aim.x - net.x) * 0.55, 0.6, net.z + (aim.z - net.z) * 0.5);
        place = 0.35;
      } else if (like === "follow") {
        if (name === "player") {
          const x = aim.x - (puck ? puck.x : 0), z = aim.z - (puck ? puck.z : 0), far = Math.hypot(x, z);
          if (far > 1.5) {
            const part = jump ? 1 : 1 - Math.exp(-time * 2.2);
            behind.x += (x / far - behind.x) * part;
            behind.z += (z / far - behind.z) * part;
          }
          pull.set(behind.x, 0, behind.z);
        } else if (jump) pull.copy(rope);
        else pull.set(at.x - aim.x, 0, at.z - aim.z).addScaledVector(rope, 0.5);
        if (pull.lengthSq() < 0.01) pull.copy(rope);
        else pull.normalize();
        const long2 = look.follow.distance, by = inside(aim.x + pull.x * long2, aim.z + pull.z * long2, 3.5);
        if (by) pull.set(pull.x + by[0] / long2 * 1.4, 0, pull.z + by[1] / long2 * 1.4);
        const off = Math.atan2(pull.x * rope.z - pull.z * rope.x, pull.x * rope.x + pull.z * rope.z);
        if (jump) {
          rope.copy(pull).normalize();
          swing = 0;
        } else {
          const most = Math.max(-TURN2, Math.min(TURN2, off * 3));
          swing += (most - swing) * (1 - Math.exp(-time * 7));
          rope.applyAxisAngle(upward, swing * time).normalize();
        }
        let room = long2;
        while (room > 0.15 && inside(aim.x + rope.x * room, aim.z + rope.z * room, 0.6)) room = Math.max(0.15, room - 0.25);
        const short2 = jump ? long2 - room : tight + (long2 - room - tight) * (1 - Math.exp(-time * (long2 - room > tight ? 7 : 2.5)));
        tight = short2;
        want.set(aim.x + rope.x * Math.max(0.15, long2 - short2), look.follow.height + short2 * 0.75, aim.z + rope.z * Math.max(0.15, long2 - short2));
        const back3 = inside(want.x, want.z, 0.15);
        if (back3) {
          want.x += back3[0];
          want.z += back3[1];
        }
        see.set(aim.x, 0.7, aim.z);
        place = 0;
      } else if (name === "free") {
        const c = Math.cos(orbit.pitch) * orbit.distance;
        want.set(aim.x + Math.sin(orbit.yaw) * c, 0.5 + Math.sin(orbit.pitch) * orbit.distance, aim.z + Math.cos(orbit.yaw) * c);
        see.set(aim.x, 0.5, aim.z);
        place = 0;
      } else {
        const b = look.broadcast;
        want.set(rink.halfWidth + b.distance, b.height, aim.z * 0.82);
        see.set(aim.x * 0.45, 0, aim.z * 0.94);
        const k = ms === null ? inFor(focus.x, focus.z) : calmIn(ms);
        sight += 0.13 * Math.min(1, k * 4);
        if (k > 0) {
          const by = inside(want.x, want.z, 1.6) || [0, 0], x = want.x + by[0], z = want.z + by[1];
          want.set(want.x + (x - want.x) * k, want.y, want.z + (z - want.z) * k);
          want.y += 4 * k;
          see.x += (Math.min(x - 6, aim.x) - see.x) * k;
          see.z += ((z + aim.z) / 2 - see.z) * k;
        }
        place = 0.25;
      }
      if (jump || !place) {
        at.copy(want);
        seen.copy(see);
        atSpeed.set(0, 0, 0);
        seenSpeed.set(0, 0, 0);
      } else {
        spring(at, atSpeed, want, place, time);
        spring(seen, seenSpeed, see, sight, time);
      }
      snap = false;
      camera.position.copy(at);
      camera.lookAt(seen);
      const full2 = name === "top" ? fov : Math.min(75, 2 * Math.atan(Math.tan(fov * Math.PI / 360) / Math.max(0.55, narrow)) * 180 / Math.PI);
      if (camera.fov !== full2 || camera.aspect !== aspect) {
        camera.fov = full2;
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      }
      if (name === "broadcast") keepIn(puck || focus);
      else if (like === "follow") keepIn(focus);
      return camera;
    }
  };
}

// core/quality.js
var LEVELS = [
  { name: "lowest", ratio: 0.6, shadow: 0, mirror: 0, ice: 1024, crowd: 0, trees: 1, snow: 0, fine: 8, textures: 1024, distant: 58 },
  { name: "low", ratio: 1, shadow: 0, mirror: 0, ice: 1024, crowd: 0, trees: 2, snow: 0, fine: 12, textures: 1024, distant: 66 },
  { name: "medium", ratio: 1.25, shadow: 1024, mirror: 0, ice: 2048, crowd: 0.5, trees: 3, snow: 0, fine: 25, textures: 2048, distant: 78 },
  { name: "high", ratio: 1.5, shadow: 2048, mirror: 384, ice: 4096, crowd: 1, trees: 5, snow: 700, fine: 45, textures: 4096, distant: 999 },
  { name: "best", ratio: 2, shadow: 2048, mirror: 640, ice: 4096, crowd: 1, trees: 6, snow: 1200, fine: 80, textures: 4096, distant: 999 }
];
function firstLevel(renderer) {
  const gl = renderer.getContext(), info = gl.getExtension("WEBGL_debug_renderer_info");
  const card = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  if (/swiftshader|llvmpipe|software|basic render/i.test(card)) return 0;
  const phone = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 900;
  if (phone) return 2;
  return (navigator.hardwareConcurrency || 4) >= 6 ? 4 : 3;
}
function watcher(budget, lower, raise) {
  const ROUND = 90;
  let seen = 0, slow = 0, sum = 0, rest = 60, before = 0, done = false;
  return (ms) => {
    if (done) return;
    if (ms > 1e3) {
      rest = 30;
      seen = slow = sum = 0;
      return;
    }
    if (rest > 0) {
      rest--;
      return;
    }
    seen++;
    sum += ms;
    if (ms > budget) slow++;
    if (seen < ROUND && sum < 4e3) return;
    const mean = sum / seen, bad = slow > seen * 0.45;
    if (before && mean > before * 0.93 && raise()) done = true;
    else if (bad && lower()) before = mean;
    else before = 0;
    seen = slow = sum = 0;
    rest = 20;
  };
}

// core/finish.js
import * as THREE12 from "/three.module.min.js";
function createFinish(renderer) {
  const flat3 = new THREE12.OrthographicCamera(-1, 1, 1, -1, 0, 1), scene = new THREE12.Scene(), quad = new THREE12.Mesh(new THREE12.PlaneGeometry(2, 2)), corner = new THREE12.Vector2(), size2 = new THREE12.Vector2();
  quad.frustumCulled = false;
  scene.add(quad);
  const vertexShader = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }", base = { vertexShader, depthTest: false, depthWrite: false };
  let kept = [], mean = null;
  const means = (n) => new THREE12.ShaderMaterial({ ...base, uniforms: { kept: { value: [] } }, fragmentShader: `uniform sampler2D kept[ ${n} ]; varying vec2 vUv; void main() { gl_FragColor = vec4( ( ${Array.from({ length: n }, (_, i) => `texture2D( kept[ ${i} ], vUv ).rgb`).join(" + ")} ) / ${n}.0, 1.0 ); }` });
  const custom = (blendSrc, blendDst) => new THREE12.ShaderMaterial({
    ...base,
    uniforms: { light: { value: 1 } },
    transparent: true,
    blending: THREE12.CustomBlending,
    blendSrc,
    blendDst,
    blendSrcAlpha: THREE12.ZeroFactor,
    blendDstAlpha: THREE12.OneFactor,
    fragmentShader: "uniform float light; void main() { gl_FragColor = vec4( vec3( light ), 1.0 ); }"
  });
  const more = custom(THREE12.DstColorFactor, THREE12.OneFactor), less = custom(THREE12.ZeroFactor, THREE12.SrcColorFactor);
  function cover(material) {
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    quad.material = material;
    renderer.render(scene, flat3);
    renderer.autoClear = clear;
  }
  const forget = () => {
    for (const t of kept) t.dispose();
    kept = [];
    if (mean) mean.dispose();
    mean = null;
  };
  return {
    /** Keeps the picture on the canvas as number i of n. */
    keep(i, n) {
      renderer.getDrawingBufferSize(size2);
      if (kept.length !== n || kept[0].image.width !== size2.x || kept[0].image.height !== size2.y) {
        forget();
        kept = Array.from({ length: n }, () => new THREE12.FramebufferTexture(size2.x, size2.y));
        mean = means(n);
        mean.uniforms.kept.value = kept;
      }
      renderer.copyFramebufferToTexture(corner, kept[i]);
    },
    /** Puts the mean of the kept ones on the canvas. */
    blend() {
      cover(mean);
    },
    brightness(value) {
      if (value === 1) return;
      const m = value > 1 ? more : less;
      m.uniforms.light.value = value > 1 ? value - 1 : value;
      cover(m);
    },
    forget,
    dispose() {
      forget();
      more.dispose();
      less.dispose();
      quad.geometry.dispose();
    }
  };
}

// core/framing.js
import * as THREE14 from "/three.module.min.js";

// core/goal-plan.js
import * as THREE13 from "/three.module.min.js";
var STEP3 = 50;
var REACH = 3.3;
var JUMP2 = 4;
var RUN = { rise: 56, near: 25 };
var LOOK = { wide: { fov: 30, rise: 36, near: 14, up: 0.65 }, narrow: { fov: 38, rise: 37, near: 13, up: 0.35 }, far: 62, most: 74, tall: 84 };
var ANGLES = [0, 10, -10, 20, -20, 30, -30, 40, -40, 50, -50, 60, -60];
var smooth2 = (from, to, v) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
var mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
var flat2 = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
var tangent = (degrees) => Math.tan(degrees * Math.PI / 360);
function soften(list, width) {
  const n = Math.ceil(width * 2.5), weights2 = Array.from({ length: n + 1 }, (_, i) => Math.exp(-0.5 * (i / width) ** 2));
  return list.map((_, i) => {
    let sum = 0, all = 0;
    for (let k = -n; k <= n; k++) {
      const v = list[Math.min(list.length - 1, Math.max(0, i + k))], w = weights2[Math.abs(k)];
      sum += v * w;
      all += w;
    }
    return sum / all;
  });
}
var largest = (list, reach) => list.map((_, i) => Math.max(...list.slice(Math.max(0, i - reach), i + reach + 1)));
function planGoals(game, { aspect, free, from, to, goals, puckAt, starOf, inside, calm: calm2 }) {
  const look = aspect >= 1.5 ? LOOK.wide : LOOK.narrow, base = tangent(look.fov), spare = pose();
  const bodies = game.tracks.filter((t) => t.kind === "body" && t.player);
  const where = (tracks) => (ms) => {
    for (const t of tracks) if (present(t, ms) && poseAt(t, ms, spare)) return [...spare.position];
    return null;
  };
  const midX = free.left - free.right, midY = free.bottom - free.top, halfX = 1 - free.left - free.right, halfY = 1 - free.top - free.bottom;
  const eye = new THREE13.PerspectiveCamera(), v = new THREE13.Vector3(), turned = new THREE13.Quaternion();
  const spread = (points) => {
    turned.copy(eye.quaternion).invert();
    let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
    for (const [x, y, z, r] of points) {
      v.set(x, y, z).sub(eye.position).applyQuaternion(turned);
      const away = Math.max(0.5, -v.z), X = v.x / away, Y = v.y / away, R = r / away;
      left = Math.min(left, X - R);
      right = Math.max(right, X + R);
      low = Math.min(low, Y - R);
      high = Math.max(high, Y + R);
    }
    return { left, right, low, high };
  };
  function aim(points) {
    let yaw = 0, pitch = 0, need = base;
    for (let round = 0; round < 5; round++) {
      if (!round) {
        const c = [0, 1, 2].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length - eye.position.getComponent(k));
        yaw = Math.atan2(-c[0], -c[2]);
        pitch = Math.atan2(c[1], Math.hypot(c[0], c[2]));
      }
      eye.rotation.set(pitch, yaw, 0, "YXZ");
      const s = spread(points);
      need = Math.max((s.high - s.low) / 2 / halfY, (s.right - s.left) / 2 / halfX / aspect);
      const half = Math.max(base, need);
      yaw -= Math.atan((s.left + s.right) / 2 - midX * half * aspect);
      pitch = Math.max(-1.5, pitch + Math.atan((s.low + s.high) / 2 - midY * half - look.up * Math.max(0, halfY * half - (s.high - s.low) / 2)));
    }
    eye.rotation.set(pitch, yaw, 0, "YXZ");
    return { yaw, pitch, need };
  }
  const holds = (points) => {
    const s = spread(points);
    return Math.max(s.high / (midY + halfY), -s.low / (halfY - midY), s.right / (midX + halfX) / aspect, -s.left / (halfX - midX) / aspect);
  };
  function planOne(goal, start, end) {
    const net = game.nets.find((n) => n.team !== goal.team), out = -Math.sign(net.z);
    let star2 = starOf(goal);
    const near = (ms) => {
      const p = puckAt(ms);
      let best = null, least = REACH;
      for (const t of bodies) if (t.player.team === goal.team && !t.player.goalie && present(t, ms) && poseAt(t, ms, spare)) {
        const d = flat2(spare.position, p);
        if (d < least) {
          least = d;
          best = t;
        }
      }
      return best;
    };
    let shot = null;
    for (let ms = goal.ms; ms >= goal.ms - 5e3 && shot === null; ms -= STEP3) {
      const p = puckAt(ms);
      if (!p) break;
      if (goal.scorer) {
        const s = star2(ms);
        if (s && flat2(s, p) < REACH) shot = ms;
      } else {
        const t = near(ms);
        if (t) {
          shot = ms;
          star2 = where(bodies.filter((b) => b.player.id === t.player.id));
        }
      }
    }
    if (shot === null) shot = goal.ms - 1500;
    {
      const s = star2(shot);
      if (s && flat2(s, [net.x, 0, net.z]) > 42) {
        star2 = () => null;
        for (let p; shot < goal.ms - STEP3 && (p = puckAt(shot)) && flat2(p, [net.x, 0, net.z]) > 38; ) shot += STEP3;
      }
    }
    let ready = Math.min(shot - 600, goal.ms - 2100);
    for (let p; ready < shot - 600 && (p = puckAt(ready)) && flat2(p, [net.x, 0, net.z]) > 30; ) ready += STEP3;
    if (end < goal.ms) ready = end + 9e3;
    const onAt = (ms) => smooth2(ready - 2e3, ready, ms);
    const goalie = where(bodies.filter((t) => t.player.goalie && t.player.team !== goal.team));
    const { halfWidth: w = 1.15, height: h = 1.25, depth: deep = 1.1 } = net, corners = [-1, 1].flatMap((sx) => [[0, 0], [0, h], [deep, 0], [deep, h * 0.8]].map(([d, y]) => [net.x + sx * w, y, net.z - out * d]));
    let lastPuck = [0, 0, 0];
    const pointsAt = (ms) => {
      const puck = calm2(puckAt, ms, 260) || lastPuck, s = calm2(star2, ms, 260), on = onAt(ms);
      lastPuck = puck;
      const list = [[puck[0], Math.max(0.1, puck[1]), puck[2], 0.45 + 2.2 * (1 - on)]];
      for (const c of corners) {
        const p = mix(puck, c, on);
        list.push([...p, 0.12]);
      }
      if (s) for (const y of [0, 2.7]) list.push([...mix(puck, [s[0], y, s[2]], on), 0.45]);
      const g = goalie(ms);
      if (g) {
        const there = on * (1 - smooth2(4, 7, flat2(g, [net.x, 0, net.z])));
        for (const y of [0, 2.2]) list.push([...mix(puck, [g[0], y, g[2]], there), 0.35]);
      }
      return list;
    };
    const middle = (points) => {
      let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
      for (const [x, , z] of points) {
        a = Math.min(a, x);
        b = Math.max(b, x);
        c = Math.min(c, z);
        d = Math.max(d, z);
      }
      return [(a + b) / 2, (c + d) / 2];
    };
    const stand = ([x, z], angle2, far, inTime) => {
      const a = angle2 * Math.PI / 180, rise = (RUN.rise + (look.rise - RUN.rise) * inTime) * Math.PI / 180, flatFar = far * Math.cos(rise), e = eye.position;
      e.set(x + Math.sin(a) * flatFar, Math.max(4.5, far * Math.sin(rise)), z + out * Math.cos(a) * flatFar);
      const by = inside(e.x, e.z, 1.2);
      if (!by) return;
      const long2 = Math.hypot(...by), left = Math.min(7, long2 * (1 - inTime)), k = 1 - left / long2;
      e.x += by[0] * k;
      e.z += by[1] * k;
      e.y = Math.max(e.y + long2 * k * (0.6 + 0.8 * (1 - inTime)), 4.5 + Math.min(1, left / 2) * 7);
    };
    const farFor = (points, angle2, on) => {
      const c = middle(points), run = RUN.near * Math.max(1, aspect ** -0.7), near2 = run + (look.near - run) * on, need = (far) => {
        stand(c, angle2, far, on);
        return aim(points).need;
      };
      let best = near2, least = Infinity, before = near2;
      for (let far = near2; far <= LOOK.far; far *= 1.12) {
        const n = need(far);
        if (n <= base) {
          if (far > near2) {
            let a = before, b = far;
            for (let i = 0; i < 5; i++) {
              const m = (a + b) / 2;
              if (need(m) <= base) b = m;
              else a = m;
            }
            return { far: b, need: base };
          }
          return { far, need: n };
        }
        if (n < least - 2e-3) {
          least = n;
          best = far;
        }
        before = far;
      }
      return { far: best, need: least };
    };
    const hidden = (ms, puck) => {
      const c = eye.position;
      let sum = 0;
      for (const t of bodies) {
        if (!present(t, ms) || !poseAt(t, ms, spare)) continue;
        const [x, , z] = spare.position, dx = puck[0] - c.x, dz = puck[2] - c.z, all2 = dx * dx + dz * dz, k = ((x - c.x) * dx + (z - c.z) * dz) / all2;
        if (k <= 0 || k > 0.995) continue;
        const beside = Math.hypot(c.x + dx * k - x, c.z + dz * k - z), high = c.y + (puck[1] - c.y) * k;
        if (high < 1.9) sum += 1 - smooth2(0.3, 0.75, beside);
      }
      return Math.min(1, sum);
    };
    const keys = [shot - 300, shot, (shot + goal.ms) / 2, goal.ms - 100, goal.ms + 100, goal.ms + 500, goal.ms + 1e3].filter((ms) => ms >= start && ms <= end);
    let angle = 0, cheapest = Infinity;
    for (const a of ANGLES) {
      let price = Math.abs(a) / 90 * 0.5;
      for (const ms of keys) {
        const points = pointsAt(ms), { far, need } = farFor(points, a, onAt(ms));
        stand(middle(points), a, far, onAt(ms));
        price += (far / 14 * Math.max(1, need / base) + hidden(ms, puckAt(ms) || [0, 0, 0]) * 0.8) / keys.length;
      }
      if (price < cheapest - 0.01) {
        cheapest = price;
        angle = a;
      }
    }
    const count = Math.max(2, Math.ceil((end - start) / STEP3) + 1), times = Array.from({ length: count }, (_, i) => start + i * STEP3), all = times.map(pointsAt), mids = all.map(middle);
    const xs = soften(mids.map((m) => m[0]), 7), zs = soften(mids.map((m) => m[1]), 7), fars = soften(largest(all.map((p, i) => Math.log(farFor(p, angle, onAt(times[i])).far)), 5), 7).map(Math.exp);
    const at = times.map((_, i) => {
      stand([xs[i], zs[i]], angle, fars[i], onAt(times[i]));
      return eye.position.toArray();
    }), px = soften(at.map((p) => p[0]), 4), py = soften(at.map((p) => p[1]), 4), pz = soften(at.map((p) => p[2]), 4);
    let turn2 = 0;
    const aims = all.map((points, i) => {
      eye.position.set(px[i], py[i], pz[i]);
      const a = aim(points);
      if (i) while (a.yaw - turn2 > Math.PI) a.yaw -= 2 * Math.PI;
      if (i) while (a.yaw - turn2 < -Math.PI) a.yaw += 2 * Math.PI;
      turn2 = a.yaw;
      return a;
    });
    const quiet = (key) => {
      const list = aims.map((a) => a[key]), slow = soften(list, 12);
      return soften(list, 4).map((v2, i) => v2 + (slow[i] - v2) * (1 - onAt(times[i])));
    };
    const yaws = quiet("yaw"), pitches = quiet("pitch");
    const halves = soften(largest(all.map((points, i) => {
      eye.position.set(px[i], py[i], pz[i]);
      eye.rotation.set(pitches[i], yaws[i], 0, "YXZ");
      const puck = puckAt(times[i]);
      return Math.min(tangent(aspect < 0.8 ? LOOK.tall : LOOK.most), Math.max(base, holds(puck ? [...points, [...puck, 0.3]] : points)));
    }), 4), 3);
    return { start, end, goal, shot, angle, get(ms) {
      const f = Math.min(count - 1.001, Math.max(0, (ms - start) / STEP3)), i = Math.floor(f), t = f - i;
      return [px, py, pz, yaws, pitches, halves].map((l) => l[i] + (l[i + 1] - l[i]) * t);
    } };
  }
  const cuts = [from];
  let last = puckAt(from);
  for (let ms = from + STEP3; ms < to; ms += STEP3) {
    const p = puckAt(ms);
    if (p && last && flat2(p, last) > JUMP2) cuts.push(ms - STEP3 / 2);
    if (p) last = p;
  }
  goals.slice(1).forEach((g, i) => {
    const before = goals[i];
    if (!cuts.some((c) => c > before.ms && c < g.ms)) cuts.push(Math.max(before.ms + 2500, Math.min(g.ms - 5e3, before.ms + 5e3)));
  });
  cuts.sort((a, b) => a - b);
  const ways = cuts.map((start, i) => {
    const end = cuts[i + 1] ?? to;
    return planOne(goals.find((g) => g.ms >= start) || goals[goals.length - 1], start, end);
  });
  return {
    ways,
    place(camera, ms) {
      const way = ways.findLast ? ways.findLast((w) => w.start <= ms) || ways[0] : [...ways].reverse().find((w) => w.start <= ms) || ways[0], [x, y, z, yaw, pitch, half] = way.get(ms);
      camera.position.set(x, y, z);
      camera.up.set(0, 1, 0);
      camera.rotation.set(pitch, yaw, 0, "YXZ");
      camera.fov = 2 * Math.atan(half) * 180 / Math.PI;
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
  };
}

// core/framing.js
var WIDE = 1.5;
var STEP4 = 60;
var APART = 3.2;
var SCORER = [15, 23];
var NET = [9, 15];
var ACTION = { distance: [11, 25], height: [6.5, 11], fov: [32, 60], calm: 46 };
var BROADCAST = [31, 52];
var OTHERS = [22, 58];
var between3 = (from, to, v) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
var mix2 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
var apart = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
function calm(at, ms, reach) {
  const middle = at(ms);
  if (!middle) return null;
  const sum = [...middle], n = Math.ceil(reach / STEP4);
  let all = 1;
  for (const way of [-1, 1]) for (let i = 1, last = middle; i <= n; i++) {
    const p = at(ms + way * i * STEP4);
    if (!p || apart(p, last) > APART) break;
    const w = Math.cos(i / (n + 1) * Math.PI / 2) ** 2;
    for (let k = 0; k < 3; k++) sum[k] += p[k] * w;
    all += w;
    last = p;
  }
  return sum.map((v) => v / all);
}
function weights(goal, ms) {
  if (!goal) return { star: 0, puck: 1 };
  const t = ms - goal.ms, star2 = between3(-7e3, -6e3, t) * (1 - between3(4e3, 5e3, t));
  return { star: star2, puck: 1 - star2 * between3(900, 1900, t) };
}
function createFraming(game, { aspect, camera: name, free = {}, safe = null, from = 0, to = game.duration }) {
  const { top = 0.1, bottom = 0.06, left: atLeft = 0.09, right: atRight = 0.09 } = free, narrow = aspect < WIDE, inside = insider({ ...game.rink, bay: null }), spare = pose();
  const pucks = game.tracks.filter((t) => t.kind === "puck"), bodies = game.tracks.filter((t) => t.kind === "body" && t.player), goals = game.events.filter((e) => e.type === "goal" && e.ms >= from && e.ms <= to);
  const place = (list) => (ms) => {
    for (let back3 = 0; list.length && back3 <= 3e3; back3 += STEP4) for (const t of list) if (present(t, ms - back3) && poseAt(t, ms - back3, spare)) return [...spare.position];
    return null;
  };
  const puckAt = place(pucks), stars = /* @__PURE__ */ new Map();
  const starOf = (goal) => {
    if (!stars.has(goal)) stars.set(goal, place(goal && goal.scorer ? bodies.filter((t) => t.player.team === goal.team && t.player.name === goal.scorer) : []));
    return stars.get(goal);
  };
  const goalNow = (ms) => goals.find((e) => ms < e.ms + 5e3) || null;
  const netOf = (goal) => game.nets.find((n) => n.team !== goal.team);
  let last = [0, 0, 0];
  const wayAt = (ms) => {
    if (goals.length) return Math.sign(netOf(goalNow(ms) || goals[goals.length - 1]).z);
    const p = calm(puckAt, ms, 2500) || last;
    return Math.tanh(p[2] / 7);
  };
  function subjects(ms, reach) {
    const goal = goalNow(ms), w = weights(goal, ms), star2 = calm(starOf(goal), ms, reach);
    const puck = calm(puckAt, ms, reach) || star2 || last;
    if (!star2) return { main: puck, other: puck };
    const near = w.star * Math.max(1 - between3(...SCORER, apart(puck, star2)), 1 - w.puck);
    return { main: mix2(star2, puck, w.puck), other: mix2(puck, star2, near) };
  }
  const look = new THREE14.PerspectiveCamera(), q = new THREE14.Vector3(), aim = new THREE14.Vector3();
  const middle = bottom - top, halfHigh = 1 - top - bottom, halfWide = 1 - atLeft - atRight, sideways = atLeft - atRight;
  function fit2(points, least) {
    let yaw = 0, pitch = 0, need = least;
    for (let round = 0; round < 4; round++) {
      let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
      if (!round) {
        q.set(0, 0, 0);
        for (const p of points) q.add(aim.set(...p.at));
        q.divideScalar(points.length).sub(look.position);
        yaw = Math.atan2(-q.x, -q.z);
        pitch = Math.atan2(q.y, Math.hypot(q.x, q.z));
      }
      look.rotation.set(pitch, yaw, 0, "YXZ");
      look.updateMatrixWorld();
      for (const p of points) {
        q.set(...p.at).applyMatrix4(look.matrixWorldInverse.copy(look.matrixWorld).invert());
        const away = Math.max(0.5, -q.z), x = q.x / away, y = q.y / away, r = p.radius / away;
        left = Math.min(left, x - r);
        right = Math.max(right, x + r);
        low = Math.min(low, y - r);
        high = Math.max(high, y + r);
      }
      need = Math.max(least, (high - low) / 2 / halfHigh, (right - left) / 2 / halfWide / aspect);
      yaw -= Math.atan((left + right) / 2 - sideways * need * aspect);
      pitch = Math.min(1.5, Math.max(-1.5, pitch + Math.atan((low + high) / 2 - middle * need)));
    }
    look.rotation.set(pitch, yaw, 0, "YXZ");
    return need;
  }
  function pointsOf({ main, other: other2 }) {
    const net = game.nets.reduce((a, b) => Math.abs(a.z - main[2]) < Math.abs(b.z - main[2]) ? a : b), there = [net.x, 0.8, net.z], close = 1 - between3(...NET, apart(main, there));
    return (star2, goal) => [{ at: main, radius: 0.9 }, { at: mix2(main, other2, star2).map((v, i) => i === 1 ? v + 1.5 * star2 : v), radius: 1.5 }, { at: mix2(main, there, goal * close), radius: 1.3 }];
  }
  const tangent2 = (degrees) => Math.tan(degrees * Math.PI / 360);
  const plan = name === "auto" && goals.length ? planGoals(game, { aspect, free: { top, bottom, left: atLeft, right: atRight }, from, to, goals, puckAt, starOf, inside, calm }) : null;
  return {
    narrow,
    plan,
    /** Where names may be, 0 to 1 from each edge: apps and the scoreboard have the rest. */
    safe: safe || { top, bottom: 0, left: 0.01, right: 0.01 },
    /** Is this the one who scores the goal that is shown? */
    scores(player, ms) {
      const goal = goalNow(ms);
      return !!goal && !!goal.scorer && player.team === goal.team && player.name === goal.scorer;
    },
    place(camera, ms) {
      if (plan) return plan.place(camera, ms);
      if (!narrow && name !== "auto" || name === "top" || name === "free") return;
      const own2 = narrow && name === "auto", [least, most] = (own2 ? ACTION.fov : narrow ? OTHERS : BROADCAST).map(tangent2), now = subjects(ms, 330), way = wayAt(ms);
      last = now.main;
      if (own2) {
        const slow = subjects(ms, 1300), x = (slow.main[0] + slow.other[0]) / 2, z = (slow.main[2] + slow.other[2]) / 2, turn2 = way * Math.PI / 2, all = pointsOf(slow), [near, far] = ACTION.distance, [low, high] = ACTION.height;
        const stand = (k) => {
          const d = near + (far - near) * k;
          look.position.set(x * 0.85 + Math.cos(turn2) * d, low + (high - low) * k, z - Math.sin(turn2) * d);
          const by = inside(look.position.x, look.position.z, 1);
          if (by) {
            look.position.x += by[0];
            look.position.z += by[1];
          }
          return fit2(all(1, 1), least);
        };
        let from2 = 0, to2 = 1;
        if (stand(0) > tangent2(ACTION.calm)) {
          for (let i = 0; i < 7; i++) {
            const m = (from2 + to2) / 2;
            if (stand(m) > tangent2(ACTION.calm)) from2 = m;
            else to2 = m;
          }
          stand(to2);
        }
      } else look.position.copy(camera.position);
      const points = pointsOf(now);
      const most1 = (list) => {
        let low = 0, high = 1;
        if (fit2(list(1), least) <= most) return 1;
        for (let i = 0; i < 7; i++) {
          const m = (low + high) / 2;
          if (fit2(list(m), least) <= most) low = m;
          else high = m;
        }
        return low;
      };
      let s = 1;
      const n = most1((k) => points(1, k));
      if (!n) s = most1((k) => points(k, 0));
      const half = Math.min(most, fit2(points(s, n), least));
      const hold = weights(goalNow(ms), ms).puck, puck = hold > 0 && puckAt(ms);
      if (puck) {
        look.updateMatrixWorld();
        q.set(...puck).applyMatrix4(look.matrixWorldInverse.copy(look.matrixWorld).invert());
        const away = Math.max(0.5, -q.z), x = q.x / away, y = q.y / away, w = half * aspect * halfWide, high = half * (1 - 2 * top), low = -half * (1 - 2 * bottom);
        look.rotation.y -= hold * (Math.atan(x) - Math.atan(Math.min(w, Math.max(-w, x))));
        look.rotation.x += hold * (Math.atan(y) - Math.atan(Math.min(high, Math.max(low, y))));
      }
      camera.position.copy(look.position);
      camera.up.set(0, 1, 0);
      camera.quaternion.setFromEuler(look.rotation);
      camera.fov = 2 * Math.atan(half) * 180 / Math.PI;
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
  };
}

// core/index.js
function lamps(renderer, theme) {
  const room = new THREE15.Scene(), up = new THREE15.Mesh(new THREE15.SphereGeometry(30, 16, 12), new THREE15.MeshBasicMaterial({ color: theme.light.room, side: THREE15.BackSide }));
  room.add(up);
  for (let x = -14; x <= 14; x += 7) for (let z = -16; z <= 16; z += 8) {
    const lamp = new THREE15.Mesh(new THREE15.BoxGeometry(2.4, 0.2, 1.4), new THREE15.MeshBasicMaterial({ color: new THREE15.Color(theme.light.lamp).multiplyScalar(theme.light.lampPower) }));
    lamp.position.set(x, 13, z);
    room.add(lamp);
  }
  const maker = new THREE15.PMREMGenerator(renderer), made2 = maker.fromScene(room, 0.02);
  maker.dispose();
  return made2.texture;
}
var picture = (url) => new Promise((done) => {
  if (!url) return done(null);
  const i = new Image();
  i.onload = () => done(i);
  i.onerror = () => done(null);
  i.src = url;
});
function createSpots(scene) {
  const max = 96, material = new THREE15.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexShader: "attribute float power; varying float vPower; varying vec2 vUv; void main() { vPower = power; vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4( position, 1.0 ); }",
    fragmentShader: "varying float vPower; varying vec2 vUv; void main() { float d = clamp( 1.0 - length( vUv ), 0.0, 1.0 ); gl_FragColor = vec4( 0.02, 0.03, 0.05, d * d * ( 3.0 - 2.0 * d ) * vPower ); }"
  });
  const geometry = new THREE15.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), power = new THREE15.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE15.DynamicDrawUsage);
  geometry.setAttribute("power", power);
  const mesh = new THREE15.InstancedMesh(geometry, material, max), m = new THREE15.Matrix4(), q = new THREE15.Quaternion(), up = new THREE15.Vector3(0, 1, 0), p = new THREE15.Vector3(), s = new THREE15.Vector3();
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  scene.add(mesh);
  return {
    begin() {
      mesh.count = 0;
    },
    add(x, z, wide, long2, turn2, dark) {
      if (mesh.count >= max || dark <= 0.01) return;
      power.setX(mesh.count, dark);
      mesh.setMatrixAt(mesh.count++, m.compose(p.set(x, 6e-3, z), q.setFromAxisAngle(up, turn2), s.set(wide, 1, long2)));
    },
    end() {
      mesh.instanceMatrix.needsUpdate = true;
      power.needsUpdate = true;
    }
  };
}
async function createViewer({ parent, theme, kit = null, models = null, sceneName = null, quality = null, onQuality = null, preserve = false }) {
  const renderer = new THREE15.WebGLRenderer({ antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: preserve });
  renderer.shadowMap.type = theme.light.flat ? THREE15.PCFShadowMap : THREE15.PCFSoftShadowMap;
  renderer.toneMapping = theme.light.flat ? THREE15.NoToneMapping : THREE15.ACESFilmicToneMapping;
  renderer.toneMappingExposure = theme.light.exposure;
  parent.prepend(renderer.domElement);
  const scene = new THREE15.Scene();
  scene.background = new THREE15.Color(theme.sky);
  if (theme.fog) scene.fog = new THREE15.Fog(theme.fog.color, theme.fog.near, theme.fog.far);
  if (theme.light.lampPower > 0) scene.environment = lamps(renderer, theme);
  const hemisphere = new THREE15.HemisphereLight(theme.light.above, theme.light.below, theme.light.ambient);
  const main = new THREE15.DirectionalLight(theme.light.main, theme.light.power), fill = new THREE15.DirectionalLight(theme.light.fill, theme.light.fillPower);
  fill.position.set(-20, 18, -14);
  main.shadow.bias = -4e-4;
  main.shadow.normalBias = 0.02;
  scene.add(hemisphere, main, main.target, fill);
  for (const light of [hemisphere, main, fill]) light.layers.enable(1);
  const logo = await picture(theme.ice.logo);
  let skater = null, usesModels = false, set = null;
  if (models && models.file) try {
    set = await modelSet(models, { textureSize: LEVELS[quality === null ? firstLevel(renderer) : quality].textures });
    skater = set.parts;
    usesModels = true;
  } catch {
  }
  else if (models) try {
    skater = await modelParts(models);
    usesModels = true;
  } catch {
  }
  if (!set && !kit) {
    renderer.dispose();
    renderer.domElement.remove();
    throw new Error("The models are not available.");
  }
  const parts2 = { ...kit && !set ? kit.goalie(theme.goalies === "game") : {}, ...skater || kit.skater() };
  const figures = createFigures(parts2, theme, scene), labels = createLabels(theme, scene), spots = createSpots(scene), cameras = createCameras(theme);
  for (const team in theme.teams) figures.setStickColor(team, theme.teams[team].stick || "#2a2d33");
  figures.group.traverse((o) => o.layers.enable(1));
  let level = quality === null ? firstLevel(renderer) : quality, detail2 = LEVELS[level];
  const view = { names: theme.names !== false, blur: false, brightness: 1 }, finish = createFinish(renderer), SHUTTER = 0.5, LONGEST = 34;
  let drawn = { calls: 0, triangles: 0 };
  let game = null, contacts = null, arena = null, ice = null, nets = [], puck = null, mirror = null, builtFor = "", ready = Promise.resolve(true);
  let chosen = sceneName;
  const played = () => {
    const names = theme.scenes ? theme.scenes.names : {};
    return game && Object.hasOwn(names, game.sceneName || "") ? game.sceneName : theme.scenes ? theme.scenes.start : null;
  }, which = () => chosen || played();
  const scenery = theme.scenes ? createScenery(theme.scenes, scene, () => {
    if (arena) {
      scene.remove(arena.group);
      arena.dispose();
      arena = null;
    }
  }, renderer.getContext().getParameter(renderer.getContext().SAMPLES) >= 4) : null;
  const hits = /* @__PURE__ */ new Map(), focus = new THREE15.Vector3(), poses = /* @__PURE__ */ new Map(), moves = /* @__PURE__ */ new Map();
  const stickParts = (track2) => (track2.player && track2.player.goalie && parts2.goalieStick || parts2.stick).plates;
  const slow = watcher(level <= 2 ? 32 : 19, () => {
    if (quality !== null || level === 0) return false;
    setLevel(level - 1);
    return true;
  }, () => {
    setLevel(level + 1);
    return true;
  });
  function setLevel(next) {
    level = next;
    detail2 = LEVELS[level];
    renderer.shadowMap.enabled = detail2.shadow > 0;
    main.castShadow = detail2.shadow > 0;
    if (detail2.shadow) {
      main.shadow.mapSize.set(detail2.shadow, detail2.shadow);
      if (main.shadow.map) {
        main.shadow.map.dispose();
        main.shadow.map = null;
      }
    }
    if (mirror) {
      mirror.dispose();
      mirror = null;
    }
    if (kit && detail2.mirror && theme.ice.mirror > 0) mirror = kit.mirror(renderer, detail2.mirror);
    builtFor = "";
    if (game) build();
    scene.traverse((o) => {
      if (o.material) o.material.needsUpdate = true;
    });
    if (onQuality) onQuality(detail2.name);
  }
  function build() {
    const wanted = JSON.stringify([game.rink, game.nets, game.puck, level, which()]);
    if (wanted === builtFor) return;
    builtFor = wanted;
    for (const old of [arena && arena.group, ice && ice.mesh, ...nets.map((n) => n.group)]) if (old) scene.remove(old);
    for (const old of [arena, ice, ...nets, puck]) if (old) old.dispose();
    arena = ice = null;
    if (scenery && scenery.has(game.rink)) {
      if (!scenery.shown) arena = markRink(game.rink);
      ready = scenery.show(game.rink, which(), { ...detail2, textures: Math.min(detail2.textures, renderer.capabilities.maxTextureSize) });
    } else if (kit) {
      ice = kit.ice(game, theme, { pixels: Math.min(detail2.ice, renderer.capabilities.maxTextureSize), logo });
      arena = kit.arena(game, theme, detail2);
    } else arena = markRink(game.rink);
    nets = game.nets.map((n) => (set ? set.net : kit.net)(n, theme));
    for (const n of nets) n.group.traverse((o) => o.layers.enable(1));
    const body = (set ? set.puck : kit.puck)(game.puck, theme);
    puck = createPuck(game.puck, theme, scene, theme.puck.logo ? withLogo(body, theme.puck.logo, game.puck, renderer) : body);
    for (const made2 of [ice && ice.mesh, arena && arena.group, ...nets.map((n) => n.group)]) if (made2) scene.add(made2);
  }
  const sticksOf = () => game.tracks.filter((t) => t.kind === "stick");
  let sticks = [], bodies = [], pucks = [];
  const spare = pose(), trailPose = pose();
  const pathOf = (track2, exact) => (ms) => (exact ? contacts.place(track2, sticks, ms, trailPose) : poseAt(track2, ms, trailPose)) ? trailPose.position : null;
  function hitsOf(event) {
    const key = event.ms + event.team;
    if (!hits.has(key) || hits.get(key) === null && game.live) {
      let found = null;
      for (const net of game.nets) for (const track2 of pucks) {
        if (found || track2.times[0] > event.ms + 100 || track2.times[track2.count - 1] < event.ms - 200) continue;
        const hit2 = netHit(net, event.ms, pathOf(track2, false));
        if (hit2) found = { net, ...hit2 };
      }
      hits.set(key, found);
    }
    return hits.get(key);
  }
  const keep = (track2, k) => {
    let p = poses.get(track2);
    if (!p) poses.set(track2, p = pose());
    return p;
  };
  let covered = [0, 0], clock2 = 0, last = null, filmed = null, framing = null, showing = null, followed = null, puckThere = false;
  const puckPlace = new THREE15.Vector3(), onScreen = new THREE15.Vector3();
  setLevel(level);
  return {
    canvas: renderer.domElement,
    cameras,
    renderer,
    scene,
    usesModels,
    get quality() {
      return detail2.name;
    },
    /** The same as a number, 0 to 4. */
    get level() {
      return level;
    },
    get stats() {
      return drawn;
    },
    /** names, blur: true or false. brightness: 1 is as the theme has it. Only what is given changes. */
    set(next) {
      for (const key in view) if (next[key] !== void 0) view[key] = next[key];
      if (!view.blur) finish.forget();
    },
    /** Settles when the rink of the last setGame() or setScene() is on screen; false when its file could not be had. */
    get ready() {
      return ready;
    },
    get sceneName() {
      return which();
    },
    /** The scene the game was played in, whatever is chosen. */
    get playedScene() {
      return played();
    },
    /** The scenes to choose from on the rink of the game: none when it has only one. */
    get scenes() {
      return scenery && game ? scenery.scenes(game.rink) : [];
    },
    /** null: the one the game was played in. */
    setScene(next) {
      chosen = next;
      builtFor = "";
      if (game) build();
      return ready;
    },
    /**
     * { width, height }: pictures of this size in pixels, however large the element is, for a film of them. null: as before.
     * frame, optional: what a film for a phone or a square needs, see framing.js: { camera, free: { top, bottom, left, right }, safe, from, to }. Names stay whole then.
     * frame.show: { names, trail, ring, blur }, true or false, for this film only; set() is left alone.
     */
    film(size2, frame = null) {
      if (!size2 && !view.blur) finish.forget();
      filmed = size2;
      last = null;
      showing = size2 && frame && frame.show || null;
      framing = size2 && frame && game ? createFraming(game, { ...frame, aspect: size2.width / size2.height }) : null;
    },
    /** The names in the last picture of a film: [{ left, right, top, bottom }], 0 to 1. */
    get names() {
      return labels.boxes;
    },
    /** The graphics card has stopped: nothing is drawn any more. */
    get lost() {
      return renderer.getContext().isContextLost();
    },
    /** Whom the camera 'player' follows: a function that knows them, player => true. While they are not on the ice it follows the puck. */
    follow(is) {
      followed = is;
    },
    /** Where the puck is in the last picture, 0 to 1 from the left and from the top; null when it is not in it. */
    puckAt() {
      if (!puckThere) return null;
      onScreen.copy(puckPlace).project(cameras.camera);
      return Math.abs(onScreen.x) < 1 && Math.abs(onScreen.y) < 1 && onScreen.z < 1 ? { x: (onScreen.x + 1) / 2, y: (1 - onScreen.y) / 2 } : null;
    },
    setQuality(next) {
      quality = next;
      setLevel(next === null ? firstLevel(renderer) : next);
    },
    setGame(next) {
      const first = !game;
      game = next;
      cameras.setGame(game);
      sticks = sticksOf();
      bodies = game.tracks.filter((t) => t.kind === "body");
      pucks = game.tracks.filter((t) => t.kind === "puck");
      for (const p of pucks) p.held = null;
      contacts = createContacts(worldOf(game, stickParts));
      build();
      if (first) cameras.snap();
    },
    /** How many pixels at the bottom and at the top have buttons and a scoreboard on them: the cameras look at what is between. Not for films. */
    cover(bottom, top = 0) {
      covered = [bottom, top];
    },
    // ms: the moment of the game. since: real milliseconds since the last picture; 0 after a jump.
    draw(ms, since) {
      if (!game) return;
      const width = filmed ? filmed.width : parent.clientWidth, height = filmed ? filmed.height : parent.clientHeight, ratio = filmed ? 1 : Math.min(detail2.ratio, devicePixelRatio || 1);
      if (!width || !height) return;
      if (renderer.domElement.width !== Math.floor(width * ratio) || renderer.domElement.height !== Math.floor(height * ratio)) {
        renderer.setPixelRatio(ratio);
        renderer.setSize(width, height, false);
      }
      const jumped2 = last === null || Math.abs(ms - last) > 1500 || !since;
      const passed = jumped2 ? 0 : ms - last, count = (showing && showing.blur !== void 0 ? showing.blur : view.blur) && passed > 0 ? level <= 2 ? 3 : 5 : 1, open = count > 1 ? Math.min(passed, LONGEST) * SHUTTER : 0;
      last = ms;
      cameras.cover(...filmed ? [0, 0] : covered.map((pixels) => pixels / height));
      if (jumped2) cameras.snap();
      for (let i = 0, gone = 0; i < count; i++) {
        const back3 = open * (count - 1 - i) / count, until = passed ? 1 - back3 / passed : 1;
        renderer.shadowMap.autoUpdate = i === 0;
        moment(ms - back3, since * (until - gone), jumped2, width / height, ratio);
        gone = until;
        if (count > 1) finish.keep(i, count);
      }
      drawn = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
      if (count > 1) finish.blend();
      finish.brightness(view.brightness);
      if (since && !filmed) slow(since);
    },
    /** Takes the picture away and gives the graphics card everything back. */
    dispose() {
      game = null;
      finish.dispose();
      if (scenery) scenery.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    }
  };
  function moment(ms, since, jumped2, aspect, ratio) {
    clock2 += since;
    moves.clear();
    const shown = [];
    focus.set(0, 0, 0);
    for (const track2 of pucks) {
      const p = keep(track2);
      if (!present(track2, ms) || !contacts.place(track2, sticks, ms, p, moves)) continue;
      shown.push(track2);
      focus.x += p.position[0];
      focus.y += p.position[1];
      focus.z += p.position[2];
    }
    if (shown.length) focus.divideScalar(shown.length);
    else focus.copy(cameras.lastFocus || focus);
    puckThere = shown.length > 0;
    puckPlace.copy(focus);
    if (followed && cameras.name === "player") {
      const track2 = bodies.find((t) => t.player && present(t, ms) && followed(t.player));
      if (track2) {
        const p = keep(track2);
        poseAt(track2, ms, p);
        focus.fromArray(p.position);
      }
    }
    cameras.lastFocus = (cameras.lastFocus || new THREE15.Vector3()).copy(focus);
    const camera = cameras.update(focus, jumped2 ? 0 : Math.min(0.1, since / 1e3), aspect, puckPlace, ms);
    if (framing) framing.place(camera, ms);
    const zoom = Math.tan(camera.fov * Math.PI / 360) / 0.384;
    const held = /* @__PURE__ */ new Map();
    for (const track2 of sticks) {
      const p = keep(track2);
      if (!present(track2, ms) || !contacts.stickAt(track2, ms, p)) continue;
      const move = moves.get(track2);
      if (move) for (let i = 0; i < 3; i++) p.position[i] += move[i];
      held.set(track2.player && track2.player.id, p);
    }
    figures.begin();
    labels.begin();
    spots.begin();
    puck.begin();
    const softAt = (at) => {
      if (!detail2.shadow || theme.light.contact === void 0) return 1;
      const t = main.target.position, reach = main.shadow.camera.right - 1;
      return Math.abs(at[0] - t.x) < reach && Math.abs(at[2] - t.z) < reach ? theme.light.contact : 1;
    };
    const step = jumped2 ? 0 : Math.min(100, since);
    for (const track2 of bodies) {
      if (!present(track2, ms) || !track2.player) continue;
      const p = keep(track2);
      poseAt(track2, ms, p);
      const far = camera.position.distanceTo(spare3.fromArray(p.position)) * zoom;
      figures.player(track2, ms, p, held.get(track2.player.id), step, far < detail2.fine);
      if (showing ? showing.names : view.names) labels.show(track2.player, p.position, camera, zoom, framing, !!framing && framing.scores(track2.player, ms));
      spots.add(p.position[0], p.position[2], 0.62, 0.5, 2 * Math.atan2(p.rotation[1], p.rotation[3]), softAt(p.position) * 0.42 * Math.max(0, 1 - Math.max(0, p.position[1]) / 1.6));
      if (track2.player.goalie && (parts2.padLeft || parts2.pad)) for (const side of [-1, 1]) {
        const pad = padInRink(track2, ms, side, p), turn2 = 2 * Math.atan2(p.rotation[1], p.rotation[3]);
        const c = Math.cos(turn2), s = Math.sin(turn2), mid = -side * 0.42 * pad.down;
        spots.add(pad.p[0] + c * mid, pad.p[2] - s * mid, 0.26 + 0.32 * pad.down, 0.24, turn2, softAt(p.position) * 0.6);
      }
    }
    for (const track2 of shown) {
      const p = keep(track2);
      puck.show(p, ms, pathOf(track2, detail2.mirror > 0), camera, zoom, showing && { ...showing, tall: Math.max(1, 1 / aspect) }, cameras.name === "broadcast");
      spots.add(p.position[0], p.position[2], 0.25, 0.25, 0, softAt(p.position) * 0.75 * Math.max(0, 1 - (p.position[1] - 0.05) / 0.9));
    }
    figures.end();
    labels.end(jumped2, showing && puckThere ? puckBox(camera, aspect) : null);
    if (!showing && puckThere && cameras.name === "broadcast") labels.aside(puckPlace, camera);
    spots.end();
    puck.end();
    for (const mesh of puck.meshes) mesh.layers.enable(1);
    for (let i = 0; i < nets.length; i++) {
      let hit2 = null, after = null;
      for (const event of game.events) {
        if (event.type !== "goal" || ms < event.ms - 300 || ms > event.ms + 3e3) continue;
        const h = hitsOf(event);
        if (h && h.net.z === game.nets[i].z) {
          hit2 = h;
          after = ms - h.ms;
        }
      }
      nets[i].move(hit2, after);
    }
    if (detail2.shadow) {
      const half = cameras.name === "top" ? game.rink.halfLength + 2 : cameras.name === "broadcast" || framing && (framing.narrow || framing.plan) ? 25 : 17, s = main.shadow.camera, grid = half * 2 / detail2.shadow * 8;
      if (s.right !== half) {
        s.left = s.bottom = -half;
        s.right = s.top = half;
        s.near = 1;
        s.far = 90;
        s.updateProjectionMatrix();
      }
      main.target.position.set(Math.round(cameras.lastFocus.x * 0.6 / grid) * grid, 0, Math.round(focusZ() / grid) * grid);
    }
    main.position.copy(main.target.position).add(spare3.fromArray(theme.light.from));
    main.target.updateMatrixWorld();
    if (arena && arena.update) arena.update(clock2 / 1e3, ratio);
    if (ice) {
      if (mirror) mirror.render(scene, camera, ice.uniforms);
      ice.uniforms.mirrorPower.value = mirror ? theme.ice.mirror : 0;
    }
    if (scenery) scenery.clear(game.rink, camera.position, cameras.name === "broadcast" && puckThere ? puckPlace : null);
    renderer.render(scene, camera);
  }
  function puckBox(camera, aspect) {
    onScreen.copy(puckPlace).project(camera);
    const x = (onScreen.x + 1) / 2, y = (1 - onScreen.y) / 2, half = 0.03 * Math.min(1, aspect), wide = half / aspect, high = half;
    return { left: x - wide, right: x + wide, top: y - high, bottom: y + high };
  }
  function focusZ() {
    return cameras.lastFocus.z;
  }
}
var spare3 = new THREE15.Vector3();

// player/icons.js
var PATHS = {
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  play: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
  pause: '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>',
  prev: '<path d="M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z"/><path d="M3 20V4"/>',
  next: '<path d="M21 4v16"/><path d="M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z"/>',
  full: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  small: '<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>',
  panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
  settings: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  camera: '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  clip: '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
  highlights: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  goals: '<path d="M10 14.66v1.626a2 2 0 0 1-.976 1.696A5 5 0 0 0 7 21.978"/><path d="M14 14.66v1.626a2 2 0 0 0 .976 1.696A5 5 0 0 1 17 21.978"/><path d="M18 9h1.5a1 1 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6 9H4.5a1 1 0 0 1 0-5H6"/>'
};
var icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`;

// player/mp4.js
var text = (s) => [...s].map((c) => c.charCodeAt(0));
var u16 = (...v) => v.flatMap((x) => [x >> 8 & 255, x & 255]);
var u32 = (...v) => v.flatMap((x) => [x >>> 24, x >>> 16 & 255, x >>> 8 & 255, x & 255]);
var size = (part) => part.length;
function box2(name, ...parts2) {
  const out = new Uint8Array(8 + parts2.reduce((sum, p) => sum + size(p), 0));
  out.set([...u32(out.length), ...text(name)]);
  let at = 8;
  for (const p of parts2) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
var full = (name, version, flags, ...parts2) => box2(name, [version, ...u32(flags).slice(1)], ...parts2);
var MATRIX = u32(65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824);
var COLOURS = { primaries: { bt709: 1, bt470bg: 5, smpte170m: 6 }, transfer: { bt709: 1, smpte170m: 6, "iec61966-2-1": 13 }, matrix: { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6 } };
function runs(values) {
  const list = [];
  for (const v of values) {
    const last = list[list.length - 1];
    if (last && last[1] === v) last[0]++;
    else list.push([1, v]);
  }
  return list;
}
var sizeOf = (s) => s.size ?? s.data.length;
function mp4File({ width, height, fps, config, samples, media = samples.map((s) => s.data), colour = null }) {
  const SCALE = fps * 1e3, step = 1e3, length = samples.length * step, table = (list) => u32(list.length, ...list.flat());
  const late = samples.map((s, i) => Math.round((s.time - samples[0].time) * SCALE / 1e6) - i * step), first = Math.min(...late), shift = late.map((v) => v - first);
  const colr = colour && COLOURS.matrix[colour.matrix] !== void 0 ? [box2("colr", text("nclx"), u16(COLOURS.primaries[colour.primaries] || 2, COLOURS.transfer[colour.transfer] || 2, COLOURS.matrix[colour.matrix]), [colour.fullRange ? 128 : 0])] : [];
  const avc1 = box2("avc1", u32(0), u16(0, 1), u32(0, 0, 0, 0), u16(width, height), u32(4718592, 4718592, 0), u16(1), new Uint8Array(32), u16(24, 65535), box2("avcC", config), ...colr);
  const start = box2("ftyp", text("isom"), u32(512), text("isomiso2avc1mp41"));
  const build = (from) => box2(
    "moov",
    full("mvhd", 0, 0, u32(0, 0, SCALE, length, 65536), u16(256, 0), u32(0, 0), MATRIX, new Uint8Array(24), u32(2)),
    box2(
      "trak",
      full("tkhd", 0, 3, u32(0, 0, 1, 0, length, 0, 0), u16(0, 0, 0, 0), MATRIX, u32(width * 65536, height * 65536)),
      box2("edts", full("elst", 0, 0, u32(1, length, shift[0]), u16(1, 0))),
      box2(
        "mdia",
        full("mdhd", 0, 0, u32(0, 0, SCALE, length), u16(21956, 0)),
        full("hdlr", 0, 0, u32(0), text("vide"), u32(0, 0, 0), text("Video\0")),
        box2(
          "minf",
          full("vmhd", 0, 1, u16(0, 0, 0, 0)),
          box2("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
          box2(
            "stbl",
            full("stsd", 0, 0, u32(1), avc1),
            full("stts", 0, 0, table([[samples.length, step]])),
            ...shift.some((v) => v) ? [full("ctts", 0, 0, table(runs(shift)))] : [],
            full("stss", 0, 0, table(samples.flatMap((s, i) => s.key ? [[i + 1]] : []))),
            full("stsc", 0, 0, table([[1, samples.length, 1]])),
            full("stsz", 0, 0, u32(0), table(samples.map((s) => [sizeOf(s)]))),
            full("stco", 0, 0, table([[from]]))
          )
        )
      )
    )
  );
  const moov = build(start.length + build(0).length + 8), bytes2 = samples.reduce((sum, s) => sum + sizeOf(s), 0);
  return [start, moov, new Uint8Array([...u32(bytes2 + 8), ...text("mdat")]), ...media];
}

// player/webm.js
var bytes = (value, least = 1) => {
  const out = [];
  for (let v = value; v > 0 || out.length < least; v = Math.floor(v / 256)) out.unshift(v % 256);
  return out;
};
var text2 = (s) => [...s].map((c) => c.charCodeAt(0));
var float = (v) => [...new Uint8Array(new Float64Array([v]).buffer)].reverse();
var long = (n) => [1, ...bytes(n, 7)];
var el = (id, ...parts2) => {
  const body = parts2.flat();
  return [...bytes(id), ...long(body.length), ...body];
};
var PIECES = 1e3;
function webmFile({ width, height, fps, codec, samples, media }) {
  const at = (s) => Math.round(s.time / 1e3), length = samples.length * 1e3 / fps, clusters = [];
  for (const s of samples) {
    const last = clusters[clusters.length - 1];
    if (!last || s.key && at(s) - last.time >= PIECES || at(s) - last.time > 3e4) clusters.push({ time: at(s), key: s.key, list: [s] });
    else last.list.push(s);
  }
  for (const c of clusters) {
    c.head = el(231, bytes(c.time));
    c.size = c.head.length + c.list.reduce((sum, s) => sum + 1 + 8 + 4 + s.size, 0);
  }
  const head = el(440786851, el(17030, [1]), el(17143, [1]), el(17138, [4]), el(17139, [8]), el(17026, text2("webm")), el(17031, [4]), el(17029, [2]));
  const info = el(357149030, el(2807729, bytes(1e6)), el(17545, float(length)), el(19840, text2("rink viewer")), el(22337, text2("rink viewer")));
  const tracks = el(374648427, el(174, el(215, [1]), el(29637, [1]), el(156, [0]), el(131, [1]), el(134, text2(codec === "vp8" ? "V_VP8" : "V_VP9")), el(2352003, bytes(Math.round(1e9 / fps))), el(224, el(176, bytes(width)), el(186, bytes(height)))));
  const number = (n) => bytes(n, 8);
  const cues = (from) => {
    let place = from;
    return el(475249515, ...clusters.map((c) => {
      const cue = c.key ? el(187, el(179, bytes(c.time, 4)), el(183, el(247, [1]), el(241, number(place)))) : [];
      place += 12 + c.size;
      return cue;
    }));
  };
  const front = info.length + tracks.length, table = cues(front + cues(0).length), whole = front + table.length + clusters.reduce((sum, c) => sum + 12 + c.size, 0);
  const out = [new Uint8Array([...head, ...bytes(408125543), ...long(whole), ...info, ...tracks, ...table])], take = taker(media);
  for (const c of clusters) {
    out.push(new Uint8Array([...bytes(524531317), ...long(c.size), ...c.head]));
    for (const s of c.list) {
      const t = at(s) - c.time;
      out.push(new Uint8Array([163, ...long(4 + s.size), 129, t >> 8 & 255, t & 255, s.key ? 128 : 0]), ...take(s.size));
    }
  }
  return out;
}
function taker(media) {
  let i = 0, used = 0;
  return (n) => {
    const out = [];
    while (n > 0) {
      const piece = media[i], size2 = piece.size ?? piece.length, part = Math.min(n, size2 - used);
      if (part) out.push(piece instanceof Uint8Array ? piece.subarray(used, used + part) : piece.slice(used, used + part));
      n -= part;
      used += part;
      if (used >= size2) {
        i++;
        used = 0;
      }
    }
    return out;
  };
}

// player/clip.js
var LENGTH = { min: 5e3, max: 3e4 };
var SIZE2 = { width: 1280, height: 720 };
var ROOM2 = 0.8;
var PIECE = 16 * 1024 * 1024;
var rateFor = (ms, maxBytes) => Math.round(Math.min(9e6, maxBytes * 8 * ROOM2 / (ms / 1e3)));
function h264For({ width, height }, fps) {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16), level = blocks <= 8192 && blocks * fps <= 245760 ? "28" : blocks <= 8704 && blocks * fps <= 522240 ? "2a" : "33";
  return ["6400", "4d00", "42e0"].map((profile) => "avc1." + profile + level);
}
var tried = /* @__PURE__ */ new Map();
function works(config) {
  const key = [config.codec, config.width, config.height, config.framerate].join();
  if (!tried.has(key)) tried.set(key, (async () => {
    let encoder = null, given = 0, right = false;
    try {
      if (!(await VideoEncoder.isConfigSupported(config)).supported) return false;
      const canvas = document.createElement("canvas");
      canvas.width = config.width;
      canvas.height = config.height;
      canvas.getContext("2d").fillRect(0, 0, 9, 9);
      encoder = new VideoEncoder({ error() {
        right = false;
      }, output(chunk, meta) {
        given++;
        right = !config.avc || !!(meta && meta.decoderConfig && meta.decoderConfig.description);
      } });
      encoder.configure(config);
      const picture2 = new VideoFrame(canvas, { timestamp: 0 });
      encoder.encode(picture2, { keyFrame: true });
      picture2.close();
      let timer;
      await Promise.race([encoder.flush(), new Promise((_, no) => {
        timer = setTimeout(() => no(new Error("no answer")), 8e3);
      })]);
      clearTimeout(timer);
      return given === 1 && right;
    } catch {
      return false;
    } finally {
      if (encoder && encoder.state !== "closed") encoder.close();
    }
  })());
  return tried.get(key);
}
async function encodersFor({ width, height } = SIZE2, fps = 60, bitrate = 6e6, types = ["mp4"]) {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return [];
  const all = [...h264For({ width, height }, fps).map((codec) => ["mp4", codec, { avc: { format: "avc" } }]), ["webm", "vp09.00.41.08", {}], ["webm", "vp8", {}]], able = [];
  for (const [type, codec, more] of all) {
    if (!types.includes(type) || able.length) continue;
    const config = { codec, width, height, framerate: fps, bitrate, bitrateMode: "variable", latencyMode: "quality", ...more };
    if (await works(config)) able.push({ type, config });
  }
  return able;
}
var canClip = async (size2, fps, bitrate) => ((await encodersFor(size2, fps, bitrate))[0] || { config: null }).config;
var breath = () => new Promise((done) => {
  const c = new MessageChannel();
  c.port1.onmessage = () => {
    c.port1.close();
    done();
  };
  c.port2.postMessage(0);
});
var taken = (encoder) => new Promise((done) => {
  const end = () => {
    clearTimeout(timer);
    encoder.removeEventListener("dequeue", end);
    done();
  }, timer = setTimeout(end, 100);
  encoder.addEventListener("dequeue", end);
});
function moments(parts2, fps) {
  const list = [];
  parts2.forEach(({ from, to, speed = 1 }, part) => {
    for (let i = 0, n = Math.round((to - from) / speed / 1e3 * fps); i < n; i++) list.push({ ms: from + i * 1e3 / fps * speed, part, first: !i });
  });
  return list;
}
async function encode({ viewer, canvas, ctx, list, parts: parts2, config, fps, begin, draw, signal, progress }) {
  const { width, height } = config, samples = [], pieces = [];
  let failed = null, decoder = null, poster = null, pile = [], heavy = 0;
  const encoder = new VideoEncoder({
    error: (error) => {
      failed = failed || error;
    },
    output(chunk, meta) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ size: data.length, key: chunk.type === "key", time: chunk.timestamp });
      pile.push(data);
      heavy += data.length;
      if (heavy > PIECE) {
        pieces.push(new Blob(pile));
        pile = [];
        heavy = 0;
      }
      if (meta && meta.decoderConfig && !decoder) decoder = meta.decoderConfig;
    }
  });
  try {
    encoder.configure(config);
    for (let i = 0; i < list.length; i++) {
      if (signal && signal.aborted) throw new DOMException("Stopped", "AbortError");
      if (failed) throw failed;
      const { ms, part, first } = list[i];
      if (first) begin(parts2[part]);
      viewer.draw(ms, first ? 0 : 1e3 / fps);
      if (viewer.lost) throw new Error("The graphics card stopped.");
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(viewer.canvas, 0, 0, width, height);
      draw(ctx, ms, parts2[part]);
      const picture2 = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(picture2, { keyFrame: first || i % (fps * 2) === 0 });
      picture2.close();
      if (i === Math.floor(list.length / 2)) poster = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.82));
      progress((i + 1) / list.length, i + 1, list.length);
      await breath();
      while (encoder.encodeQueueSize > 6 && !failed) await taken(encoder);
    }
    await encoder.flush();
    if (failed) throw failed;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  if (samples.length !== list.length) throw new Error(`The encoder gave ${samples.length} of ${list.length} pictures.`);
  return { samples, media: [...pieces, ...pile], decoder: decoder || {}, poster };
}
async function makeFilm({ viewer, parts: parts2, size: size2 = SIZE2, fps = 60, bitrate = 6e6, types = ["mp4"], maxBytes = Infinity, begin = () => {
}, draw, signal, progress = () => {
} }) {
  const { width, height } = size2, list = moments(parts2, fps), canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  let able = await encodersFor(size2, fps, bitrate, types), smaller = false;
  if (!able.length) throw Object.assign(new Error("This browser cannot make films."), { name: "NotSupportedError" });
  let lock = null;
  try {
    lock = await navigator.wakeLock.request("screen");
  } catch {
  }
  viewer.film(size2);
  try {
    while (able.length) {
      const { type, config } = able[0];
      let made2;
      try {
        made2 = await encode({ viewer, canvas, ctx, list, parts: parts2, config: { ...config, bitrate }, fps, begin, draw, signal, progress });
      } catch (error) {
        if (error.name === "AbortError" || viewer.lost) throw error;
        tried.set([config.codec, width, height, fps].join(), Promise.resolve(false));
        able = await encodersFor(size2, fps, bitrate, types);
        if (!able.length) throw error;
        console.warn("[film]", config.codec, error);
        continue;
      }
      const { samples, media, decoder, poster } = made2;
      const file = type === "webm" ? webmFile({ width, height, fps, codec: config.codec, samples, media }) : mp4File({ width, height, fps, config: new Uint8Array(decoder.description.buffer || decoder.description, decoder.description.byteOffset || 0, decoder.description.byteLength), samples, media, colour: decoder.colorSpace });
      const video = new Blob(file, { type: "video/" + type });
      if (video.size <= maxBytes) return { video, poster, type, codec: config.codec, width, height, fps, seconds: list.length / fps, pictures: list.length };
      if (smaller) throw new Error("The film got too large.");
      smaller = true;
      bitrate = Math.round(bitrate * maxBytes / video.size * 0.7);
    }
  } finally {
    viewer.film(null);
    if (lock) lock.release().catch(() => {
    });
  }
}
var makeClip = ({ from, to, maxBytes = 25 * 1024 * 1024, ...what }) => makeFilm({ ...what, parts: [{ from, to }], bitrate: rateFor(to - from, maxBytes), maxBytes });

// player/store.js
function createStore(name) {
  let kept = {};
  try {
    kept = JSON.parse(localStorage.getItem(name)) || {};
  } catch {
  }
  return {
    get: (key, otherwise) => Object.hasOwn(kept, key) ? kept[key] : otherwise,
    set(key, value) {
      kept[key] = value;
      try {
        localStorage.setItem(name, JSON.stringify(kept));
      } catch {
      }
    }
  };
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

// player/panel.js
var MARKS = { ...SHAPES, hit: { path: "M-5,-5L5,5M5,-5L-5,5", fill: "none", stroke: "ink", estimate: true } };
var KINDS = ["goal", "save", "shot", "hit"];
var LEAD = { goal: 6e3, save: 3e3, shot: 3e3, hit: 3e3 };
var other = (team) => team === "blue" ? "red" : "blue";
function eventsOf({ shots, hits = [] }) {
  const list = shots.map((s) => {
    const kind2 = s.result === "goal" ? "goal" : s.result === "saved" ? "save" : "shot", same = { kind: kind2, mark: s.result, start: s.ms, ms: s.endMs, period: s.period, overtime: s.overtime, clock: s.clock, speed: s.speed, estimated: s.estimated };
    return kind2 === "save" ? { ...same, team: other(s.team), name: s.by ? s.by.name : "", from: s.name } : { ...same, team: s.team, name: s.name, by: s.by ? s.by.name : "", assists: s.assists || [], score: s.score };
  });
  for (const h of hits) list.push({ kind: "hit", mark: "hit", start: h.ms, ms: h.ms, period: h.period, overtime: h.overtime, clock: h.clock, speed: h.speed, team: h.team, name: h.name, on: h.on ? h.on.name : "" });
  return list.sort((a, b) => a.ms - b.ms);
}
var startOf = (event) => Math.max(0, Math.min(event.start, event.ms) - LEAD[event.kind]);
function lineUps(result) {
  const teams = { blue: [], red: [] };
  for (const { team, name, number, goalie } of result.players) if (teams[team]) teams[team].push({ team, name, number, goalie, goals: 0, assists: 0, shots: 0, saves: 0, hits: 0 });
  const of = (team, name) => name && (teams[team] || []).find((p) => p.name === name) || {};
  for (const s of result.shots) {
    const p = of(s.team, s.name);
    if (s.onTarget) p.shots++;
    if (s.result === "goal") {
      p.goals++;
      for (const name of s.assists || []) of(s.team, name).assists++;
    }
    if (s.result === "saved" && s.by) of(other(s.team), s.by.name).saves++;
  }
  for (const h of result.hits || []) of(h.team, h.name).hits++;
  for (const list of Object.values(teams)) list.sort((a, b) => b.goalie - a.goalie || b.goals + b.assists - a.goals - a.assists || b.goals - a.goals || (a.number ?? 99) - (b.number ?? 99));
  return teams;
}
var detail = (e, texts) => e.kind === "goal" ? e.assists && e.assists.length ? texts.assists(e.assists) : texts.noAssist : e.kind === "save" ? e.from ? texts.shotBy(e.from) : "" : e.kind === "hit" ? `${texts.hitOn(e.on)} · ${texts.estimate}` : e.mark === "blocked" ? texts.blocked(e.by) : texts[e.mark];
var mark = (key, team = "") => {
  const { path, fill, stroke, estimate } = MARKS[key], color = (name) => name === "team" ? "var(--team)" : name === "none" ? "none" : `var(--${name === "goal" ? "accent" : name})`;
  return `<svg class="rv-mark ${team}" viewBox="-10 -10 20 20" aria-hidden="true"><path d="${path}" style="fill:${color(fill)};stroke:${stroke ? color(stroke) : "none"};stroke-width:2${estimate ? ";stroke-dasharray:3 2" : ""}"/></svg>`;
};
function createPanel({ element, texts, go, follow, signal }) {
  let game = null, result = null, events = [], shown = [], rows = [], now = -2, tab = "events", person = null, drawn = "";
  const off = /* @__PURE__ */ new Set(), id = "rv" + Math.random().toString(36).slice(2, 8);
  element.innerHTML = `<header class="rv-tabs"><div role="tablist" aria-label="${esc(texts.panel)}">${["events", "teams", "chat"].map((name2) => `<button type="button" role="tab" id="${id}-${name2}" data-tab="${name2}" aria-controls="${id}"${name2 === "chat" ? " hidden" : ""}>${esc(texts.tabs[name2])}</button>`).join("")}</div>
    <button class="rv-button" type="button" data-do="panel" aria-label="${esc(texts.closePanel)}" title="${esc(texts.closePanel)}">${icon("close")}</button></header>
    <div class="rv-kinds" role="group" aria-label="${esc(texts.show)}"></div><div class="rv-list" id="${id}" role="tabpanel" tabindex="-1"></div>`;
  const list = element.querySelector(".rv-list"), kinds = element.querySelector(".rv-kinds"), tabs = [...element.querySelectorAll("[data-tab]")];
  const name = (team) => (game.teams[team] || {}).name || team, seconds = (s) => s == null ? "" : Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
  const isTheirs = (e) => !person || [e.name, e.from, e.by, e.on, ...e.assists || []].includes(person.name) && (e.name !== person.name || e.team === person.team);
  function drawEvents() {
    const count = Object.fromEntries(KINDS.map((k) => [k, 0]));
    for (const e of events) if (isTheirs(e)) count[e.kind]++;
    kinds.innerHTML = KINDS.map((k) => `<button type="button" data-kind="${k}" aria-pressed="${!off.has(k)}"${count[k] ? "" : " disabled"}>${mark(k === "save" ? "saved" : k === "shot" ? "wide" : k)}${esc(texts.kinds[k])} <b>${count[k]}</b></button>`).join("") + (person ? `<button type="button" data-everybody class="rv-person ${person.team}">${esc(person.name)}${icon("close")}<span class="rv-hear">${esc(texts.everybody)}</span></button><button type="button" data-follow class="rv-follow">${icon("camera")}${esc(texts.followPlayer(person.name))}</button>` : "");
    shown = events.filter((e) => !off.has(e.kind) && isTheirs(e));
    let part = null, html = "";
    for (const [i, e] of shown.entries()) {
      const key = e.period + (e.overtime ? "o" : "");
      if (key !== part) {
        html += `${part === null ? "" : "</ol>"}<h3>${esc(texts.periodName(e.period, e.overtime))}</h3><ol>`;
        part = key;
      }
      html += `<li><button type="button" class="rv-event ${e.team} ${e.kind}" data-event="${i}">${mark(e.mark)}<time>${seconds(e.clock)}</time>
        <span><b>${esc(e.name || (e.kind === "goal" ? texts.noScorer : texts.unknown))}</b><small>${esc(detail(e, texts))}</small></span>
        <i>${e.kind === "goal" && e.score ? `<b class="rv-tally">${e.score.blue}:${e.score.red}</b>` : ""}${e.speed ? esc(texts.speedOf(e.speed)) : ""}</i></button></li>`;
    }
    list.innerHTML = html ? html + "</ol>" : `<p class="rv-empty">${esc(events.length ? texts.noneChosen : texts.nothing)}</p>`;
    rows = [...list.querySelectorAll("[data-event]")];
    now = -2;
  }
  function drawTeams() {
    kinds.innerHTML = "";
    const COLUMNS = ["goals", "assists", "shots", "saves", "hits"], teams = lineUps(result);
    list.innerHTML = ["blue", "red"].map((team) => `<table class="rv-team ${team}"><caption>${esc(name(team))}</caption><thead><tr><th scope="col"><span class="rv-hear">${esc(texts.player)}</span></th>${COLUMNS.map((c) => `<th scope="col"><abbr title="${esc(texts.columns[c][1])}">${esc(texts.columns[c][0])}</abbr></th>`).join("")}</tr></thead><tbody>
      ${teams[team].map((p) => `<tr><th scope="row"><button type="button" data-person="${esc(p.name)}" data-team="${team}" title="${esc(texts.theirs(p.name))}"><i>${p.number ?? ""}</i><span>${esc(p.name)}</span>${p.goalie ? `<em>${esc(texts.goalie)}</em>` : ""}</button></th>${COLUMNS.map((c) => `<td${p[c] ? "" : ' class="none"'}>${c === "saves" && !p.goalie && !p.saves ? "" : p[c]}</td>`).join("")}</tr>`).join("")}</tbody></table>`).join("") + `<p class="rv-empty">${esc(texts.counted)}</p>`;
    rows = [];
  }
  let said = null, staff = null, problem = "";
  function drawChat2() {
    kinds.innerHTML = staff ? `<button type="button" data-hide="all" data-hidden="${!!staff.hidden}">${esc(staff.hidden ? texts.unhideAll : texts.hideAll)}</button>` : "";
    shown = said || [];
    let part = null, html = "", i = 0, at = 0;
    for (const m of shown) {
      while (at + 1 < game.states.length && game.states[at + 1].ms <= m.ms) at++;
      const s = game.states[at] || {}, key = s.warmup || s.period == null ? "" : s.period + (s.overtime ? "o" : "");
      if (key !== part) {
        html += `${part === null ? "" : "</ol>"}<h3>${esc(key ? texts.periodName(s.period, s.overtime) : texts.beforeGame)}</h3><ol>`;
        part = key;
      }
      html += `<li class="rv-line-said"><button type="button" class="rv-said ${m.team}${m.hidden ? " off" : ""}" data-said="${i}"><time>${seconds(s.clock)}</time><span><b>${esc(m.name || texts.somebody)}</b> ${esc(m.text)}</span></button>${staff ? `<button type="button" class="rv-hide" data-hide="${m.n}" data-hidden="${!!m.hidden}">${esc(m.hidden ? texts.unhide : texts.hide)}</button>` : ""}</li>`;
      i++;
    }
    list.innerHTML = (problem || staff && staff.hidden ? `<p class="rv-empty" role="status">${esc(problem || texts.allHidden)}</p>` : "") + (html ? html + "</ol>" : `<p class="rv-empty">${esc(texts.noChat)}</p>`);
    rows = [...list.querySelectorAll("[data-said]")];
    now = -2;
  }
  function draw() {
    const top = list.scrollTop, had = document.activeElement && element.contains(document.activeElement) ? document.activeElement.dataset : null;
    for (const t of tabs) {
      t.setAttribute("aria-selected", String(t.dataset.tab === tab));
      t.tabIndex = t.dataset.tab === tab ? 0 : -1;
    }
    list.setAttribute("aria-labelledby", `${id}-${tab}`);
    if (tab === "chat" && game) {
      drawChat2();
      list.scrollTop = top;
      if (had && had.hide !== void 0) {
        const same = element.querySelector(`[data-hide="${CSS.escape(had.hide)}"]`);
        if (same) same.focus({ preventScroll: true });
      }
      return;
    }
    if (!result) {
      kinds.innerHTML = "";
      list.innerHTML = `<p class="rv-empty">${esc(result === null ? texts.working : texts.failed)}</p>`;
      return;
    }
    if (tab === "events") drawEvents();
    else drawTeams();
    list.scrollTop = top;
    for (const key of ["kind", "event", "person"]) if (had && had[key] !== void 0) {
      const same = element.querySelector(`[data-${key}="${CSS.escape(had[key])}"]`);
      if (same) same.focus({ preventScroll: true });
    }
  }
  const choose = (next) => {
    tab = next;
    list.scrollTop = 0;
    draw();
    list.scrollTop = 0;
  };
  element.addEventListener("click", (event) => {
    const b = event.target.closest("button");
    if (!b) return;
    const { kind: kind2, event: at, person: who, team } = b.dataset;
    if (b.dataset.tab) choose(b.dataset.tab);
    else if (kind2) {
      if (off.has(kind2)) off.delete(kind2);
      else off.add(kind2);
      draw();
    } else if (at !== void 0) go(startOf(shown[at]), shown[at]);
    else if (b.dataset.said !== void 0) go(Math.max(0, shown[b.dataset.said].ms - 1500));
    else if (b.dataset.hide !== void 0 && staff) staff.set(b.dataset.hide === "all" ? null : Number(b.dataset.hide), b.dataset.hidden !== "true").catch(() => {
      problem = texts.notDone;
      draw();
    });
    else if (who !== void 0) {
      person = { name: who, team };
      choose("events");
      tabs[0].focus({ preventScroll: true });
    } else if ("follow" in b.dataset) follow(person);
    else if ("everybody" in b.dataset) {
      person = null;
      draw();
      tabs[0].focus({ preventScroll: true });
    }
  }, { signal });
  element.querySelector("[role=tablist]").addEventListener("keydown", (event) => {
    if (!/^Arrow(Left|Right)$/.test(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const open = tabs.filter((t) => !t.hidden), next = open.findIndex((t) => t.dataset.tab === tab) + (event.key === "ArrowRight" ? 1 : -1);
    choose(open[(next + open.length) % open.length].dataset.tab);
    tabs.find((t) => t.dataset.tab === tab).focus();
  }, { signal });
  draw();
  return {
    /** result: what analyse() returned; undefined when it could not be had. */
    show(nextGame, next) {
      game = nextGame || game;
      const key = next ? JSON.stringify([next.shots.length, next.hits, next.shots.slice(-3), next.players.length, game.teams]) : String(next);
      if (key === drawn) return;
      drawn = key;
      result = next;
      events = next ? eventsOf(next) : [];
      draw();
    },
    /** list: null when the recording has no chat, then there is no tab for it. */
    chat(next, moderate) {
      said = next;
      staff = moderate;
      problem = "";
      const without = !next || !next.length && !moderate, t = tabs.find((t2) => t2.dataset.tab === "chat");
      t.hidden = without;
      if (tab === "chat") {
        if (without) choose("events");
        else draw();
      }
    },
    /** The event the picture has just come past is marked, and kept in sight while nobody is using the list. */
    at(ms) {
      if (!rows.length) return;
      let low = -1, high = shown.length - 1;
      while (low < high) {
        const m = low + high + 1 >> 1;
        if (shown[m].ms <= ms) low = m;
        else high = m - 1;
      }
      if (low === now) return;
      if (rows[now]) rows[now].removeAttribute("aria-current");
      now = low;
      if (!rows[now]) return;
      rows[now].setAttribute("aria-current", "true");
      if (element.matches(":hover") || element.contains(document.activeElement)) return;
      const row = rows[now].getBoundingClientRect(), box3 = list.getBoundingClientRect();
      if (row.top < box3.top + 40 || row.bottom > box3.bottom) list.scrollTop += row.top - box3.top - box3.height / 2;
    }
  };
}

// player/timeline.js
var EDGE = 8;
var NEAR2 = { mouse: 7, touch: 14 };
function nearest(events, x, xOf, reach) {
  let best = null, least = reach;
  for (const e of events) {
    const far = Math.abs(xOf(e) - x) - (e.kind === "goal" ? 2 : 0);
    if (far <= least) {
      least = far;
      best = e;
    }
  }
  return best;
}
function createTimeline({ element, seek, texts, go, signal }) {
  let duration = 1, span = 1, events = [], drawn = "", leaving = 0, periods = [], cut2 = "";
  const bars = element.querySelector(".rv-periods"), marks = element.querySelector(".rv-marks"), tip = element.querySelector(".rv-tip");
  const width = () => seek.getBoundingClientRect().width - EDGE * 2, xOf = (event) => EDGE + event.ms / span * width();
  const at = (pointer) => {
    const box3 = seek.getBoundingClientRect(), x = pointer.clientX - box3.left;
    return { x, ms: Math.min(1, Math.max(0, (x - EDGE) / width())) * span, event: nearest(events, x, xOf, pointer.pointerType === "touch" ? NEAR2.touch : NEAR2.mouse) };
  };
  function hide() {
    clearTimeout(leaving);
    tip.hidden = true;
    for (const m of marks.querySelectorAll(".on")) m.classList.remove("on");
  }
  function show(pointer) {
    clearTimeout(leaving);
    const { x, ms, event } = at(pointer), part = periods.find((p) => ms >= p.from && ms < p.to) || (periods.length && ms >= periods[periods.length - 1].to && periods[periods.length - 1].to >= duration ? periods[periods.length - 1] : null), key = event ? "e" + events.indexOf(event) : clock(ms) + (part ? texts.section(part) : "");
    if (tip.dataset.key !== key || tip.hidden) {
      hide();
      tip.dataset.key = key;
      tip.hidden = false;
      tip.className = "rv-tip" + (event ? ` ${event.team} full` : "");
      if (event) {
        marks.children[events.indexOf(event)].classList.add("on");
        const time = [texts.period(event.period, event.overtime), event.clock == null ? "" : clock(event.clock * 1e3)].filter(Boolean).join(" "), more = detail(event, texts);
        tip.innerHTML = `<b>${esc(event.kind === "goal" ? texts.goalMark : texts.saveMark)}${event.score ? ` ${event.score.blue}:${event.score.red}` : ""}</b><strong>${esc(event.name || (event.kind === "goal" ? texts.noScorer : texts.unknown))}</strong>
          ${more ? `<span>${esc(more)}</span>` : ""}<small>${esc([time, event.speed ? texts.speedOf(event.speed) : ""].filter(Boolean).join(" · "))}</small>`;
      } else if (part) tip.innerHTML = `<span><b class="${part.overtime ? "overtime" : "period"}">${esc(texts.section(part))}</b> ${clock(ms)}</span>`;
      else tip.textContent = clock(ms);
    }
    const half = tip.offsetWidth / 2, whole = seek.getBoundingClientRect().width;
    tip.style.left = Math.min(Math.max(event ? xOf(event) : x, half), Math.max(half, whole - half)) + "px";
  }
  seek.addEventListener("pointermove", show, { signal });
  seek.addEventListener("pointerdown", show, { signal });
  seek.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "touch") hide();
  }, { signal });
  for (const name of ["pointerup", "pointercancel"]) seek.addEventListener(name, (event) => {
    if (event.pointerType === "touch") {
      clearTimeout(leaving);
      leaving = setTimeout(hide, 1800);
    }
  }, { signal });
  signal.addEventListener("abort", () => clearTimeout(leaving));
  let from = null;
  const meant = (event) => {
    const { event: found } = at(event);
    if (found && from !== null && Math.abs(event.clientX - from) < 5) go(startOf(found), true, found);
    from = null;
  };
  seek.addEventListener("pointerdown", (event) => {
    from = event.button ? null : event.clientX;
  }, { signal });
  seek.addEventListener("pointerup", (event) => {
    if (event.pointerType === "touch") meant(event);
  }, { signal });
  seek.addEventListener("click", meant, { signal });
  return {
    /** ms: where the picture is. end: what the end of the line stands for; in a live game that is before the end of what was recorded. */
    at(ms, end) {
      span = Math.max(1, end);
      const part = (duration / span).toFixed(5);
      if (element.style.getPropertyValue("--long-part") !== part) element.style.setProperty("--long-part", part);
      for (const [name, value] of [["--at", ms / span * 100], ["--gone", ms / duration * 100], ["--long", duration / span * 100]]) {
        const text3 = value.toFixed(2) + "%";
        if (element.style.getPropertyValue(name) !== text3) element.style.setProperty(name, text3);
      }
    },
    /** list: events as eventsOf() makes them. played: the periods, [{ from, to, period, overtime }]; without them the line is one piece. */
    show(list, length, played = []) {
      duration = span = Math.max(1, length);
      periods = played || [];
      const said = duration + JSON.stringify(periods);
      if (said !== cut2) {
        cut2 = said;
        const parts2 = [], add = (from2, to, part) => {
          if (to > from2) parts2.push(`<i class="${part ? part.overtime ? "overtime" : "period" : "none"}" style="left:${(from2 / duration * 100).toFixed(3)}%;width:${((to - from2) / duration * 100).toFixed(3)}%">${part ? `<b>${esc(texts.section(part))}</b>` : ""}</i>`);
        };
        let at2 = 0;
        for (const p of periods) {
          add(at2, p.from, null);
          add(p.from, p.to, p);
          at2 = p.to;
        }
        add(at2, duration, null);
        bars.innerHTML = periods.length ? `<div>${parts2.join("")}</div><div class="gone">${parts2.join("")}</div>` : "";
        bars.hidden = !periods.length;
        element.classList.toggle("parts", periods.length > 0);
      }
      events = list.filter((e) => e.kind === "goal" || e.kind === "save");
      const key = duration + JSON.stringify(events.map((e) => [e.ms, e.kind, e.team, e.name]));
      if (key === drawn) return;
      drawn = key;
      hide();
      marks.innerHTML = events.map((e) => `<i class="${e.kind} ${e.team === "blue" ? "blue" : "red"}" style="left:${(e.ms / duration * 100).toFixed(3)}%">${e.kind === "goal" ? `<svg viewBox="-10 -10 20 20" aria-hidden="true"><path class="edge" d="${SHAPES.goal.path}"/><path d="${SHAPES.goal.path}"/></svg>` : ""}</i>`).join("");
    }
  };
}

// player/settings.js
var BRIGHT = { min: 0.6, max: 1.4, step: 0.05 };
var CHECKS = ["names", "chat", "shotSpeed", "goalReplay", "blur", "skip"];
var QUALITIES = [null, 0, 1, 2, 3, 4];
function readSettings(store) {
  const brightness = Number(store.get("brightness", 1)), quality = store.get("quality", null), yes = (key, otherwise) => {
    const v = store.get(key, otherwise);
    return typeof v === "boolean" ? v : otherwise;
  };
  return {
    scenery: null,
    quality: QUALITIES.includes(quality) ? quality : null,
    brightness: brightness >= BRIGHT.min && brightness <= BRIGHT.max ? brightness : 1,
    names: yes("names", true),
    chat: yes("chat", true),
    shotSpeed: yes("shotSpeed", true),
    goalReplay: yes("goalReplay", true),
    blur: yes("blur", false),
    skip: yes("skip", true)
  };
}
function createSettings({ element, store, texts, theme, signal }) {
  const values = readSettings(store), scenes = theme.scenes ? theme.scenes.names : {};
  let viewer = null;
  const choice = (key, options) => `<label class="rv-choice" data-row="${key}"><span>${esc(texts.settingNames[key])}</span><select data-setting="${key}">${options.map(([value, name]) => `<option value="${value}">${esc(name)}</option>`).join("")}</select></label>`;
  const check = (key) => `<label class="rv-choice"><span>${esc(texts.settingNames[key])}${texts.settingNotes[key] ? `<small>${esc(texts.settingNotes[key])}</small>` : ""}</span><input type="checkbox" data-setting="${key}"></label>`;
  element.innerHTML = choice("scenery", [["played", texts.automatic("")], ...Object.entries(scenes)]) + choice("quality", QUALITIES.map((q) => [q === null ? "auto" : q, q === null ? texts.automatic("") : texts.qualities[q]])) + `<label class="rv-choice rv-bright"><span>${esc(texts.settingNames.brightness)} <output></output></span><input class="rv-range" type="range" data-setting="brightness" min="${BRIGHT.min}" max="${BRIGHT.max}" step="${BRIGHT.step}"></label>` + CHECKS.map(check).join("") + `<button type="button" class="rv-reset">${esc(texts.reset)}</button>`;
  const input = (key) => element.querySelector(`[data-setting="${key}"]`), output = element.querySelector("output");
  function show() {
    for (const key of CHECKS) input(key).checked = values[key];
    input("scenery").value = values.scenery || "played";
    input("quality").value = values.quality === null ? "auto" : values.quality;
    input("brightness").value = values.brightness;
    output.textContent = Math.round(values.brightness * 100) + " %";
    element.querySelector("[data-row=scenery]").hidden = !viewer || !viewer.scenes.length;
    input("scenery").options[0].textContent = texts.automatic(viewer ? scenes[viewer.playedScene] || "" : "");
    input("quality").options[0].textContent = texts.automatic(viewer && values.quality === null ? texts.qualities[viewer.level] : "");
  }
  function apply(key) {
    if (!viewer) return;
    if (key === "scenery") viewer.setScene(values.scenery).then(show);
    else if (key === "quality") viewer.setQuality(values.quality);
    else viewer.set({ [key]: values[key] });
  }
  element.addEventListener("input", (event) => {
    const { setting: key } = event.target.dataset;
    if (!key) return;
    const t = event.target;
    values[key] = t.type === "checkbox" ? t.checked : key === "scenery" ? t.value === "played" ? null : t.value : key === "quality" ? t.value === "auto" ? null : Number(t.value) : key === "brightness" ? Math.round(t.value * 100) / 100 : t.value;
    if (key !== "scenery") store.set(key, values[key]);
    apply(key);
    show();
  }, { signal });
  element.querySelector(".rv-reset").addEventListener("click", () => {
    Object.assign(values, readSettings({ get: (key, otherwise) => otherwise }));
    for (const key of Object.keys(values)) {
      if (key !== "scenery") store.set(key, values[key]);
      apply(key);
    }
    show();
  }, { signal });
  show();
  return {
    values,
    show,
    use(made2) {
      viewer = made2;
      viewer.set(values);
      show();
      viewer.ready.then(show);
    }
  };
}

// player/scoreboard.js
function plainScoreboard(theme) {
  const font = theme.ui && theme.ui.font || theme.font, colors = { blue: theme.teams.blue.mark || theme.teams.blue.color, red: theme.teams.red.mark || theme.teams.red.color };
  const texts = { period: (period, overtime) => overtime ? "OT" : "P" + Math.max(1, period), ...theme.texts };
  const W = 420, H = 40, NAME = 120, SCORE = 50;
  const write = (ctx, text3, x, y, size2, room, weight = 700) => {
    ctx.font = `${weight} ${size2}px ${font}`;
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text3, x, y, room);
  };
  return {
    width: W,
    height: H,
    solid: H,
    ready: Promise.resolve(),
    draw(ctx, { state, teams }) {
      ctx.fillStyle = "rgba(16,18,22,.86)";
      ctx.fillRect(0, 0, W, H);
      for (const [team, x, score] of [["blue", 0, NAME + SCORE / 2], ["red", W - NAME, W - NAME - SCORE / 2]]) {
        const own2 = teams && teams[team];
        ctx.fillStyle = own2 && own2.color || colors[team];
        ctx.fillRect(x, 0, NAME, H);
        write(ctx, own2 && own2.name || theme.teams[team].name, x + NAME / 2, H / 2 + 1, 15, NAME - 16);
        write(ctx, String(state.score[team]), score, H / 2 + 1, 24, SCORE - 8, 900);
      }
      const left = state.clock;
      write(ctx, texts.period(state.period, state.overtime), W / 2, 11, 10, 70);
      if (left != null) write(ctx, Math.floor(left / 60) + ":" + String(Math.floor(left % 60)).padStart(2, "0"), W / 2, 26, 15, 70);
    }
  };
}

// player/chat.js
var SHOWN = { lines: 5, ms: 9e3, fade: 1500, letters: 90 };
function short(text3, most = SHOWN.letters) {
  const letters = [...text3];
  if (letters.length <= most) return text3;
  const cut2 = letters.slice(0, most - 1).join(""), space = cut2.lastIndexOf(" ");
  return (space > most * 0.6 ? cut2.slice(0, space) : cut2) + "…";
}
function linesAt(list, ms) {
  let end = 0, high = list.length;
  while (end < high) {
    const m = end + high >> 1;
    if (list[m].ms <= ms) end = m + 1;
    else high = m;
  }
  const lines = [];
  for (let i = end - 1; i >= 0 && lines.length < SHOWN.lines && ms - list[i].ms < SHOWN.ms; i--) if (!list[i].hidden) lines.unshift({ message: list[i], power: Math.min(1, (SHOWN.ms - (ms - list[i].ms)) / SHOWN.fade) });
  return lines;
}
function drawChat(ctx, list, ms, { x, bottom, width, font, colours }) {
  const SIZE3 = 19, LINE = 26;
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  for (const { message, power } of linesAt(list, ms).reverse()) {
    const name = short(message.name, 24) + " ", rows = [[]];
    ctx.font = `700 ${SIZE3}px ${font}`;
    let used = ctx.measureText(name).width;
    const first = used;
    ctx.font = `500 ${SIZE3}px ${font}`;
    for (const word of short(message.text).split(" ")) {
      const w = ctx.measureText(word + " ").width;
      if (used + w > width && rows[rows.length - 1].length) {
        rows.push([]);
        used = 0;
      }
      rows[rows.length - 1].push(word);
      used += w;
    }
    const texts = rows.map((r) => r.join(" ")), wide = Math.min(width, Math.max(...texts.map((t, i) => ctx.measureText(t).width + (i ? 0 : first)))), high = rows.length * LINE + 6;
    bottom -= high;
    ctx.globalAlpha = power * 0.72;
    ctx.fillStyle = colours.back;
    ctx.fillRect(x, bottom, wide + 20, high);
    ctx.globalAlpha = power;
    ctx.fillStyle = colours.text;
    texts.forEach((t, i) => ctx.fillText(t, x + 10 + (i ? 0 : first), bottom + 3 + LINE * (i + 0.5), width));
    ctx.font = `700 ${SIZE3}px ${font}`;
    ctx.fillStyle = colours[message.team] || colours.name;
    ctx.fillText(name, x + 10, bottom + 3 + LINE / 2);
    bottom -= 4;
  }
  ctx.restore();
}
function createChat({ element }) {
  const rows = /* @__PURE__ */ new Map();
  let list = [];
  return {
    get list() {
      return list;
    },
    show(next) {
      list = next;
      for (const row of rows.values()) row.remove();
      rows.clear();
    },
    at(ms) {
      const lines = linesAt(list, ms), there = new Set(lines.map((l) => l.message));
      for (const [message, row] of rows) if (!there.has(message)) {
        row.remove();
        rows.delete(message);
      }
      lines.forEach(({ message, power }, i) => {
        let row = rows.get(message);
        if (!row) {
          row = document.createElement("p");
          const name = document.createElement("b");
          name.className = message.team;
          name.textContent = short(message.name, 24);
          row.append(name, " " + short(message.text));
          rows.set(message, row);
        }
        if (element.children[i] !== row) element.insertBefore(row, element.children[i] || null);
        const shown = power.toFixed(2);
        if (row.shown !== shown) {
          row.shown = shown;
          row.style.opacity = shown;
        }
      });
    }
  };
}

// player/clip-box.js
var WINDOW = 4e4;
var STEP5 = 500;
var tenth = (ms) => `${clock(ms)}.${Math.floor(ms % 1e3 / 100)}`;
function fit(range, moved, low, high) {
  let { from, to } = range;
  const least = Math.min(LENGTH.min, high - low);
  if (moved === "from") {
    from = Math.max(low, Math.min(from, high - least));
    to = Math.min(high, Math.max(from + least, Math.min(to, from + LENGTH.max)));
  } else {
    to = Math.min(high, Math.max(to, low + least));
    from = Math.max(low, Math.min(to - least, Math.max(from, to - LENGTH.max)));
  }
  return { from, to };
}
function suggest(ms, goals, duration) {
  const goal = goals.filter((e) => e.ms <= ms + 1e3 && e.ms > ms - 15e3).pop(), end = goal ? goal.ms + 4e3 : ms;
  return fit({ from: (goal ? goal.ms : ms) - (goal ? 6e3 : 1e4), to: Math.max(end, LENGTH.min) }, "from", 0, duration);
}
function createClipBox({ element, texts, signal, hooks, clips: clips2 }) {
  let range = null, low = 0, high = 0, made2 = null, address = "", job = null, step = "choose", withChat = false, camera = null;
  const $ = (s) => element.querySelector(s);
  const forget = () => {
    if (address) URL.revokeObjectURL(address);
    address = "";
    made2 = null;
  };
  function choose() {
    step = "choose";
    forget();
    const slide = (key, name) => `<label class="rv-choice rv-end"><span>${esc(name)} <output data-at="${key}"></output></span><input class="rv-range" type="range" data-end="${key}" min="${low}" max="${high}" step="${STEP5}"></label>`;
    element.innerHTML = `<h2>${esc(texts.clip.title)}</h2>${slide("from", texts.clip.start)}${slide("to", texts.clip.end)}
      <p class="rv-clip-line"><b data-length></b> <button type="button" data-clip="try">${esc(texts.clip.preview)}</button></p>
      <label class="rv-choice"><span>${esc(texts.camera)}</span><select data-clip-camera>${hooks.cameras().map(([key, name]) => `<option value="${esc(key)}">${esc(name)}</option>`).join("")}</select></label>
      ${hooks.hasChat() ? `<label class="rv-choice"><span>${esc(texts.clip.chat)}</span><input type="checkbox" data-clip-chat></label>` : ""}
      <p class="rv-clip-problem" role="alert" hidden></p><button type="button" class="rv-main-button" data-clip="make">${esc(texts.clip.make)}</button>`;
    $("[data-clip-camera]").value = camera || hooks.camera();
    if ($("[data-clip-chat]")) $("[data-clip-chat]").checked = withChat;
    show();
  }
  function show() {
    for (const key of ["from", "to"]) {
      $(`[data-end=${key}]`).value = range[key];
      $(`[data-at=${key}]`).textContent = tenth(range[key]);
    }
    $("[data-length]").textContent = texts.clip.seconds((range.to - range.from) / 1e3);
    hooks.range(range);
  }
  const problem = (text3) => {
    const p = $(".rv-clip-problem");
    if (p) {
      p.textContent = text3;
      p.hidden = !text3;
    }
  };
  async function make() {
    if (job) return;
    camera = $("[data-clip-camera]").value;
    withChat = !!($("[data-clip-chat]") || {}).checked;
    const button = $("[data-clip=make]");
    button.disabled = true;
    if (!await canClip()) {
      button.disabled = false;
      return problem(texts.clip.cannot);
    }
    if (signal.aborted || element.hidden) return;
    const mine = job = new AbortController();
    step = "making";
    element.innerHTML = `<h2>${esc(texts.clip.making)}</h2><p class="rv-clip-line"><progress max="1" value="0" aria-label="${esc(texts.clip.making)}"></progress><b data-done>0 %</b></p><p class="rv-clip-line"><small>${esc(texts.clip.stay)}</small> <button type="button" data-clip="stop">${esc(texts.clip.cancel)}</button></p>`;
    $("[data-clip=stop]").focus();
    try {
      const clip = await hooks.film({ ...range, camera, chat: withChat, signal: mine.signal, make: makeClip, progress: (part) => {
        const p = $("progress");
        if (p) {
          p.value = part;
          $("[data-done]").textContent = Math.round(part * 100) + " %";
        }
      } });
      job = null;
      if (signal.aborted) return;
      made2 = { ...clip, from: range.from, to: range.to };
      address = URL.createObjectURL(clip.video);
      await done();
    } catch (error) {
      job = null;
      if (signal.aborted) return;
      choose();
      if (error.name !== "AbortError") {
        console.error("[clip]", error);
        problem(error.name === "NotSupportedError" ? texts.clip.cannot : texts.clip.failed);
      }
    }
  }
  async function done() {
    step = "done";
    element.innerHTML = `<h2>${esc(texts.clip.ready)}</h2><video controls loop muted playsinline></video>
      <a class="rv-main-button" data-clip="download" download="${esc(hooks.fileName(made2.from))}">${esc(texts.clip.download)} <small>${(made2.video.size / 1048576).toFixed(1)} MB</small></a><div class="rv-clip-share"></div>
      <p class="rv-clip-problem" role="alert" hidden></p><button type="button" class="rv-reset" data-clip="again">${esc(texts.clip.again)}</button>`;
    $("video").src = address;
    $("a").href = address;
    $("video").play().catch(() => {
    });
    $("a").focus();
    if (clips2) await offer();
  }
  async function offer() {
    const place = $(".rv-clip-share");
    if (!place || place.dataset.state === "shared" || place.dataset.state === "busy") return;
    const who = await clips2.account().catch(() => null);
    if (place !== $(".rv-clip-share") || place.dataset.state === "busy") return;
    place.innerHTML = !who ? "" : !who.signedIn ? `<a class="rv-second" href="${esc(who.signIn)}" target="_blank" rel="opener">${esc(texts.clip.signIn)}</a>` : who.left > 0 ? `<button type="button" class="rv-second" data-clip="share">${esc(texts.clip.share)}</button><small>${esc(texts.clip.left(who.left))}</small>` : `<small>${esc(texts.clip.none)}</small>`;
  }
  async function share() {
    const place = $(".rv-clip-share"), button = $("[data-clip=share]");
    place.dataset.state = "busy";
    button.disabled = true;
    button.textContent = texts.clip.sending;
    problem("");
    try {
      const { url } = await clips2.share(made2, (part) => {
        button.textContent = `${texts.clip.sending} ${Math.round(part * 100)} %`;
      });
      if (place !== $(".rv-clip-share")) return;
      place.dataset.state = "shared";
      place.innerHTML = `<input type="text" readonly aria-label="${esc(texts.clip.link)}"><button type="button" class="rv-second" data-clip="copy">${esc(texts.clip.copy)}</button>`;
      place.querySelector("input").value = url;
      place.querySelector("input").select();
    } catch (error) {
      if (place !== $(".rv-clip-share")) return;
      place.dataset.state = "";
      problem(error.message || texts.clip.failed);
      offer();
    }
  }
  element.addEventListener("input", (event) => {
    const key = event.target.dataset.end;
    if (key) {
      range = fit({ ...range, [key]: Number(event.target.value) }, key, 0, hooks.duration());
      show();
      hooks.look(range[key]);
    } else if (event.target.matches("[data-clip-camera]")) hooks.use(camera = event.target.value);
  }, { signal });
  element.addEventListener("click", (event) => {
    const b = event.target.closest("[data-clip]");
    if (!b) return;
    const what = b.dataset.clip;
    if (what === "try") hooks.preview(range);
    else if (what === "make") make();
    else if (what === "stop") job.abort();
    else if (what === "share") share();
    else if (what === "again") choose();
    else if (what === "copy") {
      const input = $(".rv-clip-share input");
      input.select();
      (navigator.clipboard ? navigator.clipboard.writeText(input.value) : Promise.reject()).catch(() => document.execCommand("copy")).then(() => {
        b.textContent = texts.clip.copied;
      });
    }
  }, { signal });
  addEventListener("focus", () => {
    if (step === "done" && clips2) offer();
  }, { signal });
  signal.addEventListener("abort", () => {
    if (job) job.abort();
    forget();
  });
  return {
    get busy() {
      return !!job;
    },
    open(ms) {
      const first = suggest(ms, hooks.goals(), hooks.duration());
      if (step === "choose") {
        range = first;
        low = Math.max(0, first.from - WINDOW);
        high = Math.min(hooks.duration(), first.to + WINDOW);
        camera = null;
        choose();
      } else if (step === "done") offer();
    },
    /** What is being filmed stops; a clip that is ready stays for the next time. */
    close() {
      if (job) job.abort();
      hooks.range(null);
      const v = $("video");
      if (v) v.pause();
    }
  };
}

// player/highlights.js
var GOAL = { before: 6e3, after: 4e3 };
var SAVE = { before: 4e3, after: 2500 };
var BIG = { speed: 10, time: 0.42, most: 8 };
function bigSaves(shots) {
  const time = (s) => s.distance / s.speed;
  return shots.filter((s) => s.result === "saved" && s.speed >= BIG.speed && s.distance != null && time(s) <= BIG.time).sort((a, b) => time(a) - time(b)).slice(0, BIG.most).sort((a, b) => a.ms - b.ms);
}
function stretches(goals, saves = [], duration = Infinity) {
  const list = [...goals.map((e) => ({ from: e.ms - GOAL.before, to: e.ms + GOAL.after })), ...saves.map((s) => ({ from: s.ms - SAVE.before, to: (s.endMs ?? s.ms) + SAVE.after }))].sort((a, b) => a.to - b.to);
  const out = [];
  let end = 0;
  for (const s of list) {
    const from = Math.max(end, s.from), to = Math.min(duration, s.to);
    if (to - from < 1500 && out.length) {
      out[out.length - 1].to = Math.max(out[out.length - 1].to, to);
      end = Math.max(end, to);
      continue;
    }
    out.push({ from: Math.max(0, from), to });
    end = to;
  }
  return out;
}
function onlyPlay(parts2, goals, states, pucks = []) {
  return parts2.map(({ from, to }) => {
    const own2 = goals.filter((e) => e.ms >= from && e.ms < to), last = own2[own2.length - 1];
    if (!last) return { from, to };
    const gone = states.find((s) => s.ms > last.ms && s.ms < to && !s.playing);
    const quiet = states.findLastIndex((s) => s.ms <= own2[0].ms && !s.playing), faceoff = quiet < 0 ? null : states[quiet + 1];
    const start = faceoff && faceoff.ms > from && faceoff.ms < own2[0].ms ? faceoff.ms : from;
    const drop = Math.min(...pucks.map((p) => p.times.subarray(0, p.count).find((ms) => ms >= start) ?? Infinity));
    return { from: drop < own2[0].ms ? drop : start, to: gone ? Math.max(gone.ms, last.ms + 1e3) : to };
  });
}
var AGAIN = { wait: 1500, before: 2e3, after: 700, speed: 0.4 };
function withAgain(parts2, goals, duration = Infinity) {
  return parts2.flatMap((part) => {
    const out = [], whole = { from: part.from, to: part.to };
    let from = part.from;
    for (const goal of goals) {
      if (goal.ms < part.from || goal.ms >= part.to) continue;
      let cut2 = Math.min(part.to, goal.ms + AGAIN.wait);
      if (part.to - cut2 < 500) cut2 = part.to;
      if (cut2 > from) out.push({ from, to: cut2, whole });
      out.push({ from: Math.max(0, goal.ms - AGAIN.before), to: Math.min(duration, goal.ms + AGAIN.after), speed: AGAIN.speed, hold: cut2 - 1, whole });
      from = Math.max(from, cut2);
    }
    if (from < part.to) out.push({ from, to: part.to, whole });
    return out;
  });
}
var lasts = (parts2) => parts2.reduce((sum, p) => sum + (p.to - p.from) / (p.speed || 1), 0);
function worthOf(goals) {
  const worth = /* @__PURE__ */ new Map(), last = goals[goals.length - 1], by = /* @__PURE__ */ new Map(), before = { blue: 0, red: 0 };
  if (!last) return worth;
  const { score: end } = last, won = end.blue === end.red ? null : end.blue > end.red ? "blue" : "red", other2 = (team) => team === "blue" ? "red" : "blue";
  goals.forEach((goal, i) => {
    const { team, scorer } = goal, mine = before[team], theirs = before[other2(team)], n = (by.get(scorer) || 0) + 1;
    let v = 10 + i / goals.length;
    if (team === won && goal.score[team] === end[other2(team)] + 1 && mine < goal.score[team]) v += 6;
    if (mine === theirs || mine + 1 === theirs) v += 2;
    if (scorer && n === 3) v += 3;
    if (goal.overtime) v += 6;
    if (scorer) by.set(scorer, n);
    before.blue = goal.score.blue;
    before.red = goal.score.red;
    worth.set(goal, v);
  });
  return worth;
}
var REEL = { most: 28e3, link: 2200, room: [
  { before: 5e3, after: 1200, again: [2e3, 700], speed: 0.4, lead: 4e3 },
  { before: 4500, after: 1e3, again: [1600, 600], speed: 0.4, lead: 3500 },
  { before: 3200, after: 800, again: [1100, 400], speed: 0.45, lead: 2200 },
  { before: 2400, after: 600, again: [800, 250], speed: 0.5, lead: 1500 }
] };
function reel(items, room, duration = Infinity) {
  const ranked = [...items].sort((a, b) => b.worth - a.worth || b.ms - a.ms);
  let out = [];
  for (let n = Math.min(ranked.length, 12); n > 0; n--) for (const r of REEL.room) {
    const [best, ...rest] = ranked.slice(0, n), parts2 = [];
    let end = null;
    for (const item of [best, ...rest.sort((a, b) => a.ms - b.ms)]) {
      const whole = room(item, r.before + (item === best ? r.lead : 0), r.after);
      let { from, to } = whole;
      if (item === best) {
        const lead = Math.min(r.lead, item.ms - from - 1200);
        if (lead >= 700) {
          end = { from, to: from + lead, whole };
          from += lead;
        }
      }
      parts2.push({ from, to, whole, item }, { from: Math.max(0, item.ms - r.again[0]), to: Math.min(duration, item.ms + r.again[1]), speed: r.speed, hold: to - 1, whole, item });
    }
    if (end) parts2.push(end);
    const last = parts2[parts2.length - 1];
    last.link = Math.max(last.from, last.to - REEL.link * (last.speed || 1));
    out = parts2;
    if (lasts(parts2) <= REEL.most) return parts2;
  }
  return out;
}

// player/post.js
var PLACES = {
  instagram: { name: "Instagram", page: "https://www.instagram.com/", types: ["mp4"] },
  // it has no address for a new post: that is behind the + on its page
  tiktok: { name: "TikTok", page: "https://www.tiktok.com/upload", types: ["mp4", "webm"] }
};
var captionOf = (text3, game) => String(text3 || "").replaceAll("{game}", () => game).trim();
function canHand(file, env = globalThis) {
  const { navigator: n, matchMedia: media } = env;
  try {
    return !!(n && n.share && n.canShare && media && media.call(env, "(pointer: coarse)").matches && n.canShare({ files: [file] }));
  } catch {
    return false;
  }
}
async function copy(text3, env = globalThis) {
  try {
    await env.navigator.clipboard.writeText(text3);
    return true;
  } catch {
    return false;
  }
}

// player/export-box.js
var SHAPES2 = { wide: [16, 9], tall: [9, 16], square: [1, 1] };
var LIMITS = { least: 320, most: 1920, pixels: 1920 * 1080, ratio: 2.4 };
var SWITCHES = { board: true, goal: true, names: true, trail: true, ring: false, glow: false, speed: false, blur: false, chat: false, logo: false, site: false };
var even = (v) => Math.round(v / 2) * 2;
function sizeFor(shape, lines, own2 = {}) {
  if (shape === "custom") return { width: even(Number(own2.width) || 0), height: even(Number(own2.height) || 0) };
  const [w, h] = SHAPES2[shape], k = lines / Math.min(w, h);
  return { width: even(w * k), height: even(h * k) };
}
function wrongWith({ width, height }) {
  if (!(Math.min(width, height) >= LIMITS.least && Math.max(width, height) <= LIMITS.most)) return "side";
  return width * height > LIMITS.pixels ? "pixels" : Math.max(width / height, height / width) > LIMITS.ratio ? "ratio" : "";
}
var bitrateFor = ({ width, height }, fps) => Math.round(width * height * (fps > 30 ? 6 : 4));
function createExportBox({ element, texts, signal, hooks }) {
  const t = texts.film, $ = (s) => element.querySelector(s);
  const wish = { what: "goals", shape: "wide", lines: 1080, fps: 60, camera: "auto", slow: true, reel: false, link: true, ...SWITCHES, width: 1080, height: 1350 };
  for (const key in wish) {
    const v = hooks.store.get("film-" + key, wish[key]);
    if (typeof v === typeof wish[key] && key !== "what") wish[key] = v;
  }
  if (wish.shape !== "custom" && !SHAPES2[wish.shape]) wish.shape = "wide";
  let step = "choose", goals = [], saves = [], clips2 = [], looking = false, job = null, address = "", type = null, asked = 0, look = null, at = 0, part = 0, playing = true, from = null, dirty = false;
  const ticked = /* @__PURE__ */ new Set(), slowed = /* @__PURE__ */ new Set();
  let peek = null, seen = "", held = false, waiting = 0;
  let ready = null;
  const forget = () => {
    if (address) URL.revokeObjectURL(address);
    address = "";
    ready = null;
  };
  const all = () => [...goals, ...saves].sort((a, b) => a.ms - b.ms), get = (id) => goals.find((i) => i.id === id) || saves.find((i) => i.id === id), inOrder = () => all().filter((i) => ticked.has(i.id));
  wish.blur = !!hooks.store.get("film-blur", hooks.blur ? hooks.blur() : false);
  const isReel = () => wish.reel && ofGoals(), size2 = () => sizeFor(isReel() ? "tall" : wish.shape, wish.lines, wish), some = () => goals.length + saves.length + clips2.length > 0, ofGoals = () => wish.what === "goals";
  const partsOf = (items) => isReel() ? hooks.reel(items) : hooks.parts(items, items.filter((i) => slowed.has(i.id)));
  const LINK = 3e3, withLink = (parts2) => {
    const last = parts2[parts2.length - 1];
    return !last || last.link !== void 0 ? parts2 : [...parts2.slice(0, -1), { ...last, link: Math.max(last.from, last.to - LINK * (last.speed || 1)) }];
  };
  const partsNow = () => withLink(ofGoals() ? partsOf(inOrder()) : hooks.clipParts(clips2.find((c) => c.key === wish.what).parts, wish.slow));
  const alone = () => ofGoals() && (peek !== null || !ticked.size), partsSeen = () => alone() ? partsOf([get(peek ?? seen) || all()[0]]) : partsNow();
  const inReel = () => new Set(partsNow().map((p) => p.item && p.item.id).filter(Boolean)).size;
  const nameOf = () => {
    if (isReel()) return "reel";
    if (!ofGoals()) return wish.what;
    const some2 = (list, one, many) => {
      const n = list.map((i, k) => ticked.has(i.id) ? k + 1 : 0).filter(Boolean);
      return !n.length ? "" : n.length === 1 ? `${one}-${n[0]}` : n.length === list.length ? many : n.length < 6 ? `${many}-${n.join("-")}` : `${n.length}-of-${list.length}-${many}`;
    };
    return [some2(goals, "goal", "goals"), some2(saves, "save", "saves")].filter(Boolean).join("-");
  };
  const switches = () => Object.fromEntries(Object.keys(SWITCHES).map((key) => [key, wish[key]])), mb = (bytes2) => bytes2 >= 1e7 ? Math.round(bytes2 / 1048576) + " MB" : (bytes2 / 1048576).toFixed(1) + " MB";
  function choose() {
    step = "choose";
    forget();
    ({ goals, saves, clips: clips2, looking } = hooks.choices());
    peek = null;
    for (const set of [ticked, slowed]) for (const id of set) if (!get(id)) set.delete(id);
    if (!get(seen)) seen = (all()[0] || {}).id || "";
    const moments2 = goals.length + saves.length > 0;
    if (ofGoals() ? !moments2 : !clips2.some((c) => c.key === wish.what)) wish.what = moments2 ? "goals" : clips2.length ? clips2[0].key : "goals";
    const cards = (name, options) => `<fieldset class="rv-cards" data-cards="${name}"><legend>${esc(t[name])}</legend><div>${options.map(([value, label, more]) => `<label><input type="radio" name="rv-film-${name}" data-film="${name}" value="${value}"${String(wish[name]) === String(value) ? " checked" : ""}><span>${label}${more ? `<small>${more}</small>` : ""}</span></label>`).join("")}</div></fieldset>`;
    const shape = (key, [w, h]) => [key, `<i style="aspect-ratio:${w}/${h};${w >= h ? "width:26px" : "height:26px"}"></i>${esc(t.shapes[key])}`, key === "custom" ? "" : `${w}:${h}`];
    const option = (key, name) => `<option value="${esc(key)}">${esc(name)}</option>`, number = (key) => `<input type="number" inputmode="numeric" data-film="${key}" min="${LIMITS.least}" max="${LIMITS.most}" step="2" value="${wish[key]}" aria-label="${esc(t[key])}">`;
    const list = (key, items, name) => `<fieldset class="rv-picks" data-list="${key}"><legend>${esc(name)} <output></output></legend><p><button type="button" class="rv-second" data-act="all">${esc(t.all)}</button><button type="button" class="rv-second" data-act="none">${esc(t.none)}</button></p>
        <ul class="rv-${key}">${items.map((i) => `<li data-team="${i.team}" data-id="${i.id}"><label><input type="checkbox" data-pick="${i.id}" aria-label="${esc(i.said)}">${i.score ? `<b><i${i.team === "blue" ? ' class="rv-scored"' : ""}>${i.score.blue}</i>:<i${i.team === "red" ? ' class="rv-scored"' : ""}>${i.score.red}</i></b>` : ""}<span>${esc(i.name)}<small>${esc(i.more)}</small></span><small>${esc(i.when)}</small></label><button type="button" class="rv-slow" data-slow="${i.id}" aria-label="${esc(t.slowFor(i.said))}">${esc(t.slow)}</button></li>`).join("")}</ul></fieldset>`;
    element.innerHTML = `<header><h2>${esc(t.title)}</h2><button type="button" class="rv-second" data-act="close">${esc(t.close)}</button></header>
      <div class="rv-film-look"><canvas role="img" aria-label="${esc(t.preview)}"></canvas><button type="button" data-act="look"></button></div>
      <div class="rv-film-form">${!some() ? `<p class="rv-film-none">${esc(looking ? t.looking : t.empty)}</p>` : `
        <div class="rv-reel"><label class="rv-choice"><span>${esc(t.reel)}<small>${esc(t.reelWhat)}</small></span><input type="checkbox" data-film="reel"${wish.reel ? " checked" : ""}></label>
        ${hooks.site ? `<label class="rv-choice" data-link><span>${esc(t.link)}<small>${esc(hooks.site)}</small></span><input type="checkbox" data-film="link"${wish.link ? " checked" : ""}></label>` : ""}</div>
        ${cards("shape", [...Object.entries(SHAPES2).map(([key, s]) => shape(key, s)), shape("custom", [4, 5])])}
        <p class="rv-film-own" hidden>${number("width")} × ${number("height")} <span>${esc(t.pixels)}</span></p>
        ${clips2.length ? `<label class="rv-choice"><span>${esc(t.what)}</span><select data-film="what">${moments2 ? option("goals", saves.length ? t.goals + ", " + t.saves.toLowerCase() : t.goals) : ""}<optgroup label="${esc(t.clips)}">${clips2.map((c) => option(c.key, c.name)).join("")}</optgroup></select></label>` : ""}
        ${goals.length ? list("goals", goals, t.goals) : ""}${saves.length ? list("saves", saves, t.saves) : ""}
        ${looking ? `<p class="rv-film-hint" data-looking>${esc(t.looking)}</p>` : ""}
        <label class="rv-choice rv-clip-slow"><span>${esc(t.switches.slow)}</span><input type="checkbox" data-film="slow"${wish.slow ? " checked" : ""}></label>
        ${hooks.saved() ? "" : `<p class="rv-film-hint">${esc(t.noClips)}</p>`}
        <fieldset class="rv-film-switches"><legend>${esc(t.show)}</legend>${Object.keys(SWITCHES).filter((key) => ({ speed: hooks.hasSpeed, chat: hooks.hasChat && hooks.hasChat(), logo: hooks.logo, site: hooks.site })[key] !== false && !(key === "site" && !hooks.site)).map((key) => `<label data-switch="${key}"><input type="checkbox" data-film="${key}"${wish[key] ? " checked" : ""}><span>${esc(t.switches[key])}</span></label>`).join("")}</fieldset>
        <div class="rv-film-pair">${cards("lines", [[720, "720p"], [1080, "1080p"]])}${cards("fps", [[30, "30 fps"], [60, "60 fps"]])}</div>
        <label class="rv-choice rv-camera-choice"><span>${esc(texts.camera)}</span><select data-film="camera">${hooks.cameras().map(([key, name]) => `<option value="${esc(key)}">${esc(name)}</option>`).join("")}</select></label>
        <div class="rv-film-foot"><p class="rv-film-sum" id="rv-film-sum" role="status"></p><p class="rv-film-note" hidden>${esc(t.webm)}</p><p class="rv-clip-problem" role="alert" hidden></p>
        <button type="button" class="rv-main-button" data-act="make" aria-describedby="rv-film-sum">${esc(t.make)}</button></div>`}</div>`;
    if (some()) {
      if ($("[data-film=what]")) $("[data-film=what]").value = wish.what;
      const camera = $("[data-film=camera]");
      camera.value = wish.camera;
      if (!camera.value) camera.value = wish.camera = "auto";
      restart();
    }
    show();
  }
  const problem = (text3) => {
    const p = $(".rv-clip-problem");
    if (p) {
      p.textContent = text3;
      p.hidden = !text3;
    }
  };
  function show() {
    const button = $("[data-act=look]");
    if (button) {
      button.hidden = !some();
      button.textContent = playing ? texts.pause : texts.play;
    }
    if (step !== "choose" || !some()) return;
    const now = size2(), wrong = wrongWith(now), nothing = ofGoals() && !ticked.size, own2 = wish.shape === "custom" && !isReel();
    const asReel = isReel();
    element.querySelector(".rv-film-form").classList.toggle("rv-as-reel", asReel);
    $(".rv-reel").hidden = !ofGoals();
    if ($("[data-link]")) $("[data-link]").hidden = !asReel;
    $(".rv-film-own").hidden = !own2 || asReel;
    for (const input of element.querySelectorAll("[data-film=lines]")) input.disabled = own2;
    $(".rv-clip-slow").hidden = ofGoals();
    for (const list of element.querySelectorAll(".rv-picks")) {
      const items = list.dataset.list === "goals" ? goals : saves, n = items.filter((i) => ticked.has(i.id)).length;
      list.hidden = !ofGoals();
      list.querySelector("output").textContent = t.count(n, items.length);
      list.querySelector("[data-act=all]").disabled = n === items.length;
      list.querySelector("[data-act=none]").disabled = !n;
      for (const row of list.querySelectorAll("li")) {
        const { id } = row.dataset;
        row.classList.toggle("rv-seen", id === peek);
        row.querySelector("input").checked = ticked.has(id);
        row.querySelector(".rv-slow").setAttribute("aria-pressed", String(slowed.has(id)));
      }
    }
    $(".rv-film-sum").textContent = wrong ? "" : nothing ? t.nothing : (asReel ? t.best(inReel(), ticked.size) : "") + t.sum(clock(lasts(partsNow())), `${now.width}×${now.height}`, mb(bitrateFor(now, wish.fps) * lasts(partsNow()) / 8e3));
    problem(wrong ? t.wrong[wrong](LIMITS) : type === "" ? t.cannot : "");
    $(".rv-film-note").hidden = wrong || type !== "webm";
    $("[data-act=make]").disabled = !!wrong || nothing || type === "";
    if (!wrong) {
      const mine = ++asked;
      encodersFor(now, wish.fps, bitrateFor(now, wish.fps), ["mp4", "webm"]).then((able) => {
        const next = able.length ? able[0].type : "";
        if (mine === asked && next !== type) {
          type = next;
          show();
        }
      });
    }
  }
  function restart() {
    part = 0;
    from = null;
    dirty = true;
    playing = true;
  }
  function lookAt(n, hold) {
    clearTimeout(waiting);
    held = hold;
    if (peek === n) return;
    peek = seen = n;
    restart();
    const first = partsSeen()[0];
    from = at = Math.max(first.from, get(n).ms - 2500);
    show();
  }
  function lookAway() {
    clearTimeout(waiting);
    held = false;
    if (peek === null) return;
    const n = peek;
    peek = null;
    if (ticked.has(n)) {
      const parts2 = partsNow(), now = parts2.findIndex((p) => !p.speed && at >= p.from && at < p.to), whole = parts2.findIndex((p) => get(n).ms >= p.from && get(n).ms < p.to);
      part = Math.max(0, now >= 0 ? now : whole);
      if (now < 0) from = null;
      dirty = true;
    } else restart();
    show();
  }
  function moveOn() {
    const { ms } = get(peek), after = ticked.has(peek) ? partsNow().findLastIndex((p) => ms >= p.from && ms < p.to) + 1 : 0;
    peek = null;
    part = after < partsNow().length ? after : 0;
    show();
  }
  const lookSize = () => {
    const s = size2(), place = $(".rv-film-look"), k = Math.min(1, Math.min(place.clientWidth / s.width, place.clientHeight / s.height) * Math.min(2, devicePixelRatio || 1));
    return { width: Math.max(2, even(s.width * k)), height: Math.max(2, even(s.height * k)) };
  };
  function prepare() {
    dirty = false;
    look = null;
    if (wrongWith(size2())) return;
    const small = lookSize(), canvas = $(".rv-film-look canvas"), parts2 = partsSeen();
    if (small.width < 40 || small.height < 40) return;
    if (canvas.width !== small.width || canvas.height !== small.height) {
      canvas.width = small.width;
      canvas.height = small.height;
    }
    part = Math.min(part, parts2.length - 1);
    if (from === null) {
      from = parts2[part].from;
      at = from;
    }
    look = { ...small, parts: parts2, ctx: canvas.getContext("2d", { alpha: false }), draw: hooks.stage({ size: small, camera: isReel() ? "auto" : wish.camera, show: switches(), reel: isReel(), link: isReel() ? wish.link : wish.site, parts: parts2, part, film: alone() ? [...partsNow(), ...parts2] : parts2 }) };
  }
  function tick(passed) {
    if (step !== "choose" || !some()) return;
    if (look) {
      const s = lookSize();
      if (Math.abs(s.width - look.width) > 2 || Math.abs(s.height - look.height) > 2) dirty = true;
    }
    const fresh = dirty;
    if (dirty) prepare();
    if (!look || !playing && !fresh) return;
    if (playing && !fresh) at += passed * (look.parts[part].speed || 1);
    if (at >= look.parts[part].to) {
      if (peek !== null && !held && part === look.parts.length - 1) moveOn();
      else part = (part + 1) % look.parts.length;
      from = null;
      prepare();
      if (!look) return;
      passed = 0;
    }
    look.draw(look.ctx, at, fresh ? 0 : passed);
  }
  async function make() {
    if (job || step !== "choose" || wrongWith(size2()) || !partsNow().length) return;
    clearTimeout(waiting);
    peek = null;
    const name = nameOf(), now = size2(), mine = job = new AbortController(), start = performance.now();
    step = "making";
    look = null;
    element.querySelector(".rv-film-form").innerHTML = `<h3>${esc(t.making)}</h3><p class="rv-clip-line"><progress max="1" value="0" aria-label="${esc(t.making)}"></progress><b data-done>0 %</b></p>
      <p class="rv-film-sum" data-left></p><p class="rv-film-hint">${esc(t.stay)}</p><button type="button" class="rv-second" data-act="stop">${esc(t.cancel)}</button>`;
    $("[data-act=close]").hidden = true;
    $("[data-act=look]").hidden = true;
    const canvas = $(".rv-film-look canvas"), small = canvas.getContext("2d", { alpha: false });
    let shown = 0;
    $("[data-act=stop]").focus();
    try {
      const film = await hooks.film({
        make: makeFilm,
        size: now,
        fps: wish.fps,
        bitrate: bitrateFor(now, wish.fps),
        types: ["mp4", "webm"],
        parts: partsNow(),
        camera: isReel() ? "auto" : wish.camera,
        show: switches(),
        reel: isReel(),
        link: isReel() ? wish.link : wish.site,
        signal: mine.signal,
        drawn(ctx) {
          const now2 = performance.now();
          if (now2 - shown < 200) return;
          shown = now2;
          small.drawImage(ctx.canvas, 0, 0, canvas.width, canvas.height);
        },
        progress(done2, picture2, all2) {
          const p = $("progress");
          if (!p) return;
          p.value = done2;
          const percent = Math.floor(done2 * 100) + " %", b = $("[data-done]");
          if (b.textContent !== percent) b.textContent = percent;
          const gone = performance.now() - start, left = $("[data-left]"), words = t.left(picture2, all2, gone > 3e3 ? clock(gone / done2 * (1 - done2) + 999) : "");
          if (left.textContent !== words && (picture2 % 10 === 0 || picture2 === all2)) left.textContent = words;
        }
      });
      job = null;
      if (signal.aborted) return;
      done(film, name);
    } catch (error) {
      job = null;
      if (signal.aborted) return;
      choose();
      if (error.name !== "AbortError") {
        console.error("[film]", error);
        problem(error.name === "NotSupportedError" ? t.cannot : t.failed);
      }
      $("[data-act=make]").focus();
    }
  }
  const hand = (film, name) => {
    const file = new File([film.video], hooks.fileName(name, film), { type: film.video.type.split(";")[0] || "video/" + film.type });
    const mine = ready = { file, hands: canHand(file), captions: null, saved: false, busy: false };
    if (hooks.post) hooks.post.captions().then((texts2) => {
      mine.captions = texts2;
    }, (error) => console.warn("[film] captions", error));
    return mine.hands;
  };
  async function post(key) {
    const mine = ready, place = PLACES[key], says = $("[data-posted]"), box3 = $(".rv-caption");
    if (!mine || mine.busy) return;
    mine.busy = true;
    const text3 = captionOf(mine.captions && mine.captions[key], hooks.post.game()), copied = text3 ? copy(text3) : Promise.resolve(false);
    let sent = true, handed = mine.hands, page = null;
    if (mine.hands) try {
      await navigator.share({ files: [mine.file] });
    } catch (error) {
      sent = false;
      handed = error.name === "AbortError";
    }
    if (!handed) {
      if (!mine.saved) {
        $("a[download]").click();
        mine.saved = true;
      }
      if (!mine.hands) page = window.open(place.page, "_blank", "noopener") || true;
    }
    const there = await copied;
    mine.busy = false;
    if (ready !== mine || !says.isConnected) return;
    box3.hidden = !text3 || there;
    box3.value = text3;
    says.textContent = [handed ? sent ? "" : t.postStopped : page ? t.postSaved(place.name) : t.postOwn(place.name), !text3 ? t.captionNone : there ? t.captionCopied : t.captionBelow].filter(Boolean).join(" ");
    if (!box3.hidden) {
      box3.focus();
      box3.select();
    }
  }
  function done(film, name) {
    step = "done";
    address = URL.createObjectURL(film.video);
    element.innerHTML = `<header><h2>${esc(t.ready)}</h2><button type="button" class="rv-second" data-act="close">${esc(t.close)}</button></header>
      <div class="rv-film-look"><video controls loop muted playsinline></video></div>
      <div class="rv-film-form"><a class="rv-main-button" download="${esc(hooks.fileName(name, film))}">${esc(t.download)} <small>${mb(film.video.size)}</small></a>
      <p class="rv-film-sum">${esc(t.made(clock(film.seconds * 1e3), `${film.width}×${film.height}`, film.fps, film.type === "mp4" ? "MP4 (H.264)" : "WebM"))}</p>${film.type === "mp4" ? "" : `<p class="rv-film-note">${esc(t.webm)}</p>`}
      ${hooks.post ? `<div class="rv-post">${Object.entries(PLACES).filter(([, place]) => place.types.includes(film.type)).map(([key, place]) => `<button type="button" class="rv-second" data-post="${key}">${esc(t.post(place.name))}</button>`).join("")}</div>
      <p class="rv-film-hint" data-posted role="status">${esc(hand(film, name) ? t.postHand : t.postSave)}</p><textarea class="rv-caption" rows="6" readonly hidden aria-label="${esc(t.caption)}"></textarea>` : ""}
      <button type="button" class="rv-reset" data-act="again">${esc(t.again)}</button></div>`;
    const video = $("video");
    video.src = address;
    $("a").href = address;
    video.play().catch(() => {
    });
    $("a").focus();
  }
  element.addEventListener("input", (event) => {
    const { film: key, pick: id } = event.target.dataset, input = event.target;
    if (id !== void 0) {
      const before = peek;
      if (input.checked) ticked.add(id);
      else ticked.delete(id);
      lookAt(id, held && before === id);
      show();
    }
    if (!key) return;
    wish[key] = input.type === "checkbox" ? input.checked : ["lines", "fps", "width", "height"].includes(key) ? Number(input.value) : input.value;
    if (key !== "what") hooks.store.set("film-" + key, wish[key]);
    if (key === "what" || key === "reel") {
      peek = null;
      restart();
    } else if (key === "slow") {
      restart();
      const parts2 = partsSeen(), first = parts2.findIndex((p) => p.speed);
      if (first > 0) {
        part = first - 1;
        from = at = Math.max(parts2[part].from, parts2[part].to - 700);
      }
    } else dirty = true;
    show();
  }, { signal });
  const rowOf = (target) => target && target.closest && target.closest(".rv-picks li"), idOf = (row) => row.dataset.id;
  element.addEventListener("pointerover", (event) => {
    if (event.pointerType !== "mouse") return;
    const row = rowOf(event.target);
    clearTimeout(waiting);
    if (row) waiting = setTimeout(() => {
      if (row.isConnected && step === "choose") lookAt(idOf(row), true);
    }, 120);
    else if (held && !(event.target.closest && event.target.closest(".rv-picks ul")) && !element.querySelector(".rv-picks li :focus-visible")) lookAway();
  }, { signal });
  element.addEventListener("focusin", (event) => {
    const row = rowOf(event.target);
    if (row && event.target.matches(":focus-visible")) lookAt(idOf(row), true);
  }, { signal });
  element.addEventListener("focusout", (event) => {
    if (step === "choose" && rowOf(event.target) && !rowOf(event.relatedTarget) && event.relatedTarget) lookAway();
  }, { signal });
  element.addEventListener("keydown", (event) => {
    if (!rowOf(event.target) || !event.target.matches("input") || event.ctrlKey || event.metaKey || event.altKey) return;
    const all2 = [...element.querySelectorAll(".rv-picks input")], i = all2.indexOf(event.target), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all2.length - 1 }[event.key];
    if (to === void 0) return;
    event.preventDefault();
    if (all2[to]) all2[to].focus();
  }, { signal });
  element.addEventListener("click", (event) => {
    const slow = event.target.closest("[data-slow]");
    if (slow) {
      const id = slow.dataset.slow;
      if (slowed.has(id)) slowed.delete(id);
      else {
        slowed.add(id);
        ticked.add(id);
      }
      peek = null;
      lookAt(id, slow.matches(":hover") && matchMedia("(hover: hover)").matches);
      show();
      return;
    }
    const to = event.target.closest("[data-post]");
    if (to) {
      post(to.dataset.post);
      return;
    }
    const b = event.target.closest("[data-act]");
    if (!b) return;
    const what = b.dataset.act;
    if (what === "all" || what === "none") {
      const list = b.closest(".rv-picks"), other2 = list.querySelector(`[data-act=${what === "all" ? "none" : "all"}]`), focused = document.activeElement === b;
      for (const i of list.dataset.list === "goals" ? goals : saves) if (what === "all") ticked.add(i.id);
      else ticked.delete(i.id);
      peek = null;
      restart();
      show();
      if (focused) other2.focus();
    } else if (what === "close") hooks.close();
    else if (what === "make") make();
    else if (what === "stop") job.abort();
    else if (what === "again") {
      choose();
      $("[data-act=make]").focus();
    } else if (what === "look") {
      playing = !playing;
      show();
    }
  }, { signal });
  signal.addEventListener("abort", () => {
    clearTimeout(waiting);
    if (job) job.abort();
    forget();
  });
  return {
    get busy() {
      return !!job;
    },
    tick,
    /** There is a new viewer. */
    renew() {
      dirty = true;
    },
    /** The events have been worked out, or could not be: the saves can be chosen now. */
    found() {
      if (step === "choose" && !element.hidden && looking) {
        const form = $(".rv-film-form"), top = form ? form.scrollTop : 0;
        choose();
        $(".rv-film-form").scrollTop = top;
      }
    },
    /** only: the event to begin with, a goal or { kind: 'save', ms }; null: all goals. A film that is ready is still there when the window is opened again. */
    open(only = null) {
      const now = hooks.choices(), one = only && (now.goals.find((i) => i.event === only) || now.saves.find((i) => only.kind === "save" && Math.abs(i.ms - only.ms) < 300));
      ticked.clear();
      slowed.clear();
      for (const i of one ? [one] : now.goals) ticked.add(i.id);
      wish.what = "goals";
      seen = one ? one.id : "";
      if (step === "done") {
        $("video").play().catch(() => {
        });
        return;
      }
      choose();
      const row = one && $(`[data-id="${one.id}"]`);
      if (row) {
        const list = row.closest("ul");
        list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
      }
    },
    close() {
      clearTimeout(waiting);
      peek = null;
      look = null;
      const v = $("video");
      if (v) v.pause();
    }
  };
}

// player/overlay.js
var BANNER = { size: 26, least: 13, line: 1.3, lines: 3 };
var PHONE = { top: 0.14, bottom: 0.35, left: 0.06, right: 0.172, aside: 0.112 };
var CHIP = { width: 124, height: 34 };
function layoutOf({ width, height }, board, withBoard = true, { banner = 48 * Math.min(width, height) / 720 } = {}) {
  const unit = Math.min(width, height) / 720, phone = height >= width * 1.6, tall = height > width * 1.2, gap = 8 * unit;
  const top = phone ? height * PHONE.top : tall ? height * 0.055 : 14 * unit, scale = (phone ? width * (1 - 2 * PHONE.aside) : Math.min(width * 0.9, height * 0.676)) / board.width;
  const under = top + (withBoard ? board.solid * scale + gap : 0), popup = withBoard ? (board.height - board.solid) * scale : 0;
  const speed = under + Math.max(banner, popup) + gap, chip = { ...CHIP, scale };
  const full2 = (top + board.solid * scale + gap + Math.max(banner, (board.height - board.solid) * scale) + gap + CHIP.height * scale + gap) / height;
  const free = phone ? { top: full2, bottom: PHONE.bottom, left: PHONE.left, right: PHONE.right } : { top: full2, bottom: tall ? 0.12 : 0.07, left: 0.06, right: 0.06 };
  return { unit, scale, top, left: (width - board.width * scale) / 2, under, speed, chip, phone, free, safe: phone ? { ...free } : { top: full2, bottom: 0.05, left: 0.012, right: 0.012 } };
}
function afterGoal(states, i) {
  const now = states[i], sum = (s) => s.score.blue + s.score.red;
  if (!now || now.inPlay || now.clock == null) return now;
  for (let j = i; j > 0 && !states[j].inPlay && states[j].period === now.period; j--) if (sum(states[j]) > sum(states[j - 1])) return { ...now, timer: now.clock };
  return now;
}
var REEL2 = { high: 128, score: 84, name: 50, least: 26, more: 25, gap: 10 };
function wrap(text3, width, measure, { size: size2, least, lines: most } = BANNER) {
  const words = text3.split(" ").filter(Boolean);
  for (let now = size2; ; now -= 1) {
    const lines = [];
    for (const word of words) {
      const last = lines[lines.length - 1];
      if (last !== void 0 && measure(last + " " + word, now) <= width) lines[lines.length - 1] = last + " " + word;
      else lines.push(word);
    }
    if (now <= least || lines.length <= most && lines.every((l) => measure(l, now) <= width)) return { size: now, lines };
  }
}
function createOverlay({ size: size2, board, font, colour, goal, view, speed = null, banners = [], reel: reel2 = null, address = "", chat = null, logo = null, gold = "#c9a35c" }) {
  const { width, height } = size2, u = Math.min(width, height) / 720, room = height >= width * 1.6 ? width * (1 - 2 * PHONE.right) : width - 88 * u, letters = (s) => `800 ${s * u}px ${font}`;
  const wrapped = (ctx, text3) => wrap(text3, room, (t, s) => {
    ctx.font = letters(s);
    return ctx.measureText(t).width;
  }), highOf = ({ size: s, lines }) => lines.length * s * BANNER.line * u + 14 * u;
  const test = document.createElement("canvas").getContext("2d"), l = layoutOf(size2, board, !!view, { banner: reel2 ? REEL2.high * u : Math.max(48 * u, ...banners.map((t) => highOf(wrapped(test, t)))) });
  const fitted = (ctx, text3, size3, least, wide) => {
    for (let s = size3; ; s -= 1) {
      ctx.font = letters(s);
      if (s <= least || ctx.measureText(text3).width <= wide) return;
    }
  };
  function block(ctx, now, link) {
    const wide = l.phone ? Math.max(room, board.width * l.scale) : Math.min(560 * u, width - 40 * u), left = (width - wide) / 2, top = l.under, high = REEL2.high * u, side = 20 * u;
    ctx.fillStyle = "#111013";
    ctx.fillRect(left, top, wide, high);
    if (link) {
      ctx.fillStyle = gold;
      ctx.fillRect(left, top, 10 * u, high);
      ctx.textAlign = "center";
      fitted(ctx, address.text, 44, 20, wide - 2 * side - 10 * u);
      ctx.fillText(address.text, width / 2 + 5 * u, top + high * 0.36, wide - 2 * side);
      ctx.font = `700 ${REEL2.more * u}px ${font}`;
      ctx.fillStyle = "#ece6da";
      ctx.fillText(address.more, width / 2 + 5 * u, top + high * 0.74, wide - 2 * side);
      return;
    }
    const cell = now.score ? 190 * u : 10 * u;
    ctx.fillStyle = colour(now.team);
    ctx.fillRect(left, top, cell, high);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    if (now.score) {
      fitted(ctx, now.score, REEL2.score, 40, cell - 24 * u);
      ctx.fillText(now.score, left + cell / 2, top + high * 0.53);
    }
    const at = left + cell + side, space = wide - cell - 2 * side;
    ctx.textAlign = "left";
    fitted(ctx, now.name, REEL2.name, REEL2.least, space);
    ctx.fillText(now.name, at, top + high * (now.more ? 0.38 : 0.53), space);
    if (now.more) {
      ctx.font = `700 ${REEL2.more * u}px ${font}`;
      ctx.fillStyle = "#ece6da";
      ctx.fillText(now.more, at, top + high * 0.76, space);
    }
  }
  const draw = (ctx, ms, part = {}) => {
    const still = part.hold ?? ms, now = view && view(still), scored = reel2 ? null : goal(still);
    if (now) {
      ctx.save();
      ctx.translate(l.left, l.top);
      ctx.scale(l.scale, l.scale);
      board.draw(ctx, now);
      ctx.restore();
    }
    ctx.save();
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    if (scored) {
      const banner = wrapped(ctx, scored.text), { size: s, lines } = banner;
      ctx.font = letters(s);
      const wide2 = Math.min(room, Math.max(...lines.map((t) => ctx.measureText(t).width))) + 44 * u, line2 = s * BANNER.line * u, high2 = highOf(banner);
      ctx.fillStyle = colour(scored.team);
      ctx.fillRect((width - wide2) / 2, l.under, wide2, high2);
      ctx.fillStyle = "#fff";
      lines.forEach((text4, i) => ctx.fillText(text4, width / 2, l.under + 8 * u + line2 * (i + 0.5), room));
    }
    const link = !!address && part.link !== void 0 && ms >= part.link, large = reel2 && reel2(still, part);
    if (large || link) {
      ctx.save();
      if (link && !reel2) {
        const k = l.phone ? 1 : 0.62;
        ctx.translate(width / 2 * (1 - k), (scored ? l.speed : l.under) - l.under * k);
        ctx.scale(k, k);
      }
      block(ctx, large, link);
      ctx.restore();
    }
    const low = l.phone ? height * (1 - PHONE.bottom) : height - 16 * u, left = l.phone ? width * PHONE.left : 16 * u, right = l.phone ? width * (1 - PHONE.right) : width - 16 * u, high = 76 * u, wide = logo ? high * logo.naturalWidth / logo.naturalHeight : 0;
    if (logo) ctx.drawImage(logo, right - wide, low - high, wide, high);
    if (chat) {
      ctx.save();
      ctx.scale(u, u);
      drawChat(ctx, chat.list, still, { x: left / u, bottom: low / u, width: Math.min(460, (right - left - wide) / u - 40), font, colours: chat.colours });
      ctx.restore();
    }
    const text3 = speed ? speed(ms) : "";
    if (text3) {
      const { width: w, height: h, scale } = l.chip;
      ctx.save();
      ctx.translate((width - w * scale) / 2, l.speed);
      ctx.scale(scale, scale);
      if (board.chip) board.chip(ctx, text3, w, h);
      else {
        ctx.fillStyle = "rgba(16,18,22,.86)";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#fff";
        ctx.font = `800 ${h * 0.62}px ${font}`;
        ctx.fillText(text3, w / 2, h * 0.54, w - 10);
      }
      ctx.restore();
    }
    ctx.restore();
  };
  draw.layout = l;
  return draw;
}

// player/index.js
var esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
var clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1e3));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};
var TEXTS = {
  title: "3D replay",
  graphics: "The 3D picture has stopped. Reload the page to go on.",
  loading: "Loading…",
  back: "Back",
  play: "Play",
  pause: "Pause",
  previousGoal: "Previous goal",
  nextGoal: "Next goal",
  allGoals: "Play all goals",
  highlights: "Highlights",
  highlightOf: (n, all) => `Highlight ${n} of ${all}`,
  slowMotion: "Slow motion",
  skipReplay: "Skip",
  followPlayer: (name) => "Follow " + name,
  players: "Follow a player",
  goalOf: (n, all) => `Goal ${n} of ${all}`,
  stop: "Stop",
  speed: "Speed",
  camera: "Camera",
  full: "Full screen",
  leaveFull: "Leave full screen",
  position: "Position in the game",
  toLive: "Go to the newest picture",
  behind: (ms) => "-" + (ms < 59500 ? Math.round(ms / 1e3) + " s" : clock(ms)),
  goal: "GOAL",
  live: "LIVE",
  period: (period, overtime) => overtime ? "OT" : "P" + Math.max(1, period),
  section: ({ period, overtime }) => overtime ? "OT" + overtime : "P" + period,
  settings: "Settings",
  settingNames: { scenery: "Scenery", quality: "Quality", brightness: "Brightness", names: "Player names", chat: "Chat in the picture", shotSpeed: "Shot speed", goalReplay: "Goals again in slow motion", blur: "Motion blur", skip: "Skip breaks" },
  settingNotes: { blur: "Needs a fast graphics card" },
  qualities: ["Lowest", "Low", "Medium", "High", "Best"],
  automatic: (now) => now ? `Automatic (${now})` : "Automatic",
  reset: "Reset",
  goalMark: "Goal",
  saveMark: "Save",
  // the panel
  panel: "Events and line-ups",
  closePanel: "Close the panel",
  tabs: { events: "Events", teams: "Line-ups", chat: "Chat" },
  show: "What to show",
  kinds: { goal: "Goals", save: "Saves", shot: "Shots", hit: "Hits (est.)" },
  periodName: (period, overtime) => overtime ? "Overtime" : ["1st", "2nd", "3rd"][period - 1] ? ["1st", "2nd", "3rd"][period - 1] + " period" : "Period " + (period || 1),
  speedOf: (speed) => Math.round(speed * 3.6) + " km/h",
  assists: (names) => "Assists: " + names.join(", "),
  noAssist: "No assist",
  shotBy: (name) => "Shot by " + name,
  hitOn: (name) => "Hit on " + name,
  blocked: (name) => name ? "Blocked by " + name : "Blocked",
  wide: "Missed the net",
  post: "Hit the post",
  noChat: "Nobody has written anything.",
  somebody: "Player",
  beforeGame: "Before the game",
  hide: "Hide",
  unhide: "Show again",
  hideAll: "Hide the chat of this game",
  unhideAll: "Show the chat of this game again",
  allHidden: "Visitors do not see this chat.",
  notDone: "That did not work. Try again.",
  clip: {
    title: "Make a clip",
    start: "Start",
    end: "End",
    seconds: (s) => s.toFixed(1) + " seconds",
    preview: "Preview",
    chat: "Show the chat",
    make: "Make the clip",
    making: "Making the clip…",
    stay: "Keep this page open.",
    cancel: "Cancel",
    ready: "Your clip",
    download: "Download",
    share: "Share link",
    sending: "Uploading…",
    left: (n) => `${n} more today`,
    none: "You have shared as many clips as you can today.",
    signIn: "Sign in with Steam to share",
    link: "Link to the clip",
    copy: "Copy",
    copied: "Copied",
    again: "Make another one",
    cannot: "This browser cannot make MP4 clips. Chrome, Edge and Safari can.",
    failed: "The clip could not be made. Try again."
  },
  film: {
    open: "Export highlight video",
    title: "Export highlight video",
    close: "Close",
    preview: "Preview of the video",
    what: "What to export",
    goals: "Goals",
    saves: "Saves",
    all: "All",
    none: "None",
    slow: "Slow-mo",
    slowFor: (name) => "Slow motion: " + name,
    looking: "Looking for the saves…",
    count: (n, all) => `${n} of ${all}`,
    nothing: "Tick at least one goal or save to make a video.",
    clips: "Saved clips",
    saved: (from, to) => `Clip ${from} to ${to}`,
    noClips: "Clips you make with the scissors are saved here too.",
    empty: "This game has no goals or saves. Make a clip with the scissors, then you can export it here in any shape.",
    shape: "Shape",
    shapes: { wide: "PC", tall: "Mobile", square: "Square", custom: "Custom" },
    width: "Width",
    height: "Height",
    pixels: "pixels",
    lines: "Quality",
    fps: "Pictures a second",
    show: "In the video",
    switches: { board: "Scoreboard", goal: "Goal banner", names: "Player names", trail: "Puck trail", ring: "Puck ring", glow: "Puck glow", speed: "Puck speed", blur: "Motion blur", chat: "Chat", logo: "Logo in the corner", site: "Website at the end", slow: "Slow motion after goals" },
    automatic: "Automatic",
    sum: (time, size2, mb) => `${time} long, ${size2}, about ${mb}`,
    wrong: { side: (l) => `Width and height have to be between ${l.least} and ${l.most}.`, pixels: () => "That is too large. Width times height can be at most 1920 × 1080.", ratio: (l) => `One side can be at most ${l.ratio} times as long as the other.` },
    webm: "This browser cannot make MP4 files in this size, so you get a WebM. It plays in browsers, VLC and Discord, but not in every phone app. For an MP4 use Chrome, Edge or Safari.",
    cannot: "This browser cannot make videos. Use a new version of Chrome, Edge, Firefox or Safari on a computer.",
    failed: "The video could not be made. Try again, or choose 720p.",
    make: "Make the video",
    making: "Making the video…",
    left: (n, all, time) => `Picture ${n} of ${all}${time ? `, about ${time} left` : ""}`,
    stay: "Keep this page open. A slow computer takes longer, but no picture is left out.",
    cancel: "Cancel",
    ready: "Your video",
    made: (time, size2, fps, type) => `${time} long, ${size2}, ${fps} fps, ${type}`,
    download: "Download",
    again: "Make another one",
    post: (place) => "Post to " + place,
    postHand: "Your phone asks which app to use. The caption is copied for you to paste.",
    postSave: "Downloads the video, copies the caption and opens the website.",
    postStopped: "Not posted.",
    postSaved: (place) => `The video is in your downloads. Choose it on ${place}.`,
    postOwn: (place) => `The video is in your downloads. Open ${place} and choose it there.`,
    captionCopied: "The caption is copied: paste it into your post.",
    captionBelow: "Copy the caption from here:",
    captionNone: "The caption could not be loaded.",
    caption: "Caption",
    reel: "Reel",
    reelWhat: "For Instagram and TikTok: starts with the best moment, quick cuts, short replays, 15 to 30 seconds.",
    link: "Website link at the end",
    linkMore: "Watch every game in 3D",
    saveOf: "Save",
    best: (n, all) => n === all ? "" : `The best ${n} of ${all}. `
  },
  shortcuts: "Keyboard shortcuts",
  shortcutList: [["Space", "Play or pause"], ["← →", "Five seconds back or on"], ["G", "Next goal"], ["Shift G", "Previous goal"], ["H", "Highlights: goals and big saves"], ["< >", "Slower or faster"], ["1 – 5", "Cameras"], ["C", "Make a clip"], ["P", "Events, line-ups and chat"], ["S", "Settings"], ["F", "Full screen"], ["?", "This help"], ["Esc", "Close, or back to the page"]],
  closeHelp: "Close",
  noScorer: "No scorer",
  unknown: "Unknown player",
  everybody: "Show everybody again",
  theirs: (name) => "Show only what " + name + " did",
  player: "Player",
  goalie: "Goalie",
  columns: { goals: ["G", "Goals"], assists: ["A", "Assists"], shots: ["S", "Shots on goal"], saves: ["SV", "Saves"], hits: ["H*", "Hits, estimated"] },
  working: "Working out the events from the recording…",
  failed: "The events could not be worked out from this recording.",
  nothing: "Nothing has happened yet.",
  noneChosen: "Nothing to show with this choice.",
  counted: "Counted from the recording, so it can differ a little from the official stats. * Hits are estimates: the recording does not say them, so they are worked out from who ran into whom before a fall. Blocked shots are uncertain too.",
  estimate: "estimate"
};
var CAMERAS = { broadcast: "Broadcast", follow: "Follow the puck", behind: "Behind the goal", top: "From above", free: "Free (drag)" };
var SPEEDS = [0.25, 0.5, 1, 2, 4];
var LABEL = 1400;
var LEAD2 = { goal: 6e3, after: 4e3 };
var REST = 3e3;
var WIDE2 = 1100;
var LIVE_EDGE = 15e3;
var LIVE = { still: 150, jump: 8e3, over: 4e3, slower: 0.15, faster: 0.25 };
function createPlayer({ root, theme, close, analyse = null, clips: clips2 = null, clipName = (from) => `clip-${clock(from).replace(":", "-")}.mp4`, store = createStore("rink-viewer"), gameId = "", filmName = "highlights", post = null, site = "", logo = "", texts: own2 = {} }) {
  const texts = { ...TEXTS, ...theme.texts, ...own2 }, ui = theme.ui || {}, off = new AbortController(), on = { signal: off.signal };
  for (const [key, value] of Object.entries(ui)) root.style.setProperty("--rv-" + key, value);
  for (const team of ["blue", "red"]) root.style.setProperty("--rv-" + team, theme.teams[team].mark || theme.teams[team].color);
  const button = (name, picture2, text3, more = "") => `<button class="rv-button" type="button" data-do="${name}" aria-label="${esc(text3)}" title="${esc(text3)}"${more}>${icon(picture2)}</button>`;
  root.innerHTML = `<div class="rv-main"><div class="rv-stage" tabindex="-1"></div>
    <div class="rv-goal" role="status" hidden></div><b class="rv-speed" aria-hidden="true" hidden></b><div class="rv-chat" aria-hidden="true"></div><p class="rv-note" role="status">${esc(texts.loading)}</p>
    <header class="rv-top"><button class="rv-back" type="button" data-do="close" title="${esc(texts.back)} (Esc)">${icon("back")}<span>${esc(texts.back)}</span></button>
      <canvas class="rv-score" role="img" hidden></canvas>
      <span class="rv-side"><button class="rv-live" type="button" data-do="live" title="${esc(texts.toLive)}" hidden><i></i>${esc(texts.live)}</button></span></header>
    <button class="rv-again" type="button" data-do="skip" hidden><b>${esc(texts.slowMotion)}</b> ${esc(texts.skipReplay)}</button>
    <button class="rv-export-open" type="button" data-do="export" hidden>${icon("camera")}${esc(texts.film.open)}</button>
    <footer class="rv-bar">
      <div class="rv-settings" role="group" aria-label="${esc(texts.settings)}" hidden></div>
      <div class="rv-settings rv-clip" role="group" aria-label="${esc(texts.clip.title)}" hidden></div>
      <div class="rv-line"><div class="rv-periods" aria-hidden="true" hidden></div><i class="rv-cut" hidden></i><div class="rv-marks"></div><input class="rv-seek" type="range" min="0" max="1" step="1" value="0" aria-label="${esc(texts.position)}" disabled><button class="rv-now" type="button" data-do="live" title="${esc(texts.toLive)}" aria-label="${esc(texts.toLive)}" hidden><b hidden></b></button><div class="rv-tip" hidden></div></div>
      <div class="rv-row">
        ${button("play", "play", texts.play, " disabled")}${button("previous", "prev", texts.previousGoal, " disabled")}${button("next", "next", texts.nextGoal, " disabled")}
        <span class="rv-time">0:00 / 0:00</span>
        <button class="rv-word" type="button" data-do="goals" aria-pressed="false" hidden>${icon("goals")}<span>${esc(texts.allGoals)}</span></button>
        <button class="rv-word" type="button" data-do="highlights" aria-pressed="false" title="${esc(texts.highlights)} (H)" hidden>${icon("highlights")}<span>${esc(texts.highlights)}</span></button>
        <span class="rv-gap"></span>
        <select data-set="speed" aria-label="${esc(texts.speed)}">${SPEEDS.map((s) => `<option value="${s}"${s === 1 ? " selected" : ""}>${s}×</option>`).join("")}</select>
        <select data-set="camera" aria-label="${esc(texts.camera)}">${Object.entries({ ...CAMERAS, ...texts.cameras }).map(([key, name]) => `<option value="${key}">${esc(name)}</option>`).join("")}</select>
        ${analyse ? button("panel", "panel", texts.panel + " (P)", ' aria-expanded="false"') : ""}${button("clip", "clip", texts.clip.title + " (C)", ' aria-expanded="false" hidden')}${button("settings", "settings", texts.settings + " (S)", ' aria-expanded="false"')}${button("full", "full", texts.full + " (F)")}
      </div>
    </footer>
    <div class="rv-help" role="dialog" aria-label="${esc(texts.shortcuts)}" tabindex="-1" hidden><h2>${esc(texts.shortcuts)}</h2><dl>${texts.shortcutList.map(([key, what]) => `<div><dt>${key.split(" ").map((k) => k === "–" ? k : `<kbd>${esc(k)}</kbd>`).join(" ")}</dt><dd>${esc(what)}</dd></div>`).join("")}</dl><button class="rv-second" type="button" data-do="help">${esc(texts.closeHelp)}</button></div></div>${analyse ? `<aside class="rv-panel" aria-label="${esc(texts.panel)}" hidden></aside>` : ""}
    <div class="rv-export" role="dialog" aria-modal="true" aria-label="${esc(texts.film.title)}" tabindex="-1" hidden></div>`;
  const $ = (selector) => root.querySelector(selector), act = (name) => $(`[data-do="${name}"]`), set = (name) => $(`[data-set="${name}"]`);
  const stage = $(".rv-stage"), seek = $(".rv-seek"), speed = set("speed"), camera = set("camera");
  const banner = $(".rv-goal"), timeText = $(".rv-time"), toLive = act("live"), nowDot = $(".rv-now"), nowText = $(".rv-now b");
  const write = (element, text3) => {
    if (element.shown !== text3) {
      element.shown = text3;
      element.textContent = text3;
    }
  };
  let viewer = null, game = null, live = false, alive = true, frameId = 0, time = 0, playing = false, before = 0, stateIndex = 0, snap = true, tour = null, ranges = [];
  let leader = null, following = false;
  const liveAt = (now) => leader ? leader.ms + now - leader.at : null;
  const lineEnd = () => !live ? game.duration : Math.max(1, time, following ? 0 : leader ? Math.min(liveAt(performance.now()), game.duration) : game.duration - LIVE_EDGE);
  let due = null, again = null;
  let filming = false, trying = null;
  const board = (theme.scoreboard || plainScoreboard)(theme), screen2 = $(".rv-score"), pictures = {};
  screen2.style.aspectRatio = `${board.width}/${board.height}`;
  root.style.setProperty("--rv-score-width", board.width);
  root.style.setProperty("--rv-score-solid", board.solid / board.width);
  let drawn = "", fonts = 0;
  board.ready.then(() => {
    fonts++;
  });
  const known = () => {
    const named = (t) => game.teams[t] && game.teams[t].color;
    if (!named("blue") && !named("red")) return null;
    return Object.fromEntries(["blue", "red"].map((t) => {
      const team = game.teams[t], p = team && pictures[team.logo];
      return [t, !named(t) ? null : { ...team, image: p && p.complete && p.naturalWidth ? p : null }];
    }));
  };
  function getLogos() {
    for (const t of ["blue", "red"]) {
      const url = (game.teams[t] || {}).logo;
      if (url && !pictures[url]) {
        const p = pictures[url] = new Image();
        p.src = url;
      }
    }
  }
  let shotTimes = null;
  const shotsAt = (ms) => shotTimes && Object.fromEntries(["blue", "red"].map((t) => [t, shotTimes[t].filter((at) => at <= ms).length]));
  const boardView = (ms, state) => ({ game, state, time: ms, shots: shotsAt(ms), teams: known() });
  function drawBoard(state) {
    const ratio = Math.min(3, devicePixelRatio || 1), w = Math.round(screen2.clientWidth * ratio), h = Math.round(w * board.height / board.width);
    if (!w) return;
    const view = boardView(time, state), sum = view.shots ? view.shots.blue + ":" + view.shots.red : "", logos = ["blue", "red"].filter((t) => view.teams && view.teams[t] && view.teams[t].image).join();
    const moving = state.timer <= 30 || state.timer == null;
    const now = [w, state.ms, sum, logos, fonts, game.duration, moving ? Math.round(time) : ""].join();
    if (now === drawn) return;
    drawn = now;
    if (screen2.width !== w || screen2.height !== h) {
      screen2.width = w;
      screen2.height = h;
    }
    const ctx = screen2.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(w / board.width, 0, 0, w / board.width, 0, 0);
    board.draw(ctx, view);
    const left = state.timer ?? state.clock, said = `${teamName("blue")} ${state.score.blue}, ${teamName("red")} ${state.score.red}, ${texts.periodName(state.period, state.overtime)}${left == null ? "" : ", " + clock(left * 1e3)}`;
    if (screen2.said !== said) {
      screen2.said = said;
      screen2.setAttribute("aria-label", said);
    }
  }
  const jump = (ms) => {
    time = Math.min(game.duration, Math.max(0, ms));
    stateIndex = 0;
    snap = true;
    endAgain();
  };
  const play = (value) => {
    playing = value;
    if (!value) following = false;
    if (playing && time >= game.duration && !live) jump(0);
    const b = act("play"), text3 = playing ? texts.pause : texts.play;
    b.innerHTML = icon(playing ? "pause" : "play");
    b.title = text3;
    b.setAttribute("aria-label", text3);
    wake();
  };
  function startAgain(goal2) {
    due = null;
    again = { ms: Math.max(0, goal2.ms - AGAIN.before), to: Math.min(game.duration, goal2.ms + AGAIN.after) };
    snap = true;
    viewer.cameras.use(viewer.cameras.name === "behind" ? "broadcast" : "behind");
    act("skip").hidden = false;
  }
  function endAgain() {
    due = null;
    if (!again) return;
    again = null;
    snap = true;
    useCamera(camera.value);
    act("skip").hidden = true;
  }
  function useCamera(value) {
    const [kind2, team, ...name] = value.split("|");
    if (kind2 === "player") viewer.follow((p) => p.team === team && p.name === name.join("|"));
    viewer.cameras.use(kind2);
  }
  function listPlayers() {
    const there = ["blue", "red"].flatMap((team) => [...new Set(game.tracks.filter((t) => t.kind === "body" && t.player && t.player.team === team).map((t) => t.player.name))].map((name) => [`player|${team}|${name}`, name])), key = JSON.stringify(there), chosen = camera.value;
    if (camera.players === key) return;
    camera.players = key;
    const old = camera.querySelector("optgroup");
    if (old) old.remove();
    if (there.length) camera.insertAdjacentHTML("beforeend", `<optgroup label="${esc(texts.players)}">${there.map(([value, name]) => `<option value="${esc(value)}">${esc(name)}</option>`).join("")}</optgroup>`);
    camera.value = chosen;
    if (camera.value !== chosen) {
      camera.value = "broadcast";
      useCamera("broadcast");
    }
  }
  let picked = null;
  function showTour(next) {
    tour = next && next.i < next.list.length ? next : null;
    if (tour) picked = null;
    if (tour) {
      jump(tour.list[tour.i].from);
      play(true);
    }
    for (const [name, text3, of] of [["goals", texts.allGoals, texts.goalOf], ["highlights", texts.highlights, texts.highlightOf]]) {
      const on2 = !!tour && tour.name === name;
      act(name).setAttribute("aria-pressed", String(on2));
      act(name).querySelector("span").textContent = on2 ? `${of(tour.i + 1, tour.list.length)} · ${texts.stop}` : text3;
    }
  }
  const endTour = () => {
    if (tour) showTour(null);
  };
  const highlights = () => stretches(game.events, found ? bigSaves(found.shots) : [], game.duration);
  const toggleTour = (name) => {
    if (tour && tour.name === name) return endTour();
    if (name === "highlights") act("export").hidden = false;
    showTour({ name, i: 0, list: name === "goals" ? stretches(game.events, [], game.duration) : highlights() });
  };
  const go = (ms, start = false, event = null) => {
    trying = null;
    following = false;
    endTour();
    jump(ms);
    if (start) play(true);
    picked = !event ? null : event.kind === "save" ? { kind: "save", ms: event.ms } : event.kind !== "hit" && game.events.find((e) => Math.abs(e.ms - event.ms) < 300) || null;
    if (picked && !live) act("export").hidden = false;
  };
  const goal = (event) => {
    if (event) go(event.ms - LEAD2.goal, true, event);
  };
  const isFull = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const canFull = !!(root.requestFullscreen || root.webkitRequestFullscreen);
  let leftFull = -Infinity, filled = false;
  const full2 = () => {
    if (isFull()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else if (filled || !canFull) fill(!filled);
    else Promise.resolve((root.requestFullscreen || root.webkitRequestFullscreen).call(root)).catch(() => fill(true));
  };
  function fill(value) {
    filled = value;
    root.classList.toggle("rv-filled", value);
    fullButton();
    if (!value) return wake();
    if (side) openPanel(false);
    openSettings(false);
    openClip(false);
    if (document.activeElement && root.contains(document.activeElement)) document.activeElement.blur();
    clearTimeout(resting);
    if (playing) root.classList.add("rv-rest");
  }
  function fullButton() {
    const b = act("full"), on2 = isFull() || filled, text3 = on2 ? texts.leaveFull : texts.full;
    b.innerHTML = icon(on2 ? "small" : "full");
    b.title = text3 + " (F)";
    b.setAttribute("aria-label", b.title);
  }
  for (const name of ["fullscreenchange", "webkitfullscreenchange"]) document.addEventListener(name, () => {
    if (!isFull()) leftFull = performance.now();
    fullButton();
  }, on);
  const side = $(".rv-panel"), panel = side && createPanel({ element: side, texts, signal: off.signal, go: (ms, event) => go(ms, true, event), follow: ({ team, name }) => {
    camera.value = `player|${team}|${name}`;
    if (camera.value) {
      endAgain();
      useCamera(camera.value);
    }
  } });
  function openPanel(value) {
    side.hidden = !value;
    act("panel").setAttribute("aria-expanded", String(value));
  }
  if (side) openPanel(store.get("panel", innerWidth >= WIDE2));
  const togglePanel = () => {
    if (!side) return;
    const inside = side.contains(document.activeElement);
    openPanel(side.hidden);
    store.set("panel", !side.hidden);
    if (side.hidden && inside) act("panel").focus();
  };
  const line2 = createTimeline({ element: $(".rv-line"), seek, texts, signal: off.signal, go });
  const lines = createChat({ element: $(".rv-chat") });
  function cover() {
    const low = $(".rv-bar").offsetHeight;
    root.style.setProperty("--rv-bar", low + "px");
    if (viewer) viewer.cover(low, screen2.hidden ? 0 : screen2.offsetTop + screen2.offsetWidth * board.solid / board.width);
  }
  const bar2 = new ResizeObserver(cover);
  for (const element of [$(".rv-bar"), screen2, stage]) bar2.observe(element);
  let found = null, foundUntil = 0;
  function mark2() {
    const goalsOnly = () => game.events.map((e) => {
      let i = game.states.findIndex((s) => s.ms > e.ms);
      i = i < 0 ? game.states.length - 1 : Math.max(0, i - 1);
      const { period, overtime, clock: left } = game.states[i] || {};
      return { kind: "goal", start: e.ms, ms: e.ms, team: e.team, name: e.scorer, assists: e.assists, score: e.score, period, overtime, clock: left };
    });
    const events = found ? [...eventsOf(found), ...goalsOnly().filter((e) => e.ms > foundUntil)] : goalsOnly(), end = live ? lineEnd() : Infinity;
    line2.show(events.filter((e) => e.ms <= end), game.duration, game.periods);
  }
  let asked = 0, busyWith = null;
  function lookInto(which) {
    if (!analyse || busyWith) return;
    if (live && asked && performance.now() - asked < 25e3) return;
    asked = performance.now();
    busyWith = which;
    analyse(which).then(
      (result) => {
        busyWith = null;
        if (!alive) return;
        found = result;
        foundUntil = which.duration;
        shotTimes = { blue: [], red: [] };
        for (const s of result.shots) if (s.onTarget && shotTimes[s.team]) shotTimes[s.team].push(s.endMs);
        mark2();
        act("highlights").hidden = live || !highlights().length;
        exporter.found();
        panel.show(game, result);
        if (!live && game !== which) {
          asked = 0;
          lookInto(game);
        }
      },
      (error) => {
        busyWith = null;
        if (alive) {
          console.error("[events]", error);
          panel.show(game, void 0);
          exporter.found();
        }
      }
    );
  }
  const box3 = $(".rv-settings"), settings = createSettings({ element: box3, store, texts, theme, signal: off.signal });
  function openSettings(value) {
    if (box3.hidden !== value) return;
    const inside = box3.contains(document.activeElement);
    box3.hidden = !value;
    act("settings").setAttribute("aria-expanded", String(value));
    if (value) settings.show();
    else if (inside) act("settings").focus();
    wake();
  }
  const cut2 = $(".rv-cut"), clipElement = $(".rv-clip");
  const clipBox = createClipBox({ element: clipElement, texts, signal: off.signal, clips: clips2, hooks: {
    duration: () => game.duration,
    goals: () => game.events,
    camera: () => camera.value,
    hasChat: () => lines.list.length > 0,
    fileName: clipName,
    cameras: () => [...camera.options].map((o) => [o.value, o.textContent]),
    use(name) {
      camera.value = name;
      endAgain();
      useCamera(name);
    },
    look(ms) {
      trying = null;
      endTour();
      jump(ms);
      play(false);
    },
    preview(range) {
      trying = range;
      endTour();
      jump(range.from);
      play(true);
    },
    range(range) {
      cut2.hidden = !range;
      if (!range) {
        trying = null;
        return;
      }
      cut2.style.left = `calc(8px + (100% - 16px) * ${range.from / game.duration})`;
      cut2.style.width = `calc((100% - 16px) * ${(range.to - range.from) / game.duration})`;
    },
    async film({ make, camera: which, chat, ...what }) {
      const at = time;
      endAgain();
      filming = true;
      play(false);
      root.classList.add("rv-filming");
      useCamera(which);
      try {
        const made2 = await make({ viewer, draw: over(chat ? lines.list : []), ...what });
        saveClip({ from: what.from, to: what.to });
        return made2;
      } finally {
        filming = false;
        root.classList.remove("rv-filming");
        if (alive) {
          useCamera(camera.value);
          jump(at);
        }
      }
    }
  } });
  const chatColours = (look) => {
    const light = (team) => {
      const c = look.getPropertyValue("--rv-" + team).trim().match(/^#(..)(..)(..)$/);
      return c ? `rgb(${c.slice(1).map((v) => Math.round(parseInt(v, 16) * 0.55 + 255 * 0.45)).join()})` : "#d5d8dc";
    };
    return { blue: light("blue"), red: light("red"), name: "#d5d8dc", text: "#fff", back: look.backgroundColor };
  };
  function over(said) {
    const look = getComputedStyle(root), font = look.fontFamily, colour = (team) => look.getPropertyValue("--rv-" + team).trim(), colours = chatColours(look);
    return (ctx, ms) => {
      const { width, height } = ctx.canvas, scale = width * 0.38 / board.width, view = clipView(ms);
      if (view) {
        ctx.save();
        ctx.translate((width - board.width * scale) / 2, 14);
        ctx.scale(scale, scale);
        board.draw(ctx, view);
        ctx.restore();
      }
      const scored = scoredAt(ms);
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      if (scored) {
        ctx.font = `800 24px ${font}`;
        const text3 = goalText(scored), wide = Math.min(width - 60, ctx.measureText(text3).width + 44), top = 14 + board.solid * scale + 12;
        ctx.fillStyle = colour(scored.team);
        ctx.fillRect((width - wide) / 2, top, wide, 46);
        ctx.fillStyle = "#fff";
        ctx.fillText(text3, width / 2, top + 24, wide - 30);
      }
      const speed2 = speedAt(ms), at = speed2 && viewer.puckAt();
      if (at) {
        ctx.font = `800 20px ${font}`;
        const wide = ctx.measureText(speed2).width + 20, x = Math.min(width - wide - 10, Math.max(10, at.x * width + 18)), y = Math.max(90, at.y * height - 52);
        ctx.fillStyle = look.backgroundColor;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(x, y, wide, 32);
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#fff";
        ctx.textAlign = "left";
        ctx.fillText(speed2, x + 10, y + 17);
      }
      if (said.length) drawChat(ctx, said, ms, { x: 16, bottom: height - 18, width: 460, font, colours });
    };
  }
  const exportElement = $(".rv-export"), savedClips = () => {
    const list = store.get("clips", []);
    return Array.isArray(list) ? list.filter((c) => c && gameId && c.game === gameId && c.from >= 0 && c.to <= game.duration && c.to - c.from >= 1e3) : [];
  };
  function saveClip({ from, to }) {
    if (!gameId || savedClips().some((c) => c.from === from && c.to === to)) return;
    const list = store.get("clips", []);
    store.set("clips", [...Array.isArray(list) ? list : [], { game: gameId, from, to }].slice(-100));
  }
  const badge = logo ? Object.assign(new Image(), { src: logo }) : null;
  function filmStage({ size: size2, camera: which, show: on2, film, reel: asReel = false, link = false }) {
    const look = getComputedStyle(root), auto = which === "auto";
    const draw = createOverlay({
      size: size2,
      board,
      font: look.fontFamily,
      colour: (team) => look.getPropertyValue("--rv-" + team).trim(),
      view: on2.board ? (ms) => clipView(ms, true) : null,
      goal: (ms) => {
        const e = on2.goal && scoredAt(ms);
        return e ? { team: e.team, text: goalText(e) } : null;
      },
      reel: asReel ? reelText : null,
      chat: on2.chat && lines.list.length ? { list: lines.list, colours: chatColours(look) } : null,
      logo: on2.logo && badge && badge.naturalWidth ? badge : null,
      address: link && site ? { text: site, more: texts.film.linkMore } : "",
      gold: look.getPropertyValue("--rv-accent").trim() || void 0,
      speed: on2.speed ? shotSpeedAt : null,
      banners: game.events.filter((e) => film.some((p) => e.ms > p.from - 4e3 && e.ms < p.to)).map(goalText)
    }), { free, safe } = draw.layout;
    return { draw, begin(part) {
      const { from, to } = part.whole || part;
      const own3 = part.speed ? which === "behind" ? "broadcast" : "behind" : auto ? "broadcast" : which;
      useCamera(own3);
      viewer.film(size2, { camera: auto && !part.speed ? "auto" : own3.split("|")[0], free, safe, show: on2, from, to });
    } };
  }
  const goalsOf = () => game.events.filter((e) => e.type === "goal");
  const reelText = (ms, { item } = {}) => !item || ms < item.ms ? null : { team: item.team, name: item.name, more: item.kind === "goal" ? item.more : texts.film.saveOf, score: item.score ? `${item.score.blue}:${item.score.red}` : "" };
  const exporter = createExportBox({ element: exportElement, texts, signal: off.signal, hooks: {
    store,
    post,
    close: () => openExport(false),
    saved: () => savedClips().length > 0,
    choices() {
      const at = (ms) => [...game.states].reverse().find((s) => s.ms <= ms) || {}, when = (ms) => {
        const s = at(ms);
        return `${texts.period(s.period, s.overtime)}${s.clock == null ? "" : " " + clock(s.clock * 1e3)}`;
      };
      const goals = goalsOf().map((e, n) => {
        const scorer = e.scorer || texts.noScorer, assists = e.assists.length ? texts.assists(e.assists) : e.scorer ? texts.noAssist : "";
        return { id: "goal-" + (n + 1), kind: "goal", event: e, ms: e.ms, team: e.team, score: e.score, name: scorer, more: assists, when: when(e.ms), said: [`${e.score.blue}:${e.score.red} ${scorer}`, teamName(e.team), assists, when(e.ms)].filter(Boolean).join(", ") };
      });
      const saves = !found ? [] : found.shots.filter((s) => s.result === "saved").map((s, n) => {
        const team = s.team === "blue" ? "red" : "blue", name = s.by && s.by.name || texts.unknown, more = [s.name ? texts.shotBy(s.name) : "", s.speed ? texts.speedOf(s.speed) : ""].filter(Boolean).join(", ");
        return { id: "save-" + (n + 1), kind: "save", event: s, ms: s.endMs ?? s.ms, team, name, more, when: when(s.ms), said: [texts.saveMark, name, teamName(team), more, when(s.ms)].filter(Boolean).join(", ") };
      });
      return {
        goals,
        saves,
        looking: !!analyse && !found && !!busyWith,
        clips: savedClips().map((c) => ({ key: `clip-${Math.floor(c.from / 1e3)}s-${Math.round((c.to - c.from) / 1e3)}s`, name: texts.film.saved(clock(c.from), clock(c.to)), parts: [{ from: c.from, to: c.to }] }))
      };
    },
    // items: what choices() gave, in order of time. slow: those that come again in slow motion.
    parts(items, slow) {
      const of = (kind2) => items.filter((i) => i.kind === kind2).map((i) => i.event);
      return withAgain(onlyPlay(stretches(of("goal"), of("save"), game.duration), goalsOf(), game.states, game.tracks.filter((t) => t.kind === "puck")), slow, game.duration);
    },
    reel(items) {
      const worth = worthOf(goalsOf()), pucks = game.tracks.filter((t) => t.kind === "puck");
      const near = (item, before2, after) => onlyPlay([{ from: Math.max(0, item.ms - before2), to: Math.min(game.duration, item.ms + after) }], item.kind === "goal" ? [item.event] : [], game.states, pucks)[0];
      const hard = (s) => s.speed && s.distance != null ? Math.max(0, 0.6 - s.distance / s.speed) * 10 : 0;
      return reel(items.map((i) => Object.assign(Object.create(i), { worth: i.kind === "goal" ? worth.get(i.event) || 10 : 5 + hard(i.event) })), near, game.duration);
    },
    site,
    logo: !!badge,
    hasChat: () => lines.list.length > 0,
    blur: () => !!settings.values.blur,
    clipParts: (parts2, slow) => slow ? withAgain(parts2, goalsOf(), game.duration) : parts2,
    hasSpeed: !!analyse,
    cameras: () => [["auto", texts.film.automatic], ...[...camera.options].filter((o) => o.value !== "free").map((o) => [o.value, o.textContent])],
    fileName: (key, { width, height, type }) => `${filmName}-${key}-${width}x${height}.${type}`,
    stage({ parts: parts2, part, ...what }) {
      const stage2 = filmStage(what);
      stage2.begin(parts2[part]);
      return (ctx, ms, passed) => {
        viewer.draw(ms, passed);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(viewer.canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
        stage2.draw(ctx, ms, parts2[part]);
      };
    },
    async film({ make, drawn: drawn2, camera: which, show: on2, ...what }) {
      const stage2 = filmStage({ size: what.size, camera: which, show: on2, film: what.parts, reel: what.reel, link: what.link }), font = getComputedStyle(root).fontFamily;
      filming = true;
      try {
        await Promise.race([Promise.allSettled([board.ready, on2.logo && badge && badge.decode(), ...[800, 700, 500].map((w) => document.fonts.load(`${w} 20px ${font}`))]), new Promise((r) => setTimeout(r, 4e3))]);
        for (let i = 0; !found && busyWith && alive && i < 200 && !what.signal.aborted; i++) await new Promise((r) => setTimeout(r, 100));
        return await make({ viewer, begin: stage2.begin, draw(ctx, ms, part) {
          stage2.draw(ctx, ms, part);
          drawn2(ctx);
        }, ...what });
      } finally {
        filming = false;
      }
    }
  } });
  let beforeExport = null;
  function openExport(value) {
    if (exportElement.hidden !== value || exporter.busy) return;
    exportElement.hidden = !value;
    for (const e of [$(".rv-main"), $(".rv-panel")]) if (e) e.inert = value;
    if (value) {
      openSettings(false);
      openClip(false);
      endAgain();
      const only = !tour && picked && time >= picked.ms - 12e3 && time <= picked.ms + 12e3 ? picked : null;
      beforeExport = { time, playing, tour };
      play(false);
      exporter.open(only);
      exportElement.focus();
    } else {
      exporter.close();
      viewer.film(null);
      useCamera(camera.value);
      const { time: at, playing: on2, tour: was } = beforeExport;
      jump(at);
      tour = was;
      play(on2);
      act("export").focus({ preventScroll: true });
    }
  }
  function openClip(value) {
    if (clipElement.hidden !== value) return;
    const inside = clipElement.contains(document.activeElement);
    clipElement.hidden = !value;
    act("clip").setAttribute("aria-expanded", String(value));
    if (value) {
      openSettings(false);
      endAgain();
      clipBox.open(time);
    } else {
      clipBox.close();
      if (inside) act("clip").focus();
    }
    wake();
  }
  root.addEventListener("pointerdown", (event) => {
    if (box3.hidden || box3.contains(event.target) || act("settings").contains(event.target)) return;
    openSettings(false);
    if (stage.contains(event.target)) event.stopPropagation();
  }, { capture: true, ...on });
  const DO = {
    panel: togglePanel,
    settings: () => {
      openClip(false);
      openSettings(box3.hidden);
    },
    clip: () => openClip(clipElement.hidden),
    close,
    full: full2,
    play: () => play(!playing),
    live: () => {
      if (!leader) return go(game.duration, true);
      go(Math.min(liveAt(performance.now()), game.duration), true);
      speed.value = "1";
      following = true;
    },
    export: () => openExport(true),
    previous: () => goal([...game.events].reverse().find((e) => e.ms - LEAD2.goal < time - 1500)),
    next: () => goal(game.events.find((e) => e.ms - LEAD2.goal > time + 100)),
    goals: () => toggleTour("goals"),
    highlights: () => toggleTour("highlights"),
    skip: endAgain,
    help: () => openHelp(help.hidden)
  };
  root.addEventListener("click", (event) => {
    const b = event.target.closest("[data-do]");
    if (b && !filming && (game || ["close", "full", "panel", "settings", "help"].includes(b.dataset.do))) DO[b.dataset.do]();
  }, on);
  seek.addEventListener("input", () => {
    const ms = Number(seek.value);
    if (live && leader && ms >= Number(seek.max) - 1e3) DO.live();
    else go(ms);
  }, on);
  camera.addEventListener("change", () => {
    if (viewer) {
      endAgain();
      useCamera(camera.value);
    }
  }, on);
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const at = event.target, key = event.key;
    if (key === "Escape") {
      if (isFull() || performance.now() - leftFull < 400) return;
      event.preventDefault();
      if (!exportElement.hidden) {
        openExport(false);
        return;
      }
      if (!help.hidden) openHelp(false);
      else if (!clipElement.hidden) openClip(false);
      else if (box3.hidden) close();
      else openSettings(false);
      return;
    }
    if (filming || !exportElement.hidden) return;
    if (at.matches && at.matches("input:not([type=range]):not([type=checkbox]),textarea,select")) return;
    if (key === "?") {
      event.preventDefault();
      if (!event.repeat) openHelp(help.hidden);
      return;
    }
    if (key.toLowerCase() === "f") {
      event.preventDefault();
      if (!event.repeat) full2();
      return;
    }
    if (key.toLowerCase() === "p") {
      event.preventDefault();
      if (!event.repeat) togglePanel();
      return;
    }
    if (key.toLowerCase() === "s") {
      event.preventDefault();
      if (!event.repeat) DO.settings();
      return;
    }
    if (!game || key.startsWith("Arrow") && at.matches && at.matches(".rv-range")) return;
    if (key.toLowerCase() === "c" && !live) {
      event.preventDefault();
      if (!event.repeat) openClip(clipElement.hidden);
      return;
    }
    if (key.toLowerCase() === "g") {
      event.preventDefault();
      if (event.shiftKey) DO.previous();
      else DO.next();
      return;
    }
    if (key.toLowerCase() === "h" && !act("highlights").hidden) {
      event.preventDefault();
      if (!event.repeat) toggleTour("highlights");
      return;
    }
    if (key === "<" || key === ">") {
      event.preventDefault();
      speed.selectedIndex = Math.min(SPEEDS.length - 1, Math.max(0, speed.selectedIndex + (key === ">" ? 1 : -1)));
      wake();
      return;
    }
    if (key === " ") {
      if (at.matches && at.matches("button,a,[type=checkbox]")) return;
      event.preventDefault();
      play(!playing);
    } else if (key === "ArrowRight" || key === "ArrowLeft") {
      event.preventDefault();
      go(time + (key === "ArrowRight" ? 5e3 : -5e3));
      wake();
    } else if (/^[1-5]$/.test(key)) {
      camera.value = Object.keys(CAMERAS)[key - 1];
      endAgain();
      useCamera(camera.value);
    }
  }, on);
  const help = $(".rv-help");
  let helpFrom = null;
  function openHelp(value) {
    if (help.hidden !== value) return;
    help.hidden = !value;
    if (value) {
      helpFrom = document.activeElement;
      openSettings(false);
      help.focus();
    } else if (helpFrom && helpFrom.isConnected) helpFrom.focus({ preventScroll: true });
  }
  root.addEventListener("pointerdown", (event) => {
    if (!help.hidden && !help.contains(event.target)) {
      openHelp(false);
      event.stopPropagation();
    }
  }, { capture: true, ...on });
  box3.insertAdjacentHTML("beforeend", `<button type="button" class="rv-reset rv-keys" data-do="help">${esc(texts.shortcuts)} (?)</button>`);
  let resting = 0;
  const busy = () => !playing || !exportElement.hidden || !box3.hidden || !clipElement.hidden || !!root.querySelector(".rv-bar :focus-visible, .rv-top :focus-visible") || !!root.querySelector(".rv-bar:hover");
  function wake() {
    root.classList.remove("rv-rest");
    clearTimeout(resting);
    resting = setTimeout(rest, REST);
  }
  function rest() {
    if (busy()) {
      resting = setTimeout(rest, REST);
      return;
    }
    root.classList.add("rv-rest");
  }
  root.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "touch") wake();
  }, on);
  const waking = (event) => {
    if (!stage.contains(event.target) && !act("skip").contains(event.target)) wake();
  };
  root.addEventListener("focusin", waking, on);
  root.addEventListener("pointerdown", waking, on);
  const fingers = /* @__PURE__ */ new Map(), apart2 = () => {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
  };
  let press = null;
  stage.addEventListener("pointerdown", (event) => {
    if (event.button) return;
    fingers.set(event.pointerId, [event.clientX, event.clientY]);
    press = fingers.size === 1 ? { x: event.clientX, y: event.clientY, at: event.timeStamp } : null;
    stage.setPointerCapture(event.pointerId);
  }, on);
  stage.addEventListener("pointermove", (event) => {
    const from = fingers.get(event.pointerId);
    if (!from) return;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) press = null;
    if (camera.value !== "free" || !viewer) return;
    const was = fingers.size > 1 ? apart2() : 0;
    fingers.set(event.pointerId, [event.clientX, event.clientY]);
    if (was) viewer.cameras.zoom(was / apart2());
    else viewer.cameras.turn(event.clientX - from[0], event.clientY - from[1]);
  }, on);
  for (const name of ["pointerup", "pointercancel"]) stage.addEventListener(name, (event) => {
    fingers.delete(event.pointerId);
    if (name === "pointerup" && press && game && !filming && event.timeStamp - press.at < 350) {
      if (event.pointerType !== "touch") play(!playing);
      else if (root.classList.contains("rv-rest") || !playing) wake();
      else {
        clearTimeout(resting);
        root.classList.add("rv-rest");
      }
    }
    press = null;
  }, on);
  stage.addEventListener("wheel", (event) => {
    if (camera.value !== "free" || !viewer) return;
    event.preventDefault();
    viewer.cameras.zoom(Math.exp(event.deltaY * 1e-3));
  }, { passive: false, ...on });
  let remake = null, lostAt = 0, remade = 0, gone = null;
  function mend(now) {
    if (!viewer.lost) {
      lostAt = 0;
      return false;
    }
    if (!lostAt) lostAt = now;
    if (!remake || now - lostAt < 1200) return true;
    lostAt = Infinity;
    if (++remade > 3) {
      $(".rv-note").textContent = texts.graphics;
      $(".rv-note").hidden = false;
      return true;
    }
    if (gone !== viewer) {
      gone = viewer;
      viewer.dispose();
    }
    remake().then((made2) => {
      if (!alive) return made2.dispose();
      viewer = made2;
      gone = null;
      $(".rv-note").hidden = true;
      settings.use(viewer);
      cover();
      viewer.setGame(game);
      useCamera(camera.value);
      snap = true;
      lostAt = 0;
      exporter.renew();
    }, (error) => {
      console.error("[graphics]", error);
      if (alive) lostAt = performance.now() + 1500;
    });
    return true;
  }
  function stateAt(ms) {
    const { states } = game;
    while (stateIndex + 1 < states.length && states[stateIndex + 1].ms <= ms) stateIndex++;
    return states[stateIndex];
  }
  const teamName = (team) => (game.teams[team] || theme.teams[team] || {}).name || "";
  function frame(now) {
    if (!alive) return;
    frameId = requestAnimationFrame(frame);
    if (filming) {
      before = now;
      return;
    }
    const passed = before ? now - before : 0, step = Math.min(100, passed);
    before = now;
    if (mend(now)) return;
    if (!exportElement.hidden) {
      exporter.tick(step);
      return;
    }
    if (again) {
      if (playing) again.ms += step * AGAIN.speed;
      if (again.ms >= again.to) endAgain();
    } else if (playing) {
      const was = time, there = live ? liveAt(now) : null;
      if (there === null || Number(speed.value) !== 1) following = false;
      if (following) {
        const off2 = there - time;
        if (Math.abs(off2) > LIVE.jump) {
          time = Math.max(0, there);
          stateIndex = 0;
          snap = true;
        } else time += step * (Math.abs(off2) < LIVE.still ? 1 : 1 + Math.min(LIVE.faster, Math.max(-LIVE.slower, off2 / LIVE.over)));
      } else time += step * Number(speed.value);
      if (!live && !trying && settings.values.goalReplay && Number(speed.value) <= 1) due = game.events.find((e) => e.ms > was && e.ms <= time) || due;
      if (due && time >= due.ms + AGAIN.wait) startAgain(due);
      if (trying && time >= trying.to) jump(trying.from);
      if (due || again || following) {
      } else if (tour) {
        if (time >= Math.min(game.duration, tour.list[tour.i].to)) {
          const last = tour.i + 1 >= tour.list.length;
          showTour({ ...tour, i: tour.i + 1 });
          if (last) play(false);
        }
      } else if (settings.values.skip && ranges.length && !trying) {
        const range = ranges.find((r) => r[1] > time);
        if (range && time < range[0]) {
          time = range[0];
          snap = true;
        } else if (!range && !live) time = game.duration;
      }
      if (there !== null && !following && time > there) time = Math.max(0, there);
      if (time >= game.duration) {
        time = game.duration;
        if (!live) play(false);
      }
    }
    viewer.draw(again ? again.ms : time, snap ? 0 : passed || 1);
    snap = false;
    show();
  }
  const scoredAt = (ms) => game.events.find((e) => ms >= e.ms && ms < e.ms + 4e3);
  const speedAt = (ms) => settings.values.shotSpeed ? shotSpeedAt(ms) : "";
  const shotSpeedAt = (ms) => {
    if (!found) return "";
    const s = found.shots.findLast ? found.shots.findLast((x) => x.ms <= ms) : [...found.shots].reverse().find((x) => x.ms <= ms);
    return s && s.speed && ms - s.ms < LABEL ? texts.speedOf(s.speed) : "";
  };
  const goalText = (scored) => `${texts.goal} ${scored.scorer || teamName(scored.team)}${scored.assists.length ? ` (${scored.assists.join(", ")})` : ""}`;
  const clipView = (ms, film = false) => {
    let i = game.states.length - 1;
    while (i > 0 && game.states[i].ms > ms) i--;
    return game.states[i] ? boardView(ms, film ? afterGoal(game.states, i) : game.states[i]) : null;
  };
  function show() {
    const state = stateAt(time);
    screen2.hidden = !state;
    if (state) drawBoard(state);
    const scored = scoredAt(time);
    banner.hidden = !scored;
    if (scored) {
      banner.dataset.team = scored.team;
      write(banner, goalText(scored));
    }
    const end = lineEnd(), late = live && !following ? end - time : 0;
    if (Number(seek.max) !== Math.ceil(end)) seek.max = String(Math.ceil(end));
    if (document.activeElement !== seek || playing) seek.value = String(time);
    line2.at(time, end);
    if (live) {
      nowDot.classList.toggle("behind", late >= 1e3);
      nowText.hidden = late < 2e3;
      if (late >= 2e3) write(nowText, texts.behind(late));
    }
    const said = clock(time) + " / " + clock(end);
    if (timeText.shown !== said) seek.setAttribute("aria-valuetext", said);
    write(timeText, said);
    const speedText = speedAt(again ? again.ms : time), at = speedText && viewer.puckAt(), label = $(".rv-speed");
    label.hidden = !at;
    if (at) {
      write(label, speedText);
      label.style.transform = `translate(${Math.round(Math.min(stage.clientWidth - 90, Math.max(8, at.x * stage.clientWidth + 14)))}px, ${Math.round(Math.max(70, at.y * stage.clientHeight - 44))}px)`;
    }
    $(".rv-chat").hidden = !settings.values.chat;
    if (settings.values.chat) lines.at(time);
    if (panel && !side.hidden) panel.at(time);
    if (live) toLive.classList.toggle("behind", leader ? !following : game.duration - time > LIVE_EDGE * 2);
  }
  function update(next, isLive = false) {
    game = next;
    live = isLive;
    stateIndex = 0;
    viewer.setGame(game);
    ranges = [];
    game.states.forEach((state, i) => {
      if (!state.playing) return;
      const end = i + 1 < game.states.length ? game.states[i + 1].ms : game.duration, last = ranges[ranges.length - 1];
      if (last && state.ms - last[1] < 50) last[1] = end;
      else ranges.push([state.ms, end]);
    });
    act("previous").disabled = act("next").disabled = !game.events.length;
    if (live) act("export").hidden = true;
    act("goals").hidden = live || !game.events.length;
    act("highlights").hidden = live || !game.events.length && !(found && bigSaves(found.shots).length);
    listPlayers();
    toLive.hidden = nowDot.hidden = !live;
    root.classList.toggle("rv-is-live", live);
    act("clip").hidden = live || game.duration < LENGTH.min;
    getLogos();
    mark2();
    lookInto(game);
  }
  wake();
  return {
    root,
    stage,
    camera,
    settings,
    get time() {
      return time;
    },
    get playing() {
      return playing;
    },
    jump: go,
    play,
    update,
    /** Where a live game is now: { ms, at: performance.now() when it was there }. The picture keeps to it until somebody stops it or goes somewhere else; the LIVE button brings it back. */
    follow(moment) {
      leader = moment || null;
    },
    get following() {
      return following;
    },
    /** What was said, see chat.js; null when the recording has no chat. moderate: { hidden, set(number or null for all, hide) }, only for staff. */
    chat(list, moderate = null) {
      lines.show(moderate && moderate.hidden ? [] : list || []);
      if (panel) panel.chat(list, moderate);
    },
    /** Shows a text instead of the picture; nothing or '' takes it away. */
    note(text3 = "") {
      $(".rv-note").textContent = text3;
      $(".rv-note").hidden = !text3;
    },
    credit(text3) {
      const p = document.createElement("p");
      p.className = "rv-credit";
      p.textContent = text3;
      $(".rv-bar").prepend(p);
    },
    /** remake(): resolves to a new viewer like this one, for when the graphics card has stopped. from: the moment to start at; goals: show all goals one after the other. */
    start({ viewer: made2, remake: again2 = null, game: first, live: isLive = false, from = null, goals: all = false }) {
      viewer = made2;
      remake = again2;
      settings.use(viewer);
      cover();
      update(first, isLive);
      for (const control of [seek, act("play")]) control.disabled = false;
      useCamera(camera.value);
      time = live ? Math.max(0, leader ? Math.min(liveAt(performance.now()), game.duration) : game.duration - LIVE_EDGE) : ranges.length ? ranges[0][0] : 0;
      if (from !== null && !live) jump(Math.min(from, Math.max(0, game.duration - 1e3)));
      play(true);
      following = live && !!leader;
      if (all && !live && game.events.length) toggleTour("goals");
      frameId = requestAnimationFrame(frame);
    },
    destroy() {
      alive = false;
      cancelAnimationFrame(frameId);
      clearTimeout(resting);
      off.abort();
      bar2.disconnect();
      if (isFull()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      if (viewer) viewer.dispose();
    }
  };
}

// ../analysis/ask.js
function createAnalyst(url) {
  let worker = null, last = 0;
  const waiting = /* @__PURE__ */ new Map();
  const fail = (error) => {
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  function start() {
    worker = new Worker(url);
    worker.onmessage = ({ data }) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (w) {
        if (data.error) w.reject(new Error(data.error));
        else w.resolve(data.result);
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      fail(new Error("The analysis could not run."));
    };
  }
  return {
    analyse(game) {
      if (!worker) start();
      const moved = [], copy2 = (list, size2, Type) => {
        const c = list ? Type.from(list.slice(0, size2)) : null;
        if (c) moved.push(c.buffer);
        return c;
      };
      const tracks = game.tracks.map((t) => ({
        kind: t.kind,
        player: t.player,
        count: t.count,
        times: copy2(t.times, t.count, Float64Array),
        position: copy2(t.position, t.count * 3, Float32Array),
        rotation: copy2(t.rotation, t.count * 4, Float32Array),
        state: copy2(t.state, t.count * 3, Int16Array)
      }));
      const { duration, states, events, rink, nets, puck } = game, id = ++last;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        worker.postMessage({ id, game: { duration, states, events, rink, nets, puck, tracks } }, moved);
      });
    },
    stop() {
      if (worker) worker.terminate();
      worker = null;
      waiting.clear();
    }
  };
}

// adapters/mhl.js
var BODY = 1;
var STICK = 2;
var POSITION = 512;
var BLADE_STEP = 12.5 * Math.PI / 180;
var BLADE_PIVOT = [0, 0.118, -1.328];
var GOALIE_PIVOT = [0, 0.0902, -1.337];
var TEAMS = { 1: "blue", 2: "red" };
var POSTS_BEFORE_LINE = 0.414;
var NET2 = { halfWidth: 1.62, height: 1.685, tube: 0.065, depth: 1.84, topDepth: 1, opening: 1.49 };
var RINKS = {
  // creaseForward: how far the crease's circle is moved towards the middle. scene: which of the theme's scenes it is.
  // The edges are those of the boards in r_607's bundles, which are also what the game collides with; Square stands 10 cm to one side.
  smallrink: { scene: "stubby", creaseForward: 0.04, halfWidth: 22.5, halfLength: 35.75, corner: 12.75, line: 30.309, ice: 0.0366, circles: { x: 10.3, z: 19.8, radius: 6.5 }, center: 6.4, crease: 3.7 },
  sqaurerink: { scene: "square", creaseForward: -0.23, middle: 0.1, halfWidth: 22.49, halfLength: 23.14, corner: 12.75, line: 17.459, ice: 0.0366, circles: null, center: 6.4, crease: 3.7 },
  circlerink: { scene: "circle", creaseForward: -0.23, halfWidth: 27.31, halfLength: 27.31, corner: 27.31, line: 27.799, ice: 0.0108, circles: null, center: 6.4, crease: 3.7, noGoalLine: true, bay: { halfWidth: 2.05, depth: 2.76 } }
};
var FULL = { halfWidth: 22.5, halfLength: 45.75, corner: 12.75, line: 40.259, ice: 0.0366, circles: { x: 10.06, z: 29.73, radius: 6.7 }, center: 6.57, crease: 3.7, blue: 13.27 };
function sceneryOf({ scenery = "", recordedUnixMs = 0 } = {}) {
  const said = [["halloween", /hall?ow/i], ["autumn", /autumn|fall/i], ["christmas", /christ|xmas/i]].find(([, word]) => word.test(scenery));
  if (said) return said[0];
  const month = recordedUnixMs > 0 ? new Date(recordedUnixMs).getUTCMonth() + 1 : 0;
  return month === 10 ? "halloween" : month === 9 || month === 11 ? "autumn" : "christmas";
}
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
      const other2 = [rink, ...Object.values(RINKS), FULL].find((r) => seen > r.line - 0.6 && seen < r.line + 2.2);
      rink = { ...rink, line: other2 ? other2.line : seen - 0.3 };
      if (rink.line > rink.halfLength) rink = FULL;
    }
  }
  return rink;
}
function track(kind2, segment, id) {
  return {
    id,
    kind: kind2,
    player: null,
    times: new Float64Array(64),
    position: new Float32Array(192),
    rotation: new Float32Array(256),
    state: kind2 === "body" ? new Int16Array(64 * STATE_SIZE) : null,
    count: 0,
    done: 0,
    segment
  };
}
var grown = (old, size2) => {
  const next = new old.constructor(size2);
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
    const size2 = Math.ceil(ms.length * 1.5);
    t.times = grown(t.times, size2);
    t.position = grown(t.position, size2 * 3);
    t.rotation = grown(t.rotation, size2 * 4);
    if (t.state) t.state = grown(t.state, size2 * STATE_SIZE);
  }
  let k = 0;
  for (let i = t.count; i < ms.length; i++) {
    const v = values[i];
    t.times[i] = ms[i];
    let x = v[0] / POSITION, y = v[1] / POSITION - ice, z = -v[2] / POSITION;
    const n = 1 / (Math.hypot(v[3], v[4], v[5], v[6]) || 1);
    let q = [-v[3] * n, -v[4] * n, v[5] * n, v[6] * n];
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
          if (!players.has(key)) players.set(key, { id: key, team: TEAMS[p.team] || "none", goalie: p.role === 2, hand: p.handedness === 2 ? -1 : 1, name: p.name, number: p.number });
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
      sceneName: sceneryOf(replay.header),
      duration: replay.duration,
      tracks: list,
      states,
      periods: replay.periods || [],
      teams: { blue: { name: "Blue", ...teams.blue }, red: { name: "Red", ...teams.red } },
      events: replay.goals.map((g) => ({ type: "goal", ms: g.ms, team: g.team, scorer: g.scorer, assists: g.assists, score: { blue: g.blue, red: g.red } })),
      rink: { ...rink, name: replay.header.rink },
      // The blue team's net is at the far end of the game's z axis, which is -z here. z: where the posts stand.
      nets: [{ team: "blue", x: 0, z: -front, facing: 1, line: POSTS_BEFORE_LINE, ...NET2 }, { team: "red", x: 0, z: front, facing: -1, line: POSTS_BEFORE_LINE, ...NET2 }],
      // drag and gravity: measured on a local server with the live servers' mods, 23 December 2026
      puck: { radius: 0.152, height: 0.1, drag: 0.3, gravity: 9.81 }
    };
  };
}

// themes/neutral.js
var neutral_default = {
  name: "neutral",
  font: "system-ui, sans-serif",
  teams: { blue: { name: "Blue", color: "#2468c8", stick: "#2a2d33" }, red: { name: "Red", color: "#cf2f33", stick: "#2a2d33" } },
  stripe: "#f4f6f8",
  ice: {
    color: "#b9c3c9",
    lineWidth: 0.3,
    creaseWidth: 0.2,
    center: "#b0262d",
    centerDash: [0.9, 0.5],
    blueLine: "#2a57ae",
    ends: { blue: { line: "#b0262d", fill: "rgba(80,150,220,.35)" }, red: { line: "#b0262d", fill: "rgba(80,150,220,.35)" } },
    logo: null,
    logoSize: 7,
    logoPower: 0.85,
    roughness: 0.3,
    shine: 0.5,
    mirror: 0.75
  },
  boards: { color: "#e9ecef", kick: "#d9b52c", cap: "#2b5fae", outside: "#50565e", glass: "#cfe2ee", glassPower: 0.07, glassEdge: "#9fb0bd", post: "#5d6870" },
  net: { color: "#c8181f", mesh: "#f2f4f6" },
  // color: 'team' paints each net in its team's colour
  puck: { logo: null, color: "#17181b", trail: "#33445a", trailPower: 0.5, marker: "#1f2a38", markerPower: 0.75 },
  // logo: { url, width: 0.65 } puts a picture on both faces, null is a plain puck
  stands: { rows: 7, distance: 2.6, ends: true, color: "#3a4049", wall: "#2b3038", bench: "#566070", full: 0.6, coats: ["#4a5a70", "#7a3b3b", "#c9ccd0", "#33383f", "#5f6b4a", "#a88748"] },
  surroundings: "hall",
  hall: { floor: "#3b4047", wall: "#2a2f36", beam: "#3d444d" },
  sky: "#14171b",
  fog: null,
  light: { exposure: 1, above: "#ffffff", below: "#8996a5", ambient: 1.5, main: "#fffaf0", power: 2.1, from: [9, 30, 7], fill: "#cfe0ff", fillPower: 0.5, room: "#2c323a", lamp: "#ffffff", lampPower: 9 },
  cameras: {
    fov: { broadcast: 37, follow: 52, behind: 50, free: 45, top: 40 },
    calm: { broadcast: 0.5, follow: 0.22, behind: 0.35, free: 0.35 },
    broadcast: { distance: 8, height: 16 },
    follow: { distance: 8.5, height: 3.6 },
    behind: { distance: 5.2, height: 4.7 }
  },
  names: true,
  texts: { goal: "GOAL", live: "LIVE" },
  credit: ""
};

// themes/mhl-scoreboard.js
var rgba = (r, g, b, a = 255) => `rgba(${r},${g},${b},${a / 255})`;
var WIDTH = 500;
var HEIGHT = 60;
var CENTER = 116;
var POPUP = { width: 240, height: 28, taper: 30, shown: 2200, fade: 180 };
var PANEL = [11, 24, 39, 166];
var BLUE = "#4385ff";
var RED = "#c8102e";
var ACCENT = rgba(216, 177, 93);
var BORDER = [150, 178, 204, 46];
var TEXT = rgba(241, 245, 248);
var MUTED = rgba(154, 171, 186);
var WARNING = rgba(255, 215, 0);
var CRITICAL = rgba(255, 64, 64);
var INACTIVE = rgba(56, 73, 91);
var OVERTIME = rgba(160, 218, 241);
var FADE = 64;
var FONT = "Puck Noto Sans Condensed";
var FAMILY = `"${FONT}", "Noto Sans", "Arial Narrow", sans-serif`;
var LOOK2 = { thicker: 0.06, spacing: 0.06, shadow: [0, 1, 0, 0.9], down: 0.03 };
var parts = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
var linear = (v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
var back2 = (v) => 255 * (v <= 31308e-7 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
var made = /* @__PURE__ */ new Map();
function layers(...list) {
  const key = list.join("/");
  if (made.has(key)) return made.get(key);
  const seen = (under) => list.reduce((c, [r, g, b, a]) => [r, g, b].map((v, i) => linear(v) * a / 255 + c[i] * (1 - a / 255)), [0, 0, 0].fill(linear(under))).map(back2);
  const dark = seen(0), bright = seen(150), through = bright.reduce((sum, v, i) => sum + (v - dark[i]) / 150, 0) / 3;
  const color = `rgba(${dark.map((v) => Math.min(255, v / (1 - through)).toFixed(1)).join()},${(1 - through).toFixed(4)})`;
  made.set(key, color);
  return color;
}
var two = (n) => String(n).padStart(2, "0");
function announcements(states) {
  const list = [];
  let period = null, thirty = false, ten = false;
  for (const s of states) {
    if (!s.inPlay) {
      if (s.outside) {
        period = null;
        thirty = ten = false;
      }
      continue;
    }
    if (s.period !== period) {
      period = s.period;
      thirty = ten = false;
    }
    if (s.timer === 30 && !thirty) {
      thirty = true;
      list.push({ ms: s.ms, text: "30 Seconds Remaining" });
    }
    if (s.timer === 10 && !ten) {
      ten = true;
      list.push({ ms: s.ms, text: "10 Seconds Remaining" });
    }
  }
  return list;
}
function mhlScoreboard({ font = null } = {}) {
  const ready = !font || typeof FontFace === "undefined" ? Promise.resolve() : fetch(font).then((r) => {
    if (!r.ok) throw new Error(r.status);
    return r.arrayBuffer();
  }).then((bytes2) => new FontFace(FONT, bytes2).load()).then((face) => {
    document.fonts.add(face);
  }).catch((error) => console.warn("[scoreboard] its font is missing", error));
  let told = null, list = [];
  const box3 = (ctx, color, x, y, w, h) => {
    const { a: k, e, f } = ctx.getTransform(), X = Math.round(x * k + e), Y = Math.round(y * k + f), right = Math.max(X + 1, Math.round((x + w) * k + e)), bottom = Math.max(Y + 1, Math.round((y + h) * k + f));
    ctx.fillStyle = color;
    ctx.fillRect((X - e) / k, (Y - f) / k, (right - X) / k, (bottom - Y) / k);
  };
  const text3 = (ctx, words, x, y, size2, color, align) => {
    ctx.font = `700 ${size2}px ${FAMILY}`;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = ctx.strokeStyle = color;
    if ("letterSpacing" in ctx) ctx.letterSpacing = LOOK2.spacing * size2 + "px";
    const base = y + size2 * (1.069 - 0.293) / 2 + LOOK2.down * size2;
    const k = ctx.getTransform().a, [dx, dy, soft, dark] = LOOK2.shadow;
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${dark})`;
    ctx.shadowOffsetX = dx * k;
    ctx.shadowOffsetY = dy * k;
    ctx.shadowBlur = soft * k;
    ctx.fillText(words, x, base);
    ctx.restore();
    ctx.lineWidth = size2 * LOOK2.thicker;
    ctx.lineJoin = "round";
    ctx.strokeText(words, x, base);
  };
  function side(ctx, x, width, team, left, score, shots) {
    const color = team.color, c = [...parts(color), 255], k = ctx.getTransform(), snap = (v) => Math.round(v * k.a + k.e);
    for (let i = 0; i < FADE; i++) {
      const at2 = (i + 0.5) / FADE, power = (left ? 1 - at2 : at2) * 0.18, a = x + i * width / FADE, b = x + (i + 1) * width / FADE;
      if (snap(b) > snap(a)) box3(ctx, layers(PANEL, PANEL, PANEL.map((v, j) => v + (c[j] - v) * power)), a, 1, b - a, HEIGHT - 2);
    }
    const middle = HEIGHT / 2, out = (from2, w) => left ? x + from2 : x + width - from2 - w;
    let at = 10;
    if (team.logo) {
      const { naturalWidth: w, naturalHeight: h } = team.logo, size2 = Math.min(28 / w, 28 / h), before = 4, after = left ? 7 : 0;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(team.logo, out(at + before, 28) + (28 - w * size2) / 2, middle - h * size2 / 2, w * size2, h * size2);
      at += before + 28 + after;
    }
    box3(ctx, color, out(at + 5, 5), middle - 14, 5, 28);
    at += 15;
    const room = width - at - 58, from = left ? x + at : x + width - at;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left ? from : from - room, 1, room, HEIGHT - 2);
    ctx.clip();
    text3(ctx, team.name, from, middle, team.name.length > 13 ? 9 : 12, TEXT, left ? "left" : "right");
    ctx.restore();
    const number = out(width - 58, 48) + 24;
    text3(ctx, String(score), number, 23, 30, TEXT, "center");
    text3(ctx, "S: " + (shots ?? "–"), number, 48, 10, MUTED, "center");
  }
  function draw(ctx, { game, state, time, shots, teams }) {
    const { timer, period, overtime, warmup } = state, segments = 3 + (!warmup && overtime ? Math.max(1, period - 3) : 0), now = warmup ? 0 : Math.max(1, period);
    const center = Math.max(CENTER, 12 + segments * 20), width = (WIDTH - 2 - center) / 2;
    const of = (name) => {
      const t = teams && teams[name];
      return { name: t ? t.name : name === "blue" ? "Blue" : "Red", color: t && /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : name === "blue" ? BLUE : RED, logo: t && t.image };
    };
    side(ctx, 1, width, of("blue"), true, state.score.blue, shots && shots.blue);
    side(ctx, WIDTH - 1 - width, width, of("red"), false, state.score.red, shots && shots.red);
    const inner = layers(PANEL, PANEL, BORDER), outer = layers(PANEL, BORDER);
    box3(ctx, layers(PANEL, PANEL), 2 + width, 1, center - 2, HEIGHT - 2);
    box3(ctx, inner, 1 + width, 1, 1, HEIGHT - 2);
    box3(ctx, inner, width + center, 1, 0.9, HEIGHT - 2);
    box3(ctx, outer, 0, HEIGHT - 1, WIDTH, 1);
    box3(ctx, outer, 0, 1, 1, HEIGHT - 2);
    box3(ctx, outer, WIDTH - 1, 1, 1, HEIGHT - 2);
    box3(ctx, ACCENT, 0, 0, WIDTH, 1);
    const left = Math.max(0, timer || 0) % 3600;
    text3(ctx, two(Math.floor(left / 60)) + ":" + two(left % 60), WIDTH / 2, 26.4, 24, (timer || 0) <= 10 ? CRITICAL : timer <= 30 ? WARNING : TEXT, "center");
    for (let i = 0; i < segments; i++) box3(ctx, i >= 3 ? OVERTIME : i < now ? ACCENT : INACTIVE, WIDTH / 2 - segments * 10 + i * 20 + 2, 45.4, 16, 4);
    if (told !== game.states || list.of !== game.states.length) {
      told = game.states;
      list = announcements(told);
      list.of = told.length;
    }
    const popup = list.find((p) => time >= p.ms && time < p.ms + POPUP.shown + POPUP.fade);
    if (!popup) return;
    const age = time - popup.ms, ease = (v) => 1 - (1 - v) ** 2, power = age < POPUP.shown ? ease(Math.min(1, age / POPUP.fade)) : 1 - ease((age - POPUP.shown) / POPUP.fade);
    const x = (WIDTH - POPUP.width) / 2, y = HEIGHT - 8 * (1 - power);
    ctx.save();
    ctx.globalAlpha *= power;
    ctx.fillStyle = layers([11, 24, 39, 224]);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + POPUP.width, y);
    ctx.lineTo(x + POPUP.width - POPUP.taper, y + POPUP.height);
    ctx.lineTo(x + POPUP.taper, y + POPUP.height);
    ctx.fill();
    text3(ctx, popup.text, WIDTH / 2, y + POPUP.height / 2, 11, "#fff", "center");
    ctx.restore();
  }
  function chip(ctx, words, w, h) {
    const outer = layers(PANEL, BORDER);
    box3(ctx, layers(PANEL, PANEL, PANEL), 1, 1, w - 2, h - 2);
    box3(ctx, outer, 0, h - 1, w, 1);
    box3(ctx, outer, 0, 1, 1, h - 2);
    box3(ctx, outer, w - 1, 1, 1, h - 2);
    box3(ctx, ACCENT, 0, 0, w, 1);
    text3(ctx, words, w / 2, h / 2, h * 0.68, TEXT, "center");
  }
  return { width: WIDTH, height: HEIGHT + POPUP.height, solid: HEIGHT, ready, draw, chip };
}

// themes/mhl.js
var mhl_default = {
  ...neutral_default,
  name: "mhl",
  font: "Montserrat, system-ui, sans-serif",
  scoreboard: () => mhlScoreboard({ font: "/viewer-models/NotoSans_Condensed-Bold.ttf" }),
  // r_607's, as in the game
  teams: { blue: { name: "Blue", color: "#0a8aca", stick: "#b98f58", mark: "#2f6fd0" }, red: { name: "Red", color: "#cd3235", stick: "#b98f58", mark: "#cf3b32" } },
  goalies: "game",
  // two pads, mask and stick, as in Puck; it has no arms, gloves, blocker or legs
  // r_607's MHL logo from the mod, unchanged, also a private file. Another project gives its own picture, or null for a plain puck.
  puck: { ...neutral_default.puck, logo: { url: "/viewer-models/MHLlogo.png", width: 0.65 }, color: "#2b2d2b", drop: "#5a5853", markerPower: 0.8 },
  backs: { width: 0.42, height: 0.4, y: 0.3, color: "#ffffff", edge: "#101216", font: null },
  sky: "#000000",
  fog: null,
  // high enough to look over the strings of lights, which hang 8 to 9 metres above the boards
  cameras: { ...neutral_default.cameras, broadcast: { distance: 4.5, height: 20 } },
  // Flat, warm light from everywhere and one lamp straight above with hard shadows, nothing shiny. contact: soft dark spots, on top of real shadows.
  light: { flat: true, exposure: 1, above: "#989183", below: "#989183", ambient: Math.PI, main: "#ffffff", power: 1.32, from: [0, 30, 0], fill: "#ffffff", fillPower: 0, room: "#000000", lamp: "#ffffff", lampPower: 0, contact: 0.2 },
  // r_607's rinks and scenery as they are in his mod, one file per rink and theme. Christmas is his default one,
  // which on Square and Circle has snow but no lights. The adapter says which one a game was played with. They are not in this repository; the site serves them from a private folder. Nothing here is made by the viewer.
  scenes: {
    base: "/viewer-scenes/",
    files: Object.fromEntries(["stubby", "square", "circle"].map((rink) => [rink, { christmas: `${rink}.glb`, autumn: `${rink}-autumn.glb`, halloween: `${rink}-halloween.glb` }])),
    sky: "night-sky.webp",
    names: { christmas: "Christmas", autumn: "Autumn", halloween: "Halloween" },
    start: "christmas",
    glass: { material: "Glass", not: /Barier/, color: "#ffffff", opacity: 0.2 },
    // the mod gives the panes the game's clear glass
    // what matt things reflect, measured on the darkest trees in the game: next to the rink and, from so many metres on, further away
    shine: { near: [0.32, 0.32, 0.3], far: [0.25, 0.35, 0.45], from: [9, 15] },
    distant: /Pine|Halloween_Tree/
    // left out far away on slow devices
  },
  // Players, sticks, goalie gear, puck and goals are Puck's own, used with permission for MHL only: also private files, and not
  // part of the module. Everybody looks like a player who has chosen nothing, because a recording does not say what they wear.
  models: { base: "/viewer-models/", file: "puck-models.glb" },
  texts: { goal: "GOAL", live: "LIVE, delayed" },
  // The buttons round the picture, in the site's own colours and font.
  // period, overtime: as in the bars of the scoreboard in the game
  ui: { period: "#d8b15d", overtime: "#a0daf1", accent: "#c9a35c", onAccent: "#141215", surface: "#111013", panel: "#1d1b21", line: "#37343d", ink: "#ece6da", muted: "#a49c90", font: "'Montserrat', system-ui, sans-serif" },
  credit: "Rinks by r_607. Puck models used with permission."
};

// adapters/mhl-page.js
var choices = () => createStore("mhl-viewer");
var getJson = async (url) => {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(response.status);
  return response.json();
};
function liveFeed(id) {
  const reader = window.MHLR.createReader();
  let next = 0, replay = null, missing = 0, moment = null;
  return {
    // Resolves to { replay, ended, fresh, moment }. ended: the game is over, and replay is the whole file if kept. fresh: there is something new.
    // moment: where in the recording the live picture is now, as the website says.
    async poll() {
      const asked = performance.now(), response = await fetch(`/api/live/${encodeURIComponent(id)}.mhlr?from=${next}`, { cache: "no-store" }), way = (performance.now() - asked) / 2;
      if (response.headers.get("X-MHL-Ended")) {
        const kept = (await response.json()).replay;
        const whole = kept && await fetch("/replays/" + encodeURIComponent(id) + ".mhlr");
        if (whole && whole.ok) return { ended: true, fresh: true, replay: await window.MHLR.read(await whole.arrayBuffer()) };
        return { ended: !replay || ++missing > 30, replay };
      }
      if (!response.ok) throw new Error("The live view is not available right now.");
      const said = Number(response.headers.get("X-MHL-Live") || NaN), came = performance.now() - way;
      const bytes2 = await response.arrayBuffer();
      moment = Number.isFinite(said) ? { ms: said, at: came } : null;
      if (bytes2.byteLength) {
        replay = await reader.push(bytes2);
        next = Number(response.headers.get("X-MHL-Next"));
      }
      return { ended: false, replay, moment, fresh: bytes2.byteLength > 0 };
    }
  };
}
function chatFeed(id, player, open) {
  let admin = null, last = "";
  const show = (answer) => {
    const text3 = JSON.stringify(answer);
    if (!open() || text3 === last) return;
    last = text3;
    player.chat(answer.recorded ? answer.messages : null, admin ? { hidden: answer.hidden, set } : null);
  };
  const set = async (message, hidden) => {
    const response = await fetch("/api/admin/replay-chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, message, hidden }) });
    if (!response.ok) throw new Error(response.status);
    show(await response.json());
  };
  return async () => {
    try {
      if (admin === null) admin = await getJson("/api/me").then((me) => !!me.admin, () => false);
      show(await getJson((admin ? "/api/admin/replay-chat?id=" : "/api/replays/chat?id=") + encodeURIComponent(id)));
    } catch (error) {
      console.warn("[replay] chat", error);
    }
  };
}
var gameName = ({ teams, pugNumber }) => teams && teams.blue && teams.red ? `${teams.blue.name} vs ${teams.red.name}` : pugNumber ? "PUG #" + pugNumber : "a PUG";
var wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var clips = (id) => ({
  account: async () => {
    const read = async (response) => {
      const answer = response.ok ? await response.json() : {};
      if (typeof answer.signedIn !== "boolean") throw new Error("No answer about the sign-in.");
      return answer;
    };
    const { on, signedIn, left } = await (window.MHL && MHL.ask ? MHL.ask("/api/clips/account", read) : fetch("/api/clips/account", { cache: "no-store" }).then(read));
    return on ? { signedIn, left, signIn: "/auth/steam?return=/replays" } : null;
  },
  share: ({ video, poster, from }, progress) => new Promise((done, failed) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/clips?game=${encodeURIComponent(id)}&from=${Math.round(from)}&poster=${poster.size}`);
    request.setRequestHeader("Content-Type", "application/x-mhl-clip");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(event.loaded / event.total);
    };
    request.onerror = () => failed(new Error("The clip could not be uploaded. Check your connection and try again."));
    request.onload = () => {
      let answer = {};
      try {
        answer = JSON.parse(request.responseText);
      } catch {
      }
      if (request.status === 200 && answer.url) done(answer);
      else failed(new Error(answer.error || "The clip could not be uploaded. Try again."));
    };
    request.send(new Blob([poster, video]));
  })
});
function openReplay({ root, query, close }) {
  const known = { game: "a PUG" };
  const analyst = createAnalyst("/replay-analysis.js"), player = createPlayer({
    root,
    theme: mhl_default,
    close,
    analyse: analyst.analyse,
    store: choices(),
    clips: query.get("id") ? clips(query.get("id")) : null,
    gameId: query.get("id") || "",
    site: "mhlwebsite.rtstudios.uk",
    logo: "/logo.webp",
    post: { game: () => known.game, captions: () => getJson("/api/auto-post") },
    filmName: `mhl-${String(query.get("id")).slice(0, 8)}`,
    clipName: (from) => `mhl-clip-${String(query.get("id") || query.get("live")).slice(0, 8)}-${Math.floor(from / 1e3)}s.mp4`
  });
  let open = true;
  watch(player, query, () => open, known).catch((error) => {
    console.error("[replay]", error);
    if (open) player.note("The replay stopped because of an error. Reload the page to try again.");
  });
  return { player, destroy() {
    open = false;
    player.destroy();
    analyst.stop();
  } };
}
async function watch(player, query, open, known) {
  let live = !!query.get("live"), replay = null, entry = null, feed = null, moment = null;
  const id = query.get("live") || query.get("id");
  try {
    if (!("DecompressionStream" in window)) throw new Error("This browser is too old to play replays. Update it and try again.");
    if (live) {
      feed = liveFeed(id);
      for (let i = 0, short2 = true; ; i++) {
        const got = await feed.poll();
        if (!open()) return;
        if (got.ended) live = false;
        replay = got.replay;
        moment = got.moment;
        if (replay && replay.segments.length && replay.duration) break;
        if (got.ended) throw new Error("That game has ended and no replay was kept.");
        if (i % 10 === 0) {
          const { delay, delaySeconds } = await getJson("/api/replays/active");
          short2 = delaySeconds < 90;
          player.note(`The live view runs ${delay} behind the game. Waiting for the first part…`);
        }
        await wait(short2 ? 1e3 : 1e4);
        if (!open()) return;
      }
    } else {
      const [response, entries] = await Promise.all([fetch("/replays/" + encodeURIComponent(id) + ".mhlr"), getJson("/api/replays").then((r) => r.replays).catch(() => [])]);
      if (!response.ok) throw new Error("That replay is not available.");
      replay = await window.MHLR.read(await response.arrayBuffer());
      if (!replay.segments.length || !replay.duration) throw new Error("This replay is empty.");
      entry = entries.find((e) => e.id === id) || null;
    }
  } catch (error) {
    if (open()) player.note(error.message || "Could not load the replay.");
    return;
  }
  if (!open()) return;
  let viewer;
  const quality = query.get("quality");
  const make = () => createViewer({ parent: player.stage, theme: mhl_default, models: mhl_default.models, sceneName: player.settings.values.scenery, quality: /^[0-4]$/.test(quality) ? Number(quality) : player.settings.values.quality, onQuality: () => player.settings.show() });
  try {
    viewer = await make();
  } catch (error) {
    if (open()) player.note(/not available/.test(error.message) ? "The 3D view is not available right now." : "This browser cannot show 3D graphics.");
    return;
  }
  if (!open()) return viewer.dispose();
  if (viewer.usesModels && mhl_default.credit) player.credit(mhl_default.credit);
  if (entry) known.game = gameName(entry);
  const sure = entry && entry.teams || {}, teams = Object.fromEntries(["blue", "red"].map((t) => [t, sure[t] ? { name: sure[t].name, color: sure[t].color, logo: sure[t].logo } : { name: mhl_default.teams[t].name }]));
  let convert = mhlAdapter();
  const game = convert(replay, { live, teams });
  viewer.setGame(game);
  await Promise.race([viewer.ready, wait(8e3)]);
  if (!open()) return viewer.dispose();
  player.note("");
  if (live) player.follow(moment);
  const from = query.get("t");
  player.start({ viewer, remake: make, game, live, from: /^\d{1,9}$/.test(from || "") ? Number(from) : null, goals: query.get("play") === "goals" });
  const chat = chatFeed(id, player, open);
  chat();
  let failed = false, chatAt = performance.now();
  while (live) {
    await wait(failed ? 5e3 : 1e3);
    if (!open()) return;
    try {
      const got = await feed.poll();
      if (!open()) return;
      if (got.ended) {
        live = false;
        convert = mhlAdapter();
      }
      failed = false;
      if (got.replay && got.replay.duration) replay = got.replay;
      if (live) player.follow(got.moment);
      if (got.fresh || !live) player.update(convert(replay, { live, teams }), live);
      if (!live || performance.now() - chatAt > 4e3) {
        chatAt = performance.now();
        chat();
      }
    } catch {
      failed = true;
    }
  }
}
export {
  gameName,
  openReplay
};
