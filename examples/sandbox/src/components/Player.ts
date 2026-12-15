import { Component, prop, tunables, type Collider } from '@jam/runtime';
import { Vector3 } from 'three';

const cfg = tunables('player', {
  speed: { value: 5, min: 0, max: 20, step: 0.1 },
  turnSpeed: { value: 12, min: 1, max: 30 },
  coinValue: { value: 1, min: 1, max: 10, step: 1 },
});

const keys = new Set<string>();
addEventListener('keydown', (e) => keys.add(e.code));
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

/** WASD movement on the XZ plane, collects coins (trigger colliders tagged "coin"). */
export class PlayerController extends Component {
  static icon = 'gamepad-2';
  static props = {
    cameraFollow: prop.boolean(true),
    followOffset: prop.vec3([0, 9, 9]),
  };
  declare cameraFollow: boolean;
  declare followOffset: [number, number, number];
  coins = 0;
  private dir = new Vector3();

  update(dt: number) {
    const d = this.dir.set(0, 0, 0);
    if (keys.has('KeyW') || keys.has('ArrowUp')) d.z -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) d.z += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) d.x -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) d.x += 1;
    if (d.lengthSq() > 0) {
      d.normalize();
      this.object.position.addScaledVector(d, cfg.speed * dt);
      const target = Math.atan2(d.x, d.z);
      let diff = target - this.object.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.object.rotation.y += diff * Math.min(1, cfg.turnSpeed * dt);
    }
    if (this.cameraFollow) {
      const cam = this.game.camera;
      cam.position.set(
        this.object.position.x + this.followOffset[0],
        this.object.position.y + this.followOffset[1],
        this.object.position.z + this.followOffset[2],
      );
      cam.lookAt(this.object.position);
    }
  }

  onTriggerEnter(other: Collider) {
    if (!other.object.userData.jamTags?.includes('coin')) return;
    // a prefab's root sits under the instance node: remove the whole instance
    const parent = other.object.parent;
    const coin = parent?.userData.jamType === 'prefab' ? parent : other.object;
    this.coins += cfg.coinValue;
    const el = document.getElementById('coins');
    if (el) el.textContent = String(this.coins);
    this.game.destroy(coin);
  }
}
