import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PropDef } from '@jam/runtime';
import { useEditor, type SchemaList } from '../store';
import { walk } from '../doc';
import { Icon } from './Icon';
import { t } from '../i18n';

const fmt = (v: number) => (Number.isFinite(v) ? String(Math.round(v * 10000) / 10000) : '0');
/** display form: 3 decimals max so vectors fit; the full value is in the tooltip / edit box */
const fmtShort = (v: number) => (Number.isFinite(v) ? String(Math.round(v * 1000) / 1000 + 0) : '0');

/** evaluate "1+2*3", "-0.5", "45/2" safely (numbers and + - * / ( ) only) */
function evalNum(s: string): number | null {
  const t = s.trim();
  if (!/^[\d\s.+\-*/()e]+$/i.test(t)) return null;
  try {
    // eslint-disable-next-line no-new-func
    const v = Function(`"use strict";return (${t})`)();
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/** Godot-style number field: drag horizontally to scrub, click to type. */
export function NumberField({ value, onChange, step = 0.1, min, max, label, labelColor, onCommit, noBar }: {
  value: number;
  onChange: (v: number) => void;
  onCommit?: () => void;
  step?: number;
  min?: number;
  max?: number;
  label?: string;
  labelColor?: string;
  noBar?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const drag = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const hasRange = !noBar && min !== undefined && max !== undefined && Number.isFinite(min) && Number.isFinite(max);

  const onPointerDown = (e: React.PointerEvent) => {
    if (editing || e.button !== 0) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, v: value, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 2) d.moved = true;
    if (!d.moved) return;
    const mul = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const s = step || 0.1;
    let v = d.v + Math.round(dx / 2) * s * mul;
    v = Math.round(v / (s * (e.altKey ? 0.1 : 1))) * (s * (e.altKey ? 0.1 : 1));
    onChange(clamp(v));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      setText(fmt(value));
      setEditing(true);
    } else onCommit?.();
  };

  if (editing)
    return (
      <div className="num-field editing">
        {label && <span className="num-label" style={{ color: labelColor }}>{label}</span>}
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={() => {
            const v = evalNum(text);
            if (v !== null) onChange(clamp(v));
            setEditing(false);
            onCommit?.();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(false);
            e.stopPropagation();
          }}
        />
      </div>
    );
  const pct = hasRange ? ((value - min!) / (max! - min!)) * 100 : 0;
  return (
    <div
      className="num-field"
      tabIndex={0}
      onFocus={() => { if (!drag.current) { setText(fmt(value)); setEditing(true); } }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      title={`${fmt(value)} · ${t('드래그로 조정 (Shift ×10, Alt ×0.1), 클릭·Tab으로 입력')}`}
    >
      {hasRange && <div className="num-bar" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />}
      {label && <span className="num-label" style={{ color: labelColor }}>{label}</span>}
      <span className="num-value">{fmtShort(value)}</span>
    </div>
  );
}

const AXIS = [
  { l: 'x', c: '#ff5d6c' },
  { l: 'y', c: '#7ad96c' },
  { l: 'z', c: '#5e9bff' },
];

export function VecField({ value, onChange, step = 0.1, dims = 3 }: { value: number[]; onChange: (v: number[]) => void; step?: number; dims?: 2 | 3 }) {
  const v = value ?? [0, 0, 0];
  return (
    <div className="vec-field">
      {AXIS.slice(0, dims).map((a, i) => (
        <NumberField key={a.l} label={a.l} labelColor={a.c} value={v[i] ?? 0} step={step} onChange={(n) => {
          const next = v.slice(0, dims);
          next[i] = n;
          onChange(next);
        }} />
      ))}
    </div>
  );
}

export function ColorField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div className="color-field">
      <label className="swatch" style={{ background: value }}>
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} onChange={(e) => onChange(e.target.value)} />
      </label>
      <input
        className="text-input mono"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => /^#[0-9a-f]{6}$/i.test(text) ? onChange(text.toLowerCase()) : setText(value)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    </div>
  );
}

export function TextField({ value, onChange, placeholder, mono }: { value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean }) {
  const [text, setText] = useState(value ?? '');
  const cancel = useRef(false);
  useEffect(() => setText(value ?? ''), [value]);
  return (
    <input
      className={'text-input' + (mono ? ' mono' : '')}
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (cancel.current) { cancel.current = false; setText(value ?? ''); return; }
        if (text !== value) onChange(text);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') { cancel.current = true; (e.target as HTMLInputElement).blur(); } // revert, like Unity
        e.stopPropagation();
      }}
    />
  );
}

export function Check({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <label className="check">
      <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
      <span className="check-box">{value && <Icon name="check" size={11} />}</span>
      {label && <span>{label}</span>}
    </label>
  );
}

export function Select({ value, options, onChange }: { value: string; options: (string | { value: string; label: string })[]; onChange: (v: string) => void }) {
  return (
    <select className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
    </select>
  );
}

export function AssetField({ value, kind, onChange }: { value: string | null; kind: string; onChange: (v: string | null) => void }) {
  const files = useEditor((s) => s.files);
  const opts = files.filter((f) => f.kind === kind).map((f) => f.url ?? f.path);
  const [over, setOver] = useState(false);
  return (
    <div
      className={'asset-field' + (over ? ' drop-over' : '')}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-jam-asset')) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const raw = e.dataTransfer.getData('application/x-jam-asset');
        if (!raw) return;
        const a = JSON.parse(raw);
        if (a.kind === kind) onChange(a.url ?? a.path);
      }}
    >
      <select className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{t('(없음)')}</option>
        {value && !opts.includes(value) && <option value={value}>{value} {t('(없음)')}</option>}
        {opts.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}

export function NodeRefField({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const doc = useEditor((s) => s.doc);
  const opts: { value: string; label: string }[] = [];
  if (doc) walk(doc.nodes, (n, _p, depth) => {
    opts.push({ value: n.id, label: '  '.repeat(depth) + n.name });
  });
  return <Select value={value ?? ''} options={[{ value: '', label: t('(없음)') }, ...opts]} onChange={(v) => onChange(v || null)} />;
}

export function Row({ label, children, tooltip, modified, onReset }: { label: string; children: ReactNode; tooltip?: string; modified?: boolean; onReset?: () => void }) {
  return (
    <div className="prop-row" title={tooltip}>
      <div className={'prop-label' + (modified ? ' modified' : '')}>
        <span>{label}</span>
      </div>
      <div className="prop-value">{children}</div>
      {onReset && (
        <button className={'reset-btn' + (modified ? '' : ' hidden')} title={t('기본값으로 되돌리기')} onClick={onReset} tabIndex={modified ? 0 : -1}>
          <Icon name="rotate-ccw" size={12} />
        </button>
      )}
    </div>
  );
}

const humanize = (k: string) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

export function PropEditor({ def, value, onChange }: { def: PropDef; value: any; onChange: (v: any) => void }) {
  switch (def.kind) {
    case 'number':
      return <NumberField value={value ?? 0} step={def.step ?? (Math.abs(def.default as number) >= 10 ? 1 : 0.1)} min={def.min} max={def.max} onChange={onChange} />;
    case 'boolean':
      return <Check value={value} onChange={onChange} />;
    case 'string':
      return <TextField value={value} onChange={onChange} />;
    case 'color':
      return <ColorField value={value ?? '#ffffff'} onChange={onChange} />;
    case 'vec2':
      return <VecField dims={2} value={value} step={def.step ?? 0.1} onChange={onChange} />;
    case 'vec3':
      return <VecField value={value} step={def.step ?? 0.1} onChange={onChange} />;
    case 'enum':
      return <Select value={value} options={def.options ?? []} onChange={onChange} />;
    case 'asset':
      return <AssetField value={value} kind={def.assetKind ?? 'model'} onChange={onChange} />;
    case 'node':
      return <NodeRefField value={value} onChange={onChange} />;
    default:
      return null;
  }
}

/**
 * Schema-driven property list. Supports prop.group() foldouts / tabs and prop.button() actions.
 */
export function PropList({ schema, values, onChange, onAction, idPrefix }: {
  schema: SchemaList;
  values: Record<string, any> | undefined;
  onChange: (key: string, value: any) => void;
  onAction?: (action: string) => void;
  idPrefix: string;
}) {
  const collapsed = useEditor((s) => s.collapsedSections);
  const [tab, setTab] = useState<string | null>(null);
  // split into [group, props][]
  const groups: { name: string | null; tab: boolean; items: [string, PropDef][] }[] = [{ name: null, tab: false, items: [] }];
  for (const [k, d] of schema) {
    if (d.kind === 'group') groups.push({ name: d.group ?? k, tab: !!d.tab, items: [] });
    else groups[groups.length - 1].items.push([k, d]);
  }
  const tabs = groups.filter((g) => g.tab);
  const activeTab = tab ?? tabs[0]?.name ?? null;

  // props with `when` only show while the props they depend on have one of the listed values
  const current = (key: string) => values?.[key] ?? schema.find(([k]) => k === key)?.[1].default;
  const visible = (d: PropDef) =>
    !d.when || Object.entries(d.when).every(([key, want]) => (Array.isArray(want) ? want : [want]).includes(current(key)));
  const renderItems = (items: [string, PropDef][]) =>
    items.map(([k, d]) => {
      if (!visible(d)) return null;
      if (d.kind === 'button')
        return (
          <div className="prop-row" key={k}>
            <div className="prop-label" />
            <div className="prop-value">
              <button className="btn" onClick={() => onAction?.(d.action!)}>{d.label ?? humanize(k)}</button>
            </div>
          </div>
        );
      const v = values?.[k];
      const val = v === undefined ? d.default : v;
      const modified = v !== undefined && JSON.stringify(v) !== JSON.stringify(d.default);
      return (
        <Row key={k} label={d.label ?? humanize(k)} tooltip={d.tooltip} modified={modified} onReset={() => onChange(k, structuredClone(d.default))}>
          <PropEditor def={d} value={val} onChange={(nv) => onChange(k, nv)} />
        </Row>
      );
    });

  return (
    <div className="prop-list">
      {renderItems(groups[0].items)}
      {tabs.length > 0 && (
        <>
          <div className="tab-strip">
            {tabs.map((g) => (
              <button key={g.name} className={'tab' + (g.name === activeTab ? ' active' : '')} onClick={() => setTab(g.name)}>{g.name}</button>
            ))}
          </div>
          {renderItems(tabs.find((g) => g.name === activeTab)?.items ?? [])}
        </>
      )}
      {groups.slice(1).filter((g) => !g.tab).map((g) => {
        const id = `${idPrefix}:g:${g.name}`;
        const isCollapsed = collapsed[id] ?? true;
        return (
          <div key={g.name} className="sub-group">
            <div className="sub-group-header" onClick={() => useEditor.setState({ collapsedSections: { ...collapsed, [id]: !isCollapsed } })}>
              <Icon name={isCollapsed ? 'chevron-right' : 'chevron-down'} size={12} /> {g.name}
            </div>
            {!isCollapsed && renderItems(g.items)}
          </div>
        );
      })}
    </div>
  );
}

/** inspector section (foldout) with hover-shortcut data attributes */
export function Section({ id, title, icon, iconColor, nodeId, compIndex, right, children, dim, headerExtra, onHeaderPointerDown, onHeaderContextMenu }: {
  id: string;
  title: ReactNode;
  icon?: string;
  iconColor?: string;
  nodeId?: string;
  compIndex?: number;
  right?: ReactNode;
  children: ReactNode;
  dim?: boolean;
  headerExtra?: ReactNode;
  onHeaderPointerDown?: (e: React.PointerEvent) => void;
  onHeaderContextMenu?: (e: React.MouseEvent) => void;
}) {
  const collapsed = useEditor((s) => !!s.collapsedSections[id]);
  const toggle = () => {
    const c = { ...useEditor.getState().collapsedSections, [id]: !collapsed };
    useEditor.setState({ collapsedSections: c });
    localStorage.setItem('jam-editor:collapsedSections', JSON.stringify(c));
  };
  return (
    <div className={'section' + (dim ? ' dim' : '')} data-hover="inspector-section" data-section={id} data-node={nodeId} data-comp={compIndex}>
      <div className="section-header" onClick={toggle} onPointerDown={onHeaderPointerDown} onContextMenu={onHeaderContextMenu}>
        <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} size={12} className="chev" />
        {headerExtra}
        {icon && <Icon name={icon} size={14} color={iconColor} />}
        <span className="section-title">{title}</span>
        <div className="section-right" onClick={(e) => e.stopPropagation()}>{right}</div>
      </div>
      {!collapsed && <div className="section-body">{children}</div>}
    </div>
  );
}

/** close on outside pointerdown and on Escape (menus, popovers) */
export function useDismiss(onClose: () => void, ignore?: React.RefObject<HTMLElement | null>[]) {
  const cb = useRef(onClose);
  cb.current = onClose;
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (ignore?.some((r) => r.current?.contains(e.target as Node))) return;
      cb.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        cb.current();
      }
    };
    const blur = () => cb.current();
    const t = setTimeout(() => {
      window.addEventListener('pointerdown', down, true);
      window.addEventListener('blur', blur); // clicking into the viewport iframe
    }, 0);
    window.addEventListener('keydown', key, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('blur', blur);
      window.removeEventListener('keydown', key, true);
    };
  }, []);
}

type MenuItems = ({ label: string; icon?: string; onClick: () => void; danger?: boolean; disabled?: boolean; shortcut?: string; checked?: boolean } | 'sep')[];

export function Menu({ items, onClose, x, y }: { items: MenuItems; onClose: () => void; x: number; y: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, ready: false });
  useDismiss(onClose, [ref]);
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    const left = Math.max(4, Math.min(x, innerWidth - r.width - 4));
    const top = y + r.height > innerHeight - 4 ? Math.max(4, innerHeight - r.height - 4) : y;
    setPos({ left, top, ready: true });
  }, [x, y]);
  return createPortal(
    <div ref={ref} className="menu" style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}>
      {items.map((it, i) =>
        it === 'sep' ? <div key={i} className="menu-sep" /> : (
          <button key={i} className={'menu-item' + (it.danger ? ' danger' : '')} disabled={it.disabled} onClick={() => { onClose(); it.onClick(); }}>
            <span className="menu-icon">{it.checked ? <Icon name="check" size={13} /> : it.icon && <Icon name={it.icon} size={13} />}</span>
            <span className="menu-label">{it.label}</span>
            {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}

/**
 * Context/dropdown menu. Opened from a button (.menu-btn / [data-menu-anchor]) it drops below the
 * button like a menubar; otherwise it opens at the pointer.
 */
export function useMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItems; key?: string } | null>(null);
  const lastClosed = useRef({ key: '' as string | undefined, t: 0 });
  const el = menu ? <Menu {...menu} onClose={() => { lastClosed.current = { key: menu.key, t: performance.now() }; setMenu(null); }} /> : null;
  const open = (e: { clientX: number; clientY: number; currentTarget?: any }, items: MenuItems, key?: string) => {
    const t = e.currentTarget as HTMLElement | undefined;
    if (t?.matches?.('.menu-btn, [data-menu-anchor]')) {
      const r = t.getBoundingClientRect();
      setMenu({ x: r.left, y: r.bottom + 2, items, key });
    } else setMenu({ x: e.clientX, y: e.clientY, items, key });
  };
  /** menubar buttons: clicking the button of the open menu closes it */
  const toggle = (e: Parameters<typeof open>[0], items: MenuItems, key: string) => {
    if (lastClosed.current.key === key && performance.now() - lastClosed.current.t < 250) return;
    open(e, items, key);
  };
  return { open, toggle, el, openKey: menu?.key ?? null, close: () => setMenu(null) };
}
