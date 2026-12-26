export function Die({ size = 30 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      className="die"
    >
      <path
        d="M24 2 44 13v22L24 46 4 35V13ZM24 2v9L10 32h28L24 11 4 13l6 19 14 14 14-14 6-19-20-2M4 35l6-3m28 0 6 3"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M24 17Q25 24 31 25Q25 25 24 30Q23 25 17 25Q23 24 24 17Z" fill="currentColor" />
    </svg>
  );
}
export function Crest() {
  return (
    <div aria-hidden="true" className="crest">
      <i />
      <Die size={52} />
      <i />
    </div>
  );
}
