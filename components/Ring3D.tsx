"use client";
import { useEffect, useRef, type RefObject } from "react";
import { follow, glowing, INKS, linkGeometry, linkMetal, mount, PITCH, studioLight } from "@/lib/chain3d";

const LINKS = 20, ROUND = PITCH / (2 * Math.sin(Math.PI / LINKS)); // the ring closes with every link in place
export const STOPS = 5;
/** Where a stop sits before the scene is ready, in percent of the box. */
export const resting = (i: number) => { const a = (i / STOPS) * Math.PI * 2; return { left: `${(50 + Math.sin(a) * 36).toFixed(2)}%`, top: `${(50 - Math.cos(a) * 36).toFixed(2)}%` }; };

/** The economy wheel's chain: a closed ring of links with five medallions. The labels are real buttons that it carries along. */
export function Ring3D({ at, labels }: { at: number; labels: RefObject<(HTMLElement | null)[]> }) {
  const box = useRef<HTMLDivElement>(null);
  const chosen = useRef(at);
  chosen.current = at;
  useEffect(() => mount(box.current!, { ratio: 1.6 }, (kit, gl) => {
    const { T } = kit, host = box.current!;
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(28, 1, 0.1, 90);
    const studio = studioLight(kit, gl);
    scene.environment = studio.env;
    const key = new T.DirectionalLight(0xdce6ff, 1.3); key.position.set(-4, 8, 9);
    const lamp = new T.PointLight(0x7d8bff, 22, 12);
    const ring = new T.Group();
    scene.add(key, lamp, ring);

    const shape = linkGeometry(kit), metal = linkMetal(kit), heat = new T.InstancedBufferAttribute(new Float32Array(LINKS), 1);
    shape.setAttribute("heat", heat);
    const links = new T.InstancedMesh(shape, metal, LINKS);
    links.frustumCulled = false;
    for (let i = 0; i < LINKS; i++) links.setColorAt(i, new T.Color(INKS[i % 4]));
    ring.add(links);

    // A medallion: a dished face in a polished rim.
    const profile = [[0, 0.12], [1.18, 0.12], [1.3, 0.2], [1.42, 0.26], [1.55, 0.2], [1.6, 0], [1.55, -0.2], [0, -0.22]].map(([x, y]) => new T.Vector2(x, y));
    const body = new T.LatheGeometry(profile, 72).rotateX(Math.PI / 2), edge = new T.TorusGeometry(1.44, 0.055, 14, 90).translate(0, 0, 0.25);
    const dark = new T.Color(0x1d2748), lit = new T.Color(0x86a8ff);
    const medals = Array.from({ length: STOPS }, () => {
      const face = new T.MeshPhysicalMaterial({ color: dark, metalness: 0.6, roughness: 0.42, clearcoat: 0.8, clearcoatRoughness: 0.22, envMapIntensity: 0.9 });
      const line = new T.MeshStandardMaterial({ color: 0x9fb4e6, metalness: 1, roughness: 0.2, emissive: 0x6f8cff, emissiveIntensity: 0.2 });
      const group = new T.Group(); group.add(new T.Mesh(body, face), new T.Mesh(edge, line));
      scene.add(group);
      return { group, face, line, on: 0 };
    });

    const pointer = follow(), post = glowing(kit, gl, scene, camera, 0.3);
    const o = new T.Object3D(), spot = new T.Vector3(), out = new T.Vector3();
    let spin = 0, w = 1, h = 1, big = 1;
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    return {
      draw: (time, dt) => {
        pointer.step(dt); spin -= dt * 0.055;
        const b = host.getBoundingClientRect(), passing = Math.max(-1, Math.min(1, (b.top + b.height / 2 - innerHeight / 2) / innerHeight));
        ring.rotation.set(-0.3 - passing * 0.45 + pointer.eye.y * 0.12, pointer.eye.x * 0.2, 0);
        ring.updateMatrixWorld();
        const wave = Math.PI / 2 - time * 0.75; // light runs round the way the money goes
        for (let i = 0; i < LINKS; i++) {
          const a = (i / LINKS) * Math.PI * 2 + spin;
          o.position.set(Math.cos(a) * ROUND, Math.sin(a) * ROUND, 0);
          o.rotation.set(0, 0, a + Math.PI / 2); o.rotateX((i % 2) * Math.PI / 2 + 0.24 + Math.sin(time * 0.5 + i) * 0.05);
          o.updateMatrix(); links.setMatrixAt(i, o.matrix);
          const near = wrap(a - wave);
          heat.setX(i, 0.06 + 1.5 * Math.exp(-((near / 0.24) ** 2)) + (near > 0 && near < 1.6 ? 0.5 * Math.exp(-near * 2.2) : 0));
        }
        links.instanceMatrix.needsUpdate = heat.needsUpdate = true;
        medals.forEach((m, i) => {
          const a = Math.PI / 2 - (i / STOPS) * Math.PI * 2, on = i === chosen.current ? 1 : 0;
          m.on += (on - m.on) * (dt ? 1 - Math.exp(-dt * 9) : 1);
          spot.set(Math.cos(a) * ROUND, Math.sin(a) * ROUND, 1.35); ring.localToWorld(spot); // clear of the links behind
          m.group.position.copy(spot); m.group.position.z += m.on * 0.5;
          m.group.scale.setScalar(big * (1 + m.on * 0.14));
          m.group.lookAt(camera.position); m.group.rotateY(Math.sin(time * 0.6 + i * 1.7) * 0.09 + pointer.eye.x * 0.12); m.group.rotateX(Math.cos(time * 0.5 + i) * 0.07);
          m.face.color.lerpColors(dark, lit, m.on); m.face.metalness = 0.6 - m.on * 0.45;
          const pass = Math.exp(-((wrap(a - wave) / 0.22) ** 2));
          m.line.emissiveIntensity = 0.2 + pass * 2.6 + m.on * 0.8;
          if (on) lamp.position.set(spot.x * 0.72, spot.y * 0.72, spot.z + 2.6);
          const label = labels.current?.[i];
          if (label) { out.copy(m.group.position).project(camera); label.style.transform = `translate(-50%, -50%) translate(${((out.x + 1) * w / 2).toFixed(1)}px, ${((1 - out.y) * h / 2).toFixed(1)}px) scale(${(1 + m.on * 0.08).toFixed(3)})`; label.style.left = label.style.top = "0"; }
        });
        post.composer.render();
      },
      size: (width, height) => {
        w = width; h = height; big = w < 460 ? 1.2 : 1;
        camera.aspect = w / h; camera.position.set(0, 0, 34); camera.updateProjectionMatrix();
        post.composer.setPixelRatio(gl.getPixelRatio()); post.composer.setSize(w, h);
        camera.updateMatrixWorld();
      },
      dispose: () => { pointer.stop(); for (const it of [shape, metal, links, body, edge, studio, post, ...medals.flatMap((m) => [m.face, m.line])]) it.dispose(); },
    };
  }), [labels]);
  return <div ref={box} className="ring3d" aria-hidden="true" />;
}
