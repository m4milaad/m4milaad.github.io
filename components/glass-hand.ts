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

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function openingPose(elapsed: number) {
  const step = Math.min(opening.length - 1, elapsed * 30 / 4000);
  const i = Math.floor(step);
  const next = opening[i + 1] || opening[i];
  const [x, y, angle] = opening[i].map((v, k) => mix(v, next[k], step - i));
  return { x, y, angle, done: step === opening.length - 1 };
}

export function createHand(ctx: CanvasRenderingContext2D, atlas: HTMLImageElement) {
  const canvas = ctx.canvas;
  canvas.width = tileWidth;
  canvas.height = tileHeight;
  canvas.style.transformOrigin = `${palmX}px ${palmY}px`;
  let previousRow = -1;
  let previousColumn = -1;

  function tile(column: number, row: number, weight: number) {
    if (weight <= 0) return;
    ctx.globalAlpha = weight;
    ctx.drawImage(atlas, column * tileWidth, row * tileHeight, tileWidth, tileHeight,
      0, 0, tileWidth, tileHeight);
  }

  function pose(pressure: number, height: number) {
    let col = 0;
    while (col < heights.length - 2 && height > heights[col + 1]) col++;
    const u = Math.max(0, Math.min(1, (height - heights[col]) / (heights[col + 1] - heights[col])));
    const depth = pressure * 8;
    const column = col + u;
    if (Math.abs(previousRow - depth) < 0.01 && Math.abs(previousColumn - column) < 0.01) return;
    previousRow = depth;
    previousColumn = column;
    const row = Math.floor(depth);
    const v = depth - row;
    // Add premultiplied alpha so the dark centre stays solid between samples.
    ctx.clearRect(0, 0, tileWidth, tileHeight);
    ctx.globalCompositeOperation = "lighter";
    tile(col, row, (1 - u) * (1 - v));
    tile(col + 1, row, u * (1 - v));
    tile(col, row + 1, (1 - u) * v);
    tile(col + 1, row + 1, u * v);
  }

  return (x: number, y: number, angle: number, pressure: number) => {
    // Distance to the elbow, fitted to the observed wrist falloff. Points at
    // the same height near the sides have a longer shadow than at the centre.
    const height = 722 - Math.hypot((x - 383) * 1.188, 722 - y);
    pose(pressure, height);
    const scale = Math.min(innerHeight / 405, innerWidth / 365);
    const left = x / 720 * innerWidth - palmX;
    const top = y / 405 * innerHeight - palmY;
    canvas.style.transform = `translate3d(${left}px,${top}px,0) rotate(${angle}rad) scale(${scale})`;
  };
}
