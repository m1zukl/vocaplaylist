// 게임 설정. 판 크기나 규칙을 바꾸려면 이 파일만 고치면 된다.
(function (root) {
  const CONFIG = {
    rules: {
      size: 9,            // 판 한 변의 칸 수
      winLength: 5,       // 몇 개를 이으면 이기는지
      overlineWins: true, // winLength보다 길게 이어도 이기는지 (6목 이상)
    },
    firstPlayer: 'me',    // 첫 판의 선공: 'me' 또는 'dori'. 이후 매판 교대
  };
  root.Dori = Object.assign(root.Dori || {}, { CONFIG });
  if (typeof module !== 'undefined') module.exports = root.Dori;
})(globalThis);
