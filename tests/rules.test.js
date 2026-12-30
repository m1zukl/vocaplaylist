const test = require('node:test');
const assert = require('node:assert/strict');
const { CONFIG } = require('../js/config.js');
const { Rules } = require('../js/rules.js');

const at = (r, c, size = 9) => r * size + c;
const NINE = { ...CONFIG.rules, size: 9 }; // 손으로 적은 기보에 맞춰 고정
const start = (rules = NINE) => Rules.createGame(rules, 'me');
// 흑은 black 칸들을, 백은 승부에 상관없는 white 칸들을 번갈아 둔다
function playOut(black, white, rules) {
  const g = start(rules);
  black.forEach((cell, i) => {
    assert.ok(Rules.play(g, cell));
    if (g.status === 'playing' && i < white.length) assert.ok(Rules.play(g, white[i]));
  });
  return g;
}
const five = (r, c, dr, dc) => [0, 1, 2, 3, 4].map((i) => at(r + dr * i, c + dc * i));

for (const [name, line, white] of [
  ['가로 (오른쪽 끝)', five(0, 4, 0, 1), [at(8, 0), at(8, 2), at(8, 4), at(8, 6)]],
  ['세로 (아래 끝)', five(4, 8, 1, 0), [at(0, 0), at(0, 2), at(0, 4), at(0, 6)]],
  ['대각선 ↘', five(4, 4, 1, 1), [at(0, 0), at(0, 2), at(0, 4), at(0, 6)]],
  ['대각선 ↙', five(0, 4, 1, -1), [at(8, 1), at(8, 3), at(8, 5), at(8, 7)]],
]) {
  test(`${name} 5개면 승리`, () => {
    const g = playOut(line, white);
    assert.equal(g.status, 'won');
    assert.equal(g.winner, Rules.BLACK);
    assert.deepEqual(g.line, [...line].sort((a, b) => a - b));
  });
}

test('4개로는 끝나지 않는다', () => {
  assert.equal(playOut(five(0, 0, 0, 1).slice(0, 4), [at(8, 0), at(8, 2), at(8, 4)]).status, 'playing');
});

test('줄이 판 가장자리를 넘어 다음 행으로 이어지지 않는다', () => {
  const wrap = [at(0, 6), at(0, 7), at(0, 8), at(1, 0), at(1, 1)];
  assert.equal(playOut(wrap, [at(8, 0), at(8, 2), at(8, 4), at(8, 6)]).status, 'playing');
});

test('6목: 설정에 따라 승리 여부가 바뀐다', () => {
  const black = [0, 1, 2, 4, 5, 3].map((c) => at(0, c));
  const white = [at(8, 0), at(8, 2), at(8, 4), at(8, 6), at(6, 0)];
  assert.equal(playOut(black, white).status, 'won');
  assert.equal(playOut(black, white, { ...NINE, overlineWins: false }).status, 'playing');
});

test('백도 이길 수 있다', () => {
  const g = start();
  const white = five(2, 2, 0, 1), black = [at(8, 0), at(8, 2), at(8, 4), at(8, 6), at(6, 0)];
  white.forEach((w, i) => { Rules.play(g, black[i]); Rules.play(g, w); });
  assert.equal(g.winner, Rules.WHITE);
  assert.equal(Rules.playerOf(g, g.winner), 'dori');
});

test('판이 다 차면 무승부', () => {
  const g = start();
  // 어느 방향으로도 같은 색이 5개 이어지지 않는 배치
  const colors = Array.from({ length: 81 }, (_, i) => ((Math.floor(i / 9) + 2 * (i % 9)) % 4 < 2 ? 1 : 2));
  let b = [], w = [];
  colors.forEach((c, i) => (c === 1 ? b : w).push(i));
  while (b.length > 41) w.push(b.pop());
  while (w.length > 40) b.push(w.pop());
  while (g.status === 'playing') Rules.play(g, (g.turn === 1 ? b : w).shift());
  assert.equal(g.status, 'draw');
  assert.equal(g.moves.length, 81);
  assert.equal(g.winner, null);
});

test('마지막 칸에서 5목이 되면 무승부가 아니라 승리', () => {
  const g = start({ size: 3, winLength: 3, overlineWins: true });
  for (const cell of [0, 1, 2, 3, 4, 6, 5, 7, 8]) assert.ok(Rules.play(g, cell));
  assert.equal(g.moves.length, 9);
  assert.equal(g.status, 'won');
});

test('둘 수 없는 수는 판을 바꾸지 않는다', () => {
  const g = start();
  Rules.play(g, 40);
  const before = structuredClone(g);
  for (const bad of [40, -1, 81, 1.5, null]) assert.equal(Rules.play(g, bad), false);
  assert.deepEqual(g, before);
});

test('끝난 판에는 더 둘 수 없다', () => {
  const g = playOut(five(0, 0, 0, 1), [at(8, 0), at(8, 2), at(8, 4), at(8, 6)]);
  assert.equal(Rules.play(g, at(5, 5)), false);
});

test('선공이 항상 흑이고 색과 사람이 맞게 이어진다', () => {
  const g = Rules.createGame(CONFIG.rules, 'dori');
  assert.equal(Rules.playerOf(g, Rules.BLACK), 'dori');
  assert.equal(Rules.colorOf(g, 'me'), Rules.WHITE);
});

test('게임 설정(15×15)에서도 가장자리 5목을 알아본다', () => {
  const { size } = CONFIG.rules;
  assert.equal(size, 15);
  const g = start(CONFIG.rules);
  for (let i = 0; i < 5; i++) {
    Rules.play(g, at(14 - i, 14, size));
    if (i < 4) Rules.play(g, at(0, i * 2, size));
  }
  assert.equal(g.status, 'won');
});
