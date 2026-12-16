import { useEffect, useRef } from "react";

type SpaceKeyOptions = {
  /** Changing this value re-arms the delay (e.g. "run" -> "end"). */
  phase?: string;
  /** Ignore Space for this long after the phase starts, so mashing Space to submit the last round
   *  doesn't instantly skip the result screen. */
  armDelayMs?: number;
};

/**
 * Calls `handler` when Space is pressed. Pass `null` to disable (Space then scrolls the page as normal).
 * - Ignored while typing in inputs, with modifier keys held, and for key repeat (holding Space).
 * - Space is consumed (no page scroll, and a focused button is NOT also clicked).
 */
export function useSpaceKey(handler: (() => void) | null, { phase = "", armDelayMs = 0 }: SpaceKeyOptions = {}) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const armedAt = useRef(0);
  const swallowKeyUp = useRef(false);
  const active = handler !== null;

  useEffect(() => {
    armedAt.current = Date.now() + armDelayMs;
  }, [active, phase, armDelayMs]);

  useEffect(() => {
    const isSpace = (event: KeyboardEvent) => event.key === " " || event.code === "Space";
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSpace(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.matches("input, textarea, select") || target.isContentEditable)) return;
      const current = handlerRef.current;
      if (!current) return;
      event.preventDefault();
      swallowKeyUp.current = true;
      if (event.repeat || Date.now() < armedAt.current) return;
      if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
        document.activeElement.blur();
      }
      current();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!isSpace(event) || !swallowKeyUp.current) return;
      swallowKeyUp.current = false;
      event.preventDefault(); // stops Firefox clicking a focused button on key release
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);
}
