// Scene-view camera pose for the axis gizmo / speed label. Kept OUT of the zustand store on purpose:
// it changes every frame while flying, and putting it in the store re-rendered every component that
// subscribes to the whole store (top bar, status bar, viewport toolbar…).
import { useSyncExternalStore } from 'react';

type Cam = { quat: [number, number, number, number]; speed: number };
let cam: Cam = { quat: [0, 0, 0, 1], speed: 6 };
const subs = new Set<() => void>();

export function setCamera(next: Cam) {
  if (next.speed === cam.speed && next.quat.every((v, i) => Math.abs(v - cam.quat[i]) < 1e-5)) return;
  cam = next;
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => (subs.add(f), () => subs.delete(f));
export const useCameraQuat = () => useSyncExternalStore(subscribe, () => cam.quat);
export const useFlySpeed = () => useSyncExternalStore(subscribe, () => cam.speed);
