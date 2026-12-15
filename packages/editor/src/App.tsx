import { useEffect, useRef, useState } from 'react';
import { DockviewReact, DockviewDefaultTab, type DockviewApi, type DockviewReadyEvent, type IDockviewPanelProps, type IDockviewPanelHeaderProps } from 'dockview-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditor, setState, getState, isAnyDirty, isDocDirty, isPipelineDirty } from './store';
import { Icon } from './ui/Icon';
import { NumberField, useMenu } from './ui/fields';
import { SceneTree } from './panels/SceneTree';
import { Inspector, FloatingComponent } from './panels/Inspector';
import { Viewport } from './panels/Viewport';
import { FileSystem } from './panels/FileSystem';
import { PipelinePanel } from './panels/PipelinePanel';
import { OutputPanel, StatsPanel, TunablesPanel } from './panels/BottomPanels';
import { GitPanel } from './panels/GitPanel';
import { GitHistory } from './panels/GitHistory';
import { useGit } from './git';
import { ACTIONS, prettyCombo, rebind, resetKeymap, comboFromEvent } from './shortcuts';
import { newScene, play, redo, reloadViewport, saveAll, screenshot, stepFrame, togglePause, undo } from './actions';
import { LOCALES, lang, setLang, t } from './i18n';
import logoMark from './assets/logo-mark.svg';
import logoFull from './assets/logo.svg';
import runtimePkg from '../../runtime/package.json';

const LAYOUT_KEY = 'jam-editor:layout:v2';

const components: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  scene: () => <SceneTree />,
  filesystem: () => <FileSystem />,
  viewport: () => <Viewport />,
  inspector: () => <Inspector />,
  pipeline: () => <PipelinePanel />,
  output: () => <OutputPanel />,
  tunables: () => <TunablesPanel />,
  stats: () => <StatsPanel />,
  git: () => <GitPanel />,
  githistory: () => <GitHistory />,
};

const theme = { name: 'godot', className: 'dockview-theme-godot' };
const PANEL_TITLES: Record<string, string> = { scene: 'Scene', filesystem: 'FileSystem', viewport: 'Viewport', inspector: 'Inspector', pipeline: 'Pipeline', output: 'Output', tunables: 'Tunables', stats: 'Stats', git: 'Git', githistory: 'History' };
/** core docks can't be closed (Godot docks have no close button) */
const CORE = new Set(['scene', 'viewport', 'inspector']);
function DockTab(props: IDockviewPanelHeaderProps) {
  return <DockviewDefaultTab {...props} hideClose={CORE.has(props.api.id)} />;
}

function defaultLayout(api: DockviewApi) {
  api.clear();
  api.addPanel({ id: 'viewport', component: 'viewport', title: 'Viewport' });
  api.addPanel({ id: 'scene', component: 'scene', title: 'Scene', position: { referencePanel: 'viewport', direction: 'left' }, initialWidth: 270 });
  api.addPanel({ id: 'filesystem', component: 'filesystem', title: 'FileSystem', position: { referencePanel: 'scene', direction: 'below' } });
  api.addPanel({ id: 'inspector', component: 'inspector', title: 'Inspector', position: { referencePanel: 'viewport', direction: 'right' }, initialWidth: Math.round(Math.min(420, Math.max(320, innerWidth * 0.2))) });
  api.addPanel({ id: 'output', component: 'output', title: 'Output', position: { referencePanel: 'viewport', direction: 'below' }, initialHeight: 230 });
  // Pipeline needs height: dock it as a tab beside the Inspector, not in the short bottom strip
  api.addPanel({ id: 'pipeline', component: 'pipeline', title: 'Pipeline', position: { referencePanel: 'inspector', direction: 'within' }, inactive: true });
  api.addPanel({ id: 'tunables', component: 'tunables', title: 'Tunables', position: { referencePanel: 'output', direction: 'within' } });
  api.addPanel({ id: 'stats', component: 'stats', title: 'Stats', position: { referencePanel: 'output', direction: 'within' } });
  api.addPanel({ id: 'git', component: 'git', title: 'Git', position: { referencePanel: 'filesystem', direction: 'within' }, inactive: true });
  api.addPanel({ id: 'githistory', component: 'githistory', title: 'History', position: { referencePanel: 'output', direction: 'within' }, inactive: true });
  api.getPanel('filesystem')?.api.setActive();
  api.getPanel('output')?.api.setActive();
  api.getPanel('inspector')?.api.setActive();
  api.getPanel('viewport')?.api.setActive();
}

let dock: DockviewApi | null = null;

export function focusPanel(id: string) {
  const p = dock?.getPanel(id);
  if (p) p.api.setActive();
  else if (dock && components[id]) dock.addPanel({ id, component: id, title: PANEL_TITLES[id], position: { referencePanel: 'viewport', direction: 'right' } });
}

export function App() {
  const floating = useEditor((s) => s.floating);
  const toast = useEditor((s) => s.toast);
  const showSettings = useEditor((s) => s.showSettings);
  const showInfo = useEditor((s) => s.showInfo);
  const playing = useEditor((s) => s.playing);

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
    else {
      // layouts saved before the Git panels existed: add them as tabs
      if (!e.api.getPanel('git') && e.api.getPanel('filesystem')) e.api.addPanel({ id: 'git', component: 'git', title: 'Git', position: { referencePanel: 'filesystem', direction: 'within' }, inactive: true });
      if (!e.api.getPanel('githistory') && e.api.getPanel('output')) e.api.addPanel({ id: 'githistory', component: 'githistory', title: 'History', position: { referencePanel: 'output', direction: 'within' }, inactive: true });
    }
    e.api.onDidLayoutChange(() => localStorage.setItem(LAYOUT_KEY, JSON.stringify(e.api.toJSON())));
  };

  return (
    <div className={'app' + (playing ? ' is-playing' : '')}>
      <TopBar />
      <div className="dock-host">
        <DockviewReact components={components} onReady={onReady} theme={theme as any} defaultRenderer="always" defaultTabComponent={DockTab} />
      </div>
      <StatusBar />
      {floating.map((f) => <FloatingComponent key={f.id} {...f} />)}
      {toast && <div className="toast">{toast}</div>}
      {showSettings && <SettingsDialog />}
      {showInfo && <InfoDialog />}
    </div>
  );
}

function TopBar() {
  const s = useEditor(useShallow((st) => ({ docKind: st.docKind, docPath: st.docPath, paused: st.paused, playing: st.playing, projectKind: st.projectKind, timeScale: st.timeScale, view: st.view, docDirty: isDocDirty(st) })));
  const menu = useMenu();
  const menus: Record<string, () => Parameters<typeof menu.open>[1]> = {
    scene: () => [
      { label: t('새 씬…'), icon: 'file-plus', onClick: () => newScene() },
      { label: t('모두 저장'), icon: 'save', shortcut: 'Ctrl+S', onClick: () => saveAll() },
      'sep',
      { label: t('스크린샷 저장 (screenshots/)'), icon: 'camera', shortcut: 'F12', onClick: () => screenshot(true) },
      { label: t('스크린샷 다운로드'), icon: 'download', onClick: () => screenshot(false) },
      'sep',
      { label: t('뷰포트 다시 불러오기'), icon: 'refresh-cw', onClick: () => reloadViewport() },
    ],
    edit: () => [
      { label: t('실행 취소'), icon: 'undo-2', shortcut: 'Ctrl+Z', onClick: () => undo(), disabled: !getState().past.length },
      { label: t('다시 실행'), icon: 'redo-2', shortcut: 'Ctrl+Y', onClick: () => redo(), disabled: !getState().future.length },
      'sep',
      { label: t('에디터 설정 · 단축키'), icon: 'settings', onClick: () => setState({ showSettings: true }) },
    ],
    window: () => [
      ...Object.keys(components).map((id) => ({ label: PANEL_TITLES[id], icon: 'panel-top', onClick: () => focusPanel(id) })),
      'sep' as const,
      { label: t('레이아웃 초기화'), icon: 'layout-dashboard', onClick: () => dock && defaultLayout(dock) },
    ],
  };
  const hoverSwitch = (key: string) => (e: React.MouseEvent) => { if (menu.openKey && menu.openKey !== key) menu.open(e, menus[key](), key); };
  const dirty = s.docDirty;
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
        <button className="logo" title={t('정보')} onClick={() => setState({ showInfo: true })}><img src={logoMark} alt="JAM ENGINE" /></button>
        {(['scene', 'edit', 'window'] as const).map((k) => (
          <button key={k} className={'menu-btn' + (menu.openKey === k ? ' open' : '')} onClick={(e) => menu.toggle(e, menus[k](), k)} onMouseEnter={hoverSwitch(k)}>
            {{ scene: t('씬'), edit: t('편집'), window: t('창') }[k]}
          </button>
        ))}
        <button className="menu-btn" onClick={() => setState({ showSettings: true })}>{t('도움말')}</button>
        <button className="menu-btn" onClick={() => setState({ showInfo: true })}>{t('정보')}</button>
      </div>

      <div className="topbar-center">
        <div className="workspace-tabs">
          <button className={!live && workspace === 'scene' ? 'active' : ''} disabled={live} title={t('씬 편집 뷰')} onClick={() => setWorkspace('scene')}><Icon name="box" size={14} /> 3D</button>
          <button className={live || workspace === 'game' ? 'active' : ''} disabled={live} title={t('게임 카메라 + 렌더 파이프라인 결과')} onClick={() => setWorkspace('game')}><Icon name="gamepad-2" size={14} /> Game</button>
          <button onClick={() => setWorkspace('pipeline')} title={t('렌더 파이프라인 패널 열기')}><Icon name="sparkles" size={14} /> Pipeline</button>
        </div>
      </div>

      <div className="topbar-right">
        <div className="play-controls">
          {s.projectKind === 'engine' && (
            <button className={'play-btn' + (s.playing ? ' active' : '')} title={t('플레이 / 정지 (Ctrl+P)')} onClick={() => play()}>
              <Icon name={s.playing ? 'square' : 'play'} size={15} fill="currentColor" />
            </button>
          )}
          <button className={'play-btn' + (s.paused ? ' active' : '')} title={t('일시정지 (Ctrl+Shift+P)')} disabled={!s.playing} onClick={() => togglePause()}>
            <Icon name="pause" size={15} fill="currentColor" />
          </button>
          <button className="play-btn" title={t('프레임 스텝 (Ctrl+Alt+P)')} disabled={!s.playing} onClick={() => stepFrame()}>
            <Icon name="step-forward" size={15} />
          </button>
          <div className="timescale" title={t('타임스케일')}>
            <NumberField value={s.timeScale} min={0} max={4} step={0.05} onChange={(v) => { setState({ timeScale: v }); getState().bridge?.setTimeScale(v); }} label={t('속도')} noBar />
          </div>
        </div>
        <span className={'doc-title' + (dirty ? ' dirty' : '')} title={s.docPath ?? ''}>
          {s.projectKind === 'compat' ? <><Icon name="plug" size={12} /> {t('호환 모드')}</> : s.docKind === 'prefab' ? <><Icon name="package" size={12} /> {s.docPath?.split('/').pop()}</> : s.docPath?.split('/').pop() ?? t('씬 없음')}
          {dirty && ' ●'}
        </span>
        <button className="icon-btn" title={t('설정')} onClick={() => setState({ showSettings: true })}><Icon name="settings" /></button>
      </div>
      {menu.el}
    </div>
  );
}

function dirtyList(s: ReturnType<typeof getState>) {
  const out: string[] = [];
  if (isDocDirty(s)) out.push(s.docPath?.split('/').pop() ?? t('씬'));
  if (isPipelineDirty(s)) out.push('pipeline.json');
  if (s.tunablesDirty) out.push('tunables.json');
  if (s.overridesDirty) out.push('overrides.json');
  return out;
}

function GitStatusItem() {
  const st = useGit((g) => g.status);
  if (!st?.repo) return null;
  const n = st.files.length;
  return (
    <button className="status-git" title={t('Git 패널 열기')} onClick={() => focusPanel('git')}>
      <Icon name="git-branch" size={12} /> {st.branch ?? 'HEAD'}
      {n > 0 && <span className="status-git-n">{t('{n}개 변경', { n })}</span>}
      {st.ahead > 0 && <span>↑{st.ahead}</span>}
      {st.behind > 0 && <span>↓{st.behind}</span>}
    </button>
  );
}

function StatusBar() {
  const s = useEditor(useShallow((st) => ({ bridgeMode: st.bridgeMode, projectName: st.projectName, selection: st.selection, dirty: dirtyList(st).join(', ') })));
  return (
    <div className="statusbar">
      <span>{s.projectName}</span>
      <span className="sep">|</span>
      <span>{s.bridgeMode ? `viewport: ${s.bridgeMode}` : t('연결 중…')}</span>
      {s.selection.length > 0 && <><span className="sep">|</span><span>{t('{n}개 선택', { n: s.selection.length })}</span></>}
      <span className="grow" />
      <GitStatusItem />
      {s.dirty && <span className="dirty-note">{t('저장 안 됨: {files}', { files: s.dirty })}</span>}
    </div>
  );
}

const REPO = 'https://github.com/sangmin2ya/jam-engine';

function InfoDialog() {
  const close = () => setState({ showInfo: false });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
  return (
    <div className="modal-backdrop" onPointerDown={close}>
      <div className="modal info-modal" onPointerDown={(e) => e.stopPropagation()}>
        <button className="icon-btn info-close" onClick={close}><Icon name="x" /></button>
        <img className="info-logo" src={logoFull} alt="JAM ENGINE" />
        <p className="info-desc">
          {t('three.js 프로토타입을 위한 경량 엔진과 브라우저 에디터.')}
          <br />
          {t('배치, 후처리, 수치를 코드 대신 에디터에서 조정하고 그대로 Vite로 빌드합니다.')}
        </p>
        <table className="info-table">
          <tbody>
            <tr><td>{t('버전')}</td><td>{runtimePkg.version}</td></tr>
            <tr><td>{t('라이선스')}</td><td><a href={`${REPO}/blob/main/LICENSE`} target="_blank" rel="noreferrer">MIT License</a></td></tr>
            <tr><td>{t('만든 사람')}</td><td><a href="https://github.com/sangmin2ya" target="_blank" rel="noreferrer">sangmin2ya</a></td></tr>
            <tr><td>{t('연락처')}</td><td><a href="mailto:netboy0524@gmail.com">netboy0524@gmail.com</a></td></tr>
            <tr><td>GitHub</td><td><a href={REPO} target="_blank" rel="noreferrer">github.com/sangmin2ya/jam-engine</a></td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SettingsDialog() {
  const [capturing, setCapturing] = useState<string | null>(null);
  const [, force] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    if (capturing) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setState({ showSettings: false });
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [capturing]);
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
  const scopes: [string, string][] = [['global', t('전역')], ['hierarchy', t('하이어라키 (마우스를 올린 행)')], ['inspector', t('인스펙터 (마우스를 올린 섹션)')]];
  return (
    <div className="modal-backdrop" onPointerDown={() => setState({ showSettings: false })}>
      <div className="modal" ref={ref} onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-title">
          {t('에디터 설정 · 단축키')}
          <button className="icon-btn" onClick={() => setState({ showSettings: false })}><Icon name="x" /></button>
        </div>
        <div className="modal-body">
          <div className="lang-row">
            <span>{t('언어') === 'Language' ? 'Language' : `${t('언어')} · Language`}</span>
            <div className="seg">
              {LOCALES.map(({ code, name }) => (
                <button
                  key={code}
                  className={'seg-btn' + (lang === code ? ' active' : '')}
                  onClick={() => {
                    if (code === lang) return;
                    if (isAnyDirty() && !confirm(t('저장하지 않은 변경이 있습니다. 버리고 계속할까요?'))) return;
                    setLang(code);
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
          <div className="search"><Icon name="search" size={12} /><input autoFocus placeholder={t('기능 또는 키 검색')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} /></div>
          <div className="hint">{t('단축키를 클릭하고 새 키를 누르면 바뀝니다. 하이어라키·인스펙터 단축키는 클릭 없이 마우스를 올려둔 대상에 바로 적용됩니다.')}</div>
          <div className="hint">{t('씬 뷰: 우클릭 드래그 시점 회전 · 우클릭+WASD/QE 비행 (Shift 가속, 휠로 속도) · Alt+좌클릭 궤도 · 휠클릭 팬 · 휠 줌 · 더블클릭 포커스')}</div>
          {scopes.map(([scope, title]) => (
            <div key={scope} className="keymap-group">
              <div className="keymap-title">{title}</div>
              {Object.entries(ACTIONS).filter(([, a]) => a.scope === scope && (!q || a.label.includes(q) || a.keys.some((k) => prettyCombo(k).toLowerCase().includes(q.toLowerCase())))).map(([id, a]) => (
                <div key={id} className="keymap-row">
                  <span>{a.label}</span>
                  <button className={'kbd' + (capturing === id ? ' capturing' : '')} onClick={() => setCapturing(id)}>
                    {capturing === id ? t('키 입력…') : a.keys.map(prettyCombo).join(' / ')}
                  </button>
                </div>
              ))}
            </div>
          ))}
          <button className="btn" onClick={() => confirm(t('단축키를 기본값으로 되돌릴까요?')) && resetKeymap()}>{t('단축키 초기화')}</button>
        </div>
      </div>
    </div>
  );
}
