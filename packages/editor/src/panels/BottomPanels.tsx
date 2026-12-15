import { useEffect, useRef, useState } from 'react';
import { useEditor, setState, getState } from '../store';
import { Icon } from '../ui/Icon';
import { PropList } from '../ui/fields';
import { saveAll, setTunable, setPipeline } from '../actions';
import type { SchemaList } from '../store';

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
        <button className="btn small" onClick={() => setState({ logs: [] })}><Icon name="trash" size={12} /> 지우기</button>
        <div className="tb-spacer" />
        {(['log', 'warn', 'error'] as const).map((l) => (
          <button key={l} className={'tool-btn text' + (filter[l] ? ' active' : '')} onClick={() => setFilter({ ...filter, [l]: !filter[l], ...(l === 'log' ? { info: !filter[l] } : {}) })}>
            <Icon name={l === 'error' ? 'circle-x' : l === 'warn' ? 'triangle-alert' : 'info'} size={13} /> {l === 'log' ? '' : counts[l]}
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
        <span className="hint">코드의 tunables('그룹', {'{...}'}) 값을 실시간 조정 → Ctrl+S로 src/data/tunables.json 저장</span>
        <div className="tb-spacer" />
        <button className={'btn small' + (dirty ? ' primary' : '')} onClick={() => saveAll()}><Icon name="save" size={12} /> 저장</button>
      </div>
      <div className="tunables-grid">
        {groups.length === 0 && <div className="empty-hint">등록된 tunables가 없습니다. 예: <code>const cfg = tunables('player', {'{ speed: 5 }'})</code></div>}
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

export function StatsPanel() {
  const bridge = useEditor((s) => s.bridge);
  const [stats, setStats] = useState<any>(null);
  useEffect(() => {
    if (!bridge) return;
    const t = setInterval(() => {
      try {
        setStats(structuredClone(bridge.getStats()));
      } catch {}
    }, 500);
    return () => clearInterval(t);
  }, [bridge]);
  if (!stats) return <div className="panel"><div className="empty-hint">연결 대기 중…</div></div>;
  const items = [
    ['FPS', stats.fps, stats.fps < 30 ? 'bad' : stats.fps < 55 ? 'warn' : 'good'],
    ['Draw Calls', stats.calls],
    ['Triangles', stats.triangles.toLocaleString()],
    ['Geometries', stats.geometries],
    ['Textures', stats.textures],
    ['Shader Programs', stats.programs],
  ];
  return (
    <div className="panel stats">
      <div className="stats-grid">
        {items.map(([k, v, cls]) => (
          <div key={k} className={'stat ' + (cls ?? '')}>
            <div className="stat-value">{v}</div>
            <div className="stat-label">{k}</div>
          </div>
        ))}
      </div>
      <div className="hint">드로콜·삼각형은 마지막 프레임 기준 (에디터 헬퍼 포함)</div>
    </div>
  );
}

export { getState, setPipeline };
