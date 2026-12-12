// Lets the floating assistant be moved out of the way; its place is remembered. It never covers the side menu.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

const STORE = "kp-bot-place"; // a new name: the old default sat on top of the menu
type Spot = { right: number; bottom: number };

/** Width of the side menu on wide screens (0 on phones, where the menu is a bottom bar). */
function menuWidth(): number {
  if (window.innerWidth < 1024) return 0;
  return document.querySelector("nav.menu")?.getBoundingClientRect().width ?? 240;
}

function inside({ right, bottom }: Spot, width = 160): Spot {
  const room = window.innerWidth - menuWidth() - width - 8;
  return {
    right: Math.min(Math.max(right, 4), Math.max(4, room)),
    bottom: Math.min(Math.max(bottom, window.innerWidth < 1024 ? 76 : 4), Math.max(4, window.innerHeight - 220)),
  };
}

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

  // Folding or opening the menu, or a smaller window, must not leave it on top of the menu.
  useEffect(() => {
    const keep = () => setSpot((now) => (now ? inside(now, box.current?.offsetWidth) : now));
    window.addEventListener("kp-menu", keep);
    window.addEventListener("resize", keep);
    return () => {
      window.removeEventListener("kp-menu", keep);
      window.removeEventListener("resize", keep);
    };
  }, []);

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
      latest = inside({ right: start.right - dx, bottom: start.bottom - dy }, from.width);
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
