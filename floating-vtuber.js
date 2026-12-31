(() => {
  const ui = window.ChaiGoI18n;
  const greetings = [
    "你好！我是華語娘 ♡",
    "好久不見，好想你！",
    "今天也一起學中文吧！",
  ];
  let greetingIndex = 0;
  let rotationTimer = 0;
  let interactionTimer = 0;
  let fadeTimer = 0;
  let interactionUntil = 0;
  let fieldFocused = false;
  let widgetFocused = false;
  let pointerOnWidget = false;
  let isHidden = false;

  const root = document.createElement("aside");
  root.className = "floating-vtuber";
  ui.attr(root, "aria-label", "華語娘常駐陪伴視窗");
  root.dataset.interacting = "false";

  const bubbleWrap = document.createElement("div");
  bubbleWrap.className = "floating-vtuber__bubble-wrap";

  const bubbleLink = document.createElement("a");
  bubbleLink.className = "floating-vtuber__bubble";
  bubbleLink.href = "https://chaigo-aituber-kit.vercel.app/";
  bubbleLink.target = "_blank";
  bubbleLink.rel = "noopener noreferrer";
  ui.attr(bubbleLink, "aria-label", "前往 AI Chat，另開視窗");

  const message = document.createElement("span");
  message.className = "floating-vtuber__message";
  ui.text(message, greetings[greetingIndex]);
  bubbleLink.append(message);

  const closeButton = document.createElement("button");
  closeButton.className = "floating-vtuber__close";
  closeButton.type = "button";
  ui.attr(closeButton, "aria-label", "暫時隱藏陪伴視窗");
  closeButton.textContent = "×";

  const characterButton = document.createElement("button");
  characterButton.className = "floating-vtuber__character";
  characterButton.type = "button";
  ui.attr(characterButton, "aria-label", "切換下一句問候");

  const characterImage = document.createElement("img");
  // The partner chosen on vtubers.html (same key as vtubers.js).
  const partnerColors = {
    huahua: "#a1efb3",
    xiaoyin: "#84f5ef",
    caomei: "#ffcc9c",
    leijiang: "#c8baff",
  };
  function applyPartner() {
    let id = "";
    try {
      id = localStorage.getItem("chaigo.vtubers.partner") || "";
    } catch {
      // Fall back to the default partner when storage is unavailable.
    }
    const custom = Object.hasOwn(partnerColors, id);
    characterImage.src = custom ? `./img/partner-${id}.webp` : "./popup.png";
    characterImage.classList.toggle("is-portrait", custom);
    if (custom) characterImage.style.setProperty("--fvt-partner", partnerColors[id]);
    else characterImage.style.removeProperty("--fvt-partner");
  }
  characterImage.alt = "";
  characterImage.width = 500;
  characterImage.height = 530;
  applyPartner();
  window.addEventListener("storage", (event) => {
    if (event.key === "chaigo.vtubers.partner") applyPartner();
  });
  characterButton.append(characterImage);

  bubbleWrap.append(bubbleLink, closeButton);
  root.append(bubbleWrap, characterButton);
  document.body.append(root);

  const gameHome = document.querySelector(".game-home");
  const obstacles = gameHome
    ? gameHome.querySelectorAll("#start-game, .guide-panel")
    : document.querySelectorAll(".footer__inner p");
  let offsetY = 0;
  function avoidOverlap() {
    const boxes = [characterButton, bubbleWrap, closeButton].map((node) => node.getBoundingClientRect());
    // Always measure at the resting position so a small adjustment won't oscillate.
    let nextOffset = 0;
    for (const obstacle of obstacles) {
      const rect = obstacle.getBoundingClientRect();
      if (!rect.height || rect.top >= window.innerHeight) continue;
      const covered = boxes.some((box) => box.left < rect.right && box.right > rect.left &&
        box.top - offsetY < rect.bottom + 8 && box.bottom - offsetY > rect.top - 8);
      if (!covered) continue;
      // Games have at least 12px of bottom clearance above the safe area.
      nextOffset = gameHome ? 10 : Math.floor(rect.top - 8 - (boxes[0].bottom - offsetY));
      break;
    }
    if (nextOffset === offsetY) return;
    offsetY = nextOffset;
    root.style.transform = offsetY ? `translateY(${offsetY}px)` : "";
  }

  const layoutObserver = new ResizeObserver(avoidOverlap);
  if (obstacles.length) {
    for (const node of [document.body, root, ...obstacles]) layoutObserver.observe(node);
    window.addEventListener("scroll", avoidOverlap, { passive: true });
    window.addEventListener("resize", avoidOverlap);
  }

  const isTextEntry = (element) => element instanceof HTMLElement && Boolean(
    element.matches("input, textarea, select, [contenteditable='true'], [role='textbox']"),
  );

  const isPaused = () => (
    isHidden ||
    document.hidden ||
    fieldFocused ||
    widgetFocused ||
    pointerOnWidget ||
    Date.now() < interactionUntil
  );

  const clearRotation = () => {
    window.clearTimeout(rotationTimer);
    rotationTimer = 0;
  };

  const scheduleRotation = () => {
    clearRotation();
    if (isPaused()) return;
    rotationTimer = window.setTimeout(rotateIdleGreeting, 8000);
  };

  function setMessage(text) {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.clearTimeout(fadeTimer);
    if (reducedMotion) {
      ui.text(message, text);
      message.classList.remove("is-changing");
    } else {
      message.classList.add("is-changing");
      fadeTimer = window.setTimeout(() => {
        ui.text(message, text);
        message.classList.remove("is-changing");
      }, 180);
    }
  }

  function showGreeting(nextIndex) {
    if (isHidden) return;
    clearRotation();
    greetingIndex = nextIndex;
    setMessage(greetings[greetingIndex]);
    scheduleRotation();
  }

  function showAnswerFeedback(isCorrect) {
    if (isHidden) return;
    clearRotation();
    setMessage(isCorrect ? "答對了！太棒了！" : "沒關係，再試一次！");
    scheduleRotation();
  }

  function advanceGreeting() {
    showGreeting((greetingIndex + 1) % greetings.length);
  }

  function rotateIdleGreeting() {
    showGreeting(greetingIndex === 1 ? 2 : 1);
  }

  const updateInteractionState = () => {
    const interacting = isPaused();
    root.dataset.interacting = String(interacting);
    if (interacting) clearRotation();
    else scheduleRotation();
  };

  const pauseForPageControl = () => {
    interactionUntil = Date.now() + 1800;
    window.clearTimeout(interactionTimer);
    root.dataset.interacting = "true";
    clearRotation();
    interactionTimer = window.setTimeout(() => {
      updateInteractionState();
    }, 1850);
  };

  characterButton.addEventListener("click", advanceGreeting);
  window.addEventListener("chaigo:game-answer", (event) => {
    showAnswerFeedback(event.detail?.isCorrect === true);
  });

  closeButton.addEventListener("click", () => {
    isHidden = true;
    layoutObserver.disconnect();
    window.removeEventListener("scroll", avoidOverlap);
    window.removeEventListener("resize", avoidOverlap);
    clearRotation();
    window.clearTimeout(interactionTimer);
    window.clearTimeout(fadeTimer);
    root.remove();
  });

  root.addEventListener("pointerenter", () => {
    pointerOnWidget = true;
    updateInteractionState();
  });

  root.addEventListener("pointerleave", () => {
    pointerOnWidget = false;
    updateInteractionState();
  });

  root.addEventListener("focusin", () => {
    widgetFocused = true;
    updateInteractionState();
  });

  root.addEventListener("focusout", () => {
    window.setTimeout(() => {
      widgetFocused = root.contains(document.activeElement);
      updateInteractionState();
    }, 0);
  });

  document.addEventListener("focusin", (event) => {
    if (isTextEntry(event.target)) {
      fieldFocused = true;
      updateInteractionState();
    }
  });

  document.addEventListener("focusout", (event) => {
    if (!isTextEntry(event.target)) return;
    window.setTimeout(() => {
      fieldFocused = isTextEntry(document.activeElement);
      updateInteractionState();
    }, 0);
  });

  document.addEventListener("pointerdown", (event) => {
    if (root.contains(event.target)) return;
    if (event.target instanceof Element && event.target.closest("button, a, input, select, textarea, [role='button']")) {
      pauseForPageControl();
    }
  });

  document.addEventListener("visibilitychange", updateInteractionState);
  scheduleRotation();
})();
