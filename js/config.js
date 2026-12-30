// 게임 설정. 판 크기, 규칙, 학습 강도를 바꾸려면 이 파일만 고치면 된다.
(function (root) {
  const CONFIG = {
    rules: {
      size: 15,           // 판 한 변의 칸 수
      winLength: 5,       // 몇 개를 이으면 이기는지
      overlineWins: true, // winLength보다 길게 이어도 이기는지 (6목 이상)
    },
    firstPlayer: 'me',    // 첫 판의 선공: 'me' 또는 'dori'. 이후 매판 교대
    thinkMs: 500,         // 도리가 두기 전에 뜸 들이는 시간
    reactMs: 1800,        // 판이 끝난 뒤 표정 하나를 보여 주는 시간

    // 학습 강도. 여기에는 '얼마나 세게 배우는가'만 있고 '무엇이 좋은 수인가'는 없다.
    learn: {
      rate: 0.06,              // 한 번 복습할 때 점수를 움직이는 기본 크기
      patchRate: 0.25,         // 주변 7×7 점수는 개수가 많아 한꺼번에 움직이므로 그만큼 작게
      temperature: 0.5,        // 작을수록 '이미 잘 고르는 수'라고 빨리 판단해 덜 움직인다
      winWeight: 0.5,          // 이긴 쪽 수를 올리는 세기
      loseWeights: [1, 0.6, 0.35, 0.2], // 진 쪽 마지막 수부터 거꾸로 내리는 세기
      missedWeight: 3,         // 상대가 5목을 완성한 칸을 '뒀어야 할 수'로 올리는 세기
      missedDecay: 0.5,        // 그 앞의 차례들도 배우되, 한 차례 앞으로 갈 때마다 줄이는 비율
      missedMin: 0.02,         // 이보다 약해지면 너무 먼 수로 보고 그만둔다
      drawWeight: 0.15,        // 무승부 판 전체를 올리는 세기의 합 (모든 수가 나눠 가짐)
      newGameRepeats: 8,       // 방금 끝난 판을 복습하는 횟수
      oldGames: 4,             // 함께 섞어 복습할 예전 판 수 (각 1번)
      maxChangePerGame: 1,     // 한 판에서 점수 하나가 변할 수 있는 최대 폭
      sliceMs: 8,              // 이 시간만큼 공부하고 화면에 차례를 넘긴다
    },
  };
  root.Dori = Object.assign(root.Dori || {}, { CONFIG });
  if (typeof module !== 'undefined') module.exports = root.Dori;
})(globalThis);
