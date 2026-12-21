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
      guestImportStatus: () => request({ operation: "guestImportStatus" }),
      previewGuest: (records) => request({ ...records, operation: "previewGuest" }),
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

  window.ChaiGoLearningSync = Object.freeze({
    async current() {
      const user = await session();
      return user ? cloudStorage(user.userId) : null;
    },
    assertAccount,
  });
})();
