import { useEffect, useEffectEvent, useRef, type ReactNode } from "react";
import { fps, toFrame, type OverlayData } from "./edits";
import type { compileTimeline } from "./timeline";

type Layout = ReturnType<typeof compileTimeline>;
type Edge = "startMs" | "endMs";
const seconds = (frames: number) => (frames / fps).toFixed(2) + "초";

function sourceBoundary(layout: Layout, frame: number, edge: Edge) {
  const preceding = edge === "endMs" && frame > 0;
  const segment = layout.segments.find(({ from, frames }) =>
    preceding
      ? frame > from && frame <= from + frames
      : frame >= from && frame < from + frames,
  );
  if (!segment) return layout.segments.at(-1)?.sourceEnd ?? 0;
  if (frame === segment.from + segment.frames) return segment.sourceEnd;
  return (
    segment.sourceFrame + Math.floor((frame - segment.from) * segment.rate)
  );
}

export function LayerTrack({
  item,
  layout,
  displaySegments = layout.segments,
  duration,
  disabled,
  choose,
  change,
  cancel,
  children,
}: {
  item: Pick<OverlayData, "content" | "startMs" | "endMs" | "outputTime">;
  layout: Layout;
  displaySegments?: Layout["segments"];
  duration: number;
  disabled: boolean;
  choose: (frame?: number) => void;
  change: (changes: Partial<Pick<OverlayData, "startMs" | "endMs">>) => void;
  cancel: () => void;
  children?: ReactNode;
}) {
  const drag = useRef<{
    pointer: number;
    edge: Edge;
    moved: boolean;
    x: number;
    track: HTMLDivElement;
    cancel: () => void;
  }>(undefined);
  const start = toFrame(item.startMs);
  const end = toFrame(item.endMs);
  const spans = item.outputTime
    ? start < layout.frames
      ? [{ from: start, end: Math.min(end, layout.frames) }]
      : []
    : displaySegments.flatMap((segment) => {
        const first = Math.max(
          0,
          Math.ceil((start - segment.sourceFrame) / segment.rate),
        );
        const last = Math.min(
          segment.frames,
          Math.ceil((end - segment.sourceFrame) / segment.rate),
        );
        return first < last
          ? [{ from: segment.from + first, end: segment.from + last }]
          : [];
      });

  function edit(edge: Edge, rawFrame: number) {
    const frame =
      edge === "startMs"
        ? Math.min(end - 1, Math.max(0, rawFrame))
        : Math.max(start + 1, rawFrame);
    const ms = Math.min(duration, Math.floor((frame * 1000) / fps));
    if (edge === "startMs" ? toFrame(ms) < end : toFrame(ms) > start)
      change({ [edge]: ms });
  }

  const move = useEffectEvent((event: PointerEvent) => {
    const active = drag.current;
    if (disabled || !active || active.pointer !== event.pointerId) return;
    if (!active.moved && Math.abs(event.clientX - active.x) < 2) return;
    active.moved = true;
    const rect = active.track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const frame = Math.max(
      0,
      Math.min(
        layout.frames,
        Math.round(((event.clientX - rect.left) / rect.width) * layout.frames),
      ),
    );
    edit(
      active.edge,
      item.outputTime ? frame : sourceBoundary(layout, frame, active.edge),
    );
  });
  const finish = useEffectEvent((event: PointerEvent) => {
    const active = drag.current;
    if (active?.pointer !== event.pointerId) return;
    drag.current = undefined;
    if (active.moved && event.type === "pointercancel") active.cancel();
  });
  useEffect(() => {
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", finish);
    document.addEventListener("pointercancel", finish);
    return () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", finish);
      document.removeEventListener("pointercancel", finish);
    };
  }, []);

  return (
    <div
      className="web-layer-track"
      onPointerDown={(event) => {
        if (
          disabled ||
          event.button !== 0 ||
          !(event.target instanceof HTMLElement)
        )
          return;
        const edge = event.target.dataset.edge as Edge | undefined;
        if (!edge) return;
        event.preventDefault();
        drag.current = {
          pointer: event.pointerId,
          edge,
          moved: false,
          x: event.clientX,
          track: event.currentTarget,
          cancel,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        choose();
      }}
    >
      {children ??
        spans.map((span) => (
          <button
            type="button"
            key={span.from}
            tabIndex={-1}
            disabled={disabled}
            aria-label={`${item.content} · ${seconds(span.from)}부터 ${seconds(span.end)}까지`}
            onClick={() => choose(span.from)}
            style={{
              left: (span.from / layout.frames) * 100 + "%",
              width: ((span.end - span.from) / layout.frames) * 100 + "%",
            }}
          />
        ))}
      {children && spans.length > 0 && (
        <span
          className="web-video-trim-range"
          aria-hidden="true"
          style={{
            left: (spans[0].from / layout.frames) * 100 + "%",
            width:
              ((spans[spans.length - 1].end - spans[0].from) / layout.frames) *
                100 +
              "%",
          }}
        />
      )}
      {spans.length > 0 &&
        (["startMs", "endMs"] as const).map((edge) => {
          const begins = edge === "startMs";
          const position = begins ? spans[0].from : spans[spans.length - 1].end;
          return (
            <button
              type="button"
              key={edge}
              className="web-trim-handle"
              data-edge={edge}
              aria-label={`${item.content} ${begins ? "시작" : "종료"} 조절`}
              disabled={disabled}
              style={{ left: (position / layout.frames) * 100 + "%" }}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
                  return;
                event.preventDefault();
                choose();
                const offset =
                  (event.key === "ArrowLeft" ? -1 : 1) *
                  (event.shiftKey ? fps : 1);
                edit(edge, (begins ? start : end) + offset);
              }}
            />
          );
        })}
    </div>
  );
}
