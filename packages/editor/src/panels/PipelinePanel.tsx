import { useEffect, useRef, useState } from 'react';
import type { PassData, PipelineData } from '@jam/runtime';
import { useEditor, getState, toast } from '../store';
import { Icon } from '../ui/Icon';
import { PropList, Select, useMenu } from '../ui/fields';
import { setPassParam, setPipeline } from '../actions';
import { api } from '../api';

const BUILTIN_PALETTES: Record<string, string[]> = {
  'pico-8': ['#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#83769c', '#ff77a8', '#ffccaa'],
  'sweetie-16': ['#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57'],
  gameboy: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'],
  '1bit': ['#000000', '#ffffff'],
  grayscale8: ['#000000', '#242424', '#494949', '#6d6d6d', '#929292', '#b6b6b6', '#dbdbdb', '#ffffff'],
};

const parseHex = (t: string) => [...t.matchAll(/#?([0-9a-fA-F]{6})\b/g)].map((m) => '#' + m[1].toLowerCase()).slice(0, 64);

export function PipelinePanel() {
  const pipeline = useEditor((s) => s.pipeline);
  const schemas = useEditor((s) => s.schemas);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [presets, setPresets] = useState<{ name: string; data: PipelineData }[]>([]);
  const menu = useMenu();

  const loadPresets = () => api.presets().then(setPresets).catch(() => {});
  useEffect(() => {
    loadPresets();
  }, []);

  const update = (fn: (p: PipelineData) => void) => {
    const p = structuredClone(getState().pipeline);
    fn(p);
    setPipeline(p);
  };

  const addPass = (type: string) => update((p) => {
    // pixelate first by convention (position does not matter for it)
    const pass: PassData = { type, enabled: true, params: {} };
    if (type === 'pixelate') p.passes.unshift(pass);
    else p.passes.push(pass);
  });

  const savePreset = async () => {
    const name = prompt('프리셋 이름 (사용자 전역 라이브러리에 저장, 모든 프로젝트에서 사용 가능)');
    if (!name) return;
    await api.savePreset(name, getState().pipeline);
    loadPresets();
    toast(`프리셋 저장: ${name}`);
  };

  return (
    <div className="panel pipeline-panel">
      <div className="panel-toolbar">
        <button className="btn small" onClick={(e) => menu.open(e, (schemas?.passes ?? []).map((p) => ({ label: p.label, icon: 'plus', onClick: () => addPass(p.name) })))}>
          <Icon name="plus" size={12} /> 패스 추가
        </button>
        <div className="tb-spacer" />
        <Select
          value=""
          options={[{ value: '', label: '프리셋 불러오기…' }, ...presets.map((p) => ({ value: p.name, label: p.name }))]}
          onChange={(name) => {
            const p = presets.find((x) => x.name === name);
            if (p) setPipeline(structuredClone(p.data));
          }}
        />
        <button className="icon-btn" title="현재 스택을 프리셋으로 저장" onClick={savePreset}><Icon name="save" /></button>
        <button className="icon-btn" title="프리셋 삭제" onClick={(e) => menu.open(e, presets.map((p) => ({ label: p.name, icon: 'trash-2', danger: true, onClick: async () => { if (confirm(`프리셋 '${p.name}' 삭제?`)) { await api.deletePreset(p.name); loadPresets(); } } })))}><Icon name="trash-2" /></button>
      </div>
      <div className="pipeline-list">
        {pipeline.passes.length === 0 && <div className="empty-hint">패스가 없습니다. '패스 추가'로 픽셀화·외곽선·팔레트 등을 쌓아보세요.</div>}
        {pipeline.passes.map((pass, i) => {
          const def = schemas?.passes.find((p) => p.name === pass.type);
          return (
            <div
              key={i}
              className={'pass-card' + (pass.enabled === false ? ' disabled' : '') + (dragIdx !== null && dragIdx !== i ? ' drop-target' : '')}
              onDragOver={(e) => dragIdx !== null && e.preventDefault()}
              onDrop={() => {
                if (dragIdx === null || dragIdx === i) return;
                update((p) => {
                  const [m] = p.passes.splice(dragIdx, 1);
                  p.passes.splice(i, 0, m);
                });
                setDragIdx(null);
              }}
            >
              <div className="pass-header" draggable onDragStart={() => setDragIdx(i)} onDragEnd={() => setDragIdx(null)}>
                <Icon name="grip-vertical" size={13} className="grip" />
                <button className="icon-btn" title="켜기/끄기" onClick={() => update((p) => (p.passes[i].enabled = p.passes[i].enabled === false))}>
                  <Icon name={pass.enabled === false ? 'eye-off' : 'eye'} />
                </button>
                <span className="pass-title" title={def?.description}>{def?.label ?? pass.type}</span>
                {!def && <span className="missing">없는 패스</span>}
                <div className="tb-spacer" />
                <button className="icon-btn" title="초기화" onClick={() => update((p) => (p.passes[i].params = {}))}><Icon name="rotate-ccw" /></button>
                <button className="icon-btn" title="복제" onClick={() => update((p) => p.passes.splice(i + 1, 0, structuredClone(p.passes[i])))}><Icon name="copy" /></button>
                <button className="icon-btn" title="제거" onClick={() => update((p) => p.passes.splice(i, 1))}><Icon name="x" /></button>
              </div>
              {def && (
                <div className="pass-body">
                  {def.description && <div className="hint">{def.description}</div>}
                  <PropList schema={def.params} values={pass.params} idPrefix={`pass:${pass.type}`} onChange={(k, v) => setPassParam(i, k, v)} />
                  {pass.type === 'palette' && <PaletteEditor index={i} params={pass.params ?? {}} />}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="panel-footer hint">드래그로 순서 변경 · Ctrl+S로 src/data/pipeline.json 저장 · 툴바의 비교 버튼으로 전/후 확인</div>
      {menu.el}
    </div>
  );
}

function PaletteEditor({ index, params }: { index: number; params: Record<string, any> }) {
  const name = params.palette ?? 'sweetie-16';
  const colors: string[] = name === 'custom' ? parseHex(params.customColors ?? '') : BUILTIN_PALETTES[name] ?? [];
  const fileRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLInputElement>(null);
  const [extractN, setExtractN] = useState(16);

  const setCustom = (list: string[]) => {
    if (name !== 'custom') setPassParam(index, 'palette', 'custom');
    setPassParam(index, 'customColors', list.join(' '));
  };

  const importHex = async (file: File) => {
    const list = parseHex(await file.text());
    if (!list.length) return toast('색을 찾지 못했습니다 (.hex / .gpl / 텍스트)');
    setCustom(list);
    toast(`${list.length}색 가져옴`);
  };

  const extract = async (file: File) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    const scale = Math.min(1, 128 / Math.max(img.width, img.height));
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, c.width, c.height);
    const data = g.getImageData(0, 0, c.width, c.height).data;
    const px: number[][] = [];
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128) px.push([data[i], data[i + 1], data[i + 2]]);
    setCustom(medianCut(px, extractN));
    URL.revokeObjectURL(url);
  };

  return (
    <div className="palette-editor">
      <div className="swatches">
        {colors.map((c, i) => (
          <label key={i} className="swatch big" style={{ background: c }} title={c + (name === 'custom' ? ' (클릭: 변경, 우클릭: 삭제)' : ' (클릭하면 custom으로 복사 후 편집)')}
            onContextMenu={(e) => { e.preventDefault(); const l = colors.slice(); l.splice(i, 1); setCustom(l); }}>
            <input type="color" value={c} onChange={(e) => { const l = colors.slice(); l[i] = e.target.value; setCustom(l); }} />
          </label>
        ))}
        {colors.length < 64 && (
          <button className="swatch big add" title="색 추가" onClick={() => setCustom([...colors, '#808080'])}><Icon name="plus" size={12} /></button>
        )}
      </div>
      <div className="btn-row">
        <button className="btn small" onClick={() => fileRef.current?.click()}><Icon name="upload" size={12} /> .hex 가져오기</button>
        <button className="btn small" onClick={() => imgRef.current?.click()}><Icon name="image" size={12} /> 이미지에서 추출</button>
        <input className="tiny-num" type="number" min={2} max={64} value={extractN} onChange={(e) => setExtractN(Number(e.target.value) || 16)} title="추출할 색 수" />
        <button className="btn small" onClick={() => { navigator.clipboard.writeText(colors.map((c) => c.slice(1)).join('\n')); toast('.hex 형식으로 복사됨'); }}><Icon name="copy" size={12} /> 복사</button>
      </div>
      <input ref={fileRef} type="file" accept=".hex,.gpl,.txt" hidden onChange={(e) => e.target.files?.[0] && importHex(e.target.files[0])} />
      <input ref={imgRef} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && extract(e.target.files[0])} />
    </div>
  );
}

/** median-cut color quantization */
function medianCut(px: number[][], n: number): string[] {
  if (!px.length) return [];
  let boxes = [px];
  while (boxes.length < n) {
    let bi = -1, bestRange = -1, bestCh = 0;
    boxes.forEach((b, i) => {
      if (b.length < 2) return;
      for (let ch = 0; ch < 3; ch++) {
        let lo = 255, hi = 0;
        for (const p of b) { lo = Math.min(lo, p[ch]); hi = Math.max(hi, p[ch]); }
        if (hi - lo > bestRange) { bestRange = hi - lo; bi = i; bestCh = ch; }
      }
    });
    if (bi < 0) break;
    const b = boxes[bi].sort((a, c) => a[bestCh] - c[bestCh]);
    const mid = b.length >> 1;
    boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
  }
  const hex = (v: number) => Math.round(v).toString(16).padStart(2, '0');
  return boxes
    .map((b) => {
      const s = b.reduce((a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]], [0, 0, 0]);
      return [s[0] / b.length, s[1] / b.length, s[2] / b.length];
    })
    .sort((a, b) => a[0] * 0.3 + a[1] * 0.59 + a[2] * 0.11 - (b[0] * 0.3 + b[1] * 0.59 + b[2] * 0.11))
    .map((c) => '#' + hex(c[0]) + hex(c[1]) + hex(c[2]));
}
