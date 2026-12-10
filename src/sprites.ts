// Loads the dog's animations from public/dog/<name>/ (produced by tools/keying).
// Each folder holds sheet.png + manifest.json. Missing folders fall back to
// placeholder drawings so the app runs before real assets exist.

export interface Manifest {
  frameWidth: number;
  frameHeight: number;
  frames: number;
  columns: number;
  fps: number;
  /** Which way she faces in the source footage. */
  facing?: "left" | "right";
  /** Draw mirrored. */
  mirror?: boolean;
  /** The camera cut her off on this side of the source frame: put that side
   *  flush against the screen edge so the cut is hidden. */
  dock?: "left" | "right";
  /** Play forward then backward (short clips that don't loop cleanly). */
  pingpong?: boolean;
}

export interface Anim {
  name: string;
  manifest: Manifest;
  image: HTMLImageElement;
}

export const ANIMS = [
  "sleep",       // idle loop, curled up
  "walk",        // walk cycle, in place (we translate it across the screen)
  // Typing, realistic: whole photos of her, swapped by which paw is pressing.
  "pose-rest",   // sitting at the keyboard, paws resting
  "pose-left",   // left paw pressing / lifted
  "pose-right",  // right paw pressing / lifted
  "pose-both",   // optional: both paws (space bar); falls back to left/right
  "paw",         // one real foreleg + paw, toes down; mirrored for the other side
  // Typing, layered alternative (bongo-cat style, needs paws cut out separately).
  "sit",         // body without front paws
  "paw-left",    // 2 frames: up, down
  "paw-right",   // 2 frames: up, down
] as const;
export type AnimName = (typeof ANIMS)[number];

/** Load a sprite folder (sheet.png + manifest.json) from any base URL. */
export async function loadAnimFrom(name: string, base: string): Promise<Anim | null> {
  try {
    const b = base.endsWith("/") ? base : base + "/";
    const res = await fetch(`${b}manifest.json`);
    if (!res.ok) return null;
    const manifest = (await res.json()) as Manifest;
    const image = new Image();
    image.src = `${b}sheet.png`;
    await image.decode();
    return { name, manifest, image };
  } catch {
    return null;
  }
}

const loadOne = (name: string) => loadAnimFrom(name, `/dog/${name}/`);

export async function loadAll(): Promise<Partial<Record<AnimName, Anim>>> {
  const out: Partial<Record<AnimName, Anim>> = {};
  await Promise.all(ANIMS.map(async (n) => {
    const a = await loadOne(n);
    if (a) out[n] = a;
  }));
  return out;
}

/** Frame index at time t (seconds), honouring pingpong. */
export function frameAt(anim: Anim, t: number): number {
  const m = anim.manifest;
  const i = Math.floor(t * m.fps);
  if (!m.pingpong || m.frames < 3) return i;
  const period = 2 * (m.frames - 1);
  const k = ((i % period) + period) % period;
  return k < m.frames ? k : period - k;
}

export function widthFor(anim: Anim, height: number): number {
  return (anim.manifest.frameWidth / anim.manifest.frameHeight) * height;
}

/** Which screen side the camera cut ends up on after mirroring. */
export function dockedSide(anim: Anim): "left" | "right" | undefined {
  const d = anim.manifest.dock;
  if (!d) return undefined;
  return anim.manifest.mirror ? (d === "left" ? "right" : "left") : d;
}

export function drawFrame(
  ctx: CanvasRenderingContext2D, anim: Anim, frame: number,
  x: number, bottom: number, height: number, flip = false,
) {
  const m = anim.manifest;
  const f = ((frame % m.frames) + m.frames) % m.frames;
  const sx = (f % m.columns) * m.frameWidth;
  const sy = Math.floor(f / m.columns) * m.frameHeight;
  const w = (m.frameWidth / m.frameHeight) * height;
  ctx.save();
  ctx.translate(x, bottom - height);
  if (flip !== Boolean(m.mirror)) { ctx.translate(w, 0); ctx.scale(-1, 1); }
  // Inset a pixel: smoothing would otherwise pull in the neighbouring frame's edge.
  ctx.drawImage(anim.image, sx + 1, sy + 1, m.frameWidth - 2, m.frameHeight - 2, 0, 0, w, height);
  ctx.restore();
}
