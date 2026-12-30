"use client";
import { useEffect, useRef } from "react";
import type { Hex } from "viem";
import { BUILT_IN, bondSvg, svgUrl } from "@/lib/art";
import { brokenLink, follow, glowing, INKS, linkGeometry, linkMetal, mount, PITCH, smooth, studioLight } from "@/lib/chain3d";

export type Seed = { seed: Hex; palette: Hex; form: number };

/** The chain as a flat drawing, for the moment before WebGL is ready and for devices without it. */
function FlatChain() {
  const inks = ["#86a8ff", "#d6e0ef", "#5a55d6", "#8d9bb3"];
  const at = (t: number) => ({ x: -60 + t * 1320, y: 120 + t * 170 + Math.sin(t * 5.4 + 0.6) * 90 });
  const links = Array.from({ length: 13 }, (_, i) => {
    const t = i / 12, a = at(t - 0.02), b = at(t + 0.02), p = at(t);
    return { ...p, i, turn: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
  });
  return (
    <svg className="flat-chain" viewBox="0 0 1200 640" preserveAspectRatio="xMidYMid slice" fill="none" strokeWidth="19">
      {links.map(({ x, y, i, turn }) => (
        <g key={i} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)})`} stroke={inks[i % 4]}>
          {i % 2 ? <path d="M-62 0H62" strokeLinecap="round" strokeWidth="24" /> : <rect x="-88" y="-40" width="176" height="80" rx="40" />}
        </g>
      ))}
    </svg>
  );
}

const TILES = 8, CELL = 192; // the picture sheet: 8 x 8 bond drawings
const LOCK = 0.66;           // where along the chain the stream is tightest

/** A fixed set of drawings, so the server, the first visit and the tenth all show the same stream. */
function drawings(): Seed[] {
  let x = 0x9e3779b9;
  const byte = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) & 255).toString(16).padStart(2, "0"); };
  return Array.from({ length: TILES * TILES }, (_, i) => {
    const style = BUILT_IN[[0, 1, 3, 5, 1, 3, 0, 4, 3, 1, 5, 2][i % 12]]; // mostly the dark-ground styles
    return { seed: `0x${Array.from({ length: 32 }, byte).join("")}`, palette: style.palette, form: style.form };
  });
}

/**
 * The Everbond chain, with bond pictures streaming along it. Scrolling the hero pulls the chain straight across the
 * middle of the screen until one link cracks and breaks; scrolling back up puts it together again.
 * `live` holds real bonds, newest first: their pictures replace the sample ones, and a new arrival sends a pulse.
 */
export default function Links3D({ live = [] }: { live?: Seed[] }) {
  const box = useRef<HTMLDivElement>(null);
  const feed = useRef<(seeds: Seed[]) => void>(null);
  const latest = useRef(live);
  latest.current = live;
  const first = live[0]?.seed;
  useEffect(() => { feed.current?.(latest.current); }, [first, live.length]);

  useEffect(() => {
    const host = box.current!, hero = host.closest<HTMLElement>(".hero")!;
    return mount(host, {}, async (kit, gl) => {
      const { T } = kit;
      const phone = Math.min(innerWidth, innerHeight) < 600;
      const scene = new T.Scene();
      scene.fog = new T.Fog(0x000000, 10, 25);
      const camera = new T.PerspectiveCamera(36, 1, 0.1, 60);
      const studio = studioLight(kit, gl);
      scene.environment = studio.env;
      const key = new T.DirectionalLight(0xdce6ff, 1.1); key.position.set(3, 7, 6);
      const glow = new T.PointLight(0x7d8bff, 9, 9);
      scene.add(key, glow);

      /* ------------------------------------------------------------ chain */
      const N = 26;
      const link = linkGeometry(kit);
      const heat = new T.InstancedBufferAttribute(new Float32Array(N), 1);
      link.setAttribute("heat", heat);
      const metal = linkMetal(kit);
      const mesh = new T.InstancedMesh(link, metal, N);
      mesh.frustumCulled = false;
      const inks = INKS.map((c) => new T.Color(c));
      const broken = brokenLink(kit);
      broken.mesh.matrixAutoUpdate = false;
      scene.add(mesh, broken.mesh);

      const path = new T.CatmullRomCurve3([[-16, 4.5, -10], [-7.5, 2.9, -3], [-1.6, 2.3, 0.2], [3.2, -0.5, 1.4], [7, -0.9, -1.5], [16, 5, -11]].map(([x, y, z]) => new T.Vector3(x, y, z)));
      path.arcLengthDivisions = 400;
      const pitch = PITCH / path.getLength();

      /* ------------------------------------------------------------ coins */
      const sheet = document.createElement("canvas");
      sheet.width = sheet.height = TILES * CELL;
      const ctx = sheet.getContext("2d")!;
      ctx.fillStyle = "#10151f"; ctx.fillRect(0, 0, sheet.width, sheet.height);
      const pictures = new T.CanvasTexture(sheet);
      pictures.colorSpace = T.SRGBColorSpace;
      pictures.anisotropy = 4;
      const shown = drawings();
      let over = false;
      const paint = async (seeds: Seed[], from: number) => {
        await Promise.all(seeds.map(async (d, k) => {
          const img = new Image();
          img.src = svgUrl(bondSvg(d.seed, d.palette, d.form).replace("<svg ", `<svg width="${CELL}" height="${CELL}" `));
          try { await img.decode(); } catch { return; }
          const i = from + k;
          ctx.drawImage(img, (i % TILES) * CELL, Math.floor(i / TILES) * CELL, CELL, CELL);
        }));
        if (!over) pictures.needsUpdate = true;
      };

      const M = phone ? 200 : 560;
      const disc = new T.CylinderGeometry(1, 1, 0.16, phone ? 24 : 36, 1).rotateX(Math.PI / 2);
      const uv = disc.attributes.uv, normal = disc.attributes.normal;
      for (let i = 0; i < uv.count; i++) if (Math.abs(normal.getZ(i)) < 0.5) uv.setXY(i, 0.03, 0.03); // the rim takes the picture's background
      const tile = new Float32Array(M * 2);
      for (let i = 0; i < M; i++) { const t = (i * 37) % (TILES * TILES); tile[i * 2] = t % TILES; tile[i * 2 + 1] = TILES - 1 - Math.floor(t / TILES); }
      disc.setAttribute("tile", new T.InstancedBufferAttribute(tile, 2));
      const face = new T.MeshStandardMaterial({ map: pictures, color: 0xaebad2, metalness: 0.25, roughness: 0.38, envMapIntensity: 0.7, emissiveMap: pictures, emissive: 0xffffff, emissiveIntensity: 0.12 });
      face.onBeforeCompile = (s) => {
        s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 tile;")
          .replace("#include <uv_vertex>", `#include <uv_vertex>\nvMapUv = (tile + uv * .97 + .015) / ${TILES}.0;\nvEmissiveMapUv = vMapUv;`);
      };
      const coins = new T.InstancedMesh(disc, face, M);
      coins.frustumCulled = false;
      scene.add(coins);

      // The path as a table, so hundreds of coins do not each walk the curve every frame.
      const STEPS = 400, up = new T.Vector3(0, 1, 0);
      const rail = Array.from({ length: STEPS + 1 }, (_, i) => {
        const p = path.getPointAt(i / STEPS), t = path.getTangentAt(i / STEPS), side = new T.Vector3().crossVectors(t, up).normalize();
        return { p, side, lift: new T.Vector3().crossVectors(side, t).normalize() };
      });
      const rnd = (i: number, k: number) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
      const riders = Array.from({ length: M }, (_, i) => ({
        from: rnd(i, 1), pace: 0.7 + rnd(i, 2) * 0.7, turn: rnd(i, 3) * 6.283, spread: rnd(i, 4) ** 0.8, size: 0.1 + rnd(i, 5) ** 2.6 * 0.24, spin: (rnd(i, 6) - 0.5) * 1.5, tilt: rnd(i, 7) * 6.283,
      }));

      const o = new T.Object3D(), x = new T.Vector3(1, 0, 0), tan = new T.Vector3(), roll = new T.Quaternion(), flat = new T.Quaternion(), way = new T.Vector3(), whip = new T.Vector3(0, 0, 1);
      const pointer = follow();
      const odd = (n: number) => ((n % 2) + 2) % 2;
      let wide = true, far = 11, near = 8, pulse = -1, now = 0, born = -1, flow = 0, go = 0, middle = 0;

      const draw = (time: number, dt: number) => {
        if (born < 0 && dt) { born = time; pulse = time; }
        now = time;
        const age = born < 0 ? (time ? 99 : 0) : time - born;
        const rush = Math.exp(-age * 1.25); // everything arrives fast, then settles

        // How far the hero has been scrolled, and what that does to the chain, in order.
        const span = hero.offsetHeight - innerHeight, aim = span > 60 ? Math.min(1, Math.max(0, -hero.getBoundingClientRect().top / span)) : 0;
        go += (aim - go) * (dt ? 1 - Math.exp(-dt * 7) : 1);
        if (Math.abs(aim - go) < 1e-4) go = aim;
        const straight = smooth(0.05, 0.4, go), pull = smooth(0.36, 0.64, go), snap = smooth(0.64, 0.7, go);
        const burst = Math.max(0, go - 0.64) / 0.36, fling = 1 - (1 - burst) ** 2.2, flash = snap * Math.exp(-burst * 16);
        hero.style.setProperty("--go", go.toFixed(4));

        flow += dt * (1 + rush * 9) * (1 - 0.94 * smooth(0, 0.05, go));
        const travel = flow * 0.1, whole = Math.floor(travel), part = travel - whole;
        if (straight === 0) middle = Math.round(LOCK / pitch + 2 - part) - whole; // the link that will break
        const wave = (time - pulse) * 0.42; // position of the latest pulse along the chain
        const shake = pull * pull * (1 - snap) * 0.022;
        broken.mesh.visible = pull > 0;
        for (let i = 0; i < N; i++) {
          const u = Math.min(1, Math.max(0, (i - 2 + part) * pitch)), id = i - whole, k = id - middle;
          path.getPointAt(u, o.position);
          path.getTangentAt(u, tan);
          o.position.y += Math.sin(time * 0.5 + u * 7) * 0.13;
          o.quaternion.setFromUnitVectors(x, tan);
          let turn = odd(id) * Math.PI / 2 + 0.6 + Math.sin(time * 0.35 + id) * 0.09;
          o.scale.setScalar(1);
          if (straight > 0) {
            const side = Math.sign(k), away = Math.abs(k), loose = fling * Math.exp(-Math.max(0, away - 1) * 0.32);
            way.set(k * PITCH * (1 + pull * 0.012) + side * (pull * 0.05 + fling * 1.5), Math.sin(time * 0.7 + k) * 0.05 * (1 - pull) - loose * (1.15 + 0.1 * Math.sin(time * 0.9 + k)), -Math.abs(k) * 0.12 + loose * 0.5);
            way.x += Math.sin(time * 61 + k * 2) * shake; way.y += Math.sin(time * 73 + k) * shake;
            o.position.lerp(way, straight);
            flat.setFromAxisAngle(whip, side * loose * 0.62);
            o.quaternion.slerp(flat, straight);
            turn += (odd(id) * Math.PI / 2 - odd(middle) * Math.PI / 2 + 0.16 - turn) * straight + side * loose * 0.7;
          }
          roll.setFromAxisAngle(x, turn);
          o.quaternion.multiply(roll);
          if (k === 0 && pull > 0) {
            o.scale.x = 1 + pull * 0.03;
            o.updateMatrix();
            broken.mesh.matrix.copy(o.matrix);
            broken.color.copy(inks[((id % 4) + 4) % 4]);
            o.scale.setScalar(0);
          }
          o.updateMatrix();
          mesh.setMatrixAt(i, o.matrix);
          mesh.setColorAt(i, inks[((id % 4) + 4) % 4]);
          heat.setX(i, 0.4 * Math.exp(-(((u - LOCK) / 0.09) ** 2)) * (0.85 + 0.15 * Math.sin(time * 1.3)) * (1 - straight) + 1.7 * Math.exp(-(((u - wave) / 0.05) ** 2))
            + (pull * (1 - snap) * 0.3 + flash * 1.5) * Math.exp(-(k * k) / 2.2));
        }
        mesh.instanceMatrix.needsUpdate = heat.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        broken.live.crack.value = pull;
        broken.live.burst.value = fling;
        broken.live.hot.value = (0.6 + 0.25 * Math.sin(time * 9) * (1 - snap)) * pull * Math.exp(-burst * 3.4) + flash * 0.9;
        broken.live.drift.value = time * 0.12;

        for (let i = 0; i < M; i++) {
          const c = riders[i];
          const u = (c.from + flow * 0.011 * c.pace) % 1, k = u * STEPS, a = rail[Math.floor(k)], b = rail[Math.min(STEPS, Math.floor(k) + 1)], f = k % 1;
          const loose = smooth(0.02, 0.42, Math.abs(u - LOCK));
          const reach = 0.95 + c.spread * (0.5 + 4.1 * loose), angle = c.turn + u * 8 + flow * 0.12 * c.pace;
          o.position.lerpVectors(a.p, b.p, f).addScaledVector(a.side, Math.cos(angle) * reach).addScaledVector(a.lift, Math.sin(angle) * reach * 0.72);
          // Coins thin out where the headline sits.
          let clear = wide ? Math.max(smooth(-0.4, 2.2, o.position.x), smooth(1.1, 2.4, o.position.y)) : smooth(-0.6, 1.2, o.position.y);
          if (straight > 0) {
            const ring = 1.7 + c.spread * (1 + 3.4 * loose) + fling * (1.4 + c.pace * 2.2), orbit = angle + time * 0.1 * c.pace;
            way.set((u - LOCK) * 24 * (1 + fling * 0.5), Math.cos(orbit) * ring * 0.8, Math.sin(orbit) * ring);
            o.position.lerp(way, straight);
            clear += (1 - 0.8 * smooth(1.4, 4.5, way.z) - clear) * straight; // none may block the view of the break
          }
          o.scale.setScalar(Math.max(1e-4, c.size * clear * smooth(0, 0.05, u) * smooth(1, 0.95, u) * smooth(0, 0.9, age + c.from)));
          o.rotation.set(Math.sin(c.tilt + time * 0.4 * c.spin) * 0.7 + fling * c.spin * 4, Math.cos(c.tilt * 2 + time * c.spin) * 0.9 + fling * c.spin * 5, c.tilt + time * c.spin * 0.3);
          o.updateMatrix();
          coins.setMatrixAt(i, o.matrix);
        }
        coins.instanceMatrix.needsUpdate = true;

        const knot = rail[Math.round(LOCK * STEPS)].p;
        glow.position.set(knot.x * (1 - straight), (knot.y + 0.4) * (1 - straight) + 2.4 * straight, knot.z + 1.2 + straight * 1.6);
        glow.intensity = 9 - straight * 5 + flash * 60;
        post.bloom.strength = 0.34 + flash * 0.35;
        pointer.step(dt);
        const { eye } = pointer, kick = flash * 0.1;
        camera.position.set(eye.x * 1.1 - rush * 2.5, 0.4 - eye.y * 0.7 + rush * 1.2 - straight * 0.3, far + rush * 5 + (near - far) * straight - pull * 0.9 + fling * 1.1);
        camera.position.x += Math.sin(time * 47) * kick; camera.position.y += Math.sin(time * 53) * kick;
        camera.lookAt(0.4 * (1 - straight), (wide ? 0.2 : -1.6) * (1 - straight), 0);
        camera.rotateZ(eye.x * -0.012 + rush * 0.1 + straight * -0.045);
        post.composer.render();
      };
      const post = glowing(kit, gl, scene, camera);

      await paint(shown, 0);
      let newest: Hex | undefined;
      feed.current = (seeds) => {
        if (!seeds.length || seeds[0].seed === newest) return;
        if (newest) pulse = now; // a bond that was not there a moment ago
        newest = seeds[0].seed;
        void paint(seeds.slice(0, TILES * TILES), 0);
      };
      feed.current(latest.current);

      return {
        draw,
        size: (w, h) => {
          post.composer.setPixelRatio(gl.getPixelRatio());
          post.composer.setSize(w, h);
          camera.aspect = w / h;
          wide = w > h * 0.95;
          far = wide ? 11 : 15.5; near = wide ? 8 : 11.5;
          camera.updateProjectionMatrix();
        },
        dispose: () => {
          over = true; feed.current = null; pointer.stop();
          for (const it of [link, metal, mesh, disc, face, coins, pictures, studio, post, broken]) it.dispose();
        },
      };
    });
  }, []);
  return <div ref={box} className="links3d" aria-hidden="true"><FlatChain /></div>;
}
