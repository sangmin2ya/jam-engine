import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore plain JS module
import { gitStatus, gitLog, gitCommit, gitDiscard } from '../packages/vite-plugin/git.js';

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
});
