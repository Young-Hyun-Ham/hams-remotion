import { Fragment, useLayoutEffect, useRef } from "react";
import type { EmojiPart } from "./edits";
import { canColorEmoji } from "./emoji-symbols";
import { EmojiAsset } from "./EmojiAsset";

export const emojiFont = '"Malgun Gothic", "Segoe UI Emoji", sans-serif';

export function EmojiSequence({
  parts,
  size,
  weight,
  elapsedMs,
}: {
  parts: EmojiPart[];
  size: number;
  weight?: string;
  elapsedMs?: number;
}) {
  return parts.map(({ value, color, asset }, index) => (
    <Fragment key={index}>
      {asset ? <EmojiAsset asset={asset} label={value} size={size} elapsedMs={elapsedMs} /> : color && canColorEmoji(value) ? (
        <ColoredEmoji value={value} color={color} size={size} weight={weight} />
      ) : (
        value
      )}
    </Fragment>
  ));
}

export function ColoredEmoji({
  value,
  color,
  size,
  weight = "bold",
}: {
  value: string;
  color: string;
  size: number;
  weight?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const lines = value.split("\n");
    const font = `${weight} ${size}px ${emojiFont}`;
    context.font = font;
    const width = Math.ceil(
      Math.max(...lines.map((line) => context.measureText(line).width)) +
        size / 2,
    );
    const lineHeight = Math.ceil(size * 1.25);
    canvas.width = width * 2;
    canvas.height = lineHeight * lines.length * 2;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${canvas.height / 2}px`;
    context.scale(2, 2);
    context.font = font;
    context.textAlign = "center";
    context.textBaseline = "middle";
    lines.forEach((line, index) =>
      context.fillText(line, width / 2, (index + 0.5) * lineHeight),
    );
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, width, lineHeight * lines.length);
  }, [value, color, size, weight]);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={value}
      style={{ verticalAlign: "middle" }}
    />
  );
}
