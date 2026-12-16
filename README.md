<p align="center">
  <img src="docs/logo.svg" alt="JAM ENGINE" width="488">
</p>

<p align="center"><b>한국어</b> · <a href="README.en.md">English</a></p>

<p align="center">
  three.js 프로토타입을 위한 경량 엔진과 브라우저 에디터.<br>
  배치, 후처리, 수치를 코드 대신 에디터에서 조정하고 그대로 Vite로 빌드함.
</p>

<p align="center">
  <img alt="three.js" src="https://img.shields.io/badge/three.js-0.187-black?logo=threedotjs">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-green">
</p>

<p align="center">
  <img src="docs/images/demo.gif" alt="에디터 데모" width="900">
</p>

---

## 설치

```bash
git clone https://github.com/sangmin2ya/jam-engine.git
cd jam-engine
npm install && npm run build:editor
npm run dev
```

`localhost:5173`에서 샘플 게임, `localhost:5173/__editor/`에서 에디터가 열림.

> Node.js 20.19 이상, three 0.170 이상, Vite 8 필요.

### Windows 런처

받은 폴더에서 `JamEngine.bat`을 더블클릭하면 설치·빌드를 알아서 하고 메뉴가 열림. PowerShell 실행 정책이나 `&&` 문제와 상관없이 동작함.

```
  [1] MyGame      C:\...\MyGame      ← 연 적 있는 프로젝트 (projects.local.json, 커밋되지 않음)
  [N] 새 프로젝트 만들기
  [C] 기존 three.js 프로젝트 연결
  [S] 샘플 열기
  [U] 엔진 업데이트 (git pull → npm install → 에디터 재빌드)
```

- 프로젝트 폴더를 `JamEngine.bat` 위로 끌어다 놓으면 바로 연결해서 엶
- Node.js가 없거나 오래됐으면 설치 페이지를 띄움. 에디터 소스가 바뀌면 다음 실행 때 다시 빌드함
- 엔진 폴더를 옮기면 다음에 프로젝트를 열 때 연결을 자동으로 다시 잡음

---

## 특징

- **씬 에디터** — Unity식 조작(QWER, 우클릭 플라이, F 포커스)으로 오브젝트와 카메라를 배치. 결과는 `scene.json`에 저장됨
- **렌더 파이프라인** — 픽셀화, 외곽선, 팔레트, 블룸 등을 켜고 끄며 바로 확인. 프리셋으로 다른 프로젝트에서 재사용
- **플레이 모드** — 실제 게임을 실행한 채로 오브젝트와 값을 조정. 일시정지, 프레임 스텝, 프로파일러 제공
- **튜너블** — 코드에 선언한 수치를 플레이 중 슬라이더로 조정하고 저장
- **컴포넌트 · 프리팹 · 콜라이더** — 선언만 하면 인스펙터가 자동 생성됨
- **기존 프로젝트 호환** — `attach()` 한 줄로 기존 three.js 프로젝트에도 붙일 수 있음
- **한국어 / English** — 설정에서 언어 전환. 언어 파일(`packages/editor/src/locales/*.json`)을 추가하면 다른 언어도 지원됨

에디터는 개발 서버에서만 동작하고, 빌드 결과는 평소와 같은 `index.html + assets/`임.

---

## 사용법

`vite.config.js`에 플러그인을 추가함.

```js
import { defineConfig } from 'vite';
import jam from '@jam/vite-plugin';

export default defineConfig({ plugins: [jam()] });
```

**새 프로젝트** — 씬은 에디터에서 만들고, 코드는 로직만 작성하면 됨.

```ts
// src/main.ts
import { createGame } from '@jam/runtime';

await createGame({ scene: 'main' });
```

```ts
// src/components/Spinner.ts — export하면 에디터에 자동 등록됨
import { Component, prop } from '@jam/runtime';

export class Spinner extends Component {
  static props = { speed: prop.number(90) };
  declare speed: number;

  update(dt: number) {
    this.object.rotation.y += this.speed * dt * (Math.PI / 180);
  }
}
```

**기존 프로젝트** — 씬 구조는 그대로 두고 한 줄만 추가하면 됨.

```ts
import { attach } from '@jam/runtime/compat';

attach({ scene, camera, renderer });
```

> 아직 npm에 배포하지 않았으므로, 이 저장소를 받아 `file:` 경로로 연결해서 사용함.
> 예: `"@jam/runtime": "file:../jam-engine/packages/runtime"`

---

## 스크린샷

<table>
  <tr>
    <td colspan="2"><img src="docs/images/editor.png" alt="씬 편집"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/pipeline.png" alt="렌더 파이프라인"></td>
    <td width="50%"><img src="docs/images/play.png" alt="플레이 모드와 프로파일러"></td>
  </tr>
</table>

---

## 사용 라이브러리

<table>
  <tr><td>렌더링</td><td><a href="https://threejs.org/">three.js</a></td></tr>
  <tr><td>개발 서버 · 빌드</td><td><a href="https://vite.dev/">Vite</a></td></tr>
  <tr><td>에디터 UI</td><td><a href="https://react.dev/">React</a>, <a href="https://dockview.dev/">dockview</a>, <a href="https://zustand.docs.pmnd.rs/">zustand</a>, <a href="https://lucide.dev/">Lucide</a></td></tr>
  <tr><td>언어</td><td><a href="https://www.typescriptlang.org/">TypeScript</a></td></tr>
  <tr><td>테스트</td><td><a href="https://vitest.dev/">Vitest</a>, <a href="https://playwright.dev/">Playwright</a></td></tr>
  <tr><td>AI 코워커</td><td><a href="https://www.anthropic.com/claude">Claude</a> Fable 5.2, Opus 5.5</td></tr>
</table>
