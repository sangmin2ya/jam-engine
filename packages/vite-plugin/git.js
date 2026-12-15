// Git helpers for the editor's Git panel. Runs the git CLI in the project folder (no shell).
// All paths in and out are project-relative with '/' separators, so they match the FileSystem panel
// even when the project is a sub-folder of a larger repository (a monorepo).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function git(cwd, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) {
        const e = new Error((stderr || err.message).trim());
        e.code = err.code;
        return reject(e);
      }
      resolve(stdout);
    });
    if (input !== undefined) {
      child.stdin.write(input);
      child.stdin.end();
    }
  });
}

const toPosix = (p) => p.split(path.sep).join('/');
// compare real long paths: on Windows the temp/project path may arrive as an 8.3 short name (ADMINI~1)
const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

/** repository top folder, or null if the project is not inside a git repository (or git is missing) */
export async function gitTop(root) {
  try {
    return real((await git(root, ['rev-parse', '--show-toplevel'])).trim());
  } catch {
    return null;
  }
}

function statusOf(xy) {
  if (xy === '??') return 'untracked';
  if (xy.includes('U') || xy === 'AA' || xy === 'DD') return 'conflict';
  if (xy[0] === 'R' || xy[1] === 'R') return 'renamed';
  if (xy[0] === 'A') return 'added';
  if (xy[0] === 'D' || xy[1] === 'D') return 'deleted';
  return 'modified';
}

/**
 * { repo: false } when not a repository, otherwise
 * { repo: true, branch, upstream, ahead, behind, files: [{ path, status, staged, from? }] }
 */
export async function gitStatus(root) {
  const top = await gitTop(root);
  if (!top) return { repo: false };
  const out = await git(root, ['status', '--porcelain=v1', '-b', '-z', '--untracked-files=all', '--', '.']);
  const parts = out.split('\0');
  const head = parts.shift() ?? '';
  let branch = null, upstream = null, ahead = 0, behind = 0;
  const m = head.match(/^## (?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/);
  if (m) {
    branch = m[1] === 'HEAD (no branch)' ? null : m[1];
    upstream = m[2] ?? null;
    ahead = Number(m[3]?.match(/ahead (\d+)/)?.[1] ?? 0);
    behind = Number(m[3]?.match(/behind (\d+)/)?.[1] ?? 0);
  }
  const base = real(root);
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    const rel = (p) => toPosix(path.relative(base, path.join(top, p)));
    const file = { path: rel(entry.slice(3)), status: statusOf(xy), staged: xy[0] !== ' ' && xy[0] !== '?' };
    if (xy[0] === 'R' || xy[0] === 'C') file.from = rel(parts[++i]); // -z puts the old name in the next field
    if (!file.path.startsWith('..')) files.push(file);
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { repo: true, branch, upstream, ahead, behind, files };
}

/** recent commits of the current branch: [{ hash, short, author, time (unix s), subject, body }] */
export async function gitLog(root, limit = 30) {
  try {
    const out = await git(root, ['log', `-n${Math.max(1, Math.min(200, limit | 0))}`, '--format=%H%x1f%h%x1f%an%x1f%at%x1f%s%x1f%b%x1e']);
    return out
      .split('\x1e')
      .map((r) => r.replace(/^\n/, ''))
      .filter(Boolean)
      .map((r) => {
        const [hash, short, author, time, subject, body] = r.split('\x1f');
        return { hash, short, author, time: Number(time), subject, body: (body ?? '').trim() };
      });
  } catch {
    return []; // no commits yet
  }
}

/** paths the editor sends back must be changed files of this project (no arbitrary pathspecs) */
async function checkPaths(root, files) {
  if (!Array.isArray(files) || !files.length) throw new Error('no files selected');
  const st = await gitStatus(root);
  if (!st.repo) throw new Error('not a git repository');
  const changed = new Map(st.files.map((f) => [f.path, f]));
  for (const f of files) if (typeof f !== 'string' || !changed.has(f)) throw new Error(`not a changed file: ${f}`);
  return files.map((f) => changed.get(f));
}

/** commit exactly the given files (other staged changes are left alone) */
export async function gitCommit(root, message, files) {
  if (typeof message !== 'string' || !message.trim()) throw new Error('empty commit message');
  const list = await checkPaths(root, files);
  // a rename needs both names in the pathspec
  const paths = [...new Set(list.flatMap((f) => (f.from ? [f.path, f.from] : [f.path])))];
  await git(root, ['add', '-A', '--', ...paths]);
  await git(root, ['commit', '-F', '-', '--', ...paths], message.replace(/\r\n/g, '\n'));
  return (await git(root, ['rev-parse', '--short', 'HEAD'])).trim();
}

/** throw away local changes of tracked files (modified / deleted). New files are never deleted here. */
export async function gitDiscard(root, files) {
  const list = await checkPaths(root, files);
  const bad = list.find((f) => f.status !== 'modified' && f.status !== 'deleted');
  if (bad) throw new Error(`only modified or deleted files can be discarded: ${bad.path}`);
  await git(root, ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...list.map((f) => f.path)]);
}
