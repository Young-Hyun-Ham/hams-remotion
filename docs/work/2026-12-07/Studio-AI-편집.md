# Studio 로컬 영상 AI 편집

작성일 2026-12-07 (한국시간)

- Studio에 `LocalVideoAI` 컴포지션을 등록했다. Studio 편집 패널에서 선택한 영상의 크기와 프레임 수로 타임라인을 구성하고 원본 음성을 함께 재생한다.
- 웹 편집기의 파일 검증, Gemini 채팅, 제안 미리보기·적용·취소·되돌리기와 브라우저 MP4 내보내기를 재사용했다. Studio에서 제안을 미리 보면 해당 구간으로 이동한다.
- `npm run studio:edit`가 로컬 편집 API와 Studio를 실행한다. Studio의 3210 포트에서 8787 포트의 API를 호출할 수 있도록 로컬 출처를 허용했다.
- 변경 파일은 `src/App.tsx`, `src/App.css`, `src/remotion/Root.tsx`, `src/remotion/StudioEditor.tsx`, `server/index.ts`, `server/studio.ts`, `package.json`, 두 잠금 파일 및 실행·작업 문서다.
- DB 변경은 없다. 영상과 편집 상태는 현재 Studio 브라우저 탭에서 관리한다.
- 검증에서 ESLint, TypeScript·Vite 빌드, pnpm 고정 잠금 파일 검사를 통과했다. Chrome Studio에서 로컬 MP4를 열고 컴포지션 전환, 대역 Gemini 제안, 오버레이 미리보기·적용·되돌리기를 확인했다.
- 실제 Gemini 계정 응답은 확인이 남았다. 계정 키를 설정하고 `npm run studio:edit`로 재시작한 뒤 확인할 수 있다.
