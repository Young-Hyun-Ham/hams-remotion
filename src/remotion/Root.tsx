import { Composition, getRemotionEnvironment } from "remotion";
import { HelloVideo } from "./HelloVideo";
import { StudioEditor } from "./StudioEditor";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      {getRemotionEnvironment().isStudio && <StudioEditor />}
      <Composition
        id="HelloVideo"
        component={HelloVideo}
        durationInFrames={150}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={{ title: "코드로 만드는 첫 영상" }}
      />
    </>
  );
};
