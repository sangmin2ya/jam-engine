import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useEditor, getState, setState, type Schemas } from '../store';
import { Icon, NODE_ICONS } from '../ui/Icon';
import { Check, ColorField, NumberField, PropList, Row, Section, Select, TextField, VecField, useMenu } from '../ui/fields';
import {
  addComponent,
  alignWithView,
  applyLiveToScene,
  commit,
  copyComponent,
  invokeComponentAction,
  markLiveEdited,
  navSelection,
  openScene,
  pasteComponent,
  recordOverride,
  removeComponent,
  resetComponent,
  setComponentProp,
  setNodeFields,
  toggleBookmark,
  toggleComponent,
  unpackPrefab,
} from '../actions';
import { findNode, type NodeData, type SceneData } from '../doc';
import { ACTIONS, keyOf } from '../shortcuts';
import { t } from '../i18n';

const TRANSFORM_SECTION = 'transform';

export function Inspector() {
  const playing = useEditor((s) => s.playing);
  const projectKind = useEditor((s) => s.projectKind);
  const selection = useEditor((s) => s.selection);
  const live = playing || projectKind === 'compat';
  return (
    <div className="panel inspector">
      <NavBar />
      {playing && <div className="play-strip"><Icon name="play" size={12} fill="currentColor" /> {t('플레이 중 · 정지하면 여기서 바꾼 값은 사라집니다')}</div>}
      <div className="inspector-scroll">
        {live ? (selection[0] ? <LiveInspector key={selection[0]} id={selection[0]} /> : <div className="empty-hint">{t('하이어라키나 뷰포트에서 오브젝트를 선택하세요.')}</div>) : selection.length ? <NodeInspector /> : <SceneSettings />}
      </div>
    </div>
  );
}

function NavBar() {
  const s = useEditor(useShallow((st) => ({ doc: st.doc, docPath: st.docPath, nodeBookmarks: st.nodeBookmarks, selHistIndex: st.selHistIndex, selHistory: st.selHistory, selection: st.selection })));
  const id = s.selection[0];
  const node = id && s.doc ? findNode(s.doc, id) : null;
  const marked = id ? s.nodeBookmarks.includes(id) : false;
  return (
    <div className="panel-toolbar nav-bar">
      <button className="icon-btn" disabled={s.selHistIndex <= 0} onClick={() => navSelection(-1)} title={t('뒤로 (Alt+←)')}><Icon name="arrow-left" /></button>
      <button className="icon-btn" disabled={s.selHistIndex >= s.selHistory.length - 1} onClick={() => navSelection(1)} title={t('앞으로 (Alt+→)')}><Icon name="arrow-right" /></button>
      <span className="nav-title">{node ? node.name : s.selection.length > 1 ? t('{n}개 선택', { n: s.selection.length }) : s.docPath ?? ''}</span>
      {node && (
        <button className={'icon-btn' + (marked ? ' on' : '')} onClick={() => toggleBookmark(node.id)} title={t('북마크')}>
          <Icon name="star" fill={marked ? 'currentColor' : 'none'} />
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ edit mode

function NodeInspector() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const schemas = useEditor((s) => s.schemas);
  const nodes = selection.map((id) => (doc ? findNode(doc, id) : undefined)).filter((n): n is NodeData => !!n);
  if (!nodes.length || !schemas) return null;
  const node = nodes[0];
  const multi = nodes.length > 1;
  const ids = nodes.map((n) => n.id);
  const typeIcon = NODE_ICONS[node.type] ?? NODE_ICONS.empty;

  return (
    <>
      <div className="node-header">
        <Check value={node.active !== false} onChange={(v) => setNodeFields(ids, (n) => (v ? delete n.active : (n.active = false)), 'active')} />
        <Icon name={typeIcon.icon} color={typeIcon.color} size={16} />
        {multi ? <span className="multi-label">{t('{n}개 노드', { n: nodes.length })}</span> : <TextField value={node.name} onChange={(v) => v.trim() && setNodeFields([node.id], (n) => (n.name = v.trim()), 'nodes')} />}
        <span className="type-badge">{node.type}</span>
      </div>
      {!multi && (
        <div className="node-tags">
          <Row label="Tags" tooltip={t("쉼표로 구분. 'main' 태그 카메라가 게임 카메라가 됩니다.")}>
            <TextField value={(node.tags ?? []).join(', ')} placeholder="player, enemy…" onChange={(v) => setNodeFields([node.id], (n) => {
              const t = v.split(',').map((x) => x.trim()).filter(Boolean);
              t.length ? (n.tags = t) : delete n.tags;
            }, 'nodes')} />
          </Row>
        </div>
      )}

      <Section id={TRANSFORM_SECTION} title="Transform" icon="move-3d" iconColor="#ff9a5a">
        {(['position', 'rotation', 'scale'] as const).map((f) => {
          const def = f === 'scale' ? [1, 1, 1] : [0, 0, 0];
          const v = node[f] ?? def;
          const mod = JSON.stringify(v) !== JSON.stringify(def);
          return (
            <Row key={f} label={f[0].toUpperCase() + f.slice(1)} modified={mod} onReset={() => setNodeFields(ids, (n) => delete n[f], 'transform')}>
              <VecField value={v} step={f === 'rotation' ? 1 : f === 'scale' ? 0.05 : 0.1} onChange={(nv) => setNodeFields(ids, (n) => {
                if (multi) {
                  // apply only the changed axis to every selected node
                  const cur = (n[f] ?? def).slice();
                  nv.forEach((x, i) => { if (x !== v[i]) cur[i] = x; });
                  n[f] = cur as any;
                } else n[f] = nv as any;
              }, 'transform', `tr:${ids.join()}:${f}`)} />
            </Row>
          );
        })}
      </Section>

      {!multi && <TypeSection node={node} schemas={schemas} />}
      {!multi && (node.components ?? []).map((c, i) => <ComponentSection key={i + c.type} node={node} index={i} schemas={schemas} />)}
      {!multi && <AddComponent node={node} schemas={schemas} />}
    </>
  );
}

function TypeSection({ node, schemas }: { node: NodeData; schemas: Schemas }) {
  const schema = schemas.nodes[node.type] ?? [];
  const icon = NODE_ICONS[node.type] ?? NODE_ICONS.empty;
  if (node.type === 'prefab') {
    return (
      <Section id="props:prefab" title="Prefab Instance" icon="package" iconColor={icon.color}>
        <Row label="Source"><span className="mono small">{node.src}</span></Row>
        <div className="btn-row">
          <button className="btn" onClick={() => node.src && openScene(node.src)}><Icon name="external-link" size={12} /> {t('프리팹 열기')}</button>
          <button className="btn" onClick={() => unpackPrefab(node.id)}><Icon name="package-open" size={12} /> {t('풀기')}</button>
        </div>
        {node.overrides && Object.keys(node.overrides).length > 0 && <div className="hint">{t('오버라이드 {n}개', { n: Object.keys(node.overrides).length })}</div>}
      </Section>
    );
  }
  if (!schema.length) return null;
  return (
    <Section id={`props:${node.type}`} title={node.type[0].toUpperCase() + node.type.slice(1)} icon={icon.icon} iconColor={icon.color}>
      <PropList
        schema={schema}
        values={node.props}
        idPrefix={`props:${node.type}`}
        onChange={(k, v) => setNodeFields([node.id], (n) => {
          (n.props ??= {})[k] = v;
        }, 'nodes', `props:${node.id}:${k}`)}
      />
      {node.type === 'camera' && (
        <div className="btn-row">
          <button className="btn" onClick={alignWithView} title="Ctrl+Shift+F"><Icon name="scan-eye" size={12} /> {t('현재 뷰에 맞추기')}</button>
          <button className="btn" onClick={() => getState().bridge?.alignViewToNode(node.id)} title="Alt+Shift+F"><Icon name="eye" size={12} /> {t('뷰를 카메라로')}</button>
        </div>
      )}
    </Section>
  );
}

function ComponentSection({ node, index, schemas, floating }: { node: NodeData; index: number; schemas: Schemas; floating?: boolean }) {
  const c = node.components![index];
  const info = schemas.components[c.type];
  const menu = useMenu();
  const sectionId = `comp:${c.type}`;
  const onHeaderPointerDown = (e: React.PointerEvent) => {
    if (!e.altKey || floating) return;
    e.preventDefault();
    e.stopPropagation();
    const id = Math.random().toString(36).slice(2);
    setState((s) => ({ floating: [...s.floating, { id, nodeId: node.id, compIndex: index, x: e.clientX - 150, y: e.clientY - 12 }] }));
  };
  const items = (): Parameters<typeof menu.open>[1] => [
          { label: c.enabled === false ? t('활성화') : t('비활성화'), icon: 'power', shortcut: keyOf('i.toggle'), onClick: () => toggleComponent(node.id, index) },
          { label: t('이 섹션만 펼치기'), icon: 'focus', shortcut: keyOf('i.isolate'), onClick: () => ACTIONS['i.isolate'].run({ scope: 'inspector', sectionId: floating ? `float:${sectionId}` : sectionId }) },
          'sep',
          { label: t('복사'), icon: 'copy', shortcut: keyOf('i.copy'), onClick: () => copyComponent(node.id, index) },
          { label: t('값 붙여넣기'), icon: 'clipboard-paste', shortcut: keyOf('i.paste'), onClick: () => pasteComponent([node.id], index), disabled: !getState().componentClipboard },
          { label: t('초기화'), icon: 'rotate-ccw', onClick: () => resetComponent(node.id, index) },
          { label: t('분리 창으로'), icon: 'picture-in-picture-2', shortcut: t('Alt+드래그'), onClick: () => setState((s) => ({ floating: [...s.floating, { id: Math.random().toString(36).slice(2), nodeId: node.id, compIndex: index, x: 400, y: 200 }] })) },
          'sep',
          { label: t('제거'), icon: 'trash-2', shortcut: keyOf('i.remove'), danger: true, onClick: () => removeComponent(node.id, index) },
  ];
  return (
    <Section
      id={floating ? `float:${sectionId}` : sectionId}
      nodeId={node.id}
      compIndex={index}
      dim={c.enabled === false}
      icon={info?.icon ?? (c.type.endsWith('Collider') ? 'box-select' : 'file-code')}
      iconColor={c.type.endsWith('Collider') ? '#5cff7a' : '#e8e06a'}
      title={info ? c.type : <span className="missing">{c.type} {t('(없는 컴포넌트)')}</span>}
      onHeaderPointerDown={onHeaderPointerDown}
      headerExtra={<span onClick={(e) => e.stopPropagation()}><Check value={c.enabled !== false} onChange={() => toggleComponent(node.id, index)} /></span>}
      onHeaderContextMenu={(e) => { e.preventDefault(); menu.open(e, items()); }}
      right={
        <button className="icon-btn" title={t('컴포넌트 메뉴 (헤더 우클릭)')} onClick={(e) => menu.open(e, items())}>
          <Icon name="ellipsis-vertical" />
        </button>
      }
    >
      {info ? (
        <PropList
          schema={info.schema}
          values={c.props}
          idPrefix={sectionId}
          onChange={(k, v) => setComponentProp(node.id, index, k, v)}
          onAction={(a) => invokeComponentAction(node.id, index, a)}
        />
      ) : (
        <div className="hint">{t("src/components 에서 '{name}' 클래스를 export 했는지 확인하세요.", { name: c.type })}</div>
      )}
      {menu.el}
    </Section>
  );
}

function AddComponent({ node, schemas }: { node: NodeData; schemas: Schemas }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const has = new Set((node.components ?? []).map((c) => c.type));
  const all = Object.entries(schemas.components).filter(([name]) => name.toLowerCase().includes(q.toLowerCase()));
  const list = [...all.filter(([, i]) => i.collider), ...all.filter(([, i]) => !i.collider)];
  const firstFree = list.find(([n]) => !has.has(n));
  const pick = (name: string, info: { collider?: boolean }) => {
    if (info.collider) {
      const fit = getState().bridge?.computeColliderFit(node.id);
      addComponent(node.id, name, fit ? (fit as any)[name] : undefined);
    } else addComponent(node.id, name);
    setOpen(false);
    setQ('');
  };
  return (
    <div className="add-component">
      <button className="btn wide" onClick={() => setOpen(!open)}><Icon name="plus" size={12} /> {t('컴포넌트 추가')}</button>
      {open && (
        <div className="add-component-list">
          <input autoFocus className="text-input" placeholder={t('검색…')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && firstFree) { pick(firstFree[0], firstFree[1]); }
            if (e.key === 'Escape') setOpen(false);
          }} />
          {list.map(([name, info], i) => (
            <Fragment key={name}>
              {(i === 0 || !!list[i - 1][1].collider !== !!info.collider) && <div className="group-label">{info.collider ? t('물리 (콜라이더)') : t('스크립트')}</div>}
              <button className="menu-item" disabled={has.has(name)} title={has.has(name) ? t('이미 추가됨') : undefined} onClick={() => pick(name, info)}>
                <span className="menu-icon"><Icon name={info.icon ?? (info.collider ? 'shield' : 'file-code')} size={13} color={info.collider ? '#5cd67a' : '#e8e06a'} /></span>
                <span className="menu-label">{name}</span>
                {has.has(name) && <span className="menu-shortcut">{t('추가됨')}</span>}
              </button>
            </Fragment>
          ))}
          {!list.length && <div className="hint" style={{ padding: 6 }}>{t("'{q}' 컴포넌트가 없습니다. src/components에 클래스를 export하면 여기에 나타납니다.", { q })}</div>}
        </div>
      )}
    </div>
  );
}

/** detached component window (Alt+drag a component header) */
export function FloatingComponent({ id, nodeId, compIndex, x, y }: { id: string; nodeId: string; compIndex: number; x: number; y: number }) {
  const doc = useEditor((s) => s.doc);
  const schemas = useEditor((s) => s.schemas);
  const node = doc ? findNode(doc, nodeId) : undefined;
  const [pos, setPos] = useState({ x, y });
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const close = () => setState((s) => ({ floating: s.floating.filter((f) => f.id !== id) }));
  if (!node || !schemas || !node.components?.[compIndex]) return null;
  return (
    <div className="floating-window" style={{ left: pos.x, top: pos.y }}>
      <div
        className="floating-title"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
        }}
        onPointerMove={(e) => drag.current && setPos({ x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy })}
        onPointerUp={() => (drag.current = null)}
      >
        <Icon name="pin" size={12} /> {node.name} · {node.components[compIndex].type}
        <button className="icon-btn" onClick={close}><Icon name="x" /></button>
      </div>
      <div className="floating-body inspector">
        <ComponentSection node={node} index={compIndex} schemas={schemas} floating />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ scene settings (nothing selected)

function SceneSettings() {
  const doc = useEditor((s) => s.doc);
  const docKind = useEditor((s) => s.docKind);
  if (!doc) return <div className="empty-hint">{t('열린 씬이 없습니다.')}</div>;
  const st = doc.settings ?? {};
  const set = (patch: (s: NonNullable<SceneData["settings"]>) => void, key?: string) =>
    commit((d) => {
      d.settings ??= {};
      patch(d.settings);
    }, { kind: 'settings' }, key);
  return (
    <>
      <Section id="scene:env" title={docKind === 'prefab' ? t('Prefab 미리보기 환경') : 'Scene Environment'} icon="globe" iconColor="#7fb4ff">
        <Row label="Background">
          <div className="row-inline">
            <Check value={!!st.background} onChange={(v) => set((s) => (s.background = v ? '#2b3a55' : null))} />
            {st.background && <ColorField value={st.background} onChange={(v) => set((s) => (s.background = v), 'bg')} />}
          </div>
        </Row>
        <Row label="Ambient">
          <div className="row-inline">
            <ColorField value={st.ambient?.color ?? '#ffffff'} onChange={(v) => set((s) => (s.ambient = { intensity: s.ambient?.intensity ?? 0.5, color: v }), 'amb')} />
          </div>
        </Row>
        <Row label="Ambient Intensity">
          <NumberField value={st.ambient?.intensity ?? 0} min={0} max={5} step={0.05} onChange={(v) => set((s) => (s.ambient = { color: s.ambient?.color ?? '#ffffff', intensity: v }), 'ambi')} />
        </Row>
        <Row label="Shadows"><Check value={st.shadows !== false} onChange={(v) => set((s) => (s.shadows = v))} /></Row>
        <Row label="Tone Mapping">
          <Select value={st.toneMapping ?? 'none'} options={['none', 'aces', 'agx', 'neutral']} onChange={(v) => set((s) => (s.toneMapping = v as any))} />
        </Row>
      </Section>
      <Section id="scene:fog" title="Fog" icon="cloud-fog" iconColor="#a9b7c9">
        <Row label="Enabled"><Check value={!!st.fog} onChange={(v) => set((s) => (s.fog = v ? { color: (s.background as string) ?? '#888888', near: 20, far: 60 } : null))} /></Row>
        {st.fog && (
          <>
            <Row label="Color"><ColorField value={st.fog.color} onChange={(v) => set((s) => (s.fog = { ...s.fog!, color: v }), 'fogc')} /></Row>
            <Row label="Near"><NumberField value={st.fog.near} min={0} step={0.5} onChange={(v) => set((s) => (s.fog = { ...s.fog!, near: v }), 'fogn')} /></Row>
            <Row label="Far"><NumberField value={st.fog.far} min={0} step={0.5} onChange={(v) => set((s) => (s.fog = { ...s.fog!, far: v }), 'fogf')} /></Row>
          </>
        )}
      </Section>
      <CameraBookmarks />
    </>
  );
}

function CameraBookmarks() {
  const doc = useEditor((s) => s.doc);
  const bookmarks = doc?.editor?.bookmarks ?? [];
  const add = () => {
    const b = getState().bridge;
    if (!b) return;
    const name = prompt(t('뷰 북마크 이름'), `View ${bookmarks.length + 1}`);
    if (!name) return;
    const state = b.getEditorCamera();
    commit((d) => {
      d.editor ??= {};
      (d.editor.bookmarks ??= []).push({ name, position: state.pivot as any, rotation: [state.yaw, state.pitch, state.distance], props: state });
    }, { kind: 'none' });
  };
  return (
    <Section id="scene:bookmarks" title="View Bookmarks" icon="bookmark" iconColor="#ffb547">
      {bookmarks.map((b, i) => (
        <div key={i} className="bookmark-row">
          <button className="btn grow" onClick={() => getState().bridge?.setEditorCamera(b.props)}><Icon name="eye" size={12} /> {b.name}</button>
          <button className="icon-btn" onClick={() => commit((d) => d.editor!.bookmarks!.splice(i, 1), { kind: 'none' })}><Icon name="x" /></button>
        </div>
      ))}
      <button className="btn wide" onClick={add}><Icon name="plus" size={12} /> {t('현재 뷰 저장')}</button>
    </Section>
  );
}

// ------------------------------------------------------------------ play / compat mode (live)

function LiveInspector({ id }: { id: string }) {
  const bridge = useEditor((s) => s.bridge);
  const bridgeMode = useEditor((s) => s.bridgeMode);
  const schemas = useEditor((s) => s.schemas);
  const [info, setInfo] = useState<any>(null);
  const editing = useRef(0);

  useEffect(() => {
    if (!bridge) return;
    const poll = () => {
      if (performance.now() - editing.current < 400) return;
      try {
        const i = bridge.inspect(id);
        setInfo(i ? structuredClone(i) : null);
      } catch {}
    };
    poll();
    const t = setInterval(poll, 200);
    return () => clearInterval(t);
  }, [bridge, id]);

  const compat = bridgeMode === 'compat';
  const set = (field: string, value: unknown, override?: Record<string, unknown>) => {
    editing.current = performance.now();
    bridge?.setLive(id, field, value);
    if (!compat) markLiveEdited();
    setInfo((cur: any) => cur && patchInfo(cur, field, value));
    if (compat && override) recordOverride(id, override);
  };

  const comps = useMemo(() => info?.components ?? [], [info]);
  if (!info) return <div className="empty-hint">{t('오브젝트가 사라졌습니다.')}</div>;

  return (
    <>
      <div className="node-header">
        <Check value={info.visible} onChange={(v) => set('visible', v, { visible: v })} />
        <span className="live-name">{info.name || t('(이름 없음)')}</span>
        <span className="type-badge">{info.type}</span>
      </div>
      {info.path && info.path !== info.name && <div className="hint mono small path">{info.path}</div>}
      {compat && !info.name && <div className="hint warn">{t('이름 없는 오브젝트는 경로(#index)로 저장돼 구조가 바뀌면 어긋날 수 있습니다. 코드에서 name을 지정하세요.')}</div>}
      <Section
        id={TRANSFORM_SECTION}
        title="Transform"
        icon="move-3d"
        iconColor="#ff9a5a"
        right={!compat && info.jamId ? (
          <button className="icon-btn" title={t('이 값을 씬에 적용')} onClick={() => applyLiveToScene(id, 'transform')}><Icon name="save" /></button>
        ) : compat ? (
          <button className="icon-btn" title={t('코드로 복사')} onClick={() => copyAsCode(info)}><Icon name="code" /></button>
        ) : null}
      >
        {(['position', 'rotation', 'scale'] as const).map((f) => (
          <Row key={f} label={f[0].toUpperCase() + f.slice(1)}>
            <VecField value={info.transform[f]} step={f === 'rotation' ? 1 : f === 'scale' ? 0.05 : 0.1} onChange={(v) => set(f, v, { [f]: v })} />
          </Row>
        ))}
      </Section>
      {info.camera && (
        <Section id="live:camera" title="Camera" icon="video" iconColor="#c79bff">
          {Object.entries(info.camera).filter(([k]) => k !== 'projection').map(([k, v]) => (
            <Row key={k} label={k}>
              <NumberField value={v as number} step={k === 'fov' ? 1 : 0.1} onChange={(nv) => set(`camera.${k}`, nv, { camera: { ...(getState().overrides[info.path]?.camera ?? {}), [k]: nv } })} />
            </Row>
          ))}
        </Section>
      )}
      {info.light && (
        <Section id="live:light" title="Light" icon="lightbulb" iconColor="#ffd866">
          <Row label="Color"><ColorField value={info.light.color} onChange={(v) => set('light.color', v)} /></Row>
          <Row label="Intensity"><NumberField value={info.light.intensity} min={0} step={0.1} onChange={(v) => set('light.intensity', v)} /></Row>
        </Section>
      )}
      {comps.map((c: any, i: number) => {
        const def = schemas?.components[c.type];
        return (
          <Section
            key={i}
            id={`comp:${c.type}`}
            nodeId={id}
            compIndex={i}
            dim={!c.enabled}
            icon={def?.icon ?? 'file-code'}
            iconColor={c.type.endsWith('Collider') ? '#5cff7a' : '#e8e06a'}
            title={c.type}
            headerExtra={<span onClick={(e) => e.stopPropagation()}><Check value={c.enabled} onChange={(v) => set(`comp.${i}.enabled`, v)} /></span>}
            right={info.jamId && c.dataIndex >= 0 ? (
              <button className="icon-btn" title={t('플레이 중 값을 씬에 저장')} onClick={() => applyLiveToScene(id, { compIndex: c.dataIndex })}><Icon name="save" /></button>
            ) : null}
          >
            {def && <PropList schema={def.schema} values={c.values} idPrefix={`live:${c.type}`} onChange={(k, v) => set(`comp.${i}.${k}`, v)} />}
          </Section>
        );
      })}
    </>
  );
}

function patchInfo(info: any, field: string, value: any) {
  const c = structuredClone(info);
  if (['position', 'rotation', 'scale'].includes(field)) c.transform[field] = value;
  else if (field === 'visible') c.visible = value;
  else if (field.startsWith('comp.')) {
    const [, idx, prop] = field.split('.');
    if (prop === 'enabled') c.components[idx].enabled = value;
    else c.components[idx].values[prop] = value;
  } else if (field.startsWith('camera.')) c.camera[field.slice(7)] = value;
  else if (field.startsWith('light.')) c.light[field.slice(6)] = value;
  return c;
}

function copyAsCode(info: any) {
  const v = (a: number[]) => a.map((x) => +x.toFixed(4)).join(', ');
  const d2r = (a: number[]) => a.map((x) => `${+x.toFixed(3)} * Math.PI / 180`).join(', ');
  const name = info.name ? `scene.getObjectByName('${info.name}')!` : `/* ${info.path} */ obj`;
  let code = `// ${info.path}\nconst o = ${name};\no.position.set(${v(info.transform.position)});\no.rotation.set(${d2r(info.transform.rotation)}, 'YXZ');\no.scale.set(${v(info.transform.scale)});`;
  if (info.camera) code += Object.entries(info.camera).filter(([k]) => k !== 'projection').map(([k, val]) => `\n(o as any).${k} = ${+(val as number).toFixed(4)};`).join('') + '\n(o as any).updateProjectionMatrix();';
  navigator.clipboard.writeText(code);
  setState({ toast: t('코드가 클립보드에 복사됨') });
  setTimeout(() => setState({ toast: null }), 1800);
}

export { ComponentSection };
