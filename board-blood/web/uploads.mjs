import { confirmAction } from "./interactions.mjs";
import {
  pendingShares,
  forgetShare,
  markAccepted,
  stillPending,
  readDraft,
  writeDraft,
} from "./storage.mjs";

// Keep motion inside the gap between controls even for tall previews. A
// full-distance transition would sweep the survivor over live hit targets.
function settle(element) {
  if (element?.isConnected && matchMedia("(prefers-reduced-motion: no-preference)").matches)
    element.animate([{ transform: "translateY(8px)" }, { transform: "none" }], {
      duration: 170,
      easing: "cubic-bezier(.2,.8,.2,1)",
    });
}

// Keep the live region stable while each transfer changes phase. Transport
// progress reaches 100% before the server has confirmed publication.
function showTransfer(note, percent = 0) {
  note.dataset.phase = "sending";
  note.style.setProperty("--sent", percent / 100);
  note.textContent = !percent
    ? "Uploading…"
    : percent === 100
      ? "Confirming…"
      : `Uploading ${percent}%`;
}

function showError(note, text) {
  note.dataset.phase = "error";
  note.textContent = text;
}

// Reuse the signed-in navigation destination for ambiguous network outcomes.
function showTransferError(note, text) {
  showError(note, text);
  const posts = document.querySelector('#menu a[href^="/profile/"]');

  if (!posts) return;
  const link = document.createElement("a");
  link.href = posts.href;
  link.textContent = "Check my posts";
  link.dataset.opener = "";
  note.append(" ", link);
}

function reveal(control, block = "nearest") {
  if (!control?.isConnected) return;
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block });
}

// A retained queue may be detached during navigation. Watch the live link,
// not the filename or row index: either can be reused by a later upload.
function receipts(board, viewer, main, signal) {
  const pending = new Set();
  let timer;

  function schedule() {
    if (!timer && pending.size && main.isConnected && !signal.aborted)
      timer = setTimeout(() => void poll(), 3000);
  }

  async function check(link) {
    const id = link.dataset.uploadProgress;

    try {
      const response = await fetch(`/api/progress?${new URLSearchParams({ id })}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        cache: "no-store",
      });

      if (!response.ok) return;
      const update = board("upload-progress", viewer, id, await response.text());

      if (!update || signal.aborted || !link.isConnected) return;
      const { status, label, path, failed } = JSON.parse(update);
      const state = link.parentElement.querySelector("[data-upload-state]");

      if (state) {
        state.textContent = status;
        state.toggleAttribute("data-failed", failed);
      }

      link.href = path;
      link.textContent = label;

      if (!failed) delete link.dataset.uploadProgress;
      pending.delete(link);
    } catch {
      // A missed read never retries the upload. Keep its manual status link.
    }
  }

  async function poll() {
    if (main.isConnected && !document.hidden && !signal.aborted) {
      // Rotate through large batches without starting a request per file at once.
      const batch = [];

      for (const link of pending) {
        if (!link.isConnected) pending.delete(link);
        else batch.push(link);

        if (batch.length === 4) break;
      }

      for (const link of batch) {
        pending.delete(link);
        pending.add(link);
      }

      await Promise.all(batch.map(check));
    }

    timer = undefined;
    schedule();
  }

  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });

  return {
    show(element, result, mode, name = "", audience = "") {
      delete element.dataset.phase;
      element.innerHTML = board(
        "upload-receipt",
        result.id,
        String(Boolean(result.processing)),
        mode,
        name,
        audience,
      );
      const link = element.querySelector("[data-upload-progress]");

      if (link) pending.add(link);
      schedule();
    },
    resume() {
      // A failed job may have been retried on its separate progress page.
      for (const link of main.querySelectorAll("[data-upload-progress]")) pending.add(link);
      schedule();
    },
  };
}

function accepted(board, reply) {
  const result = board("upload-reply", "manual", "false", reply);

  if (!result.startsWith("{")) throw Error(result);

  return JSON.parse(result);
}

function draft(board, owner, publish, signal, status, receipt) {
  const form = document.querySelector("#draft");
  const manual = form.closest("details");
  const fieldset = form.querySelector("fieldset");
  const message = document.querySelector("#manual [role=status]");
  const output = form.querySelector("output");
  const saveHint = form.querySelector("#draft-file small");
  const input = form.elements.namedItem("file");
  const title = form.elements.namedItem("title");
  const tags = form.elements.namedItem("tags");
  const visibility = form.elements.namedItem("visibility");
  const tokens = form.querySelector(".tokens");

  function fieldIssue(control, text = "") {
    const alert = form.querySelector(`#draft-${control.name}-error`);
    alert.hidden = !text;
    alert.textContent = text;
    control.ariaInvalid = text ? "true" : null;

    if (text) reveal(control, "center");
  }

  // Keep the exact CSV for draft revision checks, including unfinished quotes.
  // Committing tokens changes presentation only; removing a chip edits the draft.
  let committed = "";

  const tagText = () =>
    committed && tags.value ? `${committed}, ${tags.value}` : committed || tags.value;

  function clearTokens() {
    committed = "";

    for (const chip of tokens.querySelectorAll("button")) chip.remove();
  }

  function commitTokens() {
    const raw = tagText();
    const result = board("chips", raw);

    if (result === "invalid") return;

    const previous = new Set(
      [...tokens.querySelectorAll("button")].map((chip) => chip.textContent),
    );

    clearTokens();
    committed = raw;
    tags.value = "";

    for (const value of JSON.parse(result)) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.textContent = `#${value} ×`;

      if (!previous.has(chip.textContent) && tags === document.activeElement) chip.dataset.new = "";
      chip.ariaLabel = `Remove tag ${value}`;
      chip.onclick = () => {
        committed = board("chips", committed, value);
        const neighbor = chip.nextElementSibling;
        chip.remove();

        if (neighbor !== tags) settle(neighbor);
        fieldIssue(tags);
        reveal(tags);
        void persist();
      };

      tokens.insertBefore(chip, tags);
    }

    if (tags === document.activeElement) reveal(tags);
  }

  tags.onkeydown = (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      commitTokens();
    }
  };

  tags.oninput = (event) => {
    if (!event.isComposing && tags.value.endsWith(",")) commitTokens();
  };

  form.addEventListener("reset", clearTokens);
  const reload = document.querySelector("#reload-draft");
  const cleanup = document.querySelector("#retry-cleanup");
  const next = document.querySelector("#new-draft");
  next.onclick = () => {
    form.hidden = false;
    next.hidden = true;
    message.replaceChildren();
    reveal(input);
  };

  let revision, file, savedFile;

  function clearPreview() {
    const media = form.querySelector("#draft-file :is(img,video)");

    if (!media) return;
    URL.revokeObjectURL(media.src);
    media.remove();
  }

  signal.addEventListener("abort", clearPreview, { once: true });

  function preview() {
    clearPreview();
    output.textContent = file?.name || "";
    form.querySelector(".file-button span").textContent = file
      ? "Replace file"
      : "Choose draft file";

    if (!file || signal.aborted) return;
    const media = document.createElement(file.type.startsWith("video/") ? "video" : "img");

    if (media instanceof HTMLVideoElement) {
      media.controls = true;
      media.playsInline = true;
      media.preload = "metadata";
    } else media.alt = "";
    media.src = URL.createObjectURL(file);
    output.parentElement.before(media);
  }

  let pending = Promise.resolve();
  let state;

  const metadata = () => ({
    title: title.value,
    tagsText: tagText(),
    visibility: visibility.value,
  });

  function advance(event) {
    state = JSON.parse(
      board("draft-event", event, JSON.stringify(state) ?? "", String(Boolean(file))),
    );

    fieldset.disabled = state.locked;
    reload.hidden = !state.failed || state.retry;
    cleanup.hidden = !state.retry;
    reload.disabled = cleanup.disabled = state.busy;

    if (state.message && state.effect !== "choose") {
      saveHint.textContent = state.writes
        ? "Saving locally…"
        : state.effect === "saved"
          ? "File saved locally"
          : "";
      message.dataset.phase = state.effect;

      if (message.textContent !== state.message) message.textContent = state.message;
    }

    return state.effect;
  }

  advance("restore");

  function block(error) {
    manual.open = true;
    saveHint.textContent = "";
    advance("failed");
    showError(message, error.message);
  }

  async function restore() {
    fieldset.disabled = true;
    reload.disabled = true;
    cleanup.hidden = true;

    try {
      const saved = await readDraft(board, owner);

      if (signal.aborted) return;
      file = savedFile = saved.file;

      if (
        file ||
        saved.metadata?.title ||
        saved.metadata?.tagsText ||
        saved.metadata?.visibility === "hidden"
      ) {
        manual.dataset.restored = "";
        manual.open = true;
      }

      revision = saved.revision;
      input.value = "";
      title.value = saved.metadata?.title || "";
      tags.value = saved.metadata?.tagsText || "";
      clearTokens();
      commitTokens();
      visibility.value = saved.metadata?.visibility || "public";
      preview();
      saveHint.textContent = file ? "Restored from this device" : "";
      delete message.dataset.phase;
      message.textContent = "";
      advance("restore");
      const visit = performance.getEntriesByType("navigation")[0];

      if (
        manual.open &&
        visit?.type === "reload" &&
        visit.name === location.href &&
        !scrollY &&
        document.activeElement === document.body
      )
        reveal(manual.querySelector("summary"), "start");
    } catch (error) {
      block(error);
    } finally {
      reload.disabled = false;
    }
  }

  reload.onclick = async () => {
    if (await confirmAction(board, "Drop unsaved edits and reload")) await restore();
  };

  void restore();
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (state.warn) event.preventDefault();
    },
    { signal },
  );

  function persist() {
    const data = metadata();
    const snapshot = file;
    advance("enqueue");
    pending = pending
      .then(async () => {
        if (state.failed) return;
        revision = await writeDraft(board, owner, revision, data, snapshot, savedFile);
        savedFile = snapshot;
      })
      .catch(block)
      .finally(() => advance("written"));

    return pending;
  }

  form.oninput = (event) => {
    if ([input, title, tags].includes(event.target)) fieldIssue(event.target);

    if (event.target === input) {
      const selected = input.files[0];

      if (!selected) return;
      const check = board("file-check", selected.type, String(selected.size));

      if (check !== "ok") {
        input.value = "";
        fieldIssue(input, check);

        return;
      }

      file = selected;
      preview();
    }

    void persist();
  };

  async function clear() {
    for (const control of [input, title, tags]) fieldIssue(control);
    form.reset();
    file = null;
    preview();
    await persist();
  }

  form.querySelector("#discard").onclick = async () => {
    if (!(await confirmAction(board, "Discard draft"))) return;
    await clear();
    advance("discarded");

    if (!state.failed && document.activeElement === form.querySelector("#discard"))
      reveal(input, "center");
  };

  form.onsubmit = (event) => {
    event.preventDefault();
    event.stopPropagation();

    if (!status().allow) return;

    const effect = advance("submit");

    if (effect === "choose") fieldIssue(input, state.message);

    if (effect !== "ok") return;

    let issue,
      transferring = false;

    void pending
      .then(async () => {
        if (state.failed || signal.aborted) return;
        const current = await readDraft(board, owner).catch(block);

        if (!current || signal.aborted) return;

        const decision = board(
          "draft-publish",
          revision ?? "",
          current.revision ?? "",
          JSON.stringify(current.metadata) ?? "",
          JSON.stringify(metadata()),
          String(Boolean(current.file)),
        );

        if (decision.startsWith("block:")) return block(Error(decision.slice(6)));

        if (decision.startsWith("tags:") || decision.startsWith("title:")) {
          issue = decision;

          return;
        }

        if (!decision.startsWith("{")) throw Error(decision);
        showTransfer(message);
        reveal(message);
        const fields = new FormData();

        for (const [key, value] of Object.entries(JSON.parse(decision))) fields.set(key, value);
        fields.set("file", current.file);

        transferring = true;

        const result = accepted(
          board,
          await publish(fields, (percent) => {
            showTransfer(message, percent);
          }),
        );

        const filename = current.file.name;
        const audience = fields.get("visibility");

        async function finish() {
          const focused = document.activeElement === message || document.activeElement === cleanup;

          if (advance("cleanup") === "ignore") return;
          await clear();
          const mode = advance("cleaned");
          form.hidden = true;
          next.hidden = state.retry;
          receipt.show(message, result, mode, filename, audience);

          if (!state.retry) cleanup.onclick = null;

          if (focused && [document.body, message, cleanup].includes(document.activeElement))
            reveal(message.querySelector("a"));
        }

        cleanup.onclick = finish;
        await finish();
      })
      .catch((error) => {
        if (transferring) showTransferError(message, error.message);
        else showError(message, error.message);
      })
      .finally(() => {
        advance("settled");

        if (!issue) return;
        const [name, text] = issue.split(":");
        saveHint.textContent = "File saved locally";
        message.textContent = "";
        fieldIssue(form.elements.namedItem(name), text);
      });
  };

  return () => state.busy;
}

export function uploads(board, viewer, selection, publish, initial = [], scope = "blood") {
  const controller = new AbortController();
  const { signal } = controller;
  const main = document.querySelector("main");
  const receipt = receipts(board, viewer, main, signal);
  let writing = () => false;
  const queue = document.querySelector("#queue");
  const items = queue.querySelector("#items");
  const count = queue.querySelector(".publish-bar [role=status]");
  const submit = queue.querySelector("#submit-queue");
  const bulk = queue.querySelector("fieldset");
  const pick = queue.querySelector("#pick");
  const { mode, id: receiptId, handoff } = selection;
  const entries = new Set();
  const limits = JSON.parse(board("batch-limits", ""));
  const jump = queue.querySelector("#jump-file");
  const fileList = jump.querySelector("select");
  fileList.onchange = () => {
    const card = items.children[fileList.selectedIndex - 1];
    const heading = card?.querySelector("h3");

    if (heading)
      heading.dataset.position = `${fileList.selectedIndex} of ${items.childElementCount}`;
    reveal(heading || card?.querySelector("a"), "start");
    fileList.selectedIndex = 0;
  };

  let sending = false;

  function status() {
    return JSON.parse(
      board(
        "upload-status",
        String(sending),
        String(writing()),
        String(handoff),
        String(entries.size),
      ),
    );
  }

  function plan(rows, retry = "") {
    // Keep each Wasm call bounded, but freeze every chunk before the first POST.
    const transfers = [],
      adjustable = [];

    let ready = 0,
      hidden = 0,
      summary;

    for (let offset = 0; offset < Math.max(1, rows.length); offset += limits.rows) {
      const chunk = rows.slice(offset, offset + limits.rows);

      const part = JSON.parse(
        board(
          "batch",
          retry,
          String(offset),
          String(ready),
          String(hidden),
          ...chunk.flatMap((row) => [
            row.select?.value ?? "",
            row.failedTitle ?? row.title?.value.slice(0, limits.titleUnits).toWellFormed() ?? "",
            row.submission,
            row.state.audience,
            String(row.state.valid),
            String(row.state.cleaning),
          ]),
        ),
      );

      ({ ready, hidden, summary } = part);
      transfers.push(...part.transfers);
      adjustable.push(...part.adjustable);

      for (const [position, index] of part.errors.entries()) {
        rows[index].error.textContent = part.hints[position];
        rows[index].error.hidden = false;
        rows[index].title.ariaInvalid = "true";
      }
    }

    return { transfers, adjustable, summary };
  }

  function refresh() {
    if (sending) return;
    const rows = [...entries];
    const { transfers, adjustable, summary } = plan(rows);

    for (const button of bulk.querySelectorAll("button")) {
      button.ariaPressed = String(
        adjustable.length > 0 &&
          adjustable.every((index) => rows[index].select.value === button.value),
      );
    }

    bulk.querySelector("legend span").hidden = !!bulk.querySelector('[aria-pressed="true"]');
    jump.hidden = entries.size < 3;

    if (!jump.hidden && fileList.length !== items.childElementCount + 1) {
      const prompt = new Option(`Choose from ${items.childElementCount} files`);
      prompt.disabled = true;
      fileList.replaceChildren(
        prompt,
        ...Array.from(
          items.children,
          (card, index) => new Option(`${index + 1} · ${card.ariaLabel}`),
        ),
      );
      fileList.selectedIndex = 0;
    }

    const text = entries.size
      ? rows.every((row) => row.state.accepted)
        ? "Local cleanup pending"
        : summary
      : handoff && !items.childElementCount
        ? "No pending files in this share. Go back to manual upload."
        : "";

    // Keep each count with its label when a narrow summary wraps.
    if (count.textContent !== text) {
      if (text !== summary || !text) count.textContent = text;
      else {
        const parts = document.createDocumentFragment();

        const phrases = text.split(/ · |\n/);

        for (const [index, phrase] of phrases.entries()) {
          const unit = document.createElement("span");
          unit.textContent = phrase;
          const attention = index === phrases.length - 1 && transfers.length < entries.size;

          if (attention) unit.className = "attention";

          if (index) parts.append(attention ? "\n" : " · ");
          parts.append(unit);
        }

        count.replaceChildren(parts);
      }
    }

    submit.hidden = !transfers.length;
    submit.textContent = entries.size > 1 ? `Publish ${transfers.length}` : "Publish";
    bulk.hidden = !adjustable.length || rows.length < 2;
  }

  function advance(row, event, value = "") {
    row.state = JSON.parse(
      board("queue-event", event, JSON.stringify(row.state) ?? "", row.id ?? "", value),
    );

    return row.state.effect;
  }

  function release(row, effect) {
    if (effect === "receipt") {
      // A phone share already has a live link by the time deletion finishes.
      // Keep that node (and any poll result) rather than replaying acceptance.
      const retry = row.card.querySelector("[data-cleanup]");

      if (retry) {
        retry.remove();
        row.card.querySelector(".cleanup-warning").remove();
        row.card.querySelector("[data-cleaned]").hidden = false;
      } else if (!row.card.querySelector(".upload-receipt")) {
        receipt.show(row.card, row.result, "queue", row.name, row.publishedTo);
      }
    } else if (effect === "release") {
      const media = row.card.querySelector("img,video");

      if (media) URL.revokeObjectURL(media.src);
      row.card.remove();
      fileList.replaceChildren();
    } else return;
    entries.delete(row);
  }

  async function finish(row, event, result) {
    const { card, id } = row;
    const focused = card.contains(document.activeElement);
    const neighbor = card.nextElementSibling || card.previousElementSibling;
    let effect = advance(row, event);

    if (effect === "ignore") return;

    if (result) {
      row.result = result;
      URL.revokeObjectURL(card.querySelector("img,video").src);
      row.file = null;
      row.select = null;
      row.title = row.error = null;

      if (effect === "forget") receipt.show(card, result, "queue", row.name, row.publishedTo);
    }

    if (effect === "forget") {
      for (const control of card.querySelectorAll("input,button,select")) control.disabled = true;
      refresh();

      try {
        await forgetShare(id);
        effect = advance(row, "cleaned");
      } catch {
        effect = advance(row, "blocked");
      }
    }

    const survivor = effect === "release" ? card.nextElementSibling : null;

    if (effect === "share-error") {
      if (!card.querySelector("[data-cleanup]"))
        receipt.show(card, row.result, effect, row.name, row.publishedTo);
      const retry = card.querySelector("[data-cleanup]");
      retry.disabled = false;
      retry.onclick = () => finish(row, "cleanup");
    } else if (effect === "restore") {
      for (const control of card.querySelectorAll("input,button,select"))
        control.disabled = sending;

      if (row.state.audience) row.title.disabled = row.select.disabled = true;
      showError(card.querySelector("[role=status]"), "Couldn’t remove the local file. Try again.");
    } else {
      if (effect === "release")
        queue.querySelector("[data-removed]").textContent = `Removed ${row.name}`;
      release(row, effect);
    }

    refresh();
    settle(survivor);

    if (
      effect === "release" &&
      entries.size &&
      matchMedia("(prefers-reduced-motion: no-preference)").matches
    )
      count.animate([{ color: "var(--mint)" }, { color: "var(--ink)" }], {
        duration: 360,
        easing: "ease-out",
      });

    if (focused && document.activeElement === document.body) {
      const target = card.isConnected ? card : neighbor;
      reveal(
        target?.querySelector(
          effect === "share-error"
            ? "[data-cleanup]"
            : effect === "release"
              ? "h3"
              : "a, h3, button:not([hidden])",
        ) || (handoff ? main.querySelector("#manual-link") : pick.querySelector("input")),
      );
    }
  }

  // Keep only pointer samples, never a removed File or detached node.
  let lastRemove = "";
  queue.addEventListener(
    "pointercancel",
    () => {
      lastRemove = "";
    },
    { signal },
  );

  function remove(row, event) {
    const hit = JSON.stringify({
      pointer: event.pointerType ?? "",
      x: event.clientX,
      y: event.clientY,
      at: event.timeStamp,
      submission: row.submission,
    });

    if (board("queue-event", "remove-gesture", lastRemove, hit) !== "remove") {
      row.card.querySelector("h3").focus({ preventScroll: true });

      return;
    }

    lastRemove = hit;
    void finish(row, "remove");
  }

  function add(file, id, name = file.name) {
    const card = document.createElement("article");
    card.innerHTML = board(
      "queue-item",
      name,
      file?.type ?? "",
      file ? String(file.size) : "unavailable",
    );
    card.ariaLabel = name;
    card.setAttribute("aria-live", "polite");
    const media = card.querySelector("img,video");
    const select = card.querySelector("select");

    const row = {
      file,
      id,
      card,
      select,
      title: card.querySelector("input"),
      error: card.querySelector("[data-title-error]"),
      name,
      submission: id || crypto.randomUUID(),
    };

    advance(row, "add", String(Boolean(media)));
    entries.add(row);

    if (media) media.src = URL.createObjectURL(file);

    if (select) select.onchange = refresh;

    if (row.title) {
      row.error.id = `title-error-${crypto.randomUUID()}`;
      row.title.setAttribute("aria-describedby", row.error.id);
      row.title.oninput = () => {
        row.error.hidden = true;
        row.title.ariaInvalid = null;
        refresh();
      };
    }

    card.querySelector("button").onclick = (event) => remove(row, event);
    card.querySelector("[data-retry]").onclick = () => {
      if (row.error && !row.error.hidden) return reveal(row.title);
      void send(row.submission);
    };

    items.append(card);
  }

  function addFiles(files) {
    const start = items.childElementCount;

    for (const file of files) add(file);
    refresh();

    if (files.length && pick.contains(document.activeElement))
      reveal(items.children[start]?.querySelector("h3"));
  }

  bulk.onclick = (event) => {
    const button = event.target.closest("button");

    if (!button) return;

    const rows = [...entries];

    for (const index of plan(rows).adjustable) rows[index].select.value = button.value;
    refresh();
  };

  async function send(retry = "") {
    if (!status().allow) return;
    sending = true;
    const source = document.activeElement.closest("#items article");
    const track = queue.contains(document.activeElement);

    const progress = source?.querySelector("[role=status]") || count;

    if (track && !source) count.focus({ preventScroll: true });
    const detailed = main.querySelector('#draft [value="publish"]');

    if (detailed) detailed.disabled = true;
    const controls = queue.querySelectorAll("input,button,select");

    for (const control of controls) control.disabled = true;

    try {
      const rows = [...entries];

      const { transfers } = plan(rows, retry);
      queue.dataset.sending = transfers.length > 1 ? "batch" : "single";

      for (const [position, { index, ...metadata }] of transfers.entries()) {
        if (signal.aborted) break;
        count.textContent = board("transfer-progress", String(position), String(transfers.length));
        const row = rows[index];
        const fields = new FormData();
        fields.set("file", row.file);

        for (const [key, value] of Object.entries(metadata)) fields.set(key, value);
        const note = row.card.querySelector("[role=status]");
        const again = row.card.querySelector("[data-retry]");
        again.hidden = !retry;
        showTransfer(note);

        if (track && progress === note) note.focus({ preventScroll: true });

        let result;

        try {
          if (row.id) {
            const pending = await stillPending(row.id, mode, receiptId);

            if (signal.aborted) break;

            if (!pending) {
              release(row, advance(row, "absent"));
              main.querySelector("[data-removed]").textContent =
                `${row.name} was already cleared in another window.`;
              continue;
            }
          }

          result = accepted(
            board,
            await publish(fields, (percent) => {
              showTransfer(note, percent);

              if (percent === 100)
                count.textContent = board(
                  "transfer-progress",
                  String(position),
                  String(transfers.length),
                  "confirm",
                );
            }),
          );
        } catch (error) {
          row.failedTitle = metadata.title;
          again.hidden = advance(row, "failed", metadata.visibility) !== "retry";
          showTransferError(note, error.message);
          continue;
        }

        if (row.id) markAccepted(row.id);
        row.publishedTo = metadata.visibility;
        await finish(row, "accepted", result);
      }
    } finally {
      sending = false;
      delete queue.dataset.sending;

      if (detailed) detailed.disabled = false;

      for (const control of controls) control.disabled = false;

      for (const row of entries)
        if (row.state.audience) row.title.disabled = row.select.disabled = true;
      const focused = track && document.activeElement === progress;
      refresh();

      if (focused) {
        const failed = '[data-phase="error"] a, [data-retry]:not([hidden]), [data-cleanup]';
        reveal(
          source?.querySelector(`${failed}, a`) ||
            items.querySelector(failed) ||
            items.querySelector("a"),
        );
      }
    }
  }

  submit.onclick = () => send();

  window.addEventListener(
    "beforeunload",
    (event) => {
      if (status().warn) event.preventDefault();
    },
    { signal },
  );
  pick.hidden = handoff;
  main.querySelector("#manual-link").hidden = !handoff;

  if (handoff) main.querySelector("h1").textContent = "Phone share";
  document.querySelector("#manual").hidden = handoff;

  if (!handoff) {
    pick.querySelector("input").onchange = (event) => {
      addFiles(event.target.files);
      event.target.value = "";
    };

    addFiles(initial);
    writing = draft(board, `${scope}:${viewer}`, publish, signal, status, receipt);
  }

  let generation = 0;
  const shareError = main.querySelector("#share-error");
  const cleanupError = main.querySelector("#share-cleanup");
  shareError.querySelector("button").onclick = cleanupError.querySelector("button").onclick = () =>
    resume();

  function updateLink(link) {
    const url = new URL(location.href);
    url.searchParams.delete("share");
    url.searchParams.delete("shared");

    for (const [key, value] of new URL(link.href).searchParams) {
      if (key === "share" || key === "shared") url.searchParams.set(key, value);
    }

    link.href = url.href;
  }

  async function resume(files = []) {
    receipt.resume();

    if (handoff) updateLink(main.querySelector("#manual-link"));
    queue.querySelector("[data-removed]").textContent = "";
    const version = ++generation;
    const stale = () => signal.aborted || !queue.isConnected || version !== generation;

    if (files.length) addFiles(files);
    const rows = [...entries];

    cleanupError.hidden = true;
    shareError.hidden = true;
    queue.inert = handoff;
    let snapshot;

    try {
      snapshot = await pendingShares(
        board,
        mode,
        receiptId,
        rows.map((row) => row.id ?? ""),
        new Set(rows.flatMap((row) => (row.state.accepted ? [row.id] : []))),
      );
    } catch {
      if (!stale()) {
        shareError.hidden = false;
        main.querySelector("#pending").hidden = true;
      }

      return;
    }

    if (stale()) return;
    const { plan, received, cleanup } = snapshot;

    if (cleanup.length) {
      const results = await Promise.allSettled(cleanup.map(forgetShare));

      if (stale()) return;
      cleanupError.hidden = results.every((result) => result.status === "fulfilled");
    }

    queue.inert = false;

    if (handoff) {
      for (const index of plan.remove) release(rows[index], advance(rows[index], "absent"));

      for (const { file, id, name } of received) add(file, id, name);
      refresh();

      return;
    }

    const pending = main.querySelector("#pending");
    pending.replaceChildren(pending.querySelector("h2"));
    pending.hidden = !plan.pending;
    pending.insertAdjacentHTML("beforeend", plan.pending);

    for (const link of pending.querySelectorAll("a")) updateLink(link);
  }

  void resume();

  return {
    main,
    handoff,
    addFiles,
    resume,
    busy: () => status().busy,
    dispose() {
      controller.abort();

      for (const row of entries) {
        const media = row.card.querySelector("img,video");

        if (media) URL.revokeObjectURL(media.src);
      }

      entries.clear();
    },
  };
}
