// 도리의 머리: 빈칸마다 점수를 매기고 가장 높은 칸을 고른다.
//
// 도리가 처음부터 아는 것은 "5개를 이으면 이긴다"뿐이다.
// 막기, 공격, 중앙 선호 같은 요령은 이 파일 어디에도 없다.
// 아래 코드는 "판이 어떻게 생겼는지"를 번호로 바꿀 뿐이고,
// 그 모양이 좋은지 나쁜지는 전부 학습 점수(weights)가 정한다. 시작값은 모두 0이다.
(function (root) {
  const Rules = root.Dori?.Rules || require('./rules.js').Rules;
  const { EMPTY, DIRS, other } = Rules;

  const RADIUS = 3; // 주변 7×7칸 = 가운데에서 3칸씩

  // ── 점수표의 구조 ─────────────────────────────────────────
  // 1) 돌 모양 점수: [누구 돌][이어진 수 1~5][열린 끝 0~2]
  //    '내가 여기 두면' 생기는 모양과 '상대가 여기 두면' 생기는 모양을 따로 배운다.
  // 2) 주변 점수: [7×7의 위치][내 돌 / 상대 돌 / 판 밖]
  //    빈칸은 아무 점수도 더하지 않는다. 판 밖도 0에서 시작하므로
  //    중앙이나 가장자리에 대한 취향은 대국에서만 생길 수 있다.
  const shapeCount = (rules) => 2 * rules.winLength * 3;
  const PATCH_WIDTH = RADIUS * 2 + 1;
  const weightCount = (rules) => shapeCount(rules) + PATCH_WIDTH * PATCH_WIDTH * 3;

  const createWeights = (rules) => new Float64Array(weightCount(rules));

  // side: 0 = 둔 사람(내 돌), 1 = 상대 돌
  function shapeIndex(rules, side, length, open) {
    const n = Math.min(length, rules.winLength);
    // 5개가 되면 승부가 끝나므로 열린 끝을 셀 의미가 없다. 한 점수로 모은다.
    return (side * rules.winLength + n - 1) * 3 + (n === rules.winLength ? 0 : open);
  }

  // what: 0 = 내 돌, 1 = 상대 돌, 2 = 판 밖
  const patchIndex = (rules, dr, dc, what) =>
    shapeCount(rules) + ((dr + RADIUS) * PATCH_WIDTH + dc + RADIUS) * 3 + what;

  // cell에 color 돌을 둔다고 치고, 한 방향으로 몇 개가 이어지고 끝이 몇 개 열리는지 센다.
  function lineShape(board, size, cell, color, dr, dc) {
    const row = Math.floor(cell / size), col = cell % size;
    let length = 1, open = 0;
    for (const sign of [1, -1]) {
      let r = row + dr * sign, c = col + dc * sign;
      while (r >= 0 && r < size && c >= 0 && c < size && board[r * size + c] === color) {
        length++;
        r += dr * sign; c += dc * sign;
      }
      if (r >= 0 && r < size && c >= 0 && c < size && board[r * size + c] === EMPTY) open++;
    }
    return { length, open };
  }

  // color가 cell에 두는 수에 해당하는 점수 번호들. 이 번호의 점수를 모두 더하면 수의 점수다.
  function features(board, rules, cell, color) {
    const { size } = rules;
    const list = [];
    for (const [dr, dc] of DIRS) {
      const mine = lineShape(board, size, cell, color, dr, dc);
      const theirs = lineShape(board, size, cell, other(color), dr, dc);
      list.push(shapeIndex(rules, 0, mine.length, mine.open));
      list.push(shapeIndex(rules, 1, theirs.length, theirs.open));
    }
    const row = Math.floor(cell / size), col = cell % size;
    for (let dr = -RADIUS; dr <= RADIUS; dr++) {
      for (let dc = -RADIUS; dc <= RADIUS; dc++) {
        if (dr === 0 && dc === 0) continue;
        const r = row + dr, c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) {
          list.push(patchIndex(rules, dr, dc, 2));
        } else if (board[r * size + c] !== EMPTY) {
          list.push(patchIndex(rules, dr, dc, board[r * size + c] === color ? 0 : 1));
        }
      }
    }
    return list;
  }

  function sumScore(weights, list) {
    let sum = 0;
    for (const i of list) sum += weights[i];
    return sum;
  }

  const emptyCells = (board) => {
    const cells = [];
    board.forEach((stone, i) => { if (stone === EMPTY) cells.push(i); });
    return cells;
  };

  // 모든 빈칸의 점수
  const scoreMoves = (weights, board, rules, color) =>
    emptyCells(board).map((cell) => ({ cell, score: sumScore(weights, features(board, rules, cell, color)) }));

  // 지금 두면 바로 이기는 칸들. 도리가 처음부터 아는 유일한 지식이다.
  function winningCells(board, rules, color) {
    return emptyCells(board).filter((cell) => {
      const next = board.slice();
      next[cell] = color;
      return Rules.findLine(next, cell, rules).length > 0;
    });
  }

  // 도리가 두고 싶은 칸들. 바로 이기는 칸이 있으면 그 칸들, 없으면 점수가 가장 높은 칸들.
  function bestMoves(weights, board, rules, color) {
    const wins = winningCells(board, rules, color);
    if (wins.length) return wins;
    const scored = scoreMoves(weights, board, rules, color);
    const best = Math.max(...scored.map((m) => m.score));
    // 더하는 순서 때문에 생기는 아주 작은 계산 오차는 같은 점수로 본다
    return scored.filter((m) => m.score >= best - 1e-9).map((m) => m.cell);
  }

  // 그중 하나를 둔다. 점수가 같으면 무작위.
  function chooseMove(weights, board, rules, color, random = Math.random) {
    const best = bestMoves(weights, board, rules, color);
    return best[Math.floor(random() * best.length)];
  }

  // ── 형세 ──
  // 도리가 느끼는 유불리. 표정에만 쓰고 수를 고를 때는 쓰지 않는다.
  // 각자 '자기 돌로 만들 수 있는 가장 좋은 모양'의 학습 점수를 비교한다.
  // 결과: -1(불리) ~ 1(유리). 모양 점수를 거의 못 배웠으면 판단할 근거가 없으므로 null.
  function outlook(weights, board, rules, color) {
    const own = shapeCount(rules) / 2; // 앞쪽 절반이 '내가 두면' 생기는 모양의 점수
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < own; i++) { low = Math.min(low, weights[i]); high = Math.max(high, weights[i]); }
    if (high - low < 0.5) return null;
    const best = (side) => {
      let top = null;
      for (const cell of emptyCells(board)) {
        for (const [dr, dc] of DIRS) {
          const { length, open } = lineShape(board, rules.size, cell, side, dr, dc);
          if (length > 1) top = Math.max(top ?? -Infinity, weights[shapeIndex(rules, 0, length, open)]);
        }
      }
      return top;
    };
    const mine = best(color), theirs = best(other(color));
    // 한쪽이라도 이을 돌이 없으면(판의 첫 수 무렵) 아직 비교할 것이 없다
    if (mine === null || theirs === null) return 0;
    return (mine - theirs) / (high - low);
  }

  root.Dori = Object.assign(root.Dori || {}, {
    AI: {
      RADIUS, shapeCount, weightCount, createWeights, shapeIndex, patchIndex,
      features, sumScore, emptyCells, scoreMoves, winningCells, bestMoves, chooseMove, outlook,
    },
  });
  if (typeof module !== 'undefined') module.exports = root.Dori;
})(globalThis);
