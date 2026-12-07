export function CourtArtwork() {
  return (
    <svg
      data-slot="tennis-court"
      aria-hidden="true"
      viewBox="0 0 342 146"
      className="block h-auto w-full rounded-xl"
    >
      <rect width="342" height="146" className="fill-court" />
      <path
        d="M24 18h294v110H24z M63 18v110 M279 18v110 M24 47h294 M24 99h294 M171 47v52"
        fill="none"
        className="stroke-court-line"
        strokeWidth="1.5"
      />
      <path d="M12 74h318" fill="none" className="stroke-background" strokeWidth="2" />
      <circle cx="263" cy="111" r="13" className="fill-primary" />
    </svg>
  );
}
