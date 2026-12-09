import { Easing } from "remotion";
import type { ClipEffects } from "../editor/edits";
import type { EyePoint } from "../editor/eye-track";

const easing = {
  linear: Easing.linear,
  easeIn: Easing.in(Easing.quad),
  easeOut: Easing.out(Easing.quad),
  easeInOut: Easing.inOut(Easing.quad),
};

export function animatedLayerStyle(
  item: ClipEffects,
  frame: number,
  frames: number,
  position = item.position,
  tracked = false,
  eyeOffset?: EyePoint,
) {
  const normalized = Math.min(1, Math.max(0, frame / Math.max(1, frames - 1)));
  const ease = easing[item.easing ?? "linear"];
  const progress = ease(normalized);
  const between = (start: number, end: number) =>
    start + (end - start) * progress;
  const animate = (
    start: number | undefined,
    end: number | undefined,
    fallback: number,
  ) => between(start ?? fallback, end ?? start ?? fallback);

  const spark = item.motion === "sparkle";
  const pulse = (1 + Math.cos(frame * 0.65)) / 2;
  const destination = tracked ? undefined : item.endPosition;
  const scroll =
    !tracked &&
    !destination &&
    (item.motion === "scrollLeft" || item.motion === "scrollRight");
  const travel = item.motion === "scrollLeft" ? 1 - progress : progress;
  const x = scroll
    ? travel
    : between(position.x, destination?.x ?? position.x) +
      (eyeOffset?.x ?? 0);
  const y =
    between(position.y, destination?.y ?? position.y) +
    (eyeOffset?.y ?? 0);
  const pulseScale =
    spark && item.startScale === undefined && item.endScale === undefined
      ? 0.85 + pulse * 0.3
      : 1;
  const firstScale = item.startScale ?? 1;
  const lastScale = item.endScale ?? firstScale;
  const scale =
    item.middleScale === undefined
      ? animate(item.startScale, item.endScale, 1) * pulseScale
      : normalized <= 0.5
        ? firstScale + (item.middleScale - firstScale) * ease(normalized * 2)
        : item.middleScale +
          (lastScale - item.middleScale) * ease(normalized * 2 - 1);
  const opacity =
    animate(item.startOpacity, item.endOpacity, 1) *
    (spark ? 0.55 + pulse * 0.45 : 1);
  const rotation = animate(item.startRotation, item.endRotation, 0);
  const offset = spark && !tracked ? Math.sin(frame / 9) * 16 : 0;
  const shift = scroll ? travel * 100 - 100 : -50;
  const scaleX = scale * (item.scaleX ?? 1);
  const scaleY = scale * (item.scaleY ?? 1);
  const rotateScale = `rotate(${rotation}deg) scale(${scaleX}, ${scaleY})`;
  return {
    scroll,
    spark,
    pulse,
    shift,
    offset,
    rotateScale,
    rotation,
    scaleX,
    scaleY,
    x,
    y,
    left: x * 100 + "%",
    top: y * 100 + "%",
    transform: `translate(${shift}%, -50%) translateY(${offset}px) ${rotateScale}`,
    opacity,
  };
}
