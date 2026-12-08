import type { OverlayData } from "./edits";

export type EyePoint = { x: number; y: number };
export type EyeSample = { leftEye: EyePoint; rightEye: EyePoint } | null;
export type EyeTrack = { step: number; samples: EyeSample[] };
export type RenderOverlay = OverlayData & {
  eyeTrack?: EyeTrack;
  eyeOffset?: EyePoint;
  patchImage?: string;
  subjectImage?: string;
  subjectFrames?: {
    clipId: string;
    start: number;
    masks: (string | undefined)[];
  };
};

export function followsEyes(item: OverlayData) {
  return Boolean(item.eyeTarget && item.eyeTarget !== "none");
}

export function trackedPosition(
  item: RenderOverlay,
  frame: number,
): EyePoint | null {
  if (!item.eyeTarget || item.eyeTarget === "none") return item.position;
  if (!item.eyeTrack) return null;

  const { samples, step } = item.eyeTrack;
  const offset = frame / step;
  const index = Math.floor(offset);
  const current = samples[index];
  if (!current) return null;

  const eye = item.eyeTarget;
  const position = (sample: NonNullable<EyeSample>) =>
    eye === "eyes"
      ? {
          x: (sample.leftEye.x + sample.rightEye.x) / 2,
          y: (sample.leftEye.y + sample.rightEye.y) / 2,
        }
      : sample[eye];
  const start = position(current);
  const progress = offset - index;
  if (progress === 0 || index === samples.length - 1) return start;
  const next = samples[index + 1];
  if (!next) return null;
  const end = position(next);
  return {
    x: start.x + (end.x - start.x) * progress,
    y: start.y + (end.y - start.y) * progress,
  };
}

export function editMetadata(item: RenderOverlay): OverlayData {
  if (
    !item.eyeTrack &&
    !item.eyeOffset &&
    !item.patchImage &&
    !item.subjectFrames &&
    !item.subjectImage
  )
    return item;
  const metadata = { ...item };
  delete metadata.eyeTrack;
  delete metadata.eyeOffset;
  delete metadata.patchImage;
  delete metadata.subjectImage;
  delete metadata.subjectFrames;
  return metadata;
}
