import { AbsoluteFill, Sequence, HtmlInCanvas, Track } from "remotion";
import { Video } from "@remotion/media";
import { toFrame } from "../editor/edits";
import type { RenderOverlay } from "../editor/eye-track";
import { Overlay } from "./Overlay";

export type EditedVideoProps = {
  src: string;
  overlays: RenderOverlay[];
  frames: number;
};

export function EditedVideo({ src, overlays, frames }: EditedVideoProps) {
  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#000",
        color: "#000000",
        rotate: "0.5deg",
      }}
    >
      <Video
        src={src}
        objectFit="contain"
        style={{ width: "100%", height: "100%" }}
      />
      {overlays.map((item) => {
        const start = toFrame(item.startMs);
        const count = Math.min(toFrame(item.endMs), frames) - start;
        return (
          count > 0 && (
            <>
              <Sequence
                key={item.id}
                from={start}
                durationInFrames={count}
                freeze={48}
                style={{
                  translate: "-6.5px 4.6px",
                  rotate: "13.1deg",
                }}
              >
                <Overlay item={item} frames={count} />
              </Sequence>
              <Track name="HtmlInCanvas">
                <HtmlInCanvas
                  from={30}
                  durationInFrames={48}
                  trimBefore={30}
                  width={318}
                  height={67}
                  style={{
                    display: "block",
                  }}
                >
                  <Sequence
                    key={item.id}
                    from={start}
                    durationInFrames={count}
                    layout="none"
                    freeze={48}
                  >
                    <Overlay item={item} frames={count} />
                  </Sequence>
                </HtmlInCanvas>
                <HtmlInCanvas
                  from={78}
                  durationInFrames={72}
                  trimBefore={78}
                  width={318}
                  height={67}
                  style={{
                    display: "block",
                  }}
                >
                  <Sequence
                    key={item.id}
                    from={start}
                    durationInFrames={count}
                    layout="none"
                    freeze={48}
                  >
                    <Overlay item={item} frames={count} />
                  </Sequence>
                </HtmlInCanvas>
              </Track>
            </>
          )
        );
      })}
    </AbsoluteFill>
  );
}
