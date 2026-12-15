// Global hook the editor bridge listens to. Zero cost when no bridge is present.

type HookEvent = 'game' | 'scene' | 'beforeRender' | 'afterRender' | 'attach';

interface JamHook {
  listeners: Map<HookEvent, Set<(payload: any) => void>>;
  games: any[];
  attached: any[];
}

function hook(): JamHook {
  const g = globalThis as any;
  return (g.__JAM_HOOK__ ??= { listeners: new Map(), games: [], attached: [] });
}

export function emitHook(event: HookEvent, payload: unknown) {
  const h = hook();
  if (event === 'game') h.games.push(payload);
  if (event === 'attach') h.attached.push(payload);
  h.listeners.get(event)?.forEach((fn) => {
    try {
      fn(payload);
    } catch (e) {
      console.error('[jam] hook listener failed', e);
    }
  });
}

export function onHook(event: HookEvent, fn: (payload: any) => void) {
  const h = hook();
  let set = h.listeners.get(event);
  if (!set) h.listeners.set(event, (set = new Set()));
  set.add(fn);
  return () => set!.delete(fn);
}

export function hookState() {
  return hook();
}
