// Cut-corner lettering for the title. Keep the real heading in the DOM for
// screen readers and leave the artwork independent of installed system fonts.
export const WORDMARK = /* html */`
<svg class="wordmark" viewBox="0 0 772 78" fill="currentColor" fill-rule="evenodd" aria-hidden="true">
  <g>
    <path d="M10 0H58V28H38V17H20V61H38V49H58V78H0V10Z"/>
    <path d="M65 0H85V61H116V78H65Z"/>
    <path d="M135 0H167L183 78H162L160 65H141L139 78H119ZM144 49H157L151 13Z"/>
    <path d="M187 0H207V61H225V0H245V68L235 78H187Z"/>
    <path d="M252 0H300L311 11V67L300 78H252ZM272 17V61H291V17Z"/>
    <path d="M318 0H378V17H338V30H370V47H338V61H378V78H318Z"/>
  </g>
  <g transform="translate(394 0)">
    <g fill="var(--orange)">
      <path d="M0 0H74V9H0ZM0 69H74V78H0Z"/>
      <path d="M6 16H35V56L29 62H0V22ZM12 26V52H23V26Z"/>
      <path d="M40 16H74V26H52V35H70V45H52V62H40Z"/>
    </g>
    <path d="M82 0H138L150 12V66L138 78H82ZM104 17V61H128V17Z"/>
    <path d="M157 0H179V61H203V0H225V67L214 78H157Z"/>
    <path d="M232 0H299V18H277V78H254V18H232Z"/>
    <path d="M303 0H327L341 31L355 0H378L352 51V78H330V51Z"/>
  </g>
</svg>`;
