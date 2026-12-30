import type { BufferGeometry, Camera, Color, Scene, Texture, WebGLRenderer } from "three";
import { curtainUp, hold } from "./stage";

/** Everything the 3D scenes share: the link, its metal, the studio that lights it, and mounting on a page. */
const load = async () => {
  const [T, { EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
    import("three"),
    import("three/examples/jsm/postprocessing/EffectComposer.js"),
    import("three/examples/jsm/postprocessing/RenderPass.js"),
    import("three/examples/jsm/postprocessing/UnrealBloomPass.js"),
    import("three/examples/jsm/postprocessing/OutputPass.js"),
  ]);
  return { T, EffectComposer, RenderPass, UnrealBloomPass, OutputPass };
};
export type Kit = Awaited<ReturnType<typeof load>>;
let kit: Promise<Kit> | undefined;
export const loadKit = () => (kit ??= load());

export const R = 0.5, S = 0.62, TUBE = 0.17;  // end radius, half the straight side, and thickness of a link
export const PITCH = 2 * (S + R) - 0.36;      // from one link's middle to the next
export const INKS = [0x7b9bff, 0xe4ecf8, 0x5d57e6, 0x9fb0cc];
export const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const LENGTH = 4 * S + 2 * Math.PI * R;

/** The middle line of a link and its outward direction, at t from 0 to 1. */
function spine(t: number) {
  const side = 2 * S, arc = Math.PI * R;
  let d = (((t % 1) + 1) % 1) * LENGTH;
  if (d < side) return [-S + d, -R, 0, -1];
  if ((d -= side) < arc) return [S + R * Math.sin(d / R), -R * Math.cos(d / R), Math.sin(d / R), -Math.cos(d / R)];
  if ((d -= arc) < side) return [S - d, R, 0, 1];
  d -= side;
  return [-S - R * Math.sin(d / R), R * Math.cos(d / R), -Math.sin(d / R), Math.cos(d / R)];
}

export function linkGeometry({ T }: Kit, around = 20) {
  class Loop extends T.Curve<InstanceType<typeof T.Vector3>> {
    override getPoint(t: number, out = new T.Vector3()) { const [x, y] = spine(t); return out.set(x, y, 0); }
  }
  return new T.TubeGeometry(new Loop(), 96, TUBE, around, true);
}

/** Polished metal. With `heat`, each instance carries its own glow in a `heat` attribute. */
export function linkMetal({ T }: Kit, heat = true) {
  const metal = new T.MeshPhysicalMaterial({ metalness: 1, roughness: 0.17, clearcoat: 0.6, clearcoatRoughness: 0.1, envMapIntensity: 1.05 });
  if (heat) metal.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float heat; varying float vHeat;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvHeat = heat;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vHeat;")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\nfloat edge = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 1.7);\ntotalEmissiveRadiance += mix(vec3(.22, .34, 1.0), vec3(.72, .5, 1.0), edge) * vHeat * (.18 + 1.5 * edge);");
  };
  return metal;
}

/** Light comes from a dark studio with a few long panels, so the metal shows clean streaks. `sky` brightens the room. */
export function studioLight({ T }: Kit, gl: WebGLRenderer, sky?: number): { env: Texture; dispose: () => void } {
  const studio = new T.Scene(), panel = new T.PlaneGeometry(1, 1);
  if (sky !== undefined) studio.background = new T.Color(sky);
  const panels: [number, number, number, number, number, number, number][] = [
    [0xdfe9ff, 5, 0, 9, 0, 16, 1.4], [0x5b7dff, 4, -10, 1, 3, 2, 13], [0x7a5cff, 3.4, 10, -2, 2, 1.8, 13],
    [0xffffff, 3, 3, 3, 11, 9, 0.5], [0x2b3cff, 1.4, 0, -9, 0, 14, 2.4], [0xffc29a, 3, 8, 5, -6, 3, 1],
  ];
  const lamps = panels.map(([color, power, x, y, z, w, h]) => {
    const lamp = new T.Mesh(panel, new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(power), side: T.DoubleSide }));
    lamp.position.set(x, y, z); lamp.lookAt(0, 0, 0); lamp.scale.set(w, h, 1);
    studio.add(lamp);
    return lamp;
  });
  const pm = new T.PMREMGenerator(gl), env = pm.fromScene(studio, 0.015).texture;
  for (const lamp of lamps) lamp.material.dispose();
  panel.dispose();
  return { env, dispose: () => { env.dispose(); pm.dispose(); } };
}

/** Render, glow, tone map. The page shows the result with "screen" blending, so black adds nothing. */
export function glowing({ T, EffectComposer, RenderPass, UnrealBloomPass, OutputPass }: Kit, gl: WebGLRenderer, scene: Scene, camera: Camera, strength = 0.34) {
  const composer = new EffectComposer(gl), bloom = new UnrealBloomPass(new T.Vector2(256, 256), strength, 0.55, 1), out = new OutputPass();
  composer.addPass(new RenderPass(scene, camera)); composer.addPass(bloom); composer.addPass(out);
  return { composer, bloom, dispose: () => { bloom.dispose(); out.dispose(); composer.dispose(); } };
}

/**
 * One link cut into interlocking shards. They fit together exactly until `burst` rises above 0, so it can stand in
 * for a whole link. `crack` lights the cuts one after another first.
 */
export function brokenLink({ T }: Kit) {
  const ALONG = 17, ROUND = 3, FINE = 8;
  const rnd = (i: number, k: number) => { const v = Math.sin(i * 91.7 + k * 47.3 + 3.1) * 43758.5453; return v - Math.floor(v); };
  const out: Record<"position" | "normal" | "mid" | "axis" | "kick" | "cell" | "kind", number[]> = { position: [], normal: [], mid: [], axis: [], kick: [], cell: [], kind: [] };
  const at = (t: number, phi: number, r: number) => { const [x, y, nx, ny] = spine(t); return [x + nx * Math.cos(phi) * r, y + ny * Math.cos(phi) * r, Math.sin(phi) * r]; };
  const radial = (t: number, phi: number) => { const [, , nx, ny] = spine(t); return [nx * Math.cos(phi), ny * Math.cos(phi), Math.sin(phi)]; };
  // Neighbours share these two functions for their common edge, so there is never a gap between them.
  const cut = (j: number, phi: number) => { const n = j % ALONG; return (j + 0.2 * Math.sin(phi + rnd(n, 1) * 6.3) + 0.13 * Math.sin(phi * 3 + rnd(n, 2) * 6.3) + 0.07 * Math.sin(phi * 7 + rnd(n, 3) * 6.3)) / ALONG; };
  const seam = (j: number, k: number, a: number) => { const n = k % ROUND; return rnd(j, 4) * 6.3 + ((k + 0.32 * (rnd(j, 5 + n) - 0.5) + 0.1 * Math.sin(a * 7 + n * 2 + j)) / ROUND) * Math.PI * 2; };

  const add = (points: number[][], normals: number[][] | null, cells: number[][], piece: { mid: number[]; axis: number[]; kick: number[]; order: number }, inner: number) => {
    let flat: number[] | null = null;
    if (!normals) {
      const [p, q, r] = points, u = q.map((v, i) => v - p[i]), w = r.map((v, i) => v - p[i]);
      flat = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const size = Math.hypot(...flat);
      if (size < 1e-9) return;
      flat = flat.map((v) => v / size);
    }
    points.forEach((p, i) => {
      out.position.push(...p); out.normal.push(...(normals ? normals[i] : flat!)); out.cell.push(...cells[i]);
      out.mid.push(...piece.mid); out.axis.push(...piece.axis); out.kick.push(...piece.kick); out.kind.push(inner, piece.order);
    });
  };
  const throwOf = (mid: number[], i: number, speed: number) => {
    const dir = [mid[0] * 0.75 + (rnd(i, 11) - 0.5) * 1.5, mid[1] * 1.5 + (rnd(i, 12) - 0.4) * 1.3, (rnd(i, 13) - 0.32) * 2];
    const size = Math.hypot(...dir) || 1;
    return dir.map((v) => (v / size) * speed);
  };
  const axisOf = (i: number, spin: number) => {
    const v = [rnd(i, 14) - 0.5, rnd(i, 15) - 0.5, rnd(i, 16) - 0.5], size = Math.hypot(...v) || 1;
    return v.map((n) => (n / size) * spin);
  };

  for (let j = 0; j < ALONG; j++) for (let k = 0; k < ROUND; k++) {
    const id = j * ROUND + k;
    const where = (a: number, b: number): [number, number] => { const phi = seam(j, k, a) + (seam(j, k + 1, a) - seam(j, k, a)) * b; return [cut(j, phi) + (cut(j + 1, phi) - cut(j, phi)) * a, phi]; };
    const [mt, mp] = where(0.5, 0.5), mid = at(mt, mp, TUBE * 0.55);
    // Cuts open first at the top middle of the link, where the pull is greatest.
    const order = Math.min(1, Math.hypot(mid[0], mid[1] - R) / 1.5) * 0.75 + rnd(id, 17) * 0.25;
    const piece = { mid, axis: axisOf(id, 2 + rnd(id, 18) * 7), kick: throwOf(mid, id, 0.8 + rnd(id, 19) ** 2 * 3), order };
    const quad = (f: (u: number, v: number) => { p: number[]; n?: number[]; c: number[] }, nu: number, nv: number, inner: number) => {
      for (let i = 0; i < nu; i++) for (let m = 0; m < nv; m++) {
        const [A, B, C, D] = [f(i / nu, m / nv), f((i + 1) / nu, m / nv), f((i + 1) / nu, (m + 1) / nv), f(i / nu, (m + 1) / nv)];
        for (const tri of [[A, B, C], [A, C, D]]) add(tri.map((v) => v.p), A.n ? tri.map((v) => v.n!) : null, tri.map((v) => v.c), piece, inner);
      }
    };
    quad((a, b) => { const [t, phi] = where(a, b); return { p: at(t, phi, TUBE), n: radial(t, phi), c: [a, b] }; }, FINE, FINE, 0);
    for (const end of [0, 1]) quad((r, b) => { const [t, phi] = where(end, b); return { p: at(t, phi, TUBE * r), c: [end, b] }; }, 2, FINE, 1);
    for (const end of [0, 1]) quad((a, r) => { const [t, phi] = where(a, end); return { p: at(t, phi, TUBE * r), c: [a, end] }; }, FINE, 2, 1);
  }
  // Splinters wait inside the metal and only show once it opens.
  for (let i = 0; i < 260; i++) {
    const mid = at(rnd(i, 21), rnd(i, 22) * 6.3, rnd(i, 23) * TUBE * 0.5), size = 0.008 + rnd(i, 24) ** 3 * 0.034;
    const piece = { mid, axis: axisOf(i + 500, 8 + rnd(i, 25) * 14), kick: throwOf(mid, i + 500, 0.8 + rnd(i, 26) * 4.6), order: 0 };
    const c = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((v) => v.map((n, m) => mid[m] + n * size));
    for (const [p, q, r] of [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]]) add([c[p], c[q], c[r]], null, [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5]], piece, rnd(i, 27) < 0.4 ? 1 : 0);
  }

  const shards: BufferGeometry = new T.BufferGeometry();
  const wide = { position: 3, normal: 3, mid: 3, axis: 3, kick: 3, cell: 2, kind: 2 };
  for (const [name, size] of Object.entries(wide)) shards.setAttribute(name, new T.Float32BufferAttribute(out[name as keyof typeof out], size));

  const live = { crack: { value: 0 }, burst: { value: 0 }, hot: { value: 0 }, drift: { value: 0 } };
  const metal = linkMetal({ T } as Kit, false);
  metal.side = T.DoubleSide;
  metal.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uCrack: live.crack, uBurst: live.burst, uHot: live.hot, uDrift: live.drift });
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>
      attribute vec3 mid, axis, kick; attribute vec2 cell, kind;
      uniform float uCrack, uBurst, uDrift; varying vec2 vCell; varying float vInner, vOpen;
      mat3 about(vec3 v) { float r = length(v); if (r < 1e-4) return mat3(1.); vec3 a = v / r; float c = cos(r), s = sin(r), k = 1. - c;
        return mat3(a.x*a.x*k + c, a.x*a.y*k + a.z*s, a.x*a.z*k - a.y*s, a.x*a.y*k - a.z*s, a.y*a.y*k + c, a.y*a.z*k + a.x*s, a.x*a.z*k + a.y*s, a.y*a.z*k - a.x*s, a.z*a.z*k + c); }`)
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
      float opened = smoothstep(kind.y * .72, kind.y * .72 + .28, uCrack);
      mat3 shardTurn = about(axis * (uBurst + uDrift * min(1., uBurst * 3.)));
      objectNormal = shardTurn * objectNormal; vCell = cell; vInner = kind.x; vOpen = opened;`)
      .replace("#include <begin_vertex>", `vec3 transformed = shardTurn * (position - mid) + mid + normalize(kick) * opened * .012 + kick * uBurst + vec3(0., -.42 * uBurst * uBurst, 0.);`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uHot; varying vec2 vCell; varying float vInner, vOpen;")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
      vec2 near = abs(vCell * 2. - 1.); float line = pow(max(near.x, near.y), 18.) * vOpen;
      totalEmissiveRadiance += (mix(vec3(.3, .45, 1.), vec3(.86, .88, 1.), line) * line * 2.6 * (1. - vInner) + vec3(.09, .13, .95) * vInner * vOpen * 1.3) * uHot;`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .5, vInner);")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(.09, .12, .34), vInner);");
  };
  const mesh = new T.Mesh(shards, metal);
  mesh.frustumCulled = false; mesh.visible = false;
  return { mesh, live, color: metal.color as Color, dispose: () => { shards.dispose(); metal.dispose(); } };
}

export type Act = { draw: (time: number, dt: number) => void; size: (w: number, h: number) => void; dispose: () => void };

/**
 * Puts a scene on the page: builds it when it comes near, draws it only while it can be seen, and cleans up after it.
 * The host gets data-ready once there is a picture, or data-flat when the device has no WebGL.
 */
export function mount(host: HTMLElement, { alpha = false, ratio = 1.75 }: { alpha?: boolean; ratio?: number }, build: (kit: Kit, gl: WebGLRenderer) => Promise<Act> | Act) {
  let gone = false, begun = false, end = () => {};
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const begin = async () => {
    const kit = await loadKit();
    if (gone) return;
    let gl: WebGLRenderer;
    try { gl = new kit.T.WebGLRenderer({ antialias: true, alpha, powerPreference: "high-performance" }); } catch { host.dataset.flat = "true"; return; }
    gl.setPixelRatio(Math.min(devicePixelRatio, Math.min(innerWidth, innerHeight) < 600 ? 1.5 : ratio));
    gl.toneMapping = kit.T.ACESFilmicToneMapping;
    gl.setClearColor(0x000000, alpha ? 0 : 1);
    const act = await build(kit, gl);
    const wipe = () => { act.dispose(); gl.dispose(); gl.domElement.remove(); };
    if (gone) return wipe();
    host.append(gl.domElement);
    const size = () => {
      const { clientWidth: w, clientHeight: h } = host;
      if (!w || !h) return;
      gl.setSize(w, h); act.size(w, h);
      if (still) act.draw(4, 0);
    };
    size();
    act.draw(0, 0); // compiles everything before the curtain rises
    const watch = new ResizeObserver(size); watch.observe(host);
    let seen: IntersectionObserver | undefined;
    if (!still) void curtainUp.then(() => {
      if (gone) return;
      let last = 0;
      seen = new IntersectionObserver(([e]) => gl.setAnimationLoop(e.isIntersecting ? (t) => { act.draw(t / 1000, Math.min(0.05, last ? t / 1000 - last : 0.016)); last = t / 1000; } : null));
      seen.observe(host);
    });
    host.dataset.ready = "true";
    end = () => { gl.setAnimationLoop(null); seen?.disconnect(); watch.disconnect(); wipe(); delete host.dataset.ready; };
  };
  const near = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting || begun) return;
    begun = true; near.disconnect();
    hold(begin());
  }, { rootMargin: "700px" });
  // What is on screen right now is built at once, so the opening knows to wait for it.
  if (host.getBoundingClientRect().top < innerHeight) { begun = true; hold(begin()); } else near.observe(host);
  return () => { gone = true; near.disconnect(); end(); };
}

/** The pointer, eased, from -1 to 1 on each axis. */
export function follow() {
  const aim = { x: 0, y: 0 }, eye = { x: 0, y: 0 };
  const move = (e: PointerEvent) => { aim.x = (e.clientX / innerWidth) * 2 - 1; aim.y = (e.clientY / innerHeight) * 2 - 1; };
  addEventListener("pointermove", move, { passive: true });
  return { eye, step: (dt: number) => { const k = 1 - Math.exp(-dt * 3); eye.x += (aim.x - eye.x) * k; eye.y += (aim.y - eye.y) * k; }, stop: () => removeEventListener("pointermove", move) };
}
