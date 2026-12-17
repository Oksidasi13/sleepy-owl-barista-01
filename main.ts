// Brewed to Perfection — a sleepy owl barista's first (crooked) latte art.
// Node stdlib only: hand-rolled rasterizer + PNG encoder (zlib deflate).
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const W = 1024, H = 1024;
const px = new Uint8Array(W * H * 4);
type C = [number, number, number, number?];
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function blend(x: number, y: number, c: C, cov: number) {
  if (x < 0 || y < 0 || x >= W || y >= H || cov <= 0) return;
  const a = clamp(cov) * ((c[3] ?? 255) / 255);
  const i = (y * W + x) * 4;
  px[i] = Math.round(lerp(px[i], c[0], a));
  px[i + 1] = Math.round(lerp(px[i + 1], c[1], a));
  px[i + 2] = Math.round(lerp(px[i + 2], c[2], a));
  px[i + 3] = 255;
}
// SDF-ish filled ellipse (rotated), soft edge
function ellipse(cx: number, cy: number, rx: number, ry: number, c: C, rot = 0) {
  const R = Math.max(rx, ry) + 3, cos = Math.cos(-rot), sin = Math.sin(-rot);
  for (let y = Math.floor(cy - R); y <= cy + R; y++)
    for (let x = Math.floor(cx - R); x <= cx + R; x++) {
      const dx = x - cx, dy = y - cy;
      const u = (dx * cos - dy * sin) / rx, v = (dx * sin + dy * cos) / ry;
      const d = Math.sqrt(u * u + v * v);
      blend(x, y, c, clamp((1 - d) * Math.min(rx, ry) * 0.9 + 0.5));
    }
}
const circle = (x: number, y: number, r: number, c: C) => ellipse(x, y, r, r, c);
function capsule(x1: number, y1: number, x2: number, y2: number, w: number, c: C) {
  const minx = Math.floor(Math.min(x1, x2) - w - 3), maxx = Math.ceil(Math.max(x1, x2) + w + 3);
  const miny = Math.floor(Math.min(y1, y2) - w - 3), maxy = Math.ceil(Math.max(y1, y2) + w + 3);
  const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy || 1;
  for (let y = miny; y <= maxy; y++)
    for (let x = minx; x <= maxx; x++) {
      const t = clamp(((x - x1) * dx + (y - y1) * dy) / len2);
      const d = Math.hypot(x - (x1 + dx * t), y - (y1 + dy * t));
      blend(x, y, c, clamp(w - d + 0.5));
    }
}
function poly(pts: [number, number][], c: C) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minx = Math.floor(Math.min(...xs)), maxx = Math.ceil(Math.max(...xs));
  const miny = Math.floor(Math.min(...ys)), maxy = Math.ceil(Math.max(...ys));
  for (let y = miny; y <= maxy; y++)
    for (let x = minx; x <= maxx; x++) {
      let inside = 0;
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const X = x + ox, Y = y + oy; let inn = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [xi, yi] = pts[i], [xj, yj] = pts[j];
          if ((yi > Y) !== (yj > Y) && X < ((xj - xi) * (Y - yi)) / (yj - yi) + xi) inn = !inn;
        }
        if (inn) inside++;
      }
      blend(x, y, c, inside / 4);
    }
}
function strokePath(pts: [number, number][], w: number, c: C) {
  for (let i = 0; i < pts.length - 1; i++) capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], w, c);
}
function bez(p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number], w0: number, w1: number, c: C, n = 60) {
  let prev: [number, number] | null = null;
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const x = u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0];
    const y = u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1];
    if (prev) capsule(prev[0], prev[1], x, y, lerp(w0, w1, t), c);
    prev = [x, y];
  }
}
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, w: number, c: C) {
  const pts: [number, number][] = [];
  const n = 64;
  for (let i = 0; i <= n; i++) { const a = lerp(a0, a1, i / n); pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); }
  strokePath(pts, w, c);
}
function rrect(x: number, y: number, w: number, h: number, r: number, c: C) {
  poly([[x + r, y], [x + w - r, y], [x + w, y + r], [x + w, y + h - r], [x + w - r, y + h], [x + r, y + h], [x, y + h - r], [x, y + r]], c);
  circle(x + r, y + r, r, c); circle(x + w - r, y + r, r, c); circle(x + r, y + h - r, r, c); circle(x + w - r, y + h - r, r, c);
}
// tiny 5x7 block font for the chalk sign
const FONT: Record<string, string[]> = {
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  s: ["01111", "10000", "01110", "00001", "00001", "10001", "01110"],
  t: ["00100", "00100", "01110", "00100", "00100", "00101", "00010"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};
function text(s: string, x: number, y: number, scale: number, c: C) {
  let cx = x;
  for (const ch of s) {
    const g = FONT[ch] ?? FONT[" "];
    for (let r = 0; r < 7; r++) for (let col = 0; col < 5; col++)
      if (g[r][col] === "1") rrect(cx + col * scale, y + r * scale, scale - 1, scale - 1, 2, c);
    cx += 6 * scale;
  }
}

// ---------- palette ----------
const INK: C = [74, 44, 32];
const CREAM: C = [255, 243, 219];
const BROWN: C = [146, 94, 58];
const BROWN_D: C = [110, 66, 40];
const BROWN_L: C = [183, 130, 84];
const TEAL: C = [62, 128, 122];
const TEAL_D: C = [44, 96, 92];
const TERRA: C = [214, 105, 72];
const PINK: C = [244, 164, 150];
const COFFEE: C = [96, 54, 32];
const FOAM: C = [255, 238, 205];

// ---------- cafe background ----------
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const t = y / H;
    blend(x, y, [Math.round(lerp(250, 238, t)), Math.round(lerp(222, 178, t)), Math.round(lerp(178, 128, t))], 1);
  }
// arched sunrise window, left
rrect(56, 92, 268, 470, 120, [255, 196, 130]);
rrect(76, 112, 228, 430, 104, [255, 224, 168]);
circle(190, 300, 66, [255, 176, 92]);
capsule(190, 116, 190, 540, 7, [160, 98, 62]);
capsule(80, 330, 300, 330, 7, [160, 98, 62]);
arc(190, 220, 128, 128, Math.PI, 2 * Math.PI, 9, [160, 98, 62]);
// hanging lamps
for (const lx of [470, 700, 920]) {
  capsule(lx, 0, lx, 74, 4, INK);
  poly([[lx - 46, 118], [lx + 46, 118], [lx + 22, 72], [lx - 22, 72]], TEAL_D);
  circle(lx, 126, 17, [255, 214, 120]);
  circle(lx, 126, 44, [255, 214, 120, 46]);
}
// chalk sign: the gag's setup
rrect(724, 168, 252, 118, 14, [92, 62, 44]);
rrect(738, 182, 224, 90, 10, [64, 82, 76]);
text("1st", 782, 192, 5, CREAM);
text("LATTE!", 752, 236, 5, [255, 214, 140]);
// shelf with jars, right-mid (kept quiet)
rrect(742, 356, 240, 16, 6, [150, 96, 60]);
for (const [jx, jc] of [[776, TERRA], [842, TEAL], [908, [226, 170, 92]]] as [number, C][]) {
  rrect(jx - 24, 292, 48, 64, 10, jc);
  rrect(jx - 26, 282, 52, 14, 6, BROWN_D);
  ellipse(jx, 326, 13, 17, [255, 243, 219, 190]);
}
// counter
poly([[0, 806], [1024, 772], [1024, 1024], [0, 1024]], [166, 104, 64]);
poly([[0, 806], [1024, 772], [1024, 812], [0, 848]], [196, 132, 82]);
for (let i = 0; i < 5; i++) capsule(0, 884 + i * 34, 1024, 850 + i * 34, 3, [140, 84, 50, 160]);
ellipse(512, 1010, 620, 130, [120, 70, 40, 70]);

// ---------- the owl (tiny, but the star) ----------
ellipse(430, 856, 240, 42, [90, 50, 30, 90]); // soft shadow on counter
// ruffled ear tufts + stray head feathers (behind body)
for (const [x1, y1, x2, y2, w] of [
  [302, 254, 262, 182, 20], [348, 228, 340, 176, 15], [428, 212, 442, 168, 12],
  [514, 228, 544, 180, 15], [560, 254, 602, 190, 20], [602, 302, 652, 272, 14],
  [260, 308, 208, 290, 13],
] as [number, number, number, number, number][]) capsule(x1, y1, x2, y2, w, BROWN_D);
// body: one round egg
ellipse(430, 540, 252, 322, BROWN);
ellipse(430, 540, 252, 322, [0, 0, 0, 0]); // no-op keep order obvious
// feather scallops on the sides
for (let row = 0; row < 5; row++)
  for (const sx of [218, 642]) {
    const yy = 430 + row * 78;
    arc(sx, yy, 34, 26, 0.15 * Math.PI, 0.85 * Math.PI, 6, [BROWN_D[0], BROWN_D[1], BROWN_D[2], 150]);
  }
// belly
ellipse(430, 650, 168, 212, [246, 222, 182]);
// face disc (heart-ish cream mask)
ellipse(430, 368, 196, 172, CREAM);
ellipse(348, 356, 104, 118, CREAM);
ellipse(512, 356, 104, 118, CREAM);
poly([[352, 452], [508, 452], [430, 548]], CREAM);
// brow tufts, droopy (soft, not angry)
capsule(288, 290, 384, 274, 9, BROWN_L);
capsule(572, 290, 476, 274, 9, BROWN_L);
// eyes: left half-shut (the sleepy one), right wide-but-droopy, both looking down at the mug
circle(350, 372, 52, [255, 255, 255]);
circle(512, 372, 52, [255, 255, 255]);
// right eye open, gaze down-right toward the pour
circle(528, 388, 34, [46, 30, 24]);
circle(540, 376, 11, [255, 255, 255]);
circle(518, 400, 5, [255, 255, 255, 200]);
// left eye: half-shut — pupil peeking under a heavy cream lid
circle(354, 394, 27, [46, 30, 24]);
ellipse(350, 338, 56, 40, CREAM); // lid blanket, same tone as face
arc(350, 342, 48, 40, 0.12 * Math.PI, 0.88 * Math.PI, 7, INK); // lid edge
for (const lx of [322, 378]) capsule(lx, 380, lx - 5, 394, 4, INK); // sleepy lashes
// right droopy lid line
arc(512, 356, 54, 44, 1.08 * Math.PI, 1.92 * Math.PI, 7, INK);
capsule(462, 330, 562, 322, 9, [232, 196, 152, 220]);
// beak: small, earnest, slightly open with concentration
poly([[402, 438], [458, 438], [430, 478]], [240, 150, 62]);
poly([[414, 452], [446, 452], [430, 478]], [214, 118, 48]);
// blush
ellipse(292, 452, 38, 22, [PINK[0], PINK[1], PINK[2], 190], -0.2);
ellipse(568, 452, 38, 22, [PINK[0], PINK[1], PINK[2], 190], 0.2);
// sleepy Zzz drifting up-left
const zcol: C = [96, 120, 170, 225];
strokePath([[196, 210], [238, 210], [198, 252], [240, 252]], 8, zcol);
strokePath([[150, 150], [184, 150], [152, 184], [186, 184]], 7, [96, 120, 170, 180]);
strokePath([[116, 104], [142, 104], [118, 130], [144, 130]], 6, [96, 120, 170, 140]);

// ---------- apron ----------
capsule(352, 512, 316, 612, 15, TEAL_D); // neck straps
capsule(508, 512, 544, 612, 15, TEAL_D);
poly([[318, 596], [542, 596], [584, 852], [276, 852]], TEAL);
ellipse(430, 852, 154, 26, TEAL);
poly([[318, 596], [542, 596], [552, 648], [308, 648]], TEAL_D); // bib band
circle(352, 622, 9, [255, 214, 140]);
circle(508, 622, 9, [255, 214, 140]);
// pocket with a tiny spoon + heart stitch
rrect(372, 736, 116, 92, 14, TEAL_D);
rrect(372, 736, 116, 20, 9, [36, 80, 76]);
capsule(462, 742, 486, 690, 7, [205, 212, 218]);
ellipse(490, 682, 13, 18, [222, 230, 236], 0.5);
// stitched mini heart on pocket (neat — unlike the latte)
{
  const pts: [number, number][] = [];
  for (let i = 0; i <= 40; i++) {
    const t = (i / 40) * Math.PI * 2;
    const hx = 16 * Math.sin(t) ** 3;
    const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push([424 + hx * 1.15, 786 - hy * 1.15]);
  }
  poly(pts, [255, 214, 140]);
}
// waist ties + bow at the side
capsule(292, 690, 238, 716, 11, TEAL_D);
ellipse(226, 700, 30, 17, TEAL_D, -0.6);
ellipse(226, 734, 30, 17, TEAL_D, 0.6);
circle(240, 717, 11, TEAL);

// ---------- wings ----------
// left wing resting on the counter, steadying everything
ellipse(238, 692, 48, 118, BROWN_D, 0.32);
ellipse(254, 672, 30, 88, BROWN, 0.32);
for (let i = 0; i < 3; i++) arc(214 + i * 8, 742 + i * 26, 30, 20, 0.1 * Math.PI, 0.9 * Math.PI, 5, [90, 54, 32, 170]);
// feet peeking under the apron
for (const fx of [352, 508]) {
  ellipse(fx, 884, 44, 18, [240, 150, 62]);
  for (const toe of [-24, 0, 24]) capsule(fx + toe, 884, fx + toe * 1.25, 902, 7, [214, 118, 48]);
}
// right wing reaching out to the pitcher
bez([596, 620], [676, 580], [700, 512], [716, 468], 44, 30, BROWN_D);
bez([596, 612], [668, 568], [694, 508], [710, 466], 32, 21, BROWN);

// ---------- milk pitcher, tilted mid-pour ----------
ellipse(772, 846, 210, 30, [90, 50, 30, 80]); // mug shadow (under mug, drawn early)
{
  // jug body, rotated ~ -38deg about (742,452): build in local space, rotate points
  const cx = 742, cy = 452, ang = -0.66, ca = Math.cos(ang), sa = Math.sin(ang);
  const R = (x: number, y: number): [number, number] => [cx + x * ca - y * sa, cy + x * sa + y * ca];
  poly([R(-72, -64), R(72, -64), R(56, 88), R(-56, 88)], [196, 206, 214]); // steel body
  poly([R(-72, -64), R(-30, -64), R(-24, 88), R(-56, 88)], [226, 234, 240]); // highlight
  poly([R(38, -64), R(72, -64), R(56, 88), R(30, 88)], [158, 172, 184]); // shade
  // spout lip pointing down-right toward the mug
  poly([R(52, -72), R(112, -38), R(70, -22)], [210, 220, 228]);
  // milk surface inside the rim
  const rim: [number, number][] = [];
  for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 2; rim.push(R(Math.cos(a) * 70, -64 + Math.sin(a) * 17)); }
  poly(rim, [255, 250, 238]);
  // handle arc on the upper-left, wing tip gripping it
  const hp: [number, number][] = [];
  for (let i = 0; i <= 32; i++) { const a = lerp(-1.55, 1.55, i / 32); hp.push(R(-70 - (1 - Math.cos(a)) * 20, Math.sin(a) * 44)); }
  strokePath(hp, 9, [150, 164, 176]);
  // wing-tip feathers over the handle
  ellipse(700, 452, 34, 26, BROWN_D, -0.6);
  ellipse(708, 444, 24, 17, BROWN, -0.6);
}
// the pour: one wobbly white ribbon (sleepy hand!) from spout tip to coffee
bez([836, 476], [852, 584], [814, 650], [802, 714], 10, 6, [255, 250, 238]);
bez([836, 476], [846, 582], [810, 648], [800, 712], 4, 3, [255, 255, 255]);
circle(868, 566, 7, [255, 250, 238]); // stray droplets
circle(852, 660, 5, [255, 250, 238]);

// ---------- the mug + crooked heart (the payoff) ----------
// saucer
ellipse(772, 918, 238, 40, [246, 226, 196]);
ellipse(772, 910, 238, 40, CREAM);
ellipse(772, 908, 168, 27, [238, 214, 182]);
// handle (behind body edge, right side)
arc(946, 812, 62, 76, -1.25, 1.25, 24, TERRA);
arc(946, 812, 62, 76, -1.25, 1.25, 10, [232, 138, 104]);
// body
poly([[592, 724], [952, 724], [922, 902], [622, 902]], TERRA);
ellipse(772, 900, 150, 24, TERRA);
poly([[592, 724], [668, 724], [656, 902], [622, 902]], [232, 138, 104]); // highlight band
poly([[886, 724], [952, 724], [922, 902], [868, 902]], [186, 84, 56]); // shade
poly([[600, 826], [944, 826], [936, 862], [608, 862]], [255, 236, 205, 235]); // cream stripe
// rim + coffee surface
ellipse(772, 724, 182, 54, [255, 240, 218]);
ellipse(772, 724, 164, 45, COFFEE);
ellipse(772, 720, 164, 45, [112, 66, 40, 120]);
// THE crooked heart: one huge lobe, one tiny lobe, tail bent sideways, squashed by perspective
{
  const pts: [number, number][] = [];
  for (let i = 0; i <= 90; i++) {
    const t = (i / 90) * Math.PI * 2;
    let hx = 16 * Math.sin(t) ** 3;
    let hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    if (hx < 0) hx *= 1.3; else hx *= 0.68;           // lopsided lobes
    if (hy < -4) hx += (-hy - 4) * 0.75;              // tail kicks sideways
    pts.push([756 + hx * 4.7, 718 - hy * 2.55]);      // gently flattened on the coffee
  }
  poly(pts.map(([x, y]) => [x + 4, y + 5] as [number, number]), [70, 38, 22, 160]); // foam shadow
  poly(pts, FOAM);
  // foam wobble dots trailing off the bent tail
  circle(884, 748, 9, FOAM); circle(910, 756, 6, FOAM); circle(660, 700, 7, FOAM);
  // pour landing ripple
  arc(802, 714, 15, 5, 0, Math.PI * 2, 3, [255, 244, 220, 180]);
}
// one short steam curl above the mug's left rim (faint, never a second pour)
bez([646, 668], [628, 632], [664, 612], [648, 578], 5, 3, [255, 255, 255, 95]);
// a few sparkles of morning pride
for (const [sx, sy, s] of [[612, 300, 16], [664, 392, 12], [150, 640, 13]] as [number, number, number][]) {
  capsule(sx - s, sy, sx + s, sy, 4, [255, 214, 120, 220]);
  capsule(sx, sy - s, sx, sy + s, 4, [255, 214, 120, 220]);
}
// gentle vignette
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const d = Math.hypot(x - 512, y - 500) / 760;
    if (d > 0.72) blend(x, y, [96, 52, 30], clamp((d - 0.72) * 0.55) * 0.35);
  }

// ---------- PNG encode ----------
function crc32(buf: Uint8Array): number {
  let table = (crc32 as any)._t as Int32Array | undefined;
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c; }
    (crc32 as any)._t = table;
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), Buffer.from(data)]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const raw = Buffer.alloc(H * (1 + W * 4));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 4)] = 0;
  raw.set(px.subarray(y * W * 4, (y + 1) * W * 4), y * (1 + W * 4) + 1);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", new Uint8Array(0)),
]);
mkdirSync("/output", { recursive: true });
try { writeFileSync("/output/entry.png", png); } catch { /* local run: fall through */ }
mkdirSync("output", { recursive: true });
writeFileSync("output/entry.png", png);
console.log(`wrote output/entry.png ${png.length} bytes ${W}x${H}`);
