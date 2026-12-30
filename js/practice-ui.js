// 연습장 화면. 계산은 practice.js가 하고, 여기서는 보여 주기만 한다.
(function (root) {
  const { CONFIG, Rules, Practice } = root.Dori;
  const $ = (id) => document.getElementById(id);
  let page = 0;        // 보고 있는 오답 (0 = 가장 최근)
  let seenGames = 0;   // 새 판이 생기면 가장 최근 오답으로 돌아가려고 기억한다

  // 2 자리 숫자로. -0.00은 0.00으로.
  const num = (x) => (Math.abs(x) < 0.005 ? 0 : x).toFixed(2);

  function render(brain, studying) {
    if (seenGames !== brain.games.length) page = 0;
    seenGames = brain.games.length;
    renderLearned(brain, studying);
    renderMistakes(brain);
  }

  function renderLearned(brain, studying) {
    const lesson = Practice.learnedChanges(brain, CONFIG.learn);
    let html = '<h2>배운 것</h2>';
    if (studying) html += '<p>방금 둔 판은 아직 공부하고 있어. 잠깐만!</p>';
    if (!lesson) {
      if (!studying) html += '<p>아직 배운 게 없어. 한 판 두고 나면 여기에 적을게.</p>';
      $('learned').innerHTML = html;
      return;
    }
    const result = { me: '네가 이긴 판', dori: '내가 이긴 판', draw: '비긴 판' }[lesson.result];
    html += `<p>${lesson.number}번째 판(${result})을 배우기 전과 후의 점수야. 네가 둔 수도 내가 둔 것처럼 바꿔서 셌어.</p>`;
    if (!lesson.changes.length) html += '<p>이번에는 크게 변한 점수가 없어.</p>';
    const span = Math.max(...lesson.changes.flatMap((c) => [Math.abs(c.before), Math.abs(c.after)]));
    const x = (v) => 50 + (v / span) * 46;
    html += '<ul>' + lesson.changes.map((c) => `<li class="change">
      <strong>${c.text}</strong>
      <div class="nums"><span>전 ${num(c.before)}</span>
        <div class="track" aria-hidden="true">
          <i style="left:${Math.min(x(c.before), x(c.after))}%;width:${Math.abs(x(c.after) - x(c.before))}%"></i>
          <b style="left:${x(c.before)}%"></b><b class="after" style="left:${x(c.after)}%"></b>
        </div><span>후 ${num(c.after)}</span></div>
      <p>이런 칸에 ${c.change > 0 ? '더' : '덜'} 두고 싶어졌어.</p>
      <p class="why">${c.why}</p></li>`).join('') + '</ul>';
    $('learned').innerHTML = html;
  }

  // 작은 판. pick: 도리가 고른 칸(빨간 테두리), 점선: 상대가 그다음에 실제로 둔 칸
  function miniBoard(m, pick, label) {
    const n = m.size;
    const spot = (cell) => `cx="${cell % n + .5}" cy="${Math.floor(cell / n) + .5}"`;
    const dye = (color) => (color === Rules.BLACK ? 'b' : 'w');
    let d = '';
    for (let i = 0; i < n; i++) d += `M.5 ${i + .5}H${n - .5}M${i + .5} .5V${n - .5}`;
    return `<svg class="mini" viewBox="0 0 ${n} ${n}" role="img" aria-label="${label}"><path d="${d}"/>` +
      m.board.map((s, i) => (s ? `<circle class="${dye(s)}" ${spot(i)} r=".42"/>` : '')).join('') +
      `<circle class="${dye(m.color)}" ${spot(pick)} r=".42"/>` +
      (m.next === pick ? '' : `<circle class="five" ${spot(m.next)} r=".3"/>`) +
      `<circle class="pick" ${spot(pick)} r=".43"/></svg>`;
  }

  const place = (cell, n) => `${Math.floor(cell / n) + 1}행 ${cell % n + 1}열`;

  function verdict(m) {
    switch (m.status) {
      case 'wrong':
        return ['아직 못 배웠어.', `다시 풀어도 못 버티는 칸을 골라. 그 칸은 ${num(m.nowScore)}점인데, 버틸 수 있는 칸은 가장 높아도 ${num(m.safeScore)}점이야.`];
      case 'guess':
        return ['아직 못 배웠어.', `점수가 똑같은 칸이 ${m.choices}개라 찍어야 해. 위에는 그중 하나를 그렸어.`];
      case 'learned':
        return ['이제 버틸 수 있어!', '지금 고른 칸이면 네가 바로 이기지도, 5목 자리를 한꺼번에 두 곳 만들지도 못해. 그 뒤까지 이긴다는 뜻은 아니야.'];
      default:
        return ['어디서 틀렸는지 못 찾았어.', '한 수씩 되짚어 봤는데, 딱 이 수 때문에 졌다고 할 차례가 없었어. 그래서 마지막 차례를 그렸어.'];
    }
  }

  const turnName = (n) => (n === 0 ? '내 마지막 차례야' : `내 마지막 차례보다 ${n}차례 앞이야`);

  function renderMistakes(brain) {
    const lost = Practice.lostGames(brain);
    let html = '<h2>진 판의 오답</h2>';
    if (!lost.length) {
      $('mistakes').innerHTML = html + '<p>아직 내가 진 판이 없어.</p>';
      return;
    }
    page = Math.min(page, lost.length - 1);
    const m = Practice.reviewMistake(brain, lost[page]);
    const [head, detail] = verdict(m);
    html += `<p>${m.number}번째 판, ${turnName(m.turnsBefore)}. 빨간 테두리는 내가 고른 칸이고, 점선은 그때 네가 바로 다음에 둔 칸이야.</p>
      <div class="pair">
        <figure><figcaption>그때 둔 수</figcaption>${miniBoard(m, m.then, `그때 둔 수 ${place(m.then, m.size)}`)}</figure>
        <figure><figcaption>지금 둘 수</figcaption>${miniBoard(m, m.now, `지금 둘 수 ${place(m.now, m.size)}`)}</figure>
      </div>
      <p class="verdict">${head}</p><p>${detail}</p>`;
    if (lost.length > 1) {
      html += `<div class="pager"><button type="button" id="newer" ${page === 0 ? 'disabled' : ''}>최근</button>
        <span>${lost.length}개 중 ${page + 1}번째</span>
        <button type="button" id="older" ${page === lost.length - 1 ? 'disabled' : ''}>이전</button></div>`;
    }
    $('mistakes').innerHTML = html;
    for (const [id, step] of [['newer', -1], ['older', 1]]) {
      $(id)?.addEventListener('click', () => {
        page += step;
        renderMistakes(brain);
        ($(id).disabled ? $(id === 'newer' ? 'older' : 'newer') : $(id)).focus();
      });
    }
  }

  root.Dori.PracticeUI = { render };
})(globalThis);
