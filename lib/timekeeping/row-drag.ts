// Drag a person to a new place within their day (#128).
//
// Pointer events, so it works with a mouse and on a tablet. The drop marker is
// a CSS class set straight on the DOM: a React render per pointer move would
// crawl on a 500-person sheet. Nothing is saved until the drop.

const ROW = "tbody.line-employee[data-person]";

function scroller(el: HTMLElement): Element {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** Call from the handle's onPointerDown. `onDrop` gets the person dragged and
 *  the person they now come before (null = end of the day). */
export function startRowDrag(
  e: { button: number; pointerId: number; currentTarget: HTMLElement; preventDefault(): void },
  onDrop: (personId: string, beforeId: string | null) => void,
): void {
  const handle = e.currentTarget;
  const row = handle.closest<HTMLElement>(ROW);
  if (e.button !== 0 || !row) return;
  e.preventDefault();
  handle.focus();
  handle.setPointerCapture(e.pointerId);
  row.classList.add("is-dragging");

  const scrollEl = scroller(row);
  let x = 0, y = 0, moved = false, frame = 0;
  let target: HTMLElement | null = null;
  let after = false;

  const unmark = () => target?.classList.remove("drop-before", "drop-after");
  const retarget = () => {
    unmark();
    const over = document.elementFromPoint(x, y)?.closest<HTMLElement>(ROW) ?? null;
    target = over && over !== row && over.dataset.day === row.dataset.day ? over : null;
    if (!target) return;
    const box = target.getBoundingClientRect();
    after = y > box.top + box.height / 2;
    target.classList.add(after ? "drop-after" : "drop-before");
  };
  // Scroll while the pointer rests near the top or bottom of the window.
  const tick = () => {
    const speed = y < 70 ? -12 : y > window.innerHeight - 70 ? 12 : 0;
    if (moved && speed) { scrollEl.scrollTop += speed; retarget(); }
    frame = requestAnimationFrame(tick);
  };
  const move = (ev: PointerEvent) => { x = ev.clientX; y = ev.clientY; moved = true; retarget(); };
  const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") stop(); };
  const stop = () => {
    cancelAnimationFrame(frame);
    unmark();
    target = null;
    row.classList.remove("is-dragging");
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
    handle.removeEventListener("pointercancel", stop);
    handle.removeEventListener("lostpointercapture", stop);
    window.removeEventListener("keydown", key);
  };
  const up = () => {
    const to = target;
    const below = after;
    stop();
    if (!to) return;
    let before: HTMLElement | null = to;
    if (below) {
      const next = to.nextElementSibling as HTMLElement | null;
      before = next?.matches(ROW) && next.dataset.day === row.dataset.day ? next : null;
    }
    if (before !== row) onDrop(row.dataset.person!, before?.dataset.person ?? null);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
  handle.addEventListener("pointercancel", stop);
  handle.addEventListener("lostpointercapture", stop);
  window.addEventListener("keydown", key);
  frame = requestAnimationFrame(tick);
}
