import { describe, expect, it } from 'vitest';
import { cloneWithNewIds, findNode, insertNode, moveNodes, removeNodes, toPrettyJson, uniqueName } from '../packages/editor/src/doc';
import { expandPrefab } from '../packages/runtime/src/nodes';
import { exportTunables, loadTunables, setTunable, tunables } from '../packages/runtime/src/tunables';
import { resolveProps, prop } from '../packages/runtime/src/props';
import { objectPath, resolvePath } from '../packages/runtime/src/compat';
import { Object3D } from 'three';
import type { SceneData } from '../packages/runtime/src/types';

const scene = (): SceneData => ({
  version: 1,
  nodes: [
    { id: 'a', name: 'A', type: 'empty', children: [{ id: 'a1', name: 'A1', type: 'empty' }] },
    { id: 'b', name: 'B', type: 'empty' },
  ],
});

describe('scene document ops', () => {
  it('serialises round-trip unchanged', () => {
    const s = scene();
    expect(JSON.parse(toPrettyJson(s))).toEqual(s);
  });

  it('moves a node under another and keeps it unique', () => {
    const s = scene();
    moveNodes(s, ['b'], 'a', 0);
    expect(s.nodes.map((n) => n.id)).toEqual(['a']);
    expect(s.nodes[0].children!.map((n) => n.id)).toEqual(['b', 'a1']);
  });

  it('refuses to move a node into its own descendant', () => {
    const s = scene();
    moveNodes(s, ['a'], 'a1');
    expect(s.nodes.map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('removes nodes with their children', () => {
    const s = scene();
    removeNodes(s, ['a']);
    expect(findNode(s, 'a1')).toBeUndefined();
  });

  it('clones with fresh ids and unique names', () => {
    const s = scene();
    const c = cloneWithNewIds(s.nodes[0]);
    expect(c.id).not.toBe('a');
    expect(c.children![0].id).not.toBe('a1');
    insertNode(s, { ...c, name: uniqueName(s, 'A') }, null);
    expect(s.nodes[2].name).toBe('A (1)');
  });
});

describe('prefab expansion', () => {
  it('applies overrides to the right node', () => {
    const prefabs = { 'p.json': { version: 1 as const, root: { id: 'r', name: 'R', type: 'empty' as const, children: [{ id: 'c', name: 'C', type: 'primitive' as const, props: { color: '#fff' } }] } } };
    const out = expandPrefab({ id: 'i', name: 'I', type: 'prefab', src: 'p.json', overrides: { 'c.props.color': '#f00' } }, prefabs)!;
    expect(out.children![0].props!.color).toBe('#f00');
    expect(prefabs['p.json'].root.children[0].props.color).toBe('#fff');
  });
});

describe('tunables', () => {
  it('saved values override code defaults; export keeps only changes', () => {
    loadTunables({ t1: { speed: 9 } });
    const cfg = tunables('t1', { speed: 5, jump: { value: 2, min: 0, max: 10 } });
    expect(cfg.speed).toBe(9);
    expect(cfg.jump).toBe(2);
    setTunable('t1', 'jump', 4);
    expect(cfg.jump).toBe(4);
    setTunable('t1', 'speed', 5);
    expect(exportTunables().t1).toEqual({ jump: 4 });
  });
});

describe('props', () => {
  it('resolves defaults and skips buttons/groups', () => {
    const v = resolveProps({ a: prop.number(1), g: prop.group('G'), b: prop.vec3([1, 2, 3]), btn: prop.button('x') }, { a: 5 });
    expect(v).toEqual({ a: 5, b: [1, 2, 3] });
  });
});

describe('compat object paths', () => {
  it('round-trips names, duplicate names and unnamed objects', () => {
    const root = new Object3D();
    const a = new Object3D(); a.name = 'Tree';
    const b = new Object3D(); b.name = 'Tree';
    const c = new Object3D();
    const d = new Object3D(); d.name = 'Leaf';
    root.add(a, b, c);
    c.add(d);
    for (const o of [a, b, c, d]) expect(resolvePath(root, objectPath(o, root))).toBe(o);
    expect(objectPath(b, root)).toBe('Tree[1]');
    expect(objectPath(d, root)).toBe('#2/Leaf');
  });
});
