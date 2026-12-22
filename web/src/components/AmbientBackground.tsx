import { useEffect, useRef } from "react";
import {
  ACESFilmicToneMapping,
  AmbientLight,
  DirectionalLight,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferAttribute,
} from "three";

function organicNoise(x: number, y: number, z: number) {
  return (
    Math.sin(x * 1.7 + y * 2.1) * 0.5 +
    Math.sin(y * 2.3 + z * 1.3) * 0.3 +
    Math.sin(z * 1.9 + x * 1.1) * 0.2
  );
}

function makePebble(radius: number, color: number, opacity: number) {
  const geometry = new IcosahedronGeometry(radius, 4);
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

  const material = new MeshStandardMaterial({
    color,
    roughness: 0.92,
    metalness: 0.02,
    transparent: opacity < 1,
    opacity,
  });

  return new Mesh(geometry, material);
}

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
    renderer.toneMappingExposure = 1.15;
    container.appendChild(renderer.domElement);

    const scene = new Scene();
    const camera = new PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(0, 0, 9);

    const ambient = new AmbientLight(0xffffff, 0.55);
    const hemisphere = new HemisphereLight(0xffffff, 0xc7c7cc, 1.15);
    const keyLight = new DirectionalLight(0xffffff, 2.8);
    keyLight.position.set(5, 8, 6);
    const fillLight = new DirectionalLight(0xffffff, 0.55);
    fillLight.position.set(-6, -3, 4);
    const rimLight = new DirectionalLight(0xffffff, 1.25);
    rimLight.position.set(-2, 5, -6);
    scene.add(ambient, hemisphere, keyLight, fillLight, rimLight);

    const mainPebble = makePebble(2.2, 0xe4e4e7, 1);
    const smallPebble = makePebble(1.25, 0xf1f1f3, 0.9);
    scene.add(mainPebble, smallPebble);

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

      if (camera.aspect < 0.85) {
        mainPebble.position.set(1.15, 2.05, 0);
        mainPebble.scale.setScalar(0.88);
        smallPebble.position.set(-1.35, -2.55, -1.2);
        smallPebble.scale.setScalar(0.82);
      } else {
        mainPebble.position.set(3.15, 0.85, 0);
        mainPebble.scale.setScalar(1.15);
        smallPebble.position.set(-3.1, -2.1, -1.4);
        smallPebble.scale.setScalar(1);
      }
    };

    const renderFrame = (now: number) => {
      const delta = Math.min(now - previous, 64);
      previous = now;
      elapsed += delta;

      const time = elapsed / 1000;
      mainPebble.rotation.y = time * 0.075;
      mainPebble.rotation.x = Math.sin(time * 0.16) * 0.09;
      mainPebble.rotation.z = Math.cos(time * 0.13) * 0.05;
      smallPebble.rotation.y = -time * 0.095;
      smallPebble.rotation.x = Math.cos(time * 0.12) * 0.1;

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
      renderer.render(scene, camera);
    } else {
      window.addEventListener("pointermove", handlePointerMove, { passive: true });
      frame = window.requestAnimationFrame(renderFrame);
    }

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", handlePointerMove);
      resizeObserver.disconnect();
      mainPebble.geometry.dispose();
      mainPebble.material.dispose();
      smallPebble.geometry.dispose();
      smallPebble.material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={containerRef} className="ambient-background" aria-hidden="true" />;
}
