(() => {
  "use strict";
  const ui = window.ChaiGoI18n;

  const account = document.getElementById("lineAccount");
  if (!account || document.documentElement.dataset.embed === "hero") return;

  const demoName = "ChaiGo User";
  const deployedLogin = "https://chai-go.vercel.app/api/auth/line/login";
  account.innerHTML = `
    <button id="lineUser" class="topbar__user" type="button" aria-controls="lineAccountMenu" aria-expanded="false">
      <span class="avatar-mark" aria-hidden="true">
        <img id="lineAvatar" src="./avatar.png" referrerpolicy="no-referrer" alt="" />
      </span>
      <span class="user-name" id="lineDisplayName" dir="auto">${demoName}</span>
      <span class="player-badge" hidden></span>
    </button>
    <div class="account-menu" id="lineAccountMenu" hidden>
      <a class="account-menu__item account-menu__item--mypage" id="lineMyPage" href="./mypage.html">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="7" r="4" />
          <path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2Z" />
        </svg>
        マイページ
      </a>
      <hr class="account-menu__divider" />
      <div id="lineGuest">
        <a id="lineLogin" class="line-login" href="${deployedLogin}">
          <span class="line-login__face">
            <span class="line-login__icon" aria-hidden="true">
              <img src="./img/line-login-icon.png" width="24" height="24" alt="" />
            </span>
            <span class="line-login__label">LINEでログイン</span>
          </span>
        </a>
      </div>
      <button class="account-menu__item" id="lineLogout" type="button" hidden>ログアウト</button>
    </div>`;

  ui.localize(account);
  const login = document.getElementById("lineLogin");
  const userButton = document.getElementById("lineUser");
  const avatars = document.querySelectorAll("#lineAvatar, #profile-avatar");
  const displayNames = document.querySelectorAll("#lineDisplayName, #profile-name, #result-name");
  const menu = document.getElementById("lineAccountMenu");
  const guest = document.getElementById("lineGuest");
  const myPage = document.getElementById("lineMyPage");
  if (location.pathname === myPage.pathname) myPage.setAttribute("aria-current", "page");
  const logout = document.getElementById("lineLogout");
  const status = document.createElement("p");
  status.id = "lineAuthStatus";
  status.className = "container topbar__auth-status";
  status.setAttribute("role", "status");
  account.closest("header").append(status);
  const defaultAvatar = "./avatar.png";
  const usesLocalAuth = location.protocol !== "file:" && location.hostname !== "finnapop.github.io";
  if (usesLocalAuth) login.setAttribute("href", login.pathname);

  const badgeSlots = document.querySelectorAll(".player-badge");
  const resultPlayer = document.getElementById("result-player");
  let badgeRequest = 0;
  async function refreshBadge() {
    const request = ++badgeRequest;
    const badge = await window.ChaiGoMissionProgress.readEquippedBadge().catch(() => null);
    if (request !== badgeRequest) return;
    for (const slot of badgeSlots) {
      slot.hidden = !badge;
      slot.classList.toggle("is-partner", Boolean(badge?.partnerId));
      slot.textContent = badge?.icon ?? "";
      slot.style.backgroundColor = badge?.color ?? "";
      slot.style.backgroundImage = badge?.image ? `url("${badge.image}")` : "";
      if (!badge) {
        slot.removeAttribute("title");
        slot.removeAttribute("aria-label");
        continue;
      }
      ui.attr(slot, "title", badge.title);
      slot.setAttribute("role", "img");
      ui.attr(slot, "aria-label", badge.title);
    }
    if (resultPlayer) resultPlayer.hidden = !badge;
  }

  if (window.ChaiGoMissionProgress) {
    window.ChaiGoMissionProgress.progressChannel?.addEventListener("message", (event) => {
      if (event.data === "equipped" || event.data === "imported") refreshBadge();
    });
    window.addEventListener("chaigo:badge-change", refreshBadge);
    window.addEventListener("chaigo:session-change", refreshBadge);
    window.addEventListener("pageshow", (event) => { if (event.persisted) refreshBadge(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshBadge(); });
  }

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
  let sessionCheck;
  let currentSession = usesLocalAuth ? undefined : null;
  let renderedAccount;
  let guestImport;

  window.ChaiGoLineSession = {
    async read() {
      await sessionCheck;
      if (currentSession === undefined) throw new Error(sessionUnavailable);
      return currentSession?.user ?? null;
    },
    refresh: refreshSession,
  };

  const loginResult = new URLSearchParams(location.hash.slice(1)).get("line-login");
  if (usesLocalAuth && Object.hasOwn(messages, loginResult)) {
    ui.text(status, messages[loginResult]);
    history.replaceState(history.state, "", location.pathname + location.search);
  }

  function setMenuOpen(open) {
    menu.hidden = !open;
    userButton.setAttribute("aria-expanded", String(open));
  }

  function setAvatar(avatar, source) {
    if (avatar.getAttribute("src") !== source) avatar.src = source;
  }

  function renderSession(session) {
    clearTimeout(expiryTimer);
    expiresAt = session?.expiresAt;
    const user = session?.user;
    const accountId = user?.userId ?? null;
    const changedAccount = renderedAccount !== accountId;
    const wasRendered = renderedAccount !== undefined;
    currentSession = session;
    renderedAccount = accountId;
    const menuHadFocus = menu.contains(document.activeElement);
    guest.hidden = Boolean(user);
    logout.hidden = !user;
    displayNames.forEach((displayName) => {
      displayName.textContent = user?.displayName || demoName;
      displayName.title = displayName.textContent;
    });
    avatars.forEach((avatar) => setAvatar(avatar, user?.pictureUrl || defaultAvatar));

    if (changedAccount) {
      guestImport?.abort();
      setMenuOpen(false);
      if (menuHadFocus) userButton.focus();
      if (wasRendered) window.dispatchEvent(new Event("chaigo:session-change"));
      if (user && window.ChaiGoLearningSync && window.ChaiGoMissionProgress) {
        guestImport = new AbortController();
        const { signal } = guestImport;
        import("./guest-import.js").then(({ offerGuestImport }) => offerGuestImport(user, signal))
          .catch(() => {
            if (!signal.aborted && location.pathname === myPage.pathname) {
              ui.text(status, "この端末の学習記録を確認できませんでした。ページを再読み込みしてください。");
            }
          });
      }
    }

    if (!user) return;
    expiryTimer = setTimeout(() => {
      renderSession(null);
      ui.text(status, sessionExpired);
    }, Math.max(0, expiresAt - Date.now()));
  }

  function refreshSession() {
    if (logout.disabled || sessionRequest) return sessionCheck;
    const request = new AbortController();
    sessionRequest = request;
    sessionCheck = checkSession(request);
    return sessionCheck;
  }

  async function checkSession(request) {
    try {
      const response = await fetch("/api/auth/me", { cache: "no-store", signal: request.signal });
      if (request.signal.aborted) return;
      if (response.status === 404) {
        login.href = deployedLogin;
        renderSession(null);
        return;
      }
      if (response.status !== 401 && !response.ok) throw new Error("Session check failed");
      const data = await response.json();
      if (request.signal.aborted) return;

      if (response.status === 401) {
        const expired = data.code === "session_expired" || (expiresAt && expiresAt <= Date.now());
        renderSession(null);
        if (expired) ui.text(status, sessionExpired);
      } else {
        renderSession(data);
        if (ui.source(status) === sessionExpired) status.textContent = "";
      }
      if (ui.source(status) === sessionUnavailable) status.textContent = "";
    } catch {
      if (!request.signal.aborted && !status.textContent) ui.text(status, sessionUnavailable);
    } finally {
      if (sessionRequest === request) sessionRequest = undefined;
    }
  }

  avatars.forEach((avatar) => avatar.addEventListener("error", () => setAvatar(avatar, defaultAvatar)));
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

  if (!usesLocalAuth) {
    if (window.ChaiGoMissionProgress) refreshBadge();
    return;
  }

  logout.addEventListener("click", async () => {
    sessionRequest?.abort();
    logout.disabled = true;

    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (response.status !== 204) throw new Error("Logout failed");
      renderSession(null);
      status.textContent = "";
      userButton.focus();
    } catch {
      ui.text(status, "ログアウトできませんでした。もう一度お試しください。");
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
  window.addEventListener("focus", refreshSession);
  refreshSession();
  if (window.ChaiGoMissionProgress) refreshBadge();
})();
