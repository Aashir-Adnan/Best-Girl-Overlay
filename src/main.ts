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
const KB_W = 300, KB_H = 66, KB_PAD = 6;     // keyboard size at 1x (strip 280 px)
const PAW_HOLD_MS = 450;                       // paw stays on a key this long, then returns

function drawKeyboard(x: number, y: number, w: number, h: number, s: number, now: number) {
  ctx.fillStyle = "#1f1f26";
  roundRect(x, y, w, h, 9 * s);
  const pad = KB_PAD * s, uw = (w - 2 * pad) / 15, rh = (h - 2 * pad) / 5;
  const lit = litKey && now < litKey.until ? litKey : null;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 15; c++) {
      let kw = 1;
      if (r === 4 && c >= 4 && c <= 10) { if (c > 4) continue; kw = 7; }   // space bar
      const kx = x + pad + c * uw, ky = y + pad + r * rh;
      const hit = lit && lit.x * 15 >= c && lit.x * 15 < c + kw && Math.min(4, Math.round(lit.y * 4)) === r;
      ctx.fillStyle = hit ? "#9a9ab0" : "#383843";
      roundRect(kx + 1 * s, ky + 1 * s, uw * kw - 2 * s, rh - 2 * s, 2 * s);
    }
  }
}

function drawRigTyping(r: Rig, now: number, H: number, s: number) {
  const kbW = KB_W * s, kbH = KB_H * s;
  const kbX = innerWidth - kbW - 110 * s, kbY = H - kbH - 4 * s;
  const pad = KB_PAD * s;
  const keyPt = (k: { x: number; y: number }) => ({
    x: kbX + pad + k.x * (kbW - 2 * pad),
    y: kbY + pad + (k.y * 4 + 0.5) * ((kbH - 2 * pad) / 5),
  });

  // Scale her so her paws rest on the top row and her ears clear the top.
  const pawY = r.parts.leg_l.paw![1];
  const sc: Scene = { rig: r, scale: 1, ox: 0, oy: 0, headTilt, headBob };
  sc.scale = (kbY + pad - 4 * s) / pawY;
  const midX = (r.parts.leg_l.pivot![0] + r.parts.leg_r.pivot![0]) / 2;
  sc.ox = kbX + kbW / 2 - midX * sc.scale;
  sc.oy = 4 * s;

  drawKeyboard(kbX, kbY, kbW, kbH, s, now);

  // Mouse to the right of the keyboard.
  const mouseActive = now - lastMouse < 700;
  const mw = 34 * s, mh = 48 * s;
  const mx = kbX + kbW + 26 * s + mouseX * 12 * s, my = H - mh - 6 * s + mouseY * 5 * s;
  ctx.fillStyle = "#1f1f26";
  roundRect(mx, my, mw, mh, 15 * s);
  ctx.fillStyle = "#383843";
  ctx.fillRect(mx + mw / 2 - 0.75 * s, my + 4 * s, 1.5 * s, 15 * s);

  // Targets: the key each paw went for, the mouse, or rest.
  const aim = (p: typeof pawL, side: "leg_l" | "leg_r") => {
    if (side === "leg_r" && mouseActive && now - p.lastActive > 120) return { x: mx + mw / 2, y: my + mh * 0.45 };
    if (p.target && now - p.lastActive < PAW_HOLD_MS) return keyPt(p.target);
    return restPaw(sc, side);
  };
  for (const [p, side] of [[pawL, "leg_l"], [pawR, "leg_r"]] as const) {
    const t = aim(p, side);
    if (!p.pos) p.pos = { ...t };
    const k = now < p.pressUntil ? 0.55 : 0.25;          // snap out fast, drift back slower
    p.pos.x += (t.x - p.pos.x) * k;
    p.pos.y += (t.y - p.pos.y) * k;
  }
  // Head leans toward whichever paw moved last, and recovers from the bob.
  const want = now - Math.max(pawL.lastActive, pawR.lastActive) < 600
    ? (pawL.lastActive > pawR.lastActive ? -0.05 : 0.05) : 0;
  headTilt += (want - headTilt) * 0.12;
  headBob *= 0.85;

  drawRig(ctx, sc, pawL.pos!, pawR.pos!, now < pawL.pressUntil ? 2.5 * s : 0, now < pawR.pressUntil ? 2.5 * s : 0);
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
