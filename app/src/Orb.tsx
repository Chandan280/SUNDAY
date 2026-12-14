import { useEffect, useRef } from "react";

export type OrbState = "idle" | "listening" | "thinking" | "speaking";

/** Sunday's identity: a canvas-drawn sphere. level: 0..1 live voice amplitude. */
export function Orb({ state, level = 0, size = 64 }: { state: OrbState; level?: number; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ state, level });
  live.current = { state, level };

  useEffect(() => {
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 2;
    const W = size * 2.2;
    c.width = W * dpr;
    c.height = W * dpr;
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    let raf = 0;
    let lvl = 0;
    const rings: { r: number; a: number }[] = [];
    let lastRing = 0;
    const t0 = performance.now();

    const draw = (now: number) => {
      const { state, level } = live.current;
      const t = (now - t0) / 1000;
      lvl += (level - lvl) * 0.25;
      const cx = W / 2, cy = W / 2;
      let r = size / 2;
      g.clearRect(0, 0, W, W);

      const gold = state === "thinking";
      let bright = 1, scale = 1;
      if (state === "idle") { bright = 0.62 + 0.1 * Math.sin(t * 1.3); scale = 1 + 0.025 * Math.sin(t * 1.3); }
      if (state === "listening") { bright = 1; scale = 1 + lvl * 0.12; }
      if (state === "speaking") { bright = 0.9 + lvl * 0.3; scale = 1 + lvl * 0.16 + 0.01 * Math.sin(t * 8); }
      if (state === "thinking") { bright = 0.95; scale = 1 + 0.02 * Math.sin(t * 3); }
      r *= scale;

      // glow
      const glowCol = gold ? "255,150,60" : "255,69,58";
      const gl = g.createRadialGradient(cx, cy, r * 0.6, cx, cy, r * 1.9);
      gl.addColorStop(0, `rgba(${glowCol},${0.55 * bright})`);
      gl.addColorStop(1, `rgba(${glowCol},0)`);
      g.fillStyle = gl;
      g.beginPath(); g.arc(cx, cy, r * 1.9, 0, Math.PI * 2); g.fill();

      // listening rings ripple to voice level
      if (state === "listening" && now - lastRing > 260 - lvl * 160) {
        rings.push({ r: r, a: 0.35 + lvl * 0.6 });
        lastRing = now;
      }
      for (let i = rings.length - 1; i >= 0; i--) {
        const k = rings[i];
        k.r += 0.9 + lvl * 1.6; k.a *= 0.955;
        if (k.a < 0.02 || k.r > W / 2) { rings.splice(i, 1); continue; }
        g.strokeStyle = `rgba(255,69,58,${k.a})`; g.lineWidth = 1.5;
        g.beginPath(); g.arc(cx, cy, k.r, 0, Math.PI * 2); g.stroke();
      }

      // sphere
      const lx = cx - r * 0.32, ly = cy - r * 0.38;
      const sp = g.createRadialGradient(lx, ly, 0, cx, cy, r);
      if (gold) {
        sp.addColorStop(0, "#FFFFFF"); sp.addColorStop(0.3, "#FFE08A"); sp.addColorStop(0.75, "#FF7A3D"); sp.addColorStop(1, "#8A3A0A");
      } else {
        sp.addColorStop(0, "#FFFFFF"); sp.addColorStop(0.28, "#FFC2B0"); sp.addColorStop(0.62, "#FF4D3D"); sp.addColorStop(1, "#6E0F0A");
      }
      g.globalAlpha = Math.min(1, 0.55 + 0.45 * bright);
      g.fillStyle = sp;
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
      g.globalAlpha = 1;

      // thinking: gold arc circling
      if (gold) {
        const a = t * 4;
        g.strokeStyle = "rgba(255,224,138,0.95)"; g.lineWidth = 2.2; g.lineCap = "round";
        g.beginPath(); g.arc(cx, cy, r * 1.32, a, a + Math.PI * 0.6); g.stroke();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  const W = size * 2.2;
  return <canvas ref={ref} style={{ width: W, height: W, margin: -(W - size) / 2, display: "block" }} />;
}
