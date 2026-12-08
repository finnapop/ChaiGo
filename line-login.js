(() => {
  "use strict";

  const login = document.getElementById("lineLogin");

  // Static copies send visitors to the deployed sign-in and callback host.
  if (location.protocol === "file:" || location.hostname === "finnapop.github.io") return;
  login.setAttribute("href", login.pathname);

  const account = document.getElementById("lineAccount");
  const userButton = document.getElementById("lineUser");
  const avatar = document.getElementById("lineAvatar");
  const displayName = document.getElementById("lineDisplayName");
  const menu = document.getElementById("lineAccountMenu");
  const logout = document.getElementById("lineLogout");
  const status = document.getElementById("lineAuthStatus");
  const defaultAvatar = avatar.getAttribute("src");
  const messages = {
    cancelled: "LINEログインをキャンセルしました。",
    failed: "LINEログインに失敗しました。もう一度お試しください。",
    invalid: "ログインの手続きが無効か期限切れです。もう一度お試しください。",
    unavailable: "現在、LINEログインをご利用いただけません。時間をおいてお試しください。",
  };
  const sessionExpired = "ログインの有効期限が切れました。もう一度ログインしてください。";
  const sessionUnavailable = "ログイン状態を確認できませんでした。ページを再読み込みしてください。";
  let expiresAt;
  let expiryTimer;
  let sessionRequest;

  const loginResult = new URLSearchParams(location.hash.slice(1)).get("line-login");
  if (Object.hasOwn(messages, loginResult)) {
    status.textContent = messages[loginResult];
    history.replaceState(history.state, "", location.pathname + location.search);
  }

  function setMenuOpen(open) {
    menu.hidden = !open;
    userButton.setAttribute("aria-expanded", String(open));
  }

  function setAvatar(source) {
    if (avatar.getAttribute("src") !== source) avatar.src = source;
  }

  function renderSession(session) {
    clearTimeout(expiryTimer);
    expiresAt = session?.expiresAt;
    const user = session?.user;
    const focusWasInAccount = userButton === document.activeElement || menu.contains(document.activeElement);
    const loginHadFocus = login === document.activeElement;
    login.hidden = Boolean(user);
    userButton.hidden = !user;
    displayName.textContent = user?.displayName || "";
    displayName.title = displayName.textContent;
    setAvatar(user?.pictureUrl || defaultAvatar);

    if (!user) {
      setMenuOpen(false);
      if (focusWasInAccount) login.focus();
      return;
    }

    if (loginHadFocus) userButton.focus();
    expiryTimer = setTimeout(() => {
      renderSession(null);
      status.textContent = sessionExpired;
    }, Math.max(0, expiresAt - Date.now()));
  }

  async function refreshSession() {
    if (logout.disabled) return;
    sessionRequest?.abort();
    const request = new AbortController();
    sessionRequest = request;

    try {
      const response = await fetch("/api/auth/me", { cache: "no-store", signal: request.signal });
      if (response.status !== 401 && !response.ok) throw new Error("Session check failed");
      const data = await response.json();
      if (request.signal.aborted) return;

      if (response.status === 401) {
        const expired = data.code === "session_expired" || (expiresAt && expiresAt <= Date.now());
        renderSession(null);
        if (expired) status.textContent = sessionExpired;
      } else {
        renderSession(data);
      }
      if (status.textContent === sessionUnavailable) status.textContent = "";
    } catch {
      if (!request.signal.aborted && !status.textContent) status.textContent = sessionUnavailable;
    } finally {
      if (sessionRequest === request) sessionRequest = undefined;
    }
  }

  avatar.addEventListener("error", () => setAvatar(defaultAvatar));
  userButton.addEventListener("click", () => setMenuOpen(menu.hidden));
  document.addEventListener("click", (event) => {
    if (!account.contains(event.target)) setMenuOpen(false);
  });
  account.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      setMenuOpen(false);
      userButton.focus();
    }
  });

  logout.addEventListener("click", async () => {
    sessionRequest?.abort();
    logout.disabled = true;

    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (response.status !== 204) throw new Error("Logout failed");
      renderSession(null);
      status.textContent = "";
      login.focus();
    } catch {
      status.textContent = "ログアウトできませんでした。もう一度お試しください。";
    } finally {
      logout.disabled = false;
    }
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) refreshSession();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshSession();
  });
  refreshSession();
})();
