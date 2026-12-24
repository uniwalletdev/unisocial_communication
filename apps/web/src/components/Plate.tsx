/** Jollof rice and plantain from above, drawn in code. Positions follow a sunflower spiral, so they're the same on every render. */
const n = (v: number) => Number(v.toFixed(1));
const grains = Array.from({ length: 330 }, (_, i) => {
  const a = i * 2.39996, r = 5.1 * Math.sqrt(i);
  return { x: n(150 + r * Math.cos(a)), y: n(112 + r * Math.sin(a)), t: n((i * 47) % 180), c: ["#ea5c2a", "#f27c38", "#de4c20", "#ffa052"][(i * 7) % 4] };
});
const slices = [[92, 70, -30], [80, 100, -8], [86, 131, 16], [108, 156, 38]] as const;
const leaves = [[192, 84, 20], [206, 98, 70], [186, 104, -40], [176, 142, 10], [150, 76, 100]] as const;

export function Plate({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 300 224" className={className} aria-hidden="true">
      <defs>
        <radialGradient id="cloth" cx=".7" cy=".15" r="1.1"><stop stopColor="#ff7d8f" /><stop offset=".55" stopColor="#c22f62" /><stop offset="1" stopColor="#6d1645" /></radialGradient>
        <radialGradient id="dish" cx=".38" cy=".3" r=".8"><stop stopColor="#fffdf6" /><stop offset="1" stopColor="#e3d2c0" /></radialGradient>
        <radialGradient id="slice"><stop stopColor="#ffd56b" /><stop offset=".7" stopColor="#f3a52e" /><stop offset="1" stopColor="#a9560f" /></radialGradient>
      </defs>
      <rect width="300" height="224" fill="url(#cloth)" />
      <g fill="none" stroke="#ffd0a8" strokeOpacity=".28" strokeWidth="5">
        {[0, 1, 2, 3, 4, 5].map((i) => <circle key={i} cx="286" cy="208" r={18 + i * 19} />)}
      </g>
      <ellipse cx="156" cy="124" rx="107" ry="104" fill="#3d0a28" opacity=".45" />
      <circle cx="150" cy="112" r="104" fill="url(#dish)" /><circle cx="150" cy="112" r="93" fill="#fffaf0" stroke="#dcc6b0" />
      <circle cx="150" cy="112" r="90" fill="#b93414" /><circle cx="144" cy="104" r="70" fill="#d24a1c" />
      {grains.map((g, i) => <ellipse key={i} cx={g.x} cy={g.y} rx="6.4" ry="2.5" fill={g.c} transform={`rotate(${g.t} ${g.x} ${g.y})`} />)}
      {slices.map(([x, y, r]) => (
        <g key={y} transform={`translate(${x} ${y}) rotate(${r})`}><ellipse cx="2" cy="4" rx="25" ry="15" fill="#6d1c08" opacity=".35" /><ellipse rx="25" ry="15" fill="url(#slice)" /><ellipse rx="14" ry="5.5" fill="#ffe39a" opacity=".55" /></g>
      ))}
      {leaves.map(([x, y, r]) => <path key={x} d="M0 0c6-9 17-9 23 0-6 8-17 8-23 0Z" fill="#2f9e5f" transform={`translate(${x} ${y}) rotate(${r})`} />)}
    </svg>
  );
}
