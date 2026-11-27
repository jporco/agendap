/** Filled vector, no image download or additional animation loop. */
export function CarSprite() {
  return (
    <svg width="32" height="25" viewBox="0 0 48 34" aria-hidden="true">
      <path
        d="M5 13h5l5-9h16l8 10h4a3 3 0 0 1 3 3v9H2v-9a4 4 0 0 1 3-4Z"
        fill="#72ace7"
        stroke="#243b52"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="m16 7-3 7h10V7Zm10 0v7h10l-6-7Z"
        fill="#caf3fa"
        stroke="#243b52"
        strokeWidth="1.4"
      />
      <path
        d="M3 19h4m34 0h4M26 18h4"
        stroke="#eff7ff"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle
        cx="12"
        cy="27"
        r="6"
        fill="#202a39"
        stroke="#a1b8cb"
        strokeWidth="1.5"
      />
      <circle
        cx="37"
        cy="27"
        r="6"
        fill="#202a39"
        stroke="#a1b8cb"
        strokeWidth="1.5"
      />
      <circle cx="12" cy="27" r="2" fill="#c2d3df" />
      <circle cx="37" cy="27" r="2" fill="#c2d3df" />
    </svg>
  );
}
