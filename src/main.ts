import { listen } from "@tauri-apps/api/event";
import { loadAll, drawFrame, frameAt, widthFor, dockedSide, type Anim, type AnimName } from "./sprites";
import { loadRig, drawRig, restPaw, newPaw, type Rig, type Scene } from "./rig";

const IDLE_AFTER_MS = 8_000;   // no input for this long -> idle behaviour
const PAW_DOWN_MS = 110;       // how long a paw stays down per key press
const WALK_SPEED = 90;         // px/s at 1x scale

type Mode = "typing" | "walking" | "sleeping";

interface InputSnap { left: number; right: number; clicks: number; dx: number; dy: number; keys?: [number, number][] }

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const hint = document.getElementById("hint")!;

let anims: Partial<Record<AnimName, Anim>> = {};
let rig: Rig | null = null;
const pawL = newPaw(), pawR = newPaw();
let litKey: { x: number; y: number; until: number } | null = null;
let headTilt = 0, headBob = 0;
let mode: Mode = "typing";
let lastInput = performance.now();
let leftDownUntil = 0;
let rightDownUntil = 0;
let nextPaw: "left" | "right" = "left";
let mouseX = 0, mouseY = 0;        // smoothed mouse offset, -1..1
let lastMouse = -1e9;              // when the mouse last moved or clicked
let walkX = 0, walkDir = 1;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener("resize", resize);

function onInput(s: InputSnap) {
  const now = performance.now();
  lastInput = now;
  if (mode !== "typing") mode = "typing";
  // Alternate paws when presses come from both sides in one tick.
  for (let i = 0; i < s.left + s.right; i++) {
    const side = s.left && !s.right ? "left" : s.right && !s.left ? "right" : nextPaw;
    if (side === "left") leftDownUntil = now + PAW_DOWN_MS; else rightDownUntil = now + PAW_DOWN_MS;
    nextPaw = side === "left" ? "right" : "left";
  }
  if (s.clicks) rightDownUntil = now + PAW_DOWN_MS;
  if (s.clicks || s.dx || s.dy) lastMouse = now;
  for (const [kx, ky] of s.keys ?? []) {
    // Nearer paw reaches for the key; space bar gets both.
    const space = ky > 0.9 && kx > 0.3 && kx < 0.7;
    const paws = space ? [pawL, pawR] : [kx < 0.5 ? pawL : pawR];
    for (const p of paws) {
      p.target = { x: space ? (p === pawL ? kx - 0.08 : kx + 0.08) : kx, y: ky };
      p.pressUntil = now + PAW_DOWN_MS;
      p.lastActive = now;
    }
    litKey = { x: kx, y: ky, until: now + 140 };
    headBob = 2.5;
  }
  if (s.clicks) { pawR.pressUntil = now + PAW_DOWN_MS; }
  mouseX = clamp(mouseX + s.dx / 400, -1, 1);
  mouseY = clamp(mouseY + s.dy / 400, -1, 1);
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

// The typing desk sits near the right edge; she walks back and forth when idle.
const deskX = () => innerWidth - 420 * (innerHeight / 280);

function update(now: number, dt: number) {
  mouseX *= 0.92; mouseY *= 0.92;     // drift back to centre
  const idleFor = now - lastInput;
  if (mode === "typing" && idleFor > IDLE_AFTER_MS) {
    // Alternate between a stroll and a nap.
    mode = anims.walk && Math.random() < 0.5 ? "walking" : "sleeping";
    walkX = deskX(); walkDir = -1;
  }
  if (mode === "walking") {
    walkX += walkDir * WALK_SPEED * dt;
    if (walkX < 0) { walkX = 0; walkDir = 1; }
    if (walkX > innerWidth - 200) { walkX = innerWidth - 200; walkDir = -1; }
    if (idleFor > IDLE_AFTER_MS + 60_000) mode = "sleeping";  // tired after a minute
  }
}

function render(now: number) {
  const H = innerHeight;
  ctx.clearRect(0, 0, innerWidth, H);
  const t = now / 1000;
  const scale = H / 280;

  if (mode === "typing") {
    const left = now < leftDownUntil, right = now < rightDownUntil;
    const rest = anims["pose-rest"], paw = anims.paw;
    const sit = anims.sit, pl = anims["paw-left"], pr = anims["paw-right"];
    if (rig) {
      drawRigTyping(rig, now, H, scale);
    } else if (rest && paw) {
      drawPhotoTyping(rest, paw, now, H, scale, left, right);
    } else if (rest) {
      drawDesk(deskX(), H, scale);
      // Whole-photo poses, leaning slightly with the mouse.
      const pose =
        left && right ? anims["pose-both"] ?? anims["pose-left"] ?? rest
        : left ? anims["pose-left"] ?? rest
        : right ? anims["pose-right"] ?? rest
        : rest;
      drawFrame(ctx, pose, frameAt(pose, t), deskX() + 40 * scale + mouseX * 8 * scale,
        H - 8 * scale + mouseY * 3 * scale, 250 * scale);
    } else if (sit && pl && pr) {
      drawDesk(deskX(), H, scale);
      const x = deskX() + 60 * scale, h = 230 * scale;
      drawFrame(ctx, sit, frameAt(sit, t), x, H - 20 * scale, h);
      drawFrame(ctx, pl, left ? 1 : 0, x, H - 20 * scale, h);
      drawFrame(ctx, pr, right ? 1 : 0, x + mouseX * 12 * scale, H - 20 * scale + mouseY * 6 * scale, h);
    } else {
      drawDesk(deskX(), H, scale);
      placeholderTyping(deskX(), H, scale, left, right);
    }
  } else {
    const anim = anims[mode === "walking" ? "walk" : "sleep"];
    let x = mode === "walking" ? walkX : deskX() + 80 * scale;
    if (anim) {
      const facing = anim.manifest.facing ?? "right";
      const flip = mode === "walking" && (walkDir > 0) !== (facing === "right");
      const h = (mode === "sleeping" ? 200 : 150) * scale;
      const dock = dockedSide(anim);
      if (mode === "sleeping" && dock) x = dock === "left" ? 0 : innerWidth - widthFor(anim, h);
      drawFrame(ctx, anim, frameAt(anim, t), x, H, h, flip);
    } else {
      placeholderDog(x, H, scale, mode, t, walkDir);
    }
  }
}

// --- Rig scene: her full-body photo split into parts, keyboard at her feet ---
const PAW_HOLD_MS = 450;          // paw stays on a key this long, then returns
let lean = 0;                     // px her whole body slides toward the busy paw

// ANSI rows in key units (15 per row), matching key_position() in input/mod.rs.
const KB_ROWS: number[][] = [
  [...Array(13).fill(1), 2],
  [1.5, ...Array(12).fill(1), 1.5],
  [1.75, ...Array(11).fill(1), 2.25],
  [2.25, ...Array(10).fill(1), 2.75],
  [1.25, 1.25, 1.25, 6.25, 1.25, 1.25, 1.25, 1.25],
];

/** A keyboard seen from slightly above: the far edge is narrower than the near
 *  one, keys have a lit top and a darker front face, and a pressed key sinks. */
class Keyboard {
  constructor(public cx: number, public y: number, public w: number, public depth: number,
              public lip: number, public s: number) {}
  get back() { return this.w * 0.84; }
  /** Screen point for (u, v) on the key plate, u across, v back (0) to front (1). */
  at(u: number, v: number) {
    const w = this.back + (this.w - this.back) * v;
    return { x: this.cx + (u - 0.5) * w, y: this.y + v * this.depth };
  }
  static readonly PAD_U = 0.025;
  static readonly PAD_V = 0.07;
  /** Centre of the key at key_position() coordinates. */
  key(kx: number, ky: number) {
    const P = Keyboard;
    return this.at(P.PAD_U + kx * (1 - 2 * P.PAD_U), P.PAD_V + (ky * 4 + 0.5) / 5 * (1 - 2 * P.PAD_V));
  }
  draw(c: CanvasRenderingContext2D, lit: { x: number; y: number } | null) {
    const s = this.s, P = Keyboard;
    const quad = (pts: { x: number; y: number }[]) => {
      c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.closePath(); c.fill();
    };
    const bl = this.at(0, 0), br = this.at(1, 0), fl = this.at(0, 1), fr = this.at(1, 1);
    // Shadow on the desk.
    c.fillStyle = "rgba(0,0,0,0.28)";
    c.beginPath(); c.ellipse(this.cx, fl.y + this.lip + 2 * s, this.w * 0.53, 6 * s, 0, 0, Math.PI * 2); c.fill();
    // Case: front face, then top plate.
    c.fillStyle = "#121217";
    quad([fl, fr, { x: fr.x - 2 * s, y: fr.y + this.lip }, { x: fl.x + 2 * s, y: fl.y + this.lip }]);
    const g = c.createLinearGradient(0, bl.y, 0, fl.y);
    g.addColorStop(0, "#1c1c22"); g.addColorStop(1, "#131318");
    c.fillStyle = g;
    quad([bl, br, fr, fl]);
    c.strokeStyle = "rgba(255,255,255,0.08)"; c.lineWidth = 1;
    c.beginPath(); c.moveTo(bl.x, bl.y + 0.5); c.lineTo(br.x, br.y + 0.5); c.stroke();
    // Keycaps, back row first so nearer caps overlap farther ones.
    const litRow = lit ? Math.min(4, Math.round(lit.y * 4)) : -1;
    KB_ROWS.forEach((row, r) => {
      let x = 0;
      const v0 = P.PAD_V + (r / 5) * (1 - 2 * P.PAD_V), v1 = P.PAD_V + ((r + 1) / 5) * (1 - 2 * P.PAD_V);
      for (const kw of row) {
        const u0 = P.PAD_U + (x / 15) * (1 - 2 * P.PAD_U), u1 = P.PAD_U + ((x + kw) / 15) * (1 - 2 * P.PAD_U);
        const hit = r === litRow && lit!.x * 15 >= x && lit!.x * 15 < x + kw;
        x += kw;
        const gu = 0.006, gv = 0.085;
        const h = (hit ? 1.5 : 4) * s * (0.8 + 0.3 * v1);        // cap height; pressed caps sink
        const sink = hit ? 2 * s : 0;
        const tl = this.at(u0 + gu, v0 + gv), tr = this.at(u1 - gu, v0 + gv);
        const ftl = this.at(u0 + gu, v1 - gv * 1.6), ftr = this.at(u1 - gu, v1 - gv * 1.6);
        const lift = (p: { x: number; y: number }, dy: number) => ({ x: p.x, y: p.y - dy });
        // Front face of the cap.
        c.fillStyle = hit ? "#6a6a7c" : "#2b2b34";
        quad([lift(ftl, h - sink), lift(ftr, h - sink), this.at(u1 - gu * 2, v1 - gv * 0.6), this.at(u0 + gu * 2, v1 - gv * 0.6)]);
        // Top face.
        const tg = c.createLinearGradient(0, tl.y - h, 0, ftl.y - h);
        tg.addColorStop(0, hit ? "#d8d8ea" : "#666673"); tg.addColorStop(1, hit ? "#b0b0c6" : "#50505c");
        c.fillStyle = tg;
        quad([lift(tl, h - sink), lift(tr, h - sink), lift(ftr, h - sink), lift(ftl, h - sink)]);
      }
    });
  }
}

function drawMouse3d(x: number, y: number, w: number, h: number, s: number, clicked: boolean) {
  ctx.fillStyle = "rgba(0,0,0,0.3)";
  ctx.beginPath(); ctx.ellipse(x + w / 2, y + h * 0.95, w * 0.62, 5 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#121217";
  ctx.beginPath(); ctx.ellipse(x + w / 2, y + h * 0.58, w / 2, h * 0.42, 0, 0, Math.PI * 2); ctx.fill();
  const g = ctx.createRadialGradient(x + w * 0.4, y + h * 0.3, 1, x + w / 2, y + h / 2, w * 0.8);
  g.addColorStop(0, "#55555f"); g.addColorStop(1, "#24242b");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(x + w / 2, y + h * 0.48, w / 2, h * 0.44, 0, 0, Math.PI * 2); ctx.fill();
  if (clicked) {
    ctx.fillStyle = "rgba(200,200,220,0.35)";
    ctx.beginPath(); ctx.ellipse(x + w * 0.32, y + h * 0.26, w * 0.15, h * 0.16, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = "rgba(0,0,0,0.5)"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x + w / 2, y + h * 0.07); ctx.lineTo(x + w / 2, y + h * 0.38); ctx.stroke();
}

function drawRigTyping(r: Rig, now: number, H: number, s: number) {
  const L = r.parts.leg_l, R = r.parts.leg_r;
  const sc: Scene = { rig: r, scale: 1, ox: 0, oy: 0, headTilt, headBob };

  // Keyboard: near edge at the bottom of the strip; her paws rest on the back rows.
  const depth = 52 * s, lip = 10 * s;
  const kbY = H - depth - lip - 8 * s;
  const restY = kbY + depth * 0.2;
  const pawY = (L.paw![1] + R.paw![1]) / 2;
  sc.scale = (restY - 6 * s) / (pawY - r.top);
  sc.oy = 6 * s - r.top * sc.scale;
  const bodyW = r.width * sc.scale;
  const kb = new Keyboard(innerWidth - 120 * s - bodyW * 0.6, kbY, bodyW * 1.15, depth, lip, s);
  const midX = (L.paw![0] + R.paw![0]) / 2;
  sc.ox = kb.cx - midX * sc.scale + lean;

  // Mouse just right of the keyboard's near corner.
  const mouseActive = now - lastMouse < 700;
  const mw = 24 * s, mh = 34 * s;
  const mx = kb.at(1, 1).x + 10 * s + mouseX * 8 * s, my = H - mh - 10 * s + mouseY * 4 * s;

  // Targets: the key each paw went for, the mouse, or rest.
  const aim = (p: typeof pawL, side: "leg_l" | "leg_r") => {
    if (side === "leg_r" && mouseActive && now - p.lastActive > 120) return { x: mx + mw * 0.45, y: my + mh * 0.3 };
    if (p.target && now - p.lastActive < PAW_HOLD_MS) return kb.key(p.target.x, p.target.y);
    return restPaw(sc, side);
  };
  const tl = aim(pawL, "leg_l"), tr = aim(pawR, "leg_r");
  // She slides toward where her paws are going, so the legs only do part of the reach.
  const reach = ((tl.x - restPaw(sc, "leg_l").x) + (tr.x - restPaw(sc, "leg_r").x)) / 2;
  const maxLean = bodyW * 0.3;
  lean += (Math.max(-maxLean, Math.min(maxLean, lean + reach * 0.55)) - lean) * 0.18;
  sc.ox = kb.cx - midX * sc.scale + lean;
  for (const [p, t] of [[pawL, tl], [pawR, tr]] as const) {
    if (!p.pos) p.pos = { ...t };
    const k = now < p.pressUntil ? 0.5 : 0.22;
    p.pos.x += (t.x - p.pos.x) * k;
    p.pos.y += (t.y - p.pos.y) * k;
  }
  // Head leans toward whichever paw moved last, and recovers from the bob.
  const want = now - Math.max(pawL.lastActive, pawR.lastActive) < 600
    ? (pawL.lastActive > pawR.lastActive ? -0.06 : 0.06) : 0;
  headTilt += (want - headTilt) * 0.12;
  headBob *= 0.85;
  sc.headTilt = headTilt; sc.headBob = headBob;

  const lit = litKey && now < litKey.until ? litKey : null;
  drawRig(ctx, sc, pawL.pos!, pawR.pos!, now < pawL.pressUntil ? 2 * s : 0, now < pawR.pressUntil ? 2 * s : 0, () => {
    kb.draw(ctx, lit);
    drawMouse3d(mx, my, mw, mh, s, now < pawR.pressUntil && mouseActive);
  });
}

// Her real photo sitting behind the keyboard, with her real paw (one foreleg
// cut-out, mirrored for the other side) tapping the keys and holding the mouse.
// Leg positions are fractions of the body sprite's width (measured from it).
const LEG_L = 0.12, LEG_R = 0.48, LEG_W = 0.21;

function drawPhotoTyping(rest: Anim, paw: Anim, now: number, H: number, s: number, left: boolean, right: boolean) {
  const bodyH = 272 * s;
  const bw = widthFor(rest, bodyH);
  const bx = innerWidth - bw - 120 * s;          // her left edge on screen
  const legL = bx + bw * LEG_L, legR = bx + bw * LEG_R;

  drawFrame(ctx, rest, frameAt(rest, now / 1000), bx, H + 6 * s, bodyH);

  // Keyboard under her left paw, running down to the bottom edge so her legs
  // disappear behind it; mouse under her right paw.
  const kbTop = H - 58 * s, kbRight = legL + bw * 0.2, kbX = kbRight - 200 * s;
  ctx.fillStyle = "#24242b";
  roundRect(kbX, kbTop, kbRight - kbX, H - kbTop + 10 * s, 8 * s);
  ctx.fillStyle = "#3d3d48";
  const cols = Math.floor((kbRight - kbX - 12 * s) / (19 * s));
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < cols; c++)
      roundRect(kbX + (8 + c * 19) * s, kbTop + (6 + r * 12) * s, 16 * s, 9 * s, 2 * s);

  const mouseActive = now - lastMouse < 700;
  const mdx = mouseX * 10 * s, mdy = mouseY * 4 * s;
  const mw = 38 * s, mh = 50 * s, mx = legR - mw / 2 + mdx, my = H - mh - 4 * s + mdy;
  ctx.fillStyle = "#24242b";
  roundRect(mx, my, mw, mh, 17 * s);
  ctx.fillStyle = "#3d3d48";
  ctx.fillRect(mx + mw / 2 - 0.75 * s, my + 4 * s, 1.5 * s, 16 * s);

  // Paws: her foreleg cut-out, toes down, as wide as her legs in the photo.
  const pw = bw * LEG_W;
  const ph = pw * (paw.manifest.frameHeight / paw.manifest.frameWidth);
  const lift = 10 * s, press = 3 * s;
  const pawAt = (cx: number, bottom: number, mirror: boolean) =>
    drawFrame(ctx, paw, 0, cx - pw / 2, bottom, ph, mirror);
  pawAt(legL, kbTop + 26 * s + (left ? press : -lift), true);
  // Right paw: on the mouse; follows it when it moves, presses on clicks and right-hand keys.
  pawAt(legR + (mouseActive ? mdx : 0), my + 24 * s + (mouseActive ? mdy : 0) + (right ? press : -lift * 0.6), false);
}

function drawDesk(x: number, H: number, s: number) {
  // Keyboard + mouse. Swap for art later (public/dog/desk.png) if you like.
  ctx.fillStyle = "#2b2b33";
  roundRect(x, H - 60 * s, 260 * s, 40 * s, 8 * s);
  ctx.fillStyle = "#44444f";
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 12; c++)
      roundRect(x + (10 + c * 20.5) * s, H - (55 - r * 11) * s, 17 * s, 8 * s, 2 * s);
  ctx.fillStyle = "#2b2b33";
  roundRect(x + (280 + mouseX * 10) * s, H - (55 - mouseY * 5) * s, 34 * s, 46 * s, 16 * s);
}

function placeholderTyping(x: number, H: number, s: number, left: boolean, right: boolean) {
  ctx.fillStyle = "#c8915a";
  ctx.beginPath(); ctx.ellipse(x + 140 * s, H - 150 * s, 90 * s, 70 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(x + 140 * s, H - 220 * s, 50 * s, 42 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#e8c9a0";
  ctx.beginPath(); ctx.ellipse(x + 80 * s, H - (left ? 52 : 80) * s, 22 * s, 16 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(x + (230 + mouseX * 12) * s, H - (right ? 52 : 80) * s, 22 * s, 16 * s, 0, 0, Math.PI * 2); ctx.fill();
}

function placeholderDog(x: number, H: number, s: number, m: Mode, t: number, dir: number) {
  ctx.fillStyle = "#c8915a";
  const bob = m === "walking" ? Math.abs(Math.sin(t * 8)) * 6 : Math.sin(t * 1.5) * 3;
  ctx.beginPath(); ctx.ellipse(x + 80 * s, H - (50 + bob) * s, 70 * s, 34 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(x + (80 + dir * 70) * s, H - (70 + bob) * s, 28 * s, 24 * s, 0, 0, Math.PI * 2); ctx.fill();
  if (m === "sleeping") {
    ctx.fillStyle = "#fff"; ctx.font = `${20 * s}px system-ui`;
    ctx.fillText("z".repeat(1 + (Math.floor(t) % 3)), x + 140 * s, H - 110 * s);
  }
}

function roundRect(x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
}

let prev = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, (now - prev) / 1000);
  prev = now;
  update(now, dt);
  render(now);
  requestAnimationFrame(frame);
}

async function main() {
  resize();
  [anims, rig] = await Promise.all([loadAll(), loadRig()]);
  if (!("__TAURI_INTERNALS__" in window)) {
    // Plain browser (npm run dev, open localhost:1420): drive her with this
    // page's own keys and mouse so sprites can be checked without the app.
    const LEFT = new Set("`12345qwertasdfgzxcvb".split("").concat(["Tab", "CapsLock", "Shift", "Control", "Alt", "Escape"]));
    const ROWS = ["1234567890-=", "qwertyuiop[]", "asdfghjkl;'", "zxcvbnm,./"], START = [1, 1.5, 1.75, 2.25];
    const pos = (k: string): [number, number] => {
      if (k === " ") return [0.5, 1];
      for (let r = 0; r < 4; r++) { const i = ROWS[r].indexOf(k.toLowerCase()); if (i >= 0) return [(START[r] + i + 0.5) / 15, r / 4]; }
      return [13 / 15, 0.5];
    };
    addEventListener("keydown", (e) => {
      const space = e.key === " ";
      const left = space || LEFT.has(e.key.length === 1 ? e.key.toLowerCase() : e.key);
      onInput({ left: left ? 1 : 0, right: space || !left ? 1 : 0, clicks: 0, dx: 0, dy: 0, keys: [pos(e.key)] });
    });
    addEventListener("mousemove", (e) => onInput({ left: 0, right: 0, clicks: 0, dx: e.movementX, dy: e.movementY }));
    addEventListener("mousedown", () => onInput({ left: 0, right: 0, clicks: 1, dx: 0, dy: 0 }));
    document.body.style.background = "#556";
    requestAnimationFrame(frame);
    return;
  }
  await listen<InputSnap>("input", (e) => onInput(e.payload));
  await listen<{ ok: boolean; backend: string; message: string }>("input-status", (e) => {
    if (!e.payload.ok) {
      hint.textContent = `Input not captured (${e.payload.backend}): ${e.payload.message}`;
      hint.style.display = "block";
    }
  });
  requestAnimationFrame(frame);
}
main();
