import { fps, toFrame } from "./edits";

export type Source = Awaited<ReturnType<typeof readVideo>>;

export async function readImage(file: File, signal: AbortSignal) {
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  bitmap.close();
  signal.throwIfAborted();
  return { id: crypto.randomUUID(), file, src: URL.createObjectURL(file), width, height };
}

export type ImageSource = Awaited<ReturnType<typeof readImage>>;

export async function readVideo(file: File, signal: AbortSignal) {
  signal.throwIfAborted();
  const src = URL.createObjectURL(file);
  const video = document.createElement("video");
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  try {
    await new Promise<void>((resolve, reject) => {
      video.preload = "auto";
      video.muted = true;
      deadline.addEventListener("abort", () => reject(deadline.reason), {
        once: true,
      });
      video.onloadeddata = () => resolve();
      video.onerror = () =>
        reject(
          new Error(
            "손상된 영상이거나 이 브라우저에서 지원하지 않는 코덱입니다.",
          ),
        );
      video.src = src;
    });
    const frames = toFrame(video.duration * 1000);
    const durationMs = Math.min(
      Math.ceil(video.duration * 1000),
      Math.floor((frames * 1000) / fps),
    );
    if (
      !video.videoWidth ||
      !video.videoHeight ||
      !Number.isFinite(durationMs) ||
      durationMs < 1 ||
      durationMs > 2_000_000_000
    ) {
      throw new Error("영상 크기 또는 재생 길이를 확인할 수 없습니다.");
    }
    return {
      id: crypto.randomUUID(),
      file,
      src,
      durationMs,
      frames,
      width: Math.ceil(video.videoWidth / 2) * 2,
      height: Math.ceil(video.videoHeight / 2) * 2,
    };
  } catch (error) {
    URL.revokeObjectURL(src);
    throw error;
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}
