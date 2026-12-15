// A plain three.js project (no scene.json). One `attach()` call lets the jam editor
// inspect it, move things and save the changes to src/data/overrides.json.
import * as THREE from 'three';
import { attach, createPipeline, tunables } from '@jam/runtime/compat';

const renderer = new THREE.WebGLRenderer();
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#203040');
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100);
camera.name = 'MainCamera';
camera.position.set(0, 4, 8);
camera.lookAt(0, 0, 0);

scene.add(new THREE.HemisphereLight('#ffffff', '#334455', 2));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(20, 20).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#557744' }));
ground.name = 'Ground';
scene.add(ground);

const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: '#e0a040' }));
box.name = 'Box';
box.position.set(-1.5, 0.5, 0);
scene.add(box);

const ball = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 12), new THREE.MeshStandardMaterial({ color: '#40a0e0' }));
ball.name = 'Ball';
ball.position.set(1.5, 0.5, 0);
scene.add(ball);

const cfg = tunables('spin', { speed: { value: 1, min: 0, max: 10 } });

attach({ scene, camera, renderer });
const pipeline = createPipeline(renderer, scene, camera);

const clock = new THREE.Timer();
renderer.setAnimationLoop((t) => {
  clock.update(t);
  box.rotation.y += clock.getDelta() * cfg.speed;
  pipeline.render(clock.getDelta());
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
