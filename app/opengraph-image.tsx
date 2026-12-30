import { ImageResponse } from "next/og";

export const alt = "Everbond. Launch one coin. It keeps making more.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const GROUND = "#05070b";
const INKS = ["#86a8ff", "#eaf1fb", "#5a55d6", "#8d9bb3"];

/** A run of interlocked loops: each passes under the next at one crossing and over it at the other. */
function chain() {
  const r = 92, side = 150, width = 38, edge = 9;
  const pitch = side + 2 * r - 1.6 * width;
  const half = (pitch - side) / 2; // from a crossing to either loop's nearest end centre, along the chain
  const lift = Math.sqrt(r * r - half * half);
  const loop = (i: number) => {
    const box = `<rect x="${i * pitch - side / 2 - r}" y="${-r}" width="${side + 2 * r}" height="${2 * r}" rx="${r}"`;
    return `${box} stroke="${GROUND}" stroke-width="${width + 2 * edge}"/>${box} stroke="${INKS[((i % 4) + 4) % 4]}" stroke-width="${width}"/>`;
  };
  const at = [-3, -2, -1, 0, 1, 2, 3];
  const clips = at.map((i) => `<clipPath id="c${i + 3}"><circle cx="${(i + 0.5) * pitch}" cy="${-lift}" r="43"/></clipPath>`).join("");
  const over = at.slice(0, -1).map((i) => `<g clip-path="url(#c${i + 3})">${loop(i)}</g>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><defs>${clips}</defs><g fill="none" transform="translate(640 206) rotate(13)">${at.map(loop).join("")}${over}</g></svg>`;
}

export default function Image() {
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: GROUND }}>
      <img src={`data:image/svg+xml;base64,${Buffer.from(chain()).toString("base64")}`} width={1200} height={630} alt="" style={{ position: "absolute", left: 0, top: 0 }} />
      <div style={{ position: "absolute", left: 72, bottom: 62, display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: 112, lineHeight: 1, letterSpacing: "-0.05em", color: "#eaf1fb" }}>Everbond</div>
        <div style={{ marginTop: 20, fontSize: 40, lineHeight: 1.2, letterSpacing: "-0.02em", color: "#c3cede" }}>Launch one coin. It keeps making more.</div>
      </div>
    </div>,
    size,
  );
}
