import {
  Fragment,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { Preview } from "../App";
import {
  clipEffectsSchema,
  defaultSubjectBlur,
  fps,
  maxSubjectBlur,
  overlaySchema,
  toFrame,
  type EditRange,
  type ClipEffects,
  type EmojiPart,
  type OverlayData,
  type Suggestion,
} from "./edits";
import { CanvasLayerHandles, type LayerGesture } from "./CanvasLayerHandles";
import { LayerTrack } from "./LayerTrack";
import { ColoredEmoji, EmojiSequence } from "./ColoredEmoji";
import { EmojiPacks } from "./EmojiPacks";
import {
  emojiChoices,
  arrowChoices,
  canColorEmoji,
  numberChoices,
  shapeChoices,
} from "./emoji-symbols";
import { followsEyes } from "./eye-track";
import type { Source } from "./media";
import {
  compileTimeline,
  mediaCommand,
  originalEndLimit,
  outputDurationLimit,
  timelineDuration,
  type MediaCommand,
} from "./timeline";

type Session = Preview["session"];
type Operations = Suggestion["operations"];
type RequestPreview = (
  session: Session,
  operations: Operations,
  media: MediaCommand[],
  subjectFile?: File,
  analysis?: { signal: AbortSignal; progress: (value: number) => void },
  immediate?: boolean,
) => Promise<void>;
const seconds = (frames: number) => (frames / fps).toFixed(2) + "초";
const tools = {
  trim: "구간 유지",
  cut: "구간 제거",
  speed: "속도",
  volume: "음량",
  aspect: "화면 비율",
} as const;
type Tool = keyof typeof tools;
const layerNames = {
  text: "텍스트",
  emoji: "이모티콘",
  patch: "배경 교체",
  subject: "인물 배경",
};
const emojiTabs = ["일반", "화살표", "숫자", "도형", "+"] as const;
const customEmojiTab = emojiTabs.length - 1;
const customEmojiKey = "hams-remotion.custom-emoji.v1";
let customEmojiCache: string[] = [];

function loadCustomEmoji(): string[] {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(customEmojiKey) ?? "null",
    );
    if (Array.isArray(saved))
      return saved.filter(
        (entry): entry is string =>
          typeof entry === "string" &&
          entry.length > 0 &&
          entry.length <= 40 &&
          !canColorEmoji(entry),
      );
  } catch {
    // Keep the in-memory list when browser storage is unavailable.
  }
  return customEmojiCache;
}
const effectFields = [
  ["scaleX", "가로 배율", 0.05, undefined],
  ["scaleY", "세로 배율", 0.05, undefined],
  ["startScale", "시작 크기 배율", 0.05, 8],
  ["middleScale", "중간 크기 배율", 0.05, 8],
  ["endScale", "끝 크기 배율", 0.05, 8],
  ["startRotation", "시작 회전 각도", -3600, 3600],
  ["endRotation", "끝 회전 각도", -3600, 3600],
  ["startOpacity", "시작 불투명도", 0, 1],
  ["endOpacity", "끝 불투명도", 0, 1],
] as const;
const motions = {
  still: "기본",
  scrollLeft: "왼쪽으로 이동",
  scrollRight: "오른쪽으로 이동",
  sparkle: "반짝임",
};
const curves = {
  linear: "일정",
  easeIn: "천천히 시작",
  easeOut: "천천히 끝",
  easeInOut: "천천히 시작하고 끝",
};
const optionalNumber = (data: FormData, key: string) => {
  const value = data.get(key);
  return value === "" || value === null ? undefined : Number(value);
};

function WebTimeline({
  clips,
  layout,
  frame,
  seek,
  layers,
  addLayers,
  selectDuration,
  durationSelected,
}: {
  clips: Source[];
  layout: ReturnType<typeof compileTimeline>;
  frame: number;
  seek: (frame: number) => void;
  layers: ReactNode;
  addLayers: ReactNode;
  selectDuration: () => void;
  durationSelected: boolean;
}) {
  const id = useId();
  const current = Math.min(frame, layout.frames - 1);
  const included = new Set(
    layout.visibleSegments.map((segment) => segment.clip),
  );
  return (
    <section className="web-timeline" aria-label="출력 타임라인">
      <div className="web-timeline-heading">
        <label htmlFor={id}>출력 타임라인</label>
        <span>
          {seconds(current)} / {seconds(layout.frames)}
        </span>
        <div className="web-add-layers">{addLayers}</div>
        <details className="web-clip-list">
          <summary>클립 {clips.length}개</summary>
          <ol className="editor-clips" aria-label="프로젝트 클립">
            {clips.map((clip, index) => (
              <li key={clip.id}>
                {clip.file.name} ·{" "}
                {included.has(index) ? "출력에 포함" : "사용 가능"}
              </li>
            ))}
          </ol>
        </details>
      </div>
      <div className="web-time-ruler">
        <button
          type="button"
          aria-pressed={durationSelected}
          onClick={selectDuration}
        >
          레이어
        </button>
        <div>
          <input
            id={id}
            type="range"
            min={0}
            max={layout.frames - 1}
            step={1}
            value={current}
            aria-valuetext={seconds(current)}
            onChange={(event) => seek(event.currentTarget.valueAsNumber)}
          />
          <div className="web-time-labels" aria-hidden="true">
            {Array.from({ length: 5 }, (_, index) => (
              <span key={index}>{seconds((layout.frames * index) / 4)}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="web-tracks">
        <ol className="web-layers" aria-label="레이어">
          {layers}
        </ol>
        <div className="web-playhead" aria-hidden="true">
          <span style={{ left: (current / layout.frames) * 100 + "%" }} />
        </div>
      </div>
    </section>
  );
}

export function WebEditor({
  session,
  preview,
  request,
  seekOverlay,
  layout,
  frame,
  seek,
  footer,
  canvasHost,
  pause,
  gesture,
  setGesture,
  beginSubject,
  toggleLayer,
  clipPicker,
  placeClip,
  previewRemoveClip,
  renameLayer,
  previewOutputDuration,
}: {
  session: Session;
  preview?: Preview;
  request: RequestPreview;
  seekOverlay: (startMs: number) => void;
  layout: ReturnType<typeof compileTimeline>;
  frame: number;
  seek: (frame: number) => void;
  footer: ReactNode;
  canvasHost: HTMLDivElement | null;
  pause: () => void;
  gesture?: LayerGesture;
  setGesture: (gesture?: LayerGesture) => void;
  beginSubject?: { range: EditRange; frame: number };
  toggleLayer: (id: string) => void;
  clipPicker: ReactNode;
  placeClip: (
    session: Session,
    id: string,
    from: number,
    frames: number,
    videoStart?: number,
    effects?: ClipEffects,
    immediate?: boolean,
  ) => Promise<void>;
  renameLayer: (id: string, name: string) => void;
  previewRemoveClip: (session: Session, id: string) => void;
  previewOutputDuration: (session: Session, duration?: number) => void;
}) {
  const [tool, setTool] = useState<Tool>("trim");
  const [durationSelected, setDurationSelected] = useState(false);
  const [overlayId, setOverlayId] = useState(beginSubject ? "" : "video");
  const [videoTrim, setVideoTrim] =
    useState<Partial<Pick<OverlayData, "startMs" | "endMs">>>();
  const [newKind, setNewKind] = useState<OverlayData["kind"]>(
    beginSubject ? "subject" : "text",
  );
  const [picking, setPicking] = useState(Boolean(beginSubject));
  const [subjectClipId, setSubjectClipId] = useState<string>();
  const [selectedClip, setSelectedClip] = useState<string>();
  const [contextMenu, setContextMenu] = useState<{
    id: string;
    x: number;
    y: number;
    host: HTMLElement;
    fixed?: boolean;
  }>();
  const [subjectPick, setSubjectPick] = useState<{
    x: number;
    y: number;
    seedMs: number;
  }>();
  const [kindChange, setKindChange] = useState<{
    version: number;
    kind: "text" | "emoji";
  }>();
  const [emojiDraft, setEmojiDraft] = useState<EmojiPart[]>();
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [base, setBase] = useState<Session>();
  const [reset, setReset] = useState(0);
  const [pending, setPending] = useState(false);
  const analysis = useRef<AbortController>(null);
  const [analysisProgress, setAnalysisProgress] = useState<number>();
  const [error, setError] = useState("");
  const formId = useId();
  const busy = useRef(false);
  const syncedFields = useRef<{
    reset: number;
    values: Record<string, number | undefined>;
  }>(undefined);
  const draft = base ?? session;
  const duration = timelineDuration(draft.clips, draft.commands);
  const overlay = draft.overlays.find(({ id }) => id === overlayId);
  const kind =
    kindChange?.version === draft.version
      ? kindChange.kind
      : (overlay?.kind ?? newKind);
  const emojis =
    emojiDraft ??
    (overlay?.kind === "emoji"
      ? (overlay.emojiParts ?? [
          { value: overlay.content, color: overlay.color },
        ])
      : []);
  const emoji = emojis.map(({ value }) => value).join("");
  const isPatch = kind === "patch";
  const isSubject = kind === "subject";
  const outputTime =
    (kind === "text" || kind === "emoji") &&
    (overlay ? Boolean(overlay.outputTime) : true);
  const outputDuration = Math.floor((layout.frames * 1000) / fps);
  const subjectSeedMs =
    subjectPick?.seedMs ?? overlay?.subjectBackground?.seedMs;
  const videoSelected = overlayId === "video" || (overlayId !== "" && !overlay);
  // Renaming a layer only changes its label. Keep any open time or effect fields editable.
  const stale =
    draft !== session &&
    (draft.clips !== session.clips ||
      draft.images !== session.images ||
      draft.overlays !== session.overlays ||
      draft.commands !== session.commands ||
      draft.timeline?.endMs !== session.timeline?.endMs ||
      draft.timeline?.outputDurationMs !== session.timeline?.outputDurationMs ||
      draft.timeline?.positions !== session.timeline?.positions ||
      draft.timeline?.images !== session.timeline?.images ||
      draft.timeline?.clipEffects !== session.timeline?.clipEffects ||
      draft.timeline?.removedClipIds !== session.timeline?.removedClipIds ||
      draft.timeline?.appendedVideoIds !== session.timeline?.appendedVideoIds ||
      draft.timeline?.videoWindows !== session.timeline?.videoWindows);
  const appliedTrim = draft.commands.findLast(({ type }) => type === "trim");
  const videoRange = {
    content: "원본 영상",
    startMs: appliedTrim?.startMs ?? 0,
    endMs: draft.timeline?.endMs ?? appliedTrim?.endMs ?? duration,
  };
  const trackLayout = { ...layout, segments: layout.visibleSegments };
  const shownVideoSegments = layout.visibleSegments.filter(
    ({ clip }) => !session.hidden?.includes(session.clips[clip].id),
  );
  const subjectClips = [
    ...new Set(shownVideoSegments.map(({ clip }) => clip)),
  ].map((clip) => session.clips[clip]);
  const currentSegment = shownVideoSegments.find(
    (item) => frame >= item.from && frame < item.from + item.frames,
  );
  const suggestedSegment = shownVideoSegments.find(
    (item) =>
      beginSubject &&
      beginSubject.frame >= item.from &&
      beginSubject.frame < item.from + item.frames,
  );
  const activeSubjectClip =
    subjectClipId ??
    overlay?.subjectFrames?.clipId ??
    (suggestedSegment ? session.clips[suggestedSegment.clip].id : undefined) ??
    (currentSegment
      ? session.clips[currentSegment.clip].id
      : subjectClips[0]?.id);

  function startSubjectPick(id?: string) {
    const target = shownVideoSegments.filter(
      ({ clip }) => session.clips[clip].id === id,
    );
    const atPlayhead = target.find(
      (item) => frame >= item.from && frame < item.from + item.frames,
    );
    const segment = atPlayhead ?? target[0];
    if (!segment) {
      setError("출력 범위에 인물을 선택할 영상이 없습니다.");
      return;
    }
    setSubjectClipId(id);
    setError("");
    setPicking(true);
    seek(atPlayhead ? frame : segment.from);
  }

  useLayoutEffect(() => {
    const changes: Partial<OverlayData> | undefined =
      gesture && (gesture.id === overlayId || gesture.id === selectedClip)
        ? gesture.changes
        : videoSelected && tool === "trim"
          ? videoTrim
          : undefined;
    if (!changes) {
      syncedFields.current = undefined;
      return;
    }
    const form = document.getElementById(formId);
    if (!(form instanceof HTMLFormElement)) return;
    const {
      startMs,
      endMs,
      position,
      endPosition,
      size,
      scaleX,
      scaleY,
      startRotation,
      endRotation,
    } = changes;
    const fields = {
      start: startMs,
      end: endMs,
      x: position?.x,
      y: position?.y,
      endX: endPosition?.x,
      endY: endPosition?.y,
      size,
      scaleX,
      scaleY,
      startRotation,
      endRotation,
    };
    const previous =
      syncedFields.current?.reset === reset
        ? syncedFields.current.values
        : undefined;
    for (const [name, value] of Object.entries(fields)) {
      if (value === undefined || previous?.[name] === value) continue;
      const input = form.elements.namedItem(name);
      if (input instanceof HTMLInputElement) input.value = String(value);
    }
    syncedFields.current = { reset, values: fields };
  }, [gesture, formId, overlayId, selectedClip, videoSelected, videoTrim, tool, reset]);

  function markDirty() {
    setBase(base ?? session);
    setError("");
  }

  function selectLayer(id: string, type: OverlayData["kind"] = "text") {
    setDurationSelected(false);
    if (id !== "" && id === overlayId) return;
    setGesture(undefined);
    setVideoTrim(undefined);
    setOverlayId(id);
    setNewKind(type);
    setPicking(false);
    setSubjectClipId(undefined);
    setSubjectPick(undefined);
    setKindChange(undefined);
    setEmojiDraft(undefined);
    setEmojiPickerOpen(false);
    setReset((value) => value + 1);
    setError("");
  }

  async function submit(
    build: () => {
      operations?: Operations;
      media?: MediaCommand[];
      subjectFile?: File;
    },
    immediate = false,
  ) {
    if (busy.current || stale || preview) return;
    busy.current = true;
    setPending(true);
    setAnalysisProgress(undefined);
    const controller = new AbortController();
    analysis.current = controller;
    setError("");
    try {
      const { operations = [], media = [], subjectFile } = build();
      await request(session, operations, media, subjectFile, {
        signal: controller.signal,
        progress: setAnalysisProgress,
      }, immediate);
      setBase(undefined);
      setVideoTrim(undefined);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "미리보기를 열 수 없습니다.",
      );
    } finally {
      busy.current = false;
      analysis.current = null;
      setPending(false);
    }
  }

  function submitMedia(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void submit(() => {
      const command =
        tool === "aspect"
          ? {
              ...draft.commands.findLast(({ type }) => type === "aspect"),
              type: tool,
              aspect: data.get("aspect"),
            }
          : {
              type: tool,
              startMs: Number(data.get("start")),
              endMs: Number(data.get("end")),
              ...(tool === "speed" || tool === "volume"
                ? { value: Number(data.get("value")) }
                : {}),
            };
      return { media: [mediaCommand.parse(command)] };
    });
  }

  function submitOverlay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (kind === "emoji" && !emoji) {
      setError("이모티콘을 선택해 주세요.");
      return;
    }
    void submit(() => {
      const endX = optionalNumber(data, "endX");
      const endY = optionalNumber(data, "endY");
      if ((endX === undefined) !== (endY === undefined))
        throw new Error("끝 위치의 가로와 세로를 함께 입력하세요.");
      const effects =
        isPatch || isSubject
          ? {}
          : {
              ...Object.fromEntries(
                effectFields.map(([field]) => [
                  field,
                  optionalNumber(data, field),
                ]),
              ),
              easing: data.get("easing") || undefined,
              ...(kind === "text" && {
                textFill: data.get("textFill") || undefined,
              }),
              endPosition:
                endX !== undefined && endY !== undefined
                  ? { x: endX, y: endY }
                  : undefined,
            };
      const chosen =
        subjectPick ??
        (overlay?.subjectBackground && {
          ...overlay.position,
          seedMs: overlay.subjectBackground.seedMs,
        });
      if (isSubject && picking)
        throw new Error("선택한 동영상에서 남길 인물을 클릭하세요.");
      if (isSubject && !chosen)
        throw new Error("동영상에서 남길 인물을 선택하세요.");
      const subjectBackground =
        isSubject && chosen
          ? {
              seedMs: chosen.seedMs,
              fill: data.get("subjectFill"),
              color: data.get("subjectColor"),
              blurRadius: Number(data.get("subjectBlur")),
            }
          : undefined;
      const upload = data.get("subjectImage");
      const subjectFile =
        subjectBackground?.fill === "image" &&
        upload instanceof File &&
        upload.size > 0
          ? upload
          : undefined;
      const common = {
        kind,
        content: data.get("content"),
        motion: isPatch || isSubject ? "still" : data.get("motion"),
        ...(outputTime && { outputTime: true }),
        ...(kind === "emoji" && emojiDraft && { emojiParts: emojiDraft }),
        startMs: Number(data.get("start")),
        endMs: Number(data.get("end")),
        position:
          isSubject && chosen
            ? { x: chosen.x, y: chosen.y }
            : { x: Number(data.get("x")), y: Number(data.get("y")) },
        size:
          isPatch || isSubject
            ? (overlay?.size ?? 48)
            : Number(data.get("size")),
        ...effects,
      };
      const next = overlaySchema.parse({
        ...common,
        ...(subjectBackground && { subjectBackground }),
        ...(isPatch && {
          backgroundPatch: {
            referenceMs: Number(data.get("reference")),
            right: Number(data.get("right")),
            bottom: Number(data.get("bottom")),
            mode: data.get("patchMode"),
          },
        }),
      });
      if (!overlay)
        return {
          operations: [{ type: "addOverlay", overlay: next }],
          subjectFile,
        };
      const changes = Object.fromEntries(
        Object.keys(next)
          .filter(
            (key) =>
              JSON.stringify(next[key as keyof typeof next]) !==
              JSON.stringify(overlay[key as keyof typeof next]),
          )
          .map((key) => [key, next[key as keyof typeof next]]),
      );
      if (!Object.keys(changes).length && !subjectFile)
        throw new Error("변경할 오버레이 속성을 입력해 주세요.");
      return {
        operations: [{ type: "updateOverlay", id: overlay.id, changes }],
        subjectFile,
      };
    });
  }

  const disabled = Boolean(preview) || pending || stale;
  function openLayerMenu(event: MouseEvent<HTMLLIElement>, id: string) {
    if (disabled) return;
    event.preventDefault();
    setContextMenu({
      id,
      x: event.clientX,
      y: event.clientY,
      host: event.currentTarget,
      fixed: true,
    });
  }
  function updateGesture(next?: LayerGesture) {
    if (!disabled && next) markDirty();
    setGesture(next);
  }

  function selectOverlay(item: Session["overlays"][number]) {
    selectLayer(item.id, item.kind);
    if (item.outputTime) seek(toFrame(item.startMs));
    else seekOverlay(item.startMs);
  }

  const activeEdit = preview ?? session;
  const [renaming, setRenaming] = useState<string>();
  const resize = useRef<{ pointer: number; initialFrame: number }>(undefined);
  const removedClips = activeEdit.timeline?.removedClipIds ?? [];
  const selectedAsset = [...session.clips, ...session.images].find(
    ({ id }) => id === selectedClip && !removedClips.includes(id),
  );
  const originalSelected = selectedAsset?.id === session.source.id;
  function clearCanvasSelection() {
    setContextMenu(undefined);
    if (!selectedAsset && !overlay) return;
    setSelectedClip(undefined);
    selectLayer("video");
    setGesture(undefined);
  }
  function removeCanvasLayer(id: string) {
    setContextMenu(undefined);
    if (session.overlays.some((item) => item.id === id)) {
      void submit(() => ({ operations: [{ type: "removeOverlay", id }] }));
      return;
    }
    try {
      previewRemoveClip(session, id);
      clearCanvasSelection();
      setBase(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "레이어를 삭제할 수 없습니다.");
    }
  }
  function spansFor(id: string) {
    const image = activeEdit.timeline?.images?.find((item) => item.id === id);
    return image
      ? [image]
      : layout.segments.filter(({ clip }) => session.clips[clip].id === id);
  }
  async function place(
    id: string,
    from: number,
    frames: number,
    videoStart?: number,
    form?: HTMLFormElement,
    immediate = false,
  ) {
    if (disabled) return;
    if (immediate) setPending(true);
    setError("");
    try {
      const data = form && new FormData(form);
      const effects = data && readClipEffects(data);
      await placeClip(session, id, from, frames, videoStart, effects, immediate);
      setBase(undefined);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "클립을 배치할 수 없습니다.",
      );
    } finally {
      if (immediate) setPending(false);
    }
  }
  function beginClipDrag(event: DragEvent<HTMLButtonElement>, id: string, from?: number) {
    event.dataTransfer.setData("text/plain", id);
    const bounds = event.currentTarget.closest(".web-layer-track")?.getBoundingClientRect();
    const offset = from !== undefined && bounds?.width
      ? Math.round(((event.clientX - bounds.left) / bounds.width) * layout.frames) - from
      : 0;
    event.dataTransfer.setData("application/x-hams-clip-offset", String(offset));
  }

  function dropClip(
    event: DragEvent<HTMLElement>, id: string, length: number, from?: number,
  ) {
    if (disabled || event.dataTransfer.getData("text/plain") !== id) return;
    event.preventDefault();
    const bounds = event.currentTarget.closest(".web-layer-track")?.getBoundingClientRect();
    const offset = Number(event.dataTransfer.getData("application/x-hams-clip-offset"));
    if (!bounds?.width) return;
    const target = Math.max(0,
      Math.round(((event.clientX - bounds.left) / bounds.width) * layout.frames) -
      (Number.isSafeInteger(offset) ? offset : 0),
    );
    if (target !== from) void place(id, target, length, undefined, undefined, true);
  }

  function layerName(
    id: string,
    fallback: string,
    selected: boolean,
    choose: () => void,
    status = "",
  ) {
    const name = activeEdit.timeline?.layerNames?.[id] ?? fallback;
    if (renaming === id && !disabled)
      return (
        <input
          type="text"
          aria-label="레이어 이름"
          defaultValue={name}
          maxLength={200}
          ref={(field) => {
            if (field && document.activeElement !== field) {
              field.focus();
              field.select();
            }
          }}
          onBlur={(event) => {
            const next = event.currentTarget.value.trim();
            if (next !== name) renameLayer(id, next);
            setRenaming(undefined);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              event.currentTarget.value = name;
              event.currentTarget.blur();
            }
          }}
        />
      );
    return (
      <button
        type="button"
        aria-pressed={selected}
        disabled={disabled}
        onClick={choose}
        onDoubleClick={() => setRenaming(id)}
        onKeyDown={(event) => {
          if (event.key === "F2") {
            event.preventDefault();
            setRenaming(id);
          }
        }}
      >
        {name}
        {status}
      </button>
    );
  }

  function resizeHandles(
    id: string,
    label: string,
    from: number,
    end: number,
    video: boolean,
  ) {
    const start = video
      ? (activeEdit.timeline?.videoWindows?.[id]?.start ?? 0)
      : 0;
    const limit = video
      ? from + (layout.videoFrames[id] ?? 0) - start
      : Infinity;
    const resizeTo = (edge: "start" | "end", target: number) => {
      if (edge === "start") {
        const next = Math.min(
          end - 1,
          Math.max(video ? Math.max(0, from - start) : 0, target),
        );
        if (next !== from)
          void place(
            id,
            next,
            end - next,
            video ? start + next - from : undefined,
            undefined,
            true,
          );
      } else {
        const next = Math.max(from + 1, Math.min(limit, target));
        if (next !== end)
          void place(id, from, next - from, video ? start : undefined, undefined, true);
      }
    };
    return (["start", "end"] as const).map((edge) => {
      const at = edge === "start" ? from : Math.min(end, layout.frames);
      return (
        <button
          type="button"
          key={edge}
          className="web-trim-handle"
          data-edge={edge}
          aria-label={label + (edge === "start" ? " 시작 조절" : " 종료 조절")}
          disabled={disabled}
          style={{ left: (at / layout.frames) * 100 + "%" }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            resize.current = {
              pointer: event.pointerId,
              initialFrame: event.clientX,
            };
          }}
          onPointerCancel={() => {
            resize.current = undefined;
          }}
          onPointerUp={(event) => {
            const drag = resize.current;
            if (!drag || drag.pointer !== event.pointerId) return;
            resize.current = undefined;
            const width =
              event.currentTarget.parentElement?.getBoundingClientRect().width;
            if (!width) return;
            const delta = Math.round(
              ((event.clientX - drag.initialFrame) * layout.frames) / width,
            );
            if (delta) resizeTo(edge, at + delta);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            resizeTo(
              edge,
              at +
                (event.key === "ArrowLeft" ? -1 : 1) *
                  (event.shiftKey ? fps : 1),
            );
          }}
        />
      );
    });
  }
  function eye(id: string, name: string) {
    const shown = !activeEdit.hidden?.includes(id);
    return (
      <button
        type="button"
        className="layer-visibility"
        disabled={disabled}
        aria-label={name + " 표시"}
        aria-pressed={shown}
        onClick={() => toggleLayer(id)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
          {!shown && <path d="m3 3 18 18" />}
        </svg>
      </button>
    );
  }
  const originalFrom = layout.segments.find(({ clip }) => clip === 0)?.from;
  const originalSegments = layout.visibleSegments.filter(
    ({ clip }) => session.clips[clip].id === session.source.id,
  );
  const layers = (
    <>
      {!removedClips.includes(session.source.id) &&
      <li onContextMenu={(event) => openLayerMenu(event, session.source.id)}>
        <div className="layer-heading">
          {eye(session.source.id, "원본 영상")}
          <button
            type="button"
            aria-pressed={videoSelected && !selectedAsset}
            disabled={disabled}
            onClick={() => {
              setSelectedClip(undefined);
              selectLayer("video");
            }}
          >
            원본 영상
          </button>
        </div>
        <LayerTrack
          item={{ ...videoRange, ...videoTrim }}
          layout={trackLayout}
          displaySegments={originalSegments}
          duration={duration}
          disabled={disabled}
          choose={() => {
            setSelectedClip(undefined);
            selectLayer("video");
            setTool("trim");
            pause();
          }}
          change={(changes) => {
            markDirty();
            setVideoTrim((value) => ({ ...value, ...changes }));
          }}
          commit={(changes) => {
            const startMs = changes.startMs ?? videoRange.startMs;
            const endMs = changes.endMs ?? videoRange.endMs;
            setVideoTrim(undefined);
            if (startMs !== videoRange.startMs || endMs !== videoRange.endMs) {
              void submit(() => ({
                media: [mediaCommand.parse({ type: "trim", startMs, endMs })],
              }), true);
            }
          }}
          cancel={() => {
            setVideoTrim(videoTrim);
            setReset((value) => value + 1);
          }}
        >
          <div
            className="web-segments"
            role="group"
            aria-label="출력 구간 시작점"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => dropClip(
              event, session.source.id, session.source.frames, originalFrom,
            )}
          >
            {originalSegments.map(({ from, frames }) => (
              <button
                key={from}
                type="button"
                draggable={!disabled}
                onDragStart={(event) => beginClipDrag(event, session.source.id, originalFrom)}
                aria-current={frame >= from && frame < from + frames}
                aria-label={`${session.source.file.name}, 출력 ${seconds(from)}부터 ${seconds(from + frames)}까지`}
                onClick={() => seek(from)}
                style={{
                  left: (from / layout.frames) * 100 + "%",
                  width: (frames / layout.frames) * 100 + "%",
                }}
              >
                {session.source.file.name}
              </button>
            ))}
          </div>
        </LayerTrack>
      </li>}
      {[...session.clips.slice(1), ...session.images]
        .filter(({ id }) => !removedClips.includes(id))
        .map((asset) => {
        const spans = spansFor(asset.id);
        const visibleSpans = spans.filter(({ from }) => from < layout.frames);
        const label =
          activeEdit.timeline?.layerNames?.[asset.id] ?? asset.file.name;
        const length =
          "frames" in asset
            ? Number(asset.frames)
            : (spans[0]?.frames ?? fps * 3);
        return (
          <li key={asset.id} onContextMenu={(event) => openLayerMenu(event, asset.id)}>
            <div className="layer-heading">
              {eye(asset.id, label)}
              {layerName(
                asset.id,
                asset.file.name,
                !durationSelected && selectedClip === asset.id,
                () => {
                  setDurationSelected(false);
                  setSelectedClip(asset.id);
                },
                spans.length === 0
                  ? " · 미배치"
                  : visibleSpans.length === 0
                    ? " · 출력 범위 밖"
                    : spans.some(
                          ({ from, frames }) => from + frames > layout.frames,
                        )
                      ? " · 일부 잘림"
                      : "",
              )}
            </div>
            <div
              className="web-layer-track"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => dropClip(event, asset.id, length, spans[0]?.from)}
            >
              {!spans.length && (
                <button
                  type="button"
                  draggable={!disabled}
                  onDragStart={(event) => beginClipDrag(event, asset.id)}
                  onClick={() => void place(asset.id, frame, length, undefined, undefined, true)}
                  style={{ left: 0, width: "100%" }}
                >
                  현재 위치에 배치
                </button>
              )}
              {visibleSpans.map(({ from, frames }) => (
                <button
                  key={from}
                  type="button"
                  draggable={!disabled}
                  onDragStart={(event) => beginClipDrag(event, asset.id, spans[0]?.from)}
                  onClick={() => {
                    setDurationSelected(false);
                    setSelectedClip(asset.id);
                    seek(from);
                  }}
                  aria-label={label + " 이동"}
                  style={{
                    left: (from / layout.frames) * 100 + "%",
                    width:
                      (Math.min(frames, layout.frames - from) / layout.frames) *
                        100 +
                      "%",
                  }}
                />
              ))}
              {visibleSpans.length > 0 &&
                resizeHandles(
                  asset.id,
                  label,
                  spans[0].from,
                  Math.max(...spans.map(({ from, frames }) => from + frames)),
                  "frames" in asset,
                )}
            </div>
          </li>
        );
      })}
      {(preview?.overlays ?? session.overlays).map((item) => (
        <li key={item.id} onContextMenu={(event) => openLayerMenu(event, item.id)}>
          <div className="layer-heading">
            {eye(
              item.id,
              activeEdit.timeline?.layerNames?.[item.id] ?? item.content,
            )}
            {layerName(
              item.id,
              `${layerNames[item.kind]} · ${item.content}`,
              overlay?.id === item.id,
              () => {
                setSelectedClip(undefined);
                selectOverlay(item);
              },
            )}
          </div>
          <LayerTrack
            item={
              gesture?.id === item.id ? { ...item, ...gesture.changes } : item
            }
            layout={trackLayout}
            duration={
              item.outputTime ? Math.max(outputDuration, item.endMs) : duration
            }
            disabled={disabled}
            movable
            choose={(target) => {
              setSelectedClip(undefined);
              selectLayer(item.id, item.kind);
              if (target !== undefined) seek(target);
              else pause();
            }}
            change={(changes) =>
              updateGesture({
                id: item.id,
                changes: {
                  ...(gesture?.id === item.id ? gesture.changes : {}),
                  ...changes,
                },
              })
            }
            commit={(changes) => {
              const startMs = changes.startMs ?? item.startMs;
              const endMs = changes.endMs ?? item.endMs;
              if (startMs === item.startMs && endMs === item.endMs) {
                if (gesture?.id === item.id) setGesture(undefined);
                return;
              }
              void submit(() => ({
                operations: [{ type: "updateOverlay", id: item.id, changes }],
              }), true);
            }}
            cancel={() => {
              setGesture(gesture);
              setReset((value) => value + 1);
            }}
          />
        </li>
      ))}
    </>
  );
  const addLayers = Object.entries(layerNames).map(([type, label]) => (
    <Fragment key={type}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setSelectedClip(undefined);
          selectLayer("", type as OverlayData["kind"]);
          if (type === "subject") {
            const target = subjectClips.find(
              ({ id }) =>
                id === selectedClip ||
                (!selectedClip && videoSelected && id === session.source.id),
            );
            startSubjectPick(
              target?.id ??
                (currentSegment
                  ? session.clips[currentSegment.clip].id
                  : subjectClips[0]?.id),
            );
          }
        }}
      >
        {label} 추가
      </button>
      {type === "emoji" && clipPicker}
    </Fragment>
  ));
  return (
    <>
      {emojiPickerOpen && (
        <EmojiPicker
          remaining={200 - emoji.length}
          close={() => setEmojiPickerOpen(false)}
          confirm={(part) => {
            setEmojiDraft([...emojis, part]);
            setEmojiPickerOpen(false);
            markDirty();
          }}
        />
      )}
      {canvasHost &&
        isSubject &&
        picking &&
        currentSegment &&
        session.clips[currentSegment.clip].id === activeSubjectClip &&
        !disabled &&
        createPortal(
          <button
            type="button"
            className="web-subject-picker"
            aria-label="영상에서 남길 인물 선택"
            onClick={(event) => {
              const rect = canvasHost
                .querySelector("[data-web-source-plane]")
                ?.getBoundingClientRect();
              if (!rect?.width || !rect.height) return;
              const x = (event.clientX - rect.left) / rect.width;
              const y = (event.clientY - rect.top) / rect.height;
              if (x < 0 || y < 0 || x > 1 || y > 1) {
                setError("미리보기에서 영상 안의 인물을 클릭하세요.");
                return;
              }
              markDirty();
              const seedFrame =
                currentSegment.sourceFrame +
                Math.floor((frame - currentSegment.from) * currentSegment.rate);
              const seedMs = Math.floor((seedFrame * 1000) / fps);
              const endFrame = Math.max(
                ...shownVideoSegments
                  .filter(({ clip }) => clip === currentSegment.clip)
                  .map(({ sourceEnd }) => sourceEnd),
              );
              const form = document.getElementById(formId);
              if (form instanceof HTMLFormElement) {
                const start = form.elements.namedItem("start");
                const end = form.elements.namedItem("end");
                if (
                  start instanceof HTMLInputElement &&
                  end instanceof HTMLInputElement
                ) {
                  const clipEnd = Math.min(
                    duration,
                    Math.floor((endFrame * 1000) / fps),
                  );
                  start.valueAsNumber = seedMs;
                  end.valueAsNumber =
                    beginSubject &&
                    suggestedSegment?.clip === currentSegment.clip &&
                    beginSubject.range.endMs > seedMs
                      ? Math.min(clipEnd, beginSubject.range.endMs)
                      : clipEnd;
                }
              }
              setSubjectPick({ x, y, seedMs });
              setPicking(false);
            }}
          />,
          canvasHost,
        )}
      {canvasHost && (
        <CanvasLayerHandles
          host={canvasHost}
          frame={frame}
          overlays={[
            ...session.overlays,
            ...[...session.clips, ...session.images].map(({ id }) => ({
              id,
              kind: "clip" as const,
              position: { x: 0.5, y: 0.5 },
              motion: "still" as const,
              ...session.timeline?.clipEffects?.[id],
            })),
          ].filter(({ id }) => !session.hidden?.includes(id) && !removedClips.includes(id))}
          selected={selectedAsset?.id ?? overlay?.id}
          disabled={disabled || picking}
          gesture={gesture}
          choose={(item) => {
            setContextMenu(undefined);
            if (item.kind === "clip") {
              if (selectedClip !== item.id) {
                selectLayer("video");
                setGesture(undefined);
                setSelectedClip(item.id);
              }
            } else {
              setSelectedClip(undefined);
              selectLayer(item.id, item.kind);
            }
            pause();
          }}
          clear={clearCanvasSelection}
          openContext={(id, x, y) => setContextMenu({ id, x, y, host: canvasHost })}
          change={updateGesture}
          cancel={(previous) => {
            setGesture(previous);
            setReset((value) => value + 1);
          }}
        />
      )}
      {contextMenu && !disabled && createPortal(
        <div
          data-player-context-menu=""
          className="web-player-context-menu"
          style={{
            position: contextMenu.fixed ? "fixed" : undefined,
            left: Math.max(0, Math.min(contextMenu.x,
              (contextMenu.fixed ? document.documentElement.clientWidth : contextMenu.host.clientWidth) - 132,
            )),
            top: Math.max(0, Math.min(contextMenu.y,
              (contextMenu.fixed ? document.documentElement.clientHeight : contextMenu.host.clientHeight) - 42,
            )),
          }}
        >
          <button
            type="button"
            autoFocus
            onBlur={() => setContextMenu(undefined)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setContextMenu(undefined);
              }
            }}
            onClick={() => removeCanvasLayer(contextMenu.id)}
          >
            레이어 삭제
          </button>
        </div>,
        contextMenu.host,
      )}
      <WebTimeline
        clips={session.clips}
        layout={layout}
        frame={frame}
        seek={seek}
        layers={layers}
        addLayers={addLayers}
        durationSelected={durationSelected}
        selectDuration={() => {
          selectLayer("");
          setSelectedClip(undefined);
          setDurationSelected(true);
        }}
      />
      <aside className="web-inspector" aria-label="옵션">
        <div className="web-tools" aria-label="수동 편집">
          <h2>옵션</h2>
          <p>
            구간 입력은 연결 순서 기준 원본 시간(ms)입니다. 시작은 포함하고
            종료는 제외합니다.
          </p>
          {pending && (
            <div>
              <p role="status">
                {analysisProgress === undefined
                  ? "수동 미리보기를 준비하는 중입니다."
                  : "인물 분석 " + Math.round(analysisProgress * 100) + "%"}
              </p>
              <button type="button" onClick={() => analysis.current?.abort()}>
                분석 취소
              </button>
            </div>
          )}
          {stale && (
            <p role="status">
              편집 상태가 변경됐습니다.{" "}
              <button
                type="button"
                onClick={() => {
                  setBase(undefined);
                  setVideoTrim(undefined);
                  setError("");
                  setReset((value) => value + 1);
                }}
              >
                최신 상태 불러오기
              </button>
            </p>
          )}
          {error && !stale && (
            <p className="web-edit-error" role="alert">
              {error}
            </p>
          )}
          {durationSelected && (
            <form
              key={session.version}
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const automatic =
                  (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
                    "value",
                  ) === "auto";
                try {
                  setError("");
                  previewOutputDuration(
                    session,
                    automatic
                      ? undefined
                      : Number(new FormData(form).get("outputDuration")),
                  );
                } catch (reason) {
                  setError(
                    reason instanceof Error
                      ? reason.message
                      : "출력 길이를 변경할 수 없습니다.",
                  );
                }
              }}
            >
              <fieldset disabled={disabled}>
                <legend>출력 재생 길이</legend>
                <p>
                  자동 길이 {seconds(layout.autoFrames)} · 현재 출력{" "}
                  {seconds(layout.frames)}
                </p>
                {layout.frames < layout.autoFrames && (
                  <p>출력 끝을 넘는 콘텐츠는 재생과 MP4에서 잘립니다.</p>
                )}
                <label>
                  총길이 (ms)
                  <input
                    name="outputDuration"
                    type="number"
                    min={1}
                    max={outputDurationLimit}
                    required
                    defaultValue={
                      session.timeline?.outputDurationMs ??
                      Math.floor((layout.autoFrames * 1000) / fps)
                    }
                  />
                </label>
                <button type="submit">길이 미리보기</button>
                <button
                  type="submit"
                  value="auto"
                  formNoValidate
                  disabled={session.timeline?.outputDurationMs === undefined}
                >
                  자동 길이로 복원
                </button>
              </fieldset>
            </form>
          )}
          {!durationSelected && selectedAsset && (
            <form
              id={formId}
              key={`${selectedAsset.id}/${draft.version}/${reset}`}
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const from = toFrame(Number(data.get("position")));
                const length =
                  "frames" in selectedAsset
                    ? Number(selectedAsset.frames)
                    : toFrame(Number(data.get("length")));
                void place(
                  selectedAsset.id, from, length, undefined, event.currentTarget,
                );
              }}
            >
              <fieldset disabled={disabled}>
                <legend>
                  {activeEdit.timeline?.layerNames?.[selectedAsset.id] ??
                    selectedAsset.file.name}
                </legend>
                {originalSelected ? (
                  <input type="hidden" name="position" value={0} />
                ) : <label>
                  출력 시작 (ms)
                  <input
                    name="position"
                    type="number"
                    required
                    min={0}
                    max={Math.max(
                      originalEndLimit,
                      Math.ceil((layout.frames * 1000) / fps),
                    )}
                    defaultValue={Math.floor(
                      ((spansFor(selectedAsset.id)[0]?.from ?? frame) * 1000) /
                        fps,
                    )}
                  />
                </label>}
                {!("frames" in selectedAsset) && (
                  <label>
                    표시 길이 (ms)
                    <input
                      name="length"
                      type="number"
                      required
                      min={1}
                      max={originalEndLimit}
                      defaultValue={Math.floor(
                        ((spansFor(selectedAsset.id)[0]?.frames ?? fps * 3) *
                          1000) /
                          fps,
                      )}
                    />
                  </label>
                )}
                <ClipEffectFields
                  effects={activeEdit.timeline?.clipEffects?.[selectedAsset.id]}
                />
                <button type="submit">{originalSelected ? "미리보기" : "배치 미리보기"}</button>
                {!originalSelected && <button
                  type="button"
                  onClick={(event) => {
                    const form = event.currentTarget.form;
                    if (!form?.reportValidity()) return;
                    const data = new FormData(form);
                    const length =
                      "frames" in selectedAsset
                        ? Number(selectedAsset.frames)
                        : toFrame(Number(data.get("length")));
                    const end = Math.max(
                      0,
                      ...layout.segments
                        .filter(
                          ({ clip }) =>
                            session.clips[clip].id !== selectedAsset.id,
                        )
                        .map(({ from, frames }) => from + frames),
                      ...(activeEdit.timeline?.images ?? [])
                        .filter(({ id }) => id !== selectedAsset.id)
                        .map(({ from, frames }) => from + frames),
                    );
                    void place(selectedAsset.id, end, length, undefined, form);
                  }}
                >
                  마지막 클립 뒤에 붙이기
                </button>}
              </fieldset>
            </form>
          )}
          {!durationSelected && videoSelected && !selectedAsset && (
            <form id={formId} onSubmit={submitMedia}>
              <fieldset disabled={disabled}>
                <legend>영상 설정</legend>
                <label>
                  도구
                  <select
                    value={tool}
                    onChange={(event) => {
                      setTool(event.target.value as Tool);
                      setVideoTrim(undefined);
                    }}
                  >
                    {Object.entries(tools).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <div
                  key={`${draft.version}/${tool}/${reset}`}
                  className="web-fields"
                  onChange={markDirty}
                >
                  {tool === "aspect" ? (
                    <label>
                      화면 비율
                      <select
                        name="aspect"
                        defaultValue={
                          draft.commands.findLast(
                            ({ type }) => type === "aspect",
                          )?.aspect ?? "original"
                        }
                      >
                        <option value="original">원본</option>
                        <option>9:16</option>
                        <option>16:9</option>
                        <option>1:1</option>
                      </select>
                    </label>
                  ) : (
                    <>
                      <TimeFields
                        duration={duration}
                        start={
                          draft.commands.findLast(
                            ({ type }) => type === "trim" && tool === "trim",
                          )?.startMs
                        }
                        end={
                          tool === "trim"
                            ? (draft.timeline?.endMs ??
                              appliedTrim?.endMs ??
                              duration)
                            : undefined
                        }
                        endMax={
                          tool === "trim"
                            ? Math.max(
                                originalEndLimit,
                                draft.timeline?.endMs ??
                                  appliedTrim?.endMs ??
                                  duration,
                              )
                            : duration
                        }
                      />
                      {(tool === "speed" || tool === "volume") && (
                        <label>
                          {tool === "speed" ? "속도 배율" : "음량 배율"}
                          <input
                            name="value"
                            type="number"
                            required
                            step="any"
                            defaultValue={1}
                            min={tool === "speed" ? 0.25 : 0}
                            max={tool === "speed" ? 4 : 2}
                          />
                        </label>
                      )}
                    </>
                  )}
                </div>
              </fieldset>
            </form>
          )}
          {!durationSelected && !videoSelected && !selectedAsset && (
            <form id={formId} onSubmit={submitOverlay}>
              <fieldset disabled={disabled}>
                <legend>
                  {layerNames[kind]} {overlay ? "속성" : "추가"}
                </legend>
                {isPatch && (
                  <p>
                    카메라 구도가 같은 깨끗한 프레임을 지정하세요. 사각형은
                    고정되며 인물을 자동 추적하지 않습니다.
                  </p>
                )}
                {overlay && followsEyes(overlay) && (
                  <p>
                    위치를 바꾸면 눈 추적 위치에서 이동한 거리를 유지합니다.
                  </p>
                )}
                <div
                  key={`${draft.version}/${overlay?.id ?? "new"}/${reset}`}
                  className="web-fields"
                  onChange={markDirty}
                >
                  {!isPatch && !isSubject && (
                    <div className="web-overlay-kind">
                      <label>
                        종류
                        <select
                          name="kind"
                          value={kind}
                          onChange={(event) => {
                            const next = event.currentTarget.value as
                              "text" | "emoji";
                            setKindChange({
                              version: draft.version,
                              kind: next,
                            });
                            setEmojiDraft([]);
                            setEmojiPickerOpen(false);
                          }}
                        >
                          <option value="text">텍스트</option>
                          <option value="emoji">이모티콘</option>
                        </select>
                      </label>
                      {kind === "emoji" && (
                        <button
                          type="button"
                          onClick={() => setEmojiPickerOpen(true)}
                        >
                          이모티콘 선택
                        </button>
                      )}
                    </div>
                  )}
                  {kind === "emoji" ? (
                    <div className="web-emoji-content">
                      <span>내용</span>
                      <output aria-label="선택한 이모티콘">
                        {emoji ? (
                          <EmojiSequence parts={emojis} size={22} />
                        ) : (
                          emoji || "선택한 이모티콘 없음"
                        )}
                      </output>
                      <input type="hidden" name="content" value={emoji} />
                    </div>
                  ) : (
                    <label
                      className={
                        kind === "text" ? "web-text-content" : undefined
                      }
                    >
                      {isPatch || isSubject ? "레이어 이름" : "내용"}
                      <input
                        key={kind}
                        name="content"
                        required
                        maxLength={200}
                        defaultValue={
                          kindChange?.version === draft.version
                            ? undefined
                            : (overlay?.content ??
                              (isPatch || isSubject
                                ? layerNames[kind]
                                : undefined))
                        }
                      />
                    </label>
                  )}
                  {outputTime && (
                    <p className="web-output-time">
                      이 레이어의 구간은 출력 시간(ms)입니다.
                    </p>
                  )}
                  <TimeFields
                    duration={
                      outputTime
                        ? Math.max(outputDuration, overlay?.endMs ?? 0)
                        : duration
                    }
                    start={
                      overlay?.startMs ??
                      (isSubject ? beginSubject?.range.startMs : undefined)
                    }
                    end={
                      overlay?.endMs ??
                      (isSubject ? beginSubject?.range.endMs : undefined)
                    }
                  />
                  {isSubject ? (
                    <>
                      <label>
                        동영상 레이어
                        <select
                          value={activeSubjectClip ?? ""}
                          disabled={!subjectClips.length}
                          onChange={(event) =>
                            startSubjectPick(event.currentTarget.value)
                          }
                        >
                          {!subjectClips.length && (
                            <option value="">재생 가능한 동영상 없음</option>
                          )}
                          {subjectClips.map(({ id, file }) => (
                            <option key={id} value={id}>
                              {session.timeline?.layerNames?.[id] ??
                                (id === session.source.id
                                  ? "원본 영상"
                                  : file.name)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        disabled={!activeSubjectClip}
                        onClick={() => startSubjectPick(activeSubjectClip)}
                      >
                        {subjectPick || overlay?.subjectBackground
                          ? "인물 다시 선택"
                          : "현재 프레임에서 인물 선택"}
                      </button>
                      <p role="status">
                        {picking
                          ? "영상에서 남길 인물의 몸 안쪽을 클릭하세요."
                          : subjectPick || overlay?.subjectBackground
                            ? "인물 선택됨"
                            : "인물을 먼저 선택하세요."}
                      </p>
                      {subjectSeedMs !== undefined && !picking && (
                        <button
                          type="button"
                          onClick={(event) => {
                            const form = event.currentTarget.form;
                            const start = form?.elements.namedItem("start");
                            const end = form?.elements.namedItem("end");
                            if (
                              !(start instanceof HTMLInputElement) ||
                              !(end instanceof HTMLInputElement)
                            )
                              return;
                            start.valueAsNumber = subjectSeedMs;
                            end.valueAsNumber = Math.min(
                              duration,
                              Math.floor(
                                ((toFrame(subjectSeedMs) + 1) * 1000) / fps,
                              ),
                            );
                            markDirty();
                          }}
                        >
                          선택한 프레임만 적용
                        </button>
                      )}
                      <SubjectFillFields
                        background={overlay?.subjectBackground}
                        markDirty={markDirty}
                      />
                    </>
                  ) : (
                    <>
                      <label>
                        {isPatch ? "왼쪽" : "가로 위치"} (0~1)
                        <input
                          name="x"
                          type="number"
                          required
                          min={0}
                          max={1}
                          step="any"
                          defaultValue={
                            overlay?.position.x ?? (isPatch ? 0.25 : 0.5)
                          }
                        />
                      </label>
                      <label>
                        {isPatch ? "위쪽" : "세로 위치"} (0~1)
                        <input
                          name="y"
                          type="number"
                          required
                          min={0}
                          max={1}
                          step="any"
                          defaultValue={
                            overlay?.position.y ?? (isPatch ? 0.25 : 0.5)
                          }
                        />
                      </label>
                      {isPatch ? (
                        <>
                          <label>
                            오른쪽 (0~1)
                            <input
                              name="right"
                              type="number"
                              required
                              min={0}
                              max={1}
                              step="any"
                              defaultValue={
                                overlay?.backgroundPatch?.right ?? 0.75
                              }
                            />
                          </label>
                          <label>
                            아래쪽 (0~1)
                            <input
                              name="bottom"
                              type="number"
                              required
                              min={0}
                              max={1}
                              step="any"
                              defaultValue={
                                overlay?.backgroundPatch?.bottom ?? 0.75
                              }
                            />
                          </label>
                          <label>
                            참조 시각 (ms)
                            <input
                              name="reference"
                              type="number"
                              required
                              min={0}
                              max={duration - 1}
                              defaultValue={
                                overlay?.backgroundPatch?.referenceMs ?? 0
                              }
                            />
                          </label>
                          <label>
                            교체 영역
                            <select
                              name="patchMode"
                              defaultValue={
                                overlay?.backgroundPatch?.mode ?? "inside"
                              }
                            >
                              <option value="inside">사각형 안쪽</option>
                              <option value="outside">사각형 바깥쪽</option>
                            </select>
                          </label>
                        </>
                      ) : (
                        <>
                          <label>
                            크기 (px)
                            <input
                              name="size"
                              key={kind}
                              type="number"
                              required
                              min={8}
                              max={240}
                              defaultValue={overlay?.size ?? (kind === "emoji" ? 60 : 48)}
                            />
                          </label>
                          {kind === "text" && (
                            <label>
                              글자 채우기
                              <select
                                name="textFill"
                                defaultValue={overlay?.textFill ?? ""}
                              >
                                <option value="">기본 (단색)</option>
                                <option value="solid">단색</option>
                                <option value="rainbow">
                                  무지개 그라데이션
                                </option>
                              </select>
                            </label>
                          )}
                          <label>
                            움직임
                            <select
                              name="motion"
                              defaultValue={overlay?.motion ?? "still"}
                            >
                              {Object.entries(motions).map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            속도 곡선
                            <select
                              name="easing"
                              defaultValue={overlay?.easing ?? ""}
                            >
                              <option value="">기본</option>
                              {Object.entries(curves).map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            끝 가로 위치
                            <input
                              name="endX"
                              type="number"
                              min={0}
                              max={1}
                              step="any"
                              defaultValue={overlay?.endPosition?.x}
                            />
                          </label>
                          <label>
                            끝 세로 위치
                            <input
                              name="endY"
                              type="number"
                              min={0}
                              max={1}
                              step="any"
                              defaultValue={overlay?.endPosition?.y}
                            />
                          </label>
                          {effectFields.map(([field, label, min, max]) => (
                            <label key={field}>
                              {label}
                              <input
                                name={field}
                                type="number"
                                step="any"
                                min={min}
                                max={max}
                                defaultValue={overlay?.[field]}
                              />
                            </label>
                          ))}
                        </>
                      )}
                    </>
                  )}
                </div>
                <div className="actions">
                  {overlay && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          overlay.outputTime
                            ? seek(toFrame(overlay.startMs))
                            : seekOverlay(overlay.startMs)
                        }
                      >
                        표시 위치로 이동
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void submit(() => ({
                            operations: [
                              { type: "removeOverlay", id: overlay.id },
                            ],
                          }))
                        }
                      >
                        삭제 미리보기
                      </button>
                    </>
                  )}
                </div>
              </fieldset>
            </form>
          )}
        </div>
        <div className="web-inspector-footer">
          {(gesture || videoTrim) && (
            <button
              type="button"
              className="web-gesture-reset"
              onClick={() => {
                setGesture(undefined);
                setVideoTrim(undefined);
                setBase(undefined);
                setReset((value) => value + 1);
              }}
            >
              드래그 변경 취소
            </button>
          )}
          {!preview && !durationSelected && !selectedAsset && (
            <button
              className="web-preview-button"
              type="submit"
              form={formId}
              disabled={disabled}
            >
              미리보기
            </button>
          )}
          {footer}
        </div>
      </aside>
    </>
  );
}

function readClipEffects(data: FormData) {
  const endX = optionalNumber(data, "endX");
  const endY = optionalNumber(data, "endY");
  if ((endX === undefined) !== (endY === undefined)) {
    throw new Error("끝 위치의 가로와 세로를 함께 입력하세요.");
  }
  return clipEffectsSchema.parse({
    position: { x: Number(data.get("x")), y: Number(data.get("y")) },
    endPosition: endX === undefined ? undefined : { x: endX, y: endY },
    size: optionalNumber(data, "size"),
    motion: data.get("motion"),
    easing: data.get("easing") || undefined,
    ...Object.fromEntries(effectFields.map(([field]) => [field, optionalNumber(data, field)])),
  });
}

function ClipEffectFields({ effects }: { effects?: ClipEffects }) {
  const positions = [
    ["x", "가로 위치", effects?.position.x ?? 0.5, true],
    ["y", "세로 위치", effects?.position.y ?? 0.5, true],
    ["endX", "끝 가로 위치", effects?.endPosition?.x, false],
    ["endY", "끝 세로 위치", effects?.endPosition?.y, false],
  ] as const;
  return (
    <>
      <label>
        크기 (px)
        <input name="size" type="number" min={8} max={240}
          defaultValue={effects?.size} placeholder="화면에 맞춤" />
      </label>
      {positions.map(([field, label, value, required]) => (
        <label key={field}>
          {label}
          <input name={field} type="number" step="any" min={0} max={1}
            defaultValue={value} required={required} />
        </label>
      ))}
      <label>
        움직임
        <select name="motion" defaultValue={effects?.motion ?? "still"}>
          {Object.entries(motions).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      <label>
        속도 곡선
        <select name="easing" defaultValue={effects?.easing ?? ""}>
          <option value="">기본</option>
          {Object.entries(curves).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      {effectFields.map(([field, label, min, max]) => (
        <label key={field}>
          {label}
          <input name={field} type="number" step="any" min={min} max={max}
            defaultValue={effects?.[field]} />
        </label>
      ))}
    </>
  );
}

function EmojiPicker({
  remaining,
  close,
  confirm,
}: {
  remaining: number;
  close: () => void;
  confirm: (part: EmojiPart) => void;
}) {
  const [selected, setSelected] = useState("");
  const [selectedAsset, setSelectedAsset] = useState<string>();
  const [selectedColor, setSelectedColor] = useState<string>();
  const [tab, setTab] = useState(0);
  const [custom, setCustom] = useState(loadCustomEmoji);
  const [newEmoji, setNewEmoji] = useState("");
  const heading = useId();
  const choices = [
    emojiChoices,
    arrowChoices,
    numberChoices,
    shapeChoices,
    custom.map((symbol) => [symbol, symbol]),
  ][tab];
  const showColor = tab > 0 && tab < customEmojiTab;
  const candidate = newEmoji.trim();
  const builtInCandidate = canColorEmoji(candidate);
  const symbolButtons = (
    <div className="web-emoji-grid" role="group" aria-label="이모티콘 목록">
      {choices.map(([emoji, label]) => (
        <button key={emoji} type="button" aria-label={label} title={label}
          aria-pressed={!selectedAsset && selected === emoji} onClick={() => {
            setSelected(emoji);
            setSelectedAsset(undefined);
          }}>
          {showColor && selectedColor ? <ColoredEmoji value={emoji} color={selectedColor} size={22} /> : emoji}
        </button>
      ))}
    </div>
  );

  function addEmoji() {
    if (!candidate || builtInCandidate) return;
    const next = custom.includes(candidate) ? custom : [...custom, candidate];
    setCustom(next);
    customEmojiCache = next;
    try {
      localStorage.setItem(customEmojiKey, JSON.stringify(next));
    } catch {
      // The new symbol remains available for this session.
    }
    setSelected(candidate);
    setSelectedAsset(undefined);
    setNewEmoji("");
  }

  return (
    <dialog
      className="web-emoji-picker"
      aria-labelledby={heading}
      ref={(node) => {
        if (node && !node.open) node.showModal();
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.currentTarget.close();
        close();
      }}
    >
      <h2 id={heading}>이모티콘 선택</h2>
      <div className="web-emoji-tabs" role="tablist" aria-label="이모티콘 분류">
        {emojiTabs.map((label, index) => (
          <button
            type="button"
            role="tab"
            key={label}
            id={`${heading}-tab-${index}`}
            aria-controls={`${heading}-panel`}
            aria-label={index === customEmojiTab ? "이모티콘 제작" : undefined}
            aria-selected={tab === index}
            tabIndex={tab === index ? 0 : -1}
            onClick={() => setTab(index)}
            onKeyDown={(event) => {
              const last = emojiTabs.length - 1;
              const target = {
                ArrowLeft: (index + last) % emojiTabs.length,
                ArrowRight: (index + 1) % emojiTabs.length,
                Home: 0,
                End: last,
              }[event.key];
              if (target === undefined) return;
              event.preventDefault();
              setTab(target);
              document.getElementById(`${heading}-tab-${target}`)?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <section
        id={`${heading}-panel`}
        role="tabpanel"
        aria-labelledby={`${heading}-tab-${tab}`}
      >
        {tab === customEmojiTab ? (
          <EmojiPacks selected={selectedAsset} select={({ value, asset }) => {
            setSelected(value);
            setSelectedAsset(asset);
          }}>
          <div className="web-emoji-create">
            <label>
              새 이모티콘
              <input
                value={newEmoji}
                maxLength={40}
                placeholder="문자나 기호 입력"
                onChange={(event) => setNewEmoji(event.currentTarget.value)}
              />
            </label>
            <button
              type="button"
              disabled={!candidate || builtInCandidate}
              onClick={addEmoji}
            >
              목록에 추가
            </button>
            {builtInCandidate && (
              <span role="status">
                기존 분류에서 선택할 수 있는 기호입니다.
              </span>
            )}
          </div>
          {symbolButtons}
          </EmojiPacks>
        ) : symbolButtons}
      </section>
      <div className="actions">
        {showColor && (
          <label className="web-emoji-color">
            색상
            <input
              type="color"
              value={selectedColor ?? "#ffffff"}
              onClick={() => {
                if (!selectedColor) setSelectedColor("#ffffff");
              }}
              onChange={(event) => setSelectedColor(event.currentTarget.value)}
            />
          </label>
        )}
        {selected.length > remaining && (
          <span role="status">내용의 길이 제한을 초과했습니다.</span>
        )}
        <button
          type="button"
          disabled={!selected || selected.length > remaining}
          onClick={(event) => {
            event.currentTarget.closest("dialog")?.close();
            confirm({ value: selected, asset: selectedAsset,
              color: !selectedAsset && canColorEmoji(selected) ? selectedColor : undefined });
          }}
        >
          확인
        </button>
        <button
          type="button"
          onClick={(event) => {
            event.currentTarget.closest("dialog")?.close();
            close();
          }}
        >
          취소
        </button>
      </div>
    </dialog>
  );
}

function SubjectFillFields({
  background,
  markDirty,
}: {
  background?: OverlayData["subjectBackground"];
  markDirty: () => void;
}) {
  const [fill, setFill] = useState(background?.fill ?? "blur");
  const [blur, setBlur] = useState(
    background?.blurRadius ?? defaultSubjectBlur,
  );
  const [imageName, setImageName] = useState("");
  const [dropError, setDropError] = useState("");
  const imageInput = useRef<HTMLInputElement>(null);
  return (
    <>
      <label>
        배경 종류
        <select
          name="subjectFill"
          value={fill}
          onChange={(event) =>
            setFill(
              event.currentTarget.value as NonNullable<
                OverlayData["subjectBackground"]
              >["fill"],
            )
          }
        >
          <option value="blur">배경 흐리게</option>
          <option value="color">단색</option>
          <option value="image">이미지</option>
        </select>
      </label>
      <div hidden={fill !== "color"}>
        <label>
          배경색
          <input
            name="subjectColor"
            type="color"
            defaultValue={background?.color ?? "#ffffff"}
          />
        </label>
      </div>
      <div hidden={fill !== "image"}>
        <label
          className="subject-image-drop"
          onDragOver={(event) => {
            if (imageInput.current?.matches(":disabled")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(event) => {
            event.preventDefault();
            const input = imageInput.current;
            if (!input || input.matches(":disabled")) return;
            const file = event.dataTransfer.files[0];
            if (
              !file ||
              (!/\.(?:jpe?g|png|webp)$/i.test(file.name) &&
                !/^image\/(?:jpeg|png|webp)$/i.test(file.type))
            ) {
              setDropError("JPEG, PNG 또는 WebP 이미지를 놓아 주세요.");
              return;
            }
            const transfer = new DataTransfer();
            transfer.items.add(file);
            input.files = transfer.files;
            setImageName(file.name);
            setDropError("");
            markDirty();
          }}
        >
          {imageName || "배경 이미지를 끌어 놓거나 파일을 선택하세요."}
          <input
            ref={imageInput}
            name="subjectImage"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-label="배경 이미지"
            onChange={(event) => {
              setImageName(event.currentTarget.files?.[0]?.name ?? "");
              setDropError("");
            }}
          />
        </label>
        {dropError && <p role="alert">{dropError}</p>}
      </div>
      <div hidden={fill !== "blur"}>
        <label>
          흐림 강도 ({blur}px)
          <input
            name="subjectBlur"
            type="range"
            min={1}
            max={maxSubjectBlur}
            value={blur}
            aria-valuetext={`${blur}px`}
            onChange={(event) => setBlur(event.currentTarget.valueAsNumber)}
          />
        </label>
      </div>
    </>
  );
}

function TimeFields({
  duration,
  start = 0,
  end = duration,
  endMax = duration,
}: {
  duration: number;
  start?: number;
  end?: number;
  endMax?: number;
}) {
  return (
    <>
      <label>
        시작 (ms)
        <input
          name="start"
          type="number"
          required
          min={0}
          max={duration}
          defaultValue={start}
        />
      </label>
      <label>
        종료 (ms)
        <input
          name="end"
          type="number"
          required
          min={0}
          max={endMax}
          defaultValue={end}
        />
      </label>
    </>
  );
}
