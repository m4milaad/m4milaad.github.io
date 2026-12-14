import { createGestureRenderer } from "./hand-shadow";
import type { IdlePose } from "./idle-hand";

/**
 * The recording shows a 720 × 405 viewport. The atlas contains only the
 * shadow, registered at the palm. Rows follow the fingers spreading into
 * contact, columns follow the wrist lifting as the hand moves down the glass.
 */
const heights = [95, 135, 170, 200, 225, 245, 265, 282, 298, 315, 335, 360];
const tileWidth = 224;
const tileHeight = 392;
const palmX = 124;
const palmY = 154;

// Opening sweep, measured every four frames at 30 fps. Position and roll are
// independent because the wrist turns after the palm changes direction.
const opening = [
  [418, 99, 0.051], [359, 100, 0.003], [308, 106, -0.044], [249, 120, -0.100],
  [194, 156, -0.129], [180, 191, -0.172], [201, 208, -0.251], [236, 215, -0.310],
  [268, 219, -0.320], [301, 222, -0.318], [319, 228, -0.277], [336, 239, -0.235],
  [346, 250, -0.209], [352, 262, -0.182], [362, 275, -0.179], [365, 282, -0.171],
  [367, 289, -0.159], [366, 296, -0.150], [366, 298, -0.147],
];
const sweep = [0, 1, 2].map(axis => opening.map(pose => pose[axis]));

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// Samples at 30 Hz. The pads make contact first. The fingers keep opening,
// relax back into the grip, then start closing before the palm lifts.
const push = [0, .10, .39, .77, .96, 1];
const lift = [1, .94, .86, .61, .45, .33, .21, .14, .095, .065, .04, .02, .008, 0];
const openFingers = [0, -.1, -.36, -.25, 0, .42, .97, 1, .81, .52, .2, .04, 0];
const closeFingers = [0, -.14, -.47, -.76, -.62, -.48, -.34, -.18, -.08, 0];

function sample(values: number[], frame: number) {
  if (frame >= values.length - 1) return values[values.length - 1];
  // Match the velocity through each recorded pose. Flatten the tangent at
  // a reversal so the palm never snaps around or pushes through the pane.
  const i = Math.floor(frame);
  const a = values[i], b = values[i + 1];
  const before = a - (values[i - 1] ?? a);
  const after = (values[i + 2] ?? b) - b;
  const delta = b - a;
  const slope = (d: number) => d * delta > 0 ? 2 * d * delta / (d + delta) : 0;
  const t = frame - i;
  return mix(a, b, t * t * (3 - 2 * t)) +
    t * (1 - t) * ((1 - t) * slope(before) - t * slope(after));
}

export function createContact() {
  let down = false;
  let elapsed = 1000;
  let startPressure = 0;
  let startSpread = 0;
  let pressure = 0;
  let spread = 0;

  function setContact(next: boolean) {
    // A quick tap still leaves a brief, visible impression.
    if (next === down || (!next && elapsed < 155)) return;
    down = next;
    elapsed = 0;
    startPressure = pressure;
    startSpread = spread;
  }

  function advance(active: boolean, dt: number) {
    setContact(active);
    elapsed += dt;
    const frame = elapsed * .03;
    const amount = down ? sample(push, frame) : 1 - sample(lift, frame);
    pressure = mix(startPressure, Number(down), amount);
    const rebound = sample(down ? openFingers : closeFingers, frame);
    spread = startSpread * (1 - amount) + rebound * Math.abs(Number(down) - startPressure);
    return { pressure, spread, moving: frame < (down ? openFingers.length : lift.length) };
  }
  return { setContact, advance };
}

export function openingPose(elapsed: number) {
  const step = elapsed * 30 / 4000;
  const [x, y, angle] = sweep.map(axis => sample(axis, step));
  return { x, y, angle, done: step >= opening.length - 1 };
}

// The webbing stays anchored as the distal joints fan out. The thumb
// pivots upwards while the four fingertips separate laterally.
function fingerMotion(ctx: CanvasRenderingContext2D) {
  const height = palmY + 20;
  const pixels = ctx.createImageData(tileWidth, height);
  const shape = new Float32Array(tileWidth * height * 2);
  const pad = new Float32Array(tileWidth * height);
  const digit = new Uint8Array(tileWidth * height);
  // Thumb, index, middle, ring and little finger. The outer two fingers
  // relax more slowly than the index and middle fingers.
  const response = [82, 50, 56, 71, 88];
  const bend = new Float32Array(5);
  const sway = new Float32Array(5);
  const ramp = (t: number) => Math.max(0, Math.min(1, t));
  for (let i = 0; i < tileWidth * height; i++) {
    const x = i % tileWidth - palmX;
    const y = Math.floor(i / tileWidth) - palmY;
    const thumb = ramp((-x - 40) / 46) * ramp((y + 88) / 24) * ramp((18 - y) / 30);
    const finger = ramp((-y - 37) / (x > 32 ? 56 : 88)) * (1 - thumb);
    const side = ramp((x + 10) / 21) * 2 - 1;
    digit[i] = thumb > 0 ? 0 : x < -27 ? 1 : x < 3 ? 2 : x < 31 ? 3 : 4;
    pad[i] = Math.max(thumb, finger) ** 2;
    shape[i * 2] = finger * side * (Math.abs(x) > 34 ? 4.4 : 5.1) - thumb;
    shape[i * 2 + 1] = -finger * (x > 32 ? .6 : 1.4) - 3.7 * thumb;
    pixels.data[i * 4] = pixels.data[i * 4 + 1] = 7;
    pixels.data[i * 4 + 2] = 9;
  }
  function advance(vy: number, vx: number, pressure: number, dt: number) {
    const freedom = 1 - .8 * pressure;
    const curl = Math.tanh(vy / 540) * freedom;
    const drift = Math.tanh(vx / 770) * freedom;
    let changing = Math.abs(vy) + Math.abs(vx) > 2;
    for (let i = 0; i < response.length; i++) {
      const follow = 1 - Math.exp(-dt / response[i]);
      const dy = curl * response[i] * .039 - bend[i];
      const dx = drift * response[i] * .022 - sway[i];
      bend[i] += dy * follow;
      sway[i] += dx * follow;
      changing ||= Math.abs(dy) + Math.abs(dx) > .015;
    }
    return changing;
  }
  function paint(spread: number, pressure: number) {
    const input = ctx.getImageData(0, 0, tileWidth, height + 1).data;
    const stride = tileWidth * 4;
    for (let i = 0; i < tileWidth * height; i++) {
      if (!pad[i]) {
        pixels.data[i * 4 + 3] = input[i * 4 + 3];
        continue;
      }
      const dx = pad[i] * sway[digit[i]] - shape[i * 2] * spread;
      const dy = pad[i] * bend[digit[i]] - shape[i * 2 + 1] * spread;
      const u = Math.floor(dx), v = Math.floor(dy);
      const j = (i + u + v * tileWidth) * 4 + 3;
      const top = mix(input[j], input[j + 4], dx - u);
      const bottom = mix(input[j + stride], input[j + stride + 4], dx - u);
      const alpha = mix(top, bottom, dy - v);
      // Contact reduces light scattering only beneath the finger pads.
      // Preserve the soft edge of each pad while its centre darkens.
      const density = alpha / 255;
      pixels.data[i * 4 + 3] = alpha + 64 * density * (1 - density) * pressure * pad[i];
    }
    ctx.putImageData(pixels, 0, 0);
  }
  return { advance, paint };
}

export function createHand(ctx: CanvasRenderingContext2D, atlas: HTMLImageElement) {
  const canvas = ctx.canvas;
  canvas.width = tileWidth;
  canvas.height = tileHeight;
  canvas.style.transformOrigin = `${palmX}px ${palmY}px`;
  let previousRow = -1;
  let previousColumn = -1;
  let previousSpread = 0;
  const flex = fingerMotion(ctx);
  const gesture = createGestureRenderer(ctx, palmX, palmY);

  function tile(column: number, row: number, weight: number) {
    if (weight <= 0) return;
    ctx.globalAlpha = weight;
    ctx.drawImage(atlas, column * tileWidth, row * tileHeight, tileWidth, tileHeight,
      0, 0, tileWidth, tileHeight);
  }

  let fingersMoving = false;
  function pose(pressure: number, height: number, spread: number, changing: boolean, idle: IdlePose) {
    let col = 0;
    while (col < heights.length - 2 && height > heights[col + 1]) col++;
    const u = Math.max(0, Math.min(1, (height - heights[col]) / (heights[col + 1] - heights[col])));
    const depth = pressure * 8;
    const column = col + u;
    if (!changing && !idle.active && !fingersMoving && Math.abs(previousRow - depth) < 0.01 && Math.abs(previousColumn - column) < 0.01 &&
        Math.abs(previousSpread - spread) < .005) return;
    previousRow = depth;
    previousColumn = column;
    previousSpread = spread;
    const row = Math.floor(depth);
    const v = depth - row;
    // Add premultiplied alpha so the dark centre stays solid between samples.
    ctx.clearRect(0, 0, tileWidth, tileHeight);
    ctx.globalCompositeOperation = "lighter";
    tile(col, row, (1 - u) * (1 - v));
    tile(col + 1, row, u * (1 - v));
    tile(col, row + 1, (1 - u) * v);
    tile(col + 1, row + 1, u * v);
    if (changing || pressure > .01 || Math.abs(spread) > .005) flex.paint(spread, pressure);
    if (idle.active) gesture(idle, height);
    fingersMoving = changing || idle.active;
  }

  return (x: number, y: number, angle: number, pressure: number, spread: number,
          vy: number, vx: number, dt: number, idle: IdlePose) => {
    // Distance to the elbow, fitted to the observed wrist falloff. Points at
    // the same height near the sides have a longer shadow than at the centre.
    const height = 722 - Math.hypot((x - 383) * 1.188, 722 - y);
    const changing = flex.advance(vy, vx, pressure, dt);
    pose(pressure, height, spread, changing, idle);
    x += idle.drift;
    y -= idle.lift;
    angle += idle.turn;
    const scale = Math.min(innerHeight / 405, innerWidth / 365);
    const left = x / 720 * innerWidth - palmX;
    const top = y / 405 * innerHeight - palmY;
    canvas.style.transform = `translate3d(${left}px,${top}px,0) rotate(${angle}rad) scale(${scale})`;
    return changing;
  };
}
