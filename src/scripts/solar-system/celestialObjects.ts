import * as THREE from 'three';
import { createStarField } from './starField';
import { disposeObject, pixelRatio } from './utils';

type Vector3Tuple = readonly [x: number, y: number, z: number];

/// Describes a clickable planet and its orbit.
interface PlanetConfig {
  kind: 'planet';
  name: string;
  color: string;
  radius: number;
  orbitRadius: number;
  orbitRotation: Vector3Tuple;
  url: string;
  external: boolean;
}

/// Describes the visual properties and motion of an asteroid belt.
interface AsteroidBeltConfig {
  kind: 'asteroid-belt';
  name: string;
  color: number;
  particleCount: number;
  retrogradeFraction: number;
  particleSize: number;
  innerRadius: number;
  outerRadius: number;
  thickness: number;
  position: Vector3Tuple;
  rotation: Vector3Tuple;
  rotationSpeed: number;
}

type SolarObjectConfig = PlanetConfig | AsteroidBeltConfig;

const planetsData: SolarObjectConfig[] = [
  {
    kind: 'planet',
    name: 'Blog',
    color: '#3B82F6',
    radius: 0.4,
    orbitRadius: 3,
    orbitRotation: [0, 0, 0],
    url: 'https://blog.awaae001.top',
    external: true,
  },
  {
    kind: 'planet',
    name: 'Jiuci_network',
    color: '#10B981',
    radius: 0.45,
    orbitRadius: 5,
    orbitRotation: [0, 0, 0],
    url: 'https://www.jiuci.top/',
    external: false,
  },
  {
    kind: 'asteroid-belt',
    name: 'Main Belt',
    color: 0x8899aa,
    particleCount: 2000,
    retrogradeFraction: 0.02,
    particleSize: 0.12,
    innerRadius: 7,
    outerRadius: 9,
    thickness: 0.6,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    rotationSpeed: 0.0003,
  },
  {
    kind: 'planet',
    name: 'Neosora Image',
    color: '#A78BFA',
    radius: 0.5,
    orbitRadius: 11,
    orbitRotation: [Math.PI / 12, 0, Math.PI / 24],
    url: 'https://image.neosora.cc/',
    external: true,
  },
];

class AsteroidBelt {
  readonly object: THREE.Group;
  private readonly config: AsteroidBeltConfig;
  private readonly particles: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly retrogradeParticles: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(config: AsteroidBeltConfig) {
    this.config = config;
    this.object = new THREE.Group();
    this.object.name = config.name;
    this.object.position.set(...config.position);
    this.object.rotation.set(...config.rotation);
    const retrogradeCount = Math.round(config.particleCount * config.retrogradeFraction);
    this.particles = this.createParticles(config.particleCount - retrogradeCount);
    this.retrogradeParticles = this.createParticles(retrogradeCount);
    this.object.add(this.particles, this.retrogradeParticles);
  }

  update(elapsed: number, delta: number): void {
    this.particles.rotation.y += this.config.rotationSpeed * delta * 60;
    this.retrogradeParticles.rotation.y -= this.config.rotationSpeed * delta * 60;
    this.particles.material.uniforms.time.value = elapsed;
    this.retrogradeParticles.material.uniforms.time.value = elapsed;
  }

  private createParticles(count: number): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);

    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = THREE.MathUtils.lerp(
        this.config.innerRadius,
        this.config.outerRadius,
        Math.random(),
      );

      positions[index * 3] = Math.cos(angle) * radius;
      positions[index * 3 + 1] = (Math.random() - 0.5) * this.config.thickness;
      positions[index * 3 + 2] = Math.sin(angle) * radius;
      phases[index] = Math.random() * Math.PI * 2;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('phase', new THREE.BufferAttribute(phases, 1));

    const material = new THREE.ShaderMaterial({
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      uniforms: {
        time: { value: 0 },
        color: { value: new THREE.Color(this.config.color) },
        size: { value: this.config.particleSize },
        pixelRatio: { value: pixelRatio() },
      },
      vertexShader: `
        attribute float phase;
        uniform float time;
        uniform float size;
        uniform float pixelRatio;

        void main() {
          vec3 animatedPosition = position;
          animatedPosition.x += sin(time * 1.3 + phase) * 0.004;
          animatedPosition.y += sin(time * 1.7 + phase * 1.7) * 0.006;
          animatedPosition.z += cos(time * 1.1 + phase * 1.3) * 0.004;

          vec4 viewPosition = modelViewMatrix * vec4(animatedPosition, 1.0);
          gl_PointSize = size * pixelRatio * (300.0 / -viewPosition.z);
          gl_Position = projectionMatrix * viewPosition;
        }
      `,
      fragmentShader: `
        uniform vec3 color;

        void main() {
          gl_FragColor = vec4(color, 1.0);
        }
      `,
    });

    return new THREE.Points(geometry, material);
  }
}

const FULL_ORBIT = Math.PI * 2;
const ORBIT_SPEED_SCALE = 0.0026;
const BACKGROUND_STAR_CLEARANCE = 120;

export interface OrbitingPlanet {
  readonly mesh: THREE.Mesh;
  readonly config: PlanetConfig;
  readonly direction: 1 | -1;
  readonly orbitRotation: THREE.Euler;
  readonly angularSpeed: number;
  angle: number;
}

export interface CelestialObjects {
  readonly planets: readonly OrbitingPlanet[];
  readonly update: (elapsed: number, delta: number) => void;
  readonly dispose: () => void;
}

/** 太阳在原点，半径 */
export const SUN_RADIUS = 1.5;

function createSun(): THREE.Mesh {
  return new THREE.Mesh(
    new THREE.SphereGeometry(SUN_RADIUS, 128, 64),
    new THREE.MeshBasicMaterial({ color: 0xfdb813 }),
  );
}

function createPlanet(config: PlanetConfig): THREE.Mesh {
  const planet = new THREE.Mesh(
    new THREE.SphereGeometry(config.radius, 32, 32),
    new THREE.MeshStandardMaterial({
      color: config.color,
      roughness: 0.8,
    }),
  );
  // A separate back-facing interior preserves the normal exterior appearance
  // while giving the camera a black wall after it enters the sphere.
  planet.add(new THREE.Mesh(
    new THREE.SphereGeometry(config.radius, 32, 32),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      side: THREE.BackSide,
    }),
  ));
  return planet;
}

function createOrbit(config: PlanetConfig): THREE.Line {
  const points: THREE.Vector3[] = [];
  const segments = 128;

  for (let index = 0; index <= segments; index += 1) {
    const angle = (index / segments) * FULL_ORBIT;
    points.push(new THREE.Vector3(
      config.orbitRadius * Math.cos(angle),
      0,
      config.orbitRadius * Math.sin(angle),
    ));
  }

  const orbit = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineDashedMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.1,
      dashSize: 0.25,
      gapSize: 0.15,
    }),
  );
  orbit.computeLineDistances();
  orbit.rotation.set(...config.orbitRotation);
  return orbit;
}

function positionPlanet(planet: OrbitingPlanet): void {
  planet.mesh.position.set(
    planet.config.orbitRadius * Math.cos(planet.angle),
    0,
    planet.config.orbitRadius * Math.sin(planet.angle),
  );
  planet.mesh.position.applyEuler(planet.orbitRotation);
}

export function createCelestialObjects(scene: THREE.Scene): CelestialObjects {
  const root = new THREE.Group();
  const sun = createSun();
  const outerPlanetEdge = planetsData.reduce((outerEdge, object) => (
    object.kind === 'planet'
      ? Math.max(outerEdge, object.orbitRadius + object.radius)
      : outerEdge
  ), 0);
  // Background stars begin a fixed distance outside whichever planet is farthest out.
  const stars = createStarField(outerPlanetEdge + BACKGROUND_STAR_CLEARANCE);
  const asteroidBelts: AsteroidBelt[] = [];
  const planets: OrbitingPlanet[] = [];

  root.add(new THREE.AmbientLight(0xffffff, 0.3));
  root.add(new THREE.PointLight(0xfdb813, 60, 100));
  root.add(sun, stars.object);

  for (const config of planetsData) {
    if (config.kind === 'asteroid-belt') {
      const belt = new AsteroidBelt(config);
      root.add(belt.object);
      asteroidBelts.push(belt);
      continue;
    }

    const planet: OrbitingPlanet = {
      mesh: createPlanet(config),
      angle: Math.random() * FULL_ORBIT,
      config,
      direction: Math.random() < 0.5 ? -1 : 1,
      orbitRotation: new THREE.Euler(...config.orbitRotation),
      angularSpeed: ORBIT_SPEED_SCALE / Math.pow(config.orbitRadius, 1.5),
    };
    root.add(createOrbit(config), planet.mesh);
    positionPlanet(planet);
    planets.push(planet);
  }

  scene.add(root);

  return {
    planets,
    update: (elapsed, delta) => {
      sun.rotation.y += 0.06 * delta;
      stars.update(elapsed, delta);

      for (const belt of asteroidBelts) {
        belt.update(elapsed, delta);
      }

      for (const planet of planets) {
        planet.angle = THREE.MathUtils.euclideanModulo(
          planet.angle + (
            planet.angularSpeed
            * planet.direction
            * delta
            * 60
          ),
          FULL_ORBIT,
        );
        positionPlanet(planet);
      }
    },
    dispose: () => {
      scene.remove(root);
      disposeObject(root);
    },
  };
}
