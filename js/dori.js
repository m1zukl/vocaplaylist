// 도리: 그림, 대사, 형세에 따른 표정.
//
// 그림은 모든 부분을 SVG 도형으로 직접 그린다.
// draw(표정)은 SVG 글자를 돌려준다. 표정마다 눈썹, 눈, 입, 팔, 소품만 바뀐다.
(function (root) {
  const INK = '#2b1a14', HAIR = '#2a2230', HAIR_LIGHT = '#574a63', WHITE = '#fffaf2';
  const SKIN = '#ffe3cd', SKIN_SHADE = '#f7bd9d', HOOD = '#ff7a1f', HOOD_SHADE = '#db5410', HOOD_LIGHT = '#ffa04f';
  const line = (w = 3.2) => `stroke="${INK}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;

  // ── 눈 ──
  // 크고 반짝이는 호박색 눈. look: 눈동자가 향하는 쪽, small: 놀라서 작아진 눈동자, lid: 눈꺼풀이 내려온 정도
  function eye(x, side, { look = [0, 0], small = false, lid = 0, tear = false } = {}) {
    const y = 117, [dx, dy] = look, id = `d-eye${side}-${lid * 100}`;
    const rx = small ? 7.5 : 15.5, ry = small ? 9.5 : 20;
    const iris = `<g transform="translate(${dx} ${dy})">
      <ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="url(#d-amber)" stroke="#6b2c08" stroke-width="2"/>
      <ellipse cx="${x}" cy="${y - (small ? 0 : 1)}" rx="${small ? 3 : 6.5}" ry="${small ? 4 : 9.5}" fill="#3d1605"/>
      <path d="M${x - rx * .66} ${y + ry * .4}Q${x} ${y + ry * 1.1} ${x + rx * .66} ${y + ry * .4}Q${x} ${y + ry * .7} ${x - rx * .66} ${y + ry * .4}" fill="#ffe98f"/>
      <circle cx="${x - rx * .36}" cy="${y - ry * .42}" r="${small ? 2.6 : 5.8}" fill="#fff"/>
      ${small ? '' : `<circle cx="${x + 6.5}" cy="${y + 5}" r="3" fill="#fff"/><circle cx="${x - 7}" cy="${y + 8}" r="1.7" fill="#fff"/>`}</g>`;
    const top = y - 22 + lid * 22;
    const lash = lid ? `M${x - 18} ${top + 5}Q${x} ${top - 4} ${x + 18} ${top + 5}`
      : `M${x - side * 16} ${y - 13}Q${x - side * 2} ${y - 30} ${x + side * 18} ${y - 10}`;
    return `<clipPath id="${id}"><path d="M${x - 20} ${lid ? top + 5 : y - 8}Q${x} ${lid ? top - 4 : y - 34} ${x + 20} ${lid ? top + 5 : y - 8}V${y + 9}Q${x} ${y + 34} ${x - 20} ${y + 9}Z"/></clipPath>
      <g clip-path="url(#${id})"><ellipse cx="${x}" cy="${y}" rx="17.5" ry="22" fill="#fff"/>${iris}</g>
      <path d="${lash}" fill="none" ${line(5.2)}/>
      <path d="M${x + side * 18} ${lid ? top + 5 : y - 10}l${side * 5} -4" fill="none" ${line(3.4)}/>
      ${tear ? `<path transform="translate(${x + side * 13} ${y + 13}) scale(${side} 1)" d="M0 0Q12 4 9 11Q4 17 -1 11Q-4 6 0 0Z" fill="#c9efff" stroke="#5aa9cf" stroke-width="1.8"/>` : ''}`;
  }
  const eyes = (o) => eye(91, -1, o) + eye(149, 1, o);
  const happyEyes = [91, 149].map((x) => `<path d="M${x - 16} 123Q${x} 96 ${x + 16} 123" fill="none" ${line(5.6)}/>`).join('');

  // 눈썹: 안쪽 높이와 바깥쪽 높이
  const brows = (inL, outL, inR = inL, outR = outL) => `<path d="M76 ${outL}Q90 ${Math.min(inL, outL) - 3} 104 ${inL}M136 ${inR}Q150 ${Math.min(inR, outR) - 3} 164 ${outR}" fill="none" ${line(3.6)}/>`;
  const blush = (o = .75) => `<g fill="#ff8f86" opacity="${o}"><ellipse cx="76" cy="142" rx="12" ry="7"/><ellipse cx="164" cy="142" rx="12" ry="7"/></g>
    <path d="M69 144l3 -5M76 145l3 -5M161 145l3 -5M168 144l3 -5" fill="none" stroke="#ef6a62" stroke-width="1.8" stroke-linecap="round" opacity="${o}"/>`;

  // ── 팔 ── 소매가 길어서 손끝만 나온다. a: 어깨, m: 굽는 점, b: 소매 끝
  function arm([ax, ay], [mx, my], [bx, by]) {
    const len = Math.hypot(bx - mx, by - my) || 1, ux = (bx - mx) / len, uy = (by - my) / len;
    const at = (k, out) => `cx="${(bx + ux * out - uy * k).toFixed(1)}" cy="${(by + uy * out + ux * k).toFixed(1)}"`;
    const tips = [[-7.5, 15], [0, 18], [7.5, 15]];
    const hand = tips.map(([k, o]) => `<circle ${at(k, o)} r="6.6" fill="${INK}"/>`).join('')
      + tips.map(([k, o]) => `<circle ${at(k, o)} r="4.2" fill="${SKIN}"/>`).join('');
    const d = `M${ax} ${ay}Q${mx} ${my} ${bx} ${by}`;
    const cuff = (k) => `M${bx + ux * k - uy * 12} ${by + uy * k + ux * 12}L${bx + ux * k + uy * 12} ${by + uy * k - ux * 12}`;
    return `${hand}
      <path d="${d}" fill="none" ${line(36)}/><path d="${d}" fill="none" stroke="${HOOD}" stroke-width="30" stroke-linecap="round"/>
      <path d="${d}" fill="none" stroke="${HOOD_LIGHT}" stroke-width="7" stroke-linecap="round" transform="translate(-5 -5)" opacity=".8"/>
      <path d="${cuff(4)}" fill="none" stroke="${HOOD_SHADE}" stroke-width="3" stroke-linecap="round"/>`;
  }
  const L = [84, 190], R = [156, 190];
  const ARMS = {
    down: [arm(L, [58, 212], [56, 238]), arm(R, [182, 212], [184, 238])],
    hips: [arm(L, [34, 206], [66, 236]), arm(R, [206, 206], [174, 236])],
    up: [arm(L, [46, 196], [30, 160]), arm(R, [194, 196], [210, 160])],
    cheeks: [arm(L, [38, 214], [50, 172]), arm(R, [202, 214], [190, 172])],
    fists: [arm(L, [50, 200], [40, 222]), arm(R, [190, 200], [200, 222])],
    chin: [arm(L, [58, 212], [56, 238]), arm(R, [196, 226], [150, 182])],
    book: [arm(L, [52, 214], [84, 230]), arm(R, [188, 214], [160, 230])],
  };

  const BOOK = `<path d="M72 214Q98 206 120 218Q142 206 168 214V254Q142 247 120 258Q98 247 72 254Z" fill="#fffdf5" ${line()}/>
    <path d="M120 218V258" fill="none" ${line(2.4)}/>
    <path d="M82 224h26M82 232h26M82 240h26M82 221v22M91 220v24M100 220v25" fill="none" stroke="#c98d4b" stroke-width="1.6"/>
    <circle cx="91" cy="232" r="4" fill="${INK}"/><circle cx="100" cy="240" r="4" fill="#fff" stroke="${INK}" stroke-width="1.6"/>
    <path d="M131 227h26M131 235h20M131 243h24" fill="none" stroke="#a9968a" stroke-width="2.4" stroke-linecap="round"/>`;
  const PENCIL = `<g transform="rotate(28 172 208)"><path d="M167 186h10v32l-5 10l-5 -10z" fill="#ffd23e" ${line(2.4)}/><path d="M167 186h10v7h-10z" fill="#ff8f86" ${line(2.4)}/></g>`;

  const SWEAT = (x, y, s = 1) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 -11Q9 3 5 8Q0 13 -5 8Q-9 3 0 -11Z" fill="#c9efff" stroke="#5aa9cf" stroke-width="2"/>`;

  // ── 표정 7가지 ──
  const MOODS = {
    calm: { name: '평소', arms: 'down', face: () => eyes() + brows(88, 89) + blush()
      + `<path d="M111 147Q120 155 129 147" fill="none" ${line(3.4)}/>` },
    think: { name: '고민', arms: 'chin', face: () => eyes({ look: [4, -6] }) + brows(84, 90, 92, 82) + blush(.5)
      + `<path d="M110 150q5 -5 10 0t10 0" fill="none" ${line(3.4)}/>`,
      over: `<g fill="${WHITE}" ${line(2.6)}><circle cx="206" cy="62" r="4.5"/><circle cx="218" cy="46" r="6.5"/><circle cx="228" cy="24" r="9"/></g>` },
    smug: { name: '자신만만', arms: 'hips', face: () => eyes({ lid: .42, look: [0, 2] }) + brows(95, 86) + blush()
      + `<path d="M104 140Q120 156 138 137Q136 154 121 155Q109 154 104 140Z" fill="#a4322c" ${line(3)}/><path d="M128 145l3 7l4 -9z" fill="#fff"/>`,
      over: `<g fill="#fff3a8" ${line(2.4)}><path d="M212 44q2 10 12 12q-10 2 -12 12q-2 -10 -12 -12q10 -2 12 -12z"/><path d="M28 70q1.5 7 8 8q-6.5 1 -8 8q-1.5 -7 -8 -8q6.5 -1 8 -8z"/></g>` },
    panic: { name: '당황', arms: 'cheeks', face: () => eyes({ small: true }) + brows(80, 90) + blush(.9)
      + `<path d="M106 148Q113 141 120 146Q127 141 134 148Q138 160 128 159Q120 154 112 159Q102 160 106 148Z" fill="#a4322c" ${line(3)}/>`,
      over: SWEAT(210, 62, 1.15) + SWEAT(226, 92, .8) + SWEAT(30, 72, .95) },
    sulk: { name: '분함', arms: 'fists', puff: true, face: () => eyes({ tear: true }) + brows(98, 86)
      + `<path d="M112 152q8 -8 16 0" fill="none" ${line(3.8)}/>`,
      over: `<g fill="none" stroke="#e0263c" stroke-width="4.5" stroke-linecap="round"><path d="M208 40q2 9 -7 10M214 42q0 8 9 9M203 57q9 0 9 9M224 58q-8 0 -8 8"/></g>` },
    smile: { name: '해맑은 웃음', arms: 'up', face: () => happyEyes + brows(85, 91) + blush(1)
      + `<path d="M99 135Q120 141 141 135Q141 160 120 161Q99 160 99 135Z" fill="#a4322c" ${line(3.4)}/><path d="M107 153Q120 144 133 153Q128 160 120 160Q112 160 107 153Z" fill="#ff8f86"/><path d="M103 138Q120 143 137 138L136 142Q120 147 104 142Z" fill="#fff"/>` },
    study: { name: '공부 중', arms: 'book', face: () => eyes({ look: [0, 5], lid: .24 }) + brows(92, 89) + blush()
      + `<path d="M112 149Q120 154 128 149" fill="none" ${line(3.4)}/><path d="M121 152q1 8 6 6q4 -2 1 -8z" fill="#ff8f86" ${line(2)}/>`, prop: BOOK, after: PENCIL },
  };

  const DEFS = `<defs>
    <linearGradient id="d-amber" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8a3406"/><stop offset=".5" stop-color="#ee8a0c"/><stop offset="1" stop-color="#ffd14a"/></linearGradient>
    <clipPath id="d-bangs"><path d="M190 100Q186 80 178 68Q176 82 168 89Q164 74 156 64Q150 80 138 87Q139 74 132 64Q124 80 107 88Q109 74 104 65Q94 80 79 89Q76 80 70 69Q58 80 50 100C44 44 78 14 120 14C162 14 196 44 190 100Z"/></clipPath>
  </defs>`;

  // 뒷머리: 턱선에서 안으로 말리는 단발
  const BACK_HAIR = `<path d="M120 10C62 10 32 48 32 98C32 130 34 150 44 166Q60 176 78 166H162Q180 176 196 166C206 150 208 130 208 98C208 48 178 10 120 10Z" fill="${HAIR}" ${line()}/>`;
  const LEGS = `<path d="M100 270v44M140 270v44" fill="none" ${line(27)}/><path d="M100 270v44M140 270v44" fill="none" stroke="${SKIN}" stroke-width="21"/>
    <path d="M107 282v26M147 282v26" fill="none" stroke="${SKIN_SHADE}" stroke-width="6"/>
    <path d="M89 306h22v8h-22zM129 306h22v8h-22z" fill="#fff" ${line(2.6)}/>
    ${[[100, -1], [140, 1]].map(([x, s]) => `<path d="M${x - 13} 314h26q${s > 0 ? 12 : 3} 5 ${s > 0 ? 12 : 3} 20h-${s > 0 ? 38 : 38}q0 -15 ${s > 0 ? 0 : 9} -20z" fill="#3c7fb8" ${line()}/>
      <path d="M${x + (s > 0 ? -13 : -22)} 333h38" fill="none" stroke="#fff" stroke-width="5"/><path d="M${x + (s > 0 ? -14 : -23)} 337h40" fill="none" ${line(3)}/>
      <path d="M${x - 5} 319h11M${x - 5} 325h11" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>`).join('')}
    <path d="M78 252h84l3 32h-40l-5 -12l-5 12h-40z" fill="#4a4f6b" ${line()}/><path d="M80 278h32M128 278h34" fill="none" stroke="#7a81a6" stroke-width="2.6"/>`;
  const BODY = `<path d="M88 172C70 178 66 210 66 262Q120 274 174 262C174 210 170 178 152 172Z" fill="${HOOD}" ${line()}/>
    <path d="M152 174C168 182 172 212 172 261Q156 265 140 266Q160 220 152 174Z" fill="${HOOD_SHADE}" opacity=".55"/>
    <path d="M67 254Q120 266 173 254" fill="none" stroke="${HOOD_SHADE}" stroke-width="3"/>
    <path d="M92 254l8 -26h40l8 26q-28 5 -56 0z" fill="${HOOD_LIGHT}" ${line(2.6)}/>`;
  const HOOD_BACK = `<path d="M70 150Q50 178 82 194Q120 206 158 194Q190 178 170 150Z" fill="${HOOD_SHADE}" ${line()}/>`;
  const HOOD_FRONT = `<path d="M74 166Q78 192 120 197Q162 192 166 166Q150 182 120 182Q90 182 74 166Z" fill="${HOOD}" ${line()}/>
    <path d="M106 192v22M134 192v20" fill="none" ${line(5.4)}/><path d="M106 192v22M134 192v20" fill="none" stroke="${WHITE}" stroke-width="2.8" stroke-linecap="round"/>`;

  // 부풀린 볼은 옆머리보다 앞으로 튀어나온다
  const PUFF = [[1, 0], [-1, 240]].map(([s, x]) => `<g transform="translate(${x} 0) scale(${s} 1)">
    <path d="M66 127Q43 122 42 145Q44 167 80 160L74 142Z" fill="${SKIN}"/><path d="M66 127Q43 122 42 145Q44 167 77 163" fill="none" ${line()}/>
    <ellipse cx="62" cy="147" rx="14" ry="11" fill="#ff6f66" opacity=".7"/><path d="M51 141q2 -6 8 -7" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/></g>`).join('');

  function head(mood) {
    const face = mood.puff
      ? 'M60 92C46 112 44 146 66 154C84 168 104 169 120 169C136 169 156 168 174 154C196 146 194 112 180 92C182 50 155 34 120 34C85 34 58 50 60 92Z'
      : 'M59 92C59 136 88 169 120 169C152 169 181 136 181 92C182 50 155 34 120 34C85 34 58 50 59 92Z';
    return `<path d="${face}" fill="${SKIN}" ${line()}/>
      <g clip-path="url(#d-bangs)" transform="translate(0 7)"><path d="M40 0h160v110h-160z" fill="${SKIN_SHADE}" opacity=".8"/></g>
      ${mood.face()}
      <path d="M190 100Q186 80 178 68Q176 82 168 89Q164 74 156 64Q150 80 138 87Q139 74 132 64Q124 80 107 88Q109 74 104 65Q94 80 79 89Q76 80 70 69Q58 80 50 100C44 44 78 14 120 14C162 14 196 44 190 100Z" fill="${HAIR}"/><path d="M190 100Q186 80 178 68Q176 82 168 89Q164 74 156 64Q150 80 138 87Q139 74 132 64Q124 80 107 88Q109 74 104 65Q94 80 79 89Q76 80 70 69Q58 80 50 100" fill="none" ${line()}/>
      <path d="M108 13C94 34 87 56 79 89Q94 80 104 65C106 46 112 30 124 12Z" fill="${WHITE}" ${line(2.6)}/>
      <path d="M112 24C104 38 100 52 95 70" fill="none" stroke="#d9d0de" stroke-width="3" stroke-linecap="round"/>
      <path d="M138 34Q162 38 174 58" fill="none" stroke="${HAIR_LIGHT}" stroke-width="7" stroke-linecap="round"/>
      <path d="M60 60Q66 46 78 38" fill="none" stroke="${HAIR_LIGHT}" stroke-width="6" stroke-linecap="round"/>
      <path d="M50 92Q42 128 52 160Q62 164 66 156Q54 128 58 88ZM190 92Q198 128 188 160Q178 164 174 156Q186 128 182 88Z" fill="${HAIR}" ${line()}/>
      ${mood.puff ? PUFF : ''}
      <g ${line(2.8)}><circle cx="186" cy="80" r="12" fill="#1c1518" stroke="#fff"/><circle cx="172" cy="66" r="12.5" fill="#fff"/></g>
      <path d="M165 63q3 -5 8 -5" fill="none" stroke="#d9d0de" stroke-width="3" stroke-linecap="round"/><path d="M180 77q2 -4 6 -4" fill="none" stroke="#8c808a" stroke-width="2.6" stroke-linecap="round"/>`;
  }

  function draw(name) {
    const mood = MOODS[name];
    const [left, right] = ARMS[mood.arms];
    // 턱을 괴거나 볼을 감싸는 팔은 얼굴 앞에 온다
    const front = mood.arms === 'chin' || mood.arms === 'cheeks';
    return `<svg class="dori" viewBox="0 0 240 344" role="img" aria-label="도리: ${mood.name}">${DEFS}
      <g class="dori-body">${BACK_HAIR}${LEGS}${HOOD_BACK}${BODY}${front ? '' : (mood.prop || '') + left + right}${HOOD_FRONT}
      <g class="dori-head">${head(mood)}</g>${front ? left + right : ''}${mood.after || ''}${mood.over || ''}</g></svg>`;
  }

  // ── 형세 -> 표정 ──
  // AI.outlook이 배운 점수로 계산한 형세(-1 불리 ~ 1 유리)를 표정으로 바꾼다.
  // null은 아직 배운 것이 없어 유불리를 모른다는 뜻이다.
  function moodFor(outlook) {
    if (outlook === null) return 'calm';
    if (outlook >= 0.35) return 'smug';
    if (outlook <= -0.6) return 'panic';
    if (outlook <= -0.2) return 'think';
    return 'calm';
  }

  // ── 대사 ── 확인할 수 없는 말(이겼다, 막을 수 있다)은 하지 않는다.
  const LINES = {
    fresh: ['5개 이으면 이긴다며? 그것만 알아!', '아직 아무것도 몰라. 일단 둬 볼래!'],
    start: ['한 판 더! 이번엔 안 져.', '좋아, 시작하자!', '지난번이랑은 다를걸?'],
    calm: ['흠, 아직은 모르겠는데?', '천천히 가 보자.', '이 판, 재밌어질 것 같은데?'],
    think: ['음… 이거 좀 찜찜한데.', '잠깐, 저 돌들 신경 쓰여.', '내가 좀 밀리나?'],
    smug: ['헤헤, 느낌 좋은데?', '어때, 좀 늘었지?', '이 모양, 마음에 들어!'],
    panic: ['어, 어라? 이거 위험한데!', '으악, 잠깐만!', '이런 모양에서 진 적 있는데…!'],
    lose: ['으으… 분해! 다시 해!', '흥! 방금 건 진짜 아까웠어!', '우씨… 다음엔 안 져!'],
    win: ['이겼다! 봤지, 봤지?', '야호! 내가 이겼어!'],
    draw: ['꽉 찼네! 비겼다!', '무승부! 이것도 나쁘지 않아.'],
    study: ['방금 판, 노트에 적는 중…', '잠깐, 까먹기 전에 정리 좀!'],
    nothing: ['이번엔 크게 달라진 건 없어. 그래도 적어 뒀어!'],
  };

  // 같은 대사가 연달아 나오지 않게 고른다
  const lastLine = {};
  function say(kind, random = Math.random) {
    const choices = LINES[kind].filter((l) => l !== lastLine[kind]);
    const pick = (choices.length ? choices : LINES[kind])[Math.floor(random() * (choices.length || 1))];
    lastLine[kind] = pick;
    return pick;
  }

  // 공부가 끝난 뒤의 자랑. 연습장의 '배운 것'에서 실제로 가장 많이 오른 점수만 말한다.
  function brag(learned) {
    const up = learned?.changes.find((c) => c.change > 0);
    if (!up) return say('nothing');
    return `나 배웠어! ‘${up.short}’ 점수가 ${up.change.toFixed(2)} 올랐어!`;
  }

  root.Dori = Object.assign(root.Dori || {}, { Character: { MOODS, LINES, draw, moodFor, say, brag } });
  if (typeof module !== 'undefined') module.exports = root.Dori;
})(globalThis);
