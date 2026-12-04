// 打卡之王｜角色與場景的向量繪製（插畫定稿前的暫用版本）
// 主角外觀與蓋蓋毛色都從這裡畫，資料庫只存選項代碼。

export const AVATAR_OPTIONS = {
  skin: [
    { id: 'light', label: '白皙', color: '#F6DCC4' },
    { id: 'warm', label: '小麥', color: '#E8BC94' },
    { id: 'deep', label: '健康', color: '#B98563' },
  ],
  hair: [
    { id: 'short', label: '短髮' },
    { id: 'bob', label: '鮑伯頭' },
    { id: 'bun', label: '丸子頭' },
  ],
  hat: [
    { id: 'straw', label: '草帽', color: '#E9C46A' },
    { id: 'sage', label: '綠帽', color: '#9DBA8E' },
    { id: 'rose', label: '粉帽', color: '#E8A3A0' },
    { id: 'none', label: '不戴', color: null },
  ],
  pack: [
    { id: 'olive', label: '橄欖', color: '#6E7A4A' },
    { id: 'sky', label: '天藍', color: '#6F9DBA' },
    { id: 'sunset', label: '夕陽', color: '#D9774E' },
    { id: 'earth', label: '大地', color: '#7A5A3E' },
  ],
};

export const CAT_COATS = [
  { id: 'orange', label: '橘白' },
  { id: 'calico', label: '三花' },
  { id: 'tux', label: '黑白' },
  { id: 'grey', label: '灰虎斑' },
];

export const DEFAULT_AVATAR = { skin: 'warm', hair: 'short', hat: 'straw', pack: 'olive' };

const pick = (list, id) => list.find((o) => o.id === id) || list[0];

export function avatarSVG(a = DEFAULT_AVATAR, size = 120) {
  const skin = pick(AVATAR_OPTIONS.skin, a.skin).color;
  const hat = pick(AVATAR_OPTIONS.hat, a.hat);
  const pack = pick(AVATAR_OPTIONS.pack, a.pack).color;
  const hairInk = '#3B3A33';
  const hair = {
    short: `<path d="M38 52 Q40 30 60 30 Q80 30 82 52 Q74 42 60 42 Q46 42 38 52Z" fill="${hairInk}"/>`,
    bob: `<path d="M34 66 Q32 30 60 30 Q88 30 86 66 L80 66 Q80 44 60 42 Q40 44 40 66Z" fill="${hairInk}"/>`,
    bun: `<circle cx="60" cy="24" r="9" fill="${hairInk}"/><path d="M38 52 Q40 30 60 30 Q80 30 82 52 Q74 42 60 42 Q46 42 38 52Z" fill="${hairInk}"/>`,
  }[pick(AVATAR_OPTIONS.hair, a.hair).id];
  const hatSVG = hat.color
    ? `<ellipse cx="60" cy="40" rx="36" ry="8" fill="${hat.color}" stroke="#7A5A3E" stroke-width="1.5"/>
       <path d="M40 40 Q42 20 60 20 Q78 20 80 40" fill="${hat.color}" stroke="#7A5A3E" stroke-width="1.5"/>
       <path d="M41 34 Q60 38 79 34" fill="none" stroke="#D9774E" stroke-width="3"/>`
    : '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 120 120" role="img" aria-label="主角">
    <ellipse cx="60" cy="114" rx="30" ry="4" fill="#3B3A33" opacity="0.12"/>
    <rect x="30" y="78" width="22" height="30" rx="7" fill="${pack}"/>
    <path d="M40 120 L40 104 Q40 76 60 76 Q80 76 80 104 L80 120Z" fill="#9DBA8E"/>
    <path d="M52 80 L56 96 M68 80 L64 96" stroke="${pack}" stroke-width="4" stroke-linecap="round"/>
    <circle cx="60" cy="56" r="20" fill="${skin}"/>
    ${hair}
    <ellipse cx="53" cy="58" rx="2.2" ry="2.8" fill="#3B3A33"/><ellipse cx="67" cy="58" rx="2.2" ry="2.8" fill="#3B3A33"/>
    <ellipse cx="48" cy="64" rx="3.5" ry="2" fill="#E58C74" opacity="0.45"/><ellipse cx="72" cy="64" rx="3.5" ry="2" fill="#E58C74" opacity="0.45"/>
    <path d="M56 66 Q60 69 64 66" fill="none" stroke="#3B3A33" stroke-width="1.8" stroke-linecap="round"/>
    ${hatSVG}
  </svg>`;
}

function catSVGOld(coat = 'orange', size = 120) {
  const body = { orange: '#F2B27A', calico: '#FBF3E6', tux: '#3B3A33', grey: '#A9A49A' }[coat] || '#F2B27A';
  const patch = {
    orange: '<path d="M38 40 Q52 30 66 40 Q60 52 46 50Z" fill="#E08A4C"/>',
    calico: '<path d="M36 40 Q48 30 58 38 Q52 50 40 48Z" fill="#E08A4C"/><path d="M70 44 Q82 40 86 50 Q78 58 70 54Z" fill="#4A4038"/>',
    tux: '<ellipse cx="60" cy="70" rx="16" ry="12" fill="#FBF6EA"/><ellipse cx="60" cy="52" rx="12" ry="8" fill="#FBF6EA"/>',
    grey: '<path d="M44 32 h32 M42 40 h36" stroke="#7E786E" stroke-width="3"/>',
  }[coat] || '';
  const eye = coat === 'tux' ? '#E9C46A' : '#3B3A33';
  return `<svg width="${size}" height="${size}" viewBox="0 0 120 120" role="img" aria-label="蓋蓋">
    <ellipse cx="60" cy="112" rx="34" ry="5" fill="#3B3A33" opacity="0.14"/>
    <path d="M92 92 Q116 86 108 62" fill="none" stroke="${body}" stroke-width="9" stroke-linecap="round"/>
    <ellipse cx="60" cy="84" rx="38" ry="28" fill="${body}"/>
    <path d="M30 30 L34 10 L48 24Z M90 30 L86 10 L72 24Z" fill="${body}"/>
    <path d="M34 26 L36 16 L44 24Z M86 26 L84 16 L76 24Z" fill="#F4B6A8"/>
    <ellipse cx="60" cy="44" rx="32" ry="26" fill="${body}"/>${patch}
    <ellipse cx="48" cy="46" rx="3.6" ry="4.4" fill="${eye}"/><ellipse cx="72" cy="46" rx="3.6" ry="4.4" fill="${eye}"/>
    <circle cx="49.2" cy="44.6" r="1.2" fill="#fff"/><circle cx="73.2" cy="44.6" r="1.2" fill="#fff"/>
    <path d="M57 54 L60 57 L63 54" fill="#E58C74"/>
    <path d="M60 57 Q56 61 52 59 M60 57 Q64 61 68 59" fill="none" stroke="${coat === 'tux' ? '#FBF6EA' : '#3B3A33'}" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M38 66 Q60 78 82 66 L78 74 Q60 84 42 74Z" fill="#F3E6CF"/>
    <circle cx="60" cy="78" r="5" fill="#C9A23E" stroke="#8C6B22" stroke-width="1.2"/>
    <ellipse cx="44" cy="108" rx="9" ry="6" fill="${body}"/><ellipse cx="76" cy="108" rx="9" ry="6" fill="${body}"/>
  </svg>`;
}

function sceneSVGOld() {
  return `<svg viewBox="0 0 390 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9CC7DD"/><stop offset=".65" stop-color="#E3EEF0"/><stop offset="1" stop-color="#F7EBCF"/></linearGradient>
      <filter id="wc"><feTurbulence type="fractalNoise" baseFrequency=".04" numOctaves="3" seed="3" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="6"/></filter>
      <filter id="soft"><feGaussianBlur stdDeviation="6"/></filter>
    </defs>
    <rect width="390" height="420" fill="url(#sky)"/>
    <circle cx="318" cy="78" r="50" fill="#FFF4CF" opacity=".6" filter="url(#soft)"/><circle cx="318" cy="78" r="22" fill="#FCE7A6"/>
    <g class="drift" fill="#fff" opacity=".92" filter="url(#wc)"><ellipse cx="70" cy="96" rx="56" ry="17"/><ellipse cx="104" cy="82" rx="34" ry="19"/><ellipse cx="236" cy="140" rx="46" ry="13"/></g>
    <g filter="url(#wc)">
      <path d="M-10 230 Q60 160 140 200 Q200 150 270 190 Q330 160 400 200 V420 H-10Z" fill="#B5C9A2"/>
      <path d="M-10 250 Q80 214 160 238 Q240 216 320 236 Q360 228 400 234 V420 H-10Z" fill="#9DBF84"/>
      <path d="M-10 290 H400 V340 H-10Z" fill="#8DBCD6"/>
      <path d="M-10 330 Q110 300 210 330 Q300 352 400 322 V420 H-10Z" fill="#8FB27A"/>
    </g>
    <g fill="#DCE3E4"><rect x="196" y="150" width="9" height="62"/><rect x="214" y="176" width="14" height="36"/><rect x="232" y="168" width="12" height="44"/></g>
    <rect x="336" y="236" width="9" height="34" fill="#FBF6EA"/><path d="M333 236 h15 l-3 -8 h-9z" fill="#D9774E"/>
    <circle class="glow" cx="340" cy="232" r="9" fill="#FCE7A6"/>
  </svg>`;
}

// ───────── 手繪插畫（Higgsfield 生成，已轉 webp）─────────
export function catSVG(coat = 'orange', size = 80) {
  const c = ['orange', 'calico', 'tux', 'grey'].includes(coat) ? coat : 'orange';
  return `<img src="art/cat-${c}.webp?v=4" alt="" width="${size}" height="${Math.round(size * 0.8)}" style="width:${size}px;height:auto;display:block" draggable="false">`;
}
export function sceneSVG(name = 'sizihwan', pos = 'center') {
  return `<img class="scene-img" src="art/scene-${name}.webp?v=4" alt="" style="object-position:${pos}" draggable="false"><div class="scene-fade"></div>`;
}
export const acornImg = (size = 60) => `<img src="art/acorn.webp?v=4" alt="小橡" width="${size}" style="width:${size}px;height:auto;display:block">`;
