const test = require('node:test');
const assert = require('node:assert/strict');
const { CONFIG } = require('../js/config.js');
const { AI } = require('../js/ai.js');
const { Character } = require('../js/dori.js');

const rules = { ...CONFIG.rules, size: 9 };
const at = (r, c) => r * 9 + c;
const row = (r, from, n, color, board = new Array(81).fill(0)) => {
  for (let i = 0; i < n; i++) board[at(r, from + i)] = color;
  return board;
};
// 5개 > 열린 4 > 열린 3 순서로 좋다고 배운 상태를 흉내 낸 점수
function learned() {
  const w = AI.createWeights(rules);
  w[AI.shapeIndex(rules, 0, 5, 0)] = 4;
  w[AI.shapeIndex(rules, 0, 4, 2)] = 3;
  w[AI.shapeIndex(rules, 0, 3, 2)] = 1;
  return w;
}
// 비교하려면 양쪽 다 돌이 있어야 하므로, 떨어진 구석에 하나씩 놓는다
const corners = (board) => { board[at(0, 0)] ||= 1; board[at(0, 8)] ||= 2; return board; };
const mood = (w, board) => Character.moodFor(AI.outlook(w, board, rules, 2));

test('표정 7가지가 모두 다르고 제대로 그려진다', () => {
  const names = ['평소', '고민', '자신만만', '당황', '분함', '해맑은 웃음', '공부 중'];
  assert.deepEqual(Object.values(Character.MOODS).map((m) => m.name).sort(), names.sort());
  const drawn = Object.keys(Character.MOODS).map(Character.draw);
  assert.equal(new Set(drawn).size, 7);
  for (const svg of drawn) assert.doesNotMatch(svg, /undefined|NaN|<image|https?:/);
});

test('배우기 전에는 상대가 4개를 이어도 위험을 모른다', () => {
  const w = AI.createWeights(rules);
  assert.equal(AI.outlook(w, row(4, 2, 4, 1), rules, 2), null);
  assert.equal(mood(w, row(4, 2, 4, 1)), 'calm');
});

test('배운 뒤에는 표정이 형세를 따른다', () => {
  const w = learned();
  assert.equal(mood(w, new Array(81).fill(0)), 'calm');
  assert.equal(mood(w, corners(row(4, 2, 4, 1))), 'panic');
  assert.equal(mood(w, corners(row(4, 2, 4, 2))), 'smug');
  assert.equal(mood(w, corners(row(4, 2, 2, 1))), 'think');
  assert.equal(mood(w, row(7, 2, 3, 2, row(4, 2, 3, 1))), 'calm'); // 서로 비슷
});

test('돌이 한쪽에만 있는 첫 수에는 호들갑 떨지 않는다', () => {
  const w = learned();
  w[AI.shapeIndex(rules, 0, 2, 0)] = -3; // 가장 낮은 점수와 차이가 커도
  assert.equal(mood(w, row(4, 4, 1, 1)), 'calm');
  assert.equal(mood(w, row(4, 4, 1, 2)), 'calm');
});

test('형세는 색을 바꾸면 부호만 바뀐다', () => {
  const w = learned(), board = row(7, 1, 2, 2, row(4, 2, 3, 1));
  assert.equal(AI.outlook(w, board, rules, 1), -AI.outlook(w, board, rules, 2));
});

test('자랑은 실제로 가장 많이 오른 점수만 말한다', () => {
  const changes = [{ short: '가', change: -0.9 }, { short: '나', change: 0.6 }, { short: '다', change: 0.3 }];
  assert.match(Character.brag({ changes }), /‘나’.*0\.60 올랐어/);
  assert.ok(Character.LINES.nothing.includes(Character.brag({ changes: [changes[0]] })));
  assert.ok(Character.LINES.nothing.includes(Character.brag(null)));
});

test('같은 대사를 연달아 말하지 않는다', () => {
  let last = '';
  for (let i = 0; i < 40; i++) {
    const line = Character.say('calm');
    assert.notEqual(line, last);
    last = line;
  }
});
