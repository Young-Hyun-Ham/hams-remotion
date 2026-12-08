# hams-remotion 작업 안내

- 시간 기반 채팅 제안은 확인된 원본 `range`를 포함한다. 종료를 생략하면 적용된 트림의 끝 또는 연결 원본 끝을 사용한다. 화면 비율 단독 요청만 구간을 생략하며 복합 요청은 확인 폼을 거친다. `Chat.tsx`, `edits.ts`, `server/index.ts`의 판별과 검증을 함께 유지한다.
- 레이어 출력 재생 길이는 `TimelineOptions.outputDurationMs`에 저장한다. 원본 구간과 배치를 보존하며 웹 Player, Studio `LocalVideoAI`, MP4의 최종 프레임 수에 우선 적용한다.
- 타임라인에는 원본 구간과 출력 배치를 별도로 기록한다. 이미지와 공백은 출력 시간을 차지하고 영상 분석은 동영상 원본 프레임을 사용한다. 가시성과 배치 상태는 미리보기·적용·되돌리기·MP4에 전달한다.
- 레이어 가시성만 바뀌는 경우 옵션 폼과 캔버스 드래그 초안을 유지한다. 합성의 숨김, 동영상 소리, 출력 길이는 `TimelineVideo.tsx`의 기존 가시성 정책을 따른다.
- 팩 이미지 이모티콘은 `EmojiAsset.tsx`에서 원본 비율을 유지하며 긴 변을 `size`에 맞춘다. 이모티콘 핸들은 두 축에 공통 배율을 적용하고 명시한 축별 배율의 비율을 보존한다.

- Studio 편집은 `npm run studio:edit`로 시작한다. `src/remotion/StudioEditor.tsx`가 `LocalVideoAI` 컴포지션과 웹 편집 상태를 연결한다.

- 웹 편집기의 진입점은 `src/App.tsx`이며 편집 명령 검증과 시간 변환은 `src/editor/edits.ts`에서 브라우저와 서버가 공유한다.
- 일반 웹의 수동 타임라인과 폼은 `src/editor/WebEditor.tsx`에서 관리한다. 출력 탐색은 출력 프레임을 사용하고 구간 입력은 연결 순서 기준 원본 밀리초를 사용한다. 시작과 종료를 올림한 프레임을 기준으로 시작 포함, 종료 제외 구간을 사용한다.
- `server/index.ts`의 Gemini 호출에 필요한 키는 서버 환경에서만 읽는다. 로컬 개발에서는 `npm run dev:api`와 `npm run dev`를 각각 실행한다.
- 영상과 오버레이는 브라우저 탭 메모리에 두고, 대화 내용과 초안은 `src/editor/chat/chat-storage.ts`에서 로컬 스토리지에 보관한다. 현재 기능에 연결된 DB는 없다.
- 소스 변경 후 `npm run lint`, `npm run build`를 실행한다. Remotion 의존성 변경 시 같은 버전으로 유지하고 npm 및 pnpm 잠금 파일을 함께 갱신한다.
- 작업 기록과 날짜는 [WORK_HISTORY.md](WORK_HISTORY.md)에서 확인할 수 있다.
- 웹 화면 테마는 `index.html`과 `src/editor/ThemeControl.tsx`에서 초기화하고 브라우저에 저장한다. 두 진입점의 저장 키와 허용값을 맞춘다. 웹의 색상 토큰은 `src/index.css`에 두고 채팅 포털에도 상속한다. 테마는 컴포지션 입력과 분리한다.
- Gemini에 보낼 구조화 출력 스키마를 간결하게 유지하고, 편집 명령 배열의 개수 제한은 서버에서 검증한다.
- 눈 좌표는 `src/editor/analyze-eyes.ts`에서 브라우저로 추출한다. API로 오버레이를 보낼 때 프레임별 좌표는 제외한다.
- Studio 편집 패널 동작은 `src/editor/StudioPanel.tsx`에서 관리한다.
- 동영상 타임라인 명령과 프레임 변환은 `src/editor/timeline.ts`에서 공유하며, `src/remotion/TimelineVideo.tsx`를 Studio·웹·MP4에 사용한다.
- 수동 편집과 AI의 후보 검증, 미리보기, 적용과 되돌리기는 `src/App.tsx`에서 공유한다. 세션이 바뀌면 이전 요청을 취소하고, 분석과 내보내기가 끝날 때까지 해당 작업의 객체 URL을 유지한다.
- 오버레이 옵션의 기준은 `src/editor/edits.ts`의 `overlaySchema`이며 Gemini 응답 스키마는 이 정의에서 생성한다.
- 배경 교체 레이어는 `src/editor/background-patch.ts`에서 같은 클립의 참조 프레임을 읽고 `TimelineVideo.tsx`에서 합성한다. 참조 이미지는 탭 메모리에서 관리하고 Gemini 요청에서 제외한다.
- 인물 배경은 브라우저에서 클립 ID와 클립 내부 프레임별 알파 마스크를 준비한다. 미확인 출력 구간이 있으면 적용을 보류하며, 색상·이미지 변경 시 기존 마스크를 재사용한다.
