// Scenes: little set pieces that play on a trigger, picked at random.
//
// A scene is a folder with scene.json plus its assets (images, sprite
// folders made by tools/keying, videos). Scenes come from two places:
//   - bundled:  public/scenes/<id>/ (listed in public/scenes/index.json)
//   - your own: ~/.config/paw-overlay/scenes/<id>/ on Linux,
//               %APPDATA%\paw-overlay\scenes\<id>\ on Windows
//               (just drop a folder in; it's picked up on the next start)
// See docs/SCENES.md for the format.

import { loadAnimFrom, drawFrame, frameAt, widthFor, dockedSide, type Anim } from "./sprites";

export type Trigger = "idle" | "wake" | "start";

export interface LayerDef {
  /** image: a PNG/WebP. sprite: a folder with sheet.png + manifest.json.
   *  video: webm (VP9 with alpha for a keyed clip) or mp4. "bed", "bed-blanket",
   *  "bed-front": the built-in dog bed, its blanket and its front rim; give
   *  all three the same position and draw her after the bed. */
  type: "image" | "sprite" | "video" | "bed" | "bed-blanket" | "bed-front";
  src?: string;
  /** Where: anchor edge of the screen, x offset from it, and bottom offset, in
   *  px at a 280 px tall strip (scaled with the strip). */
  anchor?: "left" | "center" | "right";
  x?: number;
  bottom?: number;
  height: number;
  flip?: boolean;
  opacity?: number;
  /** Sprites cut off by the camera on one side (manifest "dock"): fade that
   *  side out over this fraction of the width, e.g. 0.2, so she melts into
   *  the bed instead of ending in a straight edge. */
  fadeEdge?: number;
  /** Show only part of the layer: [left, top, right, bottom] as fractions of
   *  its box, e.g. [0, 0, 1, 0.8] hides a leg hanging out below the bed. */
  crop?: [number, number, number, number];
  /** Turn the layer, degrees clockwise, about the middle of its box. */
  rotate?: number;
}

export interface SceneDef {
  name: string;
  triggers: Trigger[];
  /** Relative chance against other scenes with the same trigger (default 1). */
  weight?: number;
  /** Seconds. Idle scenes: switch to another idle scene after this (omit to
   *  stay until you're back). Wake/start scenes: how long they play (default 1.5). */
  duration?: number;
  /** [side, bottom] px kept free at the screen's edges. Unlike the layers'
   *  offsets this doesn't grow with her size, so she stays in the corner. */
  margin?: [number, number];
  layers: LayerDef[];
}

interface Layer extends LayerDef {
  url?: string;
  image?: HTMLImageElement;
  anim?: Anim;
  video?: HTMLVideoElement;
}

export interface Scene extends SceneDef { id: string; layers: Layer[] }

const scratch = document.createElement("canvas");

interface Builtins { bed: HTMLImageElement; bedFront: HTMLImageElement; blanket: HTMLImageElement }

async function prepare(id: string, def: SceneDef, url: (src: string) => string): Promise<Scene | null> {
  try {
    const layers: Layer[] = [];
    for (const l of def.layers) {
      const layer: Layer = { ...l };
      if (l.src) layer.url = url(l.src);
      if (l.type === "image" && layer.url) {
        layer.image = new Image();
        layer.image.src = layer.url;
        await layer.image.decode();
      } else if (l.type === "sprite" && layer.url) {
        const a = await loadAnimFrom(`${id}:${l.src}`, layer.url);
        if (!a) throw new Error(`sprite ${l.src} missing`);
        layer.anim = a;
      } else if (l.type === "video" && layer.url) {
        const v = document.createElement("video");
        v.src = layer.url;
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        v.preload = "auto";
        layer.video = v;
      }
      layers.push(layer);
    }
    return { ...def, id, layers };
  } catch (e) {
    console.warn(`scene ${id} skipped:`, e);
    return null;
  }
}

export async function loadScenes(): Promise<Scene[]> {
  const out: Scene[] = [];
  // Bundled scenes.
  try {
    const ids = (await (await fetch("/scenes/index.json")).json()) as string[];
    for (const id of ids) {
      const base = `/scenes/${id}/`;
      const def = (await (await fetch(base + "scene.json")).json()) as SceneDef;
      const s = await prepare(id, def, (src) => new URL(src, location.origin + base).pathname);
      if (s) out.push(s);
    }
  } catch (e) {
    console.warn("bundled scenes:", e);
  }
  // Your own scenes, from the config folder (app only).
  if ("__TAURI_INTERNALS__" in window) {
    try {
      const { invoke, convertFileSrc } = await import("@tauri-apps/api/core");
      const found = await invoke<{ dir: string; json: string }[]>("user_scenes");
      for (const f of found) {
        const id = f.dir.split(/[\\/]/).pop()!;
        const def = JSON.parse(f.json) as SceneDef;
        const s = await prepare(id, def, (src) => convertFileSrc(`${f.dir}/${src}`));
        if (s) out.push(s);
      }
    } catch (e) {
      console.warn("user scenes:", e);
    }
  }
  return out;
}

export function pick(scenes: Scene[], trigger: Trigger, not?: Scene | null): Scene | null {
  let pool = scenes.filter((s) => s.triggers.includes(trigger));
  if (pool.length > 1 && not) pool = pool.filter((s) => s !== not);
  const total = pool.reduce((a, s) => a + (s.weight ?? 1), 0);
  let r = Math.random() * total;
  for (const s of pool) {
    r -= s.weight ?? 1;
    if (r <= 0) return s;
  }
  return pool[0] ?? null;
}

/** Start/stop a scene's videos. */
export function setPlaying(scene: Scene, on: boolean) {
  for (const l of scene.layers) {
    if (!l.video) continue;
    if (on) { l.video.currentTime = 0; void l.video.play().catch(() => {}); } else l.video.pause();
  }
}

/** H: height of the strip she's drawn in. s: her size, 1 = 100 %. */
export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, H: number, s: number, t: number, alpha: number, b: Builtins) {
  const [side, under] = scene.margin ?? [0, 0];
  for (const l of scene.layers) {
    const h = l.height * s;
    let src: CanvasImageSource | null = null, w = 0;
    if (l.type === "bed" || l.type === "bed-blanket" || l.type === "bed-front") {
      src = l.type === "bed" ? b.bed : l.type === "bed-blanket" ? b.blanket : b.bedFront;
      w = (b.bed.naturalWidth / b.bed.naturalHeight) * h;
    } else if (l.image) {
      src = l.image; w = (l.image.naturalWidth / l.image.naturalHeight) * h;
    } else if (l.video && l.video.videoWidth) {
      src = l.video; w = (l.video.videoWidth / l.video.videoHeight) * h;
    } else if (l.anim) {
      w = widthFor(l.anim, h);
    }
    const anchor = l.anchor ?? "right";
    const off = (l.x ?? 0) * s;
    const x = anchor === "left" ? side + off : anchor === "center" ? innerWidth / 2 - w / 2 + off : innerWidth - side - off - w;
    const bottom = H - under - (l.bottom ?? 0) * s;
    ctx.save();
    ctx.globalAlpha = alpha * (l.opacity ?? 1);
    if (l.rotate) {
      ctx.translate(x + w / 2, bottom - h / 2);
      ctx.rotate((l.rotate * Math.PI) / 180);
      ctx.translate(-x - w / 2, h / 2 - bottom);
    }
    if (l.crop) {
      const [cl, ct, cr, cb] = l.crop;
      ctx.beginPath();
      ctx.rect(x + w * cl, bottom - h + h * ct, w * (cr - cl), h * (cb - ct));
      ctx.clip();
    }
    if (l.anim && l.fadeEdge && dockedSide(l.anim)) {
      // Draw off-screen, erase the cut side with a gradient, then composite.
      const dpr = window.devicePixelRatio || 1;
      scratch.width = Math.ceil(w * dpr); scratch.height = Math.ceil(h * dpr);
      const o = scratch.getContext("2d")!;
      o.setTransform(dpr, 0, 0, dpr, 0, 0);
      o.clearRect(0, 0, w, h);
      drawFrame(o, l.anim, frameAt(l.anim, t), 0, h, h, !!l.flip);
      const side = dockedSide(l.anim)!;
      const flipped = !!l.flip;
      const right = (side === "right") !== flipped;
      const fw = w * l.fadeEdge;
      const g = right ? o.createLinearGradient(w - fw, 0, w, 0) : o.createLinearGradient(fw, 0, 0, 0);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(0.9, "rgba(0,0,0,1)");                // fully gone before the edge
      o.globalCompositeOperation = "destination-out";
      o.fillStyle = g;
      o.fillRect(right ? w - fw : -2, -2, fw + 4, h + 4);
      o.globalCompositeOperation = "source-over";
      ctx.drawImage(scratch, x, bottom - h, w, h);
    } else if (l.anim) {
      drawFrame(ctx, l.anim, frameAt(l.anim, t), x, bottom, h, !!l.flip);
    } else if (src) {
      if (l.flip) { ctx.translate(x + w, 0); ctx.scale(-1, 1); ctx.drawImage(src, 0, bottom - h, w, h); }
      else ctx.drawImage(src, x, bottom - h, w, h);
    }
    ctx.restore();
  }
}
