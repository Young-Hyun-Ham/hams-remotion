import { useEffect, useState, type RefObject } from "react";
import type { PlayerRef } from "@remotion/player";

export function PlaybackControls({
  player,
  stage,
}: {
  player: RefObject<PlayerRef | null>;
  stage: HTMLElement | null;
}) {
  const [playback, setPlayback] = useState({
    playing: false,
    muted: false,
    volume: 1,
  });
  const [fullscreen, setFullscreen] = useState(false);
  const [viewportFullscreen, setViewportFullscreen] = useState(false);

  useEffect(() => {
    const current = player.current;
    if (!current) return;
    const events = [
      "play",
      "pause",
      "ended",
      "mutechange",
      "volumechange",
    ] as const;
    const sync = () =>
      setPlayback({
        playing: current.isPlaying(),
        muted: current.isMuted(),
        volume: current.getVolume(),
      });
    const initial = requestAnimationFrame(sync);
    for (const event of events) current.addEventListener(event, sync);
    return () => {
      cancelAnimationFrame(initial);
      for (const event of events) current.removeEventListener(event, sync);
    };
  }, [player, stage]);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === stage);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [stage]);

  useEffect(() => {
    if (!viewportFullscreen) return;
    const exit = (event: KeyboardEvent) => {
      if (event.key === "Escape") setViewportFullscreen(false);
    };
    document.addEventListener("keydown", exit);
    return () => document.removeEventListener("keydown", exit);
  }, [viewportFullscreen]);

  async function toggleFullscreen() {
    if (!stage) return;
    if (viewportFullscreen) {
      setViewportFullscreen(false);
      return;
    }
    try {
      if (document.fullscreenElement === stage) await document.exitFullscreen();
      else await stage.requestFullscreen();
    } catch {
      if (!document.fullscreenElement) setViewportFullscreen(true);
    }
  }

  const expanded = fullscreen || viewportFullscreen;
  return (
    <div
      className="web-playback"
      role="group"
      aria-label="재생 제어"
      data-viewport-fullscreen={viewportFullscreen}
    >
      <button
        type="button"
        disabled={playback.playing}
        onClick={(event) => player.current?.play(event)}
      >
        재생
      </button>
      <button
        type="button"
        disabled={!playback.playing}
        onClick={() => player.current?.pause()}
      >
        일시정지
      </button>
      <button
        type="button"
        onClick={() => {
          player.current?.pause();
          player.current?.seekTo(0);
        }}
      >
        정지
      </button>
      <div className="web-playback-audio">
        <button
          type="button"
          aria-pressed={playback.muted}
          onClick={() => {
            if (playback.muted) player.current?.unmute();
            else player.current?.mute();
          }}
        >
          음소거
        </button>
        <label>
          음량{" "}
          <input
            type="range"
            min={0}
            max={100}
            value={playback.muted ? 0 : Math.round(playback.volume * 100)}
            onChange={(event) => {
              player.current?.setVolume(
                event.currentTarget.valueAsNumber / 100,
              );
              if (playback.muted) player.current?.unmute();
            }}
          />
        </label>
      </div>
      <button
        type="button"
        aria-pressed={expanded}
        onClick={() => void toggleFullscreen()}
      >
        {expanded ? "전체 화면 닫기" : "전체 화면"}
      </button>
    </div>
  );
}
