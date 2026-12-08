// Striped shop awning header + sticker-style inline SVGs (white, grey, black, #3730A3 only).

export function ShopAwning() {
  const stripes = Array.from({ length: 12 });
  return (
    <div className="w-full overflow-hidden bg-neutral-100 select-none" aria-hidden="true">
      <div className="grid grid-cols-12 w-full">
        {stripes.map((_, idx) => {
          const isIndigo = idx % 2 === 0;
          return (
            <div
              key={idx}
              className={`h-9 sm:h-11 rounded-b-full ${
                isIndigo ? 'bg-[#3730A3]' : 'bg-white border-b border-x border-neutral-200/70'
              }`}
            />
          );
        })}
      </div>
    </div>
  );
}

export function BillCameraSticker({ className = 'w-14 h-14' }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <g transform="rotate(-4 32 32)">
        <rect
          x="5"
          y="5"
          width="54"
          height="54"
          rx="14"
          fill="#FFFFFF"
          stroke="#3730A3"
          strokeWidth="2"
          strokeDasharray="4 3"
        />
      </g>
      {/* Receipt / Bill */}
      <path
        d="M17 15h20v29l-4-2.5-4 2.5-4-2.5-4 2.5-4-2.5V15z"
        fill="#FFFFFF"
        stroke="#111111"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <line x1="22" y1="22" x2="32" y2="22" stroke="#111111" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="22" y1="27" x2="32" y2="27" stroke="#111111" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="22" y1="32" x2="28" y2="32" stroke="#111111" strokeWidth="2.2" strokeLinecap="round" />
      {/* Camera badge */}
      <rect
        x="29"
        y="31"
        width="21"
        height="15"
        rx="4"
        fill="#3730A3"
        stroke="#111111"
        strokeWidth="2.2"
      />
      <path d="M35 31l2-3h5l2 3" fill="#3730A3" stroke="#111111" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="39.5" cy="38.5" r="4" fill="#FFFFFF" stroke="#111111" strokeWidth="1.8" />
    </svg>
  );
}

export function MicSticker({ className = 'w-14 h-14' }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <g transform="rotate(3 32 32)">
        <rect
          x="5"
          y="5"
          width="54"
          height="54"
          rx="14"
          fill="#FFFFFF"
          stroke="#3730A3"
          strokeWidth="2"
          strokeDasharray="4 3"
        />
      </g>
      {/* Mic capsule */}
      <rect
        x="25"
        y="15"
        width="14"
        height="22"
        rx="7"
        fill="#3730A3"
        stroke="#111111"
        strokeWidth="2.4"
      />
      {/* Cradle */}
      <path
        d="M20 30c0 6.6 5.4 12 12 12s12-5.4 12-12"
        stroke="#111111"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <line x1="32" y1="42" x2="32" y2="49" stroke="#111111" strokeWidth="2.4" strokeLinecap="round" />
      <line x1="25" y1="49" x2="39" y2="49" stroke="#111111" strokeWidth="2.4" strokeLinecap="round" />
      {/* Sound waves */}
      <path d="M16 24c-1.5 2.5-1.5 6.5 0 9" stroke="#111111" strokeWidth="2" strokeLinecap="round" />
      <path d="M48 24c1.5 2.5 1.5 6.5 0 9" stroke="#111111" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function KeyboardPencilSticker({ className = 'w-14 h-14' }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <g transform="rotate(-3 32 32)">
        <rect
          x="5"
          y="5"
          width="54"
          height="54"
          rx="14"
          fill="#FFFFFF"
          stroke="#3730A3"
          strokeWidth="2"
          strokeDasharray="4 3"
        />
      </g>
      {/* Keyboard */}
      <rect
        x="14"
        y="26"
        width="30"
        height="21"
        rx="4"
        fill="#FFFFFF"
        stroke="#111111"
        strokeWidth="2.4"
      />
      <circle cx="20" cy="32" r="1.5" fill="#111111" />
      <circle cx="26" cy="32" r="1.5" fill="#111111" />
      <circle cx="32" cy="32" r="1.5" fill="#111111" />
      <circle cx="38" cy="32" r="1.5" fill="#111111" />
      <circle cx="21" cy="37" r="1.5" fill="#111111" />
      <circle cx="27" cy="37" r="1.5" fill="#111111" />
      <circle cx="33" cy="37" r="1.5" fill="#111111" />
      <line x1="22" y1="42" x2="36" y2="42" stroke="#111111" strokeWidth="2.2" strokeLinecap="round" />
      {/* Pencil */}
      <g transform="rotate(-35 42 23)">
        <rect
          x="33"
          y="18"
          width="18"
          height="8"
          rx="2"
          fill="#3730A3"
          stroke="#111111"
          strokeWidth="2.2"
        />
        <path d="M33 18l-5 4 5 4V18z" fill="#FFFFFF" stroke="#111111" strokeWidth="2" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

export function TickIcon({ className = 'w-5 h-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="#FFFFFF" />
      <path
        d="M7.5 12.5l3 3 6-6.5"
        stroke="#3730A3"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CrossIcon({ className = 'w-5 h-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" stroke="#111111" strokeWidth="1.8" fill="#FFFFFF" />
      <path
        d="M9 9l6 6M15 9l-6 6"
        stroke="#111111"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
