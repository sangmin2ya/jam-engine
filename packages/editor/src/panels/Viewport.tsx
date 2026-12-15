import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCameraQuat, useFlySpeed } from '../camera';
import { useShallow } from 'zustand/react/shallow';
import { useEditor, getState, setState, savePref, GAME_RESOLUTIONS, type Tool } from '../store';
import { Icon } from '../ui/Icon';
import { NumberField, Select, useDismiss, useMenu } from '../ui/fields';
import { screenshot } from '../actions';
import { t } from '../i18n';

function setTool(tool: Tool) {
  setState({ tool });
  getState().bridge?.setTool(tool);
}

function setView(patch: Partial<ReturnType<typeof getState>['view']>) {
  const view = { ...getState().view, ...patch };
  setState({ view });
  savePref('view', view);
  const s = getState();
  if (s.bridgeMode === 'edit') s.bridge?.setViewOptions(view);
  else s.bridge?.setViewOptions({ ...view, view: 'game' });
}

export function Viewport() {
  const s = useEditor(useShallow((st) => ({ bridge: st.bridge, compare: st.compare, detached: st.detached, gameRes: st.gameRes, overlays: st.overlays, playing: st.playing, projectKind: st.projectKind, view: st.view, viewportNonce: st.viewportNonce })));
  const outer = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0, x: 0, y: 0 });
  const live = s.playing || s.projectKind === 'compat';
  const gameView = live || s.view.view === 'game';
  const src = s.projectKind === null ? null : live ? '/?jam=' + s.viewportNonce : '/__jam/viewport?n=' + s.viewportNonce;

  // letterbox the iframe to the game resolution in game view
  useLayoutEffect(() => {
    const el = outer.current;
    if (!el) return;
    const fit = () => {
      const W = el.clientWidth, H = el.clientHeight;
      if (!gameView || !s.gameRes.w) return setBox({ w: W, h: H, x: 0, y: 0 });
      const a = s.gameRes.w / s.gameRes.h;
      let w = W, h = W / a;
      if (h > H) { h = H; w = H * a; }
      setBox({ w: Math.floor(w), h: Math.floor(h), x: Math.floor((W - w) / 2), y: Math.floor((H - h) / 2) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [gameView, s.gameRes]);

  useEffect(() => {
    s.bridge?.setGameAspect(s.gameRes.w ? s.gameRes.w / s.gameRes.h : 16 / 9);
  }, [s.bridge, s.gameRes]);

  return (
    <div className="panel viewport-panel">
      <ViewportToolbar live={live} gameView={gameView} />
      <div className={'viewport-outer' + (s.playing ? ' playing' : '') + (gameView ? ' game' : '')} ref={outer} data-hover="viewport">
        {src && (
          <div className="viewport-frame" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
            <iframe key={src} src={src} title="viewport" className="viewport-iframe" />
            {gameView && s.overlays.thirds && (
              <div className="overlay-thirds">
                <i style={{ left: '33.333%' }} /><i style={{ left: '66.666%' }} />
                <b style={{ top: '33.333%' }} /><b style={{ top: '66.666%' }} />
              </div>
            )}
            {gameView && s.overlays.safe && <div className="overlay-safe" />}
            {s.compare.active && s.compare.image && <CompareOverlay />}
            {!s.bridge && <div className="viewport-loading"><Icon name="loader" className="spin" /> {live ? t('게임 실행 중…') : t('뷰포트 연결 중…')}</div>}
          </div>
        )}
        {!gameView && s.bridge && <ViewGizmo />}
        {s.detached && <div className="viewport-badge">{t('에디터 카메라 (F8로 게임 카메라 복귀)')}</div>}
        {!live && s.view.view === 'scene' && s.bridge && <FlySpeed />}
      </div>
    </div>
  );
}

function ViewportToolbar({ live, gameView }: { live: boolean; gameView: boolean }) {
  const s = useEditor(useShallow((st) => ({ bridge: st.bridge, colliderEdit: st.colliderEdit, compare: st.compare, detached: st.detached, gameRes: st.gameRes, is2D: st.is2D, ortho: st.ortho, overlays: st.overlays, pivotMode: st.pivotMode, snap: st.snap, space: st.space, tool: st.tool, view: st.view })));
  const [snapOpen, setSnapOpen] = useState<false | { x: number; y: number }>(false);
  const bar = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const menu = useMenu();
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < 1020));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const tools: { t: Tool; icon: string; key: string; label: string }[] = [
    { t: 'select', icon: 'mouse-pointer-2', key: 'Q', label: t('선택') },
    { t: 'move', icon: 'move', key: 'W', label: t('이동') },
    { t: 'rotate', icon: 'rotate-3d', key: 'E', label: t('회전') },
    { t: 'scale', icon: 'scaling', key: 'R', label: t('스케일') },
  ];
  const sceneTools = (!live && s.view.view === 'scene') || s.detached;
  const toggleCompare = () => {
    const st = getState();
    if (st.compare.active) return setState({ compare: { ...st.compare, active: false, image: null } });
    const b = st.bridge;
    if (!b) return;
    const iframe = document.querySelector<HTMLIFrameElement>('.viewport-iframe');
    const w = iframe?.clientWidth ?? 800, h = iframe?.clientHeight ?? 600;
    b.setPipelineBypass(true);
    const image = b.screenshot({ width: w, height: h, view: st.view.view === 'scene' && !live ? 'scene' : 'game' });
    b.setPipelineBypass(false);
    setState({ compare: { active: true, image, split: 0.5 } });
  };
  return (
    <div className="viewport-toolbar" ref={bar}>
      {sceneTools && (
        <>
          <div className="seg tools">
            {tools.map((tl) => (
              <button key={tl.t} className={'tool-btn' + (s.tool === tl.t ? ' active' : '')} title={`${tl.label} (${tl.key})`} onClick={() => setTool(tl.t)}>
                <Icon name={tl.icon} size={15} />
              </button>
            ))}
          </div>
          <button className="tool-btn text" title={t('로컬/월드 (X)')} onClick={() => { const space = s.space === 'local' ? 'world' : 'local'; setState({ space }); s.bridge?.setSpace(space); }}>
            <Icon name={s.space === 'local' ? 'box' : 'globe'} size={14} /> {s.space === 'local' ? 'Local' : 'Global'}
          </button>
          <button className="tool-btn text" title={t('피벗/센터 (Z)')} onClick={() => { const pivotMode = s.pivotMode === 'pivot' ? 'center' : 'pivot'; setState({ pivotMode }); s.bridge?.setPivotMode(pivotMode); }}>
            <Icon name={s.pivotMode === 'pivot' ? 'locate-fixed' : 'crosshair'} size={14} /> {s.pivotMode === 'pivot' ? 'Pivot' : 'Center'}
          </button>
          <div className="seg">
            <button className={'tool-btn' + (s.snap.enabled ? ' active' : '')} title={t('스냅 (Ctrl을 누르고 있으면 반전)')} onClick={() => { const snap = { ...s.snap, enabled: !s.snap.enabled }; setState({ snap }); savePref('snap', snap); s.bridge?.setSnap(snap); }}>
              <Icon name="magnet" size={15} />
            </button>
            <button className="tool-btn caret" title={t('스냅 간격')} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setSnapOpen(snapOpen ? false : { x: r.left - 30, y: r.bottom + 4 }); }}><Icon name="chevron-down" size={11} /></button>
          </div>
          {snapOpen && <SnapPopover at={snapOpen} onClose={() => setSnapOpen(false)} />}
          <span className="tb-sep" />
          <button className={'tool-btn text' + (s.colliderEdit ? ' active green' : '')} title={t('콜라이더 편집: 핸들로 크기·중심 조정 (C)')} onClick={() => { const colliderEdit = !s.colliderEdit; setState({ colliderEdit }); s.bridge?.setColliderEdit(colliderEdit); }}>
            <Icon name="shield-ellipsis" size={14} /> {narrow ? '' : t('콜라이더')}
          </button>
        </>
      )}
      {!live && s.view.view === 'scene' && (
        <>
          <span className="tb-sep" />
          <button className={'tool-btn text' + (s.is2D ? ' active' : '')} title={t('2D 뷰 (2)')} onClick={() => { const is2D = !s.is2D; setState({ is2D }); s.bridge?.set2D(is2D); }}>2D</button>
          <button className="tool-btn text" title={t('원근/직교 (5)')} disabled={s.is2D} onClick={() => { const ortho = !s.ortho; setState({ ortho }); s.bridge?.setProjection(ortho); }}>
            {s.ortho || s.is2D ? 'Ortho' : 'Persp'}
          </button>
        </>
      )}
      <div className="tb-spacer" />
      {(!gameView || s.detached) && (() => {
        const items = [
          { k: 'grid', icon: 'grid-3x3', label: t('그리드') },
          { k: 'helpers', icon: 'map-pin', label: t('아이콘·마커') },
          { k: 'colliders', icon: 'shield', label: t('콜라이더 표시 (Alt+C)') },
          { k: 'pip', icon: 'picture-in-picture-2', label: t('카메라 선택 시 미리보기') },
          ...(!live ? [{ k: 'pipelineInScene', icon: 'sparkles', label: t('씬 뷰에도 렌더 파이프라인 적용') }] : []),
        ] as const;
        const v = s.view as any;
        if (narrow)
          return (
            <button className="tool-btn caret-btn" data-menu-anchor title={t('뷰 표시 옵션')} onClick={(e) => menu.open(e, items.map((it) => ({ label: it.label, icon: it.icon, checked: !!v[it.k], onClick: () => setView({ [it.k]: !v[it.k] }) })))}>
              <Icon name="eye" size={15} /><Icon name="chevron-down" size={11} />
            </button>
          );
        return (
          <div className="seg">
            {items.map((it) => (
              <button key={it.k} className={'tool-btn toggle' + (v[it.k] ? ' active' : '')} title={it.label} onClick={() => setView({ [it.k]: !v[it.k] })}><Icon name={it.icon} size={15} /></button>
            ))}
          </div>
        );
      })()}
      {gameView && !s.detached && (
        <button className={'tool-btn text toggle' + (s.view.gameColliders ? ' active' : '')} title={t('Game 뷰에 콜라이더 표시 (Alt+C)')} onClick={() => setView({ gameColliders: !s.view.gameColliders })}>
          <Icon name="shield" size={14} /> {narrow ? '' : t('콜라이더')}
        </button>
      )}
      {gameView && (
        <>
          <Select value={s.gameRes.label} options={GAME_RESOLUTIONS.map((r) => r.label)} onChange={(label) => { const gameRes = GAME_RESOLUTIONS.find((r) => r.label === label)!; setState({ gameRes }); savePref('gameRes', gameRes); }} />
          <button className={'tool-btn toggle' + (s.overlays.thirds ? ' active' : '')} title={t('3분할 가이드')} onClick={() => { const overlays = { ...s.overlays, thirds: !s.overlays.thirds }; setState({ overlays }); savePref('overlays', overlays); }}><Icon name="hash" size={15} /></button>
          <button className={'tool-btn toggle' + (s.overlays.safe ? ' active' : '')} title={t('모바일 안전영역')} onClick={() => { const overlays = { ...s.overlays, safe: !s.overlays.safe }; setState({ overlays }); savePref('overlays', overlays); }}><Icon name="smartphone" size={15} /></button>
        </>
      )}
      <button className={'tool-btn toggle' + (s.compare.active ? ' active' : '')} title={t('파이프라인 전/후 비교')} onClick={toggleCompare}><Icon name="split-square-horizontal" size={15} /></button>
      <button className="tool-btn" title={t('스크린샷 (F12, Game 해상도로 screenshots/에 저장)')} onClick={() => screenshot(true)}><Icon name="camera" size={15} /></button>
      {menu.el}
    </div>
  );
}

function SnapPopover({ at, onClose }: { at: { x: number; y: number }; onClose: () => void }) {
  const snap = useEditor((s) => s.snap);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(onClose, [ref]);
  return createPortal(
    <div className="popover" ref={ref} style={{ left: at.x, top: at.y }}>
      <div className="popover-title">{t('스냅 간격')}</div>
      {(['translate', 'rotate', 'scale'] as const).map((k) => (
        <div className="prop-row" key={k}>
          <div className="prop-label">{k === 'translate' ? t('이동') : k === 'rotate' ? t('회전 (°)') : t('스케일')}</div>
          <div className="prop-value">
            <NumberField value={snap[k]} min={0.001} step={k === 'rotate' ? 1 : 0.05} onChange={(v) => { const n = { ...getState().snap, [k]: v }; setState({ snap: n }); savePref('snap', n); getState().bridge?.setSnap(n); }} />
          </div>
        </div>
      ))}
    </div>,
    document.body,
  );
}

function CompareOverlay() {
  const c = useEditor((s) => s.compare);
  const ref = useRef<HTMLDivElement>(null);
  const drag = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const split = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    setState({ compare: { ...getState().compare, split } });
  };
  return (
    <div className="compare" ref={ref}>
      <img src={c.image!} style={{ clipPath: `inset(0 ${(1 - c.split) * 100}% 0 0)` }} alt="" />
      <div className="compare-handle" style={{ left: `${c.split * 100}%` }} onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); }} onPointerMove={(e) => e.buttons && drag(e)}>
        <span>{t('원본 | 파이프라인')}</span>
      </div>
    </div>
  );
}

// ---- axis view gizmo (top right)

function rotateByInverse(q: number[], v: [number, number, number]): [number, number, number] {
  const [x, y, z, w] = [-q[0], -q[1], -q[2], q[3]];
  const [vx, vy, vz] = v;
  const ix = w * vx + y * vz - z * vy;
  const iy = w * vy + z * vx - x * vz;
  const iz = w * vz + x * vy - y * vx;
  const iw = -x * vx - y * vy - z * vz;
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}

function FlySpeed() {
  const speed = useFlySpeed();
  return <div className="viewport-speed" title={t('우클릭+휠로 비행 속도 조절')}>speed {speed.toFixed(1)}</div>;
}

const ViewGizmo = memo(function ViewGizmo() {
  const q = useCameraQuat();
  const is2D = useEditor((s) => s.is2D);
  if (is2D) return null;
  const axes = [
    { v: [1, 0, 0] as [number, number, number], label: 'X', color: '#ff5d6c', view: 'right' },
    { v: [0, 1, 0] as [number, number, number], label: 'Y', color: '#7ad96c', view: 'top' },
    { v: [0, 0, 1] as [number, number, number], label: 'Z', color: '#5e9bff', view: 'front' },
    { v: [-1, 0, 0] as [number, number, number], label: '', color: '#ff5d6c', view: 'left' },
    { v: [0, -1, 0] as [number, number, number], label: '', color: '#7ad96c', view: 'bottom' },
    { v: [0, 0, -1] as [number, number, number], label: '', color: '#5e9bff', view: 'back' },
  ].map((a) => ({ ...a, p: rotateByInverse(q, a.v) })).sort((a, b) => a.p[2] - b.p[2]);
  const R = 32;
  return (
    <svg className="view-gizmo" width={90} height={90} viewBox="-45 -45 90 90">
      <circle r={42} className="vg-bg" />
      {axes.filter((a) => a.label).map((a) => <line key={'l' + a.label} x1={0} y1={0} x2={a.p[0] * R} y2={-a.p[1] * R} stroke={a.color} strokeWidth={2} />)}
      {axes.map((a) => (
        <g key={a.view} className="vg-axis" onClick={() => getState().bridge?.setView(a.view)} transform={`translate(${a.p[0] * R} ${-a.p[1] * R})`}>
          <title>{a.view}</title>
          <circle r={a.label ? 8 : 6} fill={a.label ? a.color : 'transparent'} stroke={a.color} strokeWidth={a.label ? 0 : 1.5} opacity={a.p[2] < -0.1 ? 0.55 : 1} />
          {a.label && <text textAnchor="middle" dy={3.5} fontSize={10} fontWeight={700} fill="#111">{a.label}</text>}
        </g>
      ))}
    </svg>
  );
});
