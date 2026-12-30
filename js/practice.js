// 연습장의 계산. 저장된 기보와 점수만 읽고, 아무것도 바꾸지 않는다.
// 설명에 쓰는 말은 모두 여기서 센 숫자에 근거한다. 셀 근거가 없으면 없다고 말한다.
(function (root) {
  const Rules = root.Dori?.Rules || require('./rules.js').Rules;
  const AI = root.Dori?.AI || require('./ai.js').AI;
  const Learn = root.Dori?.Learn || require('./learn.js').Learn;

  const MAX_CHANGES = 5;
  const MIN_CHANGE = 0.05; // 이보다 작은 변화는 '크게 변한 점수'로 치지 않는다

  // ── 배운 것 ───────────────────────────────────────────────
  // 점수표의 모든 항목을 쉬운 말과 함께 늘어놓는다. 말은 도리 입장이다(내 = 도리, 네 = 사용자).
  function describeAll(rules) {
    const items = [];
    const brief = ['양쪽 막힌', '한쪽만 열린', '양쪽 열린']; // 말풍선에 쓰는 짧은 표현
    const ends = ['양쪽 끝이 다 막히는', '한쪽 끝만 열리는', '양쪽 끝이 다 열리는'];
    ['내가', '네가'].forEach((who, side) => {
      for (let n = 1; n < rules.winLength; n++) {
        for (let open = 0; open < 3; open++) {
          const text = n === 1
            ? `${who} 두면 이어지는 돌 없이 ${ends[open]} 칸`
            : `${who} 두면 ${n}개가 이어지고 ${ends[open]} 칸`;
          const short = n === 1 ? `${who} 두면 ${brief[open]} 홑돌` : `${who} 두면 ${brief[open]} ${n}`;
          items.push({ indexes: [AI.shapeIndex(rules, side, n, open)], text, short });
        }
      }
      items.push({
        indexes: [AI.shapeIndex(rules, side, rules.winLength, 0)],
        text: `${who} 두면 ${rules.winLength}개가 완성되는 칸`,
        short: `${who} 두면 ${rules.winLength}개 완성`,
      });
    });
    // 주변 7×7 점수는 회전·대칭인 자리끼리 점수가 같으므로 하나로 묶는다
    for (let a = 1; a <= AI.RADIUS; a++) {
      for (let b = 0; b <= a; b++) {
        const spots = [[a, b], [a, -b], [-a, b], [-a, -b], [b, a], [b, -a], [-b, a], [-b, -a]];
        const where = b === 0 ? `가로나 세로로 ${a}칸 떨어진 곳`
          : a === b ? `대각선으로 ${a}칸 떨어진 곳`
          : `한쪽으로 ${a}칸, 옆으로 ${b}칸 떨어진 곳`;
        ['에 내 돌이 있는 칸', '에 네 돌이 있는 칸', '이 판 밖인 칸'].forEach((what, k) => {
          items.push({
            indexes: [...new Set(spots.map(([r, c]) => AI.patchIndex(rules, r, c, k)))],
            text: where + what,
            short: where + what,
          });
        });
      }
    }
    return items;
  }

  // 이번 판의 문제들 가운데, 문제의 칸이 이 모양이었던 횟수
  function countEvidence(samples, rules, indexes) {
    const count = { win: 0, lose: 0, missed: 0, draw: 0 };
    for (const s of samples) {
      const list = AI.features(s.board, rules, s.cell, s.color);
      if (indexes.some((i) => list.includes(i))) count[s.kind]++;
    }
    return count;
  }

  // 점수가 변한 방향과 맞는 기록만 근거로 든다
  function explain(change, count) {
    const facts = [];
    if (change > 0) {
      if (count.missed) facts.push(`진 쪽이 먼저 뺏을 수 있었던 칸이 이런 칸이었어(${count.missed}번).`);
      if (count.win) facts.push(`이긴 쪽이 이런 칸에 ${count.win}번 뒀어.`);
      if (count.draw) facts.push(`둘이 합쳐 이런 칸에 ${count.draw}번 뒀어.`);
    } else if (count.lose) {
      facts.push(`진 쪽이 지기 직전에 이런 칸에 ${count.lose}번 뒀어.`);
    }
    return facts.length ? '이번 판에서 ' + facts.join(' ')
      : '이번 판에서 딱 짚을 수 있는 수는 없어. 다른 칸과 비교하거나 예전 판을 복습하면서 변한 점수야.';
  }

  // 가장 최근 공부에서 크게 변한 점수들. 아직 공부한 적이 없으면 null.
  function learnedChanges(brain, settings) {
    if (!brain.lesson) return null;
    const { game, before, after } = brain.lesson;
    const record = brain.games[game];
    const { rules } = record;
    const samples = Learn.samplesFromGame(record, settings);
    const changes = describeAll(rules)
      .map(({ indexes, text, short }) => ({
        indexes, text, short, before: before[indexes[0]], after: after[indexes[0]],
        change: after[indexes[0]] - before[indexes[0]],
      }))
      .filter((c) => Math.abs(c.change) >= MIN_CHANGE)
      .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
      .slice(0, MAX_CHANGES)
      .map((c) => {
        const count = countEvidence(samples, rules, c.indexes);
        return { ...c, count, why: explain(c.change, count) };
      });
    return { number: game + 1, result: record.result, changes };
  }

  // ── 진 판의 오답 ──────────────────────────────────────────
  // 문제 장면을 고르려면 '어디서 승부가 갈렸는지' 알아야 한다. 규칙만으로 한 수씩 따져 본다.
  // 이 계산은 설명에만 쓴다. 도리의 수 고르기와 학습에는 쓰지 않는다.

  // board의 빈칸 중 color가 5개를 완성할 칸들
  const wins = (board, rules, color) => {
    const cells = [];
    for (let cell = 0; cell < board.length; cell++) {
      if (board[cell] !== Rules.EMPTY) continue;
      board[cell] = color;
      if (Rules.findLine(board, cell, rules).length) cells.push(cell);
      board[cell] = Rules.EMPTY;
    }
    return cells;
  };

  // color가 두면 5목 자리가 두 곳 이상 되는 칸들
  const doubles = (board, rules, color) => AI.emptyCells(board).filter((cell) => {
    board[cell] = color;
    const many = wins(board, rules, color).length > 1;
    board[cell] = Rules.EMPTY;
    return many;
  });

  // 한 장면에서 "여기 두면 버티는가?"를 답하는 함수를 만든다.
  // 버틴다 = 상대가 바로 이길 수도, 다음 수로 5목 자리를 두 곳 만들 수도 없다.
  function holdTest(position, rules, color) {
    const board = position.slice(), enemy = Rules.other(color);
    const threats = wins(board, rules, enemy);
    // 내 돌이 하나 늘어도 상대의 위협은 늘지 않으므로, 지금 위험한 칸들만 다시 보면 된다.
    // 5목 자리가 이미 둘 이상이면 어차피 바로 이기는 수 말고는 못 버틴다.
    const danger = threats.length > 1 ? [] : doubles(board, rules, enemy);
    const check = (cell) => {
      if (Rules.findLine(board, cell, rules).length) return true;
      if (threats.some((t) => t !== cell)) return false;
      const mine = wins(board, rules, color);
      if (mine.length > 1) return true;
      // 내가 5목을 노리고 있으면 상대는 그 칸을 막을 수밖에 없다
      const replies = danger.filter((r) => r !== cell && (!mine.length || r === mine[0]));
      return replies.every((reply) => {
        board[reply] = enemy;
        const lost = wins(board, rules, enemy).length > 1 && !wins(board, rules, color).length;
        board[reply] = Rules.EMPTY;
        return !lost;
      });
    };
    return (cell) => {
      board[cell] = color;
      const ok = check(cell);
      board[cell] = Rules.EMPTY;
      return ok;
    };
  }

  // 문제 장면 = 도리의 수는 버티지 못했지만 버티는 칸이 따로 있었던, 가장 나중 차례.
  // 끝에서부터 '무엇을 둬도 못 버티는' 차례를 건너뛰며 찾는다.
  // status: 'learned' 이제 버틴다 / 'guess' 점수가 같아 찍어야 한다 / 'wrong' 여전히 못 버틴다
  //         'unknown' 그런 차례를 찾지 못했다 (이때는 마지막 차례를 보여 준다)
  function reviewMistake(brain, gameIndex) {
    const record = brain.games[gameIndex];
    const { rules, moves } = record;
    const game = Rules.createGame(rules, record.first);
    const turns = [];
    moves.forEach((cell, i) => {
      if (Rules.playerOf(game, game.turn) === 'dori') turns.push({ board: game.board.slice(), then: cell, next: moves[i + 1] });
      Rules.play(game, cell);
    });
    turns.reverse();
    const color = Rules.colorOf(game, 'dori');

    let index = -1, safe = [];
    for (let i = 0; i < turns.length && index < 0; i++) {
      const holds = holdTest(turns[i].board, rules, color);
      // 이 차례는 잘 버텼는데 그 뒤로는 이미 늦었다면, 한 수씩 따져서는 이유를 알 수 없는 판이다
      if (holds(turns[i].then)) break;
      safe = AI.emptyCells(turns[i].board).filter(holds);
      if (safe.length) index = i;
    }
    const { board, then, next } = turns[Math.max(0, index)];
    const best = AI.bestMoves(brain.weights, board, rules, color);
    const right = best.filter((cell) => safe.includes(cell)).length;
    const status = index < 0 ? 'unknown' : right === best.length ? 'learned' : right ? 'guess' : 'wrong';

    const scores = new Map(AI.scoreMoves(brain.weights, board, rules, color).map((m) => [m.cell, m.score]));
    return {
      number: gameIndex + 1, size: rules.size, board, color, then, next, safe, status,
      turnsBefore: Math.max(0, index), // 0 = 마지막 차례, 1 = 그 앞 차례 …
      now: best[0], choices: best.length,
      nowScore: scores.get(best[0]),
      safeScore: safe.length ? Math.max(...safe.map((cell) => scores.get(cell))) : null,
    };
  }

  // 도리가 진 판의 번호들. 최근 판부터.
  const lostGames = (brain) =>
    brain.games.map((g, i) => (g.result === 'me' ? i : -1)).filter((i) => i >= 0).reverse();

  root.Dori = Object.assign(root.Dori || {}, {
    Practice: { MAX_CHANGES, MIN_CHANGE, describeAll, learnedChanges, holdTest, reviewMistake, lostGames },
  });
  if (typeof module !== 'undefined') module.exports = root.Dori;
})(globalThis);
