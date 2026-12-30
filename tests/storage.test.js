// 진짜 localStorage 대신 매번 새로 만든 가짜 저장소를 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { CONFIG } = require('../js/config.js');
const { Rules } = require('../js/rules.js');
const { Learn } = require('../js/learn.js');
const { Storage } = require('../js/storage.js');

const rules = { ...CONFIG.rules, size: 9 };
const at = (r, c) => r * 9 + c;
const fake = (limit = Infinity) => {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { if (v.length > limit) throw new Error('꽉 참'); map.set(k, v); },
    removeItem: (k) => map.delete(k),
  };
};
const record = () => ({
  rules, first: 'me', result: 'me',
  moves: [at(4, 0), at(0, 0), at(4, 1), at(0, 2), at(4, 2), at(8, 5), at(4, 3), at(7, 8), at(4, 4)],
});
async function trained() {
  const brain = Learn.createBrain(rules);
  await Learn.study(brain, record(), CONFIG.learn);
  return brain;
}
const quiet = (t) => t.mock.method(console, 'error', () => {});

test('처음 열면 점수가 모두 0인 새 도리', () => {
  const { brain, problem } = Storage.createStore(fake(), rules).load();
  assert.equal(problem, null);
  assert.ok(brain.weights.every((w) => w === 0) && !brain.games.length);
});

test('저장하고 다시 열면 기보, 점수, 공부 기록이 그대로다', async () => {
  const disk = fake(), brain = await trained();
  assert.ok(Storage.createStore(disk, rules).save(brain));
  assert.deepEqual(Storage.createStore(disk, rules).load().brain, brain);
  assert.deepEqual(Storage.countResults(brain.games), { me: 1, dori: 0, draw: 0 });
});

test('두던 판을 이어서 둘 수 있고, 이미 배운 판은 다시 나오지 않는다', () => {
  const store = Storage.createStore(fake(), rules);
  const game = Rules.createGame(rules, 'dori');
  [40, 41, 30].forEach((c) => Rules.play(game, c));
  store.saveCurrent(game, 3);
  assert.deepEqual(store.loadCurrent(3), game);
  assert.equal(store.loadCurrent(4), null);
  store.clearCurrent();
  assert.equal(store.loadCurrent(3), null);
});

test('판 크기가 다르면 저장 칸도 달라 서로 지우지 않는다', async () => {
  const disk = fake(), nine = Storage.createStore(disk, rules);
  nine.save(await trained());
  const big = Storage.createStore(disk, CONFIG.rules);
  assert.equal(big.load().brain.games.length, 0);
  big.save(Learn.createBrain(CONFIG.rules));
  assert.equal(nine.load().brain.games.length, 1);
});

test('깨진 저장은 원본을 따로 보관하고 새로 시작한다', (t) => {
  quiet(t);
  const disk = fake(), store = Storage.createStore(disk, rules);
  disk.setItem(store.KEYS.brain, '{"app":"dori-om');
  const { brain, problem } = store.load();
  assert.equal(problem, 'broken');
  assert.equal(brain.games.length, 0);
  assert.equal(disk.getItem(store.KEYS.broken), '{"app":"dori-om');
});

test('저장 공간이 없거나 막혀 있으면 멈추지 않고 실패를 알린다', async (t) => {
  quiet(t);
  assert.equal(Storage.createStore(fake(10), rules).save(await trained()), false);
  const blocked = { getItem() { throw new Error('막힘'); }, setItem() { throw new Error('막힘'); }, removeItem() { throw new Error('막힘'); } };
  assert.equal(Storage.createStore(blocked, rules).load().problem, 'blocked');
  assert.equal(Storage.createStore(blocked, rules).loadCurrent(0), null);
});

test('이상한 백업은 이유를 말하고 거부한다', async () => {
  const good = JSON.parse(Storage.serialize(await trained()));
  assert.equal(Storage.parse(JSON.stringify(good), rules).games.length, 1);
  const change = (edit) => { const d = structuredClone(good); edit(d); return JSON.stringify(d); };
  const cases = [
    ['그냥 글자', /백업 파일이 아니/],
    ['null', /백업 파일이 아니/],
    [change((d) => { d.app = 'x'; }), /도리의 백업/],
    [change((d) => { d.version = 2; }), /버전/],
    [change((d) => { d.rules.size = 15; }), /다른 규칙.*15줄/],
    [change((d) => { delete d.rules; }), /규칙 정보/],
    [change((d) => { d.weights.pop(); }), /점수/],
    [change((d) => { d.weights[0] = null; }), /점수/],
    [change((d) => { d.games[0].moves[1] = d.games[0].moves[0]; }), /둘 수 없는 수/],
    [change((d) => { d.games[0].moves.pop(); }), /끝나지 않은/],
    [change((d) => { d.games[0].result = 'dori'; }), /승패/],
    [change((d) => { d.games = []; }), /기보 없이/],
    [change((d) => { d.lesson.game = 7; }), /공부 기록/],
  ];
  for (const [text, reason] of cases) assert.throws(() => Storage.parse(text, rules), reason);
});
