// 도리의 공부: 끝난 판의 기보로 점수를 고친다.
//
// 재료는 사용자와 둔 판의 기보뿐이다. 자기 대국도, 외부 기보도 없다.
// 흐름: 기보 -> 문제(sample) 뽑기 -> 여러 번 복습하며, 변화를 8방향으로 늘려 점수 고치기
(function (root) {
  const Rules = root.Dori?.Rules || require('./rules.js').Rules;
  const AI = root.Dori?.AI || require('./ai.js').AI;

  // ── 8방향 변환 ────────────────────────────────────────────
  // 0~3: 0·90·180·270도 회전, 4~7: 좌우로 뒤집은 뒤 같은 회전
  function transformCell(cell, size, t) {
    let r = Math.floor(cell / size), c = cell % size;
    if (t >= 4) c = size - 1 - c;
    for (let i = 0; i < t % 4; i++) [r, c] = [c, size - 1 - r];
    return r * size + c;
  }

  function transformBoard(board, size, t) {
    const out = new Array(board.length);
    board.forEach((stone, cell) => { out[transformCell(cell, size, t)] = stone; });
    return out;
  }

  // ── 기보에서 문제 뽑기 ────────────────────────────────────
  // 문제 하나 = { board, color, cell, weight, kind }
  //   "color가 둘 차례인 이 판에서, cell은 weight만큼 좋은(+)/나쁜(-) 수였다"
  // 내가 둔 수든 도리가 둔 수든 항상 '둔 사람(color) 입장'으로 적는다.
  // 그래서 도리는 내가 이긴 방법도 자기 것처럼 배울 수 있다.
  function samplesFromGame(record, settings) {
    const game = Rules.createGame(record.rules, record.first);
    const steps = [];
    for (const cell of record.moves) {
      steps.push({ board: game.board.slice(), color: game.turn, cell });
      if (!Rules.play(game, cell)) throw new Error('잘못된 기보: 둘 수 없는 수가 있음');
    }
    if (game.status === 'playing') throw new Error('끝나지 않은 판은 배울 수 없음');

    if (game.status === 'draw') {
      // 무승부는 수가 많아서, 수마다 정해진 세기를 주면 합이 커진다. 전체 세기를 나눠 준다.
      return steps.map((s) => ({ ...s, weight: settings.drawWeight / steps.length, kind: 'draw' }));
    }

    // 끝에서부터 거꾸로 센 이긴 쪽과 진 쪽의 수. lost[i] 바로 다음 수가 wins[i]다.
    const wins = steps.filter((s) => s.color === game.winner).reverse();
    const lost = steps.filter((s) => s.color !== game.winner).reverse();

    // 이긴 쪽의 수는 모두 올린다
    const samples = wins.map((s) => ({ ...s, weight: settings.winWeight, kind: 'win' }));

    // 진 쪽이 마지막 차례일 때 상대가 5개를 완성할 칸이 이미 둘 이상이었다면,
    // 그 차례에는 무엇을 둬도 졌다. 마지막 수를 탓하지 않고 책임을 그 앞 차례로 넘긴다.
    const late = lost.length > 0
      && AI.winningCells(lost[0].board, record.rules, game.winner).length > 1 ? 1 : 0;

    // 진 쪽의 마지막 몇 수는 내린다. 끝에 가까울수록 세게.
    settings.loseWeights.forEach((w, i) => {
      if (lost[i] && i >= late) samples.push({ ...lost[i], weight: -w, kind: 'lose' });
    });

    // 상대가 5목을 완성한 칸 = 진 쪽이 직전 차례에 뒀어야 할 칸.
    // 같은 생각을 판 앞쪽으로도 넓힌다: 이긴 쪽이 차지해 간 칸들은 진 쪽이 바로 전에 뺏을 수 있던 칸이다.
    // 앞으로 갈수록 승부와의 관계가 흐려지므로 세기를 줄인다.
    // 결과를 보고 거꾸로 알아낸 것이지, '막아라'나 '3을 조심해라'라는 규칙을 넣은 것이 아니다.
    lost.forEach((s, i) => {
      const weight = settings.missedWeight * settings.missedDecay ** Math.max(0, i - late);
      if (weight >= settings.missedMin) samples.push({ ...s, cell: wins[i].cell, weight, kind: 'missed' });
    });
    return samples;
  }

  // ── 8배 확장 ──────────────────────────────────────────────
  // 판을 8방향으로 돌리면, 돌 모양 점수의 번호는 그대로이고 주변 7×7 점수의 자리만 같이 돈다.
  // 그래서 판을 여덟 번 다시 읽는 대신, 한 번 계산한 변화를 여덟 자리로 돌려 똑같이 나눠 준다.
  // (여덟 판을 따로 계산해 합친 것과 결과가 같은지 테스트로 확인한다)
  // turned[i] = i번 점수가 8방향에서 각각 옮겨 가는 번호
  function turnedIndexes(rules) {
    const shapes = AI.shapeCount(rules), width = AI.RADIUS * 2 + 1;
    return Array.from({ length: AI.weightCount(rules) }, (_, i) => {
      if (i < shapes) return new Array(8).fill(i);
      const spot = Math.floor((i - shapes) / 3), what = (i - shapes) % 3;
      return Array.from({ length: 8 }, (_, t) => shapes + transformCell(spot, width, t) * 3 + what);
    });
  }

  // 문제 장면의 모든 빈칸에 대해 점수 번호를 미리 구해 둔다.
  // (점수가 바뀌어도 번호는 그대로라서 복습할 때마다 다시 구할 필요가 없다)
  function prepareSample(sample, rules) {
    const cells = AI.emptyCells(sample.board);
    return {
      weight: sample.weight,
      target: cells.indexOf(sample.cell),
      lists: cells.map((cell) => Uint16Array.from(AI.features(sample.board, rules, cell, sample.color))),
    };
  }

  // ── 점수 고치기 ───────────────────────────────────────────
  // 문제의 수를 '같은 장면의 다른 빈칸들'과 비교해서 고친다.
  //   좋은 수: 그 수의 점수는 올리고, 지금 도리가 두고 싶어 하는 다른 칸들은 내린다.
  //   나쁜 수: 반대로 한다.
  // '두고 싶은 정도(prob)'는 지금 점수로 계산하며, 모두 0점이면 모든 칸이 똑같다.
  // 이미 잘 고르는 수는 비교할 차이가 작아 저절로 조금만 변한다.
  function applySample(weights, { weight, target, lists }, rules, settings, before, turned) {
    const delta = new Float64Array(weights.length);

    const scores = lists.map((list) => AI.sumScore(weights, list) / settings.temperature);
    let top = -Infinity;
    for (const s of scores) top = Math.max(top, s);
    let total = 0;
    const prob = scores.map((s) => { const e = Math.exp(s - top); total += e; return e; });

    let step = settings.rate * weight;
    // 나쁜 수는, 이미 두고 싶지 않은 수라면 더 깎지 않는다
    if (weight < 0) step *= Math.min(1, prob[target] / total * lists.length);

    for (const i of lists[target]) delta[i] += step;
    lists.forEach((list, k) => {
      const back = step * prob[k] / total;
      for (const i of list) delta[i] -= back;
    });

    // 8방향으로 돌린 변화를 모은 뒤 한 번에 반영한다.
    // 어떤 점수도 판이 끝났을 때의 값(before)에서 정해진 폭 이상 멀어지지 않는다.
    const cap = settings.maxChangePerGame, shapes = AI.shapeCount(rules);
    for (let i = 0; i < weights.length; i++) {
      let amount = 0;
      for (const j of turned[i]) amount += delta[j];
      const next = weights[i] + amount / 8 * (i < shapes ? 1 : settings.patchRate);
      weights[i] = Math.min(before[i] + cap, Math.max(before[i] - cap, next));
    }
  }

  function shuffle(list, random) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  // 화면이 그려질 틈을 준다
  const rest = () => new Promise((resolve) => setTimeout(resolve, 0));

  // 판 하나를 공부한다. 원래 점수는 건드리지 않고 새 점수를 만들어 돌려주므로,
  // 공부 도중에 페이지가 닫혀도 반쯤 배운 점수가 남지 않는다.
  //   record: 방금 끝난 판, oldRecords: 그 전에 둔 판들
  async function learnGame(weights, record, oldRecords, settings, { random = Math.random } = {}) {
    const { rules } = record;
    const before = Float64Array.from(weights);
    const after = Float64Array.from(weights);
    const turned = turnedIndexes(rules);

    let sliceStart = performance.now();
    const breathe = async () => {
      if (performance.now() - sliceStart < settings.sliceMs) return;
      await rest();
      sliceStart = performance.now();
    };
    const prepare = async (game) => {
      const out = [];
      for (const sample of samplesFromGame(game, settings)) {
        out.push(prepareSample(sample, rules));
        await breathe();
      }
      return out;
    };

    // 새 판은 여러 번, 예전 판은 무작위로 골라 한 번씩.
    // 규칙이 다른 판은 점수표의 뜻이 달라지므로 섞지 않는다.
    const sameRules = oldRecords.filter((g) => JSON.stringify(g.rules) === JSON.stringify(rules));
    const reviewed = shuffle(sameRules.slice(), random).slice(0, settings.oldGames);
    const fresh = await prepare(record);
    const queue = [];
    for (let n = 0; n < settings.newGameRepeats; n++) queue.push(...fresh);
    for (const game of reviewed) queue.push(...await prepare(game));

    for (const item of shuffle(queue, random)) {
      applySample(after, item, rules, settings, before, turned);
      await breathe();
    }
    return { before, after, reviewed: reviewed.length };
  }

  // ── 도리의 기억 ───────────────────────────────────────────
  // 기억은 만들 때마다 따로 생긴다. 테스트에서 만든 기억은 게임의 기억과 이어지지 않는다.
  function createBrain(rules) {
    return { rules: { ...rules }, weights: AI.createWeights(rules), games: [], lesson: null };
  }

  // 끝난 판을 배우고 기억에 남긴다. 공부가 끝까지 됐을 때만 한꺼번에 바꾼다.
  async function study(brain, record, settings, options) {
    const result = await learnGame(brain.weights, record, brain.games, settings, options);
    brain.weights = result.after;
    brain.games.push(record);
    // 연습장에서 보여 줄, 가장 최근 공부의 학습 전후 점수
    brain.lesson = { game: brain.games.length - 1, before: result.before, after: result.after };
    return result;
  }

  // 끝난 게임을 저장용 기보로 바꾼다
  const toRecord = (game) => ({
    rules: { ...game.rules }, first: game.first, moves: game.moves.slice(),
    result: game.status === 'draw' ? 'draw' : Rules.playerOf(game, game.winner),
  });

  root.Dori = Object.assign(root.Dori || {}, {
    Learn: {
      transformCell, transformBoard, samplesFromGame, turnedIndexes, prepareSample, applySample,
      learnGame, createBrain, study, toRecord,
    },
  });
  if (typeof module !== 'undefined') module.exports = root.Dori;
})(globalThis);
