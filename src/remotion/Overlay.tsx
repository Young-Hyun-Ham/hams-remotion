import { useCurrentFrame, useVideoConfig } from "remotion";
import { ColoredEmoji, EmojiSequence, emojiFont } from "../editor/ColoredEmoji";
import { canColorEmoji } from "../editor/emoji-symbols";
import { animatedLayerStyle } from "./animated-layer-style";
import {
  followsEyes,
  trackedPosition,
  type RenderOverlay,
  type EyePoint,
} from "../editor/eye-track";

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
  const { scroll, spark, pulse, left, top, transform, opacity } = animatedLayerStyle(
    item, frame, frames, position, tracked, item.eyeOffset,
  );
  const rainbow = item.kind === "text" && item.textFill === "rainbow";
  const imagesOnly =
    item.kind === "emoji" && item.emojiParts?.every(({ asset }) => Boolean(asset));

  return (
    <div
      data-web-overlay={item.id}
      style={{
        position: "absolute",
        left,
        top,
        transform,
        opacity,
        color: item.kind === "text" ? (item.color ?? "#ffffff") : undefined,
        backgroundColor: item.backgroundColor,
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
