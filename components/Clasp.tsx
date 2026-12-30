"use client";
import { useEffect, useRef } from "react";
import type { WebGLRenderer } from "three";
import { glowing, INKS, linkGeometry, linkMetal, loadKit, PITCH, smooth, studioLight, type Kit } from "@/lib/chain3d";

export type Phase = "wait" | "arrive" | "close" | "open" | "off";
/** How long each part lasts, in seconds. */
export const LASTS = { arrive: 1.5, close: 0.5, open: 0.72 };

type Stage = { draw: (phase: Phase, since: number, time: number) => void; size: () => void; dispose: () => void };

/** Two links fly in, lock with a flash, and the camera dives through the first one to reach the page. */
function stageOf(kit: Kit, gl: WebGLRenderer, cover: HTMLElement): Stage {
  const { T } = kit;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(36, 1, 0.05, 60);
  const studio = studioLight(kit, gl);
  scene.environment = studio.env;
  scene.background = new T.Color(0x05070b); // set on the scene, so it goes through the same colour steps as the metal
  const key = new T.DirectionalLight(0xdce6ff, 1.2); key.position.set(2, 6, 7);
  const spark = new T.PointLight(0x9db0ff, 0, 14); spark.position.set(0, 0, 1.4);
  scene.add(key, spark);
  const shape = linkGeometry(kit, 28), metal = linkMetal(kit), heat = new T.InstancedBufferAttribute(new Float32Array(2), 1);
  shape.setAttribute("heat", heat);
  const pair = new T.InstancedMesh(shape, metal, 2);
  pair.frustumCulled = false;
  [INKS[0], INKS[1]].forEach((c, i) => pair.setColorAt(i, new T.Color(c)));
  scene.add(pair);

  // Sparks thrown out where the two links meet.
  const M = 90, chip = new T.TetrahedronGeometry(0.03), chipMetal = new T.MeshBasicMaterial({ color: new T.Color(0xbfd0ff).multiplyScalar(2.2) });
  const chips = new T.InstancedMesh(chip, chipMetal, M);
  chips.frustumCulled = false;
  scene.add(chips);
  const rnd = (i: number, k: number) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
  const throws = Array.from({ length: M }, (_, i) => { const a = rnd(i, 1) * 6.283, b = (rnd(i, 2) - 0.5) * 2, r = Math.sqrt(1 - b * b), v = 1.2 + rnd(i, 3) ** 2 * 7; return new T.Vector3(Math.cos(a) * r * v, Math.sin(a) * r * v, b * v); });

  const post = glowing(kit, gl, scene, camera, 0.45);
  const o = new T.Object3D(), half = PITCH / 2, view = Math.tan((18 * Math.PI) / 180);
  let w = 1, h = 1, back = 7;
  const back3 = (t: number) => { const c = 1.35, u = t - 1; return 1 + (c + 1) * u ** 3 + c * u ** 2; }; // overshoots a little, like metal catching

  const draw = (phase: Phase, since: number, time: number) => {
    const fast = phase === "close", meet = fast ? 0.34 : 0.95;
    const t = phase === "open" ? 1 : Math.min(1, since / meet), into = phase === "open" ? 1 : back3(t);
    const after = phase === "open" ? 9 : Math.max(0, since - meet), hit = t < 1 ? 0 : Math.exp(-after * 6);
    const dive = phase === "open" ? Math.min(1, since / LASTS.open) : 0, deep = dive ** 2.4;
    const far = (1 - into) * (fast ? 5 : 8.5), calm = phase === "open" ? 1 - smooth(0, 0.3, dive) : 1;
    const idle = Math.sin(time * 1.1) * 0.05 * calm;
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      o.position.set(side * (half + far), (1 - into) * side * (fast ? 0.4 : 1.6), (1 - into) * (fast ? 0.5 : 2.2));
      // The first link ends up facing the camera, so there is a clear way through it.
      o.rotation.set((i ? Math.PI / 2 - 0.12 : 0.34 * calm) + (1 - into) * side * (fast ? 1.6 : 4.2) + idle, (1 - into) * side * (fast ? 0.6 : 1.5) + 0.12 * calm, (1 - into) * side * 0.7 + 0.1 * calm);
      o.scale.setScalar(1); o.updateMatrix(); pair.setMatrixAt(i, o.matrix);
      heat.setX(i, 0.14 + hit * 2.4 + smooth(0, 1, into) * 0.12);
    }
    pair.instanceMatrix.needsUpdate = heat.needsUpdate = true;
    for (let i = 0; i < M; i++) {
      const life = after > 1 ? 0 : after;
      o.position.copy(throws[i]).multiplyScalar(life * (1 - life * 0.4)); o.position.y -= life * life * 1.6;
      o.rotation.set(i + life * 9, i * 2 + life * 7, 0);
      o.scale.setScalar(life ? Math.max(1e-4, (0.4 + rnd(i, 4)) * (1 - life * 1.4)) : 1e-4);
      o.updateMatrix(); chips.setMatrixAt(i, o.matrix);
    }
    chips.instanceMatrix.needsUpdate = true;
    spark.intensity = hit * 90; post.bloom.strength = 0.45 + hit * 0.7;

    const aimX = -half * smooth(0, 0.6, dive), jolt = hit * 0.07;
    camera.position.set(aimX + Math.sin(time * 57) * jolt, Math.sin(time * 63) * jolt, back + (phase === "arrive" ? (1 - smooth(0, meet, since)) * 2.4 : 0) - (back - 0.3) * deep);
    camera.lookAt(camera.position.x, camera.position.y, 0);
    post.composer.render();

    // Cut the cover away exactly where the first link is hollow: the page shows through it, framed by the metal.
    if (phase === "open") {
      const px = h / 2 / (view * camera.position.z), grow = smooth(0, 0.28, dive);
      const x = w / 2 + (-half - 0.1 - camera.position.x) * px, y = h / 2 + camera.position.y * px, r = 0.31 * px * grow, long = 0.4 * px * grow;
      cover.style.clipPath = `path(evenodd, "M0 0H${w}V${h}H0Z M${x - long} ${y - r}H${x + long}A${r} ${r} 0 0 1 ${x + long} ${y + r}H${x - long}A${r} ${r} 0 0 1 ${x - long} ${y - r}Z")`;
    } else cover.style.clipPath = "";
  };
  return {
    draw,
    size: () => {
      w = innerWidth; h = innerHeight; back = w > h ? 7.4 : 10.5;
      gl.setSize(w, h); post.composer.setPixelRatio(gl.getPixelRatio()); post.composer.setSize(w, h);
      camera.aspect = w / h; camera.updateProjectionMatrix();
    },
    dispose: () => { for (const it of [shape, metal, pair, chip, chipMetal, chips, studio, post, gl]) it.dispose(); gl.domElement.remove(); },
  };
}

/** The curtain for the first visit and for moves between pages. Without WebGL it is a plain fade. */
export function Clasp({ phase, onReady }: { phase: Phase; onReady: () => void }) {
  const cover = useRef<HTMLDivElement>(null);
  const play = useRef<(phase: Phase) => void>(null);
  const now = useRef(phase);
  now.current = phase;
  const ready = useRef(onReady);
  ready.current = onReady;

  useEffect(() => {
    let gone = false, stop = () => {};
    const host = cover.current!;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { ready.current(); return; }
    void loadKit().then((kit) => {
      if (gone) return;
      let gl: WebGLRenderer;
      try { gl = new kit.T.WebGLRenderer({ antialias: true, powerPreference: "high-performance" }); } catch { ready.current(); return; }
      gl.setPixelRatio(Math.min(devicePixelRatio, 1.5));
      gl.toneMapping = kit.T.ACESFilmicToneMapping;
      const stage = stageOf(kit, gl, host);
      host.append(gl.domElement);
      stage.size(); stage.draw("arrive", 0, 0);
      addEventListener("resize", stage.size);
      let from = 0, playing: Phase = "off";
      const frame = (ms: number) => { const time = ms / 1000; if (!from) from = time; stage.draw(playing, time - from, time); };
      play.current = (next) => {
        playing = next; from = 0;
        const moving = next === "arrive" || next === "close" || next === "open";
        gl.setAnimationLoop(moving ? frame : null);
        if (!moving) host.style.clipPath = "";
      };
      stop = () => { gl.setAnimationLoop(null); removeEventListener("resize", stage.size); stage.dispose(); play.current = null; };
      play.current(now.current);
      ready.current();
    }, () => ready.current());
    return () => { gone = true; stop(); };
  }, []);
  useEffect(() => { play.current?.(phase); }, [phase]);
  return <div ref={cover} className="clasp" data-phase={phase} aria-hidden="true" />;
}
