import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditor, setState, getState, type LiveNode } from '../store';
import { Icon, LIVE_ICONS, NODE_ICONS } from '../ui/Icon';
import { useMenu } from '../ui/fields';
import { ACTIONS, keyOf } from '../shortcuts';
import {
  addNode,
  createPrefab,
  deleteNodes,
  duplicateNodes,
  handleDrop,
  navSelection,
  renameNode,
  reparent,
  select,
  setEditorMeta,
  toggleActive,
  toggleBookmark,
  unpackPrefab,
} from '../actions';
import { findParent, type NodeData } from '../doc';
import { t } from '../i18n';

interface Row {
  id: string;
  name: string;
  depth: number;
  hasChildren: boolean;
  icon: { icon: string; color: string };
  active: boolean;
  comps: string[];
  color?: string;
  locked?: boolean;
  prefab?: boolean;
  /** for indent guides: whether each ancestor level continues below */
  guides: boolean[];
  last: boolean;
  parentId: string | null;
  index: number;
}

const ROW_COLORS = ['', '#e05561', '#e8a33d', '#d9c843', '#5fbf5f', '#3fb6c6', '#4f86e8', '#9b6be8', '#d66bb8', '#8a8f9c'];
const ROW_ICONS = ['', 'star', 'flag', 'user', 'swords', 'heart', 'coins', 'trees', 'house', 'zap', 'eye', 'music', 'gem', 'skull', 'bug', 'cloud'];

function compIcon(type: string, schemas: any): string {
  return schemas?.components?.[type]?.icon ?? (type.endsWith('Collider') ? 'box-select' : 'file-code');
}

export function SceneTree() {
  const doc = useEditor((s) => s.doc);
  const liveTree = useEditor((s) => s.liveTree);
  const bridgeMode = useEditor((s) => s.bridgeMode);
  const playing = useEditor((s) => s.playing);
  const projectKind = useEditor((s) => s.projectKind);
  const selection = useEditor((s) => s.selection);
  // reveal the selected row (viewport picks, new nodes, drops…) without jumping if already visible
  const rowsRef = useRef<HTMLDivElement>(null);
  const lastSel = selection[selection.length - 1];
  useEffect(() => {
    if (!lastSel) return;
    const id = requestAnimationFrame(() => {
      const el = rowsRef.current?.querySelector(`[data-id="${CSS.escape(lastSel)}"]`);
      el?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(id);
  }, [lastSel]);
  const expanded = useEditor((s) => s.expanded);
  const renaming = useEditor((s) => s.renaming);
  const filter = useEditor((s) => s.hierarchyFilter);
  const schemas = useEditor((s) => s.schemas);
  const bookmarks = useEditor((s) => s.nodeBookmarks);
  const docKind = useEditor((s) => s.docKind);
  const live = playing || projectKind === 'compat';
  const menu = useMenu();
  const [drag, setDrag] = useState<{ over: string | null; pos: 'before' | 'inside' | 'after' } | null>(null);
  const [metaPopup, setMetaPopup] = useState<{ id: string; x: number; y: number } | null>(null);
  const lastClicked = useRef<string | null>(null);

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    const f = filter.trim().toLowerCase();
    if (live) {
      const visit = (nodes: LiveNode[], depth: number, guides: boolean[], parentId: string | null) => {
        nodes.forEach((n, i) => {
          const last = i === nodes.length - 1;
          const match = !f || n.name.toLowerCase().includes(f);
          if (match)
            out.push({
              id: n.key, name: n.name, depth, hasChildren: n.children.length > 0,
              icon: (n.jamType && NODE_ICONS[n.jamType]) || LIVE_ICONS[n.type] || { icon: 'circle-dot', color: '#999' },
              active: n.visible, comps: n.comps, guides, last, parentId, index: i,
            });
          if (n.children.length && (expanded[n.key] || f)) visit(n.children, depth + 1, [...guides, !last], n.key);
        });
      };
      visit(liveTree, 0, [], null);
    } else if (doc) {
      const visit = (nodes: NodeData[], depth: number, guides: boolean[], parentId: string | null) => {
        nodes.forEach((n, i) => {
          const last = i === nodes.length - 1;
          const match = !f || n.name.toLowerCase().includes(f) || (n.tags ?? []).some((t) => t.toLowerCase().includes(f)) || (n.components ?? []).some((c) => c.type.toLowerCase().includes(f));
          const base = NODE_ICONS[n.type] ?? NODE_ICONS.empty;
          if (match)
            out.push({
              id: n.id, name: n.name, depth, hasChildren: !!n.children?.length,
              icon: n.editor?.icon ? { icon: n.editor.icon, color: n.editor.color || base.color } : base,
              active: n.active !== false, comps: (n.components ?? []).map((c) => c.type), color: n.editor?.color,
              locked: n.editor?.locked, prefab: n.type === 'prefab', guides, last, parentId, index: i,
            });
          if (n.children?.length && (expanded[n.id] || f)) visit(n.children, depth + 1, [...guides, !last], n.id);
        });
      };
      visit(doc.nodes, 0, [], null);
    }
    return out;
  }, [doc, liveTree, live, expanded, filter]);

  const onRowClick = (e: React.MouseEvent, row: Row) => {
    if (e.altKey && !live) {
      setMetaPopup({ id: row.id, x: e.clientX, y: e.clientY });
      return;
    }
    if (e.shiftKey && lastClicked.current) {
      const a = rows.findIndex((r) => r.id === lastClicked.current);
      const b = rows.findIndex((r) => r.id === row.id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        select(rows.slice(lo, hi + 1).map((r) => r.id));
        return;
      }
    }
    lastClicked.current = row.id;
    select([row.id], e.ctrlKey || e.metaKey);
  };

  const addMenuItems = (parentId: string | null) => [
    { label: 'Empty', icon: 'move-3d', onClick: () => addNode('empty', { parentId }) },
    { label: 'Box', icon: 'box', onClick: () => addNode('box', { parentId }) },
    { label: 'Sphere', icon: 'circle', onClick: () => addNode('sphere', { parentId }) },
    { label: 'Plane', icon: 'square', onClick: () => addNode('plane', { parentId }) },
    { label: 'Cylinder', icon: 'cylinder', onClick: () => addNode('cylinder', { parentId }) },
    { label: 'Capsule', icon: 'pill', onClick: () => addNode('capsule', { parentId }) },
    'sep' as const,
    { label: 'Directional Light', icon: 'sun', onClick: () => addNode('directional', { parentId }) },
    { label: 'Point Light', icon: 'lightbulb', onClick: () => addNode('point', { parentId }) },
    { label: 'Spot Light', icon: 'flashlight', onClick: () => addNode('spot', { parentId }) },
    { label: 'Hemisphere Light', icon: 'cloud-sun', onClick: () => addNode('hemisphere', { parentId }) },
    'sep' as const,
    { label: 'Camera', icon: 'video', onClick: () => addNode('camera', { parentId }) },
    { label: 'Sprite', icon: 'image', onClick: () => addNode('sprite', { parentId }) },
    { label: t('Marker (스폰/웨이포인트)'), icon: 'map-pin', onClick: () => addNode('marker', { parentId }) },
  ];

  const onContext = (e: React.MouseEvent, row: Row | null) => {
    e.preventDefault();
    if (live) {
      if (!row) return;
      menu.open(e, [
        { label: t('포커스'), icon: 'scan', shortcut: keyOf('h.focus'), onClick: () => getState().bridge?.focus([row.id]) },
        { label: row.active ? t('숨기기') : t('보이기'), icon: 'eye', shortcut: keyOf('h.toggleActive'), onClick: () => getState().bridge?.setLive(row.id, 'visible', !row.active) },
      ]);
      return;
    }
    if (row && !selection.includes(row.id)) select([row.id]);
    const ids = row ? (selection.includes(row.id) ? selection : [row.id]) : [];
    menu.open(e, [
      {
        label: row ? t('자식 노드 추가…') : t('노드 추가…'), icon: 'plus',
        onClick: () => setTimeout(() => menu.open(e, addMenuItems(row?.id ?? null)), 0),
      },
      'sep',
      ...(row
        ? [
            { label: t('뷰포트에서 포커스'), icon: 'scan', shortcut: keyOf('h.focus'), onClick: () => getState().bridge?.focus(ids) },
            { label: t('이름 변경'), icon: 'pencil', shortcut: keyOf('edit.rename'), onClick: () => setState({ renaming: row.id }) },
            { label: t('복제'), icon: 'copy', shortcut: keyOf('edit.duplicate'), onClick: () => duplicateNodes(ids) },
            { label: row.active ? t('비활성화') : t('활성화'), icon: 'eye', shortcut: keyOf('h.toggleActive'), onClick: () => toggleActive(ids) },
            { label: bookmarks.includes(row.id) ? t('북마크 해제') : t('북마크'), icon: 'star', onClick: () => toggleBookmark(row.id) },
            { label: row.locked ? t('잠금 해제') : t('잠금 (뷰포트 선택 방지)'), icon: row.locked ? 'lock-open' : 'lock', onClick: () => setEditorMeta(row.id, { locked: !row.locked }) },
            { label: t('아이콘·색상…'), icon: 'palette', shortcut: t('Alt+클릭'), onClick: () => setMetaPopup({ id: row.id, x: e.clientX, y: e.clientY }) },
            'sep' as const,
            row.prefab
              ? { label: t('프리팹 풀기 (Unpack)'), icon: 'package-open', onClick: () => unpackPrefab(row.id) }
              : { label: t('프리팹으로 만들기'), icon: 'package', onClick: () => createPrefab(row.id), disabled: docKind === 'prefab' },
            { label: t('루트로 이동'), icon: 'corner-left-up', onClick: () => reparent(ids, null) },
            'sep' as const,
            ...(row.hasChildren ? [{ label: expanded[row.id] ? t('접기') : t('펼치기'), icon: 'chevrons-up-down', shortcut: keyOf('h.expand'), onClick: () => setState({ expanded: { ...getState().expanded, [row.id]: !getState().expanded[row.id] } }) }] : []),
            { label: t('이 노드만 펼치기'), icon: 'focus', shortcut: keyOf('h.isolate'), onClick: () => ACTIONS['h.isolate'].run({ scope: 'hierarchy', nodeId: row.id }) },
            { label: t('모두 접기'), icon: 'chevrons-down-up', shortcut: keyOf('h.collapseAll'), onClick: () => ACTIONS['h.collapseAll'].run({ scope: 'hierarchy' }) },
            'sep' as const,
            { label: t('삭제'), icon: 'trash-2', shortcut: keyOf('edit.delete', 'h.delete'), danger: true, onClick: () => deleteNodes(ids) },
          ]
        : []),
    ]);
  };

  // ---- drag & drop (reparent / asset drop)
  const onDragStart = (e: React.DragEvent, row: Row) => {
    if (live) return e.preventDefault();
    const ids = selection.includes(row.id) ? selection : [row.id];
    e.dataTransfer.setData('application/x-jam-nodes', JSON.stringify(ids));
    e.dataTransfer.effectAllowed = 'move';
  };
  const onDragOver = (e: React.DragEvent, row: Row | null) => {
    const types = e.dataTransfer.types;
    if (live || (!types.includes('application/x-jam-nodes') && !types.includes('application/x-jam-asset'))) return;
    e.preventDefault();
    if (!row) return setDrag({ over: null, pos: 'inside' });
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    setDrag({ over: row.id, pos: y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside' });
  };
  const onDrop = (e: React.DragEvent, row: Row | null) => {
    e.preventDefault();
    const pos = drag?.pos ?? 'inside';
    setDrag(null);
    const nodes = e.dataTransfer.getData('application/x-jam-nodes');
    const asset = e.dataTransfer.getData('application/x-jam-asset');
    if (nodes) {
      const ids: string[] = JSON.parse(nodes);
      if (!row) return reparent(ids, null);
      if (pos === 'inside') {
        reparent(ids, row.id);
        setState({ expanded: { ...getState().expanded, [row.id]: true } });
      } else {
        const loc = doc && findParent(doc, row.id);
        if (loc) reparent(ids, loc.parent?.id ?? null, loc.index + (pos === 'after' ? 1 : 0));
      }
    } else if (asset) {
      handleDrop(JSON.parse(asset), [0, 0, 0], row && pos === 'inside' ? row.id : null);
    }
  };

  const selSet = new Set(selection);
  const showBookmarks = !live && bookmarks.length > 0;

  return (
    <div className="panel scene-tree" onContextMenu={(e) => onContext(e, null)}>
      <div className="panel-toolbar">
        {!live && (
          <button className="icon-btn" title={t('노드 추가')} onClick={(e) => menu.open(e, addMenuItems(null))}>
            <Icon name="plus" />
          </button>
        )}
        <div className="search">
          <Icon name="search" size={12} />
          <input placeholder={t('검색')} title={t('이름 · 태그(#tag) · 컴포넌트 이름으로 검색')} value={filter} onChange={(e) => setState({ hierarchyFilter: e.target.value })} />
        </div>
        <button className="icon-btn" title={t('선택 히스토리 뒤로 (Alt+←)')} onClick={() => navSelection(-1)}><Icon name="arrow-left" /></button>
        <button className="icon-btn" title={t('선택 히스토리 앞으로 (Alt+→)')} onClick={() => navSelection(1)}><Icon name="arrow-right" /></button>
      </div>
      {showBookmarks && (
        <div className="bookmark-bar">
          {bookmarks.map((id) => {
            const r = doc && rows.find((x) => x.id === id);
            const name = r?.name ?? (doc ? findName(doc.nodes, id) : null);
            if (!name) return null;
            return (
              <button key={id} className={'bookmark' + (selSet.has(id) ? ' active' : '')} onClick={() => select([id])} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); toggleBookmark(id); }} title={t('클릭: 선택 / x 또는 우클릭: 해제')}>
                <Icon name="star" size={11} /> {name}
                <span
                  className="bookmark-x"
                  role="button"
                  title={t('북마크 해제')}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleBookmark(id);
                  }}
                >
                  <Icon name="x" size={10} />
                </span>
              </button>
            );
          })}
        </div>
      )}
      {live && <div className="live-banner"><Icon name={playing ? 'play' : 'plug'} size={12} /> {playing ? t('플레이 중: 실행 중인 씬 (라이브)') : t('호환 모드: 실행 중인 씬 (라이브)')}</div>}
      <div className="tree-rows" ref={rowsRef} onDragOver={(e) => onDragOver(e, null)} onDrop={(e) => onDrop(e, null)}>
        {rows.map((row, i) => (
          <div
            key={row.id}
            className={'tree-row' + (selSet.has(row.id) ? ' selected' : '') + (row.active ? '' : ' inactive') + (i % 2 ? ' odd' : '') + (drag?.over === row.id ? ' drop-' + drag.pos : '')}
            style={row.color ? ({ '--row-color': row.color } as any) : undefined}
            data-hover="hierarchy-row"
            data-id={row.id}
            draggable={!live && renaming !== row.id}
            onDragStart={(e) => onDragStart(e, row)}
            onDragOver={(e) => { e.stopPropagation(); onDragOver(e, row); }}
            onDragLeave={() => setDrag(null)}
            onDrop={(e) => { e.stopPropagation(); onDrop(e, row); }}
            onClick={(e) => onRowClick(e, row)}
            onDoubleClick={() => (live ? getState().bridge?.focus([row.id]) : setState({ renaming: row.id }))}
            onContextMenu={(e) => { e.stopPropagation(); onContext(e, row); }}
          >
            {row.color && <div className="row-tint" />}
            <div className="guides">
              {row.guides.map((g, gi) => <span key={gi} className={'guide' + (g ? ' cont' : '')} />)}
              {row.depth > 0 && <span className={'guide elbow' + (row.last ? ' last' : '')} />}
            </div>
            <span
              className={'twisty' + (row.hasChildren ? '' : ' empty')}
              onClick={(e) => {
                e.stopPropagation();
                if (!row.hasChildren) return;
                setState({ expanded: { ...expanded, [row.id]: !expanded[row.id] } });
              }}
            >
              {row.hasChildren && <Icon name={expanded[row.id] || filter ? 'chevron-down' : 'chevron-right'} size={12} />}
            </span>
            <Icon name={row.icon.icon} size={14} color={row.icon.color} className="row-icon" />
            {renaming === row.id ? (
              <input
                className="rename-input"
                autoFocus
                defaultValue={row.name}
                onFocus={(e) => e.target.select()}
                onClick={(e) => e.stopPropagation()}
                onBlur={(e) => { renameNode(row.id, e.target.value); setState({ renaming: null }); }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') setState({ renaming: null });
                }}
              />
            ) : (
              <span className={'row-name' + (row.prefab ? ' prefab' : '')}>{row.name}</span>
            )}
            <span className="row-right">
              {row.comps.map((c, ci) => (
                <span
                  key={ci}
                  className={'mini-icon' + (c.endsWith('Collider') ? ' collider' : '')}
                  title={c}
                  onClick={(e) => {
                    e.stopPropagation();
                    select([row.id]);
                    const sid = `comp:${c}`;
                    setState({ collapsedSections: { ...getState().collapsedSections, [sid]: false } });
                    setTimeout(() => document.querySelector(`[data-section="${sid}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50);
                  }}
                >
                  <Icon name={compIcon(c, schemas)} size={11} />
                </span>
              ))}
              {bookmarks.includes(row.id) && <Icon name="star" size={11} className="mini-star" />}
              {row.locked && <Icon name="lock" size={11} className="mini-lock" />}
              <button
                className="eye"
                title={t('활성/비활성 (A)')}
                onClick={(e) => {
                  e.stopPropagation();
                  live ? getState().bridge?.setLive(row.id, 'visible', !row.active) : toggleActive([row.id]);
                }}
              >
                <Icon name={row.active ? 'eye' : 'eye-off'} size={12} />
              </button>
            </span>
          </div>
        ))}
        {!rows.length && <div className="empty-hint">{live ? t('연결 대기 중…') : doc ? (filter ? t('검색 결과 없음') : t('노드가 없습니다. + 버튼으로 추가하세요.')) : t('씬을 열어주세요 (FileSystem에서 .scene.json 더블클릭)')}</div>}
      </div>
      {metaPopup && (
        <MetaPopup id={metaPopup.id} x={metaPopup.x} y={metaPopup.y} onClose={() => setMetaPopup(null)} />
      )}
      {menu.el}
      {bridgeMode === null && !live && null}
    </div>
  );
}

function findName(nodes: NodeData[], id: string): string | null {
  for (const n of nodes) {
    if (n.id === id) return n.name;
    const c = n.children && findName(n.children, id);
    if (c) return c;
  }
  return null;
}

function MetaPopup({ id, x, y, onClose }: { id: string; x: number; y: number; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  // portaled to <body>: inside the dock it would be painted under later dock groups (FileSystem etc.)
  return createPortal(
    <div className="popup-backdrop" onPointerDown={onClose}>
      <div className="meta-popup" style={{ left: Math.max(4, Math.min(x, innerWidth - 260)), top: Math.max(4, Math.min(y, innerHeight - 190)) }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="meta-title">{t('행 색상')}</div>
        <div className="meta-grid">
          {ROW_COLORS.map((c) => (
            <button key={c || 'none'} className="meta-color" style={{ background: c || 'transparent' }} onClick={() => setEditorMeta(id, { color: c || undefined })}>
              {!c && <Icon name="x" size={12} />}
            </button>
          ))}
        </div>
        <div className="meta-title">{t('아이콘')}</div>
        <div className="meta-grid">
          {ROW_ICONS.map((ic) => (
            <button key={ic || 'none'} className="meta-icon" onClick={() => { setEditorMeta(id, { icon: ic || undefined }); onClose(); }}>
              {ic ? <Icon name={ic} size={14} /> : <Icon name="x" size={12} />}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
