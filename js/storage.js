// 저장과 백업. 기보, 점수, 두던 판을 브라우저(localStorage)에 넣고 뺀다.
// 전적은 따로 저장하지 않고 항상 기보에서 센다. 그래야 서로 어긋날 수 없다.
(function (root) {
  const Rules = root.Dori?.Rules || require('./rules.js').Rules;
  const AI = root.Dori?.AI || require('./ai.js').AI;
  const Learn = root.Dori?.Learn || require('./learn.js').Learn;

  const APP = 'dori-omok', VERSION = 1;
  const PLAYERS = ['me', 'dori'];
  const sameRules = (a, b) => ['size', 'winLength', 'overlineWins'].every((k) => a?.[k] === b[k]);
  const fail = (message) => { throw new Error(message); };

  // 기억 -> 글자. 규칙은 판마다 같으므로 한 번만 적는다.
  function serialize(brain) {
    return JSON.stringify({
      app: APP, version: VERSION, rules: brain.rules,
      games: brain.games.map(({ first, moves, result }) => ({ first, moves, result })),
      weights: [...brain.weights],
      lesson: brain.lesson && {
        game: brain.lesson.game, before: [...brain.lesson.before], after: [...brain.lesson.after],
      },
    });
  }

  function readWeights(list, rules) {
    if (!Array.isArray(list) || list.length !== AI.weightCount(rules) || !list.every(Number.isFinite)) {
      fail('점수가 깨져 있어요.');
    }
    return Float64Array.from(list);
  }

  // 기보를 처음부터 다시 둬 보며 확인한다
  function replay(first, moves, rules) {
    if (!PLAYERS.includes(first) || !Array.isArray(moves)) fail('기보가 깨져 있어요.');
    const game = Rules.createGame(rules, first);
    for (const cell of moves) if (!Rules.play(game, cell)) fail('기보에 둘 수 없는 수가 있어요.');
    return game;
  }

  // 글자 -> 기억. 조금이라도 이상하면 아무것도 만들지 않고 이유를 던진다.
  function parse(text, rules) {
    let data;
    try { data = JSON.parse(text); } catch { fail('백업 파일이 아니에요.'); }
    if (data?.app !== APP) fail('도리의 백업 파일이 아니에요.');
    if (data.version !== VERSION) fail('이 버전에서는 읽을 수 없는 백업이에요.');
    if (!Number.isInteger(data.rules?.size)) fail('백업의 규칙 정보가 깨져 있어요.');
    if (!sameRules(data.rules, rules)) {
      fail(`다른 규칙의 백업이에요. (백업은 ${data.rules.size}줄 판, 지금은 ${rules.size}줄 판)`);
    }
    if (!Array.isArray(data.games)) fail('기보가 깨져 있어요.');

    const brain = Learn.createBrain(rules);
    brain.games = data.games.map((saved) => {
      const game = replay(saved?.first, saved?.moves, rules);
      if (game.status === 'playing') fail('끝나지 않은 기보가 섞여 있어요.');
      const record = Learn.toRecord(game);
      if (record.result !== saved.result) fail('기보와 승패가 맞지 않아요.');
      return record;
    });
    brain.weights = readWeights(data.weights, rules);
    if (!brain.games.length && brain.weights.some((w) => w !== 0)) fail('기보 없이 점수만 있는 백업이에요.');
    if (data.lesson) {
      if (!brain.games[data.lesson.game]) fail('공부 기록이 깨져 있어요.');
      brain.lesson = {
        game: data.lesson.game,
        before: readWeights(data.lesson.before, rules), after: readWeights(data.lesson.after, rules),
      };
    }
    return brain;
  }

  const countResults = (games) => {
    const count = { me: 0, dori: 0, draw: 0 };
    for (const g of games) count[g.result]++;
    return count;
  };

  // storage: localStorage처럼 getItem/setItem/removeItem이 있는 것. 테스트에서는 가짜를 넣는다.
  // 규칙마다 저장 칸이 달라서, 판 크기를 바꿔도 예전 크기로 키운 도리가 지워지지 않는다.
  function createStore(storage, rules) {
    const key = `${APP}:${rules.size}-${rules.winLength}-${rules.overlineWins ? 'over' : 'exact'}`;
    const KEYS = { brain: `${key}:brain`, current: `${key}:current`, broken: `${key}:broken` };

    const attempt = (work) => {
      try { work(); return true; } catch (error) { console.error(error); return false; }
    };

    return {
      KEYS,
      // 저장된 기억을 읽는다. 깨져 있으면 원본을 따로 옮겨 두고 새로 시작한다.
      load() {
        let text = null;
        try { text = storage.getItem(KEYS.brain); } catch { return { brain: Learn.createBrain(rules), problem: 'blocked' }; }
        if (text === null) return { brain: Learn.createBrain(rules), problem: null };
        try {
          return { brain: parse(text, rules), problem: null };
        } catch (error) {
          console.error(error);
          const kept = attempt(() => storage.setItem(KEYS.broken, text));
          return { brain: Learn.createBrain(rules), problem: kept ? 'broken' : 'blocked' };
        }
      },
      save: (brain) => attempt(() => storage.setItem(KEYS.brain, serialize(brain))),

      // 두던 판. number = 몇 번째 판인지. 이미 배운 판을 두 번 배우지 않으려고 적어 둔다.
      saveCurrent: (game, number) => attempt(() =>
        storage.setItem(KEYS.current, JSON.stringify({ number, first: game.first, moves: game.moves }))),
      loadCurrent(number) {
        try {
          const saved = JSON.parse(storage.getItem(KEYS.current));
          return saved && saved.number === number ? replay(saved.first, saved.moves, rules) : null;
        } catch (error) {
          console.error(error);
          return null;
        }
      },
      clearCurrent: () => attempt(() => storage.removeItem(KEYS.current)),
    };
  }

  root.Dori = Object.assign(root.Dori || {}, { Storage: { serialize, parse, countResults, createStore } });
  if (typeof module !== 'undefined') module.exports = root.Dori;
})(globalThis);
