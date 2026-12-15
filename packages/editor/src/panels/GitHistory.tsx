import { Fragment, useMemo, useState } from 'react';
import { api, type GitCommit, type GitCommitDetail } from '../api';
import { loadMoreHistory, refreshGit, setAllBranches, useGit } from '../git';
import { layoutGraph, type GraphRow } from '../gitGraph';
import { openScene } from '../actions';
import { toast } from '../store';
import { Icon } from '../ui/Icon';
import { useMenu } from '../ui/fields';
import { t } from '../i18n';
import { ago, switchBranch } from './GitPanel';

const LANE = 14;
const ROW = 40;
const PAD = 9;
const COLORS = ['#699ce8', '#e0a33a', '#5cd67a', '#c79bff', '#ff7a8a', '#5cc8ff', '#ffd866', '#ff9fd0'];
const laneX = (i: number) => PAD + i * LANE;
const color = (i: number) => COLORS[i % COLORS.length];
const curve = (x1: number, y1: number, x2: number, y2: number) => (x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`);

function GraphCell({ row, width, head, merge }: { row: GraphRow; width: number; head: boolean; merge: boolean }) {
  const w = PAD * 2 + (width - 1) * LANE;
  const mid = ROW / 2;
  const cx = laneX(row.col);
  return (
    <svg className="gh-graph" width={w} height={ROW}>
      {row.through.map((i) => <path key={'t' + i} d={curve(laneX(i), 0, laneX(i), ROW)} stroke={color(i)} />)}
      {row.into.map((i) => <path key={'i' + i} d={curve(laneX(i), 0, cx, mid)} stroke={color(i)} />)}
      {row.out.map((i) => <path key={'o' + i} d={curve(cx, mid, laneX(i), ROW)} stroke={color(i)} />)}
      {head && <circle cx={cx} cy={mid} r={7} fill="none" stroke={color(row.col)} strokeWidth={1.5} />}
      <circle cx={cx} cy={mid} r={merge ? 3.5 : 4.5} fill={merge ? 'var(--bg1)' : color(row.col)} stroke={color(row.col)} strokeWidth={2} />
    </svg>
  );
}

/** vertical lines continuing under an expanded row */
function GraphFiller({ lanes, width }: { lanes: number[]; width: number }) {
  return (
    <svg className="gh-filler" width={PAD * 2 + (width - 1) * LANE} height="100%" preserveAspectRatio="none">
      {lanes.map((i) => <line key={i} x1={laneX(i)} x2={laneX(i)} y1="0" y2="100%" stroke={color(i)} />)}
    </svg>
  );
}

function RefChips({ c }: { c: GitCommit }) {
  return (
    <>
      {c.refs.map((r) => (
        <span key={r.kind + r.name} className={'gh-ref ' + r.kind} title={r.kind === 'head' ? t('현재 브랜치') : r.kind === 'remote' ? t('원격 브랜치') : r.kind === 'tag' ? t('태그') : t('브랜치')}>
          {r.kind === 'tag' ? <Icon name="tag" size={10} /> : r.kind === 'remote' ? <Icon name="cloud" size={10} /> : <Icon name="git-branch" size={10} />}
          {r.name}
        </span>
      ))}
    </>
  );
}

const FILE_COLOR: Record<string, string> = { M: '#e8c46a', A: '#5cd67a', D: '#ff6b6b', R: '#5cc8ff', C: '#5cc8ff' };

function Detail({ c, d }: { c: GitCommit; d: GitCommitDetail | 'loading' | { error: string } | undefined }) {
  if (!d || d === 'loading') return <div className="gh-detail"><div className="git-empty">{t('불러오는 중…')}</div></div>;
  if ('error' in d) return <div className="gh-detail"><div className="git-empty">{d.error}</div></div>;
  return (
    <div className="gh-detail" onClick={(e) => e.stopPropagation()}>
      <pre className="gh-message">{d.message}</pre>
      <div className="gh-facts">
        <span>{t('커밋')}</span>
        <code>
          {d.hash}
          <button className="icon-btn tiny" title={t('복사')} onClick={() => (navigator.clipboard.writeText(d.hash), toast(t('복사됨')))}><Icon name="copy" size={11} /></button>
        </code>
        <span>{t('작성자')}</span>
        <span>{d.author} &lt;{d.email}&gt;</span>
        <span>{t('날짜')}</span>
        <span>{new Date(d.time * 1000).toLocaleString()}</span>
        {d.parents.length > 0 && (
          <>
            <span>{t('부모')}</span>
            <code>{d.parents.map((p) => p.slice(0, 7)).join(', ')}</code>
          </>
        )}
      </div>
      <div className="gh-files-title">{t('변경 파일 {n}개', { n: d.files.length })}</div>
      <div className="gh-files">
        {d.files.map((f) => {
          const scene = !f.outside && f.status !== 'D' && /\.(scene|prefab)\.json$/.test(f.path);
          return (
            <div key={f.status + f.path} className={'gh-file' + (f.outside ? ' outside' : '')} title={f.outside ? t('프로젝트 밖 파일') : f.path} onDoubleClick={() => scene && openScene(f.path)}>
              <span className="git-letter" style={{ color: FILE_COLOR[f.status] ?? 'var(--text-dim)' }}>{f.status}</span>
              <span className="gh-file-path">{f.from ? `${f.from} → ${f.path}` : f.path}</span>
            </div>
          );
        })}
      </div>
      {c.parents.length > 1 && <div className="git-empty">{t('병합 커밋: 첫 번째 부모와 비교한 변경입니다')}</div>}
    </div>
  );
}

export function GitHistory() {
  const status = useGit((s) => s.status);
  const log = useGit((s) => s.log);
  const all = useGit((s) => s.allBranches);
  const limit = useGit((s) => s.limit);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [details, setDetails] = useState<Record<string, GitCommitDetail | 'loading' | { error: string }>>({});
  const menu = useMenu();
  const graph = useMemo(() => layoutGraph(log), [log]);

  if (!status) return <div className="panel"><div className="empty-hint">{t('연결 대기 중…')}</div></div>;
  if (!status.repo) return <div className="panel"><div className="empty-hint">{t('이 프로젝트는 git 저장소가 아닙니다. 터미널에서 git init 후 사용할 수 있습니다.')}</div></div>;

  const toggle = (c: GitCommit) => {
    const next = new Set(open);
    if (next.has(c.hash)) next.delete(c.hash);
    else {
      next.add(c.hash);
      if (!details[c.hash]) {
        setDetails((d) => ({ ...d, [c.hash]: 'loading' }));
        api.gitShow(c.hash).then(
          (d) => setDetails((s) => ({ ...s, [c.hash]: d })),
          (e) => setDetails((s) => ({ ...s, [c.hash]: { error: e.message } })),
        );
      }
    }
    setOpen(next);
  };

  const onMenu = (e: React.MouseEvent, c: GitCommit) => {
    e.preventDefault();
    const branches = c.refs.filter((r) => (r.kind === 'branch' || r.kind === 'remote') && r.name !== status.branch);
    menu.open(e, [
      ...branches.map((r) => ({ label: t("'{name}' 브랜치로 전환", { name: r.name }), icon: 'git-branch', onClick: () => switchBranch(r.name) })),
      ...(branches.length ? ['sep' as const] : []),
      { label: open.has(c.hash) ? t('접기') : t('자세히 보기'), icon: 'chevrons-up-down', onClick: () => toggle(c) },
      { label: t('커밋 해시 복사'), icon: 'copy', onClick: () => navigator.clipboard.writeText(c.hash) },
      { label: t('커밋 메시지 복사'), icon: 'clipboard', onClick: () => navigator.clipboard.writeText(c.body ? `${c.subject}\n\n${c.body}` : c.subject) },
    ]);
  };

  return (
    <div className="panel git-history">
      <div className="panel-toolbar">
        <div className="seg">
          <button className={'seg-btn' + (all ? ' active' : '')} onClick={() => setAllBranches(true)}>{t('모든 브랜치')}</button>
          <button className={'seg-btn' + (!all ? ' active' : '')} onClick={() => setAllBranches(false)}>{t('현재 브랜치')}</button>
        </div>
        <span className="grow" />
        <span className="git-ab">{t('{n}개 커밋', { n: log.length })}</span>
        <button className="icon-btn" title={t('모두 접기')} disabled={!open.size} onClick={() => setOpen(new Set())}><Icon name="chevrons-down-up" /></button>
        <button className="icon-btn" title={t('새로고침')} onClick={() => refreshGit(true)}><Icon name="refresh-cw" /></button>
      </div>
      <div className="gh-rows">
        {log.map((c, i) => {
          const row = graph.rows[i];
          const expanded = open.has(c.hash);
          const head = c.refs.some((r) => r.kind === 'head');
          return (
            <Fragment key={c.hash}>
              <div className={'gh-row' + (expanded ? ' open' : '') + (head ? ' head' : '')} onClick={() => toggle(c)} onContextMenu={(e) => onMenu(e, c)}>
                <div className="gh-graph-col">
                  <GraphCell row={row} width={graph.width} head={head} merge={c.parents.length > 1} />
                  {expanded && <GraphFiller lanes={row.after} width={graph.width} />}
                </div>
                <div className="gh-main">
                  <div className="gh-line1">
                    <RefChips c={c} />
                    <span className="gh-subject">{c.subject}</span>
                    {c.body && !expanded && <Icon name="text" size={11} className="gh-more" />}
                  </div>
                  <div className="gh-line2">
                    <code>{c.short}</code> {c.author} · <span title={new Date(c.time * 1000).toLocaleString()}>{ago(c.time)}</span>
                  </div>
                  {expanded && <Detail c={c} d={details[c.hash]} />}
                </div>
              </div>
            </Fragment>
          );
        })}
        {!log.length && <div className="git-empty">{t('아직 커밋이 없습니다')}</div>}
        {log.length >= limit && (
          <button className="btn small gh-more-btn" onClick={() => loadMoreHistory()}>{t('더 보기')}</button>
        )}
      </div>
      {menu.el}
    </div>
  );
}
