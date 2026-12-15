import { useMemo, useState } from 'react';
import { useEditor, setState, getState, toast } from '../store';
import { Icon, FILE_ICONS } from '../ui/Icon';
import { useMenu } from '../ui/fields';
import { newScene, openScene, refreshFiles } from '../actions';
import { GIT_LETTER, useGitFileMap } from './GitPanel';
import { api, type FileEntry } from '../api';
import { t } from '../i18n';

interface TreeNode {
  name: string;
  path: string;
  entry?: FileEntry;
  children: TreeNode[];
}

const HIDDEN = /^(package-lock\.json|tsconfig.*\.json|vite\.config\.[jt]s|\.gitignore)$/;

function buildTree(files: FileEntry[]): TreeNode {
  const root: TreeNode = { name: '', path: '', children: [] };
  const dirs = new Map<string, TreeNode>([['', root]]);
  const sorted = files.slice().sort((a, b) => (a.kind === 'dir' ? 0 : 1) - (b.kind === 'dir' ? 0 : 1) || a.path.localeCompare(b.path));
  for (const f of sorted) {
    const parts = f.path.split('/');
    const name = parts.pop()!;
    const parentPath = parts.join('/');
    const parent = dirs.get(parentPath);
    if (!parent) continue;
    if (!parentPath && f.kind !== 'dir' && HIDDEN.test(name)) continue;
    const node: TreeNode = { name, path: f.path, entry: f, children: [] };
    parent.children.push(node);
    if (f.kind === 'dir') dirs.set(f.path, node);
  }
  return root;
}

export function FileSystem() {
  const files = useEditor((s) => s.files);
  const docPath = useEditor((s) => s.docPath);
  const [open, setOpen] = useState<Record<string, boolean>>({ src: true, 'src/scenes': true, 'src/prefabs': true, public: true, 'public/assets': true, 'public/assets/models': true });
  const [q, setQ] = useState('');
  const menu = useMenu();
  const git = useGitFileMap();
  const tree = useMemo(() => buildTree(files), [files]);

  const activate = async (e: FileEntry) => {
    if (e.kind === 'scene' || e.kind === 'prefab') openScene(e.path);
    else if (e.kind === 'palette') {
      const text = await api.read(e.path);
      navigator.clipboard.writeText(text);
      toast(t('팔레트를 클립보드에 복사함 (Pipeline > Palette > custom 에 붙여넣기)'));
    }
  };

  const onContext = (ev: React.MouseEvent, e?: FileEntry) => {
    ev.preventDefault();
    ev.stopPropagation();
    menu.open(ev, [
      { label: t('새 씬'), icon: 'clapperboard', onClick: () => newScene() },
      { label: t('새로고침'), icon: 'refresh-cw', onClick: () => refreshFiles() },
      ...(e && e.kind !== 'dir'
        ? [
            'sep' as const,
            { label: t('경로 복사'), icon: 'copy', onClick: () => navigator.clipboard.writeText(e.url ?? e.path) },
            {
              label: t('이름 변경'), icon: 'pencil', onClick: async () => {
                const name = prompt(t('새 이름'), e.path.split('/').pop());
                if (!name) return;
                const to = e.path.split('/').slice(0, -1).concat(name).join('/');
                await api.rename(e.path, to);
                refreshFiles();
              },
            },
            {
              label: t('삭제'), icon: 'trash-2', danger: true, onClick: async () => {
                if (!confirm(t('{path} 파일을 삭제할까요? 되돌릴 수 없습니다.', { path: e.path }))) return;
                await api.remove(e.path);
                refreshFiles();
              },
            },
          ]
        : []),
    ]);
  };

  const render = (n: TreeNode, depth: number): React.ReactNode => {
    const e = n.entry!;
    const isDir = e.kind === 'dir';
    const f = q.trim().toLowerCase();
    if (f && !isDir && !n.name.toLowerCase().includes(f)) return null;
    const ic = FILE_ICONS[e.kind] ?? FILE_ICONS.other;
    const expanded = open[n.path] || !!f;
    const draggable = ['model', 'prefab', 'texture'].includes(e.kind);
    return (
      <div key={n.path}>
        <div
          className={'fs-row' + (docPath === n.path ? ' active' : '')}
          style={{ paddingLeft: 6 + depth * 14 }}
          draggable={draggable}
          onDragStart={(ev) => {
            ev.dataTransfer.setData('application/x-jam-asset', JSON.stringify({ path: e.path, kind: e.kind, url: e.url }));
            ev.dataTransfer.effectAllowed = 'copy';
          }}
          onClick={() => isDir && setOpen({ ...open, [n.path]: !expanded })}
          onDoubleClick={() => !isDir && activate(e)}
          onContextMenu={(ev) => onContext(ev, e)}
          title={e.url ? `${e.path}\n${t('씬에서 참조')}: ${e.url}` : e.path}
        >
          {isDir ? <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={12} /> : <span style={{ width: 12 }} />}
          <Icon name={isDir && expanded ? 'folder-open' : ic.icon} size={14} color={ic.color} />
          <span className="fs-name" style={git.files.has(n.path) ? { color: GIT_LETTER[git.files.get(n.path)!].color } : undefined}>{n.name}</span>
          {isDir ? git.dirs.has(n.path) && <span className="fs-git-dot" title={t('변경된 파일 있음')} /> : git.files.has(n.path) && <span className="fs-git" style={{ color: GIT_LETTER[git.files.get(n.path)!].color }}>{GIT_LETTER[git.files.get(n.path)!].letter}</span>}
          {draggable && <Icon name="grip-vertical" size={11} className="fs-grip" />}
        </div>
        {isDir && expanded && n.children.map((c) => render(c, depth + 1))}
      </div>
    );
  };

  return (
    <div className="panel filesystem" onContextMenu={(e) => onContext(e)}>
      <div className="panel-toolbar">
        <div className="search">
          <Icon name="search" size={12} />
          <input placeholder={t('파일 검색')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="icon-btn" title={t('새 씬')} onClick={() => newScene()}><Icon name="file-plus" /></button>
        <button className="icon-btn" title={t('새로고침')} onClick={() => refreshFiles()}><Icon name="refresh-cw" /></button>
      </div>
      <div className="fs-rows">{tree.children.map((c) => render(c, 0))}</div>
      {menu.el}
    </div>
  );
}

export { setState, getState };
