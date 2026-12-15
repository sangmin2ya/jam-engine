import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore plain JS module
import { gitStatus, gitLog, gitCommit, gitDiscard, gitShow, gitBranches, gitSwitch } from '../packages/vite-plugin/git.js';
import { layoutGraph } from '../packages/editor/src/gitGraph';

// a repository whose project lives in a sub-folder (like examples/sandbox inside the monorepo)
let top: string;
let root: string;
const run = (...args: string[]) => execFileSync('git', args, { cwd: top, encoding: 'utf8' });
const write = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};

beforeEach(() => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-git-'));
  root = path.join(top, 'game');
  run('init', '-q', '-b', 'main');
  run('config', 'user.name', 'test');
  run('config', 'user.email', 'test@example.com');
  run('config', 'core.autocrlf', 'false');
  write('src/scenes/main.scene.json', '{"version":2}\n');
  write('src/main.ts', 'console.log(1);\n');
  fs.writeFileSync(path.join(top, 'outside.txt'), 'x');
  run('add', '-A');
  run('commit', '-q', '-m', 'init');
});
afterEach(() => fs.rmSync(top, { recursive: true, force: true }));

describe('git panel helpers', () => {
  it('reports branch and project-relative changed files only', async () => {
    write('src/main.ts', 'console.log(2);\n');
    write('src/new.ts', 'x');
    fs.writeFileSync(path.join(top, 'outside.txt'), 'changed'); // outside the project: not listed
    const st = await gitStatus(root);
    expect(st.repo).toBe(true);
    expect(st.branch).toBe('main');
    expect(st.files).toEqual([
      { path: 'src/main.ts', status: 'modified', staged: false },
      { path: 'src/new.ts', status: 'untracked', staged: false },
    ]);
  });

  it('commits only the selected files and shows the commit in the log', async () => {
    write('src/main.ts', 'console.log(2);\n');
    write('src/scenes/main.scene.json', '{"version":2,"nodes":[]}\n');
    const hash = await gitCommit(root, 'feat: 씬 수정\n\n- 노드 추가', ['src/scenes/main.scene.json']);
    expect(hash).toMatch(/^[0-9a-f]{7,}$/);
    const st = await gitStatus(root);
    expect(st.files.map((f: any) => f.path)).toEqual(['src/main.ts']); // left uncommitted
    const log = await gitLog(root, 5);
    expect(log[0].subject).toBe('feat: 씬 수정');
    expect(log[0].body).toBe('- 노드 추가');
    expect(log[1].subject).toBe('init');
  });

  it('commits new and deleted files', async () => {
    write('src/new.ts', 'x');
    fs.rmSync(path.join(root, 'src/main.ts'));
    await gitCommit(root, 'chore: 정리', ['src/new.ts', 'src/main.ts']);
    expect((await gitStatus(root)).files).toEqual([]);
  });

  it('rejects paths that are not changed files of the project', async () => {
    write('src/main.ts', 'console.log(2);\n');
    await expect(gitCommit(root, 'x', ['../outside.txt'])).rejects.toThrow(/not a changed file/);
    await expect(gitCommit(root, 'x', ['src/scenes/main.scene.json'])).rejects.toThrow(/not a changed file/);
    await expect(gitCommit(root, '  ', ['src/main.ts'])).rejects.toThrow(/empty/);
  });

  it('discards modified files but never deletes new ones', async () => {
    write('src/main.ts', 'console.log(2);\n');
    write('src/new.ts', 'x');
    await gitDiscard(root, ['src/main.ts']);
    expect(fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8')).toBe('console.log(1);\n');
    await expect(gitDiscard(root, ['src/new.ts'])).rejects.toThrow(/only modified or deleted/);
    expect(fs.existsSync(path.join(root, 'src/new.ts'))).toBe(true);
  });

  it('says so when the project is not a repository', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-nogit-'));
    try {
      expect(await gitStatus(plain)).toEqual({ repo: false });
      expect(await gitLog(plain)).toEqual([]);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  });

  it('lists every branch with parents and refs, and shows a commit in full', async () => {
    run('checkout', '-q', '-b', 'feature');
    write('src/main.ts', 'console.log(3);\n');
    await gitCommit(root, 'feat: 기능\n\n- 첫째 줄\n- 둘째 줄', ['src/main.ts']);
    run('checkout', '-q', 'main');
    run('tag', 'v1');
    write('src/new.ts', 'x');
    await gitCommit(root, 'chore: 메인', ['src/new.ts']);
    run('merge', '-q', '--no-ff', '-m', 'merge feature', 'feature');

    const mine = await gitLog(root, 50);
    const all = await gitLog(root, 50, true);
    expect(all.length).toBe(4); // init, feature, main, merge
    expect(mine.length).toBe(4); // feature is merged, so HEAD reaches it too
    const merge = all[0];
    expect(merge.parents.length).toBe(2);
    expect(merge.refs).toEqual([{ name: 'main', kind: 'head' }]);
    expect(all.find((c: any) => c.subject === 'feat: 기능').refs).toEqual([{ name: 'feature', kind: 'branch' }]);
    expect(all.find((c: any) => c.subject === 'init').refs).toEqual([{ name: 'v1', kind: 'tag' }]);

    const feat = all.find((c: any) => c.subject === 'feat: 기능');
    const show = await gitShow(root, feat.short);
    expect(show.message).toBe('feat: 기능\n\n- 첫째 줄\n- 둘째 줄');
    expect(show.files).toEqual([{ path: 'src/main.ts', outside: false, status: 'M', from: undefined }]);
    await expect(gitShow(root, 'HEAD; rm -rf /')).rejects.toThrow(/bad commit/);

    // a branch that is not merged only shows up with all
    run('checkout', '-q', '-b', 'side');
    write('src/side.ts', 'x');
    await gitCommit(root, 'side', ['src/side.ts']);
    run('checkout', '-q', 'main');
    expect((await gitLog(root, 50)).some((c: any) => c.subject === 'side')).toBe(false);
    expect((await gitLog(root, 50, true)).some((c: any) => c.subject === 'side')).toBe(true);
  });
});

describe('branch switching', () => {
  it('lists, creates and switches branches, keeps changes and refuses bad names', async () => {
    expect(await gitSwitch(root, 'feat/x', true)).toBe('feat/x');
    expect((await gitStatus(root)).branch).toBe('feat/x');
    await expect(gitSwitch(root, 'feat/x', true)).rejects.toThrow(/already exists/);
    await expect(gitSwitch(root, 'bad name..', true)).rejects.toThrow();
    await expect(gitSwitch(root, '--orphan', true)).rejects.toThrow(/bad branch/);
    await expect(gitSwitch(root, 'nope')).rejects.toThrow(/no such branch/);

    write('src/main.ts', 'console.log(9);\n'); // uncommitted change carried over
    expect(await gitSwitch(root, 'main')).toBe('main');
    expect(fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8')).toBe('console.log(9);\n');
    const br = await gitBranches(root);
    expect(br.current).toBe('main');
    expect(br.local.map((b: any) => b.name).sort()).toEqual(['feat/x', 'main']);
  });

  it('creates a local tracking branch for a remote branch', async () => {
    const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-remote-'));
    try {
      execFileSync('git', ['init', '-q', '--bare', remote]);
      run('remote', 'add', 'origin', remote);
      run('push', '-q', 'origin', 'main:shared');
      run('fetch', '-q', 'origin');
      expect((await gitBranches(root)).remote.map((b: any) => b.name)).toEqual(['origin/shared']);
      expect(await gitSwitch(root, 'origin/shared')).toBe('shared');
      expect((await gitBranches(root)).local.find((b: any) => b.name === 'shared').upstream).toBe('origin/shared');
    } finally {
      fs.rmSync(remote, { recursive: true, force: true });
    }
  });
});

describe('commit graph layout', () => {
  it('keeps a straight line for linear history', () => {
    const { rows, width } = layoutGraph([{ hash: 'c', parents: ['b'] }, { hash: 'b', parents: ['a'] }, { hash: 'a', parents: [] }]);
    expect(width).toBe(1);
    expect(rows.map((r) => r.col)).toEqual([0, 0, 0]);
    expect(rows[2].out).toEqual([]);
  });

  it('opens a lane for a merge and closes it at the fork point', () => {
    // m merges f into b; f and b both come from a
    const { rows, width } = layoutGraph([
      { hash: 'm', parents: ['b', 'f'] },
      { hash: 'f', parents: ['a'] },
      { hash: 'b', parents: ['a'] },
      { hash: 'a', parents: [] },
    ]);
    expect(width).toBe(2);
    expect(rows[0]).toMatchObject({ col: 0, out: [0, 1] });
    expect(rows[1]).toMatchObject({ col: 1, through: [0], out: [1] });
    expect(rows[2]).toMatchObject({ col: 0, through: [1], out: [1] }); // joins the lane already waiting for a
    expect(rows[3]).toMatchObject({ col: 1, into: [1] });
  });

  it('gives separate branch tips their own lanes', () => {
    const { rows } = layoutGraph([{ hash: 'x', parents: ['a'] }, { hash: 'y', parents: ['a'] }, { hash: 'a', parents: [] }]);
    expect(rows.map((r) => r.col)).toEqual([0, 1, 0]);
    expect(rows[2].into).toEqual([0]);
  });
});
