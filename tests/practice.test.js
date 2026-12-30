// 시험용 기보만 쓴다. 매번 새 기억을 만들어 쓰고 버린다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { CONFIG } = require('../js/config.js');
const { Rules } = require('../js/rules.js');
const { AI } = require('../js/ai.js');
const { Learn } = require('../js/learn.js');
const { Practice } = require('../js/practice.js');

const { learn } = CONFIG;
const rules = { ...CONFIG.rules, size: 9 }; // 손으로 적은 기보에 맞춰 고정
const at = (r, c) => r * 9 + c;
const seeded = (s = 1) => () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const BLOCK = AI.shapeIndex(rules, 1, 5, 0);
// 5목 자리가 (4,4) 하나뿐인 장면에서 도리가 놓친 판
const missed = () => ({
  rules, first: 'me', result: 'me',
  moves: [at(4, 0), at(0, 0), at(4, 1), at(0, 2), at(4, 2), at(8, 5), at(4, 3), at(7, 8), at(4, 4)],
});
// 양쪽이 열린 4에 진 판
const openFour = () => ({
  rules, first: 'me', result: 'me',
  moves: [at(4, 2), at(0, 0), at(4, 3), at(0, 2), at(4, 4), at(8, 5), at(4, 5), at(4, 6), at(4, 1)],
});
const withGames = (...games) => Object.assign(Learn.createBrain(rules), { games });

test('배우기 전에는 보여 줄 것이 없다', () => {
  const brain = Learn.createBrain(rules);
  assert.equal(Practice.learnedChanges(brain, learn), null);
  assert.deepEqual(Practice.lostGames(brain), []);
});

test('점수표의 모든 항목이 정확히 한 번씩, 서로 다른 말로 설명된다', () => {
  const items = Practice.describeAll(rules);
  const indexes = items.flatMap((i) => i.indexes);
  assert.equal(new Set(indexes).size, indexes.length);
  assert.equal(new Set(items.map((i) => i.text)).size, items.length);
  const covered = new Set(indexes);
  // 쓰이지 않는 자리: 5개일 때의 열린 끝 구분(4칸), 7×7의 가운데(3칸)
  assert.equal(AI.weightCount(rules) - covered.size, 4 + 3);
});

test('배운 것: 실제 학습 전후 점수를 변화가 큰 순서로 3~5개 보여 준다', async () => {
  const brain = Learn.createBrain(rules);
  const { before, after } = await Learn.study(brain, missed(), learn, { random: seeded() });
  const { number, result, changes } = Practice.learnedChanges(brain, learn);
  assert.equal(number, 1);
  assert.equal(result, 'me');
  assert.ok(changes.length >= 3 && changes.length <= 5);
  for (const c of changes) {
    for (const i of c.indexes) { // 묶인 자리끼리 점수가 정말 같은지도 확인
      assert.ok(Math.abs(c.before - before[i]) < 1e-9 && Math.abs(c.after - after[i]) < 1e-9);
    }
  }
  const sizes = changes.map((c) => Math.abs(c.change));
  assert.deepEqual(sizes, [...sizes].sort((a, b) => b - a));
  const biggest = Math.max(...after.map((w, i) => Math.abs(w - before[i])));
  assert.ok(Math.abs(sizes[0] - biggest) < 1e-9);
  const block = changes.find((c) => c.indexes[0] === BLOCK);
  assert.equal(block.text, '네가 두면 5개가 완성되는 칸');
  assert.equal(block.count.missed, 1);
  assert.match(block.why, /먼저 뺏을 수 있었던 칸이 이런 칸이었어\(1번\)/);
});

test('설명은 변한 방향과 맞는 기록만 쓰고, 근거가 없으면 없다고 한다', () => {
  const brain = withGames(missed());
  const before = AI.createWeights(rules), after = AI.createWeights(rules);
  after[BLOCK] = -0.5;                              // 내려감: 이 칸은 '놓친 칸'이었으니 근거가 될 수 없다
  after[AI.shapeIndex(rules, 0, 4, 0)] = 0.4;       // 이 판에 한 번도 안 나온 모양
  after[AI.shapeIndex(rules, 0, 5, 0)] = 0.3;       // 이긴 쪽이 딱 한 번 둔 모양
  brain.lesson = { game: 0, before, after };
  const { changes } = Practice.learnedChanges(brain, learn);
  assert.equal(changes.length, 3);
  assert.match(changes[0].why, /딱 짚을 수 있는 수는 없어/);
  assert.match(changes[1].why, /딱 짚을 수 있는 수는 없어/);
  assert.equal(changes[2].why, '이번 판에서 이긴 쪽이 이런 칸에 1번 뒀어.');
});

test('거의 안 변한 점수는 배운 것으로 내세우지 않는다', () => {
  const brain = withGames(missed());
  const after = AI.createWeights(rules);
  after[BLOCK] = Practice.MIN_CHANGE / 2;
  brain.lesson = { game: 0, before: AI.createWeights(rules), after };
  assert.deepEqual(Practice.learnedChanges(brain, learn).changes, []);
});

test('오답: 문제 장면과 실제로 둔 수가 기보와 같다', () => {
  const m = Practice.reviewMistake(withGames(missed()), 0);
  assert.equal(m.then, at(7, 8));
  assert.equal(m.color, 2);
  assert.equal(m.board.filter(Boolean).length, 7);
  assert.equal(m.board[at(7, 8)], 0);
  assert.deepEqual(m.safe, [at(4, 4)]);
  assert.equal(m.next, at(4, 4));
  assert.equal(m.turnsBefore, 0);
});

test('오답 판정: 못 배웠으면 못 배웠다고 하고, 배우면 바뀐다', async () => {
  const brain = withGames(missed());
  assert.equal(Practice.reviewMistake(brain, 0).status, 'guess'); // 모두 0점
  brain.weights[BLOCK] = -1;
  assert.equal(Practice.reviewMistake(brain, 0).status, 'wrong');

  const learner = Learn.createBrain(rules);
  await Learn.study(learner, missed(), learn, { random: seeded() });
  const m = Practice.reviewMistake(learner, 0);
  assert.equal(m.status, 'learned');
  assert.equal(m.now, at(4, 4));
  // 판정은 도리가 실제로 두는 수와 같다
  assert.equal(AI.chooseMove(learner.weights, m.board, rules, m.color), m.now);
});

test('열린 4에 진 판은, 아직 버틸 수 있었던 앞 차례를 문제로 낸다', () => {
  const brain = withGames(openFour());
  const m = Practice.reviewMistake(brain, 0);
  assert.equal(m.turnsBefore, 1);
  assert.equal(m.then, at(8, 5));
  assert.equal(m.next, at(4, 5));
  assert.equal(m.board[at(4, 5)], 0);
  // 3을 막는 칸은 버티고, 상관없는 칸은 못 버틴다
  assert.ok(m.safe.includes(at(4, 5)) && m.safe.includes(at(4, 1)));
  assert.ok(!m.safe.includes(at(8, 8)));
  const FOUR = AI.shapeIndex(rules, 1, 4, 2);
  brain.weights[FOUR] = 5;
  assert.equal(Practice.reviewMistake(brain, 0).status, 'learned');
  brain.weights[FOUR] = -5;
  assert.equal(Practice.reviewMistake(brain, 0).status, 'wrong');
});

test('버티는지 따지기: 먼저 이길 수 있으면 막지 않아도 버틴다', () => {
  const board = new Array(81).fill(0);
  for (const c of [2, 3, 4]) { board[at(4, c)] = 1; board[at(7, c)] = 2; } // 양쪽 다 열린 3
  const holds = Practice.holdTest(board, rules, 2);
  assert.ok(holds(at(7, 5)));  // 백이 먼저 열린 4
  assert.ok(!holds(at(0, 0)));
  assert.equal(board.filter(Boolean).length, 6); // 판을 바꾸지 않는다
});

test('버티는지 따지기: 모든 응수를 하나씩 둬 본 결과와 같다', () => {
  const random = seeded(11);
  const wins = (b, color) => AI.winningCells(b, rules, color);
  const slow = (board, cell) => {
    const b = board.slice(); b[cell] = 2;
    if (wins(board, 2).includes(cell)) return true;
    if (wins(b, 1).length) return false;
    const mine = wins(b, 2);
    if (mine.length > 1) return true;
    return (mine.length ? mine : AI.emptyCells(b)).every((r) => {
      const n = b.slice(); n[r] = 1;
      return wins(n, 1).length < 2 || wins(n, 2).length > 0;
    });
  };
  let bad = 0;
  for (let n = 0; n < 12; n++) {
    // 돌이 많은 무작위 장면 (이미 5목이 된 판은 제외)
    const board = Array.from({ length: 81 }, () => (random() < 0.55 ? 1 + Math.floor(random() * 2) : 0));
    if (board.some((s, i) => s && Rules.findLine(board, i, rules).length)) continue;
    const holds = Practice.holdTest(board, rules, 2);
    for (const cell of AI.emptyCells(board).slice(0, 12)) {
      const want = slow(board, cell);
      if (!want) bad++;
      assert.equal(holds(cell), want);
    }
  }
  assert.ok(bad > 5);
});

test('오답에는 도리가 진 판만, 최근 판부터 나온다', () => {
  const g = (result) => ({ ...missed(), result });
  assert.deepEqual(Practice.lostGames(withGames(g('me'), g('dori'), g('draw'), g('me'))), [3, 0]);
});

test('연습장을 봐도 기억은 바뀌지 않는다', async () => {
  const brain = Learn.createBrain(rules);
  await Learn.study(brain, missed(), learn, { random: seeded() });
  const copy = structuredClone(brain);
  Practice.learnedChanges(brain, learn);
  Practice.reviewMistake(brain, 0);
  assert.deepEqual(brain, copy);
});
