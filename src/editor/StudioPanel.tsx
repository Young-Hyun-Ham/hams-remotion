import {
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";

type Point = { x: number; y: number };
const gutter = 8;

function clamp(position: Point, panel: HTMLElement): Point {
  const { width, height } = panel.getBoundingClientRect();
  return {
    x: Math.min(
      Math.max(gutter, position.x),
      Math.max(gutter, window.innerWidth - width - gutter),
    ),
    y: Math.min(
      Math.max(gutter, position.y),
      Math.max(gutter, window.innerHeight - height - gutter),
    ),
  };
}

export function StudioPanel({ children }: { children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ pointerId: number; offset: Point }>(null);
  const bodyId = useId();
  const [position, setPosition] = useState<Point>();
  const [collapsed, setCollapsed] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    const fit = () =>
      setPosition((previous) => {
        if (!previous) return previous;
        const next = clamp(previous, element);
        return next.x === previous.x && next.y === previous.y ? previous : next;
      });
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);

  function start(event: PointerEvent<HTMLHeadingElement>) {
    const element = panel.current;
    if (!element || event.button !== 0 || !event.isPrimary || drag.current)
      return;
    const bounds = element.getBoundingClientRect();
    drag.current = {
      pointerId: event.pointerId,
      offset: { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }

  function move(event: PointerEvent<HTMLHeadingElement>) {
    const element = panel.current;
    const current = drag.current;
    if (!element || current?.pointerId !== event.pointerId) return;
    setPosition(
      clamp(
        {
          x: event.clientX - current.offset.x,
          y: event.clientY - current.offset.y,
        },
        element,
      ),
    );
  }

  function stop(event: PointerEvent<HTMLHeadingElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  }

  return (
    <section
      ref={panel}
      aria-label="Studio AI 편집"
      className="editor-studio"
      style={
        position && { left: position.x, top: position.y, transform: "none" }
      }
    >
      <header className="studio-panel-header">
        <button
          type="button"
          className="studio-panel-toggle"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          aria-label={collapsed ? "편집 패널 펼치기" : "편집 패널 접기"}
          onClick={() => setCollapsed((value) => !value)}
        >
          <span aria-hidden="true">{collapsed ? "▾" : "▴"}</span>
        </button>
        <h1
          data-dragging={dragging}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={stop}
          onPointerCancel={stop}
          onLostPointerCapture={stop}
        >
          Studio AI 편집
        </h1>
      </header>
      <div id={bodyId} className="studio-panel-body" hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}
