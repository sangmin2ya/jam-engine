<p align="center">
  <img src="docs/logo.svg" alt="JAM ENGINE" width="488">
</p>

<p align="center">
  <b>three.js 프로토타입용 경량 엔진 + 브라우저 에디터</b><br>
  씬 배치 · 렌더 파이프라인 · 수치 튜닝을 코드 대신 에디터에서 만지고, 그대로 Vite로 빌드함.
</p>

<p align="center">
  <img alt="three.js" src="https://img.shields.io/badge/three.js-0.187-black?logo=threedotjs">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-green">
</p>

<p align="center">
  <img src="docs/images/demo.gif" alt="에디터 데모: 숫자 드래그로 이동 → 픽셀 크기 조절 → 플레이" width="960">
</p>

<p align="center">
  <a href="#-설치">설치</a> ·
  <a href="#-내-프로젝트에-붙이기">내 프로젝트에 붙이기</a> ·
  <a href="#-기본-조작">기본 조작</a> ·
  <a href="#-스크린샷">스크린샷</a> ·
  <a href="#-의존성">의존성</a>
</p>

---

## 🚀 설치

```bash
git clone https://github.com/sangmin2ya/jam-engine.git && cd jam-engine
npm install && npm run build:editor
npm run dev   # 게임 localhost:5173 · 에디터 localhost:5173/__editor/
```

> Node.js 20.19 이상 필요. 의존성 목록은 [📦 의존성](#-의존성) 참고.

---

## 💡 왜 만들었나

three.js 프로토타입을 만들다 보면 반복되는 불편이 있음.

| 문제 | jam-engine에서는 |
|---|---|
| 카메라 각도·오브젝트 위치가 코드에 박혀 있어서 조금 바꿀 때마다 코드 수정 | 배치는 `scene.json`에 저장되고 에디터에서 끌어서 조정함 |
| 픽셀화·팔레트·외곽선 후처리를 프로젝트마다 다시 붙임 | `pipeline.json` 하나로 패스를 켜고 끄고, 프리셋으로 재사용함 |
| 밸런스 수치를 바꾸려면 코드 수정 → 새로고침 반복 | `tunables()`로 선언하고 플레이 중 슬라이더로 조정 후 저장함 |
| 에디터를 붙이면 빌드가 무거워질까 걱정 | 에디터는 개발 서버에서만 동작함. 빌드 결과는 평소대로 `index.html + assets/`임 |

---

## ✨ 주요 기능

| 기능 | 설명 |
|---|---|
| **씬 편집** | 하이어라키 · 인스펙터 · 이동/회전/스케일 기즈모, 스냅, 바닥에 붙이기, Undo/Redo, 2D 뷰, 카메라 북마크 |
| **컴포넌트** | Unity식 `Component` 클래스. `static props`만 선언하면 인스펙터가 자동 생성됨 |
| **프리팹** | `*.prefab.json` + 인스턴스별 속성 오버라이드, 런타임 `game.instantiate()` |
| **콜라이더** | Box / Sphere / Capsule, 트리거 콜백, raycast · overlap 쿼리 (물리 시뮬레이션 없음) |
| **렌더 파이프라인** | pixelate · outline · palette · posterize · colorAdjust · bloom · vignette, 커스텀 패스, 프리셋, 전/후 비교 |
| **플레이 모드** | 실제 `index.html`을 그대로 실행, 플레이 중 하이어라키 · 인스펙터 라이브 조작, 일시정지 · 프레임 스텝 · 속도 |
| **튜너블** | `tunables('player', { speed: 5 })` → 플레이하면서 슬라이더로 조정 → 저장 |
| **Stats** | 프레임 그래프, CPU 시간 분해(스크립트 · 물리 · 렌더…), 컴포넌트별 update 시간, 드로콜 · 삼각형 |
| **호버 단축키** | 커서 아래 항목에 바로 작동함 (E 펼치기, A 활성 토글, Shift+X 삭제…). 우클릭 메뉴에 단축키 표시, 재지정 가능 |
| **호환 모드** | 기존 three.js 프로젝트에 `attach()` 한 줄로 붙여서 들여다보고 조정함 |

---

## 🔌 내 프로젝트에 붙이기

아직 npm에 배포하지 않았음. 이 저장소를 받아 두고 경로로 연결하면 됨.

**1. 의존성 연결**

```jsonc
// package.json
{
  "dependencies": {
    "@jam/runtime": "file:../jam-engine/packages/runtime",
    "three": "^0.187.0"
  },
  "devDependencies": {
    "@jam/vite-plugin": "file:../jam-engine/packages/vite-plugin",
    "vite": "^8.0.0"
  }
}
```

**2. Vite 플러그인 추가**

```js
// vite.config.js
import { defineConfig } from 'vite';
import jam from '@jam/vite-plugin';

export default defineConfig({ plugins: [jam()] });
```

**3. 방식 선택**

| | 엔진 방식 (새 프로젝트) | 호환 모드 (기존 프로젝트) |
|---|---|---|
| 씬 구성 | `scene.json` (에디터가 편집) | 기존 코드 그대로 |
| 에디터에서 저장되는 곳 | `scenes/*.scene.json` | `data/overrides.json` |
| 노드 추가 · 삭제 · 프리팹 · 컴포넌트 | ✅ | ❌ |
| 이동 · 회전 · 카메라 조정 | ✅ | ✅ |
| 렌더 파이프라인 · 튜너블 | ✅ | ✅ |

### 엔진 방식

코드는 로직만 담고, 배치는 `scene.json`에 둠.

```ts
// src/main.ts
import { createGame } from '@jam/runtime';

const game = await createGame({ scene: 'main', container: document.getElementById('app')! });
```

| 경로 | 내용 |
|---|---|
| `src/scenes/*.scene.json` | 씬: 오브젝트 배치, 카메라, 조명 (에디터가 편집) |
| `src/prefabs/*.prefab.json` | 재사용 오브젝트 묶음 |
| `src/components/*.ts` | 게임 로직 컴포넌트 (export하면 자동 등록) |
| `src/passes/*.ts` | 커스텀 후처리 패스 (`definePass`, 자동 등록) |
| `src/data/pipeline.json` | 렌더 파이프라인 |
| `src/data/tunables.json` | 튜닝 수치 |
| `public/assets/` | 모델 · 텍스처 (씬에서는 `assets/models/a.glb`처럼 참조) |

컴포넌트는 클래스를 export하면 인스펙터에 바로 나타남.

```ts
// src/components/Spinner.ts
import { Component, prop } from '@jam/runtime';
import { MathUtils } from 'three';

export class Spinner extends Component {
  static icon = 'rotate-cw';
  static props = {
    speed: prop.number(90, { min: -720, max: 720 }),
    axis: prop.enum(['y', 'x', 'z'], 'y'),
  };
  declare speed: number;
  declare axis: 'x' | 'y' | 'z';

  update(dt: number) {
    this.object.rotation[this.axis] += MathUtils.degToRad(this.speed) * dt;
  }
}
```

| 자주 쓰는 API | 설명 |
|---|---|
| `this.game.find('Name')` / `findByTag('enemy')` | 오브젝트 찾기 |
| `this.getComponent(Other)` | 같은 오브젝트의 다른 컴포넌트 |
| `this.game.instantiate('enemy', { position })` | 프리팹 생성 |
| `this.game.physics.raycast(origin, dir, maxDist)` | 레이캐스트 |
| `onTriggerEnter(other)` / `onCollisionEnter(other)` | 콜라이더 콜백 |
| `tunables('player', { speed: 5 })` | 에디터에서 조정 가능한 수치 |

### 호환 모드

기존 씬 구조는 그대로 두고 한 줄만 추가하면 됨. 에디터에서 옮긴 값은 시작할 때 자동으로 적용됨.

```ts
import { attach, createPipeline, tunables } from '@jam/runtime/compat';

attach({ scene, camera, renderer });
const pipeline = createPipeline(renderer, scene, camera); // renderer.render() 대신 pipeline.render(dt)
const cfg = tunables('spin', { speed: { value: 1, min: 0, max: 10 } });
```

> 💡 오브젝트에 `name`을 붙여 두면 에디터가 이름 경로로 안정적으로 찾음.

---

## 🎮 기본 조작

| 분류 | 조작 | 키 |
|---|---|---|
| 시점 | 플라이 이동 | 우클릭 + `W` `A` `S` `D` / `Q` `E` |
| | 궤도 · 팬 · 줌 | `Alt` + 좌클릭 · 휠클릭 · 휠 |
| | 선택 포커스 | `F` |
| 도구 | 선택 · 이동 · 회전 · 스케일 | `Q` · `W` · `E` · `R` |
| | 로컬/월드 · 피벗/센터 | `X` · `Z` |
| | 스냅 | `Ctrl` 누른 채 드래그 |
| 편집 | 복제 · 삭제 · 이름 변경 | `Ctrl+D` · `Delete` · `F2` |
| | 되돌리기 · 다시 실행 · 저장 | `Ctrl+Z` · `Ctrl+Y` · `Ctrl+S` |
| | 선택을 현재 뷰에 맞추기 (카메라 구도 잡기) | `Ctrl+Shift+F` |
| 콜라이더 | 메시에 맞춰 추가 · 편집 모드 · 표시 토글 | `Shift+C` · `C` · `Alt+C` |
| 플레이 | 플레이/정지 · 일시정지 · 프레임 스텝 | `Ctrl+P` · `Ctrl+Shift+P` · `Ctrl+Alt+P` |
| 호버 | 커서 아래 행 펼치기 · 활성 토글 · 삭제 | `E` · `A` · `Shift+X` |

> 나머지 단축키는 우클릭 메뉴에 표시되고, 우상단 ⚙ 설정에서 바꿀 수 있음.

---

## 📸 스크린샷

<table>
  <tr>
    <td colspan="2" align="center"><b>씬 편집</b> — 기즈모 · 콜라이더 · 인스펙터</td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/images/editor.png" alt="씬 편집"></td>
  </tr>
  <tr>
    <td align="center" width="50%"><b>렌더 파이프라인</b> — 픽셀화 + 외곽선 + 팔레트</td>
    <td align="center" width="50%"><b>플레이 모드</b> — Stats 프로파일러</td>
  </tr>
  <tr>
    <td><img src="docs/images/pipeline.png" alt="렌더 파이프라인"></td>
    <td><img src="docs/images/play.png" alt="플레이 모드"></td>
  </tr>
</table>

---

## 🤖 AI로 개발할 때

`templates/basic/CLAUDE.md`를 프로젝트 루트에 복사해 두면 됨. AI가 위치 · 카메라 · 수치를 코드에 하드코딩하지 않고 `scene.json` · 컴포넌트 · 튜너블 규칙을 따름.

---

## 📁 저장소 구조

| 경로 | 내용 |
|---|---|
| `packages/runtime` | 게임 빌드에 들어가는 엔진 (씬 로더, 컴포넌트, 콜라이더, 파이프라인, 튜너블) |
| `packages/editor` | 에디터 UI (React + dockview), 개발 중에만 사용 |
| `packages/vite-plugin` | `/__editor` 서빙, 파일 API, 가상 모듈 |
| `examples/sandbox` | 엔진 방식 샘플 |
| `examples/compat` | 호환 모드 샘플 |
| `templates/basic` | 새 프로젝트용 AI 가이드 |
| `scripts` | E2E · 스크린샷 스크립트 (Playwright) |
| `tests` | 단위 테스트 (vitest) |

---

## 🛠 개발

```bash
npm test                                                  # 단위 테스트
node scripts/e2e-editor.mjs http://localhost:5173 out     # 에디터 E2E (dev 서버 실행 중일 때)
node scripts/readme-shots.mjs http://localhost:5173 docs/images   # README 스크린샷 다시 찍기
```

| 명령 | 설명 |
|---|---|
| `npm run dev` | 엔진 방식 샘플(`examples/sandbox`) 실행 |
| `npm run dev -w compat-example` | 호환 모드 샘플(`examples/compat`) 실행 |
| `npm run build:editor` | 에디터 UI 빌드 |
| `npm run dev:editor` | 에디터 UI를 수정하면서 자동 빌드 |
| `npm test` | 단위 테스트 (vitest) |

---

## 📦 의존성

| 구분 | 패키지 | 버전 | 비고 |
|---|---|---|---|
| 실행 환경 | [Node.js](https://nodejs.org/) | 20.19+ | Vite 8 요구사항 |
| 런타임 (게임 빌드에 포함) | [three](https://threejs.org/) | ≥ 0.170 (peer) | 샘플은 0.187 사용 |
| 빌드 · 개발 서버 | [Vite](https://vite.dev/) | 8 | `@jam/vite-plugin`이 사용 |
| 에디터 UI (개발 중에만) | [React](https://react.dev/) · react-dom | 19 | |
| | [dockview-react](https://dockview.dev/) | 4 | 도킹 레이아웃 |
| | [zustand](https://zustand.docs.pmnd.rs/) | 5 | 상태 관리 |
| | [lucide-react](https://lucide.dev/) | 0.500 | 아이콘 |
| | @vitejs/plugin-react | 5 | |
| 언어 | [TypeScript](https://www.typescriptlang.org/) | 5 | |
| 테스트 | [vitest](https://vitest.dev/) | 5 | 단위 테스트 |
| | [Playwright](https://playwright.dev/) | 1.66 | E2E · 스크린샷 |

> 게임 빌드 결과물에는 `three`와 `@jam/runtime`만 들어감. 에디터 관련 패키지는 개발 서버에서만 쓰임.

---

## 📄 라이선스

[MIT](LICENSE)
