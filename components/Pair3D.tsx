"use client";
import { useEffect, useRef } from "react";
import { follow, linkGeometry, linkMetal, mount, PITCH, smooth, studioLight } from "@/lib/chain3d";

/** Two links that swing together and lock as their panel scrolls into view. Drawn without a background of its own. */
export function Pair3D({ className }: { className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => mount(box.current!, { alpha: true }, (kit, gl) => {
    const { T } = kit, host = box.current!;
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(30, 1, 0.1, 60);
    const studio = studioLight(kit, gl, 0x8ea4ee);
    scene.environment = studio.env;
    const key = new T.DirectionalLight(0xffffff, 2.4); key.position.set(-3, 6, 6);
    const back = new T.DirectionalLight(0x86a8ff, 1.6); back.position.set(4, -5, 2);
    scene.add(key, back);
    const shape = linkGeometry(kit, 32), night = linkMetal(kit, false), ice = linkMetal(kit, false);
    night.color.set(0x0c1233); night.roughness = 0.2; night.envMapIntensity = 1.2;
    ice.color.set(0xf4f7ff); ice.metalness = 0.55; ice.roughness = 0.18; ice.envMapIntensity = 1.35;
    const pair = [new T.Mesh(shape, night), new T.Mesh(shape, ice)], all = new T.Group();
    all.add(...pair); scene.add(all);
    const pointer = follow();
    let seen = 0;
    return {
      draw: (time, dt) => {
        const b = host.getBoundingClientRect(), aim = smooth(0.15, 1.05, (innerHeight - b.top) / b.height);
        seen += ((dt ? aim : time ? 1 : 0) - seen) * (dt ? 1 - Math.exp(-dt * 6) : 1);
        pointer.step(dt);
        const apart = 1 - seen;
        pair.forEach((m, i) => {
          const side = i ? 1 : -1;
          m.position.set(side * (PITCH / 2 + apart * 2.6), side * apart * 0.9, apart * 0.8);
          m.rotation.set((i ? Math.PI / 2 : 0) + 0.32 + side * apart * 2.8 + Math.sin(time * 0.8 + i) * 0.05, side * apart * 0.8, side * apart * 0.5);
        });
        all.rotation.set(0.18 + pointer.eye.y * 0.25, -0.42 + pointer.eye.x * 0.4 + Math.sin(time * 0.4) * 0.12, 0.2);
        gl.render(scene, camera);
      },
      size: (w, h) => { gl.setSize(w, h); camera.aspect = w / h; camera.position.set(0, 0, Math.max(7.2, 9.6 / camera.aspect)); camera.updateProjectionMatrix(); },
      dispose: () => { pointer.stop(); for (const it of [shape, night, ice, studio]) it.dispose(); },
    };
  }), []);
  return <div ref={box} className={className} aria-hidden="true" />;
}
