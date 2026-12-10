// The keyboard, mouse and dog bed: real 3D models rendered in Blender
// (tools/props/build_props.py) into public/props/. The keyboard faces her, so
// from where we sit we see it from the far side. props.json carries every
// key's on-screen outline, so a press sinks exactly that key.

type Pt = { x: number; y: number };

export interface KeyInfo {
  name: string;
  kx: number; ky: number;              // key_position() coordinates (0..1)
  center: [number, number];            // px in keyboard.png
  top: [number, number][];
  hull: [number, number][];            // normal + pressed silhouette corners
  clip?: Pt[];                         // convex hull of `hull`, computed once
}

interface PropImage { file: string; size: [number, number]; img: HTMLImageElement }
export interface Props {
  keyboard: PropImage & { pressed: string; pressedImg: HTMLImageElement; keys: KeyInfo[] };
  mouse: PropImage;
  bed: PropImage & { front: string; frontImg: HTMLImageElement; blanket: string; blanketImg: HTMLImageElement };
}

const load = async (src: string) => {
  const im = new Image();
  im.src = src;
  await im.decode();
  return im;
};

export async function loadProps(): Promise<Props | null> {
  try {
    const res = await fetch("/props/props.json");
    if (!res.ok) return null;
    const p = (await res.json()) as Props;
    const base = "/props/";
    [p.keyboard.img, p.keyboard.pressedImg, p.mouse.img, p.bed.img, p.bed.frontImg, p.bed.blanketImg] = await Promise.all([
      load(base + p.keyboard.file), load(base + p.keyboard.pressed), load(base + p.mouse.file),
      load(base + p.bed.file), load(base + p.bed.front), load(base + p.bed.blanket),
    ]);
    for (const k of p.keyboard.keys) k.clip = convexHull(k.hull.map(([x, y]) => ({ x, y })));
    return p;
  } catch {
    return null;
  }
}

function convexHull(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [], upper: Pt[] = [];
  for (const q of p) { while (lower.length > 1 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.reverse()) { while (upper.length > 1 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** The keyboard as placed on screen: position, scale, and which keys are down. */
export class KeyboardView {
  x = 0; y = 0; scale = 1;
  constructor(public kb: Props["keyboard"]) {}
  get w() { return this.kb.size[0] * this.scale; }
  get h() { return this.kb.size[1] * this.scale; }
  /** Key nearest to key_position() coordinates from the input backend. */
  nearest(kx: number, ky: number): KeyInfo {
    let best = this.kb.keys[0], bd = Infinity;
    for (const k of this.kb.keys) {
      const d = ((k.kx - kx) * 15) ** 2 + ((k.ky - ky) * 4) ** 2 * 1.5;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }
  keyCenter(k: KeyInfo): Pt {
    return { x: this.x + k.center[0] * this.scale, y: this.y + k.center[1] * this.scale };
  }
  draw(ctx: CanvasRenderingContext2D, down: Set<KeyInfo>) {
    const { img, pressedImg } = this.kb;
    ctx.drawImage(img, this.x, this.y, this.w, this.h);
    for (const k of down) {
      ctx.save();
      ctx.beginPath();
      k.clip!.forEach((p, i) => {
        const x = this.x + p.x * this.scale, y = this.y + p.y * this.scale;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      });
      ctx.closePath();
      ctx.clip();
      // Inside this key's outline, swap in the render where every cap is sunk.
      ctx.drawImage(pressedImg, this.x, this.y, this.w, this.h);
      ctx.restore();
    }
  }
}
