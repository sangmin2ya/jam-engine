import { useEffect, useRef, useState } from 'react';
import { DockviewReact, type DockviewApi, type DockviewReadyEvent, type IDockviewPanelProps } from 'dockview-react';
import { useEditor, setState, getState, isAnyDirty, isDocDirty } from './store';
import { Icon } from './ui/Icon';
import { NumberField, useMenu } from './ui/fields';
import { SceneTree } from './panels/SceneTree';
import { Inspector, FloatingComponent } from './panels/Inspector';
import { Viewport } from './panels/Viewport';
import { FileSystem } from './panels/FileSystem';
import { PipelinePanel } from './panels/PipelinePanel';
import { OutputPanel, StatsPanel, TunablesPanel } from './panels/BottomPanels';
import { ACTIONS, prettyCombo, rebind, resetKeymap, comboFromEvent } from './shortcuts';
import { newScene, play, redo, reloadViewport, saveAll, screenshot, stepFrame, togglePause, undo } from './actions';

const LAYOUT_KEY = 'jam-editor:layout:v1';

const components: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  scene: () => <SceneTree />,
  filesystem: () => <FileSystem />,
  viewport: () => <Viewport />,
  inspector: () => <Inspector />,
  pipeline: () => <PipelinePanel />,
  output: () => <OutputPanel />,
  tunables: () => <TunablesPanel />,
  stats: () => <StatsPanel />,
};

const theme = { name: 'godot', className: 'dockview-theme-godot' };

function defaultLayout(api: DockviewApi) {
  api.clear();
  api.addPanel({ id: 'viewport', component: 'viewport', title: 'Viewport' });
  api.addPanel({ id: 'scene', component: 'scene', title: 'Scene', position: { referencePanel: 'viewport', direction: 'left' }, initialWidth: 270 });
  api.addPanel({ id: 'filesystem', component: 'filesystem', title: 'FileSystem', position: { referencePanel: 'scene', direction: 'below' } });
  api.addPanel({ id: 'inspector', component: 'inspector', title: 'Inspector', position: { referencePanel: 'viewport', direction: 'right' }, initialWidth: 330 });
  api.addPanel({ id: 'output', component: 'output', title: 'Output', position: { referencePanel: 'viewport', direction: 'below' }, initialHeight: 230 });
  api.addPanel({ id: 'pipeline', component: 'pipeline', title: 'Pipeline', position: { referencePanel: 'output', direction: 'within' } });
  api.addPanel({ id: 'tunables', component: 'tunables', title: 'Tunables', position: { referencePanel: 'output', direction: 'within' } });
  api.addPanel({ id: 'stats', component: 'stats', title: 'Stats', position: { referencePanel: 'output', direction: 'within' } });
  api.getPanel('output')?.api.setActive();
  api.getPanel('viewport')?.api.setActive();
}

let dock: DockviewApi | null = null;

export function focusPanel(id: string) {
  const p = dock?.getPanel(id);
  if (p) p.api.setActive();
  else if (dock && components[id]) dock.addPanel({ id, component: id, title: id[0].toUpperCase() + id.slice(1), position: { referencePanel: 'viewport', direction: 'right' } });
}

export function App() {
  const floating = useEditor((s) => s.floating);
  const toast = useEditor((s) => s.toast);
  const showSettings = useEditor((s) => s.showSettings);

  const onReady = (e: DockviewReadyEvent) => {
    dock = e.api;
    const saved = localStorage.getItem(LAYOUT_KEY);
    let ok = false;
    if (saved) {
      try {
        e.api.fromJSON(JSON.parse(saved));
        ok = Object.keys(components).every((id) => !!e.api.getPanel(id)) || e.api.panels.length > 0;
      } catch {
        ok = false;
      }
    }
    if (!ok) defaultLayout(e.api);
    e.api.onDidLayoutChange(() => localStorage.setItem(LAYOUT_KEY, JSON.stringify(e.api.toJSON())));
  };

  return (
    <div className="app">
      <TopBar />
      <div className="dock-host">
        <DockviewReact components={components} onReady={onReady} theme={theme as any} defaultRenderer="always" />
      </div>
      <StatusBar />
      {floating.map((f) => <FloatingComponent key={f.id} {...f} />)}
      {toast && <div className="toast">{toast}</div>}
      {showSettings && <SettingsDialog />}
    </div>
  );
}

function TopBar() {
  const s = useEditor();
  const menu = useMenu();
  const dirty = isAnyDirty(s);
  const workspace = s.view.view === 'game' ? 'game' : 'scene';
  const setWorkspace = (w: 'scene' | 'game' | 'pipeline') => {
    const view = { ...getState().view, view: w === 'scene' ? ('scene' as const) : ('game' as const) };
    setState({ view });
    if (getState().bridgeMode === 'edit') getState().bridge?.setViewOptions(view);
    if (w === 'pipeline') focusPanel('pipeline');
  };
  const live = s.playing || s.projectKind === 'compat';

  return (
    <div className="topbar">
      <div className="topbar-left">
        <span className="logo"><Icon name="box" size={16} /> jam</span>
        <button className="menu-btn" onClick={(e) => menu.open(e, [
          { label: '새 씬…', icon: 'file-plus', onClick: () => newScene() },
          { label: '모두 저장', icon: 'save', shortcut: 'Ctrl+S', onClick: () => saveAll() },
          'sep',
          { label: '스크린샷 저장 (screenshots/)', icon: 'camera', shortcut: 'F12', onClick: () => screenshot(true) },
          { label: '스크린샷 다운로드', icon: 'download', onClick: () => screenshot(false) },
          'sep',
          { label: '뷰포트 다시 불러오기', icon: 'refresh-cw', onClick: () => reloadViewport() },
        ])}>씬</button>
        <button className="menu-btn" onClick={(e) => menu.open(e, [
          { label: '실행 취소', icon: 'undo-2', shortcut: 'Ctrl+Z', onClick: () => undo(), disabled: !s.past.length },
          { label: '다시 실행', icon: 'redo-2', shortcut: 'Ctrl+Y', onClick: () => redo(), disabled: !s.future.length },
          'sep',
          { label: '에디터 설정 · 단축키', icon: 'settings', onClick: () => setState({ showSettings: true }) },
        ])}>편집</button>
        <button className="menu-btn" onClick={(e) => menu.open(e, [
          ...Object.keys(components).map((id) => ({ label: id[0].toUpperCase() + id.slice(1), icon: 'panel-top', onClick: () => focusPanel(id) })),
          'sep' as const,
          { label: '레이아웃 초기화', icon: 'layout-dashboard', onClick: () => dock && defaultLayout(dock) },
        ])}>창</button>
        <button className="menu-btn" onClick={() => setState({ showSettings: true })}>도움말</button>
      </div>

      <div className="topbar-center">
        {!live && (
          <div className="workspace-tabs">
            <button className={workspace === 'scene' ? 'active' : ''} onClick={() => setWorkspace('scene')}><Icon name="box" size={14} /> 3D</button>
            <button className={workspace === 'game' ? 'active' : ''} onClick={() => setWorkspace('game')}><Icon name="gamepad-2" size={14} /> Game</button>
            <button onClick={() => setWorkspace('pipeline')}><Icon name="sparkles" size={14} /> Pipeline</button>
          </div>
        )}
      </div>

      <div className="topbar-right">
        <div className="play-controls">
          {s.projectKind === 'engine' && (
            <button className={'play-btn' + (s.playing ? ' active' : '')} title="플레이 / 정지 (Ctrl+P)" onClick={() => play()}>
              <Icon name={s.playing ? 'square' : 'play'} size={15} fill="currentColor" />
            </button>
          )}
          <button className={'play-btn' + (s.paused ? ' active' : '')} title="일시정지 (Ctrl+Shift+P)" disabled={!s.playing} onClick={() => togglePause()}>
            <Icon name="pause" size={15} fill="currentColor" />
          </button>
          <button className="play-btn" title="프레임 스텝 (Ctrl+Alt+P)" disabled={!s.playing} onClick={() => stepFrame()}>
            <Icon name="step-forward" size={15} />
          </button>
          <div className="timescale" title="타임스케일">
            <NumberField value={s.timeScale} min={0} max={4} step={0.05} onChange={(v) => { setState({ timeScale: v }); getState().bridge?.setTimeScale(v); }} label="×" />
          </div>
        </div>
        <span className={'doc-title' + (dirty ? ' dirty' : '')} title={s.docPath ?? ''}>
          {s.projectKind === 'compat' ? <><Icon name="plug" size={12} /> 호환 모드</> : s.docKind === 'prefab' ? <><Icon name="package" size={12} /> {s.docPath?.split('/').pop()}</> : s.docPath?.split('/').pop() ?? '씬 없음'}
          {dirty && ' ●'}
        </span>
        <button className="icon-btn" title="설정" onClick={() => setState({ showSettings: true })}><Icon name="settings" /></button>
      </div>
      {menu.el}
    </div>
  );
}

function StatusBar() {
  const s = useEditor();
  return (
    <div className="statusbar">
      <span>{s.projectName}</span>
      <span className="sep">|</span>
      <span>{s.bridgeMode ? `viewport: ${s.bridgeMode}` : '연결 중…'}</span>
      {s.selection.length > 0 && <><span className="sep">|</span><span>{s.selection.length}개 선택</span></>}
      <span className="grow" />
      {isDocDirty(s) && <span className="dirty-note">저장 안 됨 (Ctrl+S)</span>}
      <span>Q W E R 도구 · F 포커스 · 우클릭+WASD 비행 · Alt+드래그 궤도 · 휠클릭 팬</span>
    </div>
  );
}

function SettingsDialog() {
  const [capturing, setCapturing] = useState<string | null>(null);
  const [, force] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!capturing) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return setCapturing(null);
      const c = comboFromEvent(e);
      if (!c) return;
      rebind(capturing, [c]);
      setCapturing(null);
      force((x) => x + 1);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [capturing]);
  const scopes: [string, string][] = [['global', '전역'], ['hierarchy', '하이어라키 (마우스를 올린 행)'], ['inspector', '인스펙터 (마우스를 올린 섹션)']];
  return (
    <div className="modal-backdrop" onPointerDown={() => setState({ showSettings: false })}>
      <div className="modal" ref={ref} onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-title">
          에디터 설정 · 단축키
          <button className="icon-btn" onClick={() => setState({ showSettings: false })}><Icon name="x" /></button>
        </div>
        <div className="modal-body">
          <div className="hint">단축키를 클릭하고 새 키를 누르면 바뀝니다. 하이어라키·인스펙터 단축키는 클릭 없이 마우스를 올려둔 대상에 바로 적용됩니다.</div>
          <div className="hint">씬 뷰: 우클릭 드래그 시점 회전 · 우클릭+WASD/QE 비행 (Shift 가속, 휠로 속도) · Alt+좌클릭 궤도 · 휠클릭 팬 · 휠 줌 · 더블클릭 포커스</div>
          {scopes.map(([scope, title]) => (
            <div key={scope} className="keymap-group">
              <div className="keymap-title">{title}</div>
              {Object.entries(ACTIONS).filter(([, a]) => a.scope === scope).map(([id, a]) => (
                <div key={id} className="keymap-row">
                  <span>{a.label}</span>
                  <button className={'kbd' + (capturing === id ? ' capturing' : '')} onClick={() => setCapturing(id)}>
                    {capturing === id ? '키 입력…' : a.keys.map(prettyCombo).join(' / ')}
                  </button>
                </div>
              ))}
            </div>
          ))}
          <button className="btn" onClick={() => confirm('단축키를 기본값으로 되돌릴까요?') && resetKeymap()}>단축키 초기화</button>
        </div>
      </div>
    </div>
  );
}
