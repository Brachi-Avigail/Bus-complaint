// Small inline icons (decorative: always aria-hidden)
const Svg = ({ children }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true" focusable="false" className="icon">
    {children}
  </svg>
);

export const BusIcon = () => (
  <Svg>
    <rect x="4" y="3" width="16" height="14" rx="3" />
    <path d="M4 11h16M8 17v3M16 17v3" />
  </Svg>
);

export const LogoutIcon = () => (
  <Svg>
    <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11" />
  </Svg>
);

export const ExcelIcon = () => (
  <Svg>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 13l4 5M13 13l-4 5" />
  </Svg>
);

export const FilterIcon = () => (
  <Svg>
    <path d="M3 5h18l-7 8v6l-4 1v-7z" />
  </Svg>
);
