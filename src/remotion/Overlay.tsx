import { Easing, useCurrentFrame, useVideoConfig } from "remotion";
import { ColoredEmoji, EmojiSequence, emojiFont } from "../editor/ColoredEmoji";
import { canColorEmoji } from "../editor/emoji-symbols";
import {
  followsEyes,
  trackedPosition,
  type RenderOverlay,
  type EyePoint,
} from "../editor/eye-track";

const easing = {
  linear: Easing.linear,
  easeIn: Easing.in(Easing.quad),
  easeOut: Easing.out(Easing.quad),
  easeInOut: Easing.inOut(Easing.quad),
};

export function Overlay({
  item,
  frames,
  project,
}: {
  item: RenderOverlay;
  frames: number;
  project?: (point: EyePoint) => EyePoint;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const detected = trackedPosition(item, frame);
  if (!detected) return null;

  const tracked = followsEyes(item);
  const position = tracked && project ? project(detected) : detected;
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
  const rainbow = item.kind === "text" && item.textFill === "rainbow";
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
      (item.eyeOffset?.x ?? 0);
  const y =
    between(position.y, destination?.y ?? position.y) +
    (item.eyeOffset?.y ?? 0);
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
  const imagesOnly =
    item.kind === "emoji" && item.emojiParts?.every(({ asset }) => Boolean(asset));

  return (
    <div
      data-web-overlay={item.id}
      style={{
        position: "absolute",
        left: x * 100 + "%",
        top: y * 100 + "%",
        transform: `translate(${shift}%, -50%) translateY(${offset}px) rotate(${rotation}deg) scale(${scale * (item.scaleX ?? 1)}, ${scale * (item.scaleY ?? 1)})`,
        color: item.kind === "text" ? (item.color ?? "#ffffff") : undefined,
        backgroundColor: item.backgroundColor,
        opacity,
        textShadow: rainbow
          ? undefined
          : spark
            ? "0 0 " + (4 + 12 * pulse) + "px white"
            : "0 2px 6px #000",
        fontFamily: emojiFont,
        fontSize: item.size,
        fontWeight: item.fontWeight ?? "bold",
        whiteSpace: scroll ? "pre" : "pre-wrap",
        width: scroll || imagesOnly ? "max-content" : undefined,
        display: imagesOnly ? "flex" : undefined,
        alignItems: imagesOnly ? "center" : undefined,
        overflowWrap: "anywhere",
        textAlign: item.align ?? "center",
      }}
    >
      {item.kind === "emoji" && item.emojiParts ? (
        <EmojiSequence
          elapsedMs={frame * 1000 / fps}
          parts={item.emojiParts}
          size={item.size}
          weight={item.fontWeight}
        />
      ) : item.kind === "emoji" && item.color && canColorEmoji(item.content) ? (
        <ColoredEmoji
          value={item.content}
          color={item.color}
          size={item.size}
          weight={item.fontWeight}
        />
      ) : rainbow ? (
        <span
          style={{
            backgroundImage:
              "linear-gradient(90deg, #ff234e, #ff9029, #ffe54d, #41e87a, #36adff, #a951ff)",
            backgroundClip: "text",
            WebkitBackgroundClip: "text",
            color: "transparent",
          }}
        >
          {item.content}
        </span>
      ) : (
        item.content
      )}
    </div>
  );
}
