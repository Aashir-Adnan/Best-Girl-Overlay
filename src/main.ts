import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { loadRig, drawRig, newPaw, type Rig, type Scene as RigScene } from "./rig";
import { Gaze } from "./gaze";
import { loadProps, KeyboardView, type Props, type KeyInfo } from "./props";
import { loadScenes, pick, drawScene, setPlaying, type Scene, type Trigger } from "./scenes";

const IDLE_AFTER_MS = 8_000;   // no input for this long -> an idle scene
const PAW_DOWN_MS = 110;       // how long a paw presses per key
const PAW_HOLD_MS = 450;       // paw stays on its key this long, then goes home
const FADE_MS = 350;           // cross-fade between typing and scenes
const STRIP = 280;             // height of everything she does, in px at 100 %
const PADDING = 16;            // px between her things and the screen's corner, the same at every size
const KB_W = 190;              // keyboard width at 100 %
const KB_GAP = { right: 33 / 1071, bottom: 77 / 338 };   // empty edge around the keyboard in its picture
const HER_H = 218;             // px at 100 % from the top of her strip to the keyboard
// Pixels per metre in the mouse render vs the keyboard render (both cameras
// frame their prop with the same margin; see tools/props/build_props.py).
const MOUSE_VS_KB = (260 / (0.085 * 1.12)) / (1100 / ((15 * 0.01905 + 0.022) * 1.12));

interface InputSnap { clicks: number; dx: number; dy: number; keys?: [number, number][] }

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const hint = document.getElementById("hint")!;

let rig: Rig | null = null;
let gaze: Gaze | null = null;
let props: Props | null = null;
let kbv: KeyboardView | null = null;
let scenes: Scene[] = [];

const pawL = newPaw(), pawR = newPaw();      // viewer's left / right leg
const down = new Map<KeyInfo, number>();     // key -> pressed until
let headTilt = 0, headBob = 0, lean = 0;
let mouseX = 0, mouseY = 0;                  // smoothed mouse offset, -1..1
let lastMouse = -1e9, lastInput = performance.now();
// Cursor in px, y measured from the bottom of the window (up is negative). The app
// reports it; where the desktop won't say (some Wayland ones), mouse movement is
// added up instead.
let cursor = { x: innerWidth / 2, y: -STRIP };
let cursorKnown = false, lastFrame = performance.now();
let privateMode = false;                     // she sleeps and ignores everything
let pendingKeys: [number, number][] = [];

// What's on screen: typing, or a scene (idle / wake / start).
type Show = { kind: "typing" } | { kind: "scene"; scene: Scene; trigger: Trigger; since: number };
let show: Show = { kind: "typing" };
let fading: { from: Show; at: number } | null = null;

function switchTo(next: Show, now: number) {
  if (show.kind === "scene") setPlaying(show.scene, false);
  if (next.kind === "scene") setPlaying(next.scene, true);
  fading = { from: show, at: now };
  show = next;
}

function playTrigger(trigger: Trigger, now: number): boolean {
  const prevScene = show.kind === "scene" ? show.scene : null;
  const s = pick(scenes, trigger, prevScene);
  if (!s) return false;
  switchTo({ kind: "scene", scene: s, trigger, since: now }, now);
  return true;
}

let percent = 100;                           // her size, set in the app window
let stageH = STRIP + PADDING;                // height of the canvas, which sits at the window's bottom

function resize() {
  const dpr = window.devicePixelRatio || 1;
  stageH = Math.round(Math.min((STRIP * percent) / 100 + PADDING, innerHeight));
  canvas.style.height = `${stageH}px`;
  canvas.width = innerWidth * dpr;
  canvas.height = stageH * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener("resize", resize);

function setSize(to: number) {
  percent = to;
  resize();
  pawL.pos = pawR.pos = pawL.target = pawR.target = null;   // they were in the old size's px
  render(performance.now());                // resizing cleared the canvas
}

function setPrivate(on: boolean) {
  privateMode = on;
  const now = performance.now();
  pendingKeys = [];
  down.clear();
  if (on) {
    if (!(show.kind === "scene" && show.trigger === "idle")) playTrigger("idle", now);
  } else {
    lastInput = now;
    if (show.kind === "scene" && show.trigger === "idle" && !playTrigger("wake", now)) switchTo({ kind: "typing" }, now);
  }
}

function onInput(s: InputSnap) {
  if (privateMode) return;
  const now = performance.now();
  lastInput = now;
  // Back from idle: play a wake scene if there is one, else straight to typing.
  if (show.kind === "scene" && show.trigger === "idle") {
    if (!playTrigger("wake", now)) switchTo({ kind: "typing" }, now);
  }
  if (s.clicks || s.dx || s.dy) lastMouse = now;
  if (s.clicks) { pawL.pressUntil = now + PAW_DOWN_MS; pawL.lastActive = -1e9; }   // paw goes to the mouse, not a key
  if (!cursorKnown) {
    cursor = { x: clamp(cursor.x + s.dx, 0, innerWidth), y: clamp(cursor.y + s.dy, -screen.height, 0) };
  }
  mouseX = clamp(mouseX + s.dx / 400, -1, 1);
  mouseY = clamp(mouseY + s.dy / 400, -1, 1);
  pendingKeys.push(...(s.keys ?? []));
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function update(now: number) {
  mouseX *= 0.92; mouseY *= 0.92;
  if (show.kind === "typing" && (privateMode || now - lastInput > IDLE_AFTER_MS)) playTrigger("idle", now);
  if (show.kind === "scene") {
    const age = (now - show.since) / 1000;
    if (show.trigger === "idle") {
      if (show.scene.duration && age > show.scene.duration) playTrigger("idle", now);   // next random idle scene
    } else if (age > (show.scene.duration ?? 1.5)) {
      switchTo({ kind: "typing" }, now);
    }
  }
}

// --- typing: her rig behind the keyboard, mouse on her right ------------------
function drawTyping(now: number, H: number, s: number) {
  if (!rig || !props || !kbv || !gaze) return;
  const r = rig;
  kbv.scale = (KB_W * s) / props.keyboard.size[0];
  // Its visible corner stays put in the screen's corner, whatever her size.
  kbv.x = innerWidth - PADDING - kbv.w * (1 - KB_GAP.right);
  kbv.y = H - PADDING - kbv.h * (1 - KB_GAP.bottom);

  // Home keys: J under her right paw (viewer's left leg), F under her left.
  const homeL = kbv.keyCenter(kbv.nearest(7.5 / 15, 0.5));     // J
  const homeR = kbv.keyCenter(kbv.nearest(4.5 / 15, 0.5));     // F
  const midX = (homeL.x + homeR.x) / 2;

  // Keys that came in: the paw on that side reaches for each; space gets both.
  for (const [kx, ky] of pendingKeys) {
    const key = kbv.nearest(kx, ky);
    down.set(key, now + 120);
    const c = kbv.keyCenter(key);
    const paws = key.name === "SPACE" ? [pawL, pawR] : [c.x < midX ? pawL : pawR];
    for (const p of paws) {
      const off = key.name === "SPACE" ? (p === pawL ? -18 : 18) * s : 0;
      p.target = { x: c.x + off, y: c.y };
      p.pressUntil = now + PAW_DOWN_MS;
      p.lastActive = now;
    }
    headBob = 2.5 * s;
  }
  pendingKeys = [];
  for (const [k, until] of down) if (now > until) down.delete(k);

  // Her scale: ears just inside the top of the strip. The keyboard's far edge is
  // right below her chest, so only a little foreleg shows above it.
  const L = r.parts.leg_l, R = r.parts.leg_r;
  const sc: RigScene = { rig: r, scale: 1, ox: 0, oy: 0, headTilt, headBob };
  sc.scale = (HER_H * s) / (r.deskY - r.top);
  sc.oy = kbv.y + 4 * s - r.deskY * sc.scale;
  const hingeMid = (L.pivot![0] + R.pivot![0]) / 2;

  // Mouse: on her right, which is our left, pointing away from her. It sits
  // beside her, behind the keyboard's corner, so she hardly has to reach.
  const mouseActive = now - lastMouse < 700;
  const mScale = kbv.scale * MOUSE_VS_KB;
  const mw = props.mouse.size[0] * mScale, mh = props.mouse.size[1] * mScale;
  const mx = kbv.x + 6 * s + mouseX * 6 * s, my = kbv.y - mh - 1 * s + mouseY * 3 * s;
  const mouseTarget = { x: mx + mw / 2, y: my + mh * 0.35 };

  const aim = (p: typeof pawL, home: { x: number; y: number }, isMousePaw: boolean) => {
    if (isMousePaw && mouseActive && now - p.lastActive > 120) return mouseTarget;
    if (p.target && now - p.lastActive < PAW_HOLD_MS) return p.target;
    return home;
  };
  const tl = aim(pawL, homeL, true), tr = aim(pawR, homeR, false);
  // She slides toward where her paws are going; the legs stretch the rest.
  const reach = ((tl.x - homeL.x) + (tr.x - homeR.x)) / 2;
  const maxLean = 42 * s;
  lean += (clamp(reach * 0.65, -maxLean, maxLean) - lean) * 0.18;
  sc.ox = midX - hingeMid * sc.scale + lean;
  for (const [p, t] of [[pawL, tl], [pawR, tr]] as const) {
    if (!p.pos) p.pos = { ...t };
    const k = now < p.pressUntil ? 0.5 : 0.22;
    p.pos.x += (t.x - p.pos.x) * k;
    p.pos.y += (t.y - p.pos.y) * k;
  }
  const want = now - Math.max(pawL.lastActive, pawR.lastActive) < 600
    ? (pawL.lastActive > pawR.lastActive ? -0.06 : 0.06) : 0;
  headTilt += (want - headTilt) * 0.12;
  headBob *= 0.85;
  sc.headTilt = headTilt; sc.headBob = headBob;

  // Eyes are a head's height above the neck joint.
  const eye = { x: sc.ox + r.neck[0] * sc.scale, y: sc.oy + (r.neck[1] - 120) * sc.scale };
  const room = (cursor.x < eye.x ? eye.x : innerWidth - eye.x) / s;
  gaze.update((cursor.x - eye.x) / s, (cursor.y + H - eye.y) / s, room, now, Math.min(0.1, (now - lastFrame) / 1000));
  lastFrame = now;

  const clicked = mouseActive && now < pawL.pressUntil;
  drawRig(ctx, sc, pawL.pos!, pawR.pos!, now < pawL.pressUntil ? 2 * s : 0, now < pawR.pressUntil ? 2 * s : 0, gaze, now, () => {
    // Soft contact shadow, then the keyboard (hides her lower body) and mouse.
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.beginPath();
    ctx.ellipse(kbv!.x + kbv!.w / 2, kbv!.y + kbv!.h * 0.2, kbv!.w * 0.42, 10 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(props!.mouse.img, mx, my + (clicked ? 1.5 * s : 0), mw, mh);
    kbv!.draw(ctx, new Set(down.keys()));
  });
}

function drawShow(v: Show, now: number, alpha: number) {
  const H = stageH, s = (H - PADDING) / STRIP;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (v.kind === "typing") drawTyping(now, H, s);
  else if (props) drawScene(ctx, v.scene, H, s, (now - v.since) / 1000, alpha, { bed: props.bed.img, bedFront: props.bed.frontImg, blanket: props.bed.blanketImg });
  ctx.restore();
}

function render(now: number) {
  ctx.clearRect(0, 0, innerWidth, stageH);
  if (fading) {
    const a = (now - fading.at) / FADE_MS;
    if (a >= 1) fading = null;
    else { drawShow(fading.from, now, 1 - a); drawShow(show, now, a); return; }
  }
  drawShow(show, now, 1);
}

function frame(now: number) {
  update(now);
  render(now);
  requestAnimationFrame(frame);
}

async function main() {
  resize();
  [rig, props, scenes] = await Promise.all([loadRig(), loadProps(), loadScenes()]);
  if (rig) gaze = new Gaze(rig.heads, rig.neck);
  if (props) kbv = new KeyboardView(props.keyboard);
  playTrigger("start", performance.now());
  if (!("__TAURI_INTERNALS__" in window)) {
    // Plain browser (npm run dev, open localhost:1420): drive her with this
    // page's own keys and mouse so everything can be checked without the app.
    const ROWS = ["`1234567890-=", "qwertyuiop[]\\", "asdfghjkl;'", "zxcvbnm,./"], START = [0, 1.5, 1.75, 2.25];
    const pos = (k: string): [number, number] => {
      if (k === " ") return [0.5, 1];
      if (k === "Enter") return [13.9 / 15, 0.5];
      if (k === "Backspace") return [14 / 15, 0];
      for (let r = 0; r < 4; r++) { const i = ROWS[r].indexOf(k.toLowerCase()); if (i >= 0) return [(START[r] + i + 0.5) / 15, r / 4]; }
      return [13 / 15, 0.5];
    };
    addEventListener("keydown", (e) => onInput({ clicks: 0, dx: 0, dy: 0, keys: [pos(e.key)] }));
    addEventListener("mousemove", (e) => { cursorKnown = true; cursor = { x: e.clientX, y: e.clientY - innerHeight }; });
    addEventListener("mousemove", (e) => onInput({ clicks: 0, dx: e.movementX, dy: e.movementY }));
    addEventListener("mousedown", () => onInput({ clicks: 1, dx: 0, dy: 0 }));
    document.body.style.background = "#556";
    (window as unknown as { paw: object }).paw = {
      idleNow: () => { lastInput = -1e9; },
      private: setPrivate,
      look: (x: number, y: number) => { cursorKnown = true; cursor = { x, y: y - innerHeight }; },
      size: setSize,
    };
    requestAnimationFrame(frame);
    return;
  }
  await listen<InputSnap>("input", (e) => onInput(e.payload));
  await listen<{ x: number; y: number }>("cursor", (e) => { cursorKnown = true; cursor = { x: e.payload.x, y: e.payload.y - innerHeight }; });
  await listen<{ ok: boolean; message: string }>("input-status", (e) => {
    hint.textContent = `She can't see your keyboard and mouse: ${e.payload.message}`;
    hint.style.display = e.payload.ok ? "none" : "block";
  });
  await listen<number>("size", (e) => setSize(e.payload));
  setSize(await invoke<number>("size"));
  await listen<boolean>("private", (e) => setPrivate(e.payload));
  if (await invoke<boolean>("is_private")) setPrivate(true);
  requestAnimationFrame(frame);
}
main();
