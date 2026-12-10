import { listen } from "@tauri-apps/api/event";
import { loadAll, drawFrame, type Anim, type AnimName } from "./sprites";

const IDLE_AFTER_MS = 8_000;   // no input for this long -> idle behaviour
const PAW_DOWN_MS = 110;       // how long a paw stays down per key press
const WALK_SPEED = 90;         // px/s at 1x scale

type Mode = "typing" | "walking" | "sleeping";

interface InputSnap { left: number; right: number; clicks: number; dx: number; dy: number }

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const hint = document.getElementById("hint")!;

let anims: Partial<Record<AnimName, Anim>> = {};
let mode: Mode = "typing";
let lastInput = performance.now();
let leftDownUntil = 0;
let rightDownUntil = 0;
let nextPaw: "left" | "right" = "left";
let mouseX = 0, mouseY = 0;        // smoothed mouse offset, -1..1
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
    mode = Math.random() < 0.5 ? "walking" : "sleeping";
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
    drawDesk(deskX(), H, scale);
    const left = now < leftDownUntil, right = now < rightDownUntil;
    const rest = anims["pose-rest"];
    const sit = anims.sit, pl = anims["paw-left"], pr = anims["paw-right"];
    if (rest) {
      // Realistic: show the photo that matches the paws, leaning slightly with the mouse.
      const pose =
        left && right ? anims["pose-both"] ?? anims["pose-left"] ?? rest
        : left ? anims["pose-left"] ?? rest
        : right ? anims["pose-right"] ?? rest
        : rest;
      const h = 250 * scale;
      drawFrame(ctx, pose, Math.floor(t * pose.manifest.fps), deskX() + 40 * scale + mouseX * 8 * scale,
        H - 8 * scale + mouseY * 3 * scale, h);
    } else if (sit && pl && pr) {
      const x = deskX() + 60 * scale, h = 230 * scale;
      drawFrame(ctx, sit, Math.floor(t * sit.manifest.fps), x, H - 20 * scale, h);
      drawFrame(ctx, pl, left ? 1 : 0, x, H - 20 * scale, h);
      drawFrame(ctx, pr, right ? 1 : 0, x + mouseX * 12 * scale, H - 20 * scale + mouseY * 6 * scale, h);
    } else {
      placeholderTyping(deskX(), H, scale, left, right);
    }
  } else {
    const anim = anims[mode === "walking" ? "walk" : "sleep"];
    const x = mode === "walking" ? walkX : deskX() + 80 * scale;
    if (anim) {
      const facing = anim.manifest.facing ?? "right";
      const flip = mode === "walking" && (walkDir > 0) !== (facing === "right");
      drawFrame(ctx, anim, Math.floor(t * anim.manifest.fps), x, H - 10 * scale, 150 * scale, flip);
    } else {
      placeholderDog(x, H, scale, mode, t, walkDir);
    }
  }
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
  anims = await loadAll();
  if (!("__TAURI_INTERNALS__" in window)) {
    // Plain browser (npm run dev, open localhost:1420): drive her with this
    // page's own keys and mouse so sprites can be checked without the app.
    const LEFT = new Set("`12345qwertasdfgzxcvb".split("").concat(["Tab", "CapsLock", "Shift", "Control", "Alt", "Escape"]));
    addEventListener("keydown", (e) => {
      const space = e.key === " ";
      const left = space || LEFT.has(e.key.length === 1 ? e.key.toLowerCase() : e.key);
      onInput({ left: left ? 1 : 0, right: space || !left ? 1 : 0, clicks: 0, dx: 0, dy: 0 });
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
