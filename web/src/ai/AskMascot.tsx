/**
 * 問 AI's owl (2026-12-20, Paul's ask; it took the place of the star sprite of 2026-12-10): a white owl's head and
 * chest, as if it rose from the bottom of the accent-blue circle (the floating button, the dialog's title). It is
 * drawn larger than the circle and cut by it (styles.css `.mascot`'s clip-path), so its face fills the circle and
 * stays clear at 44px. Its colours are styles.css's --mascot-* tokens; the lids close to blink, the head tilts when
 * the button is pointed at.
 */
export const AskMascot = () => (
  <svg className="mascot" viewBox="1.7 -8.2 60.6 60.6" aria-hidden="true">
    <g className="mascot-body">
      {/* the chest: a white body, folded light-blue wings with their feathers, a pale belly with scalloped feathers */}
      <path className="mascot-white" d="M13 33Q8 46 13 56Q20 66 32 66Q44 66 51 56Q56 46 51 33Q44 26 32 26Q20 26 13 33Z" />
      <path className="mascot-belly" d="M20 44Q20 34 32 34Q44 34 44 44Q44 60 32 62Q20 60 20 44Z" />
      <path className="mascot-line" d="M23.7 40q2.3 2.8 4.6 0M29.7 40q2.3 2.8 4.6 0M35.7 40q2.3 2.8 4.6 0M20.7 45q2.3 2.8 4.6 0M26.7 45q2.3 2.8 4.6 0M32.7 45q2.3 2.8 4.6 0M38.7 45q2.3 2.8 4.6 0M23.7 50q2.3 2.8 4.6 0M29.7 50q2.3 2.8 4.6 0M35.7 50q2.3 2.8 4.6 0" />
      <path className="mascot-wing" d="M14 34Q5 44 9 56Q12 62 18 61Q15 54 16 46Q17 39 20 35Z" />
      <path className="mascot-wing" d="M50 34Q59 44 55 56Q52 62 46 61Q49 54 48 46Q47 39 44 35Z" />
      <path className="mascot-line" d="M11 47Q13 52 16 55M13 42Q15 47 17 50M53 47Q51 52 48 55M51 42Q49 47 47 50" />
      {/* the head: round, with two ear tufts */}
      <g className="mascot-head">
        <path className="mascot-white" d="M12 4Q16 9 20 12.5Q26 10 32 10Q38 10 44 12.5Q48 9 52 4Q55 13 54 20Q57 28 52 35Q45 41 32 41Q19 41 12 35Q7 28 10 20Q9 13 12 4Z" />
        <path className="mascot-line" d="M14 8.5Q16 12 19 14M50 8.5Q48 12 45 14" />
        <g className="mascot-dots"><circle cx="27" cy="13.5" r=".8" /><circle cx="32" cy="12.6" r=".8" /><circle cx="37" cy="13.5" r=".8" /><circle cx="29.5" cy="16" r=".7" /><circle cx="34.5" cy="16" r=".7" /></g>
        {/* the facial disc: two pale rings meeting over the beak */}
        <path className="mascot-disc" d="M32 21Q27 16 21.5 17Q13 18.5 13 27Q13.5 35 22 36Q28 36 32 32Q36 36 42 36Q50.5 35 51 27Q51 18.5 42.5 17Q37 16 32 21Z" />
        <circle className="mascot-ring" cx="22.5" cy="26.5" r="8.2" /><circle className="mascot-ring" cx="41.5" cy="26.5" r="8.2" />
        {/* big eyes: white, a yellow iris, the pupil and two glints */}
        <circle className="mascot-eye" cx="22.5" cy="26.5" r="6.3" /><circle className="mascot-eye" cx="41.5" cy="26.5" r="6.3" />
        <circle className="mascot-iris" cx="23" cy="26.8" r="4.6" /><circle className="mascot-iris" cx="41" cy="26.8" r="4.6" />
        <circle className="mascot-ink" cx="23.3" cy="27" r="2.7" /><circle className="mascot-ink" cx="40.7" cy="27" r="2.7" />
        <circle className="mascot-eye" cx="24.6" cy="25.4" r="1.15" /><circle className="mascot-eye" cx="42" cy="25.4" r="1.15" />
        <circle className="mascot-eye" cx="22" cy="28.6" r=".5" /><circle className="mascot-eye" cx="39.4" cy="28.6" r=".5" />
        <path className="mascot-lid" d="M16 26.5A6.5 6.5 0 0 1 29 26.5L29 33H16Z" />
        <path className="mascot-lid" d="M35 26.5A6.5 6.5 0 0 1 48 26.5L48 33H35Z" />
        {/* brows, the beak */}
        <path className="mascot-ink" d="M14 20.5Q22 14.5 31 20.5Q32 21.6 32 23Q32 21.6 33 20.5Q42 14.5 50 20.5Q42 17 33.6 22.6L32 24.4L30.4 22.6Q22 17 14 20.5Z" />
        <path className="mascot-beak" d="M32 27.5Q29 29 29.4 32Q30.2 35.5 32 37Q33.8 35.5 34.6 32Q35 29 32 27.5Z" />
      </g>
    </g>
  </svg>
);
