import { useLayoutEffect, useRef, useState } from "react";
import { Img, useDelayRender } from "remotion";
import { emojiAssetUrl } from "./emoji-asset-url";

type GifFrame = { bitmap: ImageBitmap; end: number };
type Dimensions = { width: number; height: number };
type Gif = Dimensions & { frames: GifFrame[] };
const gifs = new Map<string, Promise<Gif>>();

function fit({ width, height }: Dimensions, size: number): Dimensions {
  const scale = size / Math.max(width, height);
  return { width: width * scale, height: height * scale };
}

function loadGif(src: string) {
  const cached = gifs.get(src);
  if (cached) return cached;
  const loading = (async () => {
    const response = await fetch(src);
    if (!response.ok) throw new Error(`이모티콘을 불러올 수 없습니다. (${response.status})`);
    const data = await response.arrayBuffer();
    const header = new DataView(data);
    const width = header.getUint16(6, true);
    const height = header.getUint16(8, true);
    if (!width || !height) throw new Error("GIF 이모티콘의 크기가 올바르지 않습니다.");
    const decoder = new ImageDecoder({ data, type: "image/gif" });
    const frames: GifFrame[] = [];
    let end = 0;
    try {
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack?.frameCount ?? 0;
      for (let frameIndex = 0; frameIndex < count; frameIndex++) {
        const { image } = await decoder.decode({ frameIndex });
        try {
          end += (image.duration || 100_000) / 1000;
          const resize = Math.max(image.displayWidth, image.displayHeight) > 320
            ? { resizeWidth: Math.max(1, Math.round(image.displayWidth * 320 / Math.max(image.displayWidth, image.displayHeight))) }
            : undefined;
          frames.push({ bitmap: await createImageBitmap(image, resize), end });
        } finally {
          image.close();
        }
      }
      if (!frames.length) throw new Error("재생할 GIF 프레임이 없습니다.");
      return { width, height, frames };
    } catch (error) {
      frames.forEach(({ bitmap }) => bitmap.close());
      throw error;
    } finally {
      decoder.close();
    }
  })();
  gifs.set(src, loading);
  void loading.catch(() => gifs.delete(src));
  return loading;
}

function AnimatedEmoji({ src, label, size, elapsedMs }: {
  src: string; label: string; size: number; elapsedMs: number;
}) {
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const handle = useRef<number | undefined>(undefined);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [gif, setGif] = useState<Gif>();
  useLayoutEffect(() => {
    const pending = delayRender(`GIF 이모티콘 준비: ${label}`);
    handle.current = pending;
    let active = true;
    loadGif(src).then((loaded) => {
      if (active) setGif(loaded);
    }, (error: unknown) => {
      if (active) cancelRender(error instanceof Error ? error : new Error(String(error)));
    });
    return () => {
      active = false;
      if (handle.current === pending) continueRender(pending);
    };
  }, [src, label, delayRender, continueRender, cancelRender]);

  useLayoutEffect(() => {
    if (!gif || !canvas.current) return;
    const { frames } = gif;
    const elapsed = elapsedMs % frames[frames.length - 1].end;
    const { bitmap } = frames.find(({ end }) => elapsed < end) ?? frames[0];
    const dimensions = fit(gif, size);
    const width = Math.max(1, Math.round(dimensions.width * 2));
    const height = Math.max(1, Math.round(dimensions.height * 2));
    canvas.current.width = width;
    canvas.current.height = height;
    canvas.current.getContext("2d")?.drawImage(bitmap, 0, 0, width, height);
    if (handle.current !== undefined) {
      continueRender(handle.current);
      handle.current = undefined;
    }
  }, [gif, size, elapsedMs, continueRender]);

  return <canvas ref={canvas} role="img" aria-label={label}
    style={{ ...(gif ? fit(gif, size) : { width: size, height: size }), verticalAlign: "middle" }} />;
}

function StillEmoji({ src, label, size, render }: {
  src: string; label: string; size: number; render: boolean;
}) {
  const [dimensions, setDimensions] = useState<Dimensions>();
  const style = {
    ...(dimensions ? fit(dimensions, size) : { width: size, height: size }),
    objectFit: "contain" as const,
    verticalAlign: "middle" as const,
  };
  const props = {
    src, alt: label, style,
    onLoad: (event: React.SyntheticEvent<HTMLImageElement>) => {
      const { naturalWidth, naturalHeight } = event.currentTarget;
      if (naturalWidth && naturalHeight) {
        setDimensions({ width: naturalWidth, height: naturalHeight });
      }
    },
  };
  return render ? <Img {...props} /> : <img {...props} />;
}

export function EmojiAsset({ asset, label, size, elapsedMs }: {
  asset: string; label: string; size: number; elapsedMs?: number;
}) {
  const src = emojiAssetUrl(asset);
  if (elapsedMs !== undefined && /\.gif$/i.test(asset) && typeof ImageDecoder !== "undefined") {
    return <AnimatedEmoji key={src} src={src} label={label} size={size} elapsedMs={elapsedMs} />;
  }
  return <StillEmoji key={src} src={src} label={label} size={size} render={elapsedMs !== undefined} />;
}
