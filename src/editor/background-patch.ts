import { ALL_FORMATS, BlobSource, CanvasSink, Input } from "mediabunny";
import { fps } from "./edits";
import type { Source } from "./media";

export async function captureBackground(
  source: Source,
  frame: number,
  signal: AbortSignal,
) {
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(source.file),
  });
  try {
    signal.throwIfAborted();
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode()))
      throw new Error("참조 프레임을 읽을 수 없습니다.");
    const sink = new CanvasSink(track, { width: Math.min(source.width, 1280) });
    const sample = await sink.getCanvas(
      (await track.getFirstTimestamp()) + frame / fps,
    );
    signal.throwIfAborted();
    if (!sample)
      throw new Error(
        "참조 프레임을 읽을 수 없습니다. 다른 시각을 선택하세요.",
      );
    const canvas = document.createElement("canvas");
    canvas.width = sample.canvas.width;
    canvas.height = sample.canvas.height;
    canvas.getContext("2d")!.drawImage(sample.canvas, 0, 0);
    return canvas.toDataURL("image/jpeg", 0.9);
  } finally {
    input.dispose();
  }
}
