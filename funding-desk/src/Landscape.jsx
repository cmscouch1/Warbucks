import React from "react";

// A deterministic screen-print. Group the whole tree line in one path per ridge.
function grove(count, start, end, base, size) {
  let seed = 391;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let path = "";
  for (let i = 0; i < count; i++) {
    const t = rand(),
      x = start + (end - start) * t;
    const h = (0.16 + rand() ** 3) * size(t),
      y = base(t);
    const point = (dx, dy) => `${(x + h * dx).toFixed(1)} ${(y - h * dy).toFixed(1)}`;
    path += `M${point(0, 1)}L${point(0.09, 0.61)} ${point(0.047, 0.65)} ${point(0.15, 0.32)} ${point(0.084, 0.38)} ${point(0.203, 0)} ${point(-0.2, 0)} ${point(-0.09, 0.37)} ${point(-0.14, 0.32)} ${point(-0.048, 0.65)} ${point(-0.089, 0.61)}Z`;
  }
  return path;
}
const distant = grove(
  380,
  370,
  970,
  (t) => 180 - 52 * t + 10 * Math.sin(t * 9),
  (t) => 10 + 14 * t,
);
const shore = grove(
  260,
  150,
  535,
  (t) => 168 + 32 * t - 6 * Math.sin(t * 8),
  (t) => 33 - 21 * t,
);
const forest = grove(
  360,
  585,
  985,
  (t) => 215 - 65 * t + 9 * Math.sin(t * 6),
  (t) => 13 + 60 * t,
);

export const Landscape = React.memo(function Landscape() {
  return (
    <svg className="landscape" viewBox="0 0 980 240" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#dceae4" />
          <stop offset=".63" stopColor="#f8edcd" />
          <stop offset="1" stopColor="#e5eada" />
        </linearGradient>
        <linearGradient id="mist">
          <stop stopColor="#f2f5eb" />
          <stop offset=".4" stopColor="#f2f5eb" stopOpacity=".75" />
          <stop offset=".64" stopColor="#f2f5eb" stopOpacity="0" />
        </linearGradient>
        <filter id="paper">
          <feTurbulence type="fractalNoise" baseFrequency=".58" numOctaves="3" stitchTiles="stitch" />
        </filter>
      </defs>
      <path fill="url(#sky)" d="M0 0H980V240H0z" />
      <circle cx="683" cy="93" r="49" fill="#efbf70" />
      <g fill="#fffae8" opacity=".8">
        <path d="M710 68q27-3 38-9t28-3q21-22 50-8 18-5 32 6l47 4-120 2-24 5zM252 78l77-7 35-2q25-19 45-5 25-5 41 7l63 5zM585 89l50-5 58 4z" />
      </g>
      <path
        fill="#c6d7c4"
        d="M0 150 249 92 315 114 413 85 435 92 478 72 517 98 545 97 567 112 607 120 641 110 668 127 698 115 729 119 790 89 824 90 902 48 980 68V240H0Z"
      />
      <path
        fill="#98b9aa"
        d="m0 152 268-46 25-12 20 7 38-19 59 29 48 5 33 15 67-6 45 19 51 3 79-29 37-2 35-19 29-2 42-30 24-5 38-26 42 13v193H0Z"
      />
      <path
        fill="#759e8f"
        d="M0 172 275 76 349 117 374 115 446 149 475 146 544 164 666 158 790 127 833 101 872 95 928 63 980 46V240H0Z"
      />
      <g fill="#548575">
        <path d={distant} />
        <path d="M370 177Q485 183 592 157T785 148L980 126V240H370Z" />
      </g>
      <path fill="#cbdbc9" d="M225 171Q538 155 815 170L980 240H0Z" />
      <path
        fill="#f7eed0"
        d="M620 164h112l-48 5 79 1-111 4 45 2-18 2 80 3-172 3 55-5-48-2 72-6-58-1 51-3zM499 193l161-6 79 2-104 4 40 6-137-3zM594 203l96-1-60 4z"
      />
      <g fill="#477968">
        <path d={shore} />
        <path d="M0 132 184 161Q341 155 458 186L568 202H0Z" />
      </g>
      <path fill="#91b3a1" d="M492 213l164 1-142 5-114-4zM411 207l150-3-6 3z" />
      <g fill="#295e52">
        <path d={forest} />
        <path d="M533 216Q679 200 710 198T980 145V240H596L688 226 518 222 622 218Z" />
      </g>
      <path fill="#184c43" d="M0 133Q282 193 384 215L537 240H0ZM690 240Q864 207 980 169V240Z" />
      <g fill="none" stroke="#2f574e" strokeWidth="2" strokeLinecap="round">
        <path d="M562 64q8 0 12 6 2-7 12-10m-53 28q5 0 9 4 2-5 8-6m45-44q6 0 9 4 3-5 9-6m-12 41q4 0 7 3 2-4 6-5" />
      </g>
      <path filter="url(#paper)" opacity=".1" d="M0 0H980V240H0Z" />
      <path fill="url(#mist)" d="M0 0H980V240H0Z" />
    </svg>
  );
});
