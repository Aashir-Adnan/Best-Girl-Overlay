// Her head follows the cursor. Each head is a real photo of her looking one
// way (tools/keying/parts.py), tagged with that yaw and pitch; the ones facing
// left are mirrored for the right. The nearest look is shown, and the head
// pivots at the neck to cover the angles in between.

export interface HeadPart {
  file: string;
  x: number; y: number; w: number; h: number;    // box in rig units
  yaw: number; pitch: number;                     // degrees; left and down negative
  img: HTMLImageElement;
}

interface Look {
  head: HeadPart; mirror: boolean; yaw: number; pitch: number;
  /** Cursor directions this look answers to: [yaw, pitch] in degrees. */
  at: [number, number][];
}

const DEPTH = 380;          // how far "in front of" the screen she sits, px at a 280 px strip
const HIGH: [number, number] = [20, 60];   // looking up to one side also covers straight up
const SWITCH_MARGIN = 9;    // degrees a new look must win by, so she doesn't flicker
const DWELL_MS = 160;       // shortest time on one look
const FADE_MS = 130;
const MAX_PIVOT = 13;       // degrees

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const DEG = 180 / Math.PI;

export class Gaze {
  private looks: Look[];
  private cur: Look;
  private prev: Look | null = null;
  private since = -1e9;
  private yaw = 0;
  private pitch = 0;

  constructor(heads: Record<string, HeadPart>, private neck: [number, number]) {
    this.looks = Object.values(heads).flatMap((head) => {
      const look = (mirror: boolean): Look => {
        const yaw = mirror ? -head.yaw : head.yaw;
        const at: Look["at"] = [[yaw, head.pitch]];
        if (yaw && head.pitch > 0) at.push([Math.sign(yaw) * HIGH[0], HIGH[1]]);
        return { head, mirror, yaw, pitch: head.pitch, at };
      };
      return head.yaw ? [look(false), look(true)] : [look(false)];
    });
    this.cur = this.looks.find((l) => !l.yaw && !l.pitch) ?? this.looks[0];
  }

  /** dx, dy: cursor minus her head, in px at a 280 px strip. room: how far the
   *  cursor can get from her on that side. She sits near a screen edge, so on
   *  the short side a small distance already has to mean a full turn. */
  update(dx: number, dy: number, room: number, now: number, dt: number) {
    const yaw = Math.atan2(dx, clamp(room * 0.55, 60, DEPTH)) * DEG;
    const pitch = Math.atan2(-dy, Math.hypot(DEPTH, dx)) * DEG;
    const k = 1 - Math.exp(-dt * 9);              // a dog's quick but not instant turn
    this.yaw += (yaw - this.yaw) * k;
    this.pitch += (pitch - this.pitch) * k;
    const off = (l: Look) => Math.min(...l.at.map(([y, p]) => Math.hypot(this.yaw - y, (this.pitch - p) * 1.15)));
    const best = this.looks.reduce((a, b) => (off(b) < off(a) ? b : a));
    if (best !== this.cur && now - this.since > DWELL_MS && off(best) < off(this.cur) - SWITCH_MARGIN) {
      this.prev = this.cur;
      this.cur = best;
      this.since = now;
    }
  }

  /** Draw in rig units; `tilt` (radians) and `bob` add to the pivot. */
  draw(ctx: CanvasRenderingContext2D, now: number, tilt: number, bob: number) {
    const a = clamp((now - this.since) / FADE_MS, 0, 1);
    // Old one stays solid while the new one comes in, so she's never see-through.
    if (this.prev && a < 1) this.drawLook(ctx, this.prev, Math.min(1, 2 - 2 * a), tilt, bob);
    this.drawLook(ctx, this.cur, this.prev ? Math.min(1, 2 * a) : 1, tilt, bob);
  }

  private drawLook(ctx: CanvasRenderingContext2D, l: Look, alpha: number, tilt: number, bob: number) {
    const dYaw = clamp(this.yaw - l.yaw, -40, 40), dPitch = clamp(this.pitch - l.pitch, -40, 40);
    const [nx, ny] = this.neck;
    // In profile, looking up or down turns the head in the picture plane; face
    // on, it's a small lean sideways and a small rise or dip instead.
    const side = Math.sin(l.yaw / DEG);
    const turn = clamp(-side * dPitch * 0.6 + (1 - Math.abs(side)) * dYaw * 0.22, -MAX_PIVOT, MAX_PIVOT);
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(nx + dYaw * 0.12, ny + bob - dPitch * 0.08);
    ctx.rotate(turn / DEG + tilt);
    if (l.mirror) ctx.scale(-1, 1);
    ctx.translate(-nx, -ny);
    ctx.drawImage(l.head.img, l.head.x, l.head.y, l.head.w, l.head.h);
    ctx.restore();
  }
}
