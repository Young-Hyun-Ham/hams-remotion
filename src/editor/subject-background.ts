import { FilesetResolver, InteractiveSegmenter } from "@mediapipe/tasks-vision";
import { ALL_FORMATS, BlobSource, CanvasSink, Input } from "mediabunny";
import { fps } from "./edits";
import type { EyePoint, RenderOverlay } from "./eye-track";
import type { Source } from "./media";

const wasm =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
const model =
  "https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite";
const selectionError =
  "선택한 프레임에서 인물 윤곽을 찾지 못했습니다. 배경과 겹치지 않는 몸통 안쪽을 다시 클릭하세요.";

export async function readSubjectImage(file: File) {
  if (file.size > 15 * 1024 * 1024)
    throw new Error("배경 이미지는 15MB 이하로 선택하세요.");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(
      "배경 이미지를 읽을 수 없습니다. JPG, PNG 또는 WebP로 선택하세요.",
    );
  });
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.9);
  } finally {
    bitmap.close();
  }
}

type ConfidenceMask = { width: number; height: number; values: Float32Array };
type TrackedSubject = {
  mask: ConfidenceMask;
  point: EyePoint;
  area: number;
  width: number;
  height: number;
};

function measureSubject(
  mask: ConfidenceMask,
  previous?: TrackedSubject,
  minOverlap = 0.45,
): TrackedSubject | undefined {
  const confidence = mask.values;
  let count = 0;
  let sumX = 0;
  let sumY = 0;
  let intersection = 0;
  let left = mask.width;
  let right = 0;
  let top = mask.height;
  let bottom = 0;
  for (let index = 0; index < confidence.length; index++) {
    if (confidence[index] < 0.6) continue;
    const x = index % mask.width;
    const y = Math.floor(index / mask.width);
    count++;
    sumX += x;
    sumY += y;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    if (previous && previous.mask.values[index] >= 0.5) intersection++;
  }
  if (count < 16 || count > confidence.length * 0.96) return undefined;
  if (
    previous &&
    (intersection < Math.max(count, previous.area) * minOverlap ||
      count > previous.area * 2.5 ||
      count < previous.area * 0.45)
  )
    return undefined;
  const centerX = sumX / count;
  const centerY = sumY / count;
  let best = Infinity;
  let nearest = 0;
  for (let index = 0; index < confidence.length; index++) {
    if (confidence[index] < 0.6) continue;
    const distance =
      ((index % mask.width) - centerX) ** 2 +
      (Math.floor(index / mask.width) - centerY) ** 2;
    if (distance < best) {
      best = distance;
      nearest = index;
    }
  }
  return {
    mask,
    area: count,
    width: (right - left + 1) / mask.width,
    height: (bottom - top + 1) / mask.height,
    point: {
      x: ((nearest % mask.width) + 0.5) / mask.width,
      y: (Math.floor(nearest / mask.width) + 0.5) / mask.height,
    },
  };
}

function findSubject(
  segmenter: InteractiveSegmenter,
  canvas: HTMLCanvasElement | OffscreenCanvas,
  point: EyePoint,
  previous: TrackedSubject | undefined,
  retry: boolean,
  signal: AbortSignal,
) {
  const dx = previous ? Math.min(previous.width / 3, 0.13) : 0.025;
  const dy = previous ? Math.min(previous.height / 3, 0.13) : 0.025;
  const candidates = retry
    ? [
        point,
        { x: point.x - dx, y: point.y },
        { x: point.x + dx, y: point.y },
        { x: point.x, y: point.y - dy },
        { x: point.x, y: point.y + dy },
      ]
    : [point];
  for (const candidate of candidates) {
    if (
      candidate.x < 0 ||
      candidate.x > 1 ||
      candidate.y < 0 ||
      candidate.y > 1
    )
      continue;
    signal.throwIfAborted();
    let mask: ConfidenceMask | undefined;
    segmenter.segment(
      canvas,
      { keypoint: candidate },
      ({ confidenceMasks }) => {
        const foreground = confidenceMasks?.at(-1);
        if (foreground)
          mask = {
            width: foreground.width,
            height: foreground.height,
            values: foreground.getAsFloat32Array().slice(),
          };
      },
    );
    if (!mask) throw new Error("인물 분리 마스크를 만들 수 없습니다.");
    const subject = measureSubject(mask, previous);
    if (subject) return subject;
  }
}

function hasImageDetail(
  context: CanvasRenderingContext2D,
  frame: HTMLCanvasElement | OffscreenCanvas,
) {
  const { width, height } = context.canvas;
  context.drawImage(frame, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  // A blank frame can still yield a plausible mask from a prompt point.
  for (let i = 4; i < pixels.length; i += 4) {
    if (
      Math.abs(pixels[i] - pixels[0]) +
        Math.abs(pixels[i + 1] - pixels[1]) +
        Math.abs(pixels[i + 2] - pixels[2]) >
      18
    )
      return true;
  }
  return false;
}

const motionWidth = 96;
const motionHeight = 96;

function readLuminance(
  context: CanvasRenderingContext2D,
  frame: HTMLCanvasElement | OffscreenCanvas,
) {
  context.drawImage(frame, 0, 0, motionWidth, motionHeight);
  const rgba = context.getImageData(0, 0, motionWidth, motionHeight).data;
  return Uint8Array.from(
    { length: motionWidth * motionHeight },
    (_, i) => (rgba[i * 4] * 3 + rgba[i * 4 + 1] * 6 + rgba[i * 4 + 2]) / 10,
  );
}

function isSceneChange(before: Uint8Array, after: Uint8Array) {
  let changed = 0;
  for (let i = 0; i < before.length; i++) {
    if (Math.abs(before[i] - after[i]) > 50) changed++;
  }
  return changed > before.length * 0.65;
}

function matchPoint(
  before: Uint8Array,
  after: Uint8Array,
  x: number,
  y: number,
) {
  let best = 15;
  let point: EyePoint | undefined;
  for (let dy = -7; dy <= 7; dy++) {
    for (let dx = -7; dx <= 7; dx++) {
      if (
        x + dx < 2 ||
        x + dx >= motionWidth - 2 ||
        y + dy < 2 ||
        y + dy >= motionHeight - 2
      )
        continue;
      let difference = 0;
      for (let row = -2; row <= 2; row++) {
        for (let col = -2; col <= 2; col++) {
          const index = (y + row) * motionWidth + x + col;
          difference += Math.abs(
            before[index] - after[index + dy * motionWidth + dx],
          );
        }
      }
      const score = difference / 25 + Math.hypot(dx, dy) * 0.15;
      if (score < best) {
        best = score;
        point = { x: x + dx, y: y + dy };
      }
    }
  }
  return point;
}

function predictSubject(
  subject: TrackedSubject,
  before: Uint8Array,
  after: Uint8Array,
) {
  const { mask } = subject;
  const matches: EyePoint[] = [];
  for (let y = 3; y < motionHeight - 3; y += 6) {
    for (let x = 3; x < motionWidth - 3; x += 6) {
      if (
        mask.values[
          Math.floor((y * mask.height) / motionHeight) * mask.width +
            Math.floor((x * mask.width) / motionWidth)
        ] < 0.8
      )
        continue;
      const index = y * motionWidth + x;
      if (
        Math.abs(before[index - 2] - before[index + 2]) +
          Math.abs(
            before[index - 2 * motionWidth] - before[index + 2 * motionWidth],
          ) <
        22
      )
        continue;
      const next = matchPoint(before, after, x, y);
      const back = next && matchPoint(after, before, next.x, next.y);
      if (next && back && Math.hypot(back.x - x, back.y - y) <= 1.5) {
        matches.push({ x: next.x - x, y: next.y - y });
      }
    }
  }
  if (matches.length < 3) return undefined;
  const median = (axis: keyof EyePoint) =>
    matches.map((point) => point[axis]).sort((a, b) => a - b)[
      Math.floor(matches.length / 2)
    ];
  const dx = median("x");
  const dy = median("y");
  if (
    matches.filter((point) => Math.hypot(point.x - dx, point.y - dy) <= 2)
      .length <
    matches.length * 0.6
  )
    return undefined;
  const shiftX = Math.round((dx * mask.width) / motionWidth);
  const shiftY = Math.round((dy * mask.height) / motionHeight);
  const values = new Float32Array(mask.values.length);
  for (
    let y = Math.max(0, shiftY);
    y < Math.min(mask.height, mask.height + shiftY);
    y++
  ) {
    const start = Math.max(0, -shiftX);
    const end = Math.min(mask.width, mask.width - shiftX);
    const row = (y - shiftY) * mask.width;
    values.set(
      mask.values.subarray(row + start, row + end),
      y * mask.width + start + shiftX,
    );
  }
  return measureSubject({ ...mask, values });
}

export async function prepareSubjectFrames(
  source: Source,
  options: {
    seed: number;
    start: number;
    end: number;
    point: EyePoint;
    onProgress?: (progress: number) => void;
  },
  signal: AbortSignal,
): Promise<NonNullable<RenderOverlay["subjectFrames"]>> {
  const { seed, start, end, onProgress } = options;
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(source.file),
  });
  let segmenter: InteractiveSegmenter | undefined;
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode()))
      throw new Error("인물을 분석할 영상 프레임을 읽을 수 없습니다.");
    const files = await FilesetResolver.forVisionTasks(wasm);
    signal.throwIfAborted();
    const response = await fetch(model, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    }).catch(() => {
      throw new Error(
        "인물 분리 모델을 다운로드할 수 없습니다. 인터넷 연결을 확인하세요.",
      );
    });
    if (!response.ok)
      throw new Error("인물 분리 모델을 다운로드할 수 없습니다.");
    segmenter = await InteractiveSegmenter.createFromOptions(files, {
      baseOptions: {
        modelAssetBuffer: new Uint8Array(await response.arrayBuffer()),
        delegate: "CPU",
      },
      outputConfidenceMasks: true,
    });
    signal.throwIfAborted();

    const width = Math.min(source.width, 384);
    const height = Math.max(
      1,
      Math.round((source.height * width) / source.width),
    );
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!;
    const pixels = context.createImageData(width, height);
    const detail = document.createElement("canvas");
    detail.width = 16;
    detail.height = 16;
    const detailContext = detail.getContext("2d", {
      willReadFrequently: true,
    })!;
    const motionCanvas = document.createElement("canvas");
    motionCanvas.width = motionWidth;
    motionCanvas.height = motionHeight;
    const motionContext = motionCanvas.getContext("2d", {
      willReadFrequently: true,
    })!;
    const sink = new CanvasSink(track, { width });
    const firstTimestamp = await track.getFirstTimestamp();
    const masks: (string | undefined)[] = Array(end - start).fill(undefined);
    let frame = seed;
    let previous: TrackedSubject | undefined;
    let previousImage: Uint8Array | undefined;
    let lastDetection = seed;
    const timestamps = function* () {
      for (let index = seed; index < end; index++)
        yield firstTimestamp + index / fps;
    };
    const writeMask = (frame: number, subject: TrackedSubject) => {
      if (frame < start) return;
      const { mask } = subject;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const foreground =
            mask.values[
              Math.floor((y * mask.height) / height) * mask.width +
                Math.floor((x * mask.width) / width)
            ];
          const alpha = Math.max(0, Math.min(1, (0.7 - foreground) / 0.35));
          pixels.data[(y * width + x) * 4 + 3] = Math.round(alpha * 255);
        }
      }
      context.putImageData(pixels, 0, 0);
      masks[frame - start] = canvas.toDataURL("image/png");
    };
    const gaps: { frame: number; image: Uint8Array }[] = [];
    for await (const sample of sink.canvasesAtTimestamps(timestamps())) {
      signal.throwIfAborted();
      let subject: TrackedSubject | undefined;
      if (sample && hasImageDetail(detailContext, sample.canvas)) {
        const image = readLuminance(motionContext, sample.canvas);
        if (
          previousImage &&
          isSceneChange(gaps.at(-1)?.image ?? previousImage, image)
        )
          break;
        const predicted =
          previous &&
          previousImage &&
          predictSubject(previous, previousImage, image);
        if (frame === seed) {
          subject = findSubject(
            segmenter,
            sample.canvas,
            options.point,
            undefined,
            false,
            signal,
          );
        } else if (previous) {
          const reference = predicted ?? previous;
          if (
            !predicted ||
            gaps.length ||
            frame - lastDetection >= 3 ||
            frame === start ||
            frame === end - 1
          ) {
            subject = findSubject(
              segmenter,
              sample.canvas,
              reference.point,
              reference,
              true,
              signal,
            );
            if (subject) lastDetection = frame;
          } else {
            subject = predicted;
          }
        }
        if (subject) {
          if (previous && previousImage && gaps.length) {
            let forward: TrackedSubject | undefined = previous;
            let before = previousImage;
            const forwardMasks = gaps.map((gap) => {
              forward = forward && predictSubject(forward, before, gap.image);
              before = gap.image;
              return forward;
            });
            let backward: TrackedSubject | undefined = subject;
            let after: Uint8Array = image;
            for (let index = gaps.length - 1; index >= 0; index--) {
              const gap = gaps[index];
              backward = backward && predictSubject(backward, after, gap.image);
              after = gap.image;
              const candidate = forwardMasks[index];
              if (
                backward &&
                candidate &&
                measureSubject(backward.mask, candidate, 0.65)
              ) {
                writeMask(gap.frame, backward);
              }
            }
          }
          gaps.length = 0;
          previous = subject;
          previousImage = image;
          writeMask(frame, subject);
        } else {
          gaps.push({ frame, image });
        }
      } else if (frame !== seed) {
        break;
      }
      if (gaps.length > 2) break;
      if (frame === seed && !subject) throw new Error(selectionError);
      frame++;
      onProgress?.((frame - seed) / (end - seed));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    return { clipId: source.id, start, masks };
  } finally {
    segmenter?.close();
    input.dispose();
  }
}
