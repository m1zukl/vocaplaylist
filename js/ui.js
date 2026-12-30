// 대국 화면. 내 차례에는 터치를 받고, 도리 차례에는 AI에게 묻고, 판이 끝나면 공부를 시킨다.
(function () {
  const { CONFIG, Rules, AI, Learn, PracticeUI } = Dori;
  const { BLACK } = Rules;
  const SIZE = CONFIG.rules.size;
  const $ = (id) => document.getElementById(id);
  const NAME = { me: '나', dori: '도리' };

  let game = Rules.createGame(CONFIG.rules, CONFIG.firstPlayer);
  let preview = null; // 한 번 눌러 미리보기 중인 칸
  const tally = { me: 0, dori: 0, draw: 0 };
  const cells = [];
  // 도리의 기억. 아직 저장하지 않으므로 페이지를 닫으면 사라진다(5단계에서 저장).
  const brain = Learn.createBrain(CONFIG.rules);
  let studying = false;
  let studyNote = '';

  function buildBoard() {
    $('board').style.setProperty('--n', SIZE);
    let d = '';
    for (let i = 0; i < SIZE; i++) {
      d += `M.5 ${i + .5}H${SIZE - .5}M${i + .5} .5V${SIZE - .5}`;
    }
    const mid = (SIZE - 1) / 2, edge = 2;
    const stars = SIZE % 2 && SIZE >= 9
      ? [[edge, edge], [edge, SIZE - 1 - edge], [mid, mid], [SIZE - 1 - edge, edge], [SIZE - 1 - edge, SIZE - 1 - edge]]
      : [];
    $('lines').setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
    $('lines').innerHTML = `<path d="${d}"/>` +
      stars.map(([r, c]) => `<circle cx="${c + .5}" cy="${r + .5}" r=".08"/>`).join('');

    for (let i = 0; i < SIZE * SIZE; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = i === Math.floor(SIZE * SIZE / 2) ? 0 : -1;
      b.addEventListener('click', () => tap(i));
      cells.push(b);
      $('cells').append(b);
    }
    $('cells').addEventListener('keydown', moveFocus);
  }

  // 키보드: 방향키로 칸 이동, Enter나 Space로 누르기
  function moveFocus(e) {
    const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
    const at = cells.indexOf(document.activeElement);
    if (!step || at < 0) return;
    e.preventDefault();
    const r = Math.floor(at / SIZE) + step[0], c = at % SIZE + step[1];
    if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return;
    cells[at].tabIndex = -1;
    cells[r * SIZE + c].tabIndex = 0;
    cells[r * SIZE + c].focus();
  }

  const isTurn = (player) => game.status === 'playing' && Rules.playerOf(game, game.turn) === player;

  function tap(cell) {
    if (!isTurn('me') || !Rules.canPlay(game, cell)) return;
    if (preview !== cell) {
      preview = cell;
      render();
    } else {
      place(cell);
    }
  }

  function place(cell) {
    preview = null;
    Rules.play(game, cell);
    if (game.status === 'playing') {
      render();
      if (isTurn('dori')) setTimeout(doriMove, CONFIG.thinkMs);
    } else {
      tally[game.status === 'draw' ? 'draw' : Rules.playerOf(game, game.winner)]++;
      study();
    }
  }

  const doriMove = () => place(AI.chooseMove(brain.weights, game.board, game.rules, game.turn));

  // 공부가 끝나야 다음 판을 시작할 수 있다. 그동안에도 화면은 멈추지 않는다.
  async function study() {
    studying = true;
    render();
    try {
      await Learn.study(brain, Learn.toRecord(game), CONFIG.learn);
      studyNote = '';
    } catch (error) {
      console.error(error);
      studyNote = '이번 판은 공부하지 못했어요. 점수는 그대로예요.';
    }
    studying = false;
    render();
    route();
  }

  function nextGame() {
    if (studying) return;
    game = Rules.createGame(CONFIG.rules, Rules.otherPlayer(game.first));
    preview = null;
    render();
    if (isTurn('dori')) setTimeout(doriMove, CONFIG.thinkMs);
  }

  const colorName = (color) => (color === BLACK ? 'black' : 'white');

  function render() {
    const last = game.moves[game.moves.length - 1];
    cells.forEach((b, i) => {
      const stone = game.board[i];
      const shown = stone || (i === preview ? game.turn : 0);
      b.className = [
        shown && 'stone ' + colorName(shown),
        i === preview && 'preview',
        i === last && 'last',
        game.line.includes(i) && 'win',
      ].filter(Boolean).join(' ');
      const what = stone ? (stone === BLACK ? '흑돌' : '백돌') : i === preview ? '미리보기' : '빈칸';
      b.setAttribute('aria-label', `${Math.floor(i / SIZE) + 1}행 ${i % SIZE + 1}열 ${what}`);
    });

    for (const p of ['me', 'dori']) {
      const el = $('p-' + p);
      el.querySelector('i').className = colorName(Rules.colorOf(game, p));
      el.querySelector('b').textContent = tally[p] + '승';
      const active = game.status === 'playing'
        ? Rules.playerOf(game, game.turn) === p
        : game.status === 'won' && Rules.playerOf(game, game.winner) === p;
      el.classList.toggle('on', active);
    }

    const over = game.status !== 'playing';
    const who = NAME[Rules.playerOf(game, game.status === 'won' ? game.winner : game.turn)];
    $('title').textContent = game.status === 'won' ? `${who} 승리!` : over ? '무승부' : `${who} 차례`;
    $('hint').textContent = over ? studying ? '도리가 이번 판을 공부하고 있어요.'
      : `공부 끝! 다음 판은 ${NAME[Rules.otherPlayer(game.first)]}부터 둬요.`
      : isTurn('dori') ? '도리가 생각하고 있어요.'
      : preview !== null ? '같은 칸을 한 번 더 누르면 놓아요.'
      : '놓을 칸을 눌러 보세요.';
    $('next').hidden = !over;
    $('next').disabled = studying;
    $('next').textContent = studying ? '공부 중…' : '다음 판';
    $('note').textContent = [`도리가 배운 판 ${brain.games.length}판`, studyNote].filter(Boolean).join(' · ');
  }

  // 대국 화면과 연습장은 따로 있는 화면이다. 주소의 #practice로 구분해서 폰의 뒤로 가기도 통한다.
  function route() {
    const practice = location.hash === '#practice';
    if ($('game').hidden !== practice) scrollTo(0, 0);
    $('game').hidden = practice;
    $('practice').hidden = !practice;
    if (practice) PracticeUI.render(brain, studying);
  }

  buildBoard();
  addEventListener('hashchange', route);
  $('next').addEventListener('click', nextGame);
  render();
  route();
})();
