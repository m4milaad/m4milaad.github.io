"use client";

import { useEffect, useRef } from "react";
import { createContact, createHand, openingPose } from "./glass-hand";
import { createIdleHand } from "./idle-hand";

function GlassIntro() {
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const intro = ref.current!;
    const events = new AbortController();
    const dismiss = () => {
      intro.hidden = true;
      events.abort();
    };
    const reduced = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
    if (location.hash || scrollY || reduced.matches || getComputedStyle(intro).visibility === "hidden") return dismiss();
    intro.dataset.playing = "";
    const { signal } = events;
    intro.addEventListener("click", dismiss, { signal });
    intro.addEventListener("animationend", event => {
      if (event.target === intro) dismiss();
    }, { signal });
    window.addEventListener("keydown", event => {
      if (event.key === "Escape") dismiss();
    }, { signal });
    window.addEventListener("scroll", dismiss, { signal, passive: true });
    window.addEventListener("hashchange", dismiss, { signal });
    reduced.addEventListener("change", dismiss, { signal });
    return () => events.abort();
  }, []);

  return (
    <button type="button" className="glass-intro" ref={ref}>
      <span className="glass-quote">
        <span>Some things are</span>{" "}
        <span>best understood</span>{" "}
        <span>from <i>the other side</i></span>
      </span>
      <span className="glass-skip">Skip intro <span aria-hidden="true">→</span></span>
    </button>
  );
}

export default function GlassBackground() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;

    const atlas = new Image();
    const draw = createHand(context, atlas);
    let contact = createContact();
    const root = document.documentElement;
    const reduced = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
    const events = new AbortController();
    const { signal } = events;
    let ready = false;
    let frame = 0;
    let last = 0;
    let start = 0;
    let intro = true;
    let pressed = false;
    let dragY: number | null = null;
    let wheelUntil = 0;
    let wheelOffset = 0;
    let wheelTarget: number | null = null;
    let lastScroll = 0;
    let wheelY = 0;
    let returnSpeed = 0;
    let reach: { from: number; to: number; progress: number; duration: number } | null = null;
    let { x, y, angle } = openingPose(0);
    let targetX = x;
    let targetY = y;
    let velocity = 0;
    let wrist = 0;
    let roll = 0;
    let arc = 0;
    let verticalSpeed = 0;
    let idle = createIdleHand();
    let idleTimer = 0;
    let nextGesture = performance.now() + 5000;
    let interrupted = false;

    function activity() {
      clearTimeout(idleTimer);
      nextGesture = performance.now() + 5000;
      interrupted = true;
      if (idle.pose.active) schedule();
      else if (canvas.dataset.visible === "true" && !frame) waitForGesture();
    }

    function waitForGesture() {
      clearTimeout(idleTimer);
      if (pressed || document.hidden || !matchMedia("(any-hover: hover)").matches) return;
      idleTimer = window.setTimeout(() => {
        if (frame || pressed || document.hidden || canvas.dataset.visible !== "true") return;
        interrupted = false;
        idle.begin();
        nextGesture = performance.now() + 7500 + Math.random() * 4500;
        schedule();
      }, Math.max(0, nextGesture - performance.now()));
    }

    function cancelWheel() {
      y += wheelOffset;
      wheelUntil = wheelOffset = returnSpeed = 0;
      wheelTarget = null;
      reach = null;
    }

    function carryPage(travel: number, dt: number) {
      const step = travel * 405 / innerHeight;
      // If the scroll reverses, pick up the new stroke at the current pose.
      if (reach && step * (reach.to - reach.from) < 0) reach = null;
      if (reach) {
        const t = Math.min(1, reach.progress + dt / reach.duration);
        reach.progress = t;
        wheelOffset = reach.from + (reach.to - reach.from) * t * t * (3 - 2 * t);
        if (t === 1) reach = null;
        return;
      }
      if (!step) return;

      // Keep page scrolling independent of how fast the arm can move.
      const direction = Math.sign(step);
      const palm = wheelY + wheelOffset;
      const room = direction > 0 ? palm - 100 : 350 - palm;
      const stride = Math.min(Math.abs(step), dt * .52, Math.max(0, room));
      wheelOffset -= direction * stride;
      if (stride >= room) {
        // Lift and reach back into the viewport, even with the mouse at an edge.
        const next = direction > 0 ? Math.max(250, wheelY) : Math.min(190, wheelY);
        const to = Math.max(150, Math.min(320, next)) - wheelY;
        const duration = 330 + .85 * Math.abs(to - wheelOffset);
        reach = { from: wheelOffset, to, progress: 0, duration };
      }
    }

    function schedule() {
      if (frame || reduced.matches || root.dataset.terminalMode !== "modern") return;
      if (!atlas.src) atlas.src = "/Images/glass-hand.webp";
      if (ready) frame = requestAnimationFrame(update);
    }

    function update(now: number) {
      frame = 0;
      const dt = last ? Math.min(50, Math.max(1, now - last)) : 1000 / 60;
      last = now;
      const previousY = y + wheelOffset;
      // Read the compositor's latest scroll position before testing for
      // release. Even a delayed frame must catch up with the page.
      const travel = wheelUntil ? scrollY - lastScroll : 0;
      if (travel) wheelUntil = now + 115;
      const wheeling = now < wheelUntil;
      if (wheeling) {
        lastScroll = scrollY;
        carryPage(travel, dt);
      } else {
        wheelUntil = 0;
        reach = null;
      }
      idle.advance(dt, interrupted);
      const gripping = wheeling && !reach;
      // The page responds immediately, but the pads can only press against
      // the glass once the curled fingers have unfolded.
      const { pressure, spread, moving: flexing } = contact.advance(pressed || gripping, dt * (1 - idle.pose.contactBlock));
      let moving: boolean;
      if (intro) {
        start ||= now;
        const pose = openingPose(now - start);
        ({ x, y, angle } = pose);
        moving = !pose.done;
      } else {
        if (!wheeling && (wheelOffset || returnSpeed)) {
          // Critically damped return after the page stops moving.
          const rate = .0105;
          const decay = Math.exp(-rate * dt);
          const step = (returnSpeed + wheelOffset * rate) * dt;
          wheelOffset = (wheelOffset + step) * decay;
          returnSpeed = (returnSpeed - rate * step) * decay;
          if (Math.abs(wheelOffset) < .02) cancelWheel();
        }
        const follow = 1 - Math.exp(-dt / 113);
        const bow = reach ? Math.sign(reach.to - reach.from) * Math.sin(Math.PI * reach.progress) : 0;
        arc += (bow - arc) * (1 - Math.exp(-dt / 75));
        // Anchor the palm during wheel strokes. Limit the speed of the
        // return if the pointer travelled across the screen in the meantime.
        const distance = targetX - 1 + 3 * pressure - x;
        const dx = wheeling ? 0 : 96 * Math.tanh(distance / 96) * follow;
        const dy = ((wheeling ? wheelY : targetY) - 3 - 4 * pressure - y) * follow;
        x += dx;
        y += dy;

        // The fingers keep their tilt briefly when the pointer reverses.
        const turn = 1 - Math.exp(-dt / 65);
        verticalSpeed += ((y + wheelOffset - previousY) * 1000 / dt - verticalSpeed) * turn;
        velocity += (dx * 1000 / dt - velocity) * turn;
        wrist += (velocity - wrist) * turn;
        roll += (wrist - roll) * turn;
        moving = wheeling || flexing || wheelOffset !== 0 || Math.abs(dx) + Math.abs(dy) > 0.001 * dt ||
          Math.abs(roll) > 0.5 || Math.abs(verticalSpeed) > 1 || Math.abs(arc) > .001;
        // Finish the subpixel tail now. An idle gesture must not restart
        // pointer smoothing or select a different wrist sample.
        if (!moving) {
          x = targetX - 1 + 3 * pressure;
          y = targetY - 3 - 4 * pressure;
          velocity = verticalSpeed = wrist = roll = arc = 0;
        }
        angle = -0.148 + 0.036 * pressure + (x / 720 - 0.5) * (0.575 - 0.039 * pressure)
          - 0.24 * Math.tanh(roll / 706) + .062 * arc;
      }
      const settling = draw(x, y + wheelOffset, angle, pressure, spread, verticalSpeed, velocity, dt, idle.pose);
      moving ||= settling;
      canvas.toggleAttribute("data-lifted", !!reach);
      canvas.toggleAttribute("data-resting", !moving && !pressed);
      if (canvas.dataset.visible !== "true") canvas.dataset.visible = "true";
      if (moving || idle.pose.active) schedule();
      else {
        last = 0;
        if (intro && matchMedia("(hover: none)").matches) hide();
        else waitForGesture();
      }
    }

    function track(point: MouseEvent | Touch) {
      activity();
      if (intro) delete canvas.dataset.opening;
      intro = false;
      targetX = point.clientX / innerWidth * 720;
      targetY = point.clientY / innerHeight * 405;
      if (dragY !== null) {
        window.scrollBy({ top: dragY - point.clientY, behavior: "instant" });
        dragY = point.clientY;
      }
      schedule();
    }

    function wheel(event: WheelEvent) {
      activity();
      if (root.dataset.terminalMode !== "modern" || reduced.matches || pressed || event.defaultPrevented ||
          event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !event.deltaY ||
          Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;

      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
        event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? innerHeight : 1;
      const delta = event.deltaY * unit;
      const bottom = root.scrollHeight - root.clientHeight;
      if ((delta < 0 && scrollY <= 0) || (delta > 0 && scrollY >= bottom - .5)) return;
      const now = performance.now();
      // Keep a continuous trackpad gesture native even as its deltas grow.
      const fine = unit === 1 && (Math.abs(delta) < 50 || !Number.isInteger(delta) || event.deltaX !== 0);
      const starting = now >= wheelUntil;
      if (starting) wheelTarget = scrollY;
      const before = scrollY;
      if (fine || !event.cancelable) wheelTarget = null;
      if (wheelTarget !== null) {
        for (let el = event.target; el instanceof Element && el !== document.body && el !== root; el = el.parentElement) {
          if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return;
        }
        // Accumulate ticks while easing, but reverse from the current position.
        const continuing = (wheelTarget - scrollY) * delta > 0;
        const top = (continuing ? wheelTarget : scrollY) + delta;
        wheelTarget = Math.max(0, Math.min(bottom, top));
        event.preventDefault();
        window.scrollTo({ top: wheelTarget, behavior: "smooth" });
      }

      track(event);
      if (starting) {
        lastScroll = before;
        returnSpeed = 0;
        wheelY = targetY;
      }
      wheelUntil = now + 220;
    }

    function pointer(event: PointerEvent) {
      if (!event.isPrimary || event.pointerType === "touch" || root.dataset.terminalMode !== "modern") return;
      if (event.type === "pointerleave" || event.type === "pointercancel") return hide();
      if (event.type === "pointerdown" && event.button === 0) {
        pressed = true;
        cancelWheel();
        contact.setContact(true);
        // Only initiate drags on empty space. Keep text and controls selectable.
        if (event.pointerType === "mouse" && event.target instanceof Element &&
            event.target.matches("html, body, header, nav, main, section, article, footer, div:not(.work-year)")) {
          event.preventDefault();
          dragY = event.clientY;
        }
      } else if (event.type === "pointerup") {
        pressed = false;
        dragY = null;
      }
      track(event);
    }

    // Browsers cancel pointer events during a pan. Passive touch events keep
    // the hand under the finger without taking over scrolling or pinch zoom.
    function touch(event: TouchEvent) {
      if (root.dataset.terminalMode !== "modern") return;
      if (event.touches.length !== 1) return hide();
      dragY = null;
      cancelWheel();
      pressed = true;
      track(event.touches[0]);
    }

    function hide() {
      clearTimeout(idleTimer);
      idle = createIdleHand();
      cancelAnimationFrame(frame);
      frame = 0;
      pressed = false;
      dragY = null;
      cancelWheel();
      last = 0;
      arc = verticalSpeed = velocity = wrist = roll = 0;
      contact = createContact();
      delete canvas.dataset.opening;
      canvas.dataset.visible = "false";
    }

    const mode = new MutationObserver(() => {
      if (root.dataset.terminalMode === "retro") hide();
      else {
        nextGesture = performance.now() + 5000;
        schedule();
      }
    });
    mode.observe(root, { attributes: true, attributeFilter: ["data-terminal-mode"] });
    reduced.addEventListener("change", () => reduced.matches ? hide() : schedule(), { signal });
    window.addEventListener("wheel", wheel, { signal, passive: false });
    window.addEventListener("keydown", activity, { signal });
    window.addEventListener("scroll", activity, { signal, passive: true });
    window.addEventListener("pointermove", pointer, { signal });
    window.addEventListener("pointerdown", pointer, { signal });
    window.addEventListener("pointerup", pointer, { signal });
    window.addEventListener("pointercancel", pointer, { signal });
    root.addEventListener("pointerleave", pointer, { signal });
    window.addEventListener("touchstart", touch, { signal, passive: true });
    window.addEventListener("touchmove", touch, { signal, passive: true });
    window.addEventListener("touchend", hide, { signal });
    window.addEventListener("touchcancel", hide, { signal });
    window.addEventListener("blur", hide, { signal });
    window.addEventListener("resize", () => {
      if (canvas.dataset.visible === "true") schedule();
    }, { signal });
    atlas.addEventListener("load", async () => {
      // Decode before starting the sweep so the first frame has no long paint.
      await atlas.decode().catch(() => {});
      ready = true;
      if (!signal.aborted && canvas.dataset.visible !== "false") schedule();
    }, { signal });
    schedule();
    return () => {
      events.abort();
      mode.disconnect();
      clearTimeout(idleTimer);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <>
      <canvas ref={ref} className="glass-hand" data-opening="" aria-hidden="true" />
      <GlassIntro />
    </>
  );
}
