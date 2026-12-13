"use client";

import { useEffect, useRef } from "react";
import { createHand, openingPose } from "./glass-hand";

export default function GlassBackground() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const context = canvas.getContext("2d");
    if (!context) return;

    const atlas = new Image();
    const draw = createHand(context, atlas);
    const root = document.documentElement;
    const reduced = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
    const events = new AbortController();
    const { signal } = events;
    let frame = 0;
    let last = 0;
    let start = 0;
    let intro = true;
    let pressed = false;
    let pressure = 0;
    let dragY: number | null = null;
    let { x, y, angle } = openingPose(0);
    let targetX = x;
    let targetY = y;
    let velocity = 0;
    let wrist = 0;
    let roll = 0;

    function schedule() {
      if (frame || reduced.matches || root.dataset.terminalMode !== "modern") return;
      if (!atlas.src) atlas.src = "/Images/glass-hand.webp";
      if (atlas.naturalWidth) frame = requestAnimationFrame(update);
    }

    function update(now: number) {
      frame = 0;
      const dt = Math.min(50, Math.max(1, now - last));
      last = now;
      let moving: boolean;
      if (intro) {
        start ||= now;
        const pose = openingPose(now - start);
        ({ x, y, angle } = pose);
        moving = !pose.done;
      } else {
        const follow = 1 - Math.exp(-dt / 113);
        const contact = 1 - Math.exp(-dt / (pressed ? 41 : 63));
        pressure += (Number(pressed) - pressure) * contact;
        const dx = (targetX - 1 + 3 * pressure - x) * follow;
        const dy = (targetY - 3 - 4 * pressure - y) * follow;
        x += dx;
        y += dy;

        // The fingers keep their tilt briefly when the pointer reverses.
        const turn = 1 - Math.exp(-dt / 65);
        velocity += (dx * 1000 / dt - velocity) * turn;
        wrist += (velocity - wrist) * turn;
        roll += (wrist - roll) * turn;
        angle = -0.148 + 0.036 * pressure + (x / 720 - 0.5) * (0.575 - 0.039 * pressure)
          - 0.31 * Math.tanh(roll / 706);
        moving = Math.abs(dx) + Math.abs(dy) > 0.001 * dt || Math.abs(roll) > 0.5 ||
          Math.abs(Number(pressed) - pressure) > 0.001;
      }
      draw(x, y, angle, pressure);
      if (canvas.dataset.visible !== "true") canvas.dataset.visible = "true";
      if (moving) schedule();
      else if (intro && matchMedia("(hover: none)").matches) hide();
    }

    function track(point: PointerEvent | Touch) {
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

    function pointer(event: PointerEvent) {
      if (!event.isPrimary || event.pointerType === "touch" || root.dataset.terminalMode !== "modern") return;
      if (event.type === "pointerleave" || event.type === "pointercancel") return hide();
      if (event.type === "pointerdown" && event.button === 0) {
        pressed = true;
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
      pressed = true;
      track(event.touches[0]);
    }

    function hide() {
      cancelAnimationFrame(frame);
      frame = 0;
      pressed = false;
      dragY = null;
      delete canvas.dataset.opening;
      canvas.dataset.visible = "false";
    }

    const mode = new MutationObserver(() => {
      if (root.dataset.terminalMode === "retro") hide();
      else schedule();
    });
    mode.observe(root, { attributes: true, attributeFilter: ["data-terminal-mode"] });
    reduced.addEventListener("change", () => reduced.matches ? hide() : schedule(), { signal });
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
    atlas.addEventListener("load", schedule, { signal });
    schedule();
    return () => {
      events.abort();
      mode.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return <canvas ref={ref} className="glass-hand" data-opening="" aria-hidden="true" />;
}
