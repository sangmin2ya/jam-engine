// Interactive launcher behind JamEngine.bat: recent projects, new project, connect, sample, update.
// usage: node scripts/launcher.mjs [projectDir]   (a folder dropped on the .bat opens it directly)
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { execSync, spawn } from 'node:child_process';
import { engineRoot, enginePath, linkState, connectProject } from './connect-project.mjs';

const LIST = path.join(engineRoot, 'projects.local.json');
const SAMPLE = path.join(engineRoot, 'examples', 'sandbox');
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q) => (await rl.question(q)).trim().replace(/^"|"$/g, '');
const run = (cmd, cwd = engineRoot) => execSync(cmd, { cwd, stdio: 'inherit' });

// ---- project list (local to this machine, not committed)
const load = () => {
  try { return JSON.parse(fs.readFileSync(LIST, 'utf8')); } catch { return []; }
};
const save = (list) => fs.writeFileSync(LIST, JSON.stringify(list, null, 2) + '\n');
const remember = (dir) => {
  const list = load().filter((p) => path.resolve(p.path) !== path.resolve(dir));
  list.unshift({ name: path.basename(dir), path: path.resolve(dir), lastOpened: new Date().toISOString() });
  save(list);
};

// ---- editor build freshness: rebuild when any editor source is newer than dist
function newestMtime(dir) {
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newestMtime(p) : fs.statSync(p).mtimeMs);
  }
  return t;
}
function ensureEngineReady() {
  if (!fs.existsSync(path.join(engineRoot, 'node_modules'))) {
    console.log('\n엔진 패키지 설치 중...');
    run('npm install');
  }
  const editor = path.join(engineRoot, 'packages', 'editor');
  const dist = path.join(editor, 'dist', 'index.html');
  if (!fs.existsSync(dist) || newestMtime(editor) > fs.statSync(dist).mtimeMs) {
    console.log('\n에디터 빌드 중...');
    run('npm run build:editor');
  }
}

// ---- open a project in the editor (vite picks a free port; --open goes to the editor)
async function openProject(dir) {
  dir = path.resolve(dir);
  const state = linkState(dir);
  if (state !== 'ok') {
    if (state === 'broken') console.log('\n엔진 연결이 끊겨 있어 다시 연결합니다 (엔진 폴더를 옮겼거나 설치가 안 됨).');
    connectProject(dir);
  }
  remember(dir);
  rl.close();
  console.log(`\n${path.basename(dir)} 를 에디터로 엽니다. 끄려면 Ctrl+C 또는 창 닫기.\n`);
  const child = spawn('npx vite --open /__editor/', { cwd: dir, stdio: 'inherit', shell: true });
  await new Promise((r) => child.on('exit', r));
}

// ---- new project from templates/basic rules + a minimal scene
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
function createProject(dir) {
  const name = path.basename(dir);
  write(path.join(dir, 'package.json'), JSON.stringify({
    name: name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'jam-game',
    private: true,
    type: 'module',
    scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
    dependencies: { '@jam/runtime': enginePath(dir, 'packages/runtime'), three: '^0.187.0' },
    devDependencies: { '@jam/vite-plugin': enginePath(dir, 'packages/vite-plugin'), '@types/three': '^0.187.0', vite: '^8.0.0' },
  }, null, 2) + '\n');
  write(path.join(dir, 'vite.config.js'),
    "import { defineConfig } from 'vite';\nimport jam from '@jam/vite-plugin';\n\nexport default defineConfig({ plugins: [jam()] });\n");
  write(path.join(dir, 'index.html'), `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>${name}</title>
    <style>
      html, body { margin: 0; height: 100%; overflow: hidden; background: #000; }
      #app { position: absolute; inset: 0; }
    </style>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
`);
  write(path.join(dir, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', lib: ['ES2022', 'DOM', 'DOM.Iterable'],
      strict: true, skipLibCheck: true, noEmit: true, resolveJsonModule: true, allowImportingTsExtensions: true,
      types: ['vite/client'],
    },
    include: ['src'],
  }, null, 2) + '\n');
  write(path.join(dir, 'src', 'main.ts'), `import { createGame } from '@jam/runtime';

// 배치·카메라·수치는 에디터(/__editor/)에서 조정하고, 코드는 로직만 작성함.
// 로직은 src/components/*.ts 에 Component 를 상속해 export 하면 에디터에 자동 등록됨.
await createGame({ scene: 'main', container: document.getElementById('app')! });
`);
  write(path.join(dir, 'src', 'scenes', 'main.scene.json'), JSON.stringify({
    version: 1,
    settings: { background: '#2b3a55', ambient: { color: '#b8c4ff', intensity: 0.6 }, shadows: true, toneMapping: 'none' },
    nodes: [
      { id: 'n_cam', name: 'MainCamera', type: 'camera', tags: ['main'], position: [0, 6, 8], rotation: [-35, 0, 0], props: { projection: 'perspective', fov: 45 } },
      { id: 'n_sun', name: 'Sun', type: 'light', position: [4, 10, 4], rotation: [-55, 35, 0], props: { kind: 'directional', intensity: 2.4, color: '#fff1d6', shadowSize: 18 } },
      { id: 'n_ground', name: 'Ground', type: 'primitive', scale: [20, 1, 20], props: { shape: 'plane', color: '#5f9e4f', castShadow: false } },
      { id: 'n_box', name: 'Box', type: 'primitive', position: [0, 0.5, 0], props: { shape: 'box', color: '#e0a040' } },
    ],
  }, null, 2) + '\n');
  write(path.join(dir, '.gitignore'), 'node_modules/\ndist/\n.vite/\n');
  fs.copyFileSync(path.join(engineRoot, 'templates', 'basic', 'CLAUDE.md'), path.join(dir, 'CLAUDE.md'));
  console.log('\n패키지 설치 중...');
  run('npm install', dir);
}

// ---- update the engine itself
function updateEngine() {
  if (!fs.existsSync(path.join(engineRoot, '.git'))) throw new Error('git 으로 받은 폴더가 아니라 업데이트할 수 없습니다.');
  console.log('\n최신 버전 받는 중...');
  run('git pull --ff-only');
  run('npm install');
  run('npm run build:editor');
  console.log('\n업데이트 완료.');
}

// ---- menu
async function menu() {
  for (;;) {
    const list = load();
    console.log('\n==============================');
    console.log('  JAM ENGINE');
    console.log('==============================');
    if (list.length) {
      console.log(' 최근 프로젝트');
      list.forEach((p, i) => {
        const missing = fs.existsSync(p.path) ? '' : '  (폴더 없음)';
        console.log(`  [${i + 1}] ${p.name.padEnd(24)} ${p.path}${missing}`);
      });
      console.log('');
    }
    console.log('  [N] 새 프로젝트 만들기');
    console.log('  [C] 기존 three.js 프로젝트 연결');
    console.log('  [S] 샘플 열기');
    console.log('  [U] 엔진 업데이트');
    if (list.length) console.log('  [D] 목록에서 빼기 (파일은 지우지 않음)');
    console.log('  [Q] 종료');
    const pick = (await ask('\n선택: ')).toUpperCase();

    try {
      if (/^\d+$/.test(pick) && list[+pick - 1]) {
        const p = list[+pick - 1];
        if (!fs.existsSync(p.path)) { console.log('폴더가 없습니다. [D] 로 목록에서 빼세요.'); continue; }
        return openProject(p.path);
      }
      if (pick === 'N') {
        const name = await ask('프로젝트 이름: ');
        if (!name) continue;
        const parentDefault = path.dirname(engineRoot);
        const parent = (await ask(`만들 위치 (엔터 = ${parentDefault}): `)) || parentDefault;
        const dir = path.join(path.resolve(parent), name);
        if (fs.existsSync(dir) && fs.readdirSync(dir).length) { console.log(`${dir} 가 이미 있고 비어 있지 않습니다.`); continue; }
        createProject(dir);
        return openProject(dir);
      }
      if (pick === 'C') {
        const dir = await ask('프로젝트 폴더 경로 (탐색기에서 폴더를 끌어다 놓아도 됨): ');
        if (!dir) continue;
        return openProject(dir);
      }
      if (pick === 'S') {
        rl.close();
        console.log('\n샘플을 에디터로 엽니다. 끄려면 Ctrl+C 또는 창 닫기.\n');
        const child = spawn('npx vite --open /__editor/', { cwd: SAMPLE, stdio: 'inherit', shell: true });
        return new Promise((r) => child.on('exit', r));
      }
      if (pick === 'U') { updateEngine(); continue; }
      if (pick === 'D' && list.length) {
        const n = await ask('뺄 번호: ');
        if (list[+n - 1]) { list.splice(+n - 1, 1); save(list); }
        continue;
      }
      if (pick === 'Q' || pick === '') { rl.close(); return; }
    } catch (e) {
      console.log('\n[실패] ' + e.message);
    }
  }
}

try {
  ensureEngineReady();
  const dropped = process.argv[2];
  if (dropped) await openProject(dropped);
  else await menu();
} catch (e) {
  console.error('\n[실패] ' + e.message);
  rl.close();
  process.exit(1);
}
