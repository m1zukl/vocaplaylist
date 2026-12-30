// 여기의 기보는 모두 시험용이다. 매번 새 기억(createBrain)을 만들어 쓰고 버린다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CONFIG } = require('../js/config.js');
const { Rules } = require('../js/rules.js');
const { AI } = require('../js/ai.js');
const { Learn } = require('../js/learn.js');

// 손으로 적은 기보를 쓰므로 판 크기를 9로 고정한다. 게임의 판 크기를 바꿔도 테스트는 그대로다.
const rules = { ...CONFIG.rules, size: 9 };
const settings = CONFIG.learn;
const at = (r, c) => r * 9 + c;
// 결과가 매번 같도록 씨앗이 정해진 무작위
const seeded = (s = 1) => () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const blockWeight = (w) => w[AI.shapeIndex(rules, 1, 5, 0)];
const boardOf = (stones) => {
  const b = new Array(81).fill(0);
  for (const [cell, color] of stones) b[cell] = color;
  return b;
};
// 내가(흑) 가로 5개를 만드는 동안 도리(백)가 막지 못한 판
const missedGame = () => ({
  rules, first: 'me', result: 'me',
  moves: [at(4, 0), at(0, 0), at(4, 1), at(0, 2), at(4, 2), at(8, 5), at(4, 3), at(7, 8), at(4, 4)],
});

test('처음에는 모든 점수가 0이고 기보도 없다', () => {
  const brain = Learn.createBrain(rules);
  assert.equal(brain.weights.length, 30 + 147);
  assert.ok(brain.weights.every((w) => w === 0));
  assert.equal(brain.games.length, 0);
  const board = boardOf([[at(4, 4), 1], [at(4, 5), 2], [at(3, 3), 1]]);
  assert.ok(AI.scoreMoves(brain.weights, board, rules, 2).every((m) => m.score === 0));
});

test('점수가 모두 같으면 빈칸 어디든 무작위로 둔다 (중앙 선호 없음)', () => {
  const random = seeded(), count = new Array(81).fill(0), N = 16200;
  const w = AI.createWeights(rules), empty = boardOf([]);
  for (let i = 0; i < N; i++) count[AI.chooseMove(w, empty, rules, 1, random)]++;
  assert.ok(Math.min(...count) > 130 && Math.max(...count) < 270, `${Math.min(...count)}~${Math.max(...count)}`);
});

test('배우기 전에도 바로 이길 수 있으면 둔다', () => {
  const board = boardOf([0, 1, 3, 4].map((c) => [at(2, c), 2]));
  for (let s = 1; s < 30; s++) {
    assert.equal(AI.chooseMove(AI.createWeights(rules), board, rules, 2, seeded(s)), at(2, 2));
  }
});

test('배우기 전에는 상대의 5목 자리를 특별히 막지 않는다', () => {
  const board = boardOf([1, 2, 3, 4].map((c) => [at(2, c), 1]));
  const threats = AI.winningCells(board, rules, 1);
  assert.deepEqual(threats, [at(2, 0), at(2, 5)]);
  const random = seeded();
  let blocked = 0;
  for (let i = 0; i < 2000; i++) {
    if (threats.includes(AI.chooseMove(AI.createWeights(rules), board, rules, 2, random))) blocked++;
  }
  assert.ok(blocked < 100, `우연(약 52번)보다 많이 막음: ${blocked}`);
});

test('8방향 변환: 모두 다르고, 겹치거나 빠지는 칸이 없다', () => {
  const images = new Set();
  for (let t = 0; t < 8; t++) {
    const map = Array.from({ length: 81 }, (_, i) => Learn.transformCell(i, 9, t));
    assert.equal(new Set(map).size, 81);
    images.add(map.join());
  }
  assert.equal(images.size, 8);
  // 손으로 확인한 값: 위에서 0행 1열은 90도 돌리면 1행 8열, 뒤집으면 0행 7열
  assert.equal(Learn.transformCell(at(0, 1), 9, 0), at(0, 1));
  assert.equal(Learn.transformCell(at(0, 1), 9, 1), at(1, 8));
  assert.equal(Learn.transformCell(at(0, 1), 9, 2), at(8, 7));
  assert.equal(Learn.transformCell(at(0, 1), 9, 3), at(7, 0));
  assert.equal(Learn.transformCell(at(0, 1), 9, 4), at(0, 7));
});

test('8방향 변환: 돌과 둔 칸이 함께 움직여 모양 점수 번호가 같다', () => {
  const board = boardOf([[at(2, 1), 1], [at(2, 2), 1], [at(3, 4), 2], [at(5, 0), 2], [at(1, 4), 1]]);
  const shapes = (b, cell) => AI.features(b, rules, cell, 1).filter((i) => i < AI.shapeCount(rules)).sort((a, b) => a - b);
  for (let t = 0; t < 8; t++) {
    const turned = Learn.transformBoard(board, 9, t), cell = Learn.transformCell(at(2, 3), 9, t);
    assert.deepEqual(shapes(turned, cell), shapes(board, at(2, 3)));
    // 승리 판정도 변환과 상관없이 같아야 한다
    const line = Learn.transformBoard(boardOf([0, 1, 2, 3, 4].map((c) => [at(1, c), 1])), 9, t);
    assert.equal(Rules.findLine(line, Learn.transformCell(at(1, 2), 9, t), rules).length, 5);
  }
});

test('8배 확장: 점수 번호를 돌린 것과 판을 직접 돌린 것이 같다', () => {
  for (const size of [9, 15]) {
    const r = { ...rules, size }, turned = Learn.turnedIndexes(r), random = seeded(size);
    const board = Array.from({ length: size * size }, () => (random() < 0.4 ? 1 + Math.floor(random() * 2) : 0));
    const sort = (list) => [...list].sort((a, b) => a - b);
    for (const cell of AI.emptyCells(board).slice(0, 40)) {
      const list = AI.features(board, r, cell, 1);
      for (let t = 0; t < 8; t++) {
        const direct = AI.features(Learn.transformBoard(board, size, t), r, Learn.transformCell(cell, size, t), 1);
        assert.deepEqual(sort(list.map((i) => turned[i][t])), sort(direct));
      }
    }
  }
});

test('모양 세기: 이어진 수와 열린 끝', () => {
  const list = AI.features(boardOf([[at(4, 3), 1], [at(4, 4), 1], [at(4, 2), 2]]), rules, at(4, 5), 1);
  assert.equal(list[0], AI.shapeIndex(rules, 0, 3, 1)); // 가로: 내 돌 3개, 한쪽은 백에 막힘
  assert.equal(list[1], AI.shapeIndex(rules, 1, 1, 1)); // 가로: 상대가 두면 1개, 왼쪽은 흑에 막힘
});

test('같은 장면은 색을 바꿔도 둔 사람 입장에서 같다', () => {
  const stones = [[at(4, 4), 1], [at(4, 5), 2], [at(2, 7), 1]];
  const swapped = stones.map(([c, color]) => [c, 3 - color]);
  assert.deepEqual(AI.features(boardOf(stones), rules, at(3, 4), 1), AI.features(boardOf(swapped), rules, at(3, 4), 2));
});

test('기보에서 뽑는 문제: 이긴 수는 +, 진 쪽 끝 수는 끝일수록 큰 -, 놓친 칸은 +', () => {
  const samples = Learn.samplesFromGame(missedGame(), settings);
  const kind = (k) => samples.filter((s) => s.kind === k);
  assert.equal(kind('win').length, 5);
  assert.ok(kind('win').every((s) => s.color === 1 && s.weight > 0));
  assert.deepEqual(kind('lose').map((s) => s.cell), [at(7, 8), at(8, 5), at(0, 2), at(0, 0)]);
  const weights = kind('lose').map((s) => s.weight);
  assert.ok(weights.every((w, i) => w < 0 && (i === 0 || w > weights[i - 1])));
  // 이긴 쪽이 차지한 칸들을, 진 쪽이 바로 전 차례에 뒀어야 할 수로. 앞으로 갈수록 약하게.
  assert.deepEqual(kind('missed').map((s) => s.cell), [at(4, 4), at(4, 3), at(4, 2), at(4, 1)]);
  assert.deepEqual(kind('missed').map((s) => s.weight), [3, 1.5, 0.75, 0.375]);
  const [missed] = kind('missed');
  assert.equal(missed.cell, at(4, 4));
  assert.equal(missed.color, 2);
  assert.equal(missed.board[at(7, 8)], 0); // 진 쪽이 마지막 수를 두기 전 장면
});

test('막지 못해 진 판을 배우면 그 막기 점수가 오르고, 다음엔 막는다', async () => {
  const brain = Learn.createBrain(rules);
  const { before, after } = await Learn.study(brain, missedGame(), settings, { random: seeded() });
  assert.equal(blockWeight(before), 0);
  assert.ok(blockWeight(after) > 0.1, `막기 점수 ${blockWeight(after)}`);
  assert.equal(brain.games.length, 1);
  // 도리가 졌던 바로 그 장면
  const [missed] = Learn.samplesFromGame(missedGame(), settings).filter((s) => s.kind === 'missed');
  assert.equal(AI.chooseMove(brain.weights, missed.board, rules, 2, seeded()), at(4, 4));
  // 본 적 없는 자리와 방향(세로)에서도 막기 점수가 가장 높다
  const vertical = boardOf([[at(0, 6), 1], [at(1, 6), 1], [at(2, 6), 1], [at(3, 6), 1], [at(7, 1), 2], [at(8, 3), 2], [at(6, 0), 2]]);
  assert.equal(AI.chooseMove(brain.weights, vertical, rules, 2, seeded()), at(4, 6));
});

// 가운데에서 양쪽이 열린 3 -> 열린 4로 이어져 진 판. 마지막 수는 이미 한쪽을 막았다.
const openThreeGame = () => ({
  rules, first: 'me', result: 'me',
  moves: [at(4, 3), at(0, 0), at(4, 4), at(0, 2), at(4, 5), at(8, 5), at(4, 6), at(4, 7), at(4, 2)],
});

test('이미 늦은 마지막 수는 탓하지 않고, 그 앞 차례를 가장 세게 배운다', () => {
  const samples = Learn.samplesFromGame(openThreeGame(), settings);
  const lose = samples.filter((s) => s.kind === 'lose'), missed = samples.filter((s) => s.kind === 'missed');
  assert.ok(!lose.some((s) => s.cell === at(4, 7)));
  const three = missed.find((s) => s.cell === at(4, 6));
  assert.equal(three.board[at(8, 5)], 0); // 3이 놓이고 도리가 딴 곳에 두기 전 장면
  assert.equal(three.weight, Math.max(...missed.map((s) => s.weight)));
});

test('열린 3을 놓쳐 진 판을 배우면, 처음 보는 자리의 3에도 대처한다', async () => {
  const brain = Learn.createBrain(rules);
  for (let i = 0; i < 2; i++) await Learn.study(brain, openThreeGame(), settings, { random: seeded(i + 1) });
  assert.ok(brain.weights[AI.shapeIndex(rules, 1, 4, 2)] > 0.1);
  const board = boardOf([[at(2, 6), 1], [at(3, 6), 1], [at(4, 6), 1], [at(8, 1), 2], [at(7, 3), 2]]);
  assert.ok([at(1, 6), at(5, 6)].includes(AI.chooseMove(brain.weights, board, rules, 2, seeded())));
});

test('도리가 이긴 판에서도 내가 놓친 막기를 배운다', async () => {
  const brain = Learn.createBrain(rules);
  await Learn.study(brain, { ...missedGame(), first: 'dori', result: 'dori' }, settings, { random: seeded() });
  assert.ok(blockWeight(brain.weights) > 0.1);
});

test('한 판의 변화는 정해진 폭을 넘지 않는다', async () => {
  const wild = { ...settings, rate: 50 };
  const { before, after } = await Learn.learnGame(AI.createWeights(rules), missedGame(), [missedGame()], wild, { random: seeded() });
  const change = after.map((w, i) => Math.abs(w - before[i]));
  assert.ok(change.every((d) => d <= settings.maxChangePerGame + 1e-12));
  assert.ok(change.some((d) => d > settings.maxChangePerGame - 1e-9)); // 제한이 실제로 걸림
});

test('배운 주변 점수는 8방향으로 대칭이다', async () => {
  const { after } = await Learn.learnGame(AI.createWeights(rules), missedGame(), [], settings, { random: seeded() });
  for (let what = 0; what < 3; what++) {
    for (const [r, c] of [[1, 2], [0, 3], [3, 3], [1, 1]]) {
      const v = [[r, c], [-r, c], [r, -c], [-r, -c], [c, r], [-c, r], [c, -r], [-c, -r]]
        .map(([a, b]) => after[AI.patchIndex(rules, a, b, what)]);
      assert.ok(Math.max(...v) - Math.min(...v) < 1e-9);
    }
  }
});

function drawGame() {
  const colors = Array.from({ length: 81 }, (_, i) => ((Math.floor(i / 9) + 2 * (i % 9)) % 4 < 2 ? 1 : 2));
  const b = [], w = [];
  colors.forEach((c, i) => (c === 1 ? b : w).push(i));
  while (b.length > 41) w.push(b.pop());
  while (w.length > 40) b.push(w.pop());
  return { rules, first: 'me', result: 'draw', moves: Array.from({ length: 81 }, (_, i) => (i % 2 ? w : b).shift()) };
}

test('무승부는 승패가 난 판보다 훨씬 약하게 배운다', async () => {
  const size = async (g) => {
    const { after } = await Learn.learnGame(AI.createWeights(rules), g, [], settings, { random: seeded() });
    return Math.max(...after.map(Math.abs));
  };
  const draw = await size(drawGame()), win = await size(missedGame());
  assert.ok(draw > 0 && draw < win / 5, `무승부 ${draw}, 승패 ${win}`);
});

test('공부는 중간중간 화면에 차례를 넘기고, 끝나기 전엔 점수를 바꾸지 않는다', async () => {
  const brain = Learn.createBrain(rules);
  let ticks = 0;
  const timer = setInterval(() => { ticks++; assert.ok(brain.weights.every((w) => w === 0)); }, 1);
  await Learn.study(brain, missedGame(), { ...settings, sliceMs: 0 }, { random: seeded() });
  clearInterval(timer);
  assert.ok(ticks >= 3, `차례를 넘긴 횟수 ${ticks}`);
});

test('잘못된 기보는 거부하고 기억을 그대로 둔다', async () => {
  const brain = Learn.createBrain(rules);
  for (const moves of [[40, 40], [40, 41], []]) {
    await assert.rejects(Learn.study(brain, { rules, first: 'me', moves }, settings));
  }
  assert.ok(brain.weights.every((w) => w === 0) && brain.games.length === 0);
});

test('예전 판은 정해진 수만큼만, 같은 규칙의 판만 섞는다', async () => {
  const other = { ...missedGame(), rules: { ...rules, size: 11 } };
  const run = (old) => Learn.learnGame(AI.createWeights(rules), missedGame(), old, settings, { random: seeded() });
  assert.equal((await run(Array(7).fill(missedGame()))).reviewed, settings.oldGames);
  assert.equal((await run([other, missedGame()])).reviewed, 1);
});

test('시험용 기보는 게임에 섞이지 않는다', async () => {
  const mine = Learn.createBrain(rules), testing = Learn.createBrain(rules);
  await Learn.study(testing, missedGame(), settings, { random: seeded() });
  assert.ok(mine.weights.every((w) => w === 0) && mine.games.length === 0);
  // 게임 화면은 tests 폴더를 불러오지 않고, 외부와 통신하지 않는다
  const root = path.join(__dirname, '..');
  const scripts = [...fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(scripts.length && scripts.every((s) => /^js\/[\w-]+\.js$/.test(s)), scripts.join());
  for (const s of scripts) assert.doesNotMatch(fs.readFileSync(path.join(root, s), 'utf8'), /fetch\(|XMLHttpRequest|WebSocket|https?:/);
});
