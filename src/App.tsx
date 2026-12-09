import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react";
import { createPortal } from "react-dom";
import { Player, type PlayerRef } from "@remotion/player";
import {
  applyOperations,
  fps,
  suggestionSchema,
  toFrame,
  type ClipEffects,
  type EditRange,
  type OverlayData,
  type Suggestion,
} from "./editor/edits";
import {
  editMetadata,
  followsEyes,
  type RenderOverlay,
  type EyeTrack,
} from "./editor/eye-track";
import {
  readImage,
  readVideo,
  type ImageSource,
  type Source,
} from "./editor/media";
import { exportVideo } from "./editor/export";
import { WebEditor } from "./editor/WebEditor";
import { PlaybackControls } from "./editor/PlaybackControls";
import { StudioPanel } from "./editor/StudioPanel";
import { Chat } from "./editor/chat/Chat";
import { chatVideoKey } from "./editor/chat/chat-storage";
import {
  TimelineVideo,
  type TimelineVideoProps,
} from "./remotion/TimelineVideo";
import {
  type Segment,
  clipOrder,
  compileTimeline,
  outputFrameAt,
  sourceFrameAt,
  timelineDuration,
  updateMediaPlan,
  type MediaCommand,
  type MotionData,
  type TimelineOptions,
  originalEndLimit,
} from "./editor/timeline";
import "./App.css";
import { ThemeControl } from "./editor/ThemeControl";

type EditState = {
  overlays: RenderOverlay[];
  commands: MediaCommand[];
  motion: MotionData;
  timeline?: TimelineOptions;
  hidden?: string[];
};
type Session = EditState & {
  source: Source;
  clips: Source[];
  images: ImageSource[];
  version: number;
  undo: EditState[];
  redo: EditState[];
};
export type Preview = EditState & { session: Session; origin: "manual" | "ai" };
function editState({
  overlays,
  commands,
  motion,
  timeline,
  hidden,
}: EditState): EditState {
  return { overlays, commands, motion, timeline, hidden };
}
function unconfirmedSubjectRanges(
  overlays: RenderOverlay[],
  segments: Segment[],
) {
  const ranges: { from: number; end: number }[] = [];
  const subjects = overlays.filter(({ kind }) => kind === "subject");
  if (!subjects.length) return ranges;
  for (const segment of segments) {
    const clipStart = segment.sourceFrame - segment.clipFrame;
    for (let offset = 0; offset < segment.frames; offset++) {
      const source = segment.sourceFrame + Math.floor(offset * segment.rate);
      if (
        !subjects.some(
          (item) =>
            source >= toFrame(item.startMs) &&
            source < toFrame(item.endMs) &&
            !item.subjectFrames?.masks[
              source - clipStart - item.subjectFrames.start
            ],
        )
      )
        continue;
      const from = segment.from + offset;
      const last = ranges.at(-1);
      if (last?.end === from) last.end++;
      else ranges.push({ from, end: from + 1 });
    }
  }
  return ranges;
}

const seconds = (ms: number) => (ms / 1000).toFixed(2) + "초";

type StudioEditor = {
  Canvas: ComponentType<{ source?: Source; project: TimelineVideoProps }>;
  getFrame: () => number;
  seek: (frame: number) => void;
  endpoint: string;
};

export default function App({ studio }: { studio?: StudioEditor }) {
  const [session, setSession] = useState<Session>();
  const live = useRef<Session>(undefined);
  const [chatKey, setChatKey] = useState(0);
  const [preview, setPreview] = useState<Preview>();
  const openPreview = useRef<Preview>(undefined);
  const previewSeek = useRef<number>(undefined);
  const sessionAbort = useRef<AbortController>(null);
  const retained = useRef(new Map<string, number>());
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [frame, setFrame] = useState(0);
  const [subjectRequest, setSubjectRequest] = useState<{
    source: string;
    count: number;
    range: EditRange;
    frame: number;
  }>();
  const [canvasHost, setCanvasHost] = useState<HTMLDivElement | null>(null);
  const [stageHost, setStageHost] = useState<HTMLElement | null>(null);
  const [gesture, setGesture] = useState<{
    session: Session;
    id: string;
    changes: Partial<OverlayData>;
  }>();
  const player = useRef<PlayerRef>(null);
  const reading = useRef<AbortController>(null);
  const rendering = useRef<AbortController>(null);
  const source = session?.source;

  useEffect(() => {
    const current = player.current;
    const update = ({ detail }: { detail: { frame: number } }) =>
      setFrame(detail.frame);
    current?.addEventListener("frameupdate", update);
    return () => current?.removeEventListener("frameupdate", update);
  }, [source]);

  const clips = session?.clips;
  const commands = (preview ?? session)?.commands;
  const layout = useMemo(
    () =>
      clips && commands
        ? compileTimeline(clips, commands, fps, (preview ?? session)?.timeline)
        : undefined,
    [clips, commands, preview, session],
  );
  const durationFrames = layout?.frames ?? 0;
  useLayoutEffect(() => {
    const current = player.current;
    if (!current || !durationFrames) return;
    const target = previewSeek.current;
    previewSeek.current = undefined;
    if (target !== undefined) current.pause();
    current.seekTo(
      Math.min(target ?? current.getCurrentFrame(), durationFrames - 1),
    );
  }, [preview, durationFrames, source]);

  function releaseUnused(clip: Source | ImageSource) {
    if (
      !live.current?.clips.some(({ id }) => id === clip.id) &&
      !live.current?.images.some(({ id }) => id === clip.id) &&
      !retained.current.has(clip.src)
    )
      URL.revokeObjectURL(clip.src);
  }

  function retain(clips: (Source | ImageSource)[]) {
    const counts = retained.current;
    for (const clip of clips)
      counts.set(clip.src, (counts.get(clip.src) ?? 0) + 1);
    return () => {
      for (const clip of clips) {
        const count = counts.get(clip.src) ?? 0;
        if (count <= 1) counts.delete(clip.src);
        else counts.set(clip.src, count - 1);
        releaseUnused(clip);
      }
    };
  }

  useEffect(
    () => () => {
      reading.current?.abort();
      sessionAbort.current?.abort();
      rendering.current?.abort();
      const previous = live.current;
      live.current = undefined;
      for (const clip of [
        ...(previous?.clips ?? []),
        ...(previous?.images ?? []),
      ])
        releaseUnused(clip);
    },
    [],
  );

  function cancelPreview() {
    setGesture(undefined);
    openPreview.current = undefined;
    previewSeek.current = undefined;
    setPreview(undefined);
  }

  function commit(next: Session) {
    const current = live.current;
    const visibilityOnly =
      current &&
      !openPreview.current &&
      current.hidden !== next.hidden &&
      current.source === next.source &&
      current.clips === next.clips &&
      current.images === next.images &&
      current.overlays === next.overlays &&
      current.commands === next.commands &&
      current.motion === next.motion &&
      current.timeline === next.timeline;
    sessionAbort.current?.abort(
      new Error("편집 상태가 변경됐습니다. 다시 요청해 주세요."),
    );
    sessionAbort.current = new AbortController();
    live.current = next;
    setSession(next);
    if (visibilityOnly) {
      setGesture((draft) =>
        draft && draft.session === current ? { ...draft, session: next } : undefined,
      );
    } else {
      cancelPreview();
    }
  }

  async function select(files: File[], append = false) {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setLoading(true);
    setNotice("");
    const selected: Source[] = [];
    const images: ImageSource[] = [];
    try {
      for (const file of files) {
        if (
          append &&
          (/^image\//.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name))
        ) {
          images.push(await readImage(file, controller.signal));
        } else selected.push(await readVideo(file, controller.signal));
      }
      controller.signal.throwIfAborted();
      const previous = live.current;
      if (append && previous) {
        const keepOrder = (state: EditState): EditState => ({
          ...state,
          commands: state.commands.map((command) =>
            command.type === "join" && !command.order
              ? {
                  ...command,
                  order: clipOrder(state.commands, previous.clips.length),
                }
              : command,
          ),
        });
        const previousLayout = compileTimeline(
          previous.clips,
          previous.commands,
          fps,
          previous.timeline,
        );
        const imagePlacements = images.map(({ id }) => ({
          id,
          from: 0,
          frames: previousLayout.frames,
        }));
        const registered = {
          ...previous,
          ...keepOrder(previous),
          undo: previous.undo.map(keepOrder),
          redo: [],
          clips: [...previous.clips, ...selected],
          images: [...previous.images, ...images],
          version: previous.version + 1,
        };
        const {
          overlays,
          commands: previousCommands,
          motion,
          timeline: previousTimeline,
          hidden,
        } = registered;
        const undo = [
          ...registered.undo,
          {
            overlays,
            commands: previousCommands,
            motion,
            timeline: previousTimeline,
            hidden,
          },
        ];
        const timelineImages = [
          ...(previous.timeline?.images ?? []),
          ...imagePlacements,
        ];
        if (!selected.length) {
          commit({
            ...registered,
            timeline: { ...previous.timeline, images: timelineImages },
            undo,
          });
        } else {
          const layout = previousLayout;
          const positions = { ...previous.timeline?.positions };
          for (const segment of layout.segments)
            positions[previous.clips[segment.clip].id] ??= segment.from;
          let from = Math.max(
            0,
            ...layout.segments.map((item) => item.from + item.frames),
          );
          for (const clip of selected) {
            positions[clip.id] = from;
            from += clip.frames;
          }
          const timeline = {
            ...previous.timeline,
            positions,
            images: timelineImages,
            appendedVideoIds: [
              ...(previous.timeline?.appendedVideoIds ?? []),
              ...selected.map(({ id }) => id),
            ],
          };
          const order = [
            ...clipOrder(registered.commands, previous.clips.length),
            ...selected.map((_, index) => previous.clips.length + index),
          ];
          const join = registered.commands.findLast(
            ({ type }) => type === "join",
          );
          const commands = updateMediaPlan(
            registered.commands,
            [{ ...join, type: "join", order }],
            registered.clips,
          );
          compileTimeline(registered.clips, commands, fps, timeline);
          commit({ ...registered, commands, timeline, undo });
        }
      } else {
        if (previous) setChatKey((key) => key + 1);
        commit({
          source: selected[0],
          clips: selected,
          images: [],
          version: 0,
          overlays: [],
          commands: [],
          motion: { centers: [], captions: [], masks: [] },
          undo: [],
          redo: [],
        });
        setFrame(0);
        for (const clip of [
          ...(previous?.clips ?? []),
          ...(previous?.images ?? []),
        ])
          releaseUnused(clip);
      }
    } catch (error) {
      for (const clip of [...selected, ...images])
        URL.revokeObjectURL(clip.src);
      if (!controller.signal.aborted)
        setNotice(
          error instanceof Error ? error.message : "영상을 열 수 없습니다.",
        );
    } finally {
      if (reading.current === controller) {
        reading.current = null;
        setLoading(false);
      }
    }
  }

  async function suggest(
    prompt: string,
    range: EditRange | undefined,
    history: { role: "user" | "assistant"; text: string }[],
    signal: AbortSignal,
    onAnalysis: () => void,
  ) {
    const snapshot = live.current;
    if (!snapshot) throw new Error("편집할 영상 파일을 먼저 선택해 주세요.");
    if (
      range &&
      !studio &&
      /배경|바탕/.test(prompt) &&
      !/그리고|동시에|하고.*(?:추가|변경|바꿔|넣어)|비율|쇼츠|\d+:\d+|문구|자막|텍스트|이모티콘|배속|음량|클립/u.test(
        prompt,
      ) &&
      /(?:아이|인물|사람)\s*(?:만|을?\s*(?:선택|남기|유지|제외하고))/.test(
        prompt,
      )
    ) {
      if (openPreview.current)
        throw new Error(
          "현재 미리보기를 적용하거나 취소한 뒤 인물을 선택하세요.",
        );
      const segments = compileTimeline(
        snapshot.clips,
        snapshot.commands,
        fps,
        snapshot.timeline,
      ).visibleSegments;
      const start = toFrame(range.startMs);
      const end = toFrame(range.endMs);
      const segment = segments.find(
        (item) => start >= item.sourceFrame && start < item.sourceEnd,
      );
      if (
        !segment ||
        end >
          segment.sourceFrame -
            segment.clipFrame +
            snapshot.clips[segment.clip].frames
      ) {
        throw new Error(
          "재생할 수 있는 같은 영상 클립 안에 인물 배경 구간을 지정하세요.",
        );
      }
      const frame = outputFrameAt(segments, start);
      seekTo(frame, true);
      setSubjectRequest((previous) => ({
        source: snapshot.source.id,
        count: (previous?.count ?? 0) + 1,
        range,
        frame,
      }));
      return {
        text: "확인한 구간을 열었습니다. 채팅을 닫고 영상에서 남길 인물의 몸 안쪽을 클릭한 뒤, 오른쪽 옵션에서 흰색이나 배경 이미지를 선택하고 미리보기를 누르세요.",
      };
    }
    signal = AbortSignal.any([signal, sessionAbort.current!.signal]);
    const { clips, overlays, version, commands } = snapshot;
    const currentLayout = compileTimeline(
      clips,
      commands,
      fps,
      snapshot.timeline,
    );
    const durationMs = timelineDuration(clips, commands);
    const currentFrame = Math.min(
      currentLayout.frames - 1,
      studio?.getFrame() ?? player.current?.getCurrentFrame() ?? 0,
    );
    const sourceFrame = openPreview.current
      ? undefined
      : sourceFrameAt(currentLayout.visibleSegments, currentFrame);
    const currentMs = Math.min(
      durationMs,
      Math.floor(((sourceFrame ?? 0) * 1000) / fps),
    );
    const playhead = openPreview.current
      ? undefined
      : {
          frame: currentFrame,
          kind:
            sourceFrame !== undefined
              ? "video"
              : currentLayout.visibleImages.some(
                    ({ from, frames }) =>
                      currentFrame >= from && currentFrame < from + frames,
                  )
                ? "image"
                : "gap",
          sourceMs: sourceFrame === undefined ? undefined : currentMs,
        };
    const endpoint = studio?.endpoint ?? "/api/edits/suggest";
    const metadata = overlays
      .filter(({ kind, outputTime }) => kind !== "subject" && !outputTime)
      .map((item) => {
        const data = { ...editMetadata(item) };
        delete data.scaleX;
        delete data.scaleY;
        return data;
      });
    const connectionError = studio
      ? "편집 API에 연결할 수 없습니다. Studio를 시작해 주세요."
      : "편집 API에 연결할 수 없습니다. API가 실행 중인지 확인해 주세요.";
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        prompt,
        range,
        scope: range ? "timed" : "aspectOnly",
        history,
        overlays: metadata,
        version,
        durationMs,
        media: commands,
        clips: clips.map(({ durationMs, width, height }) => ({
          durationMs,
          width,
          height,
        })),
        currentMs,
        mediaContext: {
          width: currentLayout.width,
          height: currentLayout.height,
          outputFrames: currentLayout.frames,
          requestedEndMs: snapshot.timeline?.endMs,
          outputDurationMs: snapshot.timeline?.outputDurationMs,
          playhead,
        },
      }),
    }).catch((error: unknown) => {
      if (signal.aborted) throw error;
      throw new Error(connectionError);
    });
    const body = await response.json().catch(() => null);
    if (signal.aborted || live.current !== snapshot)
      throw new Error("편집 상태가 변경됐습니다. 다시 요청해 주세요.");
    if (!response.ok) throw new Error(body?.error ?? connectionError);
    const result = suggestionSchema.parse(body);
    if (!result.operations.length && !result.media?.length)
      return { text: result.summary };

    const proposal = await preparePreview(
      snapshot,
      result.operations,
      result.media ?? [],
      "ai",
      endpoint,
      signal,
      onAnalysis,
    );
    return { text: result.summary, proposal };
  }

  async function preparePreview(
    snapshot: Session,
    operations: Suggestion["operations"],
    media: MediaCommand[],
    origin: Preview["origin"],
    endpoint: string,
    signal: AbortSignal,
    onAnalysis: () => void,
    subjectFile?: File,
    onSubjectProgress?: (progress: number) => void,
  ): Promise<Preview> {
    const { clips, overlays, commands } = snapshot;
    const metadata = overlays.map(editMetadata);
    const trim = media.findLast(({ type }) => type === "trim");
    const timeline =
      trim && origin === "manual"
        ? { ...snapshot.timeline, endMs: trim.endMs }
        : snapshot.timeline;
    if (
      trim &&
      origin === "manual" &&
      (trim.endMs ?? 0) > originalEndLimit &&
      trim.endMs !==
        (snapshot.timeline?.endMs ??
          snapshot.commands.findLast(({ type }) => type === "trim")?.endMs ??
          timelineDuration(clips, commands))
    ) {
      throw new Error("원본 영상 종료는 100000ms까지 입력할 수 있습니다.");
    }
    const requestedCommands = updateMediaPlan(
      commands,
      media.map((item) =>
        item === trim && origin === "manual"
          ? { ...item, endMs: undefined }
          : item,
      ),
      clips,
    );
    const sourceDuration = timelineDuration(clips, requestedCommands);
    const effectiveTrim =
      !trim &&
      media.some(({ type }) => type === "join") &&
      timeline?.endMs !== undefined
        ? requestedCommands.findLast(({ type }) => type === "trim")
        : undefined;
    const nextCommands = effectiveTrim
      ? updateMediaPlan(
          requestedCommands,
          [
            {
              ...effectiveTrim,
              endMs: Math.min(timeline!.endMs!, sourceDuration),
            },
          ],
          clips,
        )
      : trim && origin === "manual"
        ? updateMediaPlan(
            requestedCommands,
            [
              {
                ...trim,
                endMs: Math.min(trim.endMs ?? sourceDuration, sourceDuration),
              },
            ],
            clips,
          )
        : requestedCommands;
    const nextDuration = timelineDuration(clips, nextCommands);
    if (
      media.some(
        ({ type, startMs = 0, endMs = nextDuration }) =>
          ["trim", "cut", "speed", "volume"].includes(type) &&
          toFrame(startMs) >= toFrame(endMs),
      )
    ) {
      throw new Error("편집 구간에는 한 프레임 이상이 필요합니다.");
    }
    compileTimeline(clips, nextCommands, fps, timeline);
    const order = clipOrder(nextCommands, clips.length);
    const previousOrder = clipOrder(commands, clips.length);
    const orderChanged = order.join(",") !== previousOrder.join(",");
    if (
      orderChanged &&
      overlays.some((item) => !item.outputTime) &&
      previousOrder.some((index, offset) => order[offset] !== index)
    ) {
      throw new Error(
        "기존 오버레이가 연결된 영상 순서가 바뀝니다. 오버레이 구간을 확인한 뒤 다시 배치하세요.",
      );
    }
    const next = applyOperations(metadata, operations, nextDuration);
    const release = retain(clips);
    try {
      const motionInputs = (items: MediaCommand[]) =>
        JSON.stringify({
          commands: items.filter((item) =>
            ["faceZoom", "plateMask", "captions"].includes(item.type),
          ),
          face: items
            .filter((item) => item.type === "aspect" && item.followFace)
            .map(({ startMs, endMs }) => [startMs, endMs]),
        });
      let motion = snapshot.motion;
      if (
        orderChanged ||
        motionInputs(commands) !== motionInputs(nextCommands)
      ) {
        onAnalysis();
        const { prepareMotion } = await import("./editor/media-analysis");
        motion = await prepareMotion(clips, nextCommands, endpoint, signal);
      }

      const previous = new Map(
        metadata.map((item, index) => [
          item.id,
          { item, render: overlays[index] },
        ]),
      );
      const tracks = new Map<string, EyeTrack>();
      let clipStart = 0;
      const clipRanges = order.map((index) => {
        const clip = clips[index];
        const start = clipStart;
        clipStart += clip.frames;
        return { clip, start, end: clipStart };
      });
      const prepared: RenderOverlay[] = [];
      for (const item of next) {
        signal.throwIfAborted();
        const old = previous.get(item.id);
        if (item.kind === "subject" && item.subjectBackground) {
          const seed = toFrame(item.subjectBackground.seedMs);
          const start = toFrame(item.startMs);
          const end = toFrame(item.endMs);
          const range = clipRanges.find(
            ({ start, end }) => seed >= start && seed < end,
          );
          if (!range || start < seed || end > range.end) {
            throw new Error(
              "인물 선택 프레임과 배경을 바꿀 구간을 같은 클립 안에 지정하세요.",
            );
          }
          const command = operations[0];
          const file =
            (command?.type === "addOverlay" && !old) ||
            (command?.type === "updateOverlay" && command.id === item.id)
              ? subjectFile
              : undefined;
          if (
            old?.render.subjectFrames &&
            orderChanged &&
            (old.render.subjectFrames.clipId !== range.clip.id ||
              old.render.subjectFrames.start !== start - range.start)
          ) {
            throw new Error(
              "인물 배경의 클립 위치가 바뀌었습니다. 인물 레이어를 제거한 뒤 클립 순서를 변경하세요.",
            );
          }
          const unchanged =
            old?.render.subjectFrames?.clipId === range.clip.id &&
            old.item.startMs === item.startMs &&
            old.item.endMs === item.endMs &&
            old.item.subjectBackground?.seedMs ===
              item.subjectBackground.seedMs &&
            old.item.position.x === item.position.x &&
            old.item.position.y === item.position.y;
          const { prepareSubjectFrames, readSubjectImage } =
            await import("./editor/subject-background");
          const subjectImage =
            item.subjectBackground.fill === "image"
              ? file
                ? await readSubjectImage(file)
                : old?.render.subjectImage
              : undefined;
          if (item.subjectBackground.fill === "image" && !subjectImage)
            throw new Error("교체할 배경 이미지를 선택하세요.");
          if (!unchanged) onAnalysis();
          const subjectFrames = unchanged
            ? old.render.subjectFrames
            : await prepareSubjectFrames(
                range.clip,
                {
                  seed: seed - range.start,
                  start: start - range.start,
                  end: end - range.start,
                  point: item.position,
                  onProgress: onSubjectProgress,
                },
                signal,
              );
          prepared.push({ ...item, subjectFrames, subjectImage });
          continue;
        }
        if (item.kind === "patch" && item.backgroundPatch) {
          const reference = toFrame(item.backgroundPatch.referenceMs);
          const range = clipRanges.find(
            ({ start, end }) => reference >= start && reference < end,
          );
          if (
            !range ||
            toFrame(item.startMs) < range.start ||
            toFrame(item.endMs) > range.end
          ) {
            throw new Error(
              "참조 프레임과 배경 교체 구간은 같은 클립에 있어야 합니다.",
            );
          }
          let patchImage =
            !orderChanged &&
            old?.item.backgroundPatch?.referenceMs ===
              item.backgroundPatch.referenceMs
              ? old.render.patchImage
              : undefined;
          if (!patchImage) {
            onAnalysis();
            const { captureBackground } =
              await import("./editor/background-patch");
            patchImage = await captureBackground(
              range.clip,
              reference - range.start,
              signal,
            );
          }
          prepared.push(
            old?.item === item && old.render.patchImage === patchImage
              ? old.render
              : { ...item, patchImage },
          );
          continue;
        }
        if (old?.item === item && (!orderChanged || !followsEyes(item))) {
          prepared.push(old.render);
          continue;
        }
        if (!followsEyes(item)) {
          prepared.push(item);
          continue;
        }

        const start = toFrame(item.startMs);
        const end = Math.min(
          toFrame(item.endMs),
          order.reduce((frames, index) => frames + clips[index].frames, 0),
        );
        const key = start + ":" + end;
        let eyeTrack =
          !orderChanged &&
          old?.item.startMs === item.startMs &&
          old.item.endMs === item.endMs
            ? old.render.eyeTrack
            : tracks.get(key);
        if (!eyeTrack) {
          onAnalysis();
          const { analyzeEyes } = await import("./editor/analyze-eyes");
          const samples: EyeTrack["samples"] = Array.from(
            { length: Math.ceil((end - start) / 2) },
            () => null,
          );
          let offset = 0;
          for (const clipIndex of order) {
            const clip = clips[clipIndex];
            const first =
              start + Math.max(0, Math.ceil((offset - start) / 2)) * 2;
            const last = Math.min(end, offset + clip.frames);
            if (first < last) {
              const track = await analyzeEyes(
                clip,
                first - offset,
                last - offset,
                signal,
                true,
              );
              track.samples.forEach((point, index) => {
                samples[(first - start) / 2 + index] = point;
              });
            }
            offset += clip.frames;
          }
          if (!samples.some(Boolean))
            throw new Error("요청한 구간에서 눈을 찾지 못했습니다.");
          eyeTrack = { step: 2, samples };
          tracks.set(key, eyeTrack);
        }
        let eyeOffset = old?.render.eyeOffset;
        if (origin === "manual" && old && old.item.position !== item.position) {
          eyeOffset = {
            x: (eyeOffset?.x ?? 0) + item.position.x - old.item.position.x,
            y: (eyeOffset?.y ?? 0) + item.position.y - old.item.position.y,
          };
        }
        prepared.push({ ...item, eyeTrack, ...(eyeOffset && { eyeOffset }) });
      }
      signal.throwIfAborted();
      return {
        session: snapshot,
        overlays: prepared,
        commands: nextCommands,
        motion,
        origin,
        timeline,
        hidden: snapshot.hidden,
      };
    } finally {
      release();
    }
  }

  async function manualPreview(
    snapshot: Session,
    operations: Suggestion["operations"],
    media: MediaCommand[],
    subjectFile?: File,
    analysis?: { signal: AbortSignal; progress: (value: number) => void },
    immediate = false,
  ) {
    if (live.current !== snapshot)
      throw new Error("편집 상태가 변경됐습니다. 최신 상태를 불러와 주세요.");
    if (openPreview.current)
      throw new Error("현재 미리보기를 먼저 적용하거나 취소해 주세요.");
    const proposal = await preparePreview(
      snapshot,
      operations,
      media,
      "manual",
      "/api/edits/suggest",
      analysis
        ? AbortSignal.any([sessionAbort.current!.signal, analysis.signal])
        : sessionAbort.current!.signal,
      () => {},
      subjectFile,
      analysis?.progress,
    );
    if (immediate) {
      commitTimelineEdit(proposal);
    } else if (!show(proposal))
      throw new Error(
        "편집 상태 또는 미리보기가 변경됐습니다. 다시 시도해 주세요.",
      );
  }

  function seekTo(target: number, pausePlayback = false) {
    const state = openPreview.current ?? live.current;
    const activeClips = live.current?.clips;
    if (state && activeClips)
      target = Math.max(
        0,
        Math.min(
          target,
          compileTimeline(activeClips, state.commands, fps, state.timeline)
            .frames - 1,
        ),
      );
    if (studio) {
      studio.seek(target);
    } else {
      if (pausePlayback) player.current?.pause();
      player.current?.seekTo(target);
      setFrame(target);
    }
  }

  function show(proposal: Preview) {
    if (live.current !== proposal.session || openPreview.current) return false;
    openPreview.current = proposal;
    const seekPreview = (target: number) => {
      if (studio) seekTo(target, true);
      else previewSeek.current = target;
    };
    setPreview(proposal);
    const { visibleSegments: segments, frames } = compileTimeline(
      proposal.session.clips,
      proposal.commands,
      fps,
      proposal.timeline,
    );
    if (
      proposal.timeline?.outputDurationMs !==
      proposal.session.timeline?.outputDurationMs
    ) {
      seekPreview(
        Math.min(
          studio?.getFrame() ?? player.current?.getCurrentFrame() ?? 0,
          frames - 1,
        ),
      );
      return true;
    }
    const changed =
      proposal.overlays.find(
        (item) => !proposal.session.overlays.includes(item),
      ) ??
      proposal.session.overlays.find(
        (item) => !proposal.overlays.some((next) => next.id === item.id),
      );
    if (changed) {
      const start = toFrame(changed.startMs);
      const center = Math.floor((start + toFrame(changed.endMs) - 1) / 2);
      const track = changed.eyeTrack;
      const firstSample = track?.samples.findIndex(Boolean) ?? -1;
      const trackedFrame =
        track && firstSample >= 0
          ? start + firstSample * track.step
          : undefined;
      seekPreview(
        changed.outputTime
          ? Math.min(frames - 1, start)
          : outputFrameAt(
              segments,
              trackedFrame ??
                (changed.motion.startsWith("scroll") ? center : start),
            ),
      );
    } else {
      const firstEdit = proposal.commands.find(
        (item) => !proposal.session.commands.includes(item),
      );
      seekPreview(outputFrameAt(segments, toFrame(firstEdit?.startMs ?? 0)));
    }
    return true;
  }

  function apply(proposal: Preview) {
    if (openPreview.current === proposal) commitEdit(proposal);
  }

  function commitTimelineEdit(proposal: Preview) {
    if (openPreview.current || !commitEdit(proposal)) {
      throw new Error("편집 상태가 변경됐거나 확인이 필요한 인물 배경 구간이 있습니다.");
    }
    seekTo(player.current?.getCurrentFrame() ?? 0);
  }

  function commitEdit(proposal: Preview) {
    const current = live.current;
    if (current !== proposal.session) return false;
    if (
      unconfirmedSubjectRanges(
        proposal.overlays.filter(({ id }) => !proposal.hidden?.includes(id)),
        compileTimeline(
          current.clips,
          proposal.commands,
          fps,
          proposal.timeline,
        ).visibleSegments,
      ).length
    )
      return false;
    commit({
      ...current,
      ...editState(proposal),
      version: current.version + 1,
      undo: [...current.undo, editState(current)],
      redo: [],
    });
    return true;
  }

  function toggleLayer(id: string) {
    const current = live.current;
    if (!current || openPreview.current) return;
    const hidden = current.hidden ?? [];
    commit({
      ...current,
      version: current.version + 1,
      undo: [...current.undo, editState(current)],
      redo: [],
      hidden: hidden.includes(id)
        ? hidden.filter((entry) => entry !== id)
        : [...hidden, id],
    });
  }

  function previewOutputDuration(snapshot: Session, outputDurationMs?: number) {
    if (live.current !== snapshot || openPreview.current)
      throw new Error("최신 편집 상태를 확인해 주세요.");
    const timeline = { ...snapshot.timeline, outputDurationMs };
    compileTimeline(snapshot.clips, snapshot.commands, fps, timeline);
    show({ ...snapshot, timeline, session: snapshot, origin: "manual" });
  }

  function renameLayer(id: string, value: string) {
    const current = live.current;
    if (!current || openPreview.current || id === current.source.id) return;
    const name = value.trim();
    if (!name || name === current.timeline?.layerNames?.[id]) return;
    const { timeline } = current;
    commit({
      ...current,
      version: current.version + 1,
      timeline: {
        ...timeline,
        layerNames: { ...timeline?.layerNames, [id]: name },
      },
      undo: [...current.undo, editState(current)],
      redo: [],
    });
  }

  async function placeClip(
    snapshot: Session,
    id: string,
    from: number,
    frames: number,
    videoStart?: number,
    effects?: ClipEffects,
    immediate = false,
  ) {
    if (live.current !== snapshot || openPreview.current)
      throw new Error("최신 편집 상태를 확인해 주세요.");
    if (
      !Number.isSafeInteger(from) ||
      from < 0 ||
      !Number.isSafeInteger(frames) ||
      frames <= 0
    ) {
      throw new Error("클립의 배치 위치와 길이를 확인해 주세요.");
    }
    const index = snapshot.clips.findIndex((clip) => clip.id === id);
    const timeline: TimelineOptions = { ...snapshot.timeline };
    if (effects) {
      timeline.clipEffects = { ...timeline.clipEffects, [id]: effects };
    }
    let media: MediaCommand[] = [];
    if (index < 0) {
      timeline.images = [
        ...(timeline.images ?? []).filter((item) => item.id !== id),
        { id, from, frames },
      ];
    } else if (id !== snapshot.source.id || !effects) {
      const previous = compileTimeline(
        snapshot.clips,
        snapshot.commands,
        fps,
        snapshot.timeline,
      );
      if (videoStart !== undefined) {
        const end = videoStart + frames;
        if (
          !Number.isSafeInteger(videoStart) ||
          videoStart < 0 ||
          end > (previous.videoFrames[id] ?? 0)
        ) {
          throw new Error("동영상의 구간을 확인해 주세요.");
        }
        timeline.videoWindows = {
          ...timeline.videoWindows,
          [id]: { start: videoStart, end },
        };
      }
      const order = [
        ...new Set([
          ...clipOrder(snapshot.commands, snapshot.clips.length),
          index,
        ]),
      ];
      const first = (clip: number) =>
        clip === index
          ? from
          : (previous.segments.find((item) => item.clip === clip)?.from ??
            Infinity);
      order.sort((a, b) => first(a) - first(b));
      const positions: Record<string, number> = {};
      for (const item of previous.segments) {
        const clipId = snapshot.clips[item.clip].id;
        positions[clipId] ??= item.from;
      }
      timeline.positions = { ...timeline.positions, ...positions, [id]: from };
      if (order.length > 1)
        media = [
          {
            ...snapshot.commands.findLast((item) => item.type === "join"),
            type: "join",
            order,
          },
        ];
    }
    const basis = { ...snapshot, timeline };
    const signal = sessionAbort.current!.signal;
    const proposal = await preparePreview(
      basis,
      [],
      media,
      "manual",
      "/api/edits/suggest",
      signal,
      () => {},
    );
    const candidate = { ...proposal, session: snapshot };
    if (immediate) {
      commitTimelineEdit(candidate);
      return;
    }
    if (!show(candidate))
      throw new Error("편집 상태가 변경됐습니다.");
    if (!studio) previewSeek.current = from;
  }

  function stepHistory(direction: "undo" | "redo") {
    const current = live.current;
    const target = current?.[direction].at(-1);
    if (!current || !target) return;
    const opposite = direction === "undo" ? "redo" : "undo";
    commit({
      ...current,
      ...target,
      version: current.version + 1,
      [direction]: current[direction].slice(0, -1),
      [opposite]: [...current[opposite], editState(current)],
    });
  }

  function previewRemoveClip(snapshot: Session, id: string) {
    if (live.current !== snapshot || openPreview.current)
      throw new Error("최신 편집 상태를 확인해 주세요.");
    if (![...snapshot.clips, ...snapshot.images].some((clip) => clip.id === id))
      return;
    const timeline = {
      ...snapshot.timeline,
      removedClipIds: [...new Set([...(snapshot.timeline?.removedClipIds ?? []), id])],
    };
    const currentFrame = player.current?.getCurrentFrame() ?? 0;
    if (show({ ...snapshot, timeline, session: snapshot, origin: "manual" })) {
      previewSeek.current = currentFrame;
    }
  }

  async function download() {
    const snapshot = live.current;
    if (!snapshot || rendering.current) return;
    const { clips, overlays, commands, motion } = snapshot;
    const controller = new AbortController();
    const release = retain([...clips, ...snapshot.images]);
    rendering.current = controller;
    setNotice("");
    setProgress(0);
    try {
      await exportVideo(
        clips,
        {
          clips: clips.map((clip) => ({
            id: clip.id,
            src: clip.src,
            durationMs: clip.durationMs,
            frames: clip.frames,
            width: clip.width,
            height: clip.height,
          })),
          overlays,
          commands,
          motion,
          timeline: snapshot.timeline,
          hidden: snapshot.hidden,
          images: snapshot.images,
        },
        controller.signal,
        setProgress,
      );
      setNotice("편집본을 다운로드했습니다.");
    } catch (error) {
      setNotice(
        controller.signal.aborted
          ? "내보내기를 취소했습니다."
          : error instanceof Error
            ? error.message
            : "내보내기에 실패했습니다.",
      );
    } finally {
      rendering.current = null;
      release();
      setProgress(undefined);
    }
  }

  const edit = preview ?? session;
  const visible = edit?.overlays ?? [];
  const currentGesture =
    !preview && gesture?.session === session ? gesture : undefined;
  const workingOverlays = currentGesture
    ? visible.map((item) => {
        if (item.id !== currentGesture.id) return item;
        const changes = currentGesture.changes;
        const position = changes.position;
        const eyeOffset =
          position && followsEyes(item)
            ? {
                x: (item.eyeOffset?.x ?? 0) + position.x - item.position.x,
                y: (item.eyeOffset?.y ?? 0) + position.y - item.position.y,
              }
            : item.eyeOffset;
        return { ...item, ...changes, eyeOffset };
      })
    : visible;
  const clipGesture = currentGesture && session &&
    (session.images.some(({ id }) => id === currentGesture.id) ||
      session.clips.some(({ id }) => id === currentGesture.id))
    ? currentGesture
    : undefined;
  const workingTimeline = clipGesture ? {
    ...edit?.timeline,
    clipEffects: {
      ...edit?.timeline?.clipEffects,
      [clipGesture.id]: {
        position: { x: 0.5, y: 0.5 },
        motion: "still" as const,
        ...edit?.timeline?.clipEffects?.[clipGesture.id],
        ...clipGesture.changes,
      },
    },
  } : edit?.timeline;
  const project: TimelineVideoProps = {
    clips: (clips ?? []).map(
      ({ id, src, durationMs, frames, width, height }) => ({
        id,
        src,
        durationMs,
        frames,
        width,
        height,
      }),
    ),
    timeline: workingTimeline,
    hidden: edit?.hidden,
    images: session?.images,
    overlays: workingOverlays,
    commands: commands ?? [],
    motion: edit?.motion ?? { centers: [], masks: [], captions: [] },
  };
  const unconfirmed = useMemo(
    () =>
      unconfirmedSubjectRanges(
        preview?.overlays.filter(({ id }) => !preview.hidden?.includes(id)) ??
          [],
        layout?.visibleSegments ?? [],
      ),
    [preview, layout],
  );
  const editControls = (
    <>
      <h2>
        {preview
          ? preview.origin === "manual"
            ? "수동 편집 미리보기"
            : "AI 제안 미리보기"
          : studio || !session
            ? "적용된 오버레이"
            : "편집본 저장"}
      </h2>
      {(studio || !session) &&
        (visible.length ? (
          <ol>
            {visible.map((item) => (
              <li key={item.id}>
                <button
                  onClick={() =>
                    seekTo(
                      layout
                        ? outputFrameAt(layout.segments, toFrame(item.startMs))
                        : 0,
                    )
                  }
                >
                  <strong>{item.content}</strong>
                  <small>
                    {seconds(item.startMs)} – {seconds(item.endMs)}
                  </small>
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p>표시할 오버레이가 없습니다.</p>
        ))}
      {commands && commands.length > 0 && (
        <p>
          동영상 편집 {commands.length}개 · {layout?.width}×{layout?.height} ·{" "}
          {seconds(((layout?.frames ?? 0) * 1000) / fps)}
        </p>
      )}
      {unconfirmed.length > 0 && (
        <div>
          <p role="status">
            인물을 확인하지 못한 구간이 있습니다. 미리보기를 취소한 뒤 적용
            범위를 조정하거나 인물을 다시 선택하세요.
          </p>
          {unconfirmed.map(({ from, end }) => (
            <button type="button" key={from} onClick={() => seekTo(from, true)}>
              {seconds((from * 1000) / fps)}–{seconds((end * 1000) / fps)} 확인
            </button>
          ))}
        </div>
      )}
      {preview && <p>MP4에 이 미리보기를 포함하려면 먼저 적용하세요.</p>}
      {preview && (
        <div className="actions">
          <button
            disabled={unconfirmed.length > 0}
            onClick={() => apply(preview)}
          >
            적용
          </button>
          <button onClick={cancelPreview}>취소</button>
        </div>
      )}
      <div className="actions">
        <button
          type="button"
          aria-label="이전"
          title="이전"
          disabled={!session?.undo.length}
          onClick={() => stepHistory("undo")}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M9 14 4 9l5-5M4 9h11a5 5 0 1 1 0 10h-3" />
          </svg>
        </button>
        <button
          type="button"
          aria-label="다음"
          title="다음"
          disabled={!session?.redo.length}
          onClick={() => stepHistory("redo")}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="m15 14 5-5-5-5m5 5H9a5 5 0 1 0 0 10h3" />
          </svg>
        </button>
        <button
          disabled={!source || progress !== undefined}
          onClick={() => void download()}
        >
          MP4 다운로드
        </button>
      </div>
      {progress !== undefined && (
        <div className="actions">
          <progress aria-label="내보내기 진행률" value={progress} max={1} />
          <button onClick={() => rendering.current?.abort()}>
            내보내기 취소
          </button>
        </div>
      )}
    </>
  );
  const clipPicker = source && (
    <label className="file-button">
      클립 추가
      <input
        type="file"
        multiple
        accept="video/*,.mp4,.mov,.webm,image/jpeg,image/png,image/gif,image/webp"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          if (files.length) void select(files, true);
          event.currentTarget.value = "";
        }}
      />
    </label>
  );
  const controls = (
    <>
      <header className="editor-header">
        {!studio && <h1>동영상 AI 편집</h1>}
        {!studio && <ThemeControl />}
        <label className="file-button">
          영상 선택
          <input
            type="file"
            multiple
            accept="video/*,.mp4,.mov,.webm"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              if (files.length) void select(files);
              event.currentTarget.value = "";
            }}
          />
        </label>
        {studio && clipPicker}
      </header>
      {studio && clips?.length && (
        <ol className="editor-clips">
          {clips.map((clip) => (
            <li key={clip.id}>{clip.file.name}</li>
          ))}
        </ol>
      )}
      {loading && <p role="status">영상을 확인하는 중입니다.</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="editor-layout">
        {!studio && (
          <section
            ref={setStageHost}
            className="stage"
            aria-label="영상 미리보기"
          >
            {source && layout && session ? (
              <>
                <div className="media-info">
                  <span title={source.file.name}>{source.file.name}</span>
                </div>
                <div className="stage-player" ref={setCanvasHost}>
                  <Player
                    key={source.id}
                    ref={player}
                    component={TimelineVideo}
                    inputProps={project}
                    durationInFrames={layout.frames}
                    compositionWidth={layout.width}
                    compositionHeight={layout.height}
                    fps={fps}
                    controls={false}
                    clickToPlay={false}
                    style={{ width: "100%", height: "100%" }}
                  />
                </div>
                <PlaybackControls
                  key={source.id}
                  player={player}
                  stage={stageHost}
                />
              </>
            ) : (
              <p>편집할 영상 파일을 선택하세요.</p>
            )}
          </section>
        )}
        {!studio && session && layout && (
          <WebEditor
            key={
              session.source.id +
              ":" +
              (subjectRequest?.source === session.source.id
                ? subjectRequest.count
                : 0)
            }
            toggleLayer={toggleLayer}
            clipPicker={clipPicker}
            placeClip={placeClip}
            previewRemoveClip={previewRemoveClip}
            renameLayer={renameLayer}
            previewOutputDuration={previewOutputDuration}
            beginSubject={
              subjectRequest?.source === session.source.id
                ? subjectRequest
                : undefined
            }
            session={session}
            preview={preview}
            layout={layout}
            frame={frame}
            seek={(target) => seekTo(target, true)}
            request={manualPreview}
            footer={editControls}
            canvasHost={canvasHost}
            pause={() => player.current?.pause()}
            gesture={currentGesture}
            setGesture={(next) =>
              setGesture(next ? { ...next, session } : undefined)
            }
            seekOverlay={(startMs) =>
              seekTo(
                outputFrameAt(layout.visibleSegments, toFrame(startMs)),
                true,
              )
            }
          />
        )}
        {studio && <aside className="edits">{editControls}</aside>}
      </div>
    </>
  );

  const sourceDuration = session
    ? timelineDuration(session.clips, session.commands)
    : 0;
  const currentMediaEnd = Math.min(
    sourceDuration,
    session?.commands.findLast(({ type }) => type === "trim")?.endMs ??
      sourceDuration,
  );
  const chat = (
    <Chat
      duration={sourceDuration}
      defaultEnd={currentMediaEnd}
      key={chatKey}
      ready={Boolean(source)}
      videoKey={source && chatVideoKey(source.file)}
      suggest={suggest}
      show={show}
      apply={apply}
      cancel={cancelPreview}
      session={session}
      preview={preview}
      studio={Boolean(studio)}
    />
  );

  return studio ? (
    <>
      <studio.Canvas source={source} project={project} />
      {createPortal(<StudioPanel>{controls}</StudioPanel>, document.body)}
      {chat}
    </>
  ) : (
    <main className={session ? "editor editor-workspace" : "editor"}>
      {controls}
      {chat}
    </main>
  );
}
