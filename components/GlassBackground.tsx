"use client";

import { useEffect, useRef } from "react";
import { createContact, createHand, openingPose } from "./glass-hand";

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
    let wheelX = 0;
    let wheelY = 0;
    let returnSpeed = 0;
    let { x, y, angle } = openingPose(0);
    let targetX = x;
    let targetY = y;
    let velocity = 0;
    let wrist = 0;
    let roll = 0;

    function cancelWheel() {
      y += wheelOffset;
      wheelUntil = wheelOffset = returnSpeed = 0;
      wheelTarget = null;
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
      // Read the compositor's latest scroll position before testing for
      // release. Even a delayed frame must catch up with the page.
      const travel = wheelUntil ? scrollY - lastScroll : 0;
      if (travel) wheelUntil = now + 115;
      const wheeling = now < wheelUntil;
      if (!wheeling) wheelUntil = 0;
      const { pressure, spread, moving: flexing } = contact.advance(pressed || wheeling, dt);
      let moving: boolean;
      if (intro) {
        start ||= now;
        const pose = openingPose(now - start);
        ({ x, y, angle } = pose);
        moving = !pose.done;
      } else {
        if (wheeling) {
          // Follow the actual page travel, including momentum. Let the
          // fingertips approach the viewport edge without losing the hand.
          lastScroll = scrollY;
          const offset = wheelOffset - travel * 405 / innerHeight;
          wheelOffset = Math.max(Math.min(0, 48 - wheelY), Math.min(410 - wheelY, offset));
        } else if (wheelOffset || returnSpeed) {
          // Critically damped return after the page stops moving.
          const rate = .012;
          const decay = Math.exp(-rate * dt);
          const step = (returnSpeed + wheelOffset * rate) * dt;
          wheelOffset = (wheelOffset + step) * decay;
          returnSpeed = (returnSpeed - rate * step) * decay;
          if (Math.abs(wheelOffset) < .02) cancelWheel();
        }
        const follow = 1 - Math.exp(-dt / 113);
        const dx = ((wheeling ? wheelX : targetX) - 1 + 3 * pressure - x) * follow;
        const dy = ((wheeling ? wheelY : targetY) - 3 - 4 * pressure - y) * follow;
        x += dx;
        y += dy;

        // The fingers keep their tilt briefly when the pointer reverses.
        const turn = 1 - Math.exp(-dt / 65);
        velocity += (dx * 1000 / dt - velocity) * turn;
        wrist += (velocity - wrist) * turn;
        roll += (wrist - roll) * turn;
        angle = -0.148 + 0.036 * pressure + (x / 720 - 0.5) * (0.575 - 0.039 * pressure)
          - 0.31 * Math.tanh(roll / 706);
        moving = wheeling || flexing || wheelOffset !== 0 || Math.abs(dx) + Math.abs(dy) > 0.001 * dt ||
          Math.abs(roll) > 0.5;
      }
      draw(x, y + wheelOffset, angle, pressure, spread);
      if (canvas.dataset.visible !== "true") canvas.dataset.visible = "true";
      if (moving) schedule();
      else {
        last = 0;
        if (intro && matchMedia("(hover: none)").matches) hide();
      }
    }

    function track(point: MouseEvent | Touch) {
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
      if (root.dataset.terminalMode !== "modern" || reduced.matches || pressed || event.defaultPrevented ||
          event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !event.deltaY ||
          Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;

      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
        event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? innerHeight : 1;
      const delta = event.deltaY * unit;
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
        wheelTarget = Math.max(0, Math.min(root.scrollHeight - root.clientHeight, top));
        event.preventDefault();
        window.scrollTo({ top: wheelTarget, behavior: "smooth" });
      }

      track(event);
      if (starting) {
        lastScroll = before;
        returnSpeed = 0;
        wheelX = targetX;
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
      cancelAnimationFrame(frame);
      frame = 0;
      pressed = false;
      dragY = null;
      cancelWheel();
      last = 0;
      contact = createContact();
      delete canvas.dataset.opening;
      canvas.dataset.visible = "false";
    }

    const mode = new MutationObserver(() => {
      if (root.dataset.terminalMode === "retro") hide();
      else schedule();
    });
    mode.observe(root, { attributes: true, attributeFilter: ["data-terminal-mode"] });
    reduced.addEventListener("change", () => reduced.matches ? hide() : schedule(), { signal });
    window.addEventListener("wheel", wheel, { signal, passive: false });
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
      cancelAnimationFrame(frame);
    };
  }, []);

  return <canvas ref={ref} className="glass-hand" data-opening="" aria-hidden="true" />;
}
