import { useEffect, useRef } from "react";
import {
  ACESFilmicToneMapping,
  AmbientLight,
  DirectionalLight,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferAttribute,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

function organicNoise(x: number, y: number, z: number) {
  return (
    Math.sin(x * 1.7 + y * 2.1) * 0.5 +
    Math.sin(y * 2.3 + z * 1.3) * 0.3 +
    Math.sin(z * 1.9 + x * 1.1) * 0.2
  );
}

function makePebble(radius: number, color: number) {
  // Merge duplicated vertices so normals interpolate smoothly across the form.
  const rawGeometry = new IcosahedronGeometry(radius, 4);
  const geometry = mergeVertices(rawGeometry, 1e-4);
  rawGeometry.dispose();
  const positions = geometry.attributes.position as BufferAttribute;
  const vertex = new Vector3();

  for (let index = 0; index < positions.count; index += 1) {
    vertex.fromBufferAttribute(positions, index);
    const displacement = 1 + organicNoise(vertex.x, vertex.y, vertex.z) * 0.035;
    vertex.multiplyScalar(displacement);
    positions.setXYZ(index, vertex.x, vertex.y, vertex.z);
  }

  positions.needsUpdate = true;
  geometry.computeVertexNormals();

  // Studio-lit porcelain look: soft environment reflections plus a clearcoat highlight.
  const material = new MeshPhysicalMaterial({
    color,
    roughness: 0.36,
    metalness: 0,
    clearcoat: 0.4,
    clearcoatRoughness: 0.45,
    envMapIntensity: 0.9,
  });

  return new Mesh(geometry, material);
}

type Placement = {
  x: number;
  y: number;
  z: number;
  scale: number;
};

type PebbleSpec = {
  radius: number;
  color: number;
  spin: number;
  bob: number;
  phase: number;
  desktop: Placement;
  mobile: Placement;
};

type ScenePebble = {
  mesh: Mesh;
  spec: PebbleSpec;
  baseX: number;
  baseY: number;
};

const PEBBLE_SPECS: PebbleSpec[] = [
  {
    // Large anchor form
    radius: 2.2,
    color: 0xe8e2dc,
    spin: 0.07,
    bob: 0.07,
    phase: 0,
    desktop: { x: 3.5, y: 0.95, z: 0, scale: 1.08 },
    mobile: { x: 1.3, y: 2.45, z: 0, scale: 0.64 },
  },
  {
    // Medium lower-left form
    radius: 1.5,
    color: 0xdfe4ec,
    spin: -0.09,
    bob: 0.06,
    phase: 1.7,
    desktop: { x: -3.55, y: -2.1, z: -1.1, scale: 1.0 },
    mobile: { x: -1.12, y: -2.45, z: -1.2, scale: 0.64 },
  },
  {
    // Small upper-left form behind hero/cards
    radius: 1.0,
    color: 0xece7e1,
    spin: 0.11,
    bob: 0.05,
    phase: 3.1,
    desktop: { x: -1.75, y: 2.0, z: -1.8, scale: 0.82 },
    mobile: { x: -0.72, y: 0.55, z: -2.2, scale: 0.52 },
  },
  {
    // Tiny lower-center form behind forms/composer
    radius: 0.8,
    color: 0xe3e8ef,
    spin: -0.12,
    bob: 0.045,
    phase: 4.6,
    desktop: { x: 1.55, y: -2.35, z: -1.9, scale: 0.82 },
    mobile: { x: 0.68, y: -0.95, z: -2.0, scale: 0.44 },
  },
];

export function AmbientBackground() {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "low-power",
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.appendChild(renderer.domElement);

    const scene = new Scene();
    const camera = new PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(0, 0, 9);

    // Soft studio environment (like a Blender world/HDRI) for smooth, seamless reflections.
    const pmrem = new PMREMGenerator(renderer);
    const environment = pmrem.fromScene(new RoomEnvironment(), 0.06);
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.8;
    pmrem.dispose();

    const ambient = new AmbientLight(0xffffff, 0.25);
    const hemisphere = new HemisphereLight(0xffffff, 0xd6d6db, 0.65);
    const keyLight = new DirectionalLight(0xffffff, 2.3);
    keyLight.position.set(5, 8, 6);
    const fillLight = new DirectionalLight(0xffffff, 0.35);
    fillLight.position.set(-6, -3, 4);
    const rimLight = new DirectionalLight(0xffffff, 1.5);
    rimLight.position.set(-2, 5, -6);
    scene.add(ambient, hemisphere, keyLight, fillLight, rimLight);

    const pebbles: ScenePebble[] = PEBBLE_SPECS.map((spec) => {
      const mesh = makePebble(spec.radius, spec.color);
      scene.add(mesh);
      return { mesh, spec, baseX: spec.desktop.x, baseY: spec.desktop.y };
    });

    const pointer = new Vector2();
    let frame = 0;
    let elapsed = 0;
    let previous = performance.now();
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const layout = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (!width || !height) {
        return;
      }

      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();

      const compact = camera.aspect < 0.85;
      for (const pebble of pebbles) {
        const target = compact ? pebble.spec.mobile : pebble.spec.desktop;
        pebble.baseX = target.x;
        pebble.baseY = target.y;
        pebble.mesh.position.set(target.x, target.y, target.z);
        pebble.mesh.scale.setScalar(target.scale);
      }
    };

    const applyMotion = (time: number) => {
      for (const pebble of pebbles) {
        const { spec, mesh } = pebble;
        mesh.rotation.y = time * spec.spin + spec.phase;
        mesh.rotation.x = Math.sin(time * 0.16 + spec.phase) * 0.1;
        mesh.rotation.z = Math.cos(time * 0.13 + spec.phase) * 0.06;
        mesh.position.x = pebble.baseX + Math.sin(time * 0.12 + spec.phase * 1.3) * spec.bob * 0.6;
        mesh.position.y = pebble.baseY + Math.sin(time * 0.2 + spec.phase) * spec.bob;
      }
    };

    const renderFrame = (now: number) => {
      const delta = Math.min(now - previous, 64);
      previous = now;
      elapsed += delta;

      applyMotion(elapsed / 1000);

      camera.position.x += (pointer.x - camera.position.x) * 0.018;
      camera.position.y += (pointer.y - camera.position.y) * 0.018;
      camera.lookAt(0, 0, 0);

      renderer.render(scene, camera);
      frame = window.requestAnimationFrame(renderFrame);
    };

    const handlePointerMove = (event: PointerEvent) => {
      pointer.x = (event.clientX / window.innerWidth - 0.5) * 0.55;
      pointer.y = -(event.clientY / window.innerHeight - 0.5) * 0.45;
    };

    const resizeObserver = new ResizeObserver(layout);
    resizeObserver.observe(container);
    layout();

    if (reduceMotion) {
      applyMotion(0);
      renderer.render(scene, camera);
    } else {
      window.addEventListener("pointermove", handlePointerMove, { passive: true });
      frame = window.requestAnimationFrame(renderFrame);
    }

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", handlePointerMove);
      resizeObserver.disconnect();
      for (const pebble of pebbles) {
        pebble.mesh.geometry.dispose();
        (pebble.mesh.material as MeshPhysicalMaterial).dispose();
      }
      environment.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={containerRef} className="ambient-background" aria-hidden="true" />;
}
