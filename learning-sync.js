(() => {
  "use strict";

  const changedAccount = "ログイン中のアカウントが変わりました。もう一度お試しください。";
  const unavailable = "学習記録に接続できませんでした。時間をおいてもう一度お試しください。";
  const session = () => window.ChaiGoLineSession?.read();

  async function assertAccount(expected) {
    const user = await session();
    if ((user?.userId ?? null) !== expected) throw new Error(changedAccount);
  }

  function cloudStorage(accountId) {
    async function request(body) {
      await assertAccount(accountId);
      let response;
      try {
        response = await fetch("/api/auth/learning", {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json", "X-Chaigo-Account": accountId },
          body: JSON.stringify(body),
        });
      } catch {
        throw new Error(unavailable);
      }
      if (response.status === 401 || response.status === 409) window.ChaiGoLineSession.refresh();
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) {
        const error = new Error(data?.message || unavailable);
        error.status = response.status;
        throw error;
      }
      await assertAccount(accountId);
      return data;
    }

    function game(type) {
      return {
        startSession: (round) => request({ ...round, operation: "start", game: type }),
        saveAnswer: (answer) => request({ ...answer, operation: "answer", game: type }),
        async completeSession(session_id) {
          const result = await request({ operation: "complete", game: type, session_id });
          window.ChaiGoMissionProgress.progressChannel?.postMessage("updated");
          return result;
        },
      };
    }

    return {
      accountId,
      lineStatus: () => request({ operation: "lineStatus" }),
      guestImportStatus: () => request({ operation: "guestImportStatus" }),
      importGuest: (records) => request({ ...records, operation: "importGuest" }),
      weekly: (partnerId) => request({ operation: "weekly", partnerId }),
      race: (action) => request({ operation: "race", action }),
      tone: game("tone"),
      pinyin: game("pinyin"),
      grammar: game("grammar"),
      async history() {
        return (await request({ operation: "history" })).sessions;
      },
      async progress(action, { includeDaily = true, includeHistory = true } = {}) {
        const { games, progress } = await request({ operation: "progress", action, includeDaily, includeHistory });
        for (const key of ["activities", "stageTotals", "tickets", "badges"]) {
          progress[key] = new Map(progress[key]);
        }
        return { games, progress, missingGames: [] };
      },
    };
  }

  // A LINE webhook runs outside this browser, so it cannot use BroadcastChannel.
  // Only check the latest completion ID, sharing one check across page components.
  const lineListeners = new Set();
  let lastLine;
  let checking = false;
  async function checkLine() {
    if (document.hidden || checking) return;
    checking = true;
    try {
      const user = await session();
      if (!user) return;
      const { latest } = await cloudStorage(user.userId).lineStatus();
      const changed = lastLine?.accountId === user.userId && lastLine.latest !== latest;
      lastLine = { accountId: user.userId, latest };
      if (changed) lineListeners.forEach((refresh) => refresh());
    } catch {
      // Keep the rendered data and try again on the next check.
    } finally {
      checking = false;
    }
  }

  window.ChaiGoLearningSync = Object.freeze({
    async current() {
      const user = await session();
      return user ? cloudStorage(user.userId) : null;
    },
    watchLine(refresh) {
      const first = lineListeners.size === 0;
      lineListeners.add(refresh);
      if (!first) return;
      window.addEventListener("chaigo:session-change", () => {
        lastLine = undefined;
        checkLine();
      });
      window.addEventListener("focus", checkLine);
      document.addEventListener("visibilitychange", checkLine);
      window.setInterval(checkLine, 30000);
      checkLine();
    },
    assertAccount,
  });
})();
