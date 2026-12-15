// Git state for the status bar, FileSystem colours, the Git panel and the History graph.
// Polled from the dev server while the editor tab is visible, and refreshed right after saves/commits.
import { useSyncExternalStore } from 'react';
import { api, type GitBranches, type GitCommit, type GitStatus } from './api';

interface GitState {
  status: GitStatus | null; // null until the first answer
  log: GitCommit[];
  branches: GitBranches;
  /** history shows every branch (true) or only what the current branch reaches */
  allBranches: boolean;
  limit: number;
}

const ALL_KEY = 'jam.git.allBranches';
let state: GitState = {
  status: null,
  log: [],
  branches: { current: null, local: [], remote: [] },
  allBranches: typeof localStorage === 'undefined' || localStorage.getItem(ALL_KEY) !== '0',
  limit: 150,
};
const subs = new Set<() => void>();
let statusJson = '';
let logJson = '';
let refsJson = '';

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
    if (!status.repo) return;
    const branches = await api.gitBranches();
    const bj = JSON.stringify(branches);
    if (bj !== refsJson) {
      refsJson = bj;
      emit({ branches });
      withLog = true; // a new branch, fetch or push moves refs without changing the status
    }
    if (withLog) {
      const log = await api.gitLog(state.limit, state.allBranches);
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

export function setAllBranches(all: boolean) {
  localStorage.setItem(ALL_KEY, all ? '1' : '0');
  emit({ allBranches: all });
  refreshGit(true);
}

export function loadMoreHistory() {
  emit({ limit: state.limit + 150 });
  refreshGit(true);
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
