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
    const ends = ['양쪽 끝이 다 막히는', '한쪽 끝만 열리는', '양쪽 끝이 다 열리는'];
    ['내가', '네가'].forEach((who, side) => {
      for (let n = 1; n < rules.winLength; n++) {
        for (let open = 0; open < 3; open++) {
          const text = n === 1
            ? `${who} 두면 이어지는 돌 없이 ${ends[open]} 칸`
            : `${who} 두면 ${n}개가 이어지고 ${ends[open]} 칸`;
          items.push({ indexes: [AI.shapeIndex(rules, side, n, open)], text });
        }
      }
      items.push({
        indexes: [AI.shapeIndex(rules, side, rules.winLength, 0)],
        text: `${who} 두면 ${rules.winLength}개가 완성되는 칸`,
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
      if (count.missed) facts.push('진 쪽이 마지막에 뒀어야 할 칸이 이런 칸이었어.');
      if (count.win) facts.push(`이긴 쪽이 이런 칸에 ${count.win}번 뒀어.`);
      if (count.draw) facts.push(`비긴 판에서 이런 칸에 ${count.draw}번 뒀어.`);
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
      .map(({ indexes, text }) => ({
        indexes, text, before: before[indexes[0]], after: after[indexes[0]],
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
  // 문제 장면 = 도리가 진 판에서 도리의 마지막 차례.
  // status: 'learned' 이제 막는다 / 'guess' 점수가 같아 찍어야 한다 / 'wrong' 여전히 다른 곳에 둔다
  // late: 5목 자리가 이미 둘 이상이라 한 곳을 막아도 지는 장면
  function reviewMistake(brain, gameIndex) {
    const record = brain.games[gameIndex];
    const { rules, moves } = record;
    const game = Rules.createGame(rules, record.first);
    moves.slice(0, -2).forEach((cell) => Rules.play(game, cell));
    const color = game.turn; // 도리
    const then = moves[moves.length - 2];
    const answers = AI.winningCells(game.board, rules, Rules.other(color));
    const best = AI.bestMoves(brain.weights, game.board, rules, color);
    const right = best.filter((cell) => answers.includes(cell)).length;
    const status = right === best.length ? 'learned' : right ? 'guess' : 'wrong';

    const scores = new Map(AI.scoreMoves(brain.weights, game.board, rules, color).map((m) => [m.cell, m.score]));
    return {
      number: gameIndex + 1, size: rules.size, board: game.board, color, then,
      now: best[0], choices: best.length, answers, status, late: answers.length > 1,
      nowScore: scores.get(best[0]),
      answerScore: Math.max(...answers.map((cell) => scores.get(cell))),
    };
  }

  // 도리가 진 판의 번호들. 최근 판부터.
  const lostGames = (brain) =>
    brain.games.map((g, i) => (g.result === 'me' ? i : -1)).filter((i) => i >= 0).reverse();

  root.Dori = Object.assign(root.Dori || {}, {
    Practice: { MAX_CHANGES, MIN_CHANGE, describeAll, learnedChanges, reviewMistake, lostGames },
  });
  if (typeof module !== 'undefined') module.exports = root.Dori;
})(globalThis);
