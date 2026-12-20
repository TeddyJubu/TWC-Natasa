// Draws the light inside her star (star-light.ts) on a canvas between the star's paper and its edges. It moves while it
// is on screen and she hasn't paused it, swings to a point as she opens it, and runs out to the tips when one lights.
// Asked for less motion, or paused, it is one still drawing. Without a canvas the star is plain paper. Its colour is the
// stylesheet's `--star` (her constellation's), read once: ProfileStar draws a new one when her constellation changes.
import * as React from "react";
import type { StarPoint } from "@/features/lexicon/prompts";
import { reduced } from "@/app/canvas/reduced";
import type { PointProgress } from "./star-points";
import { BODY, FIELD, dotSize, glowOf, lightOf, smooth, threshold, turnTo, type Glow } from "./star-light";

/** A square's side on the full-size star (never under 4 CSS pixels on a narrow one), how strong ink is in the faintest light, and the shortest time between two drawings. */
const CELL = 6, INK = 0.22, FRAME_MS = 48;
/** A point lighting up: how long the ring of light takes from the heart past the tips, in seconds. */
const BURST = 1.1;
const SHADES = 8;
type Cell = { px: number; py: number; x: number; y: number; needs: number; clear: number };

export function StarLight({ points, lit, current, paused }: {
  points: Record<StarPoint, PointProgress>; lit: number; current: StarPoint; paused: boolean;
}) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  const now = React.useRef({ goal: glowOf(points, current), lit, paused, burst: false });
  const wake = React.useRef<() => void>(undefined);

  React.useEffect(() => {
    const to = now.current;
    now.current = { goal: glowOf(points, current), lit, paused, burst: to.burst || lit > to.lit };
    wake.current?.();
  }, [points, lit, current, paused]);

  React.useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof ResizeObserver === "undefined" || typeof Path2D === "undefined") return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const shades = shadesOf(canvas, ctx);
    const star = new Path2D(BODY);
    let cells: Cell[] = [], side = 0, scale = 1, from = 0;
    let shown: Glow = now.current.goal, time = 0, burst = -1, last = 0, frame = 0, seen = false;

    /** The squares that touch the star, for the size it is drawn at. */
    const measure = () => {
      const width = canvas.clientWidth, dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (!width) return;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round((width * dpr * FIELD.h) / FIELD.w);
      scale = canvas.width / FIELD.w;
      side = Math.round(Math.max(CELL * scale, 4 * dpr));
      // The count keeps its size on a narrow star, so the clear heart is never smaller than its words.
      const heart = Math.max(48, (36 * dpr) / scale);
      from = heart + 14;
      cells = [];
      const reach = Math.ceil((FIELD.out * scale) / side), half = side / scale / 2;
      const inStar = (x: number, y: number) => ctx.isPointInPath(star, FIELD.x + x, FIELD.y + y);
      for (let row = -reach; row <= reach; row++) for (let col = -reach; col <= reach; col++) {
        const x = (col * side) / scale, y = (row * side) / scale, far = Math.hypot(x, y);
        const clear = smooth(heart, heart + 44, far);
        const px = Math.round(FIELD.x * scale + (col - 0.5) * side), py = Math.round(FIELD.y * scale + (row - 0.5) * side);
        if (clear > 0 && (inStar(x, y) || [-half, half].some((dx) => inStar(x + dx, y - half) || inStar(x + dx, y + half)))) cells.push({ px, py, x, y, needs: threshold(col, row), clear });
      }
    };

    const draw = (moving: boolean) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clip(star);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const ring = burst < 0 ? 0 : (burst / BURST) * 250;
      const lightAt = lightOf(shown, moving ? time : null, from);
      for (const c of cells) {
        let light = lightAt(c.x, c.y);
        if (burst >= 0) light = Math.min(light + 0.8 * Math.exp(-(((Math.hypot(c.x, c.y) - ring) / 26) ** 2)), 1);
        const size = Math.round(dotSize(light, c.needs) * side);
        if (!size) continue;
        const lit = smooth(0.5, 0.8, light), off = Math.floor((side - size) / 2);
        ctx.globalAlpha = c.clear;
        ctx.fillStyle = shades[Math.round(lit * SHADES)]!;
        ctx.fillRect(c.px + off, c.py + off, size, size);
      }
      ctx.restore();
    };

    /** One step of what is shown toward where she is now; true once it is there. */
    const settle = (s: number) => {
      const { goal } = now.current, k = 1 - Math.exp(-s * 5);
      const to = (a: number, b: number) => (Math.abs(b - a) < 0.002 ? b : a + (b - a) * k);
      shown = {
        beam: { level: to(shown.beam.level, goal.beam.level), angle: to(shown.beam.angle, turnTo(shown.beam.angle, goal.beam.angle)), reach: to(shown.beam.reach, goal.beam.reach) },
        arms: shown.arms.map((v, i) => to(v, goal.arms[i]!)), reach: shown.reach.map((v, i) => to(v, goal.reach[i]!)),
      };
      return shown.beam.level === goal.beam.level && shown.beam.reach === goal.beam.reach && Math.abs(Math.sin(shown.beam.angle - goal.beam.angle)) < 0.003
        && shown.arms.every((v, i) => v === goal.arms[i]) && shown.reach.every((v, i) => v === goal.reach[i]);
    };

    const step = (ts: number) => {
      frame = requestAnimationFrame(step);
      if (ts - last < FRAME_MS) return;
      const s = Math.min((ts - last) / 1000, 0.1);
      last = ts;
      if (now.current.burst) { now.current.burst = false; burst = 0; }
      else if (burst >= 0) burst = burst + s > BURST ? -1 : burst + s;
      const there = settle(s);
      if (!now.current.paused) time += s;
      draw(true);
      if (now.current.paused && there && burst < 0) stop();
    };
    const stop = () => { cancelAnimationFrame(frame); frame = 0; };
    const start = () => {
      if (reduced()) { stop(); now.current.burst = false; burst = -1; shown = now.current.goal; draw(false); return; }
      if (seen && !frame) { last = performance.now(); frame = requestAnimationFrame(step); }
    };
    wake.current = start;

    const size = new ResizeObserver(() => { measure(); draw(!reduced()); });
    size.observe(canvas);
    // Nothing is drawn off screen; the browser itself stops the frames of a hidden tab.
    const view = new IntersectionObserver((entries) => { seen = entries.at(-1)!.isIntersecting; if (seen) start(); else stop(); });
    view.observe(canvas);
    const less = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    less?.addEventListener("change", start);
    return () => { stop(); size.disconnect(); view.disconnect(); less?.removeEventListener("change", start); wake.current = undefined; };
  }, []);

  return <canvas ref={ref} aria-hidden className="me-star__light" />;
}

/** From pale ink to the star's own colour, as they look on its paper. */
function shadesOf(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  const css = getComputedStyle(canvas);
  const rgb = (name: string) => {
    ctx.fillStyle = css.getPropertyValue(name).trim();
    const hex = ctx.fillStyle;
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  };
  const paper = rgb("--color-sb-paper"), ink = rgb("--color-sb-ink"), star = rgb("--star"), strong = Number(css.getPropertyValue("--star-strength"));
  const on = (color: number[], much: number) => paper.map((v, k) => v + (color[k]! - v) * much);
  const from = on(ink, INK), to = on(star, strong);
  return Array.from({ length: SHADES + 1 }, (_, i) => `rgb(${from.map((v, k) => Math.round(v + ((to[k]! - v) * i) / SHADES)).join(" ")})`);
}
