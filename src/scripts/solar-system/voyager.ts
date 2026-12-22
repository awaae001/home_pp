import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { cloneModel, loadModel } from './modelLoader';

const FLIGHT_RADIUS = 70;
const TRAJECTORY_SAMPLES = 512;
const IMPACT_PARAMETER_RATIO = 0.2;
const ORBIT_CLEARANCE = 8;
// Chosen for a visually legible flyby, not as a physically accurate Voyager deflection.
// A faithful simulation would require consistent physical units, historical ephemerides,
// spacecraft maneuver data, and numerical integration of multiple bodies.
const DEFLECTION_ANGLE = THREE.MathUtils.degToRad(28);
const ENTRY_ELEVATION = THREE.MathUtils.degToRad(24);
const GALACTIC_NORTH = new THREE.Vector3(0, 1, 0);

interface MotionState {
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
}

interface FlybyTrajectory {
  readonly points: readonly THREE.Vector3[];
  readonly directions: readonly THREE.Vector3[];
  /** Arc length of the simulated close flyby. */
  readonly flybyLength: number;
}

function gravitationalParameter(
  impactParameter: number,
  asymptoticSpeed: number,
  deflectionAngle: number,
): number {
  return impactParameter
    * asymptoticSpeed
    * asymptoticSpeed
    * Math.tan(deflectionAngle / 2);
}

function accelerationAt(position: THREE.Vector3, mu: number): THREE.Vector3 {
  const radiusSquared = position.lengthSq();
  return position.clone().multiplyScalar(-mu / Math.pow(radiusSquared, 1.5));
}

function integrateStep(state: MotionState, delta: number, mu: number): MotionState {
  const halfDelta = delta / 2;
  const acceleration1 = accelerationAt(state.position, mu);
  const velocity2 = state.velocity.clone().addScaledVector(acceleration1, halfDelta);
  const position2 = state.position.clone().addScaledVector(state.velocity, halfDelta);
  const acceleration2 = accelerationAt(position2, mu);
  const velocity3 = state.velocity.clone().addScaledVector(acceleration2, halfDelta);
  const position3 = state.position.clone().addScaledVector(velocity2, halfDelta);
  const acceleration3 = accelerationAt(position3, mu);
  const velocity4 = state.velocity.clone().addScaledVector(acceleration3, delta);
  const position4 = state.position.clone().addScaledVector(velocity3, delta);
  const acceleration4 = accelerationAt(position4, mu);

  return {
    position: state.position.clone()
      .addScaledVector(state.velocity, delta / 6)
      .addScaledVector(velocity2, delta / 3)
      .addScaledVector(velocity3, delta / 3)
      .addScaledVector(velocity4, delta / 6),
    velocity: state.velocity.clone()
      .addScaledVector(acceleration1, delta / 6)
      .addScaledVector(acceleration2, delta / 3)
      .addScaledVector(acceleration3, delta / 3)
      .addScaledVector(acceleration4, delta / 6),
  };
}

function createFlybyTrajectory(): FlybyTrajectory {
  const azimuth = Math.random() * Math.PI * 2;
  const incomingDirection = new THREE.Vector3(
    Math.cos(azimuth) * Math.cos(ENTRY_ELEVATION),
    -Math.sin(ENTRY_ELEVATION),
    Math.sin(azimuth) * Math.cos(ENTRY_ELEVATION),
  ).normalize();
  const offsetDirection = new THREE.Vector3()
    .crossVectors(GALACTIC_NORTH, incomingDirection)
    .normalize()
    .multiplyScalar(Math.random() < 0.5 ? -1 : 1);
  const impactParameter = FLIGHT_RADIUS * IMPACT_PARAMETER_RATIO + ORBIT_CLEARANCE;
  const asymptoticSpeed = FLIGHT_RADIUS * 2;
  const mu = gravitationalParameter(
    impactParameter,
    asymptoticSpeed,
    DEFLECTION_ANGLE,
  );
  const delta = 1 / TRAJECTORY_SAMPLES;
  const points: THREE.Vector3[] = [];
  const directions: THREE.Vector3[] = [];
  let state: MotionState = {
    position: incomingDirection.clone()
      .multiplyScalar(-FLIGHT_RADIUS)
      .addScaledVector(offsetDirection, impactParameter),
    velocity: incomingDirection.clone().multiplyScalar(asymptoticSpeed),
  };

  points.push(state.position.clone());
  directions.push(state.velocity.clone().normalize());
  for (let index = 0; index < TRAJECTORY_SAMPLES; index += 1) {
    state = integrateStep(state, delta, mu);
    points.push(state.position.clone());
    directions.push(state.velocity.clone().normalize());
  }

  let flybyLength = 0;
  for (let index = 1; index < points.length; index += 1) {
    flybyLength += points[index - 1].distanceTo(points[index]);
  }

  return { points, directions, flybyLength };
}

function createGuidePoints(trajectory: FlybyTrajectory): THREE.Vector3[] {
  const start = trajectory.points[0];
  const end = trajectory.points[trajectory.points.length - 1];
  const incomingDirection = trajectory.directions[0];
  const outgoingDirection = trajectory.directions[trajectory.directions.length - 1];
  // Keep both asymptotic legs proportional to the actual simulated flyby,
  // so changing the flyby radius or deflection also changes the full route.
  const extension = trajectory.flybyLength;

  return [
    start.clone().addScaledVector(incomingDirection, -extension),
    ...trajectory.points,
    end.clone().addScaledVector(outgoingDirection, extension),
  ];
}

function sampleTrajectory(
  trajectory: FlybyTrajectory,
  progress: number,
  position: THREE.Vector3,
  direction: THREE.Vector3,
): void {
  const sample = progress * (trajectory.points.length - 1);
  const fromIndex = Math.min(Math.floor(sample), trajectory.points.length - 2);
  const amount = sample - fromIndex;

  position.lerpVectors(
    trajectory.points[fromIndex],
    trajectory.points[fromIndex + 1],
    amount,
  );
  direction.lerpVectors(
    trajectory.directions[fromIndex],
    trajectory.directions[fromIndex + 1],
    amount,
  ).normalize();
}

const FLIGHT_DURATION = 900;
const START_TIME = 2;
const DISH_AXIS = new THREE.Vector3(0, 1, 0);
const VOYAGER_MODEL_URL = '/models/Voyager.glb';

export interface VoyagerController {
  readonly guideLine: THREE.Line;
  readonly model: THREE.Object3D;
  readonly ready: Promise<void>;
  readonly update: (
    elapsed: number,
    tracking: boolean,
    camera: THREE.Camera,
    controls: OrbitControls,
  ) => void;
  readonly dispose: () => void;
}

export function createVoyagerController(scene: THREE.Scene): VoyagerController {
  const root = new THREE.Group();
  const model = new THREE.Group();
  const flyby = createFlybyTrajectory();
  const start = flyby.points[0];
  const initialDirection = flyby.directions[0];
  const cameraOffset = new THREE.Vector3();
  const cameraTarget = new THREE.Vector3();
  const sunDirection = new THREE.Vector3();
  const flightDirection = new THREE.Vector3();
  let voyager: THREE.Object3D | null = null;
  let disposed = false;

  const guideLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(createGuidePoints(flyby)),
    new THREE.LineDashedMaterial({
      color: 0xffffff,
      dashSize: 1.5,
      gapSize: 16,
      transparent: true,
      opacity: 0.3,
    }),
  );
  guideLine.computeLineDistances();

  const mainLight = new THREE.PointLight(0xffffff, 200, 30, 2);
  mainLight.visible = false;

  root.add(guideLine, mainLight, model);
  scene.add(root);

  const ready = loadModel(VOYAGER_MODEL_URL)
    .then(({ scene: template }) => {
      const loadedVoyager = cloneModel(template);
      if (disposed) {
        return;
      }
      voyager = loadedVoyager;
      voyager.scale.setScalar(0.07);
      voyager.position.copy(start);
      voyager.quaternion.setFromUnitVectors(
        DISH_AXIS,
        initialDirection.clone().negate(),
      );
      model.add(voyager);
    })
    .catch((error: unknown) => {
      if (!disposed) {
        console.error('[Solar] 模型下载失败:', error);
      }
      throw error;
    });

  return {
    guideLine,
    model,
    ready,
    update: (elapsed, tracking, camera, controls) => {
      if (!voyager) {
        return;
      }

      const progress = THREE.MathUtils.clamp((elapsed - START_TIME) / FLIGHT_DURATION, 0, 1);
      sampleTrajectory(flyby, progress, voyager.position, flightDirection);

      sunDirection.copy(voyager.position).negate().normalize();
      mainLight.position.copy(voyager.position).addScaledVector(sunDirection, 5);
      mainLight.visible = elapsed >= START_TIME;

      const distanceToSun = voyager.position.length();
      const sigma = 15;
      mainLight.intensity = 55 * Math.exp(
        -(distanceToSun * distanceToSun) / (2 * sigma * sigma),
      ) + 5;

      if (tracking) {
        controls.target.lerp(voyager.position, 0.1);
        cameraOffset.copy(flightDirection).multiplyScalar(-2.5);
        cameraOffset.y += 2;
        cameraTarget.copy(voyager.position).add(cameraOffset);
        camera.position.lerp(cameraTarget, 0.05);
      }
    },
    dispose: () => {
      disposed = true;
      if (voyager) {
        model.remove(voyager);
        voyager = null;
      }
      scene.remove(root);
      // Voyager 几何来自共享模板；这里只清理自己创建的轨迹线
      guideLine.geometry.dispose();
      (guideLine.material as THREE.Material).dispose();
    },
  };
}
