# jam-engine 프로젝트 규칙 (AI 작업 가이드)

이 프로젝트는 three.js + jam-engine으로 만든다. **배치·카메라·수치는 코드에 하드코딩하지 않는다.**
사람이 에디터(`npm run dev` → `/__editor/`)에서 직접 조정하기 때문이다.

## 어디에 무엇을 두는가

| 무엇 | 위치 | 비고 |
|---|---|---|
| 오브젝트 배치, 카메라 위치/각도, 조명 | `src/scenes/*.scene.json` | 에디터가 편집. 코드에서 `position.set(...)`으로 배치하지 말 것 |
| 재사용 오브젝트 묶음 | `src/prefabs/*.prefab.json` | 런타임 생성: `game.instantiate('enemy', { position })` |
| 게임 로직 | `src/components/*.ts` | `Component`를 상속해 export하면 자동 등록, 인스펙터에 표시 |
| 밸런스 수치 (속도, 쿨타임, 스폰 간격) | `tunables('그룹', {...})` | 값은 `src/data/tunables.json`에 저장됨 |
| 렌더링 효과 (픽셀화·외곽선·팔레트) | `src/data/pipeline.json` | 에디터 Pipeline 패널에서 편집 |
| 커스텀 후처리 셰이더 | `src/passes/*.ts` | `definePass({...})`를 export |
| 모델·텍스처 | `public/assets/...` | 씬에서는 `assets/models/a.glb`처럼 public/ 없이 참조 |

## 컴포넌트 작성법

```ts
import { Component, prop } from '@jam/runtime';

export class Enemy extends Component {
  static icon = 'skull';                       // lucide 아이콘 이름 (하이어라키·인스펙터 표시)
  static props = {
    speed: prop.number(3, { min: 0, max: 20 }),
    target: prop.node(),                        // 다른 노드 참조 (id)
    attack: prop.group('Attack'),               // 이후 prop들을 접이식 그룹으로
    damage: prop.number(10),
    reset: prop.button('resetStats', 'Reset'),  // 인스펙터 버튼 → this.resetStats()
  };
  declare speed: number;
  declare target: string | null;
  declare damage: number;

  start() {}
  update(dt: number) {
    const t = this.target && this.game.findById(this.target);
  }
  onTriggerEnter(other) {}                      // 콜라이더 필요
  resetStats() { this.damage = 10; }
}
```

- 오브젝트 찾기: `this.game.find('Name')`, `this.game.findByTag('enemy')`, `this.game.findById(id)`
- 다른 컴포넌트: `this.getComponent(Other)`
- 생성/삭제: `this.game.instantiate('prefabName', { position })`, `this.game.destroy(obj)`
- 애니메이션: `this.game.playAnimation(obj, 'Run')`
- 카메라: `this.game.camera` (씬에서 `main` 태그가 붙은 카메라)

## 콜라이더 (물리 시뮬레이션 없음)

`BoxCollider` / `SphereCollider` / `CapsuleCollider`를 노드에 추가한다 (에디터에서 Shift+C).
겹침 판정과 콜백(`onTriggerEnter/Stay/Exit`, `onCollisionEnter/Exit`), 쿼리만 제공한다.

```ts
this.game.physics.raycast(origin, dir, maxDist, { layers: ['ground'] });
this.game.physics.overlapSphere(center, radius);
this.game.physics.ignore('player', 'pickup');
```

밀어내기·중력은 직접 구현한다.

## 하지 말 것

- 씬 오브젝트를 코드에서 `new Mesh()` + `scene.add()`로 배치하기 → scene.json 노드나 프리팹으로 만든다
- 카메라 위치/FOV를 코드에 상수로 박기 → 씬의 카메라 노드를 쓴다
- 밸런스 숫자를 상수로 박기 → `tunables()`를 쓴다
- `renderer.render()`를 직접 호출하기 → 엔진이 파이프라인으로 렌더한다
- `scene.json`을 고칠 때 `id`를 바꾸기 (프리팹 오버라이드와 참조가 깨진다)
