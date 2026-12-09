import {
  AbsoluteFill,
  Freeze,
  Img,
  Sequence,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { Video } from "@remotion/media";
import { defaultSubjectBlur, fps, toFrame } from "../editor/edits";
import { type RenderOverlay } from "../editor/eye-track";
import {
  compileTimeline,
  type Box,
  type MediaCommand,
  type MotionData,
  type Segment,
  type TimelineClip,
  type TimelineOptions,
} from "../editor/timeline";
import { animatedLayerStyle } from "./animated-layer-style";
import { Overlay } from "./Overlay";

export type TimelineVideoProps = {
  clips: TimelineClip[];
  overlays: RenderOverlay[];
  commands: MediaCommand[];
  motion: MotionData;
  timeline?: TimelineOptions;
  hidden?: string[];
  images?: { id: string; src: string; width: number; height: number }[];
};

const activeAt = (
  command: Pick<MediaCommand, "startMs" | "endMs">,
  frame: number,
) =>
  frame >= toFrame(command.startMs ?? 0) &&
  (command.endMs === undefined || frame < toFrame(command.endMs));
const lerp = (start: number, end: number, progress: number) =>
  start + (end - start) * progress;

function patchClipPath(item: RenderOverlay) {
  const patch = item.backgroundPatch!;
  const x = item.position.x * 100 + "%";
  const y = item.position.y * 100 + "%";
  const right = patch.right * 100 + "%";
  const bottom = patch.bottom * 100 + "%";
  if (patch.mode === "inside")
    return `inset(${y} ${(1 - patch.right) * 100}% ${(1 - patch.bottom) * 100}% ${x})`;
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x} ${y}, ${right} ${y}, ${right} ${bottom}, ${x} ${bottom}, ${x} ${y}, 0 0)`;
}

function getMotion<T extends { frame: number }>(items: T[], frame: number) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (items[middle].frame <= frame) low = middle + 1;
    else high = middle;
  }
  const before = items[low - 1];
  const after = items[low];
  const amount =
    before && after ? (frame - before.frame) / (after.frame - before.frame) : 0;
  return { before, after, amount };
}

function getCenter(items: MotionData["centers"], frame: number) {
  const { before, after, amount } = getMotion(items, frame);
  if (!before || frame - before.frame > fps / 2) return { x: 0.5, y: 0.5 };
  if (!after || after.frame - before.frame > fps / 2) return before;
  return {
    x: lerp(before.x, after.x, amount),
    y: lerp(before.y, after.y, amount),
  };
}

function getBoxes(items: MotionData["masks"], frame: number): Box[] {
  const { before, after, amount } = getMotion(items, frame);
  if (!before || frame - before.frame > fps / 2) return [];
  if (!after || after.frame - before.frame > fps / 2) return before.boxes;
  if (after.boxes.length !== before.boxes.length)
    return [...before.boxes, ...after.boxes];
  return before.boxes.map((box, index) => [
    lerp(box[0], after.boxes[index][0], amount),
    lerp(box[1], after.boxes[index][1], amount),
    lerp(box[2], after.boxes[index][2], amount),
    lerp(box[3], after.boxes[index][3], amount),
  ]);
}

function audioLevel(commands: MediaCommand[], frame: number) {
  const gain =
    commands.findLast((item) => item.type === "volume" && activeAt(item, frame))
      ?.value ?? 1;
  const fade = commands.findLast(
    (item) => item.type === "audioFade" && activeAt(item, frame),
  );
  if (!fade || fade.endMs === undefined) return gain;
  const start = toFrame(fade.startMs ?? 0);
  return (
    gain *
    lerp(
      1,
      fade.value ?? 0,
      (frame - start) / Math.max(1, toFrame(fade.endMs) - start - 1),
    )
  );
}

function VideoLayer({
  segment,
  clip,
  box,
  commands,
  gain,
  transitionGain,
  selectable,
}: {
  segment: Segment;
  clip: TimelineClip;
  box: { left: number; top: number; width: number; height: number };
  commands: MediaCommand[];
  gain: number;
  transitionGain: (frame: number) => number;
  selectable: boolean;
}) {
  return (
    <div
      data-web-source-plane=""
      data-web-overlay={selectable ? clip.id : undefined}
      style={{ position: "absolute", ...box, opacity: gain }}
    >
      <Video
        src={clip.src}
        trimBefore={segment.clipFrame}
        playbackRate={segment.rate}
        volume={(frame) =>
          transitionGain(segment.from + frame) *
          audioLevel(
            commands,
            segment.sourceFrame + Math.floor(frame * segment.rate),
          )
        }
        objectFit="contain"
        style={{
          width: "100%",
          height: "100%",
          backgroundColor: "#eebbae",
        }}
      />
    </div>
  );
}

export function TimelineVideo({
  clips,
  overlays,
  commands,
  motion,
  timeline,
  hidden = [],
  images = [],
}: TimelineVideoProps) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  if (!clips.length) return null;

  const { segments } = compileTimeline(clips, commands, fps, timeline);
  const visibleOverlays = overlays.filter(({ id }) => !hidden.includes(id));
  const imageLayers = timeline?.images?.map(({ id, from, frames }) => {
    if (frame < from || frame >= from + frames || hidden.includes(id) ||
      timeline.removedClipIds?.includes(id))
      return null;
    const image = images.find((item) => item.id === id);
    if (!image) return null;
    const effects = timeline?.clipEffects?.[id];
    const animation = effects && animatedLayerStyle(effects, frame - from, frames);
    const fit = effects?.size
      ? effects.size / Math.max(image.width, image.height)
      : Math.min(width / image.width, height / image.height);
    return (
      <div
        key={id}
        data-web-overlay={id}
        style={{
          position: "absolute",
          left: animation?.left ?? "50%",
          top: animation?.top ?? "50%",
          width: image.width * fit,
          height: image.height * fit,
          transform: animation?.transform ?? "translate(-50%, -50%)",
          opacity: animation?.opacity,
        }}
      >
        <Img
          src={image.src}
          style={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
        />
      </div>
    );
  });
  const outputOverlays = visibleOverlays
    .filter((item) => item.outputTime)
    .map((item) => {
      const start = toFrame(item.startMs);
      const count = toFrame(item.endMs) - start;
      return (
        count > 0 && (
          <Sequence
            key={item.id}
            from={start}
            durationInFrames={count}
            layout="none"
          >
            <Overlay item={item} frames={count} />
          </Sequence>
        )
      );
    });
  const segmentIndex = segments.findIndex(
    (item) => frame >= item.from && frame < item.from + item.frames,
  );
  const segment = segments[segmentIndex];
  if (!segment)
    return (
      <AbsoluteFill
        data-web-composition=""
        style={{ backgroundColor: "#000", overflow: "hidden" }}
      >
        {imageLayers}
        {outputOverlays}
      </AbsoluteFill>
    );
  const clip = clips[segment.clip];
  const sourceHidden = Boolean(clip.id && hidden.includes(clip.id));
  const sourceFrame =
    segment.sourceFrame + Math.floor((frame - segment.from) * segment.rate);
  const aspect = commands.findLast((item) => item.type === "aspect");
  const zoom = commands.findLast(
    (item) => item.type === "faceZoom" && activeAt(item, sourceFrame),
  );
  const scaleX = width / clip.width;
  const scaleY = height / clip.height;
  const baseScale =
    aspect && aspect.aspect !== "original"
      ? Math.max(scaleX, scaleY)
      : Math.min(scaleX, scaleY);
  const zoomStart = toFrame(zoom?.startMs ?? 0);
  const zoomEnd = toFrame(zoom?.endMs ?? ((sourceFrame + 1) * 1000) / fps);
  const zoomAmount = zoom
    ? lerp(
        1,
        zoom.value ?? 1.4,
        Math.min(
          1,
          (sourceFrame - zoomStart) / Math.max(1, zoomEnd - zoomStart - 1),
        ),
      )
    : 1;
  const center =
    (aspect?.followFace && activeAt(aspect, sourceFrame)) || zoom
      ? getCenter(motion.centers, sourceFrame)
      : { x: 0.5, y: 0.5 };
  const scaledWidth = clip.width * baseScale * zoomAmount;
  const scaledHeight = clip.height * baseScale * zoomAmount;
  const origin = (size: number, scaled: number, position: number) =>
    scaled <= size
      ? (size - scaled) / 2
      : Math.min(0, Math.max(size - scaled, size / 2 - position * scaled));
  const box = {
    left: origin(width, scaledWidth, center.x),
    top: origin(height, scaledHeight, center.y),
    width: scaledWidth,
    height: scaledHeight,
  };
  const project = ({ x, y }: { x: number; y: number }) => ({
    x: (box.left + x * box.width) / width,
    y: (box.top + y * box.height) / height,
  });

  const transition = toFrame(
    commands.findLast((item) => item.type === "join")?.value ?? 0,
  );
  function fadeFor(index: number, at: number) {
    if (!transition) return 1;
    const current = segments[index];
    const half = Math.max(1, transition / 2);
    const previous = segments.findLast(
      (item) => item.from < current.from && item.clip !== current.clip,
    );
    const next = segments.find(
      (item) => item.from > current.from && item.clip !== current.clip,
    );
    return Math.max(
      0,
      Math.min(
        1,
        previous ? (at - previous.from - previous.frames) / half : 1,
        next ? (next.from - at - 1) / half : 1,
      ),
    );
  }
  const gain = fadeFor(Math.max(0, segmentIndex), frame);
  const boxes =
    !sourceHidden &&
    commands.some(
      (item) => item.type === "plateMask" && activeAt(item, sourceFrame),
    )
      ? getBoxes(motion.masks, sourceFrame)
      : [];
  const subtitle = motion.captions.findLast(
    (item) =>
      sourceFrame >= toFrame(item.startMs) && sourceFrame < toFrame(item.endMs),
  );

  const effects = clip.id ? timeline?.clipEffects?.[clip.id] : undefined;
  const clipSegments = effects && segments.filter(({ clip }) => clip === segment.clip);
  const first = clipSegments?.[0];
  const last = clipSegments?.at(-1);
  const animation = effects && first && last && animatedLayerStyle(
    effects, frame - first.from, last.from + last.frames - first.from,
  );
  const sizeScale = effects?.size ? effects.size / Math.max(box.width, box.height) : 1;
  const centerX = box.left + box.width / 2;
  const centerY = box.top + box.height / 2;
  const translateX = animation
    ? (animation.x - 0.5) * width + box.width * (animation.shift + 50) / 100
    : 0;
  const translateY = animation ? (animation.y - 0.5) * height + animation.offset : 0;
  const sourceTransform = animation
    ? `translate(${translateX}px, ${translateY}px) ${animation.rotateScale} scale(${sizeScale})`
    : undefined;
  const projectEyes = (point: { x: number; y: number }) => {
    if (!animation) return project(point);
    const x = (point.x - 0.5) * box.width * sizeScale * animation.scaleX;
    const y = (point.y - 0.5) * box.height * sizeScale * animation.scaleY;
    const angle = animation.rotation * Math.PI / 180;
    return {
      x: (centerX + translateX + x * Math.cos(angle) - y * Math.sin(angle)) / width,
      y: (centerY + translateY + x * Math.sin(angle) + y * Math.cos(angle)) / height,
    };
  };

  return (
    <AbsoluteFill
      data-web-composition=""
      style={{ backgroundColor: "#000", overflow: "hidden" }}
    >
      <AbsoluteFill style={{
        transform: sourceTransform,
        transformOrigin: `${centerX}px ${centerY}px`,
        opacity: animation?.opacity,
      }}>
        {segments.map((item, index) => (
          <Sequence
            key={item.from}
            from={item.from}
            durationInFrames={item.frames}
            layout="none"
          >
            <VideoLayer
              segment={item}
              clip={clips[item.clip]}
              box={box}
              commands={commands}
              gain={sourceHidden ? 0 : gain}
              selectable={!sourceHidden}
              transitionGain={(at) => fadeFor(index, at)}
            />
          </Sequence>
        ))}
        {!sourceHidden &&
          visibleOverlays.map(
            (item) =>
              item.kind === "patch" &&
              item.backgroundPatch &&
              item.patchImage &&
              activeAt(item, sourceFrame) && (
                <Img
                  key={item.id}
                  src={item.patchImage}
                  style={{
                    position: "absolute",
                    ...box,
                    opacity: gain,
                    objectFit: "contain",
                    clipPath: patchClipPath(item),
                  }}
                />
              ),
          )}
        {!sourceHidden &&
          visibleOverlays.map((item) => {
            if (item.kind !== "subject" || !activeAt(item, sourceFrame))
              return null;
            const track = item.subjectFrames;
            if (!track || track.clipId !== clip.id) return null;
            const mask =
              track.masks[
                sourceFrame -
                  segment.sourceFrame +
                  segment.clipFrame -
                  track.start
              ];
            if (!mask) return null;
            return (
              <div
                key={item.id}
                data-web-subject-background=""
                style={{
                  position: "absolute",
                  ...box,
                  opacity: gain,
                  pointerEvents: "none",
                  backdropFilter:
                    item.subjectBackground?.fill === "blur"
                      ? `blur(${item.subjectBackground.blurRadius ?? defaultSubjectBlur}px)`
                      : undefined,
                  backgroundColor:
                    item.subjectBackground?.fill === "blur"
                      ? undefined
                      : item.subjectBackground?.color,
                  backgroundImage: item.subjectImage
                    ? "url(" + item.subjectImage + ")"
                    : undefined,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                  maskImage: "url(" + mask + ")",
                  maskSize: "100% 100%",
                  maskRepeat: "no-repeat",
                }}
              />
            );
          })}
        {boxes.map(([y1, x1, y2, x2], index) => {
          const first = project({ x: (x1 - 10) / 1000, y: (y1 - 10) / 1000 });
          const last = project({ x: (x2 + 10) / 1000, y: (y2 + 10) / 1000 });
          return (
            <div
              key={index}
              style={{
                position: "absolute",
                display: "grid",
                gridTemplateColumns: "repeat(8, 1fr)",
                gridTemplateRows: "repeat(3, 1fr)",
                left: first.x * width,
                top: first.y * height,
                width: (last.x - first.x) * width,
                height: (last.y - first.y) * height,
              }}
            >
              {Array.from({ length: 24 }, (_, i) => (
                <span
                  key={i}
                  style={{
                    backgroundColor: ["#252525", "#666", "#444", "#8c8c8c"][
                      (i * 7 + Math.floor(i / 8)) % 4
                    ],
                  }}
                />
              ))}
            </div>
          );
        })}
      </AbsoluteFill>
      {imageLayers}
      <Freeze frame={sourceFrame}>
        {visibleOverlays.map((item) => {
          if (sourceHidden && item.eyeTarget && item.eyeTarget !== "none")
            return null;
          if (
            item.outputTime ||
            item.kind === "patch" ||
            item.kind === "subject"
          )
            return null;
          const start = toFrame(item.startMs);
          const count = toFrame(item.endMs) - start;
          return (
            count > 0 && (
              <Sequence
                key={item.id}
                from={start}
                durationInFrames={count}
                layout="none"
              >
                <Overlay item={item} frames={count} project={projectEyes} />
              </Sequence>
            )
          );
        })}
      </Freeze>
      {outputOverlays}
      {subtitle && (
        <div
          style={{
            position: "absolute",
            left: "8%",
            right: "8%",
            bottom: "9%",
            color: "#fff",
            fontFamily: "system-ui, sans-serif",
            fontWeight: 700,
            fontSize: Math.max(18, width * 0.043),
            textAlign: "center",
            backgroundColor: "#000b",
            borderRadius: 8,
            padding: 12,
          }}
        >
          {subtitle.text}
        </div>
      )}
    </AbsoluteFill>
  );
}
