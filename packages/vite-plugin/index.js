// @jam/vite-plugin — serves the editor at /__editor, exposes a file API to it,
// collects project data (scenes, prefabs, components, passes, data/*.json) into
// `virtual:jam/project`, and injects the editor bridge into pages in dev.
import { gitBranches, gitCommit, gitDiscard, gitLog, gitShow, gitStatus, gitSwitch } from './git.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const VIRTUAL_ID = 'virtual:jam/project';
const RESOLVED_ID = '\0' + VIRTUAL_ID;
const IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', '.vite', '.idea', '.vscode']);

const PROJECT_MODULE = `
import { setProjectData, registerModule, registerPassModule } from '@jam/runtime';
const scenes = import.meta.glob('/src/**/*.scene.json', { eager: true, import: 'default' });
const prefabs = import.meta.glob('/src/**/*.prefab.json', { eager: true, import: 'default' });
const components = import.meta.glob(['/src/components/**/*.ts', '/src/components/**/*.js'], { eager: true });
const passes = import.meta.glob(['/src/passes/**/*.ts', '/src/passes/**/*.js'], { eager: true });
const data = import.meta.glob('/src/data/*.json', { eager: true, import: 'default' });
for (const m of Object.values(components)) registerModule(m);
for (const m of Object.values(passes)) registerPassModule(m);
const strip = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.slice(1), v]));
const project = {
  scenes: strip(scenes),
  prefabs: strip(prefabs),
  pipeline: data['/src/data/pipeline.json'],
  tunables: data['/src/data/tunables.json'],
  overrides: data['/src/data/overrides.json'],
};
// Play from the editor: run with the editor's unsaved scene/prefab/pipeline instead of the files
// on disk, so pressing Play never writes experimental edits (dev only, same-origin iframe).
if (import.meta.env.DEV) {
  try {
    const u = window.parent !== window && window.parent.__JAM_EDITOR__?.unsaved?.();
    if (u) {
      Object.assign(project.scenes, u.scenes);
      Object.assign(project.prefabs, u.prefabs);
      if (u.pipeline) project.pipeline = u.pipeline;
    }
  } catch {}
}
setProjectData(project);
if (import.meta.hot) import.meta.hot.accept();
`;

function classify(rel) {
  const lower = rel.toLowerCase();
  if (lower.endsWith('.scene.json')) return 'scene';
  if (lower.endsWith('.prefab.json')) return 'prefab';
  if (/\.(glb|gltf)$/.test(lower)) return 'model';
  if (/\.(png|jpe?g|webp|gif)$/.test(lower)) return 'texture';
  if (/\.(hex|gpl)$/.test(lower)) return 'palette';
  if (/\.(mp3|ogg|wav)$/.test(lower)) return 'audio';
  if (lower.endsWith('.json')) return 'json';
  if (/\.(ts|js|tsx|jsx)$/.test(lower)) return 'script';
  if (/\.(glsl|frag|vert)$/.test(lower)) return 'shader';
  return 'other';
}

async function walk(root, dir, out) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.') && e.name !== '.') continue;
    const abs = path.join(dir, e.name);
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (e.isDirectory()) {
      if (IGNORE_DIRS.has(e.name)) continue;
      out.push({ path: rel, kind: 'dir' });
      await walk(root, abs, out);
    } else {
      const kind = classify(rel);
      const entry = { path: rel, kind };
      // public/ files are served from the site root: scenes reference them without the prefix
      if (rel.startsWith('public/')) entry.url = rel.slice('public/'.length);
      out.push(entry);
    }
  }
}

function safePath(root, rel) {
  if (!rel || typeof rel !== 'string') throw new Error('missing path');
  const abs = path.resolve(root, rel);
  const relCheck = path.relative(root, abs);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) throw new Error('path outside project');
  // Windows paths are case-insensitive and ignore trailing dots/spaces: NODE_MODULES, ".git." etc.
  const first = relCheck.split(/[\\/]/)[0].toLowerCase().replace(/[. ]+$/, '');
  if (IGNORE_DIRS.has(first)) throw new Error('path not allowed');
  // resolve symlinks/junctions of existing paths so they can't point outside the project
  try {
    const real = fs.realpathSync.native(fs.existsSync(abs) ? abs : path.dirname(abs));
    const rr = path.relative(fs.realpathSync.native(root), real);
    if (rr.startsWith('..') || path.isAbsolute(rr)) throw new Error('path outside project');
  } catch (e) {
    if (e.message === 'path outside project') throw e;
  }
  return abs;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function send(res, status, body, type = 'application/json') {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

/**
 * @param {{ presetsDir?: string }} [options]
 * @returns {import('vite').Plugin}
 */
export default function jam(options = {}) {
  let root = process.cwd();
  let isServe = false;
  const presetsDir = options.presetsDir ?? path.join(os.homedir(), '.jam-engine', 'presets');
  let editorDist = null;
  try {
    editorDist = path.join(path.dirname(require.resolve('@jam/editor/package.json')), 'dist');
  } catch {}

  return {
    name: 'jam-engine',
    enforce: 'pre',

    config(_, env) {
      isServe = env.command === 'serve';
      return {
        base: './',
        resolve: { dedupe: ['three'] },
        optimizeDeps: {
          include: [
            'three',
            'three/addons/loaders/GLTFLoader.js',
            'three/addons/utils/SkeletonUtils.js',
            'three/addons/controls/TransformControls.js',
          ],
          exclude: ['@jam/runtime'],
        },
      };
    },

    configResolved(cfg) {
      root = cfg.root;
    },

    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
    },

    load(id) {
      if (id === RESOLVED_ID) return PROJECT_MODULE;
    },

    transformIndexHtml: {
      order: 'pre',
      handler() {
        const tags = [
          { tag: 'script', attrs: { type: 'module' }, children: `import '${VIRTUAL_ID}';`, injectTo: 'head-prepend' },
        ];
        if (isServe) tags.push({ tag: 'script', attrs: { type: 'module' }, children: `import '@jam/runtime/bridge';`, injectTo: 'head' });
        return tags;
      },
    },

    configureServer(server) {
      const notify = (event, file) => {
        const rel = path.relative(root, file).split(path.sep).join('/');
        if (rel.startsWith('..') || IGNORE_DIRS.has(rel.split('/')[0])) return;
        server.ws.send({ type: 'custom', event: 'jam:fs', data: { event, path: rel } });
      };
      server.watcher.on('add', (f) => notify('add', f));
      server.watcher.on('unlink', (f) => notify('unlink', f));
      server.watcher.on('addDir', (f) => notify('add', f));
      server.watcher.on('unlinkDir', (f) => notify('unlink', f));
      server.watcher.on('change', (f) => notify('change', f));

      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://x');
        const p = url.pathname;
        try {
          // ---------------------------------------------- editor static files
          if (p === '/__editor') {
            res.statusCode = 302;
            res.setHeader('Location', '/__editor/');
            return res.end();
          }
          if (p.startsWith('/__editor/')) {
            if (!editorDist || !fs.existsSync(path.join(editorDist, 'index.html'))) {
              return send(res, 500, '<h2>jam editor is not built.</h2><p>Run <code>npm run build:editor</code> in the jam-engine repo.</p>', 'text/html; charset=utf-8');
            }
            let rel = decodeURIComponent(p.slice('/__editor/'.length)) || 'index.html';
            let file = path.resolve(editorDist, rel);
            if (!(file === editorDist || file.startsWith(editorDist + path.sep)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(editorDist, 'index.html');
            return send(res, 200, await fsp.readFile(file), MIME[path.extname(file)] ?? 'application/octet-stream');
          }

          // ---------------------------------------------- edit-mode viewport page
          if (p === '/__jam/viewport') {
            const html = `<!doctype html><html><head><meta charset="utf-8"><title>jam viewport</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#1c1f26}#jam-root{position:absolute;inset:0}</style></head>
<body><div id="jam-root"></div>
<script type="module">import { startViewport } from '@jam/runtime/bridge'; startViewport(document.getElementById('jam-root'));</script>
</body></html>`;
            return send(res, 200, await server.transformIndexHtml(req.url, html), 'text/html; charset=utf-8');
          }

          // ---------------------------------------------- file API
          if (!p.startsWith('/__jam/api/')) return next();
          const route = p.slice('/__jam/api/'.length);
          // only the editor page (same origin) may call the API
          const origin = req.headers.origin;
          if (origin && new URL(origin).host !== req.headers.host) return send(res, 403, { error: 'cross-origin request rejected' });
          if (req.method !== 'GET' && req.headers['x-jam-editor'] !== '1') return send(res, 403, { error: 'missing editor header' });

          if (route === 'info' && req.method === 'GET') {
            const pkg = JSON.parse(await fsp.readFile(path.join(root, 'package.json'), 'utf8').catch(() => '{}'));
            return send(res, 200, { root, name: pkg.name ?? path.basename(root), presetsDir });
          }

          if (route === 'files' && req.method === 'GET') {
            const out = [];
            await walk(root, root, out);
            return send(res, 200, out);
          }

          if (route === 'file') {
            const abs = safePath(root, url.searchParams.get('path'));
            const enc = url.searchParams.get('encoding');
            if (req.method === 'GET') {
              if (!fs.existsSync(abs)) return send(res, 404, { error: 'not found' });
              const buf = await fsp.readFile(abs);
              return send(res, 200, enc === 'base64' ? buf.toString('base64') : buf.toString('utf8'), 'text/plain; charset=utf-8');
            }
            if (req.method === 'PUT') {
              const body = await readBody(req);
              await fsp.mkdir(path.dirname(abs), { recursive: true });
              await fsp.writeFile(abs, enc === 'base64' ? Buffer.from(body.toString('utf8'), 'base64') : body);
              return send(res, 200, { ok: true });
            }
            if (req.method === 'DELETE') {
              await fsp.rm(abs, { recursive: false });
              return send(res, 200, { ok: true });
            }
          }

          if (route === 'rename' && req.method === 'POST') {
            const { from, to } = JSON.parse((await readBody(req)).toString('utf8'));
            const a = safePath(root, from);
            const b = safePath(root, to);
            await fsp.mkdir(path.dirname(b), { recursive: true });
            await fsp.rename(a, b);
            return send(res, 200, { ok: true });
          }

          // git (status / log / commit / discard) for the editor's Git panel
          if (route === 'git/status' && req.method === 'GET') return send(res, 200, await gitStatus(root));
          if (route === 'git/log' && req.method === 'GET') return send(res, 200, await gitLog(root, Number(url.searchParams.get('limit') ?? 30), url.searchParams.get('all') === '1'));
          if (route === 'git/branches' && req.method === 'GET') return send(res, 200, await gitBranches(root));
          if (route === 'git/switch' && req.method === 'POST') {
            const { name, create } = JSON.parse((await readBody(req)).toString('utf8'));
            return send(res, 200, { ok: true, branch: await gitSwitch(root, name, !!create) });
          }
          if (route === 'git/show' && req.method === 'GET') return send(res, 200, await gitShow(root, url.searchParams.get('hash')));
          if (route === 'git/commit' && req.method === 'POST') {
            const { message, files } = JSON.parse((await readBody(req)).toString('utf8'));
            return send(res, 200, { ok: true, hash: await gitCommit(root, message, files) });
          }
          if (route === 'git/discard' && req.method === 'POST') {
            const { files } = JSON.parse((await readBody(req)).toString('utf8'));
            await gitDiscard(root, files);
            return send(res, 200, { ok: true });
          }

          // global presets library (~/.jam-engine/presets)
          if (route === 'presets') {
            await fsp.mkdir(presetsDir, { recursive: true });
            if (req.method === 'GET') {
              const files = (await fsp.readdir(presetsDir)).filter((f) => f.endsWith('.json'));
              const list = [];
              for (const f of files) {
                try {
                  list.push({ name: f.replace(/\.json$/, ''), data: JSON.parse(await fsp.readFile(path.join(presetsDir, f), 'utf8')) });
                } catch {}
              }
              return send(res, 200, list);
            }
            const name = (url.searchParams.get('name') ?? '').replace(/[^\w\-가-힣 ]/g, '_');
            if (!name) return send(res, 400, { error: 'missing name' });
            const file = path.join(presetsDir, name + '.json');
            if (req.method === 'PUT') {
              await fsp.writeFile(file, await readBody(req));
              return send(res, 200, { ok: true });
            }
            if (req.method === 'DELETE') {
              await fsp.rm(file, { force: true });
              return send(res, 200, { ok: true });
            }
          }

          return send(res, 404, { error: 'unknown route' });
        } catch (e) {
          return send(res, 400, { error: String(e?.message ?? e) });
        }
      });

      server.httpServer?.once('listening', () => {
        setTimeout(() => {
          const urls = server.resolvedUrls?.local ?? [];
          if (urls[0]) server.config.logger.info(`  \x1b[35m➜  jam editor:\x1b[0m ${urls[0].replace(/\/$/, '')}/__editor/`);
        }, 50);
      });
    },
  };
}
