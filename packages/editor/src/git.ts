// Git state for the status bar, FileSystem colours and the Git panel.
// Polled from the dev server while the editor tab is visible, and refreshed right after saves/commits.
import { useSyncExternalStore } from 'react';
import { api, type GitCommit, type GitStatus } from './api';

interface GitState {
  status: GitStatus | null; // null until the first answer
  log: GitCommit[];
}

let state: GitState = { status: null, log: [] };
const subs = new Set<() => void>();
let statusJson = '';
let logJson = '';

function emit(next: Partial<GitState>) {
  state = { ...state, ...next };
  subs.forEach((f) => f());
}

export async function refreshGit(withLog = false) {
  try {
    const status = await api.gitStatus();
    const j = JSON.stringify(status);
    if (j !== statusJson) {
      statusJson = j;
      emit({ status });
      withLog = true; // a commit or checkout from the terminal changes the log too
    }
    if (withLog && status.repo) {
      const log = await api.gitLog(30);
      const lj = JSON.stringify(log);
      if (lj !== logJson) {
        logJson = lj;
        emit({ log });
      }
    }
  } catch {
    // dev server restarting: keep the last state
  }
}

let timer: ReturnType<typeof setInterval> | undefined;
export function startGitPolling() {
  if (timer) return;
  refreshGit(true);
  timer = setInterval(() => document.visibilityState === 'visible' && refreshGit(), 3000);
  window.addEventListener('focus', () => refreshGit());
}

export function useGit<T>(select: (s: GitState) => T): T {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => select(state),
  );
}

export const getGit = () => state;
