// Lets the floating assistant be moved out of the way; its place is remembered.
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

const STORE = "kp-bot-spot";
type Spot = { right: number; bottom: number };

const inside = ({ right, bottom }: Spot): Spot => ({
  right: Math.min(Math.max(right, 4), Math.max(4, window.innerWidth - 140)),
  bottom: Math.min(Math.max(bottom, window.innerWidth < 1024 ? 76 : 4), Math.max(4, window.innerHeight - 220)),
});

function saved(): Spot | undefined {
  try {
    const spot = JSON.parse(localStorage.getItem(STORE) ?? "null") as Spot | null;
    return spot ? inside(spot) : undefined;
  } catch {
    return undefined;
  }
}

export function useDrag() {
  const [spot, setSpot] = useState(saved);
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  function onPointerDown(event: ReactPointerEvent) {
    if (event.button !== 0 || !box.current) return;
    const from = box.current.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY, right: window.innerWidth - from.right, bottom: window.innerHeight - from.bottom };
    let latest: Spot | undefined;
    moved.current = false;
    const move = (e: PointerEvent) => {
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!moved.current && Math.hypot(dx, dy) < 6) return; // a tap, not a drag
      moved.current = true;
      latest = inside({ right: start.right - dx, bottom: start.bottom - dy });
      setSpot(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (latest) localStorage.setItem(STORE, JSON.stringify(latest));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  /** True if the press that just ended was a drag, so it must not also start talking. */
  const wasDrag = () => moved.current;
  return { box, style: spot && { ...spot, left: "auto" }, onPointerDown, wasDrag };
}
