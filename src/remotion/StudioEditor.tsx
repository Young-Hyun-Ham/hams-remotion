import { useEffect, useLayoutEffect } from "react";
import { Composition, useCurrentFrame } from "remotion";
import { goToComposition, pause, seek } from "@remotion/studio";
import App from "../App";
import { fps } from "../editor/edits";
import { compileTimeline } from "../editor/timeline";
import { TimelineVideo, type TimelineVideoProps } from "./TimelineVideo";
import type { Source } from "../editor/media";
import { EditedVideo } from "./EditedVideo";

const compositionId = "LocalVideoAI";
let studioFrame = 0;

function StudioVideo(props: TimelineVideoProps) {
  const frame = useCurrentFrame();
  useLayoutEffect(() => {
    studioFrame = frame;
  }, [frame]);
  return <TimelineVideo {...props} />;
}

function StudioCanvas({
  source,
  project,
}: {
  source?: Source;
  project: TimelineVideoProps;
}) {
  const sourceId = source?.id;
  useEffect(() => {
    if (!sourceId) return;
    goToComposition(compositionId);
    pause();
    seek(0);
    studioFrame = 0;
  }, [sourceId]);

  const layout = project.clips.length
    ? compileTimeline(project.clips, project.commands, fps, project.timeline)
    : undefined;
  return (
    <>
      <Composition
        id={compositionId}
        component={StudioVideo}
        width={layout?.width ?? 1920}
        height={layout?.height ?? 1080}
        fps={fps}
        durationInFrames={layout?.frames ?? fps}
        defaultProps={project}
      />
      {source && (
        <Composition
          id="LocalVideoAI-Custom"
          component={EditedVideo}
          width={source.width}
          height={source.height}
          fps={fps}
          durationInFrames={source.frames}
          defaultProps={{
            src: source.src,
            overlays: project.overlays,
            frames: source.frames,
          }}
        />
      )}
    </>
  );
}

export function StudioEditor() {
  return (
    <App
      studio={{
        Canvas: StudioCanvas,
        endpoint: "http://127.0.0.1:8787/api/edits/suggest",
        getFrame: () => studioFrame,
        seek: (frame) => {
          goToComposition(compositionId);
          pause();
          seek(frame);
        },
      }}
    />
  );
}
