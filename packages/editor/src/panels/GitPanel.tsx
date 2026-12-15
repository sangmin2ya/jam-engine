import { useMemo, useState } from 'react';
import { api, type GitFile, type GitFileStatus } from '../api';
import { getGit, refreshGit, useGit } from '../git';
import { openScene, refreshFiles, saveAll } from '../actions';
import { isAnyDirty, toast } from '../store';
import { Icon } from '../ui/Icon';
import { useMenu } from '../ui/fields';
import { t } from '../i18n';

export const GIT_LETTER: Record<GitFileStatus, { letter: string; color: string; label: string }> = {
  modified: { letter: 'M', color: '#e8c46a', label: t('수정됨') },
  added: { letter: 'A', color: '#5cd67a', label: t('추가됨') },
  untracked: { letter: 'U', color: '#5cd67a', label: t('새 파일') },
  deleted: { letter: 'D', color: '#ff6b6b', label: t('삭제됨') },
  renamed: { letter: 'R', color: '#5cc8ff', label: t('이름 바뀜') },
  conflict: { letter: '!', color: '#ff6b6b', label: t('충돌') },
};

const TEMPLATE_HINT = t('feat: 주 작업') + '\n\n' + t('- 세부작업');

function ago(unix: number) {
  const s = Math.max(0, Date.now() / 1000 - unix);
  if (s < 60) return t('방금');
  if (s < 3600) return t('{n}분 전', { n: Math.floor(s / 60) });
  if (s < 86400) return t('{n}시간 전', { n: Math.floor(s / 3600) });
  if (s < 86400 * 30) return t('{n}일 전', { n: Math.floor(s / 86400) });
  return new Date(unix * 1000).toLocaleDateString();
}

export function GitPanel() {
  const status = useGit((s) => s.status);
  const log = useGit((s) => s.log);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const menu = useMenu();

  const files = status?.repo ? status.files : [];
  const selected = useMemo(() => files.filter((f) => !unchecked.has(f.path)), [files, unchecked]);

  if (!status) return <div className="panel"><div className="empty-hint">{t('연결 대기 중…')}</div></div>;
  if (!status.repo) return <div className="panel"><div className="empty-hint">{t('이 프로젝트는 git 저장소가 아닙니다. 터미널에서 git init 후 사용할 수 있습니다.')}</div></div>;

  const toggle = (p: string) => {
    const next = new Set(unchecked);
    next.has(p) ? next.delete(p) : next.add(p);
    setUnchecked(next);
  };
  const allOn = selected.length === files.length;

  const commit = async () => {
    if (!message.trim() || !selected.length || busy) return;
    if (isAnyDirty()) {
      if (!confirm(t('에디터에 저장하지 않은 변경이 있습니다. 저장한 뒤 커밋할까요?'))) return;
      await saveAll();
      await refreshGit();
    }
    // files may have changed while the dialog was open: commit the ones still listed and still checked
    const cur = getGit().status;
    const paths = cur?.repo ? cur.files.filter((f) => !unchecked.has(f.path)).map((f) => f.path) : [];
    if (!paths.length) return;
    setBusy(true);
    try {
      const { hash } = await api.gitCommit(message, paths);
      toast(t('커밋됨: {hash}', { hash }));
      setMessage('');
      setUnchecked(new Set());
    } catch (e: any) {
      toast(t('커밋 실패: ') + e.message);
    } finally {
      setBusy(false);
      refreshGit(true);
    }
  };

  const discard = async (f: GitFile) => {
    if (!confirm(t("'{path}'의 변경을 버리고 마지막 커밋 상태로 되돌릴까요? 되돌릴 수 없습니다.", { path: f.path }))) return;
    try {
      await api.gitDiscard([f.path]);
      toast(t('변경을 되돌림: {path}', { path: f.path }));
      refreshFiles();
    } catch (e: any) {
      toast(e.message);
    }
    refreshGit();
  };

  const onRowMenu = (e: React.MouseEvent, f: GitFile) => {
    e.preventDefault();
    const openable = /\.(scene|prefab)\.json$/.test(f.path) && f.status !== 'deleted';
    menu.open(e, [
      { label: t('씬 열기'), icon: 'clapperboard', disabled: !openable, onClick: () => openScene(f.path) },
      { label: t('경로 복사'), icon: 'copy', onClick: () => navigator.clipboard.writeText(f.path) },
      'sep',
      { label: t('변경 되돌리기'), icon: 'undo-2', danger: true, disabled: f.status !== 'modified' && f.status !== 'deleted', onClick: () => discard(f) },
    ]);
  };

  return (
    <div className="panel git-panel">
      <div className="panel-toolbar git-head">
        <Icon name="git-branch" size={14} />
        <span className="git-branch" title={status.upstream ? `${status.branch ?? 'HEAD'} → ${status.upstream}` : status.branch ?? ''}>{status.branch ?? t('(분리된 HEAD)')}</span>
        {status.ahead > 0 && <span className="git-ab" title={t('push하지 않은 커밋')}>↑{status.ahead}</span>}
        {status.behind > 0 && <span className="git-ab" title={t('pull하지 않은 커밋')}>↓{status.behind}</span>}
        <span className="grow" />
        <button className="icon-btn" title={t('새로고침')} onClick={() => refreshGit(true)}><Icon name="refresh-cw" /></button>
      </div>

      <div className="git-body">
        <div className="git-section-title">
          <label className="check">
            <input type="checkbox" checked={files.length > 0 && allOn} disabled={!files.length} onChange={() => setUnchecked(allOn ? new Set(files.map((f) => f.path)) : new Set())} />
            <span className="check-box">{files.length > 0 && allOn && <Icon name="check" size={11} />}</span>
          </label>
          {t('변경 사항')} <span className="git-count">{files.length}</span>
        </div>
        {!files.length && <div className="git-empty">{t('변경 사항 없음')}</div>}
        <div className="git-files">
          {files.map((f) => {
            const st = GIT_LETTER[f.status];
            const slash = f.path.lastIndexOf('/');
            return (
              <div key={f.path} className={'git-file' + (unchecked.has(f.path) ? ' off' : '')} onClick={() => toggle(f.path)} onContextMenu={(e) => onRowMenu(e, f)} title={`${f.from ? f.from + ' → ' : ''}${f.path} · ${st.label}`}>
                <label className="check" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={!unchecked.has(f.path)} onChange={() => toggle(f.path)} />
                  <span className="check-box">{!unchecked.has(f.path) && <Icon name="check" size={11} />}</span>
                </label>
                <span className={'git-name' + (f.status === 'deleted' ? ' deleted' : '')}>{f.path.slice(slash + 1)}</span>
                <span className="git-dir">{slash > 0 ? f.path.slice(0, slash) : ''}</span>
                <span className="git-letter" style={{ color: st.color }}>{st.letter}</span>
              </div>
            );
          })}
        </div>

        <div className="git-commit">
          <textarea
            value={message}
            placeholder={TEMPLATE_HINT}
            rows={4}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                commit();
              }
            }}
          />
          <button className="btn primary wide" disabled={busy || !message.trim() || !selected.length} onClick={commit}>
            <Icon name="git-commit-horizontal" size={13} /> {t('커밋 ({n}개 파일)', { n: selected.length })} <span className="git-kbd">Ctrl+Enter</span>
          </button>
        </div>

        <div className="git-section-title">{t('최근 커밋')}</div>
        <div className="git-log">
          {log.map((c) => (
            <div key={c.hash} className="git-commit-row" title={`${c.subject}${c.body ? '\n\n' + c.body : ''}\n\n${c.hash}\n${c.author} · ${new Date(c.time * 1000).toLocaleString()}`}>
              <span className="git-subject">{c.subject}</span>
              <span className="git-meta">
                <code>{c.short}</code> {c.author} · {ago(c.time)}
              </span>
            </div>
          ))}
          {!log.length && <div className="git-empty">{t('아직 커밋이 없습니다')}</div>}
        </div>
      </div>
      {menu.el}
    </div>
  );
}

/** git status per project file (for FileSystem colours) */
export function useGitFileMap() {
  const status = useGit((s) => s.status);
  return useMemo(() => {
    const files = new Map<string, GitFileStatus>();
    const dirs = new Set<string>();
    if (status?.repo)
      for (const f of status.files) {
        files.set(f.path, f.status);
        const parts = f.path.split('/');
        for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
      }
    return { files, dirs };
  }, [status]);
}

