// 대국 화면. 내 차례에는 터치를 받고, 도리 차례에는 AI에게 묻고, 판이 끝나면 공부를 시킨다.
(function () {
  const { CONFIG, Rules, AI, Learn, Storage, Character, Practice, PracticeUI, RecordsUI } = Dori;
  const { BLACK } = Rules;
  const SIZE = CONFIG.rules.size;
  const $ = (id) => document.getElementById(id);
  const NAME = { me: '나', dori: '도리' };

  // localStorage는 읽는 것만으로도 막힐 수 있다. 그때는 저장 없이 둔다.
  const store = Storage.createStore({
    getItem: (k) => localStorage.getItem(k),
    setItem: (k, v) => localStorage.setItem(k, v),
    removeItem: (k) => localStorage.removeItem(k),
  }, CONFIG.rules);

  let game;
  let preview = null; // 한 번 눌러 미리보기 중인 칸
  const cells = [];
  let { brain, problem } = store.load(); // 도리의 기억
  let saved = problem !== 'blocked';     // 마지막 저장이 됐는지
  let stale = false;                     // 다른 창에서 기억이 바뀌었는지
  let studying = false;
  let studyNote = '';

  // ── 도리의 표정과 말 ──
  let mood = null;
  let scene = 0; // 새 장면이 시작되면 예약해 둔 표정은 무효가 된다
  function act(nextMood, speech) {
    if (nextMood !== mood) {
      mood = nextMood;
      $('dori').innerHTML = Character.draw(mood);
    }
    $('speech').textContent = speech;
  }
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // 대국 중 표정은 형세를 따른다. 표정이 바뀌거나, 한동안 조용했으면 말한다.
  let spokeAt = 0;
  function react() {
    const next = Character.moodFor(AI.outlook(brain.weights, game.board, game.rules, Rules.colorOf(game, 'dori')));
    if (next === mood && game.moves.length - spokeAt < 10) return;
    spokeAt = game.moves.length;
    act(next, Character.say(next));
  }

  // 판이 끝난 뒤: 결과에 반응 -> 공부 -> 해맑게 자랑. 다음 판 버튼은 기다리지 않아도 된다.
  async function finale(studied) {
    const now = ++scene;
    const result = Learn.toRecord(game).result;
    const [face, line] = { me: ['sulk', 'lose'], dori: ['smile', 'win'], draw: ['calm', 'draw'] }[result];
    act(face, Character.say(line));
    await wait(CONFIG.reactMs);
    if (now !== scene) return;
    act('study', Character.say('study'));
    const [ok] = await Promise.all([studied, wait(CONFIG.reactMs)]);
    if (now !== scene) return;
    if (ok) act('smile', Character.brag(Practice.learnedChanges(brain, CONFIG.learn)));
    else act('think', '어라, 이번 판은 못 적었어…');
  }

  function buildBoard() {
    $('board').style.setProperty('--n', SIZE);
    let d = '';
    for (let i = 0; i < SIZE; i++) {
      d += `M.5 ${i + .5}H${SIZE - .5}M${i + .5} .5V${SIZE - .5}`;
    }
    const mid = (SIZE - 1) / 2, edge = SIZE < 13 ? 2 : 3;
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

  const isTurn = (player) => !stale && game.status === 'playing' && Rules.playerOf(game, game.turn) === player;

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
    saved = store.saveCurrent(game, brain.games.length);
    proceed();
  }

  // 지금 판의 상태에 맞춰 다음 일을 한다: 도리가 두거나, 공부하거나, 나를 기다린다.
  function proceed() {
    if (game.status !== 'playing') {
      finale(study());
      return;
    }
    render();
    react();
    if (isTurn('dori')) {
      const waiting = game;
      setTimeout(() => {
        // 기다리는 사이에 불러오기나 초기화로 판이 바뀌었으면 두지 않는다
        if (waiting === game && isTurn('dori')) place(AI.chooseMove(brain.weights, game.board, game.rules, game.turn));
      }, CONFIG.thinkMs);
    }
  }

  // 공부가 끝나야 다음 판을 시작할 수 있다. 그동안에도 화면은 멈추지 않는다.
  async function study() {
    studying = true;
    let ok = true;
    render();
    try {
      await Learn.study(brain, Learn.toRecord(game), CONFIG.learn);
      studyNote = '';
      // 기억을 먼저 저장하고 두던 판을 지운다. 그 사이에 꺼져도 판 번호로 이미 배운 판인지 안다.
      if (!stale) {
        saved = store.save(brain);
        if (saved) store.clearCurrent();
      }
    } catch (error) {
      console.error(error);
      ok = false;
      studyNote = '이번 판은 공부하지 못했어요. 점수는 그대로예요.';
    }
    studying = false;
    render();
    route();
    return ok;
  }

  function startGame(first) {
    game = Rules.createGame(CONFIG.rules, first);
    preview = null;
    scene++;
    spokeAt = 0;
    act('calm', Character.say(brain.games.length ? 'start' : 'fresh'));
    proceed();
  }

  // 선공은 매판 교대
  const nextFirst = () => {
    const last = brain.games[brain.games.length - 1];
    return last ? Rules.otherPlayer(last.first) : CONFIG.firstPlayer;
  };

  // 기억을 통째로 바꾼다(불러오기). null이면 처음부터(초기화).
  function replaceBrain(next) {
    brain = next || Learn.createBrain(CONFIG.rules);
    problem = null;
    studyNote = '';
    store.clearCurrent();
    saved = store.save(brain);
    startGame(nextFirst());
    return saved;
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

    const tally = Storage.countResults(brain.games);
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
    $('hint').textContent = stale ? '다른 창에서 두고 있어요. 새로고침하면 이어져요.' : over ? studying ? '도리가 공부하고 있어요.'
      : `다음 판은 ${NAME[Rules.otherPlayer(game.first)]}부터 둬요.`
      : isTurn('dori') ? '도리가 생각하고 있어요.'
      : preview !== null ? '같은 칸을 또 눌러도 놓여요.'
      : '놓을 칸을 눌러 보세요.';
    $('next').disabled = stale || studying || (!over && preview === null);
    $('next').textContent = studying ? '공부 중…' : over ? '다음 판' : '여기에 두기';
    $('note').textContent = [
      problem === 'broken' && '저장된 기록이 깨져서 새로 시작했어요. 깨진 기록은 따로 보관했어요.',
      !saved && '저장이 안 되고 있어요. 페이지를 닫으면 사라져요.',
      studyNote || `도리가 배운 판 ${brain.games.length}판`,
    ].filter(Boolean).join(' ');
  }

  // 대국, 연습장, 기록은 따로 있는 화면이다. 주소의 #으로 구분해서 폰의 뒤로 가기도 통한다.
  const recordsApp = { brain: () => brain, busy: () => studying || stale, replace: replaceBrain };
  let shown = null;
  function route() {
    const name = ['practice', 'records'].find((id) => location.hash === '#' + id) || 'game';
    for (const id of ['game', 'practice', 'records']) $(id).hidden = id !== name;
    if (name === 'practice') {
      $('practice-dori').innerHTML = Character.draw('study');
      PracticeUI.render(brain, studying);
    }
    if (name === 'records') {
      if (shown !== name) RecordsUI.clearNote();
      RecordsUI.render(recordsApp);
    }
    if (shown !== name) scrollTo(0, 0);
    shown = name;
  }

  buildBoard();
  RecordsUI.init(recordsApp);
  addEventListener('hashchange', route);
  // 두 창에서 동시에 두면 서로 덮어쓰므로, 나중에 둔 창만 살린다
  addEventListener('storage', (e) => {
    if (e.key !== null && ![store.KEYS.brain, store.KEYS.current].includes(e.key)) return;
    stale = true;
    render();
  });
  $('next').addEventListener('click', () => {
    if (game.status === 'playing') {
      if (preview !== null) tap(preview);
    } else if (!studying) {
      startGame(nextFirst());
    }
  });

  // 두던 판이 있으면 이어서, 없으면 새 판. 공부하기 전에 꺼진 판이면 지금 공부한다.
  game = store.loadCurrent(brain.games.length);
  if (game) { act('calm', '어디까지 뒀더라? 이어서 하자!'); spokeAt = game.moves.length; proceed(); } else startGame(nextFirst());
  route();
  // 브라우저가 저장 공간을 함부로 비우지 않게 부탁한다 (들어주지 않을 수도 있다)
  navigator.storage?.persist?.().catch(() => {});
})();
