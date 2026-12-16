(() => {
  const toggle = document.getElementById("menuToggle");
  const nav = document.getElementById("primaryNav");
  const missions = nav.querySelector(".nav__missions");
  const summary = missions.querySelector("summary");
  const sectionLinks = [...missions.querySelectorAll("a")].filter((link) => link.pathname === location.pathname);

  function updateCurrentSection() {
    for (const link of sectionLinks) {
      if (link.hash === location.hash) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
  }

  updateCurrentSection();
  window.addEventListener("hashchange", updateCurrentSection);

  if (document.body.hasAttribute("data-back-to-top")) {
    const backToTop = document.createElement("a");
    backToTop.className = "back-to-top";
    backToTop.href = "#top";
    backToTop.title = "ページの先頭へ";
    backToTop.setAttribute("aria-label", backToTop.title);
    backToTop.textContent = "↑";
    document.body.append(backToTop);
    function updateBackToTop() {
      backToTop.hidden = window.scrollY < 1;
    }
    updateBackToTop();
    window.addEventListener("scroll", updateBackToTop, { passive: true });
  }

  function setOpen(open) {
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "メニューを閉じる" : "メニューを開く");
    nav.classList.toggle("is-open", open);
    missions.open = false;
  }

  toggle.addEventListener("click", () => setOpen(!nav.classList.contains("is-open")));
  document.addEventListener("click", (event) => {
    if (toggle.contains(event.target) || summary.contains(event.target)) return;
    if (missions.open || nav.classList.contains("is-open")) setOpen(false);
  });
  document.addEventListener("focusin", (event) => {
    if (!missions.contains(event.target)) missions.open = false;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (missions.open) {
      missions.open = false;
      summary.focus();
    } else if (nav.classList.contains("is-open")) {
      setOpen(false);
      toggle.focus();
    }
  });
})();
