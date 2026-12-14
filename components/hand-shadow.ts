import type { IdlePose } from "./idle-hand";

// Resting knuckles, pad centres and radii measured in the shadow atlas.
// Z increases towards the glass. The palm backs away as the fingers curl.
const digits = [
  [-29, -52, -33, -120, 9.7, 7.4],
  [-7, -55, -7, -135, 10.2, 7.6],
  [14, -52, 20, -121, 9.7, 7.4],
  [35, -42, 44, -91, 8.1, 6.4],
];
const lengths = [.47, .30, .23];

type Joint = { x: number; y: number; z: number; radius: number };

function smooth(t: number) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

export function createGestureRenderer(ctx: CanvasRenderingContext2D, palmX: number, palmY: number) {
  const width = ctx.canvas.width;
  const height = palmY + 23;
  const shadow = new Float32Array(width * height);
  const bones: [Joint, Joint][] = [];
  const diffuse = new Float32Array(width * height);

  // Project tapered segments with a soft penumbra. A joint closer to the
  // pane casts a denser, sharper shadow and can hide a segment behind it.
  function cast(a: Joint, b: Joint, plane: number, scatter: number) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const squared = dx * dx + dy * dy;
    const inv = 1 / Math.max(.001, squared);
    const depthWeight = smooth(squared / 205);
    const closest = Math.max(a.z, b.z);
    const pad = Math.ceil(Math.max(a.radius, b.radius)) + 17;
    const left = Math.max(-palmX, Math.floor(Math.min(a.x, b.x)) - pad);
    const right = Math.min(width - palmX, Math.ceil(Math.max(a.x, b.x)) + pad);
    const top = Math.max(-palmY, Math.floor(Math.min(a.y, b.y)) - pad);
    const bottom = Math.min(height - palmY, Math.ceil(Math.max(a.y, b.y)) + pad);
    for (let y = top; y < bottom; y++) {
      let i = (y + palmY) * width + left + palmX;
      for (let x = left; x < right; x++, i++) {
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) * inv));
        // A bone facing the viewer presents its near end. Avoid swapping
        // between the two endpoints as its projected length passes zero.
        const gap = Math.max(0, plane - closest + (closest - a.z - t * (b.z - a.z)) * depthWeight);
        const radius = a.radius + (b.radius - a.radius) * (.5 + (t - .5) * depthWeight);
        const distance = Math.sqrt((x - a.x - dx * t) ** 2 + (y - a.y - dy * t) ** 2);
        const softness = Math.min(17, 4 + .103 * gap + scatter);
        const edge = smooth(.5 + (radius - distance) / (2 * softness));
        const alpha = edge * (1 - Math.min(.065, gap * .0011));
        shadow[i] = Math.max(shadow[i], alpha);
      }
    }
  }

  return (pose: IdlePose, handHeight: number) => {
    if (!pose.blend) return;
    bones.length = 0;
    shadow.fill(0);
    const cos = Math.cos(pose.yaw), sin = Math.sin(pose.yaw);
    let plane = 8;
    function joint(x: number, y: number, z: number, radius: number, parent?: Joint) {
      const point = { x: x * cos + z * sin, y, z: z * cos - x * sin, radius };
      plane = Math.max(plane, point.z);
      if (parent) bones.push([parent, point]);
      return point;
    }

    let previous: Joint | undefined;
    let pad: Joint | undefined;
    for (let i = 0; i < digits.length; i++) {
      const [bx, by, tx, ty, rootRadius, tipRadius] = digits[i];
      const finger = pose.fingers[i];
      const angle = Math.atan2(tx - bx, by - ty) + finger.fan;
      const length = Math.hypot(tx - bx, ty - by);
      // Cup the ring and little metacarpals into the palm.
      const arch = [0, .5, 3, 7][i] * pose.cup;
      let x = bx * (1 - .05 * pose.cup) - .63 * arch, y = by + .36 * arch, z = arch;
      const heel = joint(.68 * bx, -14, -8, 20);
      let base = joint(x, y, z, rootRadius + .9 + 1.5 * pose.cup, heel);
      previous = joint(.77 * x, y + 2, z, 15.5 + pose.cup, previous);
      let bend = 0;
      const angles = [finger.base, finger.middle, finger.tip];
      for (let k = 0; k < 3; k++) {
        bend += angles[k];
        const bone = lengths[k] * length;
        x += Math.sin(angle) * Math.cos(bend) * bone;
        y -= Math.cos(angle) * Math.cos(bend) * bone;
        z += Math.sin(bend) * bone;
        const radius = rootRadius + (tipRadius - rootRadius) * (k + 1) / 3 +
          [2.6, 2.2, 1.3][k] * Math.sin(finger.base);
        base = joint(x, y, z, radius, base);
      }
      if (i === 0) pad = base;
    }

    // Rotate the thumb across the palm from its saddle joint, bending the
    // last two segments around the fingers late in opposition.
    const thumb = pose.thumb;
    const raised = smooth((handHeight - 260) / 100) * (1 - Math.max(0, thumb));
    let x = -25, y = -5 + raised * 3, z = -5;
    const thumbStart = bones.length;
    let parent = joint(x, y, z, 17);
    for (const [length, heading, sweep, rise, radius] of [
      [33, -1.07, .23, .63, 13.5],
      [20, -.85, 1.93, 1.12, 11.6],
      [20, -.65, 2.37, .56, 9.2],
    ]) {
      const yaw = heading + sweep * thumb;
      const pitch = rise * thumb - .25 * raised;
      x += length * Math.sin(yaw) * Math.cos(pitch);
      y -= length * Math.cos(yaw) * Math.cos(pitch);
      z += length * Math.sin(pitch);
      parent = joint(x, y, z, radius, parent);
    }

    const thumbEnd = bones.length;
    const palm = joint(-19, -31, -3, 21);
    joint(22 - pose.cup * 4, -31, -2, 20, palm);
    bones.forEach(([a, b], i) => {
      const scatter = i >= thumbStart && i < thumbEnd ? 5 + 6 * raised : 0;
      cast(a, b, plane, scatter);
    });
    // Diffuse the combined silhouette through the pane, including the
    // seams between overlapping digits. The kernel is separable.
    for (let i = 4; i < shadow.length - 4; i++) {
      diffuse[i] = (shadow[i - 4] + 4 * shadow[i - 2] + 6 * shadow[i] + 4 * shadow[i + 2] + shadow[i + 4]) / 16;
    }
    const image = ctx.getImageData(0, 0, width, height);
    const thumbMotion = smooth(Math.abs(thumb) / .14);
    for (let row = 4; row < height - 4; row++) {
      for (let col = 0; col < width; col++) {
        const i = row * width + col;
        const pixel = i * 4;
        // Retain the recorded wrist and its height-dependent falloff.
        const thumbSide = smooth((palmX - col - 32) / 30);
        const mask = pose.blend * smooth((palmY - row + 6 + 12 * thumbSide) / 37) *
          (1 - thumbSide * (1 - thumbMotion) * smooth((row - palmY + 95) / 25));
        let density = (diffuse[i - 4 * width] + 4 * diffuse[i - 2 * width] + 6 * diffuse[i] +
          4 * diffuse[i + 2 * width] + diffuse[i + 4 * width]) / 16;
        // Contact flattens the pad and sharpens just the point of impact.
        if (pose.tap && pad) {
          const r2 = (col - palmX - pad.x) ** 2 + (row - palmY - pad.y) ** 2;
          density += pose.tap * smooth((102 - r2) / 75) * (1 - density);
        }
        const alpha = image.data[pixel + 3];
        image.data[pixel] = image.data[pixel + 1] = 7;
        image.data[pixel + 2] = 9;
        image.data[pixel + 3] = alpha + (255 * density - alpha) * mask;
      }
    }
    ctx.putImageData(image, 0, 0);
  };
}
