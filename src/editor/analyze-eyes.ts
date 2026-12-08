import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import { ALL_FORMATS, BlobSource, CanvasSink, Input } from "mediabunny";
import { fps } from "./edits";
import type { EyePoint, EyeTrack } from "./eye-track";
import type { Source } from "./media";

const wasm =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
const model =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const sampleStep = 2;

export async function analyzeEyes(
  source: Source,
  from: number,
  to: number,
  signal: AbortSignal,
  allowMissing = false,
): Promise<EyeTrack> {
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(source.file),
  });
  let detector: FaceLandmarker | undefined;
  try {
    signal.throwIfAborted();
    const video = await input.getPrimaryVideoTrack();
    if (!video || !(await video.canDecode())) {
      throw new Error(
        "이 브라우저에서 영상 프레임을 눈 추적용으로 디코딩할 수 없습니다.",
      );
    }

    try {
      const files = await FilesetResolver.forVisionTasks(wasm);
      signal.throwIfAborted();
      const response = await fetch(model, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      });
      if (!response.ok) throw new Error("Model download failed");
      const modelAssetBuffer = new Uint8Array(await response.arrayBuffer());
      detector = await FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetBuffer, delegate: "CPU" },
        runningMode: "VIDEO",
        numFaces: 1,
      });
    } catch {
      signal.throwIfAborted();
      throw new Error(
        "눈 추적 모델을 불러오지 못했습니다. 브라우저의 인터넷 연결을 확인해 주세요.",
      );
    }

    const scale = Math.min(1, 640 / Math.max(source.width, source.height));
    const sink = new CanvasSink(video, {
      width: Math.max(1, Math.round(source.width * scale)),
      height: Math.max(1, Math.round(source.height * scale)),
      fit: "contain",
      poolSize: 2,
    });
    const offset = Math.min(0, await input.getFirstTimestamp());
    function* timestamps() {
      for (let frame = from; frame < to; frame += sampleStep) {
        signal.throwIfAborted();
        yield offset + frame / fps;
      }
    }
    const samples: EyeTrack["samples"] = [];
    const point = (landmark?: EyePoint) =>
      landmark &&
      Number.isFinite(landmark.x) &&
      Number.isFinite(landmark.y) &&
      landmark.x >= 0 &&
      landmark.x <= 1 &&
      landmark.y >= 0 &&
      landmark.y <= 1
        ? { x: landmark.x, y: landmark.y }
        : null;
    for await (const current of sink.canvasesAtTimestamps(timestamps())) {
      signal.throwIfAborted();
      const time = (samples.length * sampleStep * 1000) / fps;
      const face =
        current &&
        detector.detectForVideo(current.canvas, time).faceLandmarks[0];
      // MediaPipe iris centers are labeled from the subject's point of view.
      const rightEye = point(face ? face[468] : undefined);
      const leftEye = point(face ? face[473] : undefined);
      samples.push(leftEye && rightEye ? { leftEye, rightEye } : null);
      if (samples.length % 4 === 0)
        await new Promise<void>((resume) => window.setTimeout(resume, 0));
    }
    signal.throwIfAborted();
    if (!allowMissing && !samples.some(Boolean)) {
      throw new Error(
        "요청한 구간에서 눈을 찾지 못했습니다. 얼굴과 눈이 보이는 구간을 지정해 주세요.",
      );
    }
    return { step: sampleStep, samples };
  } finally {
    detector?.close();
    input.dispose();
  }
}
