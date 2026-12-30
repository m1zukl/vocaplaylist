// 기록 화면: 전적, 백업 내보내기/불러오기, 초기화.
(function (root) {
  const { CONFIG, Storage } = root.Dori;
  const $ = (id) => document.getElementById(id);

  // Claude 미리보기 안에서는 보통의 파일 저장이 막혀 있어서, 미리보기가 주는 저장 기능을 쓴다.
  const insidePreview = Boolean(root.claude?.use);
  const previewDownloads = insidePreview ? root.claude.use('downloads').catch(() => null) : null;

  async function saveFile(filename, text) {
    if (insidePreview) {
      const downloads = await previewDownloads;
      if (!downloads) throw new Error('여기서는 파일을 저장할 수 없어요.');
      await downloads.save({ filename, data: text });
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // 페이지 안의 확인 창. 확인을 누르면 true.
  function ask(message, yes) {
    $('ask-text').textContent = message;
    $('ask-yes').textContent = yes;
    const dialog = $('ask');
    dialog.returnValue = '';
    dialog.showModal();
    $('ask-no').focus();
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
    });
  }

  const tell = (message) => { $('records-note').textContent = message; };
  const today = () => {
    const d = new Date(), two = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  };

  // app: { brain(), busy(), replace(brain) } 대국 화면이 건네주는 창구
  function init(app) {
    const guard = () => {
      if (app.busy()) tell('도리가 공부 중이에요. 끝난 뒤에 다시 눌러 주세요.');
      return app.busy();
    };

    $('export').addEventListener('click', async () => {
      if (guard()) return;
      const count = app.brain().games.length;
      try {
        await saveFile(`dori-${CONFIG.rules.size}x${CONFIG.rules.size}-${count}games-${today()}.json`, Storage.serialize(app.brain()));
        tell(`${count}판을 배운 도리를 파일로 내보냈어요.`);
      } catch (error) {
        tell(error?.code === 'declined' ? '내보내기를 취소했어요.' : `내보내지 못했어요. ${error?.message || ''}`);
      }
    });

    $('import').addEventListener('click', () => { if (!guard()) $('import-file').click(); });
    $('import-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const next = Storage.parse(await file.text(), CONFIG.rules);
        const now = app.brain().games.length;
        const ok = await ask(`지금 도리(${now}판)를 지우고 백업한 도리(${next.games.length}판)로 바꿀까요? 두던 판도 사라져요.`, '바꾸기');
        if (!ok || guard()) return;
        tell(app.replace(next) ? `${next.games.length}판을 배운 도리를 불러왔어요.` : '불러왔지만 저장하지 못했어요. 페이지를 닫으면 사라져요.');
        render(app);
      } catch (error) {
        tell(`불러오지 못했어요. ${error.message} 지금 도리는 그대로예요.`);
      }
    });

    $('reset').addEventListener('click', async () => {
      if (guard()) return;
      const count = app.brain().games.length;
      if (!await ask(`도리가 배운 ${count}판과 점수를 모두 지울까요?`, '지우기')) return;
      if (!await ask('정말 지울까요? 백업 파일이 없으면 되돌릴 수 없어요.', '정말 지우기') || guard()) return;
      app.replace(null);
      tell('처음으로 돌아갔어요. 모든 점수가 0이에요.');
      render(app);
    });
  }

  function render(app) {
    const { games } = app.brain();
    const count = Storage.countResults(games);
    $('record').textContent = games.length
      ? `${games.length}판 중 내가 ${count.me}승, 도리가 ${count.dori}승, 무승부 ${count.draw}판`
      : '아직 끝난 판이 없어요.';
  }

  root.Dori.RecordsUI = { init, render, clearNote: () => tell('') };
})(globalThis);
