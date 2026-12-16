// Connects an existing Vite + three.js project to this jam-engine checkout.
// usage: node scripts/connect-project.mjs <projectDir>   (also imported by launcher.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** "file:../jam-engine/packages/x" relative to the project dir */
export const enginePath = (projectDir, sub) =>
  'file:' + path.relative(projectDir, path.join(engineRoot, sub)).split(path.sep).join('/');

const readPkg = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));

/** 'ok' | 'broken' (linked, but engine moved or not installed) | 'none' */
export function linkState(dir) {
  if (!fs.existsSync(path.join(dir, 'package.json'))) return 'none';
  const pkg = readPkg(dir);
  if (!{ ...pkg.dependencies, ...pkg.devDependencies }['@jam/vite-plugin']) return 'none';
  return fs.existsSync(path.join(dir, 'node_modules', '@jam', 'vite-plugin', 'package.json')) ? 'ok' : 'broken';
}

export function connectProject(target, log = console.log) {
  target = path.resolve(target);
  const pkgPath = path.join(target, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    throw new Error(`${target} 에 package.json 이 없습니다.\n  HTML 하나로 된 프로젝트라면 먼저 Vite 프로젝트로 바꿔야 합니다.`);
  }
  const pkg = readPkg(target);
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  if (!all.vite) throw new Error('Vite 를 쓰지 않는 프로젝트입니다 (package.json 에 vite 가 없음).');
  if (!all.three) log('[주의] package.json 에 three 가 없습니다.');

  // 1) package.json: link the engine packages by relative file: path
  pkg.dependencies = { ...pkg.dependencies, '@jam/runtime': enginePath(target, 'packages/runtime') };
  pkg.devDependencies = { ...pkg.devDependencies, '@jam/vite-plugin': enginePath(target, 'packages/vite-plugin') };
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  log('[1/3] package.json 에 엔진 경로 추가');

  // 2) vite config: add the jam() plugin
  const cfgName = ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.mts'].find((f) => fs.existsSync(path.join(target, f)));
  if (!cfgName) {
    fs.writeFileSync(path.join(target, 'vite.config.js'),
      "import { defineConfig } from 'vite';\nimport jam from '@jam/vite-plugin';\n\nexport default defineConfig({ plugins: [jam()] });\n");
    log('[2/3] vite.config.js 생성');
  } else {
    const cfgPath = path.join(target, cfgName);
    const src = fs.readFileSync(cfgPath, 'utf8');
    if (src.includes('@jam/vite-plugin')) {
      log(`[2/3] ${cfgName} 는 이미 연결되어 있음`);
    } else {
      let next = null;
      if (/plugins\s*:\s*\[/.test(src)) next = src.replace(/plugins\s*:\s*\[/, (m) => m + 'jam(), ');
      else if (/defineConfig\(\s*\{/.test(src)) next = src.replace(/defineConfig\(\s*\{/, (m) => m + ' plugins: [jam()],');
      else if (/export\s+default\s*\{/.test(src)) next = src.replace(/export\s+default\s*\{/, (m) => m + ' plugins: [jam()],');
      if (next) {
        fs.copyFileSync(cfgPath, cfgPath + '.bak');
        fs.writeFileSync(cfgPath, "import jam from '@jam/vite-plugin';\n" + next);
        log(`[2/3] ${cfgName} 에 jam() 플러그인 추가 (원본은 ${cfgName}.bak)`);
      } else {
        log(`[2/3] ${cfgName} 구조를 자동으로 고치지 못했습니다. 직접 추가하세요:\n  import jam from '@jam/vite-plugin';  그리고  plugins: [jam()]`);
      }
    }
  }

  // 3) install
  log('[3/3] npm install 실행 중...');
  execSync('npm install', { cwd: target, stdio: 'inherit' });

  // attach() is project-specific (variable names differ), so guide instead of editing code
  const srcDir = path.join(target, 'src');
  const usesRuntime = fs.existsSync(srcDir) && fs.readdirSync(srcDir, { recursive: true })
    .some((f) => /\.(m?[jt]sx?)$/.test(f) && fs.readFileSync(path.join(srcDir, f), 'utf8').includes('@jam/runtime'));
  log('\n연결 완료.');
  if (!usesRuntime) {
    log(`
남은 일 하나: 게임 코드에서 scene, camera, renderer 를 만든 뒤 아래 두 줄을 넣으세요.

  import { attach } from '@jam/runtime/compat';
  attach({ scene, camera, renderer });

에디터에서 알아보기 쉽게 주요 오브젝트에 이름도 붙여 주세요.  예) mesh.name = 'Player'
`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    connectProject(process.argv[2] ?? '');
  } catch (e) {
    console.error('\n[실패] ' + e.message);
    process.exit(1);
  }
}
