// When the canvas draws itself for a finger: the same media query twc-automations.css uses.
import { mediaHook } from "@/app/layout/narrow";

/** A phone's width, or any screen used by touch: the canvas zooms, a swipe looks around, and a chosen card is dragged. */
export const TOUCH = "(max-width: 640px), (pointer: coarse)";
export const useTouch = mediaHook(TOUCH);
