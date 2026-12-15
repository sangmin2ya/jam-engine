import { useEffect, useRef, useState } from 'react';
import { useEditor, setState, getState } from '../store';
import { Icon } from '../ui/Icon';
import { PropList } from '../ui/fields';
import { saveAll, setTunable, setPipeline } from '../actions';
import type { SchemaList } from '../store';
import { t } from '../i18n';

export function OutputPanel() {
  const logs = useEditor((s) => s.logs);
  const [filter, setFilter] = useState<Record<string, boolean>>({ log: true, info: true, warn: true, error: true });
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [logs]);
  const counts = { warn: logs.filter((l) => l.level === 'warn').length, error: logs.filter((l) => l.level === 'error').length };
  return (
    <div className="panel output">
      <div className="panel-toolbar">
        <button className="btn small" onClick={() => setState({ logs: [] })}><Icon name="trash" size={12} /> {t('지우기')}</button>
        <div className="tb-spacer" />
        {(['log', 'warn', 'error'] as const).map((l) => (
          <button key={l} title={l === 'log' ? t('일반 로그') : l === 'warn' ? t('경고') : t('에러')} className={'filter-btn ' + l + (filter[l] ? '' : ' off')} onClick={() => setFilter({ ...filter, [l]: !filter[l], ...(l === 'log' ? { info: !filter[l] } : {}) })}>
            <Icon name={l === 'error' ? 'circle-x' : l === 'warn' ? 'triangle-alert' : 'info'} size={13} /> {l === 'log' ? t('로그') : counts[l]}
          </button>
        ))}
      </div>
      <div className="log-list" ref={ref} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 20; }}>
        {logs.filter((l) => filter[l.level]).map((l, i) => (
          <div key={i} className={'log-row ' + l.level}>
            <span className="log-time">{new Date(l.time).toLocaleTimeString()}</span>
            <span className="log-text">{l.text}</span>
            {l.count > 1 && <span className="log-count">{l.count}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function TunablesPanel() {
  const bridge = useEditor((s) => s.bridge);
  const edits = useEditor((s) => s.tunableEdits);
  const dirty = useEditor((s) => s.tunablesDirty);
  const [groups, setGroups] = useState<{ name: string; schema: SchemaList; values: Record<string, unknown> }[]>([]);
  useEffect(() => {
    if (!bridge) return setGroups([]);
    const poll = () => {
      try {
        setGroups(structuredClone(bridge.getTunables()) as any);
      } catch {}
    };
    poll();
    const t = setInterval(poll, 1000);
    return () => clearInterval(t);
  }, [bridge]);
  return (
    <div className="panel tunables">
      <div className="panel-toolbar">
        <div className="tb-spacer" />
        <button className={'btn small' + (dirty ? ' primary' : '')} title={t('src/data/tunables.json에 저장 (Ctrl+S)')} onClick={() => saveAll()}><Icon name="save" size={12} /> {t('저장')}</button>
      </div>
      <div className="tunables-grid">
        {groups.length === 0 && <div className="empty-hint">{t('등록된 tunables가 없습니다. 예:')} <code>const cfg = tunables('player', {'{ speed: 5 }'})</code></div>}
        {groups.map((g) => (
          <div key={g.name} className="tunable-group">
            <div className="tunable-title"><Icon name="sliders-horizontal" size={13} /> {g.name}</div>
            <PropList schema={g.schema} values={{ ...g.values, ...(edits[g.name] ?? {}) }} idPrefix={`tun:${g.name}`} onChange={(k, v) => setTunable(g.name, k, v)} />
          </div>
        ))}
      </div>
    </div>
  );
}

const SEGMENTS = [
  { k: 'scripts', label: t('스크립트'), color: '#e8e06a' },
  { k: 'physics', label: t('물리'), color: '#5cd67a' },
  { k: 'anim', label: t('애니메이션'), color: '#c79bff' },
  { k: 'render', label: t('렌더'), color: '#699ce8' },
  { k: 'helpers', label: t('에디터 헬퍼'), color: '#8b929e' },
] as const;
const ms = (v: number | undefined) => (v === undefined ? '-' : v < 0.1 ? v.toFixed(2) : v.toFixed(1));

/** frame-time sparkline with 60/30 fps guides */
function FrameGraph({ history }: { history: number[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const w = (c.width = c.clientWidth * devicePixelRatio);
    const h = (c.height = c.clientHeight * devicePixelRatio);
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    const max = Math.max(40, ...history);
    const y = (v: number) => h - (v / max) * h;
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.setLineDash([4, 4]);
    for (const v of [16.7, 33.3]) { g.beginPath(); g.moveTo(0, y(v)); g.lineTo(w, y(v)); g.stroke(); }
    g.setLineDash([]);
    const bw = w / 120;
    history.forEach((v, i) => {
      g.fillStyle = v > 33.4 ? '#ff6b6b' : v > 17.5 ? '#ffb547' : '#5cd67a';
      g.fillRect(i * bw, y(v), Math.max(1, bw - 1), h - y(v));
    });
  }, [history]);
  return <canvas ref={ref} className="frame-graph" />;
}

export function StatsPanel() {
  const bridge = useEditor((s) => s.bridge);
  const [stats, setStats] = useState<any>(null);
  useEffect(() => {
    if (!bridge) return;
    bridge.setProfiling?.(true);
    const t = setInterval(() => {
      try {
        setStats(structuredClone(bridge.getStats()));
      } catch {}
    }, 500);
    return () => {
      clearInterval(t);
      try { bridge.setProfiling?.(false); } catch {}
    };
  }, [bridge]);
  if (!stats) return <div className="panel"><div className="empty-hint">{t('연결 대기 중…')}</div></div>;
  const cpu = stats.cpu;
  const segTotal = cpu ? SEGMENTS.reduce((a, s) => a + (cpu[s.k] ?? 0), 0) : 0;
  const hist: number[] = stats.history ?? [];
  const worst = hist.length ? Math.max(...hist) : 0;
  return (
    <div className="panel stats">
      <div className="stats-body">
        <div className="stats-col">
          <div className="stats-cards">
            <div className={'stat ' + (stats.fps < 30 ? 'bad' : stats.fps < 55 ? 'warn' : 'good')}><div className="stat-value">{stats.fps}</div><div className="stat-label">FPS</div></div>
            <div className="stat"><div className="stat-value">{ms(stats.frameMs)}</div><div className="stat-label">{t('프레임 ms (최대 {max})', { max: ms(worst) })}</div></div>
            <div className="stat"><div className="stat-value">{ms(cpu?.total)}</div><div className="stat-label">CPU ms</div></div>
            <div className="stat"><div className="stat-value">{stats.calls}</div><div className="stat-label">{t('드로우콜')}</div></div>
            <div className="stat"><div className="stat-value">{stats.triangles >= 10000 ? (stats.triangles / 1000).toFixed(1) + 'k' : stats.triangles}</div><div className="stat-label">{t('삼각형')}</div></div>
          </div>
          <FrameGraph history={hist} />
          {cpu && (
            <>
              <div className="cpu-bar" title={t('프레임당 CPU 시간 분해')}>
                {SEGMENTS.map((s) => <i key={s.k} style={{ flex: Math.max(0.0001, cpu[s.k]), background: s.color }} />)}
              </div>
              <div className="cpu-legend">
                {SEGMENTS.map((s) => (
                  <span key={s.k}><b style={{ background: s.color }} />{s.label} <em>{ms(cpu[s.k])}</em></span>
                ))}
                {stats.render && <span className="sub">{t('렌더 = 씬 {scene} · 노멀 {normal} · 후처리 {post}', { scene: ms(stats.render.scene), normal: ms(stats.render.normal), post: ms(stats.render.post) })}</span>}
                {segTotal > 0 && <span className="sub">{t('CPU 제출 시간 기준 (GPU 시간 아님)')}</span>}
              </div>
            </>
          )}
        </div>
        <div className="stats-col narrow">
          {stats.byType?.length > 0 && (
            <table className="stats-table">
              <thead><tr><th>{t('컴포넌트 update')}</th><th>{t('개')}</th><th>ms</th></tr></thead>
              <tbody>
                {stats.byType.map((r: any) => <tr key={r.type}><td>{r.type}</td><td>{r.count}</td><td>{ms(r.ms)}</td></tr>)}
              </tbody>
            </table>
          )}
          <table className="stats-table">
            <tbody>
              <tr><td>{t('오브젝트 / 메시')}</td><td colSpan={2}>{stats.counts?.objects} / {stats.counts?.meshes}</td></tr>
              <tr><td>{t('조명 (그림자)')}</td><td colSpan={2}>{stats.counts?.lights} ({stats.counts?.shadowLights})</td></tr>
              <tr><td>{t('컴포넌트')}</td><td colSpan={2}>{stats.counts?.components}</td></tr>
              <tr><td>{t('콜라이더 / 겹침')}</td><td colSpan={2}>{stats.counts?.colliders} / {stats.counts?.pairs}</td></tr>
              <tr><td>{t('지오메트리 / 텍스처')}</td><td colSpan={2}>{stats.geometries} / {stats.textures}</td></tr>
              <tr><td>{t('셰이더')}</td><td colSpan={2}>{stats.programs}</td></tr>
              {stats.heapMB !== null && <tr><td>{t('JS 힙')}</td><td colSpan={2}>{stats.heapMB} MB</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export { getState, setPipeline };
