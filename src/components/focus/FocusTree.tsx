// The roots stay anchored while branches and new pairs of leaves unfold.
export function FocusTree({ progress }: { progress: number }) {
  const growth = Math.min(1, Math.max(0, progress));
  const size = 0.46 + 0.54 * growth;
  const stage = growth === 1 ? "bloom" : growth >= .72 ? "canopy" : growth >= .36 ? "sapling" : "sprout";
  const unfurl = (start: number) => Math.max(0, Math.min(1, (growth - start) * 5));
  return <svg aria-hidden="true" className="focus-tree" data-stage={stage} viewBox="0 0 48 48" fill="currentColor">
    <ellipse cx="24" cy="43" rx="16" ry="3" opacity=".18"/>
    <g transform={`translate(24 42) scale(${size}) translate(-24 -42)`}>
      <g opacity={unfurl(.52)}>
        <path d="M23 31Q11 36 9 10Q23 11 23 31Z" opacity=".55"/>
        <path d="M27 30Q35 12 44 16Q42 30 27 30Z" opacity=".45"/>
      </g>
      <path d="M24 42V12M24 34L13 24M24 29L35 19" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"/>
      <path d="M23 22Q12 17 18 3Q32 8 23 22Z"/>
      <path d="M16 27Q2 29 3 14Q17 14 16 27Z" opacity=".84"/>
      <path d="M32 22Q29 9 45 9Q45 22 32 22Z" opacity=".82"/>
      <path d="M24 37Q4 42 2 27Q17 26 24 37Z" opacity={Math.min(1, growth * 2)}/>
      <path d="M24 36Q26 21 45 23Q44 38 24 36Z" opacity={Math.max(0, growth * 1.6 - .6)}/>
      <path d="M26 18Q21 5 35 2Q37 13 26 18Z" opacity={Math.max(0, growth * 2.5 - 1.5)}/>
      <g opacity={unfurl(.8)} fill="var(--bg-elevated)">
        <circle cx="10" cy="21" r="1.9"/>
        <circle cx="36" cy="15" r="2"/>
        <circle cx="37" cy="29" r="1.9"/>
      </g>
      {stage === "bloom" && <path d="M8 2L9.5 6L14 7.5L9.5 9L8 13L6.5 9L2 7.5L6.5 6Z"/>}
    </g>
  </svg>;
}
