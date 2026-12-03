// A power-up charge: the caster plants his feet and screams, pebbles lift off the floor, and a tongue-flicker
// aura of golden light builds up around his whole body until it surges once and settles into a roaring burn.
import { Particles, Lights, P, Rng, fit, flare, band, clamp, smooth, seg, ease, rand, noise2, TAU, WHITE, hex, mix } from "../../core/index.js";
import { zigzag, crackle } from "../lightning/_lib.js";

export const meta = {
  name: "Power aura",
  desc: "Feet planted, he roars: rocks lift off a cracking floor, a golden aura climbs his body, surges in a flash and shockwave, burns steady, then dies away.",
  tags: ["status", "aura", "charge", "power-up", "buff", "actor", "one-shot"],
  size: [200, 170],
  origin: [100, 138],
  duration: 4.1,
  loop: false,
  fps: 30,
  bg: "ground",
  actor: 2,
  options: {
    palette: ["#2a1000", "#7a3200", "#c46a00", "#ffa600", "#ffd23a", "#ffee80", "#fff8c8", "#ffffff"],
    sparks: ["#ffffff", "#fff3a0", "#ffd23a", "#ff9a00"],
    seed: 7,
  },
};

// timeline
const T_GATHER = 0.25, T_SURGE = 1.9, T_SETTLE = 2.25, T_FADE = 3.2;

const SET = { turn: 1, crouch: 5, lean: 0, fx: -11, fy: -13, bx: 11, by: -13, ffx: -10, fbx: 10 };
const JOLT = { ...SET, crouch: 6, fy: -12, by: -12 };
const FLEX = { turn: 1, crouch: 3, lean: -1, fx: -13, fy: -27, bx: 13, by: -27, ffx: -11, fbx: 11, y: 0 };
const poses = [[-0.3, { turn: 0.5, crouch: 2 }], [0, SET]];
for (let t = 0.3, i = 0; t < T_SURGE - 0.05; t += 0.07, i++) poses.push([t, i % 2 ? SET : JOLT, "snap"]);
poses.push([T_SURGE, FLEX, "snap"], [T_SURGE + 0.5, { ...FLEX, crouch: 4, fy: -25, by: -25 }], [T_FADE, { ...FLEX, crouch: 4, fy: -25, by: -25 }], [4.0, { turn: 0.5 }]);
export const act = {
  onBody: true,
  follow: 0,
  poses,
  hits: [{ t: T_SURGE, stop: 0.1, shake: 0.35, amp: 2, target: false }],
  dust: [{ t: T_SURGE, x: 12, n: 8, dir: 1 }, { t: T_SURGE, x: -12, n: 8, dir: -1 }],
};

// ---- the silhouette and a distance field round it. Flames lick further up than down, so distance upward is
// shortened: the aura grows tall like a flame.
const PAD = 26, fields = new WeakMap();
function fieldOf(A) {
  let f = fields.get(A.mask);
  if (f) return f;
  const m = A.mask, on = (x, y) => x >= 0 && y >= 0 && x < m.w && y < m.h && m.data[y * m.w + x];
  const edge = [];
  for (let y = 0; y < m.h; y++)
    for (let x = 0; x < m.w; x++) if (on(x, y) && (!on(x - 1, y) || !on(x + 1, y) || !on(x, y - 1) || !on(x, y + 1))) edge.push([x, y]);
  const x0 = A.x - PAD, y0 = A.y - PAD * 2.2 | 0, x1 = A.x + m.w + PAD, y1 = A.y + m.h + 3;
  const W = x1 - x0, H = y1 - y0, d = new Float32Array(W * H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const lx = x0 + i - A.x, ly = y0 + j - A.y;
      if (on(lx, ly)) { d[j * W + i] = -1; continue; }
      let best = 1e9;
      for (const [ex, ey] of edge) {
        const dx = lx - ex, dy = ly - ey, s = dy < 0 ? 0.42 : 1.15, v = dx * dx + dy * dy * s * s;
        if (v < best) best = v;
      }
      d[j * W + i] = Math.sqrt(best);
    }
  f = { x0, y0, x1, y1, W, H, d };
  fields.set(A.mask, f);
  return f;
}

// stones ready to lift: where they lie, when they let go, how high they float
const STONES = Array.from({ length: 16 }, (_, i) => ({
  x: (rand(i, 1) - 0.5) * 84 + (rand(i, 2) > 0.5 ? 6 : -6),
  s: 1 + Math.floor(rand(i, 3) * 3),
  at: 0.45 + rand(i, 4) * 1.1,
  h: 10 + rand(i, 5) * 40,
  ph: rand(i, 6) * TAU,
}));

export function create(o) {
  const C = fit(o.palette, 8), R = new Rng(o.seed), floor = () => 0, A = o.actor;
  const ps = new Particles({ rng: R, ground: floor, sparks: o.sparks.map(hex) }), lights = new Lights();
  const ax = A.x + A.w / 2, top = A.y, mid = A.y + A.h * 0.45, base = A.y + A.h;
  let t = 0, surged = false, ring = [], kicked = 0;
  // 0 before the charge, up to 1 at full burn; 'surge' is the one big swell
  const level = () => smooth(T_GATHER, T_SURGE, t) * 0.7 + (t >= T_SURGE ? 0.3 : 0);
  const fade = () => 1 - smooth(T_FADE, meta.duration - 0.1, t);
  const surge = () => (t < T_SURGE ? 0 : Math.exp(-(t - T_SURGE) / 0.22));

  // the aura itself, shaded per pixel from the distance round the body
  const flame = (p) => {
    const f = fieldOf(A), k = level() * fade(), s = surge();
    if (k < 0.02) return;
    const R0 = (2.5 + 11 * k + 14 * s) * 1.5, spd = 9 + 8 * k, tt = t * spd;
    p.shade(f.x0, f.y0, f.x1, f.y1, (x, y, out) => {
      const dd = f.d[(Math.floor(y) - f.y0) * f.W + (Math.floor(x) - f.x0)];
      if (dd === undefined || dd < 0) return;
      // licking flame: noise scrolling upward, taller towards the head
      const rise = clamp((base - y) / A.h), n = noise2(x * 0.16, y * 0.1 + tt * 0.45, o.seed) * 0.55 + noise2(x * 0.4, y * 0.26 + tt * 0.9, o.seed + 5) * 0.45;
      const th = R0 * (0.62 + 0.55 * n) * (0.75 + 0.5 * rise) * (y > base - 2 ? 0.55 : 1);
      if (dd > th) return;
      const q = dd / th;
      out.c = q < 0.2 ? WHITE : q < 0.45 ? C[6] : q < 0.72 ? C[5] : q > 0.88 ? C[3] : C[4];
      out.a = q < 0.72 ? 1 : 0.55 * (1 - (q - 0.72) / 0.28) + 0.25;
      out.l = C[4];
      out.k = 0.05 * (1 - q);
    });
  };

  return {
    update(dt) {
      const prev = t;
      t += dt;
      const k = level() * fade(), live = t > T_GATHER && fade() > 0.02;
      if (live) {
        // streaks of light rising along the whole body, quicker and denser as the power builds
        for (let acc = (10 + 90 * k + 160 * surge()) * dt; acc > 0; acc--) {
          if (acc < 1 && !R.chance(acc)) break;
          const x = ax + R.range(-14, 14) * (0.6 + 0.4 * k), y = R.range(top + 6, base - 2);
          ps.spawn(R.chance(0.7) ? P.MOTE : P.SPARK, x, y, R.range(-6, 6), -R.range(70, 150) * (0.6 + 0.6 * k), R.range(0.25, 0.55), R.pick([C[6], C[5], C[4]]), R.range(0.8, 1.3));
        }
        // hot motes drifting off the top of the flame
        if (R.chance((4 + 26 * k) * dt)) ps.spawn(P.EMBER, ax + R.range(-12, 12), top + R.range(-14, 4), R.range(-8, 8), -R.range(14, 30), R.range(0.5, 1), R.pick([C[5], C[4], C[3]]), R.range(0.9, 1.4));
        // wind kicked off the floor: dust blown out sideways while the aura burns
        if (R.chance((3 + 24 * k) * dt)) {
          const s = R.sign();
          ps.spawn(P.DUST, ax + s * R.range(6, 18), -1, s * R.range(30, 80) * (0.6 + k), -R.range(4, 14), R.range(0.35, 0.65), mix(hex("#7a6a58"), C[2], 0.35), R.range(2, 3.6));
        }
        if (R.chance((1 + 5 * k) * dt)) ps.spawn(P.STAR, ax + R.range(-18, 18), R.range(top - 4, base - 6), 0, -R.range(4, 12), R.range(0.2, 0.4), C[6], R.range(1, 2));
      }
      // the surge: flash, shockwave, a spray of sparks up and out
      if (!surged && t >= T_SURGE) {
        surged = true;
        lights.add(ax, mid, 120, C[4], 0.85, 0.55);
        lights.add(ax, mid, 36, WHITE, 0.7, 0.1);
        for (let i = 0; i < 80; i++) {
          const a = R.range(Math.PI * 1.05, Math.PI * 1.95), sp = R.range(120, 340);
          ps.spawn(R.chance(0.3) ? P.MOTE : P.SPARK, ax + R.range(-8, 8), base - 4, Math.cos(a) * sp * 0.6, Math.sin(a) * sp, R.range(0.3, 0.7), R.pick([C[7], C[6], C[5]]), R.range(0.8, 1.4));
        }
        for (let i = 0; i < 10; i++) ps.spawn(P.DUST, ax + R.range(-6, 6), -1, R.sign() * R.range(60, 140), -R.range(2, 10), R.range(0.5, 0.9), mix(hex("#7a6a58"), C[2], 0.3), R.range(3, 5));
        ring.push(t, t + 0.18);
      }
      // the floor trembles all through the charge: a little grit hops off it
      if (t > 0.1 && t < T_SURGE && prev <= t && R.chance((6 + 20 * level()) * dt)) {
        const x = ax + R.range(-36, 36);
        ps.spawn(P.GRIT, x, -1, R.range(-10, 10), -R.range(25, 70), R.range(0.4, 0.8), C[2], 1);
      }
      ps.update(dt);
      lights.update(dt);
    },

    drawBack(p) {
      const k = level() * fade(), s = surge();
      if (t > 0.05 && k > 0.01) {
        // a pool of gold light on the floor and a taller soft glow behind the body
        p.glow(ax, -2, 36 + 34 * k + 30 * s, C[3], 0.2 + 0.32 * k + 0.3 * s);
        p.glow(ax, mid, 22 + 30 * k, C[4], 0.12 + 0.3 * k + 0.25 * s);
        // far half of the floor rings
        for (let i = 0; i < ring.length; i += 2) {
          const q = (t - ring[i]) / 0.55;
          if (q > 0 && q < 1) band(p, ax, 0, 6 + 70 * ease.outCubic(q), 0.18, 1.6 * (1 - q) + 0.5, (1 - q) * 0.9, [C[3], C[5], C[6]], (g) => Math.sin(g) < 0);
        }
      }
      // cracks spreading out from under the feet as the charge builds
      if (t > 0.15 && fade() > 0.02) {
        const reach = 14 + 38 * smooth(0.15, T_SURGE, t) + (t > T_SURGE ? 8 : 0), heat = 0.35 + 0.65 * k;
        for (let c = 0; c < 8; c++) {
          const dir = c % 2 ? 1 : -1, len = reach * (0.45 + 0.55 * rand(c, 11));
          let x = ax + dir * (4 + (c >> 1) * 2), y = 0.5;
          for (let j = 0; j < len; j += 1.5) {
            const nx = x + dir * 1.5, ny = clamp(y + (rand(c, j, 12) - 0.5) * 1.6, 0, 3);
            p.line(x, y, nx, ny, j < len * 0.45 && heat > 0.55 ? C[5] : j < len * 0.8 && heat > 0.4 ? C[3] : C[1], fade());
            x = nx; y = ny;
          }
        }
      }
      // the flame behind the body: a tall wide pale flicker
      flame(p);
      ps.draw(p, "back");
    },

    draw(p) {
      const k = level() * fade(), s = surge(), f = Math.floor(t * 30 + 1e-4);
      const sh = t > 0.2 && t < T_SURGE ? (f % 2 ? 1 : -1) * Math.min(1, level() * 1.3) * 0.6 : 0;
      // body: lit gold along the rim, flickering
      if (k > 0.05) {
        const fd = fieldOf(A);
        p.shade(fd.x0, fd.y0, fd.x1, fd.y1, (x, y, out) => {
          const dd = fd.d[(Math.floor(y) - fd.y0) * fd.W + (Math.floor(x) - fd.x0)];
          if (dd !== -1) return;
          // just inside the edge: find if a neighbour is outside
          const nb = (dx, dy) => fd.d[(Math.floor(y) + dy - fd.y0) * fd.W + (Math.floor(x) + dx - fd.x0)] !== -1;
          if (nb(-1, 0) || nb(1, 0) || nb(0, -1) || nb(0, 1)) { out.c = k > 0.5 ? C[6] : C[5]; out.a = Math.min(1, k * 1.4); }
        });
      }
      // lightning crawling over the aura, lashing harder as it grows
      if (k > 0.3) {
        const n = k > 0.75 ? 2 : 1;
        for (let i = 0; i < n; i++) {
          const q = new Rng(o.seed * 977 + f * 13 + i);
          if (!q.chance(0.35 + 0.4 * k + 0.4 * s)) continue;
          const a = q.range(0, TAU), r0 = 8, x0 = ax + Math.cos(a) * 11, y0 = mid + Math.sin(a) * 22, l = q.range(8, 18) * (0.6 + k + s);
          crackle(p, zigzag(q, x0, y0, x0 + Math.cos(a) * l, y0 + Math.sin(a) * l * 0.6, 0.45, 0.2), 0.55 + 0.4 * k, C, 0.25);
        }
      }
      // pebbles torn off the floor: they let go one by one, rise, wobble and hang there glowing
      for (const [i, st] of STONES.entries()) {
        const age = t - st.at;
        const floorX = ax + st.x;
        let x = floorX, y = -1, lit = 0;
        if (age > 0) {
          const u = ease.outCubic(clamp(age / 0.7));
          const dropOff = t > T_FADE ? ease.inQuad(clamp((t - T_FADE) / 0.55)) : 0;
          y = -1 - st.h * u * (1 - dropOff) + Math.sin(t * 3 + st.ph) * 1.4 * u;
          x = floorX + Math.sin(t * 2.2 + st.ph) * 1.6 * u;
          lit = u * (1 - dropOff);
        } else if (t > st.at - 0.25) { y = -1 - (f % 2) * 0.5; }
        if (t > T_FADE + 0.6 && y > -2 || fade() <= 0.02) continue;
        const sz = st.s, c = lit > 0.5 ? C[5] : lit > 0.1 ? C[3] : hex("#6b5a4a");
        p.rect(x - sz / 2, y - sz, sz, sz, hex("#3a2c24"));
        p.rect(x - sz / 2, y - sz, Math.max(1, sz - 1), Math.max(1, sz - 1), c);
        p.px(x - sz / 2, y - sz, lit > 0.3 ? C[7] : hex("#9a8a78"));
        if (lit > 0.3) p.glow(x, y - sz / 2, 4 + sz, C[4], 0.22 * lit);
      }
      // the surge: hero flash, flare and the shockwave's near half
      if (t >= T_SURGE) {
        const a = t - T_SURGE;
        if (a < 0.06) p.mask(A.mask, A.x, A.y, a < 0.03 ? WHITE : C[7]);
        if (a < 0.28) flare(p, ax, mid, 54 * Math.pow(1 - a / 0.28, 1.3), 1 - a / 0.28, C);
        for (let i = 0; i < ring.length; i += 2) {
          const q = (t - ring[i]) / 0.55;
          if (q > 0 && q < 1) band(p, ax, 0, 6 + 70 * ease.outCubic(q), 0.18, 1.6 * (1 - q) + 0.5, (1 - q) * 0.9, [C[3], C[5], C[6]], (g) => Math.sin(g) >= 0);
        }
      }
      // heat shimmer sparks at the floor line while he burns
      if (k > 0.2) for (let i = 0; i < 4; i++) {
        const x = ax + (rand(i, f >> 2, 31) - 0.5) * 34, y = -1 - rand(i, f >> 2, 32) * 3;
        p.dot(x, y, C[6], 0.7 * k);
      }
      ps.draw(p, "front");
      lights.draw(p);
    },
  };
}
