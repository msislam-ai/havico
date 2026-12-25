import { useId } from 'react';

export default function HavicoAiOrb({ size = 56, thinking = false, showFace = true, className = '' }) {
  const uid = useId().replaceAll(':', '');
  const sphereGrad = `hv-orb-sphere-${uid}`;
  const innerGlow = `hv-orb-inner-${uid}`;
  const waveTop = `hv-orb-wave-top-${uid}`;
  const waveBottom = `hv-orb-wave-bot-${uid}`;
  const blushGrad = `hv-orb-blush-${uid}`;
  const eyeGrad = `hv-orb-eye-${uid}`;
  const rimGrad = `hv-orb-rim-${uid}`;
  const clipId = `hv-orb-clip-${uid}`;

  return (
    <span
      className={`hv-orb ${thinking ? 'is-thinking' : ''} ${className}`.trim()}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span className="hv-orb__aura" />
      <svg
        className="hv-orb__svg"
        viewBox="0 0 120 120"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <radialGradient id={sphereGrad} cx="34%" cy="24%" r="76%">
            <stop offset="0%" stopColor="#f5f1ff" />
            <stop offset="28%" stopColor="#b8ccff" />
            <stop offset="60%" stopColor="#7b7cf5" />
            <stop offset="86%" stopColor="#5b4bd6" />
            <stop offset="100%" stopColor="#35319c" />
          </radialGradient>

          <radialGradient id={innerGlow} cx="76%" cy="32%" r="54%">
            <stop offset="0%" stopColor="#ffc8d8" stopOpacity="0.82" />
            <stop offset="48%" stopColor="#c79bff" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#5b4bd6" stopOpacity="0" />
          </radialGradient>

          <linearGradient id={waveTop} x1="12" y1="18" x2="108" y2="76" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.58" />
            <stop offset="50%" stopColor="#a78bfa" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#f9a8d4" stopOpacity="0.52" />
          </linearGradient>

          <linearGradient id={waveBottom} x1="14" y1="96" x2="106" y2="50" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#67e8f9" stopOpacity="0.48" />
            <stop offset="55%" stopColor="#818cf8" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#e879f9" stopOpacity="0.45" />
          </linearGradient>

          <radialGradient id={blushGrad} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ff8fb1" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#ff8fb1" stopOpacity="0" />
          </radialGradient>

          <radialGradient id={eyeGrad} cx="50%" cy="44%" r="55%">
            <stop offset="0%" stopColor="#1b3a73" />
            <stop offset="55%" stopColor="#09152e" />
            <stop offset="100%" stopColor="#030712" />
          </radialGradient>

          <linearGradient id={rimGrad} x1="14" y1="10" x2="104" y2="112" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
            <stop offset="35%" stopColor="#c4d9ff" stopOpacity="0.45" />
            <stop offset="70%" stopColor="#fbcfe8" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#93c5fd" stopOpacity="0.75" />
          </linearGradient>

          <clipPath id={clipId}>
            <circle cx="60" cy="60" r="54" />
          </clipPath>
        </defs>

        <g clipPath={`url(#${clipId})`}>
          <circle cx="60" cy="60" r="54" fill={`url(#${sphereGrad})`} />
          <circle cx="60" cy="60" r="54" fill={`url(#${innerGlow})`} />

          {/* Liquid-glass translucent internal wave ribbons */}
          <g className="hv-orb__waves">
            <path
              d="M2 52C18 32 34 62 54 44C74 26 94 48 118 28V70C96 82 72 48 52 68C32 88 18 62 2 76Z"
              fill={`url(#${waveTop})`}
            />
            <path
              d="M0 78C20 58 38 92 60 72C82 52 96 84 120 66V116H0Z"
              fill={`url(#${waveBottom})`}
            />
          </g>

          {/* Subtle pearlescent orbital curves around lower hemisphere */}
          <g className="hv-orb__ribbons" stroke="rgba(255,255,255,0.52)" strokeLinecap="round" fill="none">
            <path d="M10 74C28 96 74 104 112 76" strokeWidth="1.25" />
            <path d="M14 82C38 103 82 104 108 82" strokeWidth="0.9" strokeOpacity="0.75" />
            <path d="M8 66C24 88 68 102 114 68" strokeWidth="0.85" strokeOpacity="0.55" />
          </g>

          {/* Micro luminous dust specks */}
          <circle cx="29" cy="40" r="1.4" fill="#ffffff" fillOpacity="0.65" />
          <circle cx="88" cy="30" r="1.8" fill="#ffffff" fillOpacity="0.6" />
          <circle cx="26" cy="84" r="1.6" fill="#ffffff" fillOpacity="0.72" />
          <circle cx="96" cy="76" r="1.1" fill="#ffffff" fillOpacity="0.58" />

          {showFace && (
            <g className="hv-orb__face">
              {/* Soft cheeks */}
              <ellipse cx="33" cy="65" rx="8.5" ry="5.5" fill={`url(#${blushGrad})`} />
              <ellipse cx="87" cy="65" rx="8.5" ry="5.5" fill={`url(#${blushGrad})`} />

              {/* Left eye */}
              <g className="hv-orb__eye">
                <ellipse cx="43" cy="54" rx="6.6" ry="7.9" fill={`url(#${eyeGrad})`} />
                <circle cx="41.4" cy="51.6" r="2.5" fill="#e0f2fe" />
                <circle cx="45.2" cy="56.6" r="1" fill="#93c5fd" fillOpacity="0.85" />
              </g>

              {/* Right eye */}
              <g className="hv-orb__eye">
                <ellipse cx="77" cy="54" rx="6.6" ry="7.9" fill={`url(#${eyeGrad})`} />
                <circle cx="75.4" cy="51.6" r="2.5" fill="#e0f2fe" />
                <circle cx="79.2" cy="56.6" r="1" fill="#93c5fd" fillOpacity="0.85" />
              </g>

              {/* Gentle smile */}
              <path
                d="M52.5 64.5C55 68.8 65 68.8 67.5 64.5"
                stroke="#0f172a"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
            </g>
          )}

          {/* Top specular glass highlight */}
          <ellipse
            cx="42"
            cy="24"
            rx="19"
            ry="10"
            transform="rotate(-22 42 24)"
            fill="#ffffff"
            fillOpacity="0.38"
          />
          <circle cx="28" cy="31" r="2.6" fill="#e0f2fe" fillOpacity="0.72" />
        </g>

        {/* Crisp glass rim */}
        <circle cx="60" cy="60" r="53.5" stroke={`url(#${rimGrad})`} strokeWidth="1.6" />
      </svg>
    </span>
  );
}
