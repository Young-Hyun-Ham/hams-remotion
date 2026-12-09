import { useEffect, useEffectEvent, useState, useRef } from "react";
import { createPortal } from "react-dom";
import type { ClipEffects, OverlayData } from "./edits";

export type LayerGesture = { id: string; changes: Partial<OverlayData> };
type CanvasLayer = ClipEffects & { id: string; kind: OverlayData["kind"] | "clip" };
type Mode = "move" | "resize" | "rotate";
type Bounds = {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
};
type Direction = { x: number; y: number; label: string };
type Drag = {
  pointer: number;
  mode: Mode;
  item: CanvasLayer;
  previous?: LayerGesture;
  x: number;
  y: number;
  bounds: Bounds;
  axisX: number;
  axisY: number;
  compositionWidth: number;
  compositionHeight: number;
  angle: number;
  rotation: number;
};
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
const ratio = (value: number) => Math.round(clamp(value, 0, 1) * 10000) / 10000;
const corners: Direction[] = [
  { x: -1, y: -1, label: "왼쪽 위" },
  { x: 1, y: -1, label: "오른쪽 위" },
  { x: -1, y: 1, label: "왼쪽 아래" },
  { x: 1, y: 1, label: "오른쪽 아래" },
];
const edges: Direction[] = [
  { x: -1, y: 0, label: "왼쪽" },
  { x: 1, y: 0, label: "오른쪽" },
  { x: 0, y: -1, label: "위쪽" },
  { x: 0, y: 1, label: "아래쪽" },
];

function measureLayer(element: HTMLElement, composition: HTMLElement): Bounds {
  const style = getComputedStyle(element);
  let matrix = new DOMMatrixReadOnly(
    style.transform === "none" ? undefined : style.transform,
  );
  for (
    let parent = element.parentElement;
    parent && parent !== composition;
    parent = parent.parentElement
  ) {
    const transform = getComputedStyle(parent).transform;
    if (transform !== "none") {
      matrix = new DOMMatrixReadOnly(transform).multiply(matrix);
    }
  }
  const rect = element.getBoundingClientRect();
  const scale =
    composition.getBoundingClientRect().width / composition.offsetWidth;
  return {
    x: (rect.left + rect.right) / 2,
    y: (rect.top + rect.bottom) / 2,
    width:
      (parseFloat(style.width) || element.offsetWidth) *
      Math.hypot(matrix.a, matrix.b) *
      scale,
    height:
      (parseFloat(style.height) || element.offsetHeight) *
      Math.hypot(matrix.c, matrix.d) *
      scale,
    angle: Math.atan2(matrix.b, matrix.a),
  };
}

function rotatePoint(x: number, y: number, angle: number) {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return { x: x * cosine - y * sine, y: x * sine + y * cosine };
}

function resizeCursor({ x, y }: Direction, angle: number) {
  const quadrant = Math.round((Math.atan2(y, x) + angle) / (Math.PI / 4));
  return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][
    ((quadrant % 4) + 4) % 4
  ];
}

function moveLayer(item: CanvasLayer, dx: number, dy: number) {
  const scrolling =
    !item.endPosition &&
    (item.motion === "scrollLeft" || item.motion === "scrollRight");
  const startX = scrolling
    ? Number(item.motion === "scrollLeft")
    : item.position.x;
  const end =
    item.endPosition ??
    (scrolling ? { x: 1 - startX, y: item.position.y } : undefined);
  return {
    position: { x: ratio(startX + dx), y: ratio(item.position.y + dy) },
    ...(end && { endPosition: { x: ratio(end.x + dx), y: ratio(end.y + dy) } }),
  };
}

function stretchAxis(
  initial: number,
  dimension: number,
  delta: number,
  axis: number,
) {
  const next = Math.max(0.05, initial * (1 + (axis * delta) / dimension));
  return Math.round(next * 10000) / 10000;
}

export function CanvasLayerHandles({
  host,
  frame,
  overlays,
  selected,
  gesture,
  disabled,
  choose,
  clear,
  openContext,
  change,
  cancel,
}: {
  host: HTMLDivElement;
  frame: number;
  overlays: CanvasLayer[];
  selected?: string;
  gesture?: LayerGesture;
  disabled: boolean;
  choose: (item: CanvasLayer) => void;
  clear: () => void;
  openContext: (id: string, x: number, y: number) => void;
  change: (gesture: LayerGesture) => void;
  cancel: (previous?: LayerGesture) => void;
}) {
  const drag = useRef<Drag>(undefined);
  const [bounds, setBounds] = useState<Bounds>();
  const selectedElement = () =>
    selected
      ? host.querySelector<HTMLElement>(
          `[data-web-overlay="${CSS.escape(selected)}"]`,
        )
      : null;

  useEffect(() => {
    if (!selected) return;
    let request: number | undefined;
    const selector = `[data-web-overlay="${CSS.escape(selected)}"]`;
    function measure() {
      const layer = host.querySelector<HTMLElement>(selector);
      const composition = host.querySelector<HTMLElement>("[data-web-composition]");
      if (!layer || !composition?.offsetWidth) {
        setBounds(undefined);
        return;
      }
      const rect = measureLayer(layer, composition);
      const canvas = host.getBoundingClientRect();
      setBounds({ ...rect, x: rect.x - canvas.left, y: rect.y - canvas.top });
    }
    function scheduleMeasure() {
      if (request !== undefined) return;
      request = requestAnimationFrame(() => {
        request = undefined;
        measure();
      });
    }
    scheduleMeasure();
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(host);
    const layer = host.querySelector(selector);
    if (layer) observer.observe(layer);
    // The Player can update its scale and position after the stage resizes.
    // Transform changes do not trigger ResizeObserver.
    const layoutObserver = new MutationObserver(scheduleMeasure);
    for (
      let element = host.querySelector("[data-web-composition]");
      element && element !== host;
      element = element.parentElement
    ) {
      layoutObserver.observe(element, { attributeFilter: ["style", "class"] });
    }
    const playback = host.parentElement?.querySelector("[data-viewport-fullscreen]");
    if (playback) {
      layoutObserver.observe(playback, { attributeFilter: ["data-viewport-fullscreen"] });
    }
    document.addEventListener("fullscreenchange", scheduleMeasure);
    return () => {
      if (request !== undefined) cancelAnimationFrame(request);
      observer.disconnect();
      layoutObserver.disconnect();
      document.removeEventListener("fullscreenchange", scheduleMeasure);
    };
  }, [host, selected, frame, gesture, overlays, disabled]);

  const start = useEffectEvent((event: PointerEvent) => {
    if (
      disabled ||
      drag.current ||
      event.button !== 0 ||
      !(event.target instanceof Element)
    )
      return;
    if (event.target.closest("[data-player-context-menu]")) return;
    const handle = event.target.closest<HTMLElement>("[data-transform-mode]");
    const element = handle
      ? selectedElement()
      : event.target.closest<HTMLElement>("[data-web-overlay]");
    if (!handle && !element) {
      clear();
      return;
    }
    const source = overlays.find(
      ({ id }) => id === element?.dataset.webOverlay,
    );
    const composition = host.querySelector<HTMLElement>(
      "[data-web-composition]",
    );
    const viewport = composition?.getBoundingClientRect();
    if (
      !source ||
      source.kind === "patch" ||
      source.kind === "subject" ||
      !element ||
      !composition?.offsetWidth ||
      !viewport?.width ||
      !viewport.height
    )
      return;
    const previous = gesture?.id === source.id ? gesture : undefined;
    const item = { ...source, ...previous?.changes };
    const bounds = measureLayer(element, composition);
    if (!bounds.width || !bounds.height) return;
    drag.current = {
      pointer: event.pointerId,
      mode: (handle?.dataset.transformMode ?? "move") as Mode,
      item,
      previous,
      x: event.clientX,
      y: event.clientY,
      bounds,
      axisX: Number(handle?.dataset.resizeX ?? 0),
      axisY: Number(handle?.dataset.resizeY ?? 0),
      compositionWidth: viewport.width,
      compositionHeight: viewport.height,
      angle: Math.atan2(event.clientY - bounds.y, event.clientX - bounds.x),
      rotation: 0,
    };
    event.preventDefault();
    host.setPointerCapture(event.pointerId);
    choose(source);
  });

  const move = useEffectEvent((event: PointerEvent) => {
    const current = drag.current;
    if (disabled || !current || current.pointer !== event.pointerId) return;
    const { item, bounds, axisX, axisY, compositionWidth, compositionHeight } =
      current;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    const changes = { ...current.previous?.changes };
    if (current.mode === "move") {
      Object.assign(
        changes,
        moveLayer(item, dx / compositionWidth, dy / compositionHeight),
      );
    } else if (current.mode === "resize") {
      const local = rotatePoint(dx, dy, -bounds.angle);
      const scaleX = item.scaleX ?? 1;
      const scaleY = item.scaleY ?? 1;
      let nextX = axisX
        ? stretchAxis(scaleX, bounds.width, local.x, axisX)
        : scaleX;
      let nextY = axisY
        ? stretchAxis(scaleY, bounds.height, local.y, axisY)
        : scaleY;
      const uniform = item.kind === "emoji" || item.kind === "clip";
      if (uniform) {
        const width = axisX * bounds.width;
        const height = axisY * bounds.height;
        const factor = Math.max(
          1 + (local.x * width + local.y * height) / (width ** 2 + height ** 2),
          0.05 / Math.min(scaleX, scaleY),
        );
        nextX = Math.max(0.05, scaleX * factor);
        nextY = Math.max(0.05, scaleY * factor);
      }
      if (axisX || uniform) changes.scaleX = nextX;
      if (axisY || uniform) changes.scaleY = nextY;
      const shift = rotatePoint(
        (axisX * (nextX / scaleX - 1) * bounds.width) / 2,
        (axisY * (nextY / scaleY - 1) * bounds.height) / 2,
        bounds.angle,
      );
      Object.assign(
        changes,
        moveLayer(
          item,
          shift.x / compositionWidth,
          shift.y / compositionHeight,
        ),
      );
    } else {
      const next = Math.atan2(
        event.clientY - bounds.y,
        event.clientX - bounds.x,
      );
      current.rotation +=
        ((((next - current.angle) * 180) / Math.PI + 540) % 360) - 180;
      current.angle = next;
      const delta = Math.round(current.rotation);
      const first = item.startRotation ?? 0;
      changes.startRotation = clamp(first + delta, -3600, 3600);
      changes.endRotation = clamp(
        (item.endRotation ?? first) + delta,
        -3600,
        3600,
      );
    }
    change({ id: item.id, changes });
  });

  const finish = useEffectEvent((event: PointerEvent) => {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    drag.current = undefined;
    if (event.type === "pointercancel") cancel(current.previous);
  });

  const context = useEffectEvent((event: MouseEvent) => {
    if (disabled || !(event.target instanceof Element) ||
      event.target.closest("[data-player-context-menu]")) return;
    const target = event.target.closest<HTMLElement>("[data-web-overlay]");
    const item = overlays.find(({ id }) => id === selected) ??
      overlays.find(({ id }) => id === target?.dataset.webOverlay);
    if (!item) return;
    event.preventDefault();
    if (item.id !== selected) choose(item);
    const rect = host.getBoundingClientRect();
    openContext(item.id, event.clientX - rect.left, event.clientY - rect.top);
  });

  useEffect(() => {
    const owner = host.ownerDocument;
    const listeners = [
      ["pointermove", move],
      ["pointerup", finish],
      ["pointercancel", finish],
    ] as const;
    host.addEventListener("pointerdown", start);
    host.addEventListener("contextmenu", context);
    for (const [name, listener] of listeners)
      owner.addEventListener(name, listener);
    return () => {
      host.removeEventListener("pointerdown", start);
      host.removeEventListener("contextmenu", context);
      for (const [name, listener] of listeners)
        owner.removeEventListener(name, listener);
    };
  }, [host]);

  if (disabled || !selected || !bounds) return null;
  const inset = 10;
  const handlePosition = (x: number, y: number) => {
    const point = rotatePoint(x, y, bounds.angle);
    return {
      left: clamp(bounds.x + point.x, inset, host.clientWidth - inset),
      top: clamp(bounds.y + point.y, inset, host.clientHeight - inset),
    };
  };
  return createPortal(
    <>
      <div
        className="web-transform-box"
        style={{
          left: bounds.x,
          top: bounds.y,
          width: bounds.width,
          height: bounds.height,
          transform: `translate(-50%, -50%) rotate(${bounds.angle}rad)`,
        }}
      >
        {edges.map((edge) => (
          <button
            type="button"
            key={edge.label}
            className="web-resize-edge"
            data-transform-mode="resize"
            data-resize-x={edge.x}
            data-resize-y={edge.y}
            tabIndex={-1}
            aria-label={`레이어 ${edge.label} 변 크기 조절`}
            style={{ cursor: resizeCursor(edge, bounds.angle) }}
          />
        ))}
      </div>
      {corners.map((corner) => {
        const x = (corner.x * bounds.width) / 2;
        const y = (corner.y * bounds.height) / 2;
        const grip = handlePosition(x, y);
        const rotation = handlePosition(x + corner.x * 19, y + corner.y * 19);
        // Keep a rotation target separate from its resize handle at the viewport boundary.
        if (
          Math.hypot(rotation.left - grip.left, rotation.top - grip.top) < 19
        ) {
          const towardCenter = grip.left < host.clientWidth / 2 ? 1 : -1;
          rotation.left = clamp(
            grip.left + towardCenter * 24,
            inset,
            host.clientWidth - inset,
          );
          rotation.top = grip.top;
        }
        return (
          <div key={corner.label}>
            <button
              type="button"
              className="web-transform-grip web-rotate-handle"
              data-transform-mode="rotate"
              tabIndex={-1}
              style={rotation}
              aria-label={`레이어 ${corner.label} 모서리 바깥에서 회전`}
              title="레이어 회전"
            >
              ↻
            </button>
            <button
              type="button"
              className="web-transform-grip web-size-handle"
              data-transform-mode="resize"
              data-resize-x={corner.x}
              data-resize-y={corner.y}
              tabIndex={-1}
              style={{ ...grip, cursor: resizeCursor(corner, bounds.angle) }}
              aria-label={`레이어 ${corner.label} 모서리 크기 조절`}
            />
          </div>
        );
      })}
    </>,
    host,
  );
}
