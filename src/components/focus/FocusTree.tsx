// The roots stay anchored while branches and new pairs of leaves unfold.
export function FocusTree({ progress }: { progress: number }) {
  const growth = Math.min(1, Math.max(0, progress));
  const size = 0.46 + 0.54 * growth;
  return <svg aria-hidden="true" className="focus-tree" viewBox="0 0 48 48" fill="currentColor">
    <ellipse cx="24" cy="43" rx="16" ry="3" opacity=".18"/>
    <g transform={`translate(24 42) scale(${size}) translate(-24 -42)`}>
      <path d="M24 42V12M24 34L13 24M24 29L35 19" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"/>
      <path d="M23 22Q12 17 18 3Q32 8 23 22Z"/>
      <path d="M16 27Q2 29 3 14Q17 14 16 27Z" opacity=".84"/>
      <path d="M32 22Q29 9 45 9Q45 22 32 22Z" opacity=".82"/>
      <path d="M24 37Q4 42 2 27Q17 26 24 37Z" opacity={Math.min(1, growth * 2)}/>
      <path d="M24 36Q26 21 45 23Q44 38 24 36Z" opacity={Math.max(0, growth * 1.6 - .6)}/>
      <path d="M26 18Q21 5 35 2Q37 13 26 18Z" opacity={Math.max(0, growth * 2.5 - 1.5)}/>
    </g>
  </svg>;
}
