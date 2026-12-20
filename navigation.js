(() => {
  const ui = window.ChaiGoI18n;
  const toggle = document.getElementById("menuToggle");
  const nav = document.getElementById("primaryNav");
  const dropdowns = [...nav.querySelectorAll("details")];
  const sectionLinks = [...nav.querySelectorAll("a")].filter((link) => link.hash && link.pathname === location.pathname);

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
    ui.attr(backToTop, "title", "ページの先頭へ");
    ui.attr(backToTop, "aria-label", "ページの先頭へ");
    backToTop.textContent = "↑";
    document.body.append(backToTop);
    function updateBackToTop() {
      backToTop.hidden = window.scrollY < 1;
    }
    updateBackToTop();
    window.addEventListener("scroll", updateBackToTop, { passive: true });
  }

  function closeDropdowns(except) {
    for (const dropdown of dropdowns) {
      if (dropdown !== except) dropdown.open = false;
    }
  }

  function setOpen(open) {
    toggle.setAttribute("aria-expanded", String(open));
    ui.attr(toggle, "aria-label", open ? "メニューを閉じる" : "メニューを開く");
    nav.classList.toggle("is-open", open);
    closeDropdowns();
  }

  toggle.addEventListener("click", () => setOpen(!nav.classList.contains("is-open")));
  document.addEventListener("click", (event) => {
    if (toggle.contains(event.target)) return;
    const summary = event.target.closest("#primaryNav summary");
    if (summary) closeDropdowns(summary.parentElement);
    else if (nav.classList.contains("is-open")) setOpen(false);
    else closeDropdowns();
  });
  document.addEventListener("focusin", (event) => {
    // On mobile, collapsing a section before the click would move its target.
    if (nav.classList.contains("is-open") && nav.contains(event.target)) return;
    closeDropdowns(event.target.closest("details"));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const dropdown = dropdowns.find((item) => item.open);
    if (dropdown) {
      dropdown.open = false;
      dropdown.querySelector("summary").focus();
    } else if (nav.classList.contains("is-open")) {
      setOpen(false);
      toggle.focus();
    }
  });
})();
