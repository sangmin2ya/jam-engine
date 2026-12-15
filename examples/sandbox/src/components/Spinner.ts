import { Component, prop } from '@jam/runtime';
import { MathUtils } from 'three';

/** Rotates the object around an axis. */
export class Spinner extends Component {
  static icon = 'rotate-cw';
  static props = {
    speed: prop.number(90, { min: -720, max: 720, tooltip: 'degrees per second' }),
    axis: prop.enum(['y', 'x', 'z'], 'y'),
  };
  declare speed: number;
  declare axis: 'x' | 'y' | 'z';

  update(dt: number) {
    this.object.rotation[this.axis] += MathUtils.degToRad(this.speed) * dt;
  }
}

/** Bobs the object up and down. */
export class Bobber extends Component {
  static icon = 'waves';
  static props = {
    height: prop.number(0.25, { min: 0, step: 0.05 }),
    speed: prop.number(2, { min: 0, step: 0.1 }),
  };
  declare height: number;
  declare speed: number;
  private baseY = 0;
  private t = Math.random() * 10;

  start() {
    this.baseY = this.object.position.y;
  }

  update(dt: number) {
    this.t += dt * this.speed;
    this.object.position.y = this.baseY + Math.sin(this.t) * this.height;
  }
}
