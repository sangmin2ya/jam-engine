import { startGitPolling } from './git';
import { t } from './i18n';
import { createRoot } from 'react-dom/client';
import 'dockview-react/dist/styles/dockview.css';
import './styles.css';
import { App } from './App';
import { installConnection } from './connection';
import { installShortcuts } from './shortcuts';
import { api } from './api';
import { openDoc, refreshFiles } from './actions';
import { getState, isAnyDirty, log, setState, toast } from './store';

installConnection();
installShortcuts();

async function boot() {
  try {
    const info = await api.info();
    setState({ projectName: info.name });
    document.title = `${info.name} · jam editor`;
    const files = await refreshFiles();
    const pipeline = await api.readJson('src/data/pipeline.json').catch(() => ({ passes: [] }));
    setState({ pipeline, savedPipeline: JSON.stringify(pipeline) });
    const overrides = await api.readJson('src/data/overrides.json').catch(() => ({}));
    setState({ overrides });
    if (getState().projectKind === 'engine') {
      const last = localStorage.getItem('jam-editor:lastScene');
      const scenes = files.filter((f) => f.kind === 'scene').map((f) => f.path);
      const target = last && scenes.includes(last) ? last : scenes.find((p) => p.endsWith('main.scene.json')) ?? scenes[0];
      if (target) await openDoc(target, 'scene');
    }
  } catch (e: any) {
    log('error', 'editor boot failed: ' + e.message);
  }
}

createRoot(document.getElementById('root')!).render(<App />);
boot();
startGitPolling();
{
  const switched = sessionStorage.getItem('jam.git.switched');
  if (switched) {
    sessionStorage.removeItem('jam.git.switched');
    setTimeout(() => toast(t("'{name}' 브랜치로 전환됨", { name: switched })), 300);
  }
}

window.addEventListener('beforeunload', (e) => {
  if (isAnyDirty() && !(window as any).__jamSkipUnloadGuard) {
    e.preventDefault();
    e.returnValue = '';
  }
});
