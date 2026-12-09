# hams-remotion

브라우저에서 영상을 열어 직접 편집하고 Gemini 채팅의 편집 제안을 같은 영상에 적용할 수 있습니다. 편집을 미리 보고 적용하거나 취소할 수 있으며, 적용 건별로 되돌릴 수 있습니다.

## 웹에서 직접 편집

웹 헤더의 **화면 테마**에서 라이트 또는 다크를 선택할 수 있습니다. 처음에는 운영체제 설정을 따르며, 이후 선택은 브라우저에 저장되어 같은 주소의 열린 탭에도 반영됩니다. 채팅 설정에서는 채팅의 강조색을 고를 수 있습니다. 테마는 편집 화면에 적용되며 내보낸 영상의 색상은 편집 설정을 따릅니다.

1. `npm run dev`로 웹을 시작하고 **영상 선택**으로 로컬 동영상 파일을 엽니다.
2. 플레이어 아래 **출력 타임라인**에서 구간 시작점을 클릭하거나 슬라이더에 포커스를 두고 방향키로 이동합니다. **클립 추가**에서 동영상과 JPEG·PNG·WebP를 선택하면 레이어 목록에 나타납니다. 현재 위치에 배치하거나 옵션에서 시작 위치를 지정하고 미리보기 후 적용합니다. 배치한 막대를 드래그해 이동하거나 마지막 클립 뒤에 붙일 수 있습니다. 영상 순서 지정은 채팅에서도 지원합니다.
3. **수동 편집**에서 구간 유지·제거, 속도, 음량, 화면 비율을 조절하거나 텍스트와 이모티콘을 추가·수정·삭제합니다. 구간 입력은 연결된 원본의 밀리초이며 시작은 포함하고 종료는 제외합니다. Gemini가 추가한 오버레이도 같은 목록에서 편집할 수 있습니다. 원본 영상 구간 유지의 신규 종료값은 100,000ms까지 입력할 수 있으며 초과 공간은 검은 화면으로 재생됩니다. 레이어의 눈 버튼으로 화면을 숨기거나 복원할 수 있습니다. 영상 음성은 유지되고 적용된 가시성은 MP4에도 반영됩니다.
4. **미리보기**로 결과를 확인하고 **적용** 또는 **취소**를 선택합니다. 수동 편집과 채팅은 하나의 미리보기를 공유합니다. **MP4 다운로드**는 다운로드 시작 시점에 적용된 편집본을 저장합니다.

기본 수동 편집은 브라우저에서 동작합니다. Gemini 채팅을 사용하려면 편집 API도 시작합니다.

### 레이어와 효과

- 플레이어에서 원본 영상이나 다른 레이어를 클릭하면 선택할 수 있습니다. 빈 곳을 클릭하면 선택이 해제됩니다. 플레이어를 우클릭하고 **레이어 삭제**를 누르면 결과를 미리 볼 수 있습니다. 적용한 삭제는 실행 취소로 복원할 수 있습니다.

- **클립 추가**로 가져온 이미지·GIF·동영상 레이어를 선택하면 크기, 위치, 시작·중간·끝 크기 배율, 회전, 투명도, 움직임과 속도 곡선을 설정할 수 있습니다. **배치 미리보기**에서 결과를 확인한 뒤 적용합니다.

- 미리보기 아래 타임라인에서 레이어 이름이나 효과 막대를 선택하면 오른쪽 **옵션** 패널에 해당 속성이 열립니다. 막대는 현재 출력에서 효과가 표시되는 구간입니다. 좁은 화면에서는 옵션 패널이 타임라인 아래에 표시됩니다.
- 미리보기 아래에 재생, 일시정지, 정지, 음소거, 음량, 전체 화면 버튼이 있습니다. 정지는 재생 위치를 처음으로 이동합니다.
- 미리보기의 텍스트나 이모티콘을 직접 드래그해 이동합니다. 이모티콘의 크기 조절 핸들은 가로·세로에 같은 배율을 적용합니다. 팩 이미지의 **크기 (px)**는 원본 비율을 유지한 긴 변의 길이입니다. 텍스트는 변에서 한 축을, 모서리에서 두 축을 조절합니다. 모서리 바깥의 회전 커서를 끌면 회전합니다.
- 눈 버튼을 사용해도 입력 중인 옵션과 드래그 변경이 유지됩니다. 숨긴 레이어의 이름이나 막대를 선택해서 계속 편집하고, 눈 버튼을 다시 눌러 화면에 표시할 수 있습니다.
- 타임라인에서 영상·이미지·GIF·효과 레이어의 막대를 옮기거나 양끝 손잡이로 구간을 조절하면 드래그를 놓는 순간 적용됩니다. 손잡이에서 방향키로 한 프레임, Shift와 방향키로 1초를 조절할 수 있습니다.
- 타임라인의 **레이어**를 선택하면 출력 재생 길이(ms)를 설정할 수 있습니다. 적용한 길이는 웹 미리보기, Studio의 `LocalVideoAI`, MP4에 우선 반영됩니다. 출력이 짧아져도 원본 구간과 배치는 보존되며, 길이를 늘리면 기존 배치가 다시 보입니다. **자동 길이로 복원**으로 편집 내용에 따른 길이를 사용할 수 있습니다.
- 회전하며 작아졌다가 커지는 텍스트는 시작·중간·끝 크기 배율을 각각 `1`, `0.4`, `1.5`로, 끝 회전 각도를 `360`으로 설정합니다. 움직이는 이모티콘은 시작·끝 좌표를 지정하거나 좌우 이동 효과를 고릅니다.
- 텍스트의 **글자 채우기**에서 무지개 그라데이션을 선택할 수 있습니다. Gemini 채팅에서도 회전, 크기 변화, 무지개 글자색을 함께 요청할 수 있습니다.
- **배경 교체 추가**에서는 같은 클립의 깨끗한 참조 시각과 사각형의 경계를 0~1로 입력합니다. **사각형 안쪽**은 가릴 인물 주변을 배경으로 덮고, **사각형 바깥쪽**은 남길 인물 주변만 원본에서 보존합니다. 고정 구도에서 쓰는 영역 기반 효과이며 카메라나 인물의 이동에 맞춰 구간과 위치를 조정해야 합니다.
- **인물 배경 추가**를 누르거나 채팅에서 “첫 프레임에서 아이만 남기고 배경을 흰색으로 바꿔줘”라고 요청합니다. 첫 프레임에서 남길 인물의 몸 안쪽을 클릭한 뒤 흰색이나 다른 배경색을 선택합니다. JPG, PNG, WebP 파일을 선택해 배경 이미지로 사용할 수도 있습니다. **미리보기 → 적용**으로 확정합니다.
- 인물 분리는 같은 클립에서 첫 프레임에 선택한 인물의 움직임을 분석해 각 원본 프레임에 배경을 합성합니다. 모델을 처음 불러올 때 인터넷 연결이 필요하며 영상과 배경 파일은 탭에서 처리합니다. 미확인 구간이 표시되면 해당 시각을 확인하고, 후보를 취소한 뒤 범위를 조정하거나 인물을 다시 선택하세요. 선택 장면만 바꾸려면 **첫 프레임만 적용**을 선택하세요.

## Studio에서 바로 편집

1. 프로젝트 루트의 `.env`에 `GEMINI_API_KEY`를 설정하고 `npm run studio:edit`를 실행합니다. 이 명령은 편집 API와 Remotion Studio를 함께 시작합니다.
2. Studio의 **Studio AI 편집** 패널에서 **영상 선택**을 누릅니다. 영상이 열리면 **LocalVideoAI** 컴포지션으로 이동하고 Studio 재생·탐색 컨트롤을 사용할 수 있습니다.
3. 우측 하단 `+`에서 채팅을 열고 편집을 요청합니다. 제안의 **미리보기**를 누르면 Studio 타임라인의 표시 구간으로 이동합니다. 편집 패널에서 **적용**, **취소**, **되돌리기**, **MP4 다운로드**를 사용할 수 있습니다.

Studio AI 편집 패널은 화면 왼쪽 가운데에서 열리며 제목을 드래그해 이동할 수 있습니다. 제목 앞의 위쪽 화살표로 접고 아래쪽 화살표로 펼칩니다.

Studio 편집은 로컬 3210 포트를 사용합니다. 영상 파일과 편집은 현재 탭에서 관리하므로 새로고침하면 다시 선택해야 합니다. 편집본 다운로드는 **Studio AI 편집** 패널에서 실행합니다.

### 쇼츠 및 타임라인 편집

- “쇼츠용으로 바꿔줘”는 9:16 화면 비율을 적용합니다. 얼굴 중심 구도를 원하면 “인물이 화면 가운데에 오도록 9:16으로 바꿔줘”라고 요청합니다.
- 여러 클립을 함께 선택하거나 **클립 추가**로 불러옵니다. 채팅에서는 파일 목록의 번호와 순서를 지정할 수 있습니다. “첫 번째 영상 뒤에 두 번째 영상을 붙이고 0.5초 페이드를 넣어줘”라고 요청하면 장면 사이를 검게 페이드합니다.
- 트리밍, 속도, 음량, 음성 페이드, 자동 자막, 얼굴 확대 및 번호판 가리기를 채팅으로 요청할 수 있습니다. 구간 확인에는 연결 순서 기준 원본 시작 ms가 필요합니다. 종료를 비우면 적용된 원본 구간의 끝을 사용하며 명시적인 초 구간도 인식합니다. 화면 비율만 바꾸면 구간 확인을 생략하고, 화면 비율과 문구 추가 등을 함께 요청하면 시간을 확인합니다. 번호판 가리기는 표본 프레임을 기반으로 하므로 빠른 이동이나 가림이 있는 구간은 미리보기에서 확인합니다.

### 오버레이 효과 조정

텍스트와 이모티콘에 시작·끝 크기 배율, 투명도, 회전 각도, 위치와 움직임 속도 곡선을 지정할 수 있습니다. **“2초 동안 ✨가 반짝이면서 70%에서 150%로 커지게 해줘”**처럼 여러 효과를 함께 요청할 수 있습니다. 텍스트 색, 굵기, 정렬과 오버레이 배경색도 지정할 수 있습니다.

### 눈을 따라가는 오버레이

채팅에서 **“1초부터 4초까지 ✨를 양쪽 눈 가운데에 붙여서 따라다니게 해줘”**라고 요청합니다. 인물 기준 왼눈이나 오른눈을 따로 지정할 수도 있습니다. 분석이 끝나면 미리보고 적용합니다.

브라우저가 지정 구간의 프레임을 분석해 얼굴 한 명의 눈 좌표를 계산합니다. 얼굴이 검출되지 않는 프레임에서는 추적 오버레이가 숨겨집니다. 첫 사용 시 모델과 WebAssembly를 내려받기 위한 인터넷 연결이 필요하며 영상과 좌표는 브라우저에 둡니다.

## 로컬 실행

1. Node.js 24 환경에서 `npm ci`를 실행합니다. pnpm을 사용하는 경우 `pnpm install --frozen-lockfile`로 설치할 수 있습니다.
2. 프로젝트 루트의 `.env`가 없으면 `.env.example`을 복사합니다. `GEMINI_API_KEY`를 입력한 뒤 API 서버를 시작하거나 재시작합니다. 기본 모델은 `gemini-3.1-flash-lite`이며 서버의 `GEMINI_MODEL`로 변경할 수 있습니다.
3. 터미널 두 개에서 각각 `npm run dev:api`와 `npm run dev`를 실행합니다. Vite가 `/api`를 로컬 Node 서버의 8787 포트로 전달합니다.
4. Chrome 또는 Edge에서 Vite 주소를 엽니다. 영상을 선택하거나 **클립 추가**로 더 불러오고 우측 하단 `+` 메뉴에서 채팅을 시작합니다. 적용 후 **MP4 다운로드**를 선택하면 30fps의 H.264 영상과 원본에 음성이 있는 경우 AAC 음성이 포함된 편집본을 받을 수 있습니다. 지원 여부는 브라우저에서 확인합니다.

영상 파일과 편집 상태는 탭 메모리에 둡니다. 채팅방, 대화 내용, 입력 초안과 테마는 같은 브라우저의 로컬 스토리지에 보관합니다. 새로고침 후 **최근 대화**에서 불러오고, 영상을 다시 선택하면 해당 영상의 대화 이력을 볼 수 있습니다. 저장된 메시지의 편집 제안을 다시 적용하려면 채팅으로 새 제안을 요청합니다. Gemini로 전달하는 기본 정보는 편집 요청, 최근 대화, 클립 길이와 화면 크기, 현재 위치 및 편집 상태입니다. 자동 자막을 요청하면 해당 구간의 음성 조각을, 번호판 가리기를 요청하면 해당 구간의 표본 이미지를 분석에 사용합니다. 배포 시에는 정적 웹과 편집 API를 같은 출처로 구성하고 서버 환경에 키를 설정합니다.

`npm run lint`와 `npm run build`로 검사할 수 있습니다. Windows PowerShell 5에서 npm 스크립트 셸이 PowerShell로 설정된 경우 `npm --script-shell=cmd.exe run build`를 사용합니다. `npm run remotion:studio`와 `npm run remotion:render`로 기존 `HelloVideo` 샘플을 실행할 수 있습니다. Studio와 CLI는 공유용 환경 파일을 읽도록 설정했습니다.

[구현 기록](WORK_HISTORY.md) · [설계 이력](HISTORY.md)

## Vite 템플릿 참고

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(["dist"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.node.json", "./tsconfig.app.json"],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
]);
```

You can also install [eslint-plugin-react-x](https://npmx.dev/package/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://npmx.dev/package/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from "eslint-plugin-react-x";
import reactDom from "eslint-plugin-react-dom";

export default defineConfig([
  globalIgnores(["dist"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs["recommended-typescript"],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.node.json", "./tsconfig.app.json"],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
]);
```
