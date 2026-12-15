import { describe, expect, it } from 'vitest';
import { Object3D, Vector3 } from 'three';
import { BoxCollider, CapsuleCollider, PhysicsWorld, SphereCollider, overlaps, type Collider } from '../packages/runtime/src/colliders';
import { Component } from '../packages/runtime/src/component';

// minimal game stand-in: colliders only need physics + componentsOf
function makeWorld() {
  const physics = new PhysicsWorld();
  const comps = new Map<Object3D, Component[]>();
  const game: any = { physics, componentsOf: (o: Object3D) => comps.get(o) ?? [] };
  const add = <T extends Collider>(C: new () => T, pos: [number, number, number], props: Record<string, unknown> = {}, extra?: Component) => {
    const o = new Object3D();
    o.position.set(...pos);
    o.updateMatrixWorld(true);
    const c = new C();
    Object.assign(c, { center: [0, 0, 0], isTrigger: false, layer: 'default', size: [1, 1, 1], radius: 0.5, height: 2, axis: 'y' }, props, { object: o, game, type: C.name });
    comps.set(o, extra ? [c, extra] : [c]);
    if (extra) Object.assign(extra, { object: o, game });
    physics.add(c);
    c.updateWorld();
    return c;
  };
  return { physics, add };
}

describe('collider overlap', () => {
  it('sphere-sphere', () => {
    const { add } = makeWorld();
    const a = add(SphereCollider, [0, 0, 0]);
    const b = add(SphereCollider, [0.9, 0, 0]);
    const c = add(SphereCollider, [1.1, 0, 0]);
    expect(overlaps(a, b)).toBe(true);
    expect(overlaps(a, c)).toBe(false);
  });

  it('box-sphere uses closest point', () => {
    const { add } = makeWorld();
    const box = add(BoxCollider, [0, 0, 0]);
    const near = add(SphereCollider, [0.9, 0, 0]);
    const corner = add(SphereCollider, [0.9, 0.9, 0]); // AABBs touch, real shapes do not
    expect(overlaps(box, near)).toBe(true);
    expect(overlaps(box, corner)).toBe(false);
  });

  it('capsule-capsule and capsule-sphere', () => {
    const { add } = makeWorld();
    const a = add(CapsuleCollider, [0, 0, 0]);
    const b = add(CapsuleCollider, [0.9, 0, 0]);
    const far = add(CapsuleCollider, [1.2, 0, 0]);
    const top = add(SphereCollider, [0, 1.4, 0]);
    expect(overlaps(a, b)).toBe(true);
    expect(overlaps(a, far)).toBe(false);
    expect(overlaps(a, top)).toBe(true);
  });

  it('box-capsule', () => {
    const { add } = makeWorld();
    const box = add(BoxCollider, [0, 0, 0]);
    const cap = add(CapsuleCollider, [0.95, 0, 0]);
    const capFar = add(CapsuleCollider, [1.1, 0, 0]);
    expect(overlaps(box, cap)).toBe(true);
    expect(overlaps(box, capFar)).toBe(false);
  });

  it('respects object scale', () => {
    const { add } = makeWorld();
    const a = add(SphereCollider, [0, 0, 0]);
    a.object.scale.setScalar(3);
    a.object.updateMatrixWorld(true);
    a.updateWorld();
    const b = add(SphereCollider, [1.9, 0, 0]);
    expect(overlaps(a, b)).toBe(true);
  });
});

describe('physics world', () => {
  it('fires enter / stay / exit in order for triggers', () => {
    const { physics, add } = makeWorld();
    const log: string[] = [];
    class Listener extends Component {
      onTriggerEnter() { log.push('enter'); }
      onTriggerStay() { log.push('stay'); }
      onTriggerExit() { log.push('exit'); }
    }
    add(SphereCollider, [0, 0, 0], {}, new Listener());
    const t = add(SphereCollider, [0.5, 0, 0], { isTrigger: true });
    physics.step();
    physics.step();
    t.object.position.x = 5;
    t.object.updateMatrixWorld(true);
    physics.step();
    expect(log).toEqual(['enter', 'stay', 'exit']);
  });

  it('raycast hits the nearest collider', () => {
    const { physics, add } = makeWorld();
    add(BoxCollider, [5, 0, 0]);
    const near = add(SphereCollider, [2, 0, 0]);
    const hit = physics.raycast(new Vector3(0, 0, 0), new Vector3(1, 0, 0));
    expect(hit?.collider).toBe(near);
    expect(hit?.distance).toBeCloseTo(1.5, 5);
    expect(physics.raycast(new Vector3(0, 0, 0), new Vector3(0, 1, 0))).toBeNull();
  });

  it('overlapSphere and ignored layers', () => {
    const { physics, add } = makeWorld();
    const a = add(SphereCollider, [0, 0, 0], { layer: 'player' });
    add(SphereCollider, [0.8, 0, 0], { layer: 'pickup' });
    expect(physics.overlapSphere(new Vector3(0, 0, 0), 0.1)).toEqual([a]);
    physics.ignore('player', 'pickup');
    let hits = 0;
    const l = new (class extends Component { onCollisionEnter() { hits++; } })();
    (a.game.componentsOf(a.object) as Component[]).push(l);
    physics.step();
    expect(hits).toBe(0);
  });
});
