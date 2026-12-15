import { Box3, MathUtils, OrthographicCamera, PerspectiveCamera, Quaternion, Spherical, Vector3, type Camera } from 'three';

/**
 * Unity-style scene view camera.
 *  RMB drag: look, RMB + WASD/QE: fly (Shift = fast, wheel while flying = speed)
 *  Alt + LMB: orbit, MMB drag: pan, wheel: dolly, F: focus
 *  2D mode: orthographic looking down -Z, RMB/MMB pan, wheel zoom
 */
export class EditorCamera {
  readonly persp = new PerspectiveCamera(50, 1, 0.05, 2000);
  readonly ortho = new OrthographicCamera(-1, 1, 1, -1, -1000, 2000);
  pivot = new Vector3(0, 0, 0);
  distance = 12;
  yaw = MathUtils.degToRad(35);
  pitch = MathUtils.degToRad(-30);
  orthographic = false;
  mode2D = false;
  flySpeed = 6;
  private saved3D: { pivot: Vector3; distance: number; yaw: number; pitch: number; orthographic: boolean } | null = null;
  private keys = new Set<string>();
  private drag: 'look' | 'orbit' | 'pan' | null = null;
  private last = { x: 0, y: 0 };
  private aspect = 1;
  /** true while RMB is held (WASD belongs to the camera) */
  flying = false;
  onChange?: () => void;

  constructor(private el: HTMLElement) {
    el.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.keys.clear());
    this.update();
  }

  get camera(): Camera {
    return this.orthographic || this.mode2D ? this.ortho : this.persp;
  }

  setAspect(a: number) {
    this.aspect = a;
    this.update();
  }

  /** input handling on/off (off in play mode unless the camera is detached) */
  enabled = true;

  private onDown = (e: PointerEvent) => {
    if (!this.enabled) return;
    if (e.button === 2) {
      this.drag = this.mode2D ? 'pan' : 'look';
      this.flying = !this.mode2D;
    } else if (e.button === 1) {
      this.drag = 'pan';
      e.preventDefault();
    } else if (e.button === 0 && e.altKey && !this.mode2D) {
      this.drag = 'orbit';
    } else return;
    this.last = { x: e.clientX, y: e.clientY };
    this.el.setPointerCapture?.(e.pointerId);
  };

  private onMove = (e: PointerEvent) => {
    if (!this.drag) return;
    const dx = e.clientX - this.last.x;
    const dy = e.clientY - this.last.y;
    this.last = { x: e.clientX, y: e.clientY };
    if (this.drag === 'look') {
      // rotate around the eye: keep eye position fixed, move the pivot
      const eye = this.eye();
      this.yaw -= dx * 0.004;
      this.pitch = MathUtils.clamp(this.pitch - dy * 0.004, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
      this.pivot.copy(eye).addScaledVector(this.forward(), this.distance);
    } else if (this.drag === 'orbit') {
      this.yaw -= dx * 0.005;
      this.pitch = MathUtils.clamp(this.pitch - dy * 0.005, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
    } else {
      const h = this.el.clientHeight || 1;
      const worldPerPx = this.camera === this.ortho ? (this.orthoSize() * 2) / h : (2 * this.distance * Math.tan(MathUtils.degToRad(this.persp.fov / 2))) / h;
      const right = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const up = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
      this.pivot.addScaledVector(right, -dx * worldPerPx).addScaledVector(up, dy * worldPerPx);
    }
    this.update();
  };

  private onUp = (e: PointerEvent) => {
    if (!this.drag) return;
    if ((e.button === 2 && (this.drag === 'look' || this.mode2D)) || e.button === 1 || e.button === 0) {
      this.drag = null;
      this.flying = false;
      this.keys.clear();
    }
  };

  private onWheel = (e: WheelEvent) => {
    if (!this.enabled) return;
    e.preventDefault();
    if (this.flying) {
      this.flySpeed = MathUtils.clamp(this.flySpeed * (e.deltaY < 0 ? 1.2 : 1 / 1.2), 0.5, 200);
      return;
    }
    const f = Math.pow(1.0015, e.deltaY);
    this.distance = MathUtils.clamp(this.distance * f, 0.05, 5000);
    this.update();
  };

  private onKey = (e: KeyboardEvent) => {
    if (!this.flying) return;
    this.keys.add(e.code);
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'].includes(e.code)) e.stopImmediatePropagation();
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  /** call every frame */
  tick(dt: number) {
    if (!this.flying || this.keys.size === 0) return;
    const speed = this.flySpeed * (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 3 : 1) * dt;
    const fwd = this.forward();
    const right = new Vector3().crossVectors(fwd, new Vector3(0, 1, 0)).normalize();
    const move = new Vector3();
    if (this.keys.has('KeyW')) move.add(fwd);
    if (this.keys.has('KeyS')) move.sub(fwd);
    if (this.keys.has('KeyD')) move.add(right);
    if (this.keys.has('KeyA')) move.sub(right);
    if (this.keys.has('KeyE')) move.y += 1;
    if (this.keys.has('KeyQ')) move.y -= 1;
    if (move.lengthSq() === 0) return;
    this.pivot.addScaledVector(move.normalize(), speed);
    this.update();
  }

  forward() {
    return new Vector3(0, 0, -1).applyQuaternion(this.quat());
  }

  quat() {
    if (this.mode2D) return new Quaternion();
    return new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.yaw).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), this.pitch));
  }

  eye() {
    return this.pivot.clone().addScaledVector(this.forward(), -this.distance);
  }

  orthoSize() {
    return this.distance * Math.tan(MathUtils.degToRad(this.persp.fov / 2));
  }

  update() {
    const q = this.quat();
    const eye = this.eye();
    for (const cam of [this.persp, this.ortho]) {
      cam.position.copy(eye);
      cam.quaternion.copy(q);
      cam.updateMatrixWorld();
    }
    this.persp.aspect = this.aspect;
    // keep far/near bounded (~5000:1). A tiny near plane wrecks depth precision, and since it used to
    // follow the orbit distance, the precision changed on every camera move (grid/ground flicker).
    this.persp.near = MathUtils.clamp(this.distance * 0.01, 0.05, 2);
    this.persp.far = Math.max(500, this.distance * 40);
    this.persp.updateProjectionMatrix();
    const s = this.orthoSize();
    Object.assign(this.ortho, { left: -s * this.aspect, right: s * this.aspect, top: s, bottom: -s });
    this.ortho.near = -this.distance * 50 - 1000;
    this.ortho.far = this.distance * 50 + 1000;
    this.ortho.updateProjectionMatrix();
    this.onChange?.();
  }

  focus(box: Box3) {
    if (box.isEmpty()) return;
    const c = box.getCenter(new Vector3());
    const r = Math.max(box.getSize(new Vector3()).length() / 2, 0.25);
    this.pivot.copy(c);
    this.distance = r / Math.sin(MathUtils.degToRad(this.persp.fov / 2)) * 1.1;
    this.update();
  }

  /** snap to an axis view. axis: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' */
  setView(axis: string) {
    const s = new Spherical();
    const dirs: Record<string, [number, number]> = {
      front: [0, 0], back: [Math.PI, 0], right: [Math.PI / 2, 0], left: [-Math.PI / 2, 0],
      top: [0, -Math.PI / 2 + 0.0001], bottom: [0, Math.PI / 2 - 0.0001],
    };
    void s;
    const d = dirs[axis];
    if (!d) return;
    this.yaw = d[0];
    this.pitch = d[1];
    this.update();
  }

  set2D(on: boolean) {
    if (on === this.mode2D) return;
    if (on) {
      this.saved3D = { pivot: this.pivot.clone(), distance: this.distance, yaw: this.yaw, pitch: this.pitch, orthographic: this.orthographic };
      this.mode2D = true;
      this.pivot.z = 0;
    } else {
      this.mode2D = false;
      if (this.saved3D) {
        this.pivot.copy(this.saved3D.pivot);
        this.distance = this.saved3D.distance;
        this.yaw = this.saved3D.yaw;
        this.pitch = this.saved3D.pitch;
        this.orthographic = this.saved3D.orthographic;
      }
    }
    this.update();
  }

  getState() {
    return { pivot: this.pivot.toArray(), distance: this.distance, yaw: this.yaw, pitch: this.pitch, orthographic: this.orthographic, mode2D: this.mode2D };
  }

  setState(s: Partial<ReturnType<EditorCamera['getState']>>) {
    if (s.pivot) this.pivot.fromArray(s.pivot);
    if (s.distance !== undefined) this.distance = s.distance;
    if (s.yaw !== undefined) this.yaw = s.yaw;
    if (s.pitch !== undefined) this.pitch = s.pitch;
    if (s.orthographic !== undefined) this.orthographic = s.orthographic;
    if (s.mode2D !== undefined) this.mode2D = s.mode2D;
    this.update();
  }

  /** move so that the view matches a world-space camera pose */
  matchPose(position: Vector3, quaternion: Quaternion) {
    const e = new (this.persp.rotation.constructor as any)().setFromQuaternion(quaternion, 'YXZ');
    this.yaw = e.y;
    this.pitch = e.x;
    this.pivot.copy(position).addScaledVector(new Vector3(0, 0, -1).applyQuaternion(this.quat()), this.distance);
    this.update();
  }
}
