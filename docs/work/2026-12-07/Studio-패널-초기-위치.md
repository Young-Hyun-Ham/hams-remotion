# Studio AI 편집 패널 초기 위치

작성일 2026-12-07 (한국시간)

- Studio AI 편집 패널을 왼쪽에서 12px 떨어진 화면 세로 중앙에 처음 표시한다. 제목 드래그가 시작되면 실제 화면 좌표를 사용한다.
- 변경 파일은 `src/App.css`, `src/editor/StudioPanel.tsx`, `README.md`와 작업 기록이다. DB 변경은 없다.
- ESLint와 TypeScript·Vite 빌드를 통과했다. Chrome의 Studio에서 초기 왼쪽 세로 중앙 위치, 제목 드래그의 실제 이동 좌표 및 접은 뒤 위치 유지를 확인했다.
