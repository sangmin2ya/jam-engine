import { Fragment, useEffect, useRef, useState } from 'react';
import type { PassData, PipelineData } from '@jam/runtime';
import { useEditor, getState, toast } from '../store';
import { Icon } from '../ui/Icon';
import { PropList, Select, useMenu } from '../ui/fields';
import { setPassParam, setPipeline } from '../actions';
import { api } from '../api';
import { t } from '../i18n';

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
  /** insertion slot while dragging: 0 = before the first pass, n = after the last */
  const [slot, setSlot] = useState<number | null>(null);
  const endDrag = () => {
    setDragIdx(null);
    setSlot(null);
  };
  const dropAt = (to: number) => {
    if (dragIdx === null) return endDrag();
    const from = dragIdx;
    const dest = to > from ? to - 1 : to;
    if (dest !== from)
      update((p) => {
        const [m] = p.passes.splice(from, 1);
        p.passes.splice(dest, 0, m);
      });
    endDrag();
  };
  // a slot right next to the dragged card would not move it: no line there
  const showLine = (k: number) => dragIdx !== null && slot === k && k !== dragIdx && k !== dragIdx + 1;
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
    const name = prompt(t('프리셋 이름 (사용자 전역 라이브러리에 저장, 모든 프로젝트에서 사용 가능)'));
    if (!name) return;
    await api.savePreset(name, getState().pipeline);
    loadPresets();
    toast(t('프리셋 저장: {name}', { name }));
  };

  return (
    <div className="panel pipeline-panel">
      <div className="panel-toolbar">
        <button className="btn small" onClick={(e) => menu.open(e, (schemas?.passes ?? []).map((p) => ({ label: p.label, icon: 'plus', onClick: () => addPass(p.name) })))}>
          <Icon name="plus" size={12} /> {t('패스 추가')}
        </button>
        <div className="tb-spacer" />
        <Select
          value=""
          options={[{ value: '', label: t('프리셋 불러오기…') }, ...presets.map((p) => ({ value: p.name, label: p.name }))]}
          onChange={(name) => {
            const p = presets.find((x) => x.name === name);
            if (p) setPipeline(structuredClone(p.data));
          }}
        />
        <button className="icon-btn" title={t('현재 스택을 프리셋으로 저장')} onClick={savePreset}><Icon name="save" /></button>
        <button className="icon-btn" title={t('프리셋 삭제')} onClick={(e) => menu.open(e, presets.map((p) => ({ label: p.name, icon: 'trash-2', danger: true, onClick: async () => { if (confirm(t("프리셋 '{name}' 삭제?", { name: p.name }))) { await api.deletePreset(p.name); loadPresets(); } } })))}><Icon name="trash-2" /></button>
      </div>
      <div
        className="pipeline-list"
        onDragOver={(e) => {
          if (dragIdx === null) return;
          e.preventDefault();
          // empty space under the last card
          if (e.target === e.currentTarget) setSlot(pipeline.passes.length);
        }}
        onDrop={(e) => {
          if (dragIdx === null) return;
          e.preventDefault();
          dropAt(slot ?? pipeline.passes.length);
        }}
      >
        {pipeline.passes.length === 0 && <div className="empty-hint">{t("패스가 없습니다. '패스 추가'로 픽셀화·외곽선·팔레트 등을 쌓아보세요.")}</div>}
        {pipeline.passes.map((pass, i) => {
          const def = schemas?.passes.find((p) => p.name === pass.type);
          return (
            <Fragment key={i}>
            {showLine(i) && <div className="drop-line" />}
            <div
              className={'pass-card' + (pass.enabled === false ? ' disabled' : '') + (dragIdx === i ? ' dragging' : '')}
              onDragOver={(e) => {
                if (dragIdx === null) return;
                e.preventDefault();
                e.stopPropagation();
                const r = e.currentTarget.getBoundingClientRect();
                setSlot(e.clientY < r.top + r.height / 2 ? i : i + 1);
              }}
            >
              <div
                className="pass-header"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  setDragIdx(i);
                }}
                onDragEnd={endDrag}
              >
                <Icon name="grip-vertical" size={13} className="grip" />
                <button className="icon-btn" title={t('켜기/끄기')} onClick={() => update((p) => (p.passes[i].enabled = p.passes[i].enabled === false))}>
                  <Icon name={pass.enabled === false ? 'eye-off' : 'eye'} />
                </button>
                <span className="pass-title" title={def?.description}>{def?.label ?? pass.type}</span>
                {!def && <span className="missing">{t('없는 패스')}</span>}
                <div className="tb-spacer" />
                <button className="icon-btn" title={t('초기화')} onClick={() => update((p) => (p.passes[i].params = {}))}><Icon name="rotate-ccw" /></button>
                <button className="icon-btn" title={t('복제')} onClick={() => update((p) => p.passes.splice(i + 1, 0, structuredClone(p.passes[i])))}><Icon name="copy" /></button>
                <button className="icon-btn" title={t('제거')} onClick={() => update((p) => p.passes.splice(i, 1))}><Icon name="x" /></button>
              </div>
              {def && (
                <div className="pass-body">
                  <PropList schema={def.params} values={pass.params} idPrefix={`pass:${pass.type}`} onChange={(k, v) => setPassParam(i, k, v)} />
                  {pass.type === 'palette' && <PaletteEditor index={i} params={pass.params ?? {}} />}
                </div>
              )}
            </div>
            </Fragment>
          );
        })}
        {showLine(pipeline.passes.length) && <div className="drop-line" />}
      </div>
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
    if (!list.length) return toast(t('색을 찾지 못했습니다 (.hex / .gpl / 텍스트)'));
    setCustom(list);
    toast(t('{n}색 가져옴', { n: list.length }));
  };

  const extract = async (file: Blob) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      URL.revokeObjectURL(url);
      return toast(t('이미지를 읽지 못했습니다'));
    }
    const c = document.createElement('canvas');
    const scale = Math.min(1, 128 / Math.max(img.width, img.height));
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, c.width, c.height);
    const data = g.getImageData(0, 0, c.width, c.height).data;
    const px: number[][] = [];
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128) px.push([data[i], data[i + 1], data[i + 2]]);
    const list = medianCut(px, extractN);
    URL.revokeObjectURL(url);
    if (!list.length) return toast(t('이미지에서 색을 찾지 못했습니다'));
    setCustom(list);
    toast(t('이미지에서 {n}색 추출', { n: list.length }));
  };

  /** clipboard: an image is quantized like a file, text is read as .hex / .gpl / #rrggbb list */
  const takeClipboard = async (items: { image?: Blob; text?: string }) => {
    if (items.image) return extract(items.image);
    const list = parseHex(items.text ?? '');
    if (list.length) {
      setCustom(list.slice(0, 64));
      return toast(t('{n}색 가져옴', { n: Math.min(64, list.length) }));
    }
    toast(t('클립보드에 이미지나 색 코드가 없습니다'));
  };

  const pasteButton = async () => {
    try {
      const entries = await navigator.clipboard.read();
      for (const it of entries) {
        const type = it.types.find((ty) => ty.startsWith('image/'));
        if (type) return takeClipboard({ image: await it.getType(type) });
      }
      for (const it of entries) if (it.types.includes('text/plain')) return takeClipboard({ text: await (await it.getType('text/plain')).text() });
      takeClipboard({});
    } catch {
      // permission denied or unsupported: Ctrl+V over the palette still works through the paste event
      toast(t('클립보드를 읽을 수 없습니다. 팔레트 위에서 Ctrl+V로 붙여넣어 보세요'));
    }
  };

  // Ctrl+V while the pointer is over the palette editor (same hover workflow as the other panels)
  const hover = useRef(false);
  const take = useRef(takeClipboard);
  take.current = takeClipboard;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const typing = el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['color', 'checkbox', 'range', 'button'].includes((el as HTMLInputElement).type)) || el.isContentEditable);
      if (!hover.current || typing || !e.clipboardData) return;
      const file = [...e.clipboardData.items].find((i) => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
      e.preventDefault();
      take.current(file ? { image: file } : { text: e.clipboardData.getData('text/plain') });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);
  const [dropping, setDropping] = useState(false);

  return (
    <div
      className={'palette-editor' + (dropping ? ' dropping' : '')}
      onPointerEnter={() => (hover.current = true)}
      onPointerLeave={() => (hover.current = false)}
      onDragOver={(e) => {
        if ([...e.dataTransfer.items].some((i) => i.kind === 'file' && i.type.startsWith('image/'))) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
        setDropping(false);
        if (f) {
          e.preventDefault();
          extract(f);
        }
      }}
    >
      <div className="swatches">
        {colors.map((c, i) => (
          <label key={i} className="swatch big" style={{ background: c }} title={c + (name === 'custom' ? t(' (클릭: 변경, 우클릭: 삭제)') : t(' (클릭하면 custom으로 복사 후 편집)'))}
            onContextMenu={(e) => { e.preventDefault(); const l = colors.slice(); l.splice(i, 1); setCustom(l); }}>
            <input type="color" value={c} onChange={(e) => { const l = colors.slice(); l[i] = e.target.value; setCustom(l); }} />
          </label>
        ))}
        {colors.length < 64 && (
          <button className="swatch big add" title={t('색 추가')} onClick={() => setCustom([...colors, '#808080'])}><Icon name="plus" size={12} /></button>
        )}
      </div>
      <div className="btn-row">
        <button className="btn small" onClick={() => fileRef.current?.click()}><Icon name="upload" size={12} /> {t('.hex 가져오기')}</button>
        <button className="btn small" onClick={() => imgRef.current?.click()}><Icon name="image" size={12} /> {t('이미지에서 추출')}</button>
        <button className="btn small" title={t('클립보드의 이미지에서 색 추출, 또는 색 코드 붙여넣기 (팔레트 위에서 Ctrl+V)')} onClick={pasteButton}><Icon name="clipboard-paste" size={12} /> {t('붙여넣기')}</button>
        <input className="tiny-num" type="number" min={2} max={64} value={extractN} onChange={(e) => setExtractN(Number(e.target.value) || 16)} title={t('추출할 색 수')} />
        <button className="btn small" onClick={() => { navigator.clipboard.writeText(colors.map((c) => c.slice(1)).join('\n')); toast(t('.hex 형식으로 복사됨')); }}><Icon name="copy" size={12} /> {t('복사')}</button>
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
