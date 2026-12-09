import { z } from "zod";
import { mediaCommands, timelineDuration } from "./timeline.ts";
import { canColorEmoji } from "./emoji-symbols.ts";

export const fps = 30;
export const defaultSubjectBlur = 16;
export const maxSubjectBlur = 40;
export const toFrame = (ms: number) => Math.ceil((ms * fps) / 1000);
const ms = z.number().int().min(0).max(2_000_000_000);
const id = z.string().uuid();
const ratio = z.number().min(0).max(1);
const position = z.strictObject({ x: ratio, y: ratio });
const scale = z.number().min(0.05).max(8);
const rotation = z.number().min(-3600).max(3600);
const overlayColor = z.string().regex(/^#[0-9a-f]{6}$/i);
const emojiPart = z.strictObject({
  value: z.string().trim().min(1).max(200),
  color: overlayColor.optional(),
  asset: z.string().max(512).regex(/^[^./\\][^/\\]*\/[^./\\][^/\\]*\.(?:png|gif|webp)$/i).optional(),
});
export type EmojiPart = z.infer<typeof emojiPart>;
export const overlaySchema = z.strictObject({
  kind: z.enum(["text", "emoji", "patch", "subject"]),
  content: z.string().trim().min(1).max(200),
  startMs: ms,
  endMs: ms,
  outputTime: z.literal(true).optional(),
  position,
  endPosition: position.optional(),
  size: z.number().int().min(8).max(240),
  color: overlayColor.optional(),
  emojiParts: z.array(emojiPart).min(1).max(200).optional(),
  textFill: z.enum(["solid", "rainbow"]).optional(),
  backgroundColor: z
    .string()
    .regex(/^(?:#[0-9a-f]{6}|transparent)$/i)
    .optional(),
  fontWeight: z.enum(["normal", "bold"]).optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  startScale: scale.optional(),
  middleScale: scale.optional(),
  endScale: scale.optional(),
  scaleX: z.number().min(0.05).optional(),
  scaleY: z.number().min(0.05).optional(),
  startOpacity: ratio.optional(),
  endOpacity: ratio.optional(),
  startRotation: rotation.optional(),
  endRotation: rotation.optional(),
  easing: z.enum(["linear", "easeIn", "easeOut", "easeInOut"]).optional(),
  motion: z.enum(["still", "scrollLeft", "scrollRight", "sparkle"]),
  eyeTarget: z.enum(["none", "eyes", "leftEye", "rightEye"]).optional(),
  backgroundPatch: z
    .strictObject({
      referenceMs: ms,
      right: ratio,
      bottom: ratio,
      mode: z.enum(["inside", "outside"]),
    })
    .optional(),
  subjectBackground: z
    .strictObject({
      seedMs: ms,
      fill: z.enum(["color", "image", "blur"]),
      color: z.string().regex(/^#[0-9a-f]{6}$/i),
      blurRadius: z.number().int().min(1).max(maxSubjectBlur).optional(),
    })
    .optional(),
});
export const clipEffectsSchema = overlaySchema.pick({
  position: true,
  endPosition: true,
  size: true,
  scaleX: true,
  scaleY: true,
  startScale: true,
  middleScale: true,
  endScale: true,
  startRotation: true,
  endRotation: true,
  startOpacity: true,
  endOpacity: true,
  easing: true,
  motion: true,
}).partial({ size: true });
export type ClipEffects = z.infer<typeof clipEffectsSchema>;

const identified = overlaySchema.extend({ id });
const operation = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("addOverlay"), overlay: overlaySchema }),
  z.strictObject({
    type: z.literal("updateOverlay"),
    id,
    changes: overlaySchema.partial(),
  }),
  z.strictObject({ type: z.literal("removeOverlay"), id }),
]);
export const suggestionSchema = z.strictObject({
  summary: z.string().trim().min(1).max(600),
  operations: z.array(operation).max(32),
  media: mediaCommands.optional(),
});
export const editRange = z.strictObject({ startMs: ms, endMs: ms });
export type EditRange = z.infer<typeof editRange>;
export function validEditRange(range: EditRange, duration: number) {
  return (
    editRange.safeParse(range).success &&
    range.endMs <= duration &&
    toFrame(range.startMs) < toFrame(range.endMs)
  );
}

const aspectTarget =
  /(?:화면\s*비율|쇼츠|릴스|틱톡|정사각형|(?:가로|세로)(?:형|로)|\d+\s*:\s*\d+)/u;
export function aspectIntent(prompt: string) {
  const text = prompt.replace(/"[^"]*"|“[^”]*”|'[^']*'/gu, "").trim();
  if (!aspectTarget.test(text)) return "timed";
  const target =
    "(?:쇼츠|릴스|틱톡)(?:\\s*플[랫렛]폼)?(?:\\s*(?:사이즈|크기|비율|규격))?|(?:원본|가로|세로|정사각형)(?:형)?|(?:9\\s*:\\s*16|16\\s*:\\s*9|1\\s*:\\s*1)";
  const only = new RegExp(
    `^(?:(?:영상|화면)(?:의|을)?\\s+)?(?:화면\\s*)?(?:비율(?:을|은)?\\s*)?(?:${target})\\s*(?:으로|로|에)?\\s*(?:바꿔|변경\\s*해|수정\\s*해|맞춰|조정\\s*해|만들어)\\s*(?:줘|주세요|주십시오)?[.!?]*$`,
    "u",
  );
  if (prompt.trim() === text && only.test(text)) return "aspectOnly";
  return /바꾸|바꿔|변경|맞춰|조정|수정|만들/u.test(text) ? "mixed" : "timed";
}

export const requestSchema = z
  .strictObject({
    prompt: z.string().trim().min(1).max(2000),
    scope: z.enum(["timed", "aspectOnly"]).optional(),
    range: editRange.optional(),
    durationMs: ms.positive(),
    currentMs: ms,
    version: z.number().int().nonnegative(),
    overlays: z.array(identified).max(32),
    clips: z
      .array(
        z.strictObject({
          durationMs: ms.positive(),
          width: z.number().int().positive(),
          height: z.number().int().positive(),
        }),
      )
      .min(1)
      .max(100)
      .optional(),
    media: z.array(mediaCommands.element).max(64).optional(),
    mediaContext: z
      .strictObject({
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        outputFrames: z.number().int().positive(),
        outputDurationMs: ms.positive().optional(),
        requestedEndMs: ms.optional(),
        playhead: z
          .strictObject({
            frame: z.number().int().nonnegative(),
            kind: z.enum(["video", "image", "gap"]),
            sourceMs: ms.optional(),
          })
          .optional(),
      })
      .optional(),
    history: z
      .array(
        z.strictObject({
          role: z.enum(["user", "assistant"]),
          text: z.string().max(2000),
        }),
      )
      .max(8),
  })
  .refine(
    ({
      currentMs,
      durationMs,
      range,
      scope,
      prompt,
      clips,
      media,
      mediaContext,
    }) =>
      currentMs <= durationMs &&
      (!clips || durationMs === timelineDuration(clips, media ?? [])) &&
      (scope === "aspectOnly"
        ? !range && aspectIntent(prompt) === "aspectOnly"
        : range && validEditRange(range, durationMs)) &&
      (!mediaContext?.outputDurationMs ||
        toFrame(mediaContext.outputDurationMs) === mediaContext.outputFrames) &&
      (!mediaContext?.playhead ||
        (mediaContext.playhead.frame < mediaContext.outputFrames &&
          (mediaContext.playhead.kind === "video"
            ? mediaContext.playhead.sourceMs === currentMs
            : mediaContext.playhead.sourceMs === undefined))),
  );

export type OverlayData = z.infer<typeof identified>;
export type Suggestion = z.infer<typeof suggestionSchema>;
export type EditRequest = z.input<typeof requestSchema>;

export function validateOverlays(items: OverlayData[], durationMs: number) {
  if (
    items.length > 32 ||
    new Set(items.map((item) => item.id)).size !== items.length ||
    items.some(
      (item) =>
        !identified.safeParse(item).success ||
        (!item.outputTime && item.endMs > durationMs) ||
        toFrame(item.startMs) >= toFrame(item.endMs) ||
        (item.outputTime &&
          ((item.kind !== "text" && item.kind !== "emoji") ||
            Boolean(item.eyeTarget && item.eyeTarget !== "none"))) ||
        (item.kind === "subject" &&
          (!item.subjectBackground ||
            item.subjectBackground.seedMs > item.startMs)) ||
        (item.kind === "patch" &&
          (!item.backgroundPatch ||
            item.backgroundPatch.referenceMs >= durationMs ||
            item.position.x >= item.backgroundPatch.right ||
            item.position.y >= item.backgroundPatch.bottom)),
    )
  ) {
    throw new Error("오버레이의 구간 또는 속성이 올바르지 않습니다.");
  }
}

function normalizeEmojiColor(item: OverlayData): OverlayData {
  if (
    item.kind !== "emoji" ||
    item.emojiParts?.map(({ value }) => value).join("") !== item.content
  )
    delete item.emojiParts;
  if (
    item.kind === "emoji" &&
    (item.emojiParts || !canColorEmoji(item.content))
  )
    delete item.color;
  return item;
}

export function applyOperations(
  items: OverlayData[],
  operations: Suggestion["operations"],
  durationMs: number,
) {
  const next = [...items];
  for (const command of operations) {
    if (command.type === "addOverlay") {
      next.push(
        normalizeEmojiColor({ ...command.overlay, id: crypto.randomUUID() }),
      );
    } else {
      const index = next.findIndex((item) => item.id === command.id);
      if (index < 0) throw new Error("편집할 오버레이가 없습니다.");
      if (command.type === "removeOverlay") next.splice(index, 1);
      else
        next[index] = normalizeEmojiColor({
          ...next[index],
          ...command.changes,
        });
    }
  }
  validateOverlays(next, durationMs);
  return next;
}
