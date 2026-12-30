// 오목 규칙. 화면이나 AI를 모르는 순수 함수만 둔다.
(function (root) {
  const EMPTY = 0, BLACK = 1, WHITE = 2;
  // 가로, 세로, 두 대각선
  const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];

  const other = (color) => (color === BLACK ? WHITE : BLACK);
  const otherPlayer = (player) => (player === 'me' ? 'dori' : 'me');

  // 새 판. 먼저 두는 쪽(first)이 항상 흑이다.
  function createGame(rules, first) {
    return {
      rules, first,
      board: new Array(rules.size * rules.size).fill(EMPTY),
      moves: [],         // 둔 칸 번호(행 * size + 열)를 순서대로
      turn: BLACK,
      status: 'playing', // 'playing' | 'won' | 'draw'
      winner: null,      // 이긴 색
      line: [],          // 이긴 줄의 칸 번호
    };
  }

  // cell에 놓인 돌을 지나는 승리 줄을 찾는다. 없으면 빈 배열.
  function findLine(board, cell, rules) {
    const { size, winLength, overlineWins } = rules;
    const color = board[cell];
    if (color === EMPTY) return [];
    const row = Math.floor(cell / size), col = cell % size;
    for (const [dr, dc] of DIRS) {
      const line = [cell];
      for (const sign of [1, -1]) {
        let r = row + dr * sign, c = col + dc * sign;
        while (r >= 0 && r < size && c >= 0 && c < size && board[r * size + c] === color) {
          line.push(r * size + c);
          r += dr * sign; c += dc * sign;
        }
      }
      if (line.length === winLength || (overlineWins && line.length > winLength)) {
        return line.sort((a, b) => a - b);
      }
    }
    return [];
  }

  const canPlay = (game, cell) =>
    game.status === 'playing' && Number.isInteger(cell) && game.board[cell] === EMPTY;

  // 착수. 둘 수 없는 칸이면 아무것도 바꾸지 않고 false.
  function play(game, cell) {
    if (!canPlay(game, cell)) return false;
    const color = game.turn;
    game.board[cell] = color;
    game.moves.push(cell);
    game.line = findLine(game.board, cell, game.rules);
    if (game.line.length) {
      game.status = 'won';
      game.winner = color;
    } else if (game.moves.length === game.board.length) {
      game.status = 'draw';
    } else {
      game.turn = other(color);
    }
    return true;
  }

  // 색 <-> 사람
  const playerOf = (game, color) => (color === BLACK ? game.first : otherPlayer(game.first));
  const colorOf = (game, player) => (player === game.first ? BLACK : WHITE);

  root.Dori = Object.assign(root.Dori || {}, {
    Rules: { EMPTY, BLACK, WHITE, DIRS, other, otherPlayer, createGame, findLine, canPlay, play, playerOf, colorOf },
  });
  if (typeof module !== 'undefined') module.exports = root.Dori;
})(globalThis);
