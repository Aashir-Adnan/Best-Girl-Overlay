// Her typing rig: separate cut-outs of head, body and forelegs from one
// full-body photo (tools/keying/parts.py writes public/dog/rig/). Forelegs
// pivot at the elbow and stretch, so each paw can reach the key that was
// pressed or the mouse.

interface Part {
  file: string;
  x: number; y: number; w: number; h: number;   // box in rig units
  pivot?: [number, number];                      // legs: elbow
  paw?: [number, number];                        // legs: paw centre at rest
  neck?: [number, number];                       // head: pivot
  img: HTMLImageElement;
}

export interface Rig {
  top: number;      // highest point of any part (head ears; may be negative)
  width: number;
  height: number;
  drawOrder: string[];
  parts: Record<string, Part>;
}

export async function loadRig(): Promise<Rig | null> {
  try {
    const res = await fetch("/dog/rig/rig.json");
    if (!res.ok) return null;
    const rig = (await res.json()) as Rig;
    await Promise.all(Object.values(rig.parts).map(async (p) => {
      p.img = new Image();
      p.img.src = `/dog/rig/${p.file}`;
      await p.img.decode();
    }));
    return rig;
  } catch {
    return null;
  }
}

type Pt = { x: number; y: number };

export interface PawState {
  /** Where the paw is now, on screen; eases toward target. */
  pos: Pt | null;
  target: Pt | null;
  pressUntil: number;
  lastActive: number;
}

export const newPaw = (): PawState => ({ pos: null, target: null, pressUntil: 0, lastActive: -1e9 });

export interface Scene {
  rig: Rig;
  /** Rig units to screen px. */
  scale: number;
  /** Screen position of the rig's (0,0). */
  ox: number; oy: number;
  headTilt: number;   // radians
  headBob: number;    // px
}

const toScreen = (sc: Scene, p: [number, number]): Pt => ({ x: sc.ox + p[0] * sc.scale, y: sc.oy + p[1] * sc.scale });

/** Where the paw sits with the leg unstretched. */
export function restPaw(sc: Scene, side: "leg_l" | "leg_r"): Pt {
  return toScreen(sc, sc.rig.parts[side].paw!);
}

function drawPart(ctx: CanvasRenderingContext2D, p: Part) {
  ctx.drawImage(p.img, p.x, p.y, p.w, p.h);
}

/** Draw a foreleg from its elbow to `paw` (screen px), stretching and turning
 *  the cut-out so the toes land there. */
function drawLeg(ctx: CanvasRenderingContext2D, sc: Scene, leg: Part, paw: Pt, press: number) {
  const [px, py] = leg.pivot!;
  const [qx, qy] = leg.paw!;
  const elbow = toScreen(sc, leg.pivot!);
  const v0x = (qx - px) * sc.scale, v0y = (qy - py) * sc.scale;     // rest vector, screen px
  const vx = paw.x - elbow.x, vy = paw.y - elbow.y + press;
  const len0 = Math.hypot(v0x, v0y), len = Math.max(len0 * 0.75, Math.hypot(vx, vy));
  const stretch = len / len0;
  // A longer leg also gets a bit wider, so a reach reads as a stretch, not a stick.
  const thin = stretch > 1 ? Math.min(1.45, 1 + 0.5 * (stretch - 1)) : 1;
  ctx.save();
  ctx.translate(elbow.x, elbow.y);
  ctx.rotate(Math.atan2(vy, vx) - Math.PI / 2);           // leg axis -> target
  ctx.scale(thin, stretch);                               // stretch along the leg
  ctx.rotate(Math.PI / 2 - Math.atan2(v0y, v0x));         // rest leg axis -> straight down
  ctx.scale(sc.scale, sc.scale);
  ctx.translate(-px, -py);
  drawPart(ctx, leg);
  ctx.restore();
}

/** Draw her: body and head, then `between` (the keyboard, so it hides her
 *  haunches), then the forelegs on top reaching to `left` / `right`. */
export function drawRig(ctx: CanvasRenderingContext2D, sc: Scene, left: Pt, right: Pt, pressL: number, pressR: number,
                        between?: () => void) {
  const { rig } = sc;
  const P = rig.parts;
  ctx.save();
  ctx.translate(sc.ox, sc.oy);
  ctx.scale(sc.scale, sc.scale);
  drawPart(ctx, P.body);
  // Head turns a little toward the busy paw and dips on key presses, pivoting at the neck.
  const [neckX, neckY] = P.head.neck ?? [P.head.x + P.head.w / 2, P.head.y + P.head.h * 0.92];
  ctx.save();
  ctx.translate(neckX, neckY + sc.headBob / sc.scale);
  ctx.rotate(sc.headTilt);
  ctx.translate(-neckX, -neckY);
  drawPart(ctx, P.head);
  ctx.restore();
  ctx.restore();
  between?.();
  drawLeg(ctx, sc, P.leg_l, left, pressL);
  drawLeg(ctx, sc, P.leg_r, right, pressR);
}
