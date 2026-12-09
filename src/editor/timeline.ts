import { z } from "zod";
import type { ClipEffects } from "./edits.ts";

const time = z.number().int().min(0).max(2_000_000_000);
export const mediaTypes = [
  "aspect",
  "trim",
  "cut",
  "speed",
  "volume",
  "audioFade",
  "captions",
  "faceZoom",
  "plateMask",
  "join",
] as const;
export const mediaCommand = z.strictObject({
  type: z.enum(mediaTypes),
  startMs: time.optional(),
  endMs: time.optional(),
  value: z.number().finite().optional(),
  aspect: z.enum(["original", "9:16", "16:9", "1:1"]).optional(),
  followFace: z.boolean().optional(),
  order: z.array(z.number().int().min(0).max(99)).max(100).optional(),
  language: z.string().max(40).optional(),
});
export const mediaCommands = z.array(mediaCommand).max(24);
export type MediaCommand = z.infer<typeof mediaCommand>;
export const captionSchema = z.strictObject({
  startMs: time,
  endMs: time,
  text: z.string().min(1).max(240),
});
export type Caption = z.infer<typeof captionSchema>;
export const boxSchema = z.tuple([
  z.number().min(0).max(1000),
  z.number().min(0).max(1000),
  z.number().min(0).max(1000),
  z.number().min(0).max(1000),
]);
export type Box = z.infer<typeof boxSchema>;
export type MotionSample = { frame: number; x: number; y: number };
export type MaskSample = { frame: number; boxes: Box[] };
export type MotionData = {
  centers: MotionSample[];
  masks: MaskSample[];
  captions: Caption[];
};
export type ClipInfo = {
  durationMs: number;
  frames: number;
  width: number;
  height: number;
};
export type TimelineClip = ClipInfo & { src: string; id?: string };
export type Placement = { id: string; from: number; frames: number };
export type TimelineOptions = {
  endMs?: number;
  outputDurationMs?: number;
  positions?: Record<string, number>;
  images?: Placement[];
  appendedVideoIds?: string[];
  layerNames?: Record<string, string>;
  videoWindows?: Record<string, { start: number; end: number }>;
  clipEffects?: Record<string, ClipEffects>;
  removedClipIds?: string[];
};
export const outputDurationLimit = 2_000_000_000;
export const originalEndLimit = 100_000;
export type Segment = {
  clip: number;
  sourceFrame: number;
  sourceEnd: number;
  clipFrame: number;
  from: number;
  frames: number;
  rate: number;
};

export function clipOrder(commands: MediaCommand[], count: number) {
  const join = commands.findLast((command) => command.type === "join");
  return (
    join?.order ??
    (join ? Array.from({ length: count }, (_, index) => index) : [0])
  );
}

export function timelineDuration(
  clips: { durationMs: number }[],
  commands: MediaCommand[],
) {
  return clipOrder(commands, clips.length).reduce(
    (duration, index) => duration + (clips[index]?.durationMs ?? 0),
    0,
  );
}

export function updateMediaPlan(
  previous: MediaCommand[],
  commands: MediaCommand[],
  clips: { durationMs: number }[],
) {
  const singleton = ["aspect", "trim", "join"];
  let next = [...previous];
  for (const command of commands) {
    if (singleton.includes(command.type))
      next = next.filter((item) => item.type !== command.type);
    next.push(command);
  }
  if (next.length > 64)
    throw new Error("한 프로젝트에 적용할 동영상 편집 명령이 너무 많습니다.");
  const order = clipOrder(next, clips.length);
  if (
    !order.length ||
    new Set(order).size !== order.length ||
    order.some((index) => !clips[index])
  ) {
    throw new Error("연결할 클립을 확인해 주세요.");
  }
  const duration = timelineDuration(clips, next);
  for (const command of next) {
    const { type, startMs = 0, endMs = duration } = command;
    const value =
      command.value ??
      (type === "audioFade" ? 0 : type === "faceZoom" ? 1.4 : undefined);
    if (startMs >= endMs || endMs > duration)
      throw new Error("편집 구간이 선택한 영상 범위를 벗어납니다.");
    const inRange = (min: number, max: number) =>
      value !== undefined && value >= min && value <= max;
    if (
      (type === "aspect" && !command.aspect) ||
      (type === "speed" && !inRange(0.25, 4)) ||
      (type === "volume" && !inRange(0, 2)) ||
      (type === "audioFade" && !inRange(0, 1)) ||
      (type === "faceZoom" && !inRange(1, 3)) ||
      (type === "join" &&
        (order.length < 2 || (value !== undefined && !inRange(0, 5000))))
    ) {
      throw new Error("동영상 편집 설정값이 올바르지 않습니다.");
    }
  }
  return next.map((item) =>
    item.type === "audioFade" || item.type === "faceZoom"
      ? { ...item, endMs: item.endMs ?? duration }
      : item,
  );
}

export function compileTimeline(
  clips: (ClipInfo & { id?: string })[],
  commands: MediaCommand[],
  fps: number,
  options?: TimelineOptions,
) {
  const order = clipOrder(commands, clips.length);
  const trim = commands.findLast((command) => command.type === "trim");
  const cuts = commands.filter((command) => command.type === "cut");
  const speeds = commands.filter((command) => command.type === "speed");
  const segments: Segment[] = [];
  const durationMs = timelineDuration(clips, commands);
  const sourceFrames = order.reduce(
    (total, clip) => total + clips[clip].frames,
    0,
  );
  const frame = (ms: number) => Math.ceil((ms * fps) / 1000);
  // Joined clips each round their decoded length to frames.
  const endFrame = (ms: number) =>
    ms === durationMs ? sourceFrames : frame(ms);
  const appended = new Set(options?.appendedVideoIds);
  const hasOriginalTrim = (clip: number) => !appended.has(clips[clip].id ?? "");
  const trimOrder = order.filter(hasOriginalTrim);
  const trimDuration = trimOrder.reduce(
    (total, clip) => total + clips[clip].durationMs,
    0,
  );
  const trimFrames = trimOrder.reduce(
    (total, clip) => total + clips[clip].frames,
    0,
  );
  const trimStart = frame(trim?.startMs ?? 0);
  const trimEnd =
    trim?.endMs === undefined || trim.endMs >= trimDuration
      ? trimFrames
      : frame(trim.endMs);
  let out = 0;
  let raw = 0;
  let trimRaw = 0;
  for (const clip of order) {
    const end = raw + clips[clip].frames;
    const trimOffset = raw - trimRaw;
    const trimmed = trim && hasOriginalTrim(clip);
    const trimEdges = trimmed
      ? [trimStart + trimOffset, trimEnd + trimOffset]
      : [];
    const edges = [
      ...new Set([
        raw,
        end,
        ...[
          ...trimEdges,
          ...[...cuts, ...speeds].flatMap((item) => [
            item.startMs === undefined ? 0 : frame(item.startMs),
            item.endMs === undefined ? sourceFrames : endFrame(item.endMs),
          ]),
        ].filter((value) => value > raw && value < end),
      ]),
    ].sort((a, b) => a - b);
    for (let i = 0; i < edges.length - 1; i++) {
      const start = edges[i];
      const inside = (command: MediaCommand) =>
        start >= frame(command.startMs ?? 0) &&
        (command.endMs === undefined || start < endFrame(command.endMs));
      if (
        (trimmed &&
          (start < trimStart + trimOffset || start >= trimEnd + trimOffset)) ||
        cuts.some(inside)
      )
        continue;
      const rate = speeds.findLast(inside)?.value ?? 1;
      const frames = Math.ceil((edges[i + 1] - start) / rate);
      segments.push({
        clip,
        sourceFrame: start,
        sourceEnd: edges[i + 1],
        clipFrame: start - raw,
        from: out,
        frames,
        rate,
      });
      out += frames;
    }
    if (hasOriginalTrim(clip)) trimRaw += clips[clip].frames;
    raw = end;
  }
  if (!segments.length) throw new Error("편집 후 남는 영상이 없습니다.");
  const aspect = commands.findLast(
    (command) => command.type === "aspect",
  )?.aspect;
  const first = clips[order[0]];
  const size =
    aspect === "9:16"
      ? [1080, 1920]
      : aspect === "16:9"
        ? [1920, 1080]
        : aspect === "1:1"
          ? [1080, 1080]
          : [first.width, first.height];
  const offsets = new Map<number, number>();
  const videoFrames: Record<string, number> = {};
  const placedSegments = segments
    .flatMap((segment) => {
      const id = clips[segment.clip].id;
      const local = id ? (videoFrames[id] ?? 0) : 0;
      if (id) videoFrames[id] = local + segment.frames;
      const window = id ? options?.videoWindows?.[id] : undefined;
      const position = id ? options?.positions?.[id] : undefined;
      const start = Math.max(0, (window?.start ?? 0) - local);
      const end = Math.min(segment.frames, (window?.end ?? Infinity) - local);
      if (!offsets.has(segment.clip))
        offsets.set(
          segment.clip,
          position === undefined
            ? 0
            : position - segment.from - (window?.start ?? 0),
        );
      out -= segment.frames - Math.max(0, end - start);
      if (end <= start) return [];
      const skipped = Math.floor(start * segment.rate);
      return [
        {
          ...segment,
          from: segment.from + offsets.get(segment.clip)! + start,
          frames: end - start,
          sourceFrame: segment.sourceFrame + skipped,
          clipFrame: segment.clipFrame + skipped,
          sourceEnd:
            end === segment.frames
              ? segment.sourceEnd
              : segment.sourceFrame + Math.floor((end - 1) * segment.rate) + 1,
        },
      ];
    })
    .sort((a, b) => a.from - b.from);
  const removed = new Set(options?.removedClipIds);
  const activeSegments = placedSegments.filter(
    ({ clip }) => !removed.has(clips[clip].id ?? ""),
  );
  const activeImages = (options?.images ?? []).filter(({ id }) => !removed.has(id));
  const spans = [...placedSegments, ...(options?.images ?? [])].sort(
    (a, b) => a.from - b.from,
  );
  if (
    spans.some((item) => item.from < 0) ||
    activeSegments.some(
      (item, index) =>
        index > 0 &&
        item.from <
          activeSegments[index - 1].from + activeSegments[index - 1].frames,
    )
  ) {
    throw new Error("클립 배치가 겹칩니다. 다른 위치를 선택해 주세요.");
  }
  const tail = frame(Math.max(0, (options?.endMs ?? 0) - durationMs));
  const last = spans.at(-1);
  if (!last) throw new Error("편집 후 남는 영상이 없습니다.");
  const autoFrames = spans.reduce(
    (length, item) => Math.max(length, item.from + item.frames),
    out + tail,
  );
  const outputDuration = options?.outputDurationMs;
  if (
    outputDuration !== undefined &&
    (!Number.isSafeInteger(outputDuration) ||
      outputDuration < 1 ||
      outputDuration > outputDurationLimit)
  ) {
    throw new Error("출력 재생 길이를 확인해 주세요.");
  }
  const frames =
    outputDuration === undefined ? autoFrames : frame(outputDuration);
  const visibleSegments = activeSegments
    .filter((item) => item.from < frames)
    .map((item) =>
      item.from + item.frames <= frames
        ? item
        : {
            ...item,
            frames: frames - item.from,
            sourceEnd: Math.min(
              item.sourceEnd,
              item.sourceFrame +
                Math.floor((frames - item.from - 1) * item.rate) +
                1,
            ),
          },
    );
  const visibleImages = activeImages
    .filter((item) => item.from < frames)
    .map((item) => ({
      ...item,
      frames: Math.min(item.frames, frames - item.from),
    }));
  return {
    segments: activeSegments,
    visibleSegments,
    visibleImages,
    videoFrames,
    frames,
    autoFrames,
    width: size[0],
    height: size[1],
  };
}

export function sourceFrameAt(segments: Segment[], frame: number) {
  const segment = segments.find(
    (item) => frame >= item.from && frame < item.from + item.frames,
  );
  if (!segment) return undefined;
  return (
    segment.sourceFrame +
    Math.floor(Math.max(0, frame - segment.from) * segment.rate)
  );
}

export function outputFrameAt(segments: Segment[], frame: number) {
  const segment = segments.find((item) => frame < item.sourceEnd);
  if (!segment) {
    const last = segments.at(-1);
    return last ? last.from + last.frames - 1 : 0;
  }
  const offset = Math.ceil(
    Math.max(0, frame - segment.sourceFrame) / segment.rate,
  );
  return segment.from + Math.min(segment.frames - 1, offset);
}
