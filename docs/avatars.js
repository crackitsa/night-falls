// Night Falls cartoon avatars: 16 characters x 8 colours, drawn as inline SVG.
(function () {
  const SKIN = ['#F2C9A0', '#E0A878', '#B97A50', '#7A4B2E'];
  const HAIRC = ['#1B1B1F', '#5A3A22', '#C08A3E', '#8E2F25', '#D9D4C7'];
  const COLORS = ['#D7B35A', '#C8463C', '#3E7CB1', '#4FA37E', '#8A5CB8', '#E08A3A', '#2FA7A0', '#D0587E'];
  // [skin, hair style, hair colour, accessory, coat]
  const LIST = [
    [0, 'short', 1, 'fedora', '#2B2F3A'], [1, 'long', 0, 'earrings', '#5B2333'], [2, 'spiky', 0, 'none', '#24405E'], [3, 'curly', 0, 'glasses', '#3B3B3B'],
    [0, 'bun', 2, 'glasses', '#2F4A3A'], [1, 'bald', 0, 'moustache', '#4A3426'], [2, 'side', 3, 'bow', '#1F2533'], [3, 'long', 0, 'beret', '#6A2B2B'],
    [0, 'side', 4, 'monocle', '#333'], [1, 'short', 0, 'cap', '#2E4E6E'], [2, 'curly', 1, 'none', '#5A4A2A'], [3, 'spiky', 0, 'beanie', '#2D3B2D'],
    [0, 'long', 3, 'none', '#3D2B4F'], [1, 'bun', 0, 'earrings', '#4F2D2D'], [2, 'bald', 0, 'glasses', '#262C38'], [3, 'short', 0, 'fedora', '#1E1E24']
  ];
  const INK = '#101B2D';
  function hair(style, c) {
    switch (style) {
      case 'short': return `<path d="M29 44 C27 20 73 20 71 44 C66 33 34 33 29 44Z" fill="${c}"/>`;
      case 'long': return `<path d="M27 46 C24 18 76 18 73 46 L75 74 L65 74 L66 44 C60 35 40 35 34 44 L35 74 L25 74Z" fill="${c}"/>`;
      case 'bun': return `<circle cx="50" cy="18" r="8" fill="${c}"/><path d="M29 44 C27 22 73 22 71 44 C66 32 34 32 29 44Z" fill="${c}"/>`;
      case 'spiky': return `<path d="M29 42 L31 26 L38 32 L42 20 L48 30 L54 19 L58 30 L65 22 L66 33 L72 30 L71 42 C64 34 36 34 29 42Z" fill="${c}"/>`;
      case 'curly': return [30, 38, 46, 54, 62, 70].map((x, i) => `<circle cx="${x}" cy="${30 - (i % 2) * 4}" r="7.5" fill="${c}"/>`).join('') + `<circle cx="28" cy="40" r="6" fill="${c}"/><circle cx="72" cy="40" r="6" fill="${c}"/>`;
      case 'side': return `<path d="M28 46 C24 22 64 14 73 36 C74 41 72 44 71 46 C66 36 52 30 40 36 C34 39 31 42 28 46Z" fill="${c}"/>`;
      default: return '';
    }
  }
  function acc(a, sleep) {
    switch (a) {
      case 'fedora': return `<ellipse cx="50" cy="30" rx="30" ry="6" fill="#1C1C22" stroke="${INK}" stroke-width="2"/><path d="M34 30 C34 12 66 12 66 30Z" fill="#26262E" stroke="${INK}" stroke-width="2"/><rect x="34" y="24" width="32" height="4" fill="#C8463C"/>`;
      case 'cap': return `<path d="M30 34 C30 16 70 16 70 34Z" fill="#C8463C" stroke="${INK}" stroke-width="2"/><path d="M60 32 L82 34 L70 37Z" fill="#A33A31" stroke="${INK}" stroke-width="2"/>`;
      case 'beanie': return `<path d="M29 36 C29 12 71 12 71 36Z" fill="#4FA37E" stroke="${INK}" stroke-width="2"/><rect x="28" y="32" width="44" height="7" rx="3" fill="#3D8565" stroke="${INK}" stroke-width="2"/>`;
      case 'beret': return `<ellipse cx="46" cy="27" rx="22" ry="9" fill="#1B1B1F" stroke="${INK}" stroke-width="2"/><circle cx="46" cy="17" r="2.5" fill="#1B1B1F"/>`;
      case 'glasses': return `<g fill="none" stroke="${INK}" stroke-width="2.4"><circle cx="42" cy="47" r="6"/><circle cx="58" cy="47" r="6"/><path d="M48 47 L52 47"/></g>`;
      case 'monocle': return `<circle cx="58" cy="47" r="6.5" fill="none" stroke="#D7B35A" stroke-width="2.4"/><path d="M63 51 L66 66" stroke="#D7B35A" stroke-width="1.5"/>`;
      case 'moustache': return `<path d="M41 56 C45 52 49 54 50 56 C51 54 55 52 59 56 C55 58 51 57 50 56 C49 57 45 58 41 56Z" fill="#3A2A1E"/>`;
      case 'earrings': return `<circle cx="29" cy="54" r="2.6" fill="#D7B35A"/><circle cx="71" cy="54" r="2.6" fill="#D7B35A"/>`;
      case 'bow': return `<path d="M42 72 L50 76 L42 80Z M58 72 L50 76 L58 80Z" fill="#C8463C" stroke="${INK}" stroke-width="1.5"/>`;
      default: return '';
    }
  }
  function svg(id, color, opts) {
    opts = opts || {};
    const [s, hs, hc, a, coat] = LIST[((id | 0) % LIST.length + LIST.length) % LIST.length];
    const bg = COLORS[((color | 0) % COLORS.length + COLORS.length) % COLORS.length];
    const skin = SKIN[s], hcol = HAIRC[hc], sleep = !!opts.sleep, dead = !!opts.dead;
    const eyes = sleep || dead
      ? (dead ? `<g stroke="${INK}" stroke-width="2.2" stroke-linecap="round"><path d="M38 44 L45 50 M45 44 L38 50 M55 44 L62 50 M62 44 L55 50"/></g>`
              : `<g stroke="${INK}" stroke-width="2.2" fill="none" stroke-linecap="round"><path d="M38 48 Q42 51 46 48 M54 48 Q58 51 62 48"/></g>`)
      : `<ellipse cx="42" cy="47" rx="3.2" ry="3.8" fill="#fff"/><ellipse cx="58" cy="47" rx="3.2" ry="3.8" fill="#fff"/><circle cx="42.6" cy="47.6" r="2.1" fill="${INK}"/><circle cx="58.6" cy="47.6" r="2.1" fill="${INK}"/>`;
    const mouth = dead ? `<path d="M44 60 Q50 56 56 60" stroke="${INK}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`
      : sleep ? `<ellipse cx="50" cy="59" rx="2.4" ry="1.8" fill="${INK}"/>` : `<path d="M43 57 Q50 63 57 57" stroke="${INK}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
    const back = hs === 'long' ? '' : '';
    return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" class="av ${dead ? 'av-dead' : ''}" aria-hidden="true">
      <defs><clipPath id="avc"><circle cx="50" cy="50" r="50"/></clipPath><radialGradient id="avg${color}" cx="35%" cy="25%" r="80%"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#000" stop-opacity=".18"/></radialGradient></defs>
      <g clip-path="url(#avc)">
      <circle cx="50" cy="50" r="50" fill="${bg}"/><circle cx="50" cy="50" r="50" fill="url(#avg${color})"/>
      ${back}
      <path d="M14 104 C14 80 30 70 50 70 C70 70 86 80 86 104Z" fill="${coat}" stroke="${INK}" stroke-width="2.5"/>
      <path d="M42 70 L50 84 L58 70Z" fill="#F4F1E8" stroke="${INK}" stroke-width="2"/>
      <rect x="44" y="62" width="12" height="10" fill="${skin}"/>
      ${hs === 'long' ? hair('long', hcol) : ''}
      <ellipse cx="50" cy="47" rx="20" ry="22" fill="${skin}" stroke="${INK}" stroke-width="2.5"/>
      <ellipse cx="38" cy="54" rx="3.5" ry="2" fill="#E0756A" opacity=".45"/><ellipse cx="62" cy="54" rx="3.5" ry="2" fill="#E0756A" opacity=".45"/>
      ${hs !== 'long' ? hair(hs, hcol) : `<path d="M30 42 C32 28 68 28 70 42 C62 34 38 34 30 42Z" fill="${hcol}"/>`}
      ${eyes}${mouth}${acc(a, sleep)}
      ${sleep ? `<text x="70" y="30" font-family="Arial" font-weight="700" font-size="14" fill="#F4F1E8">z</text><text x="78" y="20" font-family="Arial" font-weight="700" font-size="10" fill="#F4F1E8">z</text>` : ''}
      </g></svg>`;
  }
  window.Avatar = { svg, count: LIST.length, colors: COLORS };
})();
