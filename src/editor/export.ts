import { ALL_FORMATS, BlobSource, Input } from "mediabunny";
import { fps } from "./edits";
import { compileTimeline } from "./timeline";
import type { Source } from "./media";
import {
  TimelineVideo,
  type TimelineVideoProps,
} from "../remotion/TimelineVideo";

export async function exportVideo(
  sources: Source[],
  props: TimelineVideoProps,
  signal: AbortSignal,
  update: (progress: number) => void,
) {
  const { canRenderMediaOnWeb, renderMediaOnWeb } =
    await import("@remotion/web-renderer");
  signal.throwIfAborted();
  const { width, height, frames, visibleSegments } = compileTimeline(
    props.clips,
    props.commands,
    fps,
    props.timeline,
  );
  const audible = await Promise.all(
    [...new Set(visibleSegments.map(({ clip }) => clip))].map(async (clip) => {
      const input = new Input({
        formats: ALL_FORMATS,
        source: new BlobSource(sources[clip].file),
      });
      try {
        return (await input.getPrimaryAudioTrack()) !== null;
      } finally {
        input.dispose();
      }
    }),
  );
  const muted = !audible.some(Boolean);
  signal.throwIfAborted();
  const encoding = muted
    ? ({ container: "mp4", videoCodec: "h264", muted } as const)
    : ({
        container: "mp4",
        videoCodec: "h264",
        audioCodec: "aac",
        muted,
      } as const);
  const check = await canRenderMediaOnWeb({ ...encoding, width, height });
  signal.throwIfAborted();
  if (!check.canRender) {
    throw new Error(
      "이 환경에서는 MP4(H.264/AAC)를 내보낼 수 없습니다. " +
        check.issues.map((issue) => issue.message).join(" "),
    );
  }
  const { getBlob } = await renderMediaOnWeb({
    ...encoding,
    signal,
    composition: {
      defaultProps: props,
      id: "EditedVideo",
      component: TimelineVideo,
      width,
      height,
      fps,
      durationInFrames: frames,
    },
    inputProps: props,
    onProgress: ({ progress }) => update(progress),
  });
  const blob = await getBlob();
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download =
    sources[visibleSegments[0]?.clip ?? 0].file.name.replace(/\.[^.]+$/, "") +
    "-edited.mp4";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
