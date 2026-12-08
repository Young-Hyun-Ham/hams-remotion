# Gemini 채팅 동영상 편집 구현

작성일 2026-12-07 (한국시간) · [설계 문서](../../history/2026-12-07/동영상-AI-편집.md)

## 주요 변경

- 로컬 영상 선택, 디코딩 확인, 원본 음성이 포함된 30fps 미리보기와 탐색을 구현했다. 영상 교체는 새 파일 검증이 끝난 뒤 반영한다.
- 우측 하단 `+` 메뉴, 채팅방과 이력, 입력 초안, Matrix의 라이트·다크 테마 프리셋 8종을 적용했다.
- Gemini 편집 API가 텍스트·이모티콘 오버레이의 추가·수정·삭제 제안을 반환한다. 제안의 전체 검증, 미리보기, 일괄 적용, 취소, 되돌리기와 변경된 편집 상태의 늦은 응답 차단을 연결했다.
- 미리보기와 내보내기에 같은 Remotion 합성을 사용한다. 내보내기에는 시작 시점에 적용된 오버레이를 사용하며 진행률과 취소를 제공한다.
- 서버 기본 모델은 구조화 출력을 지원하는 Gemini 3.8 Flash로 선택했다. 출력은 30fps MP4(H.264/AAC)이며, 코덱을 검사하고 필요한 경우 영상 합성 크기를 짝수 픽셀로 보정한다. [Gemini 3.8 Flash 모델 문서](https://aistudio.google.com/docs/models/gemini-3.8-flash)

## 변경 파일

- 웹 편집기와 합성은 `index.html`, `src/App.tsx`, `src/App.css`, `src/index.css`, `src/editor/`, `src/remotion/EditedVideo.tsx`, `src/remotion/Overlay.tsx`에 반영했다.
- API와 실행 설정은 `server/index.ts`, `vite.config.ts`, `remotion.config.ts`, `tsconfig.node.json`, `eslint.config.js`, `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `.gitignore`, `.env`, `.env.example`에 반영했다. Studio와 CLI에는 공유용 환경 파일을 지정했다.
- 문서는 `README.md`, `AGENTS.md`, `CLAUDE.md`, `WORK_HISTORY.md`에 반영했다.

## DB 변경 여부

없음. 영상, 오버레이 및 채팅은 탭 메모리에 보관하며 선택한 테마만 브라우저 저장소에 기록한다.

## 검증 결과

- Node 대역 응답으로 제안 추가·수정·삭제, 잘못된 명령의 전체 반려, 요청 스키마와 30fps 프레임 경계, 키 공란·인증 오류·호출 한도·시간 초과를 확인했다.
- ESLint, TypeScript·Vite 빌드, pnpm 잠금 파일 고정 검증을 통과했다. Vite 산출물과 Studio HTML에 서버 자격 증명이 포함되지 않음을 확인했다.
- Studio에서 `HelloVideo`를 열고 CLI에서 1920×1080, 30fps, 150프레임의 샘플 MP4가 생성되는 것을 확인했다.
- Chrome에서 초안 복원, 테마 미리보기, 손상 파일 반려, 제안 적용과 되돌리기를 확인했다. 180×320 세로 출력에서 한글·이모티콘과 H.264/AAC 트랙, 3초 길이, 음성 신호를 확인했다. 320×180 무음 가로 출력에 오디오 트랙이 없음을 확인했다.
- 좁은 뷰포트의 입력창, Esc 포커스 복귀, 테마 저장 후 새로고침, 영상 교체 뒤 늦은 응답 차단과 내보내기 취소 후 재시도를 Chrome과 Edge의 배포 빌드에서 확인했다. Edge에서도 음성이 있는 세로 영상과 무음 가로 영상의 내보내기를 검증했다.

## 미완료 사항

- 실제 Gemini 응답은 계정에서 발급한 키를 설정하고 API 서버를 재시작한 뒤 확인한다. 추가 코덱과 긴 영상의 브라우저별 처리 한도도 남아 있다.
