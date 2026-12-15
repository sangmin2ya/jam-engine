// Keyboard shortcuts: Unity-style globals + vHierarchy/vInspector-style hover shortcuts
// (they act on whatever row/section is under the mouse cursor, no click needed).
import {
  addColliderAuto,
  alignWithView,
  copyComponent,
  deleteNodes,
  dropToGround,
  duplicateNodes,
  focusSelection,
  navSelection,
  pasteComponent,
  play,
  redo,
  removeComponent,
  saveAll,
  screenshot,
  select,
  stepFrame,
  toggleActive,
  toggleComponent,
  togglePause,
  undo,
} from './actions';
import { findNode, findParent, walk } from './doc';
import { t } from './i18n';

function hasChildren(id: string) {
  const s = getState();
  if (s.doc) return !!findNode(s.doc, id)?.children?.length;
  let found = false;
  const visit = (nodes: any[]): boolean => nodes.some((n) => (n.key === id ? ((found = n.children?.length > 0), true) : visit(n.children ?? [])));
  visit(s.liveTree);
  return found;
}
import { getState, loadPref, savePref, setState, toast } from './store';

export type Scope = 'global' | 'hierarchy' | 'inspector';

export interface ActionDef {
  label: string;
  scope: Scope;
  keys: string[];
  /** return false to let the key fall through to the global keymap */
  run: (ctx: HoverCtx) => unknown;
}

export interface HoverCtx {
  scope: Scope | 'viewport' | null;
  nodeId?: string;
  compIndex?: number;
  sectionId?: string;
}

let hover: HoverCtx = { scope: null };

export function trackHover() {
  document.addEventListener(
    'mousemove',
    (e) => {
      const el = (e.target as HTMLElement)?.closest?.('[data-hover]') as HTMLElement | null;
      if (!el) {
        hover = { scope: null };
        return;
      }
      const kind = el.dataset.hover!;
      if (kind === 'hierarchy-row') hover = { scope: 'hierarchy', nodeId: el.dataset.id };
      else if (kind === 'inspector-section') hover = { scope: 'inspector', nodeId: el.dataset.node, compIndex: el.dataset.comp !== undefined ? Number(el.dataset.comp) : undefined, sectionId: el.dataset.section };
      else if (kind === 'viewport') hover = { scope: 'viewport' };
      else hover = { scope: null };
    },
    true,
  );
}

function sel() {
  return getState().selection;
}

function editable() {
  const s = getState();
  return s.bridgeMode === 'edit' && !!s.doc;
}

function setTool(tool: 'select' | 'move' | 'rotate' | 'scale') {
  setState({ tool });
  getState().bridge?.setTool(tool);
}

function collapseAllHierarchy() {
  setState({ expanded: {} });
}

function sectionIds(): string[] {
  return [...document.querySelectorAll<HTMLElement>('[data-hover="inspector-section"]')].map((e) => e.dataset.section!).filter(Boolean);
}

function toggleSection(id: string) {
  const c = { ...getState().collapsedSections, [id]: !getState().collapsedSections[id] };
  setState({ collapsedSections: c });
  savePref('collapsedSections', c);
}

/** live (play/compat) node visibility toggle */
function toggleLiveVisible(keys: string[]) {
  const b = getState().bridge;
  for (const k of keys) {
    const info = b?.inspect(k);
    if (info) b!.setLive(k, 'visible', !info.visible);
  }
}

export const ACTIONS: Record<string, ActionDef> = {
  // ---- tools
  'tool.select': { label: t('선택 도구'), scope: 'global', keys: ['KeyQ'], run: () => setTool('select') },
  'tool.move': { label: t('이동 도구'), scope: 'global', keys: ['KeyW'], run: () => setTool('move') },
  'tool.rotate': { label: t('회전 도구'), scope: 'global', keys: ['KeyE'], run: () => setTool('rotate') },
  'tool.scale': { label: t('스케일 도구'), scope: 'global', keys: ['KeyR'], run: () => setTool('scale') },
  'space.toggle': {
    label: t('로컬/월드 전환'), scope: 'global', keys: ['KeyX'],
    run: () => {
      const space = getState().space === 'local' ? 'world' : 'local';
      setState({ space });
      getState().bridge?.setSpace(space);
      toast(space === 'local' ? 'Local' : 'World');
    },
  },
  'pivot.toggle': {
    label: t('피벗/센터 전환'), scope: 'global', keys: ['KeyZ'],
    run: () => {
      const pivotMode = getState().pivotMode === 'pivot' ? 'center' : 'pivot';
      setState({ pivotMode });
      getState().bridge?.setPivotMode(pivotMode);
      toast(pivotMode === 'pivot' ? 'Pivot' : 'Center');
    },
  },
  'view.focus': { label: t('선택 오브젝트 포커스'), scope: 'global', keys: ['KeyF'], run: () => focusSelection() },
  'view.2d': {
    label: t('2D 뷰 토글'), scope: 'global', keys: ['Digit2'],
    run: () => {
      const is2D = !getState().is2D;
      setState({ is2D });
      getState().bridge?.set2D(is2D);
    },
  },
  'view.ortho': {
    label: t('원근/직교 전환'), scope: 'global', keys: ['Digit5'],
    run: () => {
      const ortho = !getState().ortho;
      setState({ ortho });
      getState().bridge?.setProjection(ortho);
    },
  },
  'view.gameToggle': {
    label: t('Scene/Game 뷰 전환'), scope: 'global', keys: ['Ctrl+Digit2'],
    run: () => {
      const s = getState();
      const view = { ...s.view, view: s.view.view === 'scene' ? ('game' as const) : ('scene' as const) };
      setState({ view });
      s.bridge?.setViewOptions(view);
    },
  },
  // ---- edit
  'edit.undo': { label: t('실행 취소'), scope: 'global', keys: ['Ctrl+KeyZ'], run: () => undo() },
  'edit.redo': { label: t('다시 실행'), scope: 'global', keys: ['Ctrl+KeyY', 'Ctrl+Shift+KeyZ'], run: () => redo() },
  'file.save': { label: t('저장'), scope: 'global', keys: ['Ctrl+KeyS'], run: () => saveAll() },
  'edit.duplicate': { label: t('복제'), scope: 'global', keys: ['Ctrl+KeyD'], run: () => editable() && duplicateNodes() },
  'edit.delete': { label: t('삭제'), scope: 'global', keys: ['Delete'], run: () => editable() && deleteNodes() },
  'edit.rename': { label: t('이름 변경'), scope: 'global', keys: ['F2'], run: () => sel()[0] && editable() && setState({ renaming: sel()[0] }) },
  'select.none': { label: t('선택 해제'), scope: 'global', keys: ['Escape'], run: () => select([]) },
  'select.all': {
    label: t('전체 선택'), scope: 'global', keys: ['Ctrl+KeyA'],
    run: () => {
      const d = getState().doc;
      if (d) select(d.nodes.map((n) => n.id));
    },
  },
  'nav.back': { label: t('선택 히스토리 뒤로'), scope: 'global', keys: ['Alt+ArrowLeft'], run: () => navSelection(-1) },
  'nav.forward': { label: t('선택 히스토리 앞으로'), scope: 'global', keys: ['Alt+ArrowRight'], run: () => navSelection(1) },
  // ---- play
  'play.toggle': { label: t('플레이/정지'), scope: 'global', keys: ['Ctrl+KeyP'], run: () => play() },
  'play.pause': { label: t('일시정지'), scope: 'global', keys: ['Ctrl+Shift+KeyP'], run: () => togglePause() },
  'play.step': { label: t('프레임 스텝'), scope: 'global', keys: ['Ctrl+Alt+KeyP'], run: () => stepFrame() },
  'play.detach': {
    label: t('플레이 중 에디터 카메라 분리'), scope: 'global', keys: ['F8'],
    run: () => {
      const s = getState();
      if (!s.playing && s.bridgeMode !== 'compat') return;
      const detached = !s.detached;
      setState({ detached });
      s.bridge?.setDetached(detached);
      toast(detached ? t('에디터 카메라 (F8로 복귀)') : t('게임 카메라'));
    },
  },
  // ---- camera / placement
  'camera.alignWithView': { label: t('선택을 현재 뷰에 맞추기'), scope: 'global', keys: ['Ctrl+Shift+KeyF'], run: () => alignWithView() },
  'camera.alignViewTo': {
    label: t('뷰를 선택에 맞추기'), scope: 'global', keys: ['Alt+Shift+KeyF'],
    run: () => {
      const s = getState();
      if (s.selection[0]) s.bridge?.alignViewToNode(s.selection[0]);
    },
  },
  'transform.drop': { label: t('바닥에 붙이기'), scope: 'global', keys: ['End'], run: () => dropToGround() },
  'screenshot': { label: t('스크린샷 (Game 해상도)'), scope: 'global', keys: ['F12'], run: () => screenshot(true) },
  // ---- colliders
  'collider.edit': {
    label: t('콜라이더 편집 모드'), scope: 'global', keys: ['KeyC'],
    run: () => {
      const colliderEdit = !getState().colliderEdit;
      setState({ colliderEdit });
      getState().bridge?.setColliderEdit(colliderEdit);
      toast(colliderEdit ? t('콜라이더 편집 ON') : t('콜라이더 편집 OFF'));
    },
  },
  'collider.add': { label: t('콜라이더 추가 (메시에 맞춤)'), scope: 'global', keys: ['Shift+KeyC'], run: () => editable() && addColliderAuto() },
  'collider.toggleShow': {
    label: t('콜라이더 표시 토글'), scope: 'global', keys: ['Alt+KeyC'],
    run: () => {
      const s = getState();
      // toggles the setting of the view you are looking at: Game view / play → game colliders
      const game = (s.playing && !s.detached) || (s.projectKind === 'compat' && !s.detached) || s.view.view === 'game';
      const view = game ? { ...s.view, gameColliders: !s.view.gameColliders } : { ...s.view, colliders: !s.view.colliders };
      setState({ view });
      savePref('view', view);
      s.bridge?.setViewOptions(s.bridgeMode === 'edit' ? view : { ...view, view: 'game' });
      toast(t('콜라이더 표시') + ' ' + ((game ? view.gameColliders : view.colliders) ? t('켬') : t('끔')) + (game ? t(' (Game 뷰)') : ''));
    },
  },

  // ---- hierarchy (hover)
  'h.expand': {
    label: t('펼치기/접기'), scope: 'hierarchy', keys: ['KeyE'],
    run: (c) => {
      if (!c.nodeId || !hasChildren(c.nodeId)) return false; // leaf: let E fall through to the rotate tool
      setState({ expanded: { ...getState().expanded, [c.nodeId]: !getState().expanded[c.nodeId] } });
    },
  },
  'h.isolate': {
    label: t('이 노드만 펼치기'), scope: 'hierarchy', keys: ['Shift+KeyE'],
    run: (c) => {
      const s = getState();
      if (!c.nodeId) return;
      const expanded: Record<string, boolean> = { [c.nodeId]: true };
      if (s.doc) {
        let p = findParent(s.doc, c.nodeId)?.parent;
        while (p) {
          expanded[p.id] = true;
          p = findParent(s.doc, p.id)?.parent ?? null;
        }
      } else {
        // live tree: keep ancestors of the hovered row expanded
        const path: string[] = [];
        const find = (nodes: any[], trail: string[]): boolean => nodes.some((n) => (n.key === c.nodeId ? (path.push(...trail), true) : find(n.children, [...trail, n.key])));
        find(s.liveTree, []);
        for (const k of path) expanded[k] = true;
      }
      setState({ expanded });
    },
  },
  'h.collapseAll': { label: t('모두 접기'), scope: 'hierarchy', keys: ['Ctrl+Shift+KeyE'], run: () => collapseAllHierarchy() },
  'h.toggleActive': {
    label: t('활성/비활성'), scope: 'hierarchy', keys: ['KeyA'],
    run: (c) => {
      if (!c.nodeId) return;
      const ids = sel().includes(c.nodeId) ? sel() : [c.nodeId];
      editable() ? toggleActive(ids) : toggleLiveVisible(ids);
    },
  },
  'h.focus': {
    label: t('뷰포트에서 포커스'), scope: 'hierarchy', keys: ['KeyF'],
    run: (c) => c.nodeId && getState().bridge?.focus([c.nodeId]),
  },
  'h.delete': {
    label: t('삭제'), scope: 'hierarchy', keys: ['Shift+KeyX'],
    run: (c) => {
      if (!c.nodeId || !editable()) return;
      const ids = sel().includes(c.nodeId) ? sel() : [c.nodeId];
      deleteNodes(ids);
      toast(t('{n}개 삭제됨 · Ctrl+Z로 되돌리기', { n: ids.length }));
    },
  },

  // ---- inspector (hover)
  'i.fold': { label: t('섹션 접기/펼치기'), scope: 'inspector', keys: ['KeyE'], run: (c) => c.sectionId && toggleSection(c.sectionId) },
  'i.isolate': {
    label: t('이 섹션만 펼치기'), scope: 'inspector', keys: ['Shift+KeyE'],
    run: (c) => {
      if (!c.sectionId) return;
      const collapsed = { ...getState().collapsedSections };
      for (const id of sectionIds()) collapsed[id] = id !== c.sectionId;
      setState({ collapsedSections: collapsed });
      savePref('collapsedSections', collapsed);
    },
  },
  'i.toggle': {
    label: t('컴포넌트 활성 토글'), scope: 'inspector', keys: ['KeyA'],
    run: (c) => {
      if (c.nodeId === undefined || c.compIndex === undefined) return;
      const s = getState();
      if (editable()) toggleComponent(c.nodeId, c.compIndex);
      else {
        const info = s.bridge?.inspect(c.nodeId);
        const comp = info?.components[c.compIndex];
        if (comp) s.bridge!.setLive(c.nodeId, `comp.${c.compIndex}.enabled`, !comp.enabled);
      }
    },
  },
  'i.remove': {
    label: t('컴포넌트 제거'), scope: 'inspector', keys: ['Shift+KeyX'],
    run: (c) => {
      if (!c.nodeId || c.compIndex === undefined || !editable()) return false;
      removeComponent(c.nodeId, c.compIndex);
      toast(t('컴포넌트 제거됨 · Ctrl+Z로 되돌리기'));
    },
  },
  'i.copy': { label: t('컴포넌트 복사'), scope: 'inspector', keys: ['Ctrl+KeyC'], run: (c) => c.nodeId && c.compIndex !== undefined && copyComponent(c.nodeId, c.compIndex) },
  'i.paste': {
    label: t('컴포넌트 붙여넣기'), scope: 'inspector', keys: ['Ctrl+KeyV'],
    run: (c) => {
      if (!editable()) return;
      const ids = sel().length ? sel() : c.nodeId ? [c.nodeId] : [];
      pasteComponent(ids, c.compIndex);
    },
  },
};

// user rebinding
const overrides: Record<string, string[]> = loadPref('keymap', {});
for (const [id, keys] of Object.entries(overrides)) if (ACTIONS[id]) ACTIONS[id].keys = keys;

export function rebind(id: string, keys: string[]) {
  ACTIONS[id].keys = keys;
  const map = loadPref<Record<string, string[]>>('keymap', {});
  map[id] = keys;
  savePref('keymap', map);
}

export function resetKeymap() {
  localStorage.removeItem('jam-editor:keymap');
  location.reload();
}

export function comboFromEvent(e: { code: string; key?: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean; ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean }) {
  const ctrl = e.ctrlKey ?? e.ctrl;
  const meta = e.metaKey ?? e.meta;
  const shift = e.shiftKey ?? e.shift;
  const alt = e.altKey ?? e.alt;
  if (['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) return null;
  return [(ctrl || meta) && 'Ctrl', shift && 'Shift', alt && 'Alt', e.code].filter(Boolean).join('+');
}

/** current (rebindable) shortcut of one or more actions, for menus: keyOf('edit.delete', 'h.delete') → "Delete / Shift+X" */
export function keyOf(...ids: string[]) {
  return ids.map((id) => ACTIONS[id]?.keys[0]).filter(Boolean).map((k) => prettyCombo(k!)).join(' / ');
}

export function prettyCombo(c: string) {
  return c.replace(/Key([A-Z])/g, '$1').replace(/Digit(\d)/g, '$1').replace('ArrowLeft', '←').replace('ArrowRight', '→');
}

function find(scope: Scope, combo: string) {
  return Object.values(ACTIONS).find((a) => a.scope === scope && a.keys.includes(combo));
}

/** returns true when the key was handled */
export function handleKey(e: { code: string; key?: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean; ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean }, fromViewport = false): boolean {
  const combo = comboFromEvent(e);
  if (!combo) return false;
  const ctx: HoverCtx = fromViewport ? { scope: 'viewport' } : hover;
  const s = getState();
  // in play mode only modifier combos / function keys reach the editor from the game iframe
  if (ctx.scope === 'hierarchy' || ctx.scope === 'inspector') {
    const a = find(ctx.scope, combo);
    if (a && a.run(ctx) !== false) return true;
  }
  const a = find('global', combo);
  if (a) {
    if (s.playing && !s.detached && fromViewport && !/Ctrl|F\d/.test(combo)) return false;
    a.run(ctx);
    return true;
  }
  return false;
}

export function installShortcuts() {
  trackHover();
  window.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) {
      if (e.key === 'Escape') t.blur();
      // let Ctrl+S save even while typing
      if (!((e.ctrlKey || e.metaKey) && e.code === 'KeyS')) return;
    }
    if (handleKey(e)) e.preventDefault();
  });
}

export { walk, findNode };
