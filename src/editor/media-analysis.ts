import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  CanvasSink,
  Input,
} from "mediabunny";
import { analyzeEyes } from "./analyze-eyes";
import { fps, toFrame } from "./edits";
import type { Source } from "./media";
import {
  clipOrder,
  type Box,
  type Caption,
  type MediaCommand,
  type MotionData,
} from "./timeline";

const sceneStep = 10;
const pcmRate = 16_000;
const chunkSeconds = 20;

function wavBase64(samples: Int16Array) {
  const data = new ArrayBuffer(44 + samples.length * 2);
  const header = new DataView(data);
  for (const [offset, value] of [
    [0, "RIFF"],
    [8, "WAVEfmt "],
    [36, "data"],
  ] as const) {
    for (let index = 0; index < value.length; index++)
      header.setUint8(offset + index, value.charCodeAt(index));
  }
  header.setUint32(4, data.byteLength - 8, true);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, pcmRate, true);
  header.setUint32(28, pcmRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(40, samples.length * 2, true);
  samples.forEach((value, index) =>
    header.setInt16(44 + index * 2, value, true),
  );
  const bytes = new Uint8Array(data);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

async function frameJpeg(canvas: HTMLCanvasElement | OffscreenCanvas) {
  const output = document.createElement("canvas");
  output.width = canvas.width;
  output.height = canvas.height;
  output.getContext("2d")!.drawImage(canvas, 0, 0);
  return output.toDataURL("image/jpeg", 0.65).split(",")[1];
}

export async function prepareMotion(
  sources: Source[],
  commands: MediaCommand[],
  endpoint: string,
  signal: AbortSignal,
): Promise<MotionData> {
  const motion: MotionData = { centers: [], masks: [], captions: [] };
  const follow = commands.some(
    (item) =>
      item.type === "faceZoom" || (item.type === "aspect" && item.followFace),
  );
  const masks = commands.filter((item) => item.type === "plateMask");
  const captions = commands.filter((item) => item.type === "captions");
  const order = clipOrder(commands, sources.length);
  if (!follow && !masks.length && !captions.length) return motion;

  async function request(body: object) {
    const response = await fetch(endpoint.replace(/suggest$/, "analyze"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error ?? "미디어 분석에 실패했습니다.");
    return result;
  }
  let base = 0;
  for (const index of order) {
    signal.throwIfAborted();
    const source = sources[index];
    const localIntervals = (items: MediaCommand[]) =>
      items.flatMap((item) => {
        const start = Math.max(0, toFrame(item.startMs ?? 0) - base);
        const end = Math.min(
          source.frames,
          item.endMs === undefined ? source.frames : toFrame(item.endMs) - base,
        );
        return start < end ? [{ start, end, item }] : [];
      });
    if (follow) {
      const ranges = localIntervals(
        commands.filter(
          (item) =>
            item.type === "faceZoom" ||
            (item.type === "aspect" && item.followFace),
        ),
      );
      for (const { start, end } of ranges) {
        const track = await analyzeEyes(source, start, end, signal, true);
        track.samples.forEach((sample, i) => {
          if (sample)
            motion.centers.push({
              frame: base + start + i * track.step,
              x: (sample.leftEye.x + sample.rightEye.x) / 2,
              y: (sample.leftEye.y + sample.rightEye.y) / 2,
            });
        });
      }
    }
    const maskRanges = localIntervals(masks);
    const captionRanges = localIntervals(captions);
    if (maskRanges.length || captionRanges.length) {
      const input = new Input({
        formats: ALL_FORMATS,
        source: new BlobSource(source.file),
      });
      try {
        if (maskRanges.length) {
          const track = await input.getPrimaryVideoTrack();
          if (!track || !(await track.canDecode()))
            throw new Error("번호판 분석용 영상 프레임을 읽을 수 없습니다.");
          const sink = new CanvasSink(track, {
            width: Math.min(640, source.width),
            poolSize: 2,
          });
          for (const { start, end } of maskRanges) {
            const frames = Array.from(
              { length: Math.ceil((end - start) / sceneStep) },
              (_, n) => start + n * sceneStep,
            );
            const batch: { frame: number; jpeg: string }[] = [];
            async function flush() {
              if (!batch.length) return;
              const result: { frames: { index: number; boxes: Box[] }[] } =
                await request({
                  type: "plates",
                  images: batch.map((item) => item.jpeg),
                });
              for (const item of result.frames)
                motion.masks.push({
                  frame: base + batch[item.index].frame,
                  boxes: item.boxes,
                });
              batch.length = 0;
            }
            let i = 0;
            for await (const value of sink.canvasesAtTimestamps(
              frames.map((frame) => frame / fps),
            )) {
              signal.throwIfAborted();
              const frame = frames[i++];
              if (value)
                batch.push({ frame, jpeg: await frameJpeg(value.canvas) });
              else motion.masks.push({ frame: base + frame, boxes: [] });
              if (batch.length === 6) await flush();
            }
            await flush();
          }
        }

        if (captionRanges.length) {
          const track = await input.getPrimaryAudioTrack();
          if (track) {
            if (!(await track.canDecode()))
              throw new Error("자동 자막용 오디오를 디코딩할 수 없습니다.");
            const sink = new AudioBufferSink(track);
            for (const { start, end, item } of captionRanges) {
              for (
                let chunk = start / fps;
                chunk < end / fps;
                chunk += chunkSeconds
              ) {
                signal.throwIfAborted();
                const stop = Math.min(chunk + chunkSeconds, end / fps);
                const pcm = new Int16Array(Math.ceil((stop - chunk) * pcmRate));
                let hasSound = false;
                for await (const { buffer, timestamp } of sink.buffers(
                  chunk,
                  stop,
                )) {
                  signal.throwIfAborted();
                  const channels = Array.from(
                    { length: buffer.numberOfChannels },
                    (_, i) => buffer.getChannelData(i),
                  );
                  const first = Math.max(
                    0,
                    Math.ceil((timestamp - chunk) * pcmRate),
                  );
                  const last = Math.min(
                    pcm.length,
                    Math.ceil((timestamp + buffer.duration - chunk) * pcmRate),
                  );
                  for (let i = first; i < last; i++) {
                    const at = Math.min(
                      buffer.length - 1,
                      Math.max(
                        0,
                        Math.round(
                          (chunk + i / pcmRate - timestamp) * buffer.sampleRate,
                        ),
                      ),
                    );
                    const sample =
                      channels.reduce(
                        (value, channel) => value + channel[at],
                        0,
                      ) / channels.length;
                    pcm[i] = Math.round(
                      Math.max(-1, Math.min(1, sample)) * 32767,
                    );
                    if (Math.abs(pcm[i]) > 32) hasSound = true;
                  }
                }
                if (!hasSound) continue;
                const result: { captions: Caption[] } = await request({
                  type: "captions",
                  durationMs: Math.ceil((stop - chunk) * 1000),
                  language: item.language,
                  audio: wavBase64(pcm),
                });
                const offset = Math.round((base / fps + chunk) * 1000);
                motion.captions.push(
                  ...result.captions.map((cue) => ({
                    ...cue,
                    startMs: cue.startMs + offset,
                    endMs: cue.endMs + offset,
                  })),
                );
              }
            }
          }
        }
      } finally {
        input.dispose();
      }
    }
    base += source.frames;
  }
  if (masks.length && !motion.masks.some((item) => item.boxes.length))
    throw new Error("요청한 구간에서 차량 번호판을 찾지 못했습니다.");
  if (captions.length && !motion.captions.length)
    throw new Error("요청한 구간에서 자막으로 만들 음성을 찾지 못했습니다.");
  if (
    commands.some((item) => item.type === "faceZoom") &&
    !motion.centers.length
  )
    throw new Error("확대할 얼굴을 찾지 못했습니다.");
  motion.centers.sort((a, b) => a.frame - b.frame);
  motion.masks.sort((a, b) => a.frame - b.frame);
  motion.captions.sort((a, b) => a.startMs - b.startMs);
  return motion;
}
