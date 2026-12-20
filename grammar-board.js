// Shared by the grammar game and the daily mission. Only the board layout is static.
(() => {
  "use strict";
  const ui = window.ChaiGoI18n;

  const byId = (id) => document.getElementById(id);
  const board = byId("word-board");
  board.innerHTML = `
    <div class="board-label">
      <strong id="answer-label">あなたの答え <span id="card-count"></span></strong>
      <button class="text-button" id="clear-answer" type="button">すべて戻す</button>
    </div>
    <div id="answer-zone" class="card-row" role="group" aria-labelledby="answer-label">
      <span id="drop-hint">ここにカードをドラッグ</span>
      <span id="punctuation" aria-hidden="true"></span>
    </div>
    <div id="card-picker">
      <div class="board-label">
        <strong id="bank-label">単語カード</strong>
        <span>タップでも選べます</span>
      </div>
      <div id="word-bank" class="card-row" role="group" aria-labelledby="bank-label"></div>
      <p class="keyboard-note">答えのカードはドラッグや ← → キーで移動できます。</p>
    </div>
    <span class="sr-only" id="sentence-status" role="status"></span>
  `;
  ui.localize(board);
  const bank = byId("word-bank");
  ui.attr(bank, "data-return-hint", "ここにドラッグしてカードを戻す");
  const zone = byId("answer-zone");
  const submit = byId("submit-answer");
  let cards;
  let order;
  let lastInput;
  let locked = true;
  let drag;
  let dragged = false;

  function load(words, punctuation, response, correct = false) {
    cancelDrag();
    cards = words;
    order = [];
    if (response) {
      for (const word of response.split(" ")) {
        order.push(cards.findIndex((value, id) => value === word && !order.includes(id)));
      }
    }
    byId("punctuation").textContent = punctuation;
    bank.replaceChildren(...cards.map((_, id) => makeCard(id)));
    setResult(correct);
  }

  function setResult(finished) {
    locked = finished;
    lastInput = sentence() || undefined;
    byId("card-picker").hidden = locked;
    byId("clear-answer").hidden = locked;
    submit.hidden = locked;
    renderCards();
  }

  function makeCard(id) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "word-card";
    card.dataset.id = id;
    card.lang = "zh-Hant";
    card.textContent = cards[id];
    return card;
  }

  function sentence() {
    return order.map((id) => cards[id]).join(" ");
  }

  function renderCards() {
    const full = order.length === cards.length;
    board.classList.toggle("is-full", full);
    for (const card of bank.children) {
      const used = order.includes(Number(card.dataset.id));
      card.disabled = used;
      card.classList.toggle("is-used", used);
    }
    zone.querySelectorAll(".word-card").forEach((card) => card.remove());
    byId("drop-hint").hidden = order.length > 0;
    byId("punctuation").hidden = !full;
    for (const id of order) {
      const card = makeCard(id);
      card.disabled = locked;
      zone.insertBefore(card, byId("punctuation"));
    }
    byId("card-count").textContent = `${order.length} / ${cards.length}`;
    ui.text(byId("sentence-status"), order.length ? "答え　{0}" : "答えは空です", sentence());
    byId("clear-answer").disabled = !order.length;
    submit.disabled = locked || !full || lastInput === sentence();
  }

  // Card IDs are positions in the shuffled bank. The bank keeps its layout as cards move.
  function moveCard(id, index) {
    order = order.filter((value) => value !== id);
    if (index !== null) order.splice(index, 0, id);
    renderCards();
  }

  board.addEventListener("click", (event) => {
    const card = event.target.closest(".word-card");
    // Pointer capture can send a click to the source after a drop, even outside the board.
    if (locked || !card || card.disabled || drag || (dragged && event.detail > 0)) return;
    const id = Number(card.dataset.id);
    const returning = zone.contains(card);
    moveCard(id, returning ? null : order.length);
    if (event.detail === 0) {
      const target = returning ? bank.children[id] : bank.querySelector("button:enabled") || zone.querySelector("button:last-of-type");
      target.focus();
    }
  });

  byId("clear-answer").addEventListener("click", () => {
    if (locked || drag) return;
    order = [];
    renderCards();
    bank.firstElementChild.focus({ preventScroll: true });
  });

  zone.addEventListener("keydown", (event) => {
    if (locked || drag || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const id = Number(event.target.dataset.id);
    const index = order.indexOf(id) + (event.key === "ArrowLeft" ? -1 : 1);
    event.preventDefault();
    if (index < 0 || index >= order.length) return;
    moveCard(id, index);
    zone.querySelector(`[data-id="${id}"]`).focus();
  });

  function clearDropTarget() {
    bank.classList.remove("is-target");
    zone.classList.remove("is-target");
    zone.querySelectorAll(".word-card").forEach((card) => card.classList.remove("insert-before", "insert-after"));
  }

  function dropTarget(x, y) {
    clearDropTarget();
    const target = document.elementFromPoint(x, y);
    if (bank.contains(target)) {
      bank.classList.add("is-target");
      return null;
    }
    if (!zone.contains(target)) return undefined;
    zone.classList.add("is-target");
    const cards = [...zone.querySelectorAll(".word-card")].filter((card) => card !== drag.card);
    const before = cards.findIndex((card) => {
      const rect = card.getBoundingClientRect();
      if (y < rect.top - 5) return true;
      if (y > rect.bottom + 5) return false;
      const offset = x - (rect.left + rect.width / 2);
      // Dropping on the middle of a neighbour should move past it in either direction.
      if (target === card && zone.contains(drag.card) && Math.abs(offset) < rect.width / 4) {
        return card.compareDocumentPosition(drag.card) & Node.DOCUMENT_POSITION_FOLLOWING;
      }
      return offset < 0;
    });
    if (before === -1) {
      cards.at(-1)?.classList.add("insert-after");
      return cards.length;
    }
    cards[before].classList.add("insert-before");
    return before;
  }

  board.addEventListener("pointerdown", (event) => {
    const card = event.target.closest(".word-card:enabled");
    if (!card || locked || drag || !event.isPrimary || event.button !== 0) return;
    dragged = false;
    drag = { card, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    card.setPointerCapture(event.pointerId);
  });

  board.addEventListener("pointermove", (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { clientX: x, clientY: y } = event;
    if (!drag.preview) {
      if (Math.hypot(x - drag.x, y - drag.y) < 6) return;
      dragged = true;
      drag.preview = drag.card.cloneNode(true);
      drag.preview.classList.add("drag-preview");
      drag.preview.tabIndex = -1;
      drag.preview.setAttribute("aria-hidden", "true");
      document.body.append(drag.preview);
      drag.card.classList.add("is-dragging");
    }
    drag.preview.style.left = `${x}px`;
    drag.preview.style.top = `${y}px`;
    dropTarget(x, y);
  });

  function cancelDrag() {
    if (!drag) return;
    drag.preview?.remove();
    drag.card.classList.remove("is-dragging");
    drag = null;
    clearDropTarget();
  }

  board.addEventListener("pointerup", (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { card, preview } = drag;
    if (!preview) return cancelDrag();
    const index = dropTarget(event.clientX, event.clientY);
    cancelDrag();
    if (index !== undefined) moveCard(Number(card.dataset.id), index);
  });
  board.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId === drag?.pointerId) cancelDrag();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && drag?.preview) cancelDrag();
  });
  window.addEventListener("blur", cancelDrag);

  window.ChaiGoGrammarBoard = {
    load, setResult, sentence,
    get lastInput() { return lastInput; },
    get dragging() { return Boolean(drag); },
    focusAnswer() { zone.querySelector("button")?.focus({ preventScroll: true }); },
  };
})();
