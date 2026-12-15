// dev-server file API (provided by @jam/vite-plugin)

export interface FileEntry {
  path: string;
  kind: 'dir' | 'scene' | 'prefab' | 'model' | 'texture' | 'palette' | 'audio' | 'json' | 'script' | 'shader' | 'other';
  /** served path for public/ files (what scenes reference) */
  url?: string;
}

const H = { 'x-jam-editor': '1' };

async function check(r: Response) {
  if (!r.ok) {
    let msg = r.statusText;
    try {
      msg = (await r.json()).error ?? msg;
    } catch {}
    throw new Error(msg);
  }
  return r;
}

export const api = {
  info: async () => (await check(await fetch('/__jam/api/info'))).json() as Promise<{ root: string; name: string; presetsDir: string }>,
  files: async () => (await check(await fetch('/__jam/api/files'))).json() as Promise<FileEntry[]>,
  read: async (path: string) => (await check(await fetch('/__jam/api/file?path=' + encodeURIComponent(path)))).text(),
  exists: async (path: string) => (await fetch('/__jam/api/file?path=' + encodeURIComponent(path))).ok,
  readJson: async <T = any>(path: string): Promise<T> => JSON.parse(await api.read(path)),
  write: async (path: string, text: string) => {
    await check(await fetch('/__jam/api/file?path=' + encodeURIComponent(path), { method: 'PUT', headers: H, body: text }));
  },
  writeBase64: async (path: string, b64: string) => {
    await check(await fetch('/__jam/api/file?encoding=base64&path=' + encodeURIComponent(path), { method: 'PUT', headers: H, body: b64 }));
  },
  remove: async (path: string) => {
    await check(await fetch('/__jam/api/file?path=' + encodeURIComponent(path), { method: 'DELETE', headers: H }));
  },
  rename: async (from: string, to: string) => {
    await check(await fetch('/__jam/api/rename', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to }) }));
  },
  presets: async () => (await check(await fetch('/__jam/api/presets'))).json() as Promise<{ name: string; data: any }[]>,
  savePreset: async (name: string, data: unknown) => {
    await check(await fetch('/__jam/api/presets?name=' + encodeURIComponent(name), { method: 'PUT', headers: H, body: JSON.stringify(data, null, 2) }));
  },
  deletePreset: async (name: string) => {
    await check(await fetch('/__jam/api/presets?name=' + encodeURIComponent(name), { method: 'DELETE', headers: H }));
  },
};
