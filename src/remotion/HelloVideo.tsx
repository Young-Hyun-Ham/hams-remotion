import {
  AbsoluteFill,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
  CanvasImage,
  staticFile,
} from "remotion";

export type HelloVideoProps = {
  title: string;
};

export const HelloVideo: React.FC<HelloVideoProps> = ({ title }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const opacity = interpolate(frame, [0, fps], [0, 1], {
    extrapolateRight: "clamp",
  });

  const translateY = interpolate(frame, [0, fps], [24, 0], {
    extrapolateRight: "clamp",
  });

  return (
    <>
      <AbsoluteFill
        style={{
          backgroundColor: "#0f172a",
          justifyContent: "center",
          alignItems: "center",
          color: "#f8fafc",
          fontFamily: "sans-serif",
          scale: 0.873,
          rotate: "-0.2deg",
        }}
      >
        <div
          style={{
            opacity,
            transform: `translateY(${translateY}px)`,
            fontSize: 64,
            fontWeight: 700,
          }}
        >
          {title}
        </div>
      </AbsoluteFill>
      <CanvasImage
        src={staticFile("favicon.svg")}
        style={{
          position: "absolute",
          width: 48,
          height: 46,
          translate: "332.7px 270.8px",
          scale: 6.138,
        }}
        durationInFrames={34}
        from={3}
        trimBefore={3}
      />
    </>
  );
};
