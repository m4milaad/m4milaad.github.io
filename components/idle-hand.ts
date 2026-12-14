const gestures = ["fist", "roll", "stretch", "point", "double-tap"] as const;

function ease(t: number) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

// Angles in degrees for the base, middle and tip joints. Approximate fist
// ranges from Mentzel et al. (doi:10.1055/s-0031-1271804).
const limits = [[79, 88, 52], [83, 90, 60], [87, 90, 64], [92, 88, 66]];
const radians = Math.PI / 180;

// Ease into a nearly constant angular speed through the portion of the
// curl where the fingertip travels fastest in the plane of the screen.
function flex(t: number): number {
  t = Math.max(0, Math.min(1, t));
  if (t > .5) return 1 - flex(1 - t);
  const ramp = .16;
  return t < ramp ? t * t / (2 * ramp * (1 - ramp)) : (t - ramp / 2) / (1 - ramp);
}

export function createIdleHand() {
  let index = -1;
  let elapsed = 0;
  let release = 0;
  let releaseRate = 1;
  const fingers = limits.map(() => ({ base: 0, middle: 0, tip: 0, fan: 0 }));
  const pose = {
    fingers, active: false, contactBlock: 0, thumb: 0, cup: 0, tap: 0,
    turn: 0, yaw: 0, lift: 0, drift: 0,
  };

  function begin() {
    const count = gestures.length;
    index = index < 0 ? Math.floor(Math.random() * count) :
      (index + 1 + Math.floor(Math.random() * (count - 1))) % count;
    elapsed = release = 0;
    pose.active = true;
  }

  // Each interval has an approach, a hold, and a release. The shared hold
  // keeps the index tucked until the thumb has started to unwrap.
  function arc(start: number, closed: number, open: number, end: number) {
    return ease((elapsed - start) / (closed - start)) * ease((end - elapsed) / (end - open));
  }
  function bend(start: number, closed: number, open: number, end: number) {
    return flex((elapsed - start) / (closed - start)) * flex((end - elapsed) / (end - open));
  }

  function advance(dt: number, interrupted: boolean) {
    if (!pose.active) return;
    if (interrupted || release) {
      // A nearly open hand can resume contact sooner than a closed fist.
      // Freeze the rate on the first input so repeated events don't accelerate it.
      if (!release) {
        const bend = Math.max(...fingers.map(finger => finger.middle));
        releaseRate = 320 / (145 + 175 * Math.min(1, bend / 1.45));
      }
      release += dt * releaseRate;
    } else {
      elapsed += dt;
    }
    const gesture = gestures[index];
    const grip = gesture === "fist" || gesture === "point";
    const relax = 1 - ease(release / 290);
    const wrist = arc(0, 1130, 1160, 2300) * relax;
    const stretch = gesture === "stretch" ? arc(170, 835, 1040, 1910) * relax : 0;
    const tap = gesture === "double-tap" ?
      (arc(360, 565, 630, 890) + .9 * arc(930, 1120, 1190, 1530)) * relax : 0;
    const wave = gesture === "roll" ? arc(480, 1190, 1220, 2040) * relax : 0;

    pose.tap = ease((tap - .65) / .35);
    pose.turn = wrist * [.084, -.066, .050, -.105, .027][index] + .09 * wave;
    pose.yaw = wrist * [.29, -.065, -.04, .19, .055][index] + .12 * wave;
    pose.drift = wrist * [-4, 3, -2, 4, 1][index] - 4 * wave;
    pose.lift = wrist * [5, 3, 4, 9, 3][index] - 3 * tap;
    pose.cup = grip ? arc(100, 1050, 1170, 2130) * relax : .24 * wave;
    // The thumb starts turning early, then crosses the folded fingers.
    pose.thumb = grip ? (.24 * arc(5, 570, 1450, 2220) + .76 * arc(395, 950, 1220, 1800)) *
      (gesture === "point" ? .78 : 1) * (1 - ease(release / 210)) : .18 * wrist - .33 * stretch;

    let curl = Math.abs(pose.thumb);
    for (let i = 0; i < fingers.length; i++) {
      const finger = fingers[i];
      let start = 65 + [12, 0, 17, 38][i];
      let closed = 935;
      let open = 1300 + i * 12;
      let end = 2130 + i * 15;
      let amount = 1;
      switch (gesture) {
        case "point":
          amount = i === 0 ? .045 : .95;
          break;
        case "roll":
          start = 95 + (3 - i) * 228;
          closed = start + 610;
          open = closed + 40;
          end = open + 695;
          amount = [.61, .68, .73, .71][i];
          break;
        case "stretch":
          start = 1010 + (3 - i) * 49;
          closed = start + 465;
          open = closed + 20;
          end = open + 540;
          amount = [.19, .21, .28, .33][i];
          break;
        case "double-tap":
          start = 55 + i * 26;
          closed = 460 + i * 44;
          open = 1420 + i * 45;
          end = 2010 + i * 35;
          amount = [.17, .14, .18, .23][i];
          break;
      }

      // PIP flexion leads closure. MCP and DIP start the return first.
      // Joint sequence adapted from doi:10.3390/biomimetics8020244.
      const base = bend(start + 53, closed, open, end - 34);
      const middle = bend(start, closed - 85, open + 64, end);
      const tip = bend(start + 42, closed - 53, open + 19, end - 22);
      const [mcp, pip, dip] = limits[i];
      const echo = tap * [1, .18, .065, .02][i];
      finger.base = (base * amount + .38 * echo) * mcp * radians * (1 - flex(release / 258));
      finger.middle = (middle * amount - .09 * echo) * pip * radians * (1 - flex((release - 22) / 265));
      finger.tip = (tip * amount - .13 * echo) * dip * radians * (1 - flex(release / 270));
      finger.fan = (i - 1.35) * (.135 * stretch - .061 * pose.cup) - .125 * echo;
      curl = Math.max(curl, finger.base, finger.middle, Math.abs(finger.fan));
    }
    // Respond to a press as the joints straighten, even midway through a
    // gesture. This affects contact timing only, never silhouette opacity.
    pose.contactBlock = ease(curl / .36);
    pose.active = elapsed < 2360 && release < 320;
  }
  return { begin, advance, pose };
}

export type IdlePose = ReturnType<typeof createIdleHand>["pose"];
