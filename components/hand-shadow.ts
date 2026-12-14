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
type Bone = [Joint, Joint];

function smooth(t: number) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

export function createGestureRenderer(ctx: CanvasRenderingContext2D, palmX: number, palmY: number) {
  const width = ctx.canvas.width;
  const height = palmY + 23;
  const shadow = new Float32Array(width * height);
  const bones: Bone[] = [];
  const diffuse = new Float32Array(width * height);
  const neutral = new Float32Array(shadow.length);
  const detail = new Float32Array(shadow.length);
  const coverage = new Float32Array(shadow.length);
  const restCoverage = new Float32Array(shadow.length);
  const offsetX = new Float32Array(shadow.length);
  const offsetY = new Float32Array(shadow.length);
  const folded = new Float32Array(shadow.length);
  let restBones: Bone[] = [];
  let restHeight = -1;

  // Project tapered segments with a soft penumbra. A joint closer to the
  // pane casts a denser, sharper shadow and can hide a segment behind it.
  function cast(a: Joint, b: Joint, plane: number, scatter: number, rest?: Bone) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const squared = dx * dx + dy * dy;
    const inv = 1 / Math.max(.001, squared);
    const depthWeight = smooth(squared / 205);
    const closest = Math.max(a.z, b.z);
    const ax = rest ? rest[0].x - a.x : 0, ay = rest ? rest[0].y - a.y : 0;
    const bx = rest ? rest[1].x - b.x : 0, by = rest ? rest[1].y - b.y : 0;
    const depthChange = rest ? Math.max(Math.abs(rest[0].z - a.z), Math.abs(rest[1].z - b.z)) : 0;
    const occlusion = smooth((depthChange - 3) / 18);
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

        // Follow the original contour with the bone. Neighbouring joints
        // share control near a crease so their edges stay connected.
        if (distance >= radius + 16) continue;
        const influence = 1 - distance / (radius + 16);
        const weight = influence * influence * influence;
        folded[i] = Math.max(folded[i], occlusion * smooth(influence * 2.5));
        coverage[i] += weight;
        offsetX[i] += weight * (ax + (bx - ax) * t);
        offsetY[i] += weight * (ay + (by - ay) * t);
      }
    }
  }

  function project(pose: IdlePose | null, heightFactor: number) {
    bones.length = 0;
    shadow.fill(0);
    coverage.fill(0);
    offsetX.fill(0);
    offsetY.fill(0);
    folded.fill(0);
    const yaw = pose?.yaw ?? 0;
    const cup = pose?.cup ?? 0;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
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
      const finger = pose?.fingers[i];
      const angle = Math.atan2(tx - bx, by - ty) + (finger?.fan ?? 0);
      const length = Math.hypot(tx - bx, ty - by);
      // Cup the ring and little metacarpals into the palm.
      const arch = [0, .5, 3, 7][i] * cup;
      let x = bx - .63 * arch, y = by + .36 * arch, z = arch;
      const heel = joint(.68 * bx, -14, -8, 20);
      let base = joint(x, y, z, rootRadius + .9, heel);
      previous = joint(.77 * x, y + 2, z, 15.5, previous);
      let bend = 0;
      const angles = finger ? [finger.base, finger.middle, finger.tip] : [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        bend += angles[k];
        const bone = lengths[k] * length;
        x += Math.sin(angle) * Math.cos(bend) * bone;
        y -= Math.cos(angle) * Math.cos(bend) * bone;
        z += Math.sin(bend) * bone;
        const radius = rootRadius + (tipRadius - rootRadius) * (k + 1) / 3;
        base = joint(x, y, z, radius, base);
      }
      if (i === 0) pad = base;
    }

    // Rotate the thumb across the palm from its saddle joint, bending the
    // last two segments around the fingers late in opposition.
    const thumb = pose?.thumb ?? 0;
    const raised = heightFactor * (1 - Math.max(0, thumb));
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
    joint(22 - cup * 4, -31, -2, 20, palm);
    bones.forEach(([a, b], i) => {
      const scatter = i >= thumbStart && i < thumbEnd ? 5 + 6 * raised : 0;
      cast(a, b, plane, scatter, pose ? restBones[i] : undefined);
    });
    // Diffuse the combined silhouette through the pane, including the
    // seams between overlapping digits. The kernel is separable.
    for (let i = 4; i < shadow.length - 4; i++) {
      diffuse[i] = (shadow[i - 4] + 4 * shadow[i - 2] + 6 * shadow[i] + 4 * shadow[i + 2] + shadow[i + 4]) / 16;
    }
    for (let i = 4 * width; i < shadow.length - 4 * width; i++) {
      shadow[i] = (diffuse[i - 4 * width] + 4 * diffuse[i - 2 * width] + 6 * diffuse[i] +
        4 * diffuse[i + 2 * width] + diffuse[i + 4 * width]) / 16;
    }
    return pad;
  }

  function sampleDetail(x: number, y: number) {
    if (x < 0 || x >= width - 1 || y < 0 || y >= height - 1) return 0;
    const col = Math.floor(x), row = Math.floor(y);
    const i = row * width + col;
    const u = x - col, v = y - row;
    return (1 - v) * ((1 - u) * detail[i] + u * detail[i + 1]) +
      v * ((1 - u) * detail[i + width] + u * detail[i + width + 1]);
  }

  return (pose: IdlePose, handHeight: number) => {
    // Only joint motion changes the silhouette. Subtract the rig's neutral
    // projection from the actual hand to retain its exact proportions,
    // shading and webbing, including when the wrist is high on the pane.
    const heightFactor = smooth((handHeight - 260) / 100);
    if (heightFactor !== restHeight) {
      project(null, heightFactor);
      restBones = bones.slice();
      neutral.set(shadow);
      restCoverage.set(coverage);
      restHeight = heightFactor;
    }
    const pad = project(pose, heightFactor);
    const image = ctx.getImageData(0, 0, width, height);
    for (let i = 0; i < detail.length; i++) detail[i] = image.data[i * 4 + 3] / 255 - neutral[i];
    for (let row = 4; row < height - 4; row++) {
      for (let col = 0; col < width; col++) {
        const i = row * width + col;
        const pixel = i * 4;
        // Retain the recorded wrist and its height-dependent falloff.
        const thumbSide = smooth((palmX - col - 32) / 30);
        const mask = smooth((palmY - row + 6 + 12 * thumbSide) / 37);
        const weight = coverage[i];
        if (!mask || (!weight && !restCoverage[i])) continue;
        const dx = weight ? offsetX[i] / weight : 0;
        const dy = weight ? offsetY[i] / weight : 0;
        // A tucked fingertip no longer contributes detail once occluded.
        const visible = restCoverage[i] ? smooth(2 * weight / restCoverage[i]) : 1;
        const tracking = (1 - folded[i]) * (1 - smooth((dx * dx + dy * dy) / 400));
        let density = shadow[i] + visible * tracking * sampleDetail(col + dx, row + dy);
        // Contact flattens the pad and sharpens just the point of impact.
        if (pose.tap && pad) {
          const r2 = (col - palmX - pad.x) ** 2 + (row - palmY - pad.y) ** 2;
          density += pose.tap * smooth((102 - r2) / 75) * (1 - density);
        }
        const alpha = image.data[pixel + 3];
        if (Math.abs(255 * density - alpha) * mask < .5) continue;
        image.data[pixel] = image.data[pixel + 1] = 7;
        image.data[pixel + 2] = 9;
        image.data[pixel + 3] = alpha + (255 * density - alpha) * mask;
      }
    }
    ctx.putImageData(image, 0, 0);
  };
}
