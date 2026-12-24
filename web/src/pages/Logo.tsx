/** the site icon, inline so the header paints without another request */
export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#2563eb" />
      <g transform="rotate(-6 32 32)">
        <path d="M15 14h34v24L37 50H15z" fill="#fde047" />
        <path d="M49 38H37v12z" fill="#eab308" />
        <path d="M21 23h22M21 30h16" stroke="#1f2328" strokeWidth="3.5" strokeLinecap="round" />
      </g>
    </svg>
  );
}
