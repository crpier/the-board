import { applyControls, focusTarget } from "../platform/dom.mjs";
import { bindCommands, delay, runEffects } from "../platform/effects.mjs";
import { confirmAction } from "./interactions.mjs";
import { browser } from "./runtime.mjs";
import {
  pendingShares,
  forgetShare,
  markAccepted,
  stillPending,
  readDraft,
  writeDraft,
} from "./storage.mjs";

const motion = matchMedia("(prefers-reduced-motion: no-preference)");

function animate(element, { frames, options }) {
  if (element?.isConnected && motion.matches) element.animate(frames, options);
}

function releasePreview(card) {
  const media = card.querySelector("img,video");

  if (!media) return;
  URL.revokeObjectURL(media.src);
  media.remove();
}

function disable(root, disabled) {
  for (const control of root.querySelectorAll("input,button,select")) control.disabled = disabled;
}

// Keep the live region stable while each transfer changes phase. Transport
// progress reaches 100% before the server has confirmed publication.
function transfer(board, note, summary, position = "", total = "") {
  note.dataset.phase = "sending";

  function update(percent) {
    const view = board.plan("transfer-view", percent, position, total);
    note.style.setProperty("--sent", percent / 100);
    note.textContent = view.label;

    if (view.summary) summary.textContent = view.summary;
  }

  update(0);

  return update;
}

function reveal(control, block = "nearest") {
  if (control?.isConnected) focusTarget(control, block);
}

// A retained queue may be detached during navigation. Watch the live link,
// not the filename or row index: either can be reused by a later upload.
function receipts(board, viewer, main, signal) {
  const pending = new Set();
  let poll = { effect: "" };

  function advance({ effect }, outcome) {
    poll = board.plan(
      "receipt-poll",
      effect,
      outcome,
      pending.size,
      main.isConnected,
      document.hidden,
    );

    return poll;
  }

  function watch(root) {
    for (const link of root.querySelectorAll("[data-upload-progress]")) pending.add(link);

    if (!poll.effect && pending.size)
      void runEffects(advance(poll, "ok"), effects, advance, signal);
  }

  async function check(link, timeoutMs) {
    const id = link.dataset.uploadProgress;

    const response = await fetch(`/api/progress?${new URLSearchParams({ id })}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      cache: "no-store",
    });

    if (!response.ok) return;
    const update = board.plan("upload-progress", viewer, id, await response.text());

    if (!update || signal.aborted || !link.isConnected) return;
    const { status, label, path, failed } = update;
    const state = link.parentElement.querySelector("[data-upload-state]");

    if (state) {
      state.textContent = status;
      state.toggleAttribute("data-failed", failed);
    }

    link.href = path;
    link.textContent = label;

    if (!failed) delete link.dataset.uploadProgress;
    pending.delete(link);
  }

  const effects = {
    wait: ({ ms }) => delay(ms, signal),
    batch({ take, timeoutMs }) {
      // Rotate before starting the reads. The plan caps take at the
      // initial size, so re-inserted links cannot be visited twice.
      const reads = [];
      let remaining = take;

      for (const link of pending) {
        if (!remaining--) break;
        pending.delete(link);

        if (!link.isConnected) continue;
        pending.add(link);
        reads.push(check(link, timeoutMs));
      }

      return Promise.allSettled(reads);
    },
  };

  return {
    resume: () => watch(main),
    show(element, html, phase) {
      element.innerHTML = html;

      if (phase === "error") {
        const link = element.querySelector("a[data-opener]");
        const posts = document.querySelector('#menu a[href^="/profile/"]');

        if (posts) link.href = posts.href;
        else link.remove();
        element.dataset.phase = phase;

        return;
      }

      delete element.dataset.phase;
      watch(element);
    },
  };
}

function post(publish, file, metadata, update) {
  const fields = new FormData();

  for (const [key, value] of Object.entries(metadata)) fields.set(key, value);
  fields.set("file", file);

  return publish(fields, update);
}

// Read cancellation prevents new sends, but an in-flight publish must still
// record acceptance and complete local cleanup even after disposal.
function runUpload(start, handlers, advance, signal) {
  return runEffects(start, handlers, ({ effect }, outcome, value) => {
    if (signal.aborted && ["verify", "read", "flush", "restore"].includes(effect))
      return { effect: "" };

    return outcome === "ok" ? advance(effect, value) : advance(`${effect}-error`, value.message);
  });
}

function draft(board, owner, publish, signal, status, receipt, limits) {
  const form = document.querySelector("#draft");
  const manual = form.closest("details");
  const fieldset = form.querySelector("fieldset");
  const message = document.querySelector("#manual [role=status]");
  const output = form.querySelector("output");
  const saveHint = form.querySelector("#draft-file small");
  const { file: input, title, tags, visibility } = form.elements;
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

    if (raw.length > limits.chipUnits) return;
    const focused = tags === document.activeElement;
    const html = board.plan("chips", raw, tokens.childElementCount - 1, focused);

    if (html === null) return;
    committed = raw;
    tags.value = "";
    tags.insertAdjacentHTML("beforebegin", html);

    if (focused) reveal(tags);
  }

  tokens.onclick = (event) => {
    const chip = event.target.closest("button");

    if (!chip) return;
    committed = board.plan("chips", committed, [...tokens.children].indexOf(chip));
    const neighbor = chip.nextElementSibling;
    chip.remove();

    if (neighbor !== tags) animate(neighbor, limits.settle);
    fieldIssue(tags);
    reveal(tags);
    void persist();
  };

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
  next.onclick = () => advance("new");
  let revision, file, savedFile;

  const clearPreview = () => releasePreview(form);
  signal.addEventListener("abort", clearPreview, { once: true });

  function preview(selected) {
    const plan = board.plan("draft-preview", selected?.type ?? "", selected?.size ?? "");

    if (plan.error) {
      input.value = "";
      fieldIssue(input, plan.error);

      return false;
    }

    clearPreview();
    file = selected;
    output.textContent = file?.name || "";
    form.querySelector(".file-button span").textContent = plan.label;

    if (plan.html && !signal.aborted) {
      output.parentElement.insertAdjacentHTML("beforebegin", plan.html);
      output.parentElement.previousElementSibling.src = URL.createObjectURL(file);
    }

    return true;
  }

  let pending = Promise.resolve();
  let latest;

  const metadata = () => ({
    title: title.value,
    tagsText: tagText(),
    visibility: visibility.value,
  });

  const nodes = { fieldset, reload, cleanup, form, next, message, hint: saveHint };

  const discard = form.querySelector("#discard");

  const focus = new Map([
    [cleanup, "message"],
    [message, "message"],
    [document.body, "body"],
    [discard, "discard"],
  ]);

  function advance(event, value = "") {
    const plan = board.plan(
      "draft-event",
      event,
      JSON.stringify(latest?.state) ?? "",
      Boolean(file),
      value,
      focus.get(document.activeElement) ?? "",
    );

    latest = plan;
    applyControls(nodes, plan.controls);

    if (plan.phase) message.dataset.phase = plan.phase;
    else if (plan.phase === "") delete message.dataset.phase;

    if (plan.state.failed) manual.open = true;

    if (plan.issue) fieldIssue(form.elements.namedItem(plan.issue.field), plan.issue.text);

    if (plan.html) receipt.show(message, plan.html, plan.phase);

    if (plan.focus === "receipt") reveal(message.querySelector("a"));
    else if (plan.focus) reveal(input, plan.focus === "file" ? "nearest" : "center");

    return plan;
  }

  async function restore() {
    const saved = await readDraft(board, owner);

    if (signal.aborted) return;
    savedFile = saved.file;

    if (saved.open) {
      manual.dataset.restored = "";
      manual.open = true;
    }

    revision = saved.revision;
    input.value = "";
    title.value = saved.metadata.title;
    tags.value = saved.metadata.tagsText;
    clearTokens();
    commitTokens();
    visibility.value = saved.metadata.visibility;
    preview(savedFile);

    const visit = performance.getEntriesByType("navigation")[0];

    if (
      manual.open &&
      visit?.type === "reload" &&
      visit.name === location.href &&
      !scrollY &&
      document.activeElement === document.body
    )
      reveal(manual.querySelector("summary"), "start");

    return saved.hint;
  }

  const confirm = ({ prompt }) => confirmAction(browser, prompt);

  function persist() {
    const data = metadata();
    const snapshot = file;
    advance("enqueue");
    pending = pending
      .then(async () => {
        if (latest.state.failed) return;
        revision = await writeDraft(board, owner, revision, data, snapshot, savedFile);
        savedFile = snapshot;
      })
      .catch((error) => advance("failed", error.message))
      .finally(() => advance("written"));

    return pending;
  }

  form.oninput = (event) => {
    if ([input, title, tags].includes(event.target)) fieldIssue(event.target);

    if (event.target === input && (!input.files[0] || !preview(input.files[0]))) return;
    void persist();
  };

  async function clear() {
    for (const control of [input, title, tags]) fieldIssue(control);
    form.reset();
    preview(null);
    await persist();
  }

  function run(event) {
    let snapshot;

    const effects = {
      confirmReload: confirm,
      confirmDiscard: confirm,
      restore,
      discarded: clear,
      flush: () => pending.then(() => ""),
      async read() {
        const current = await readDraft(board, owner);
        snapshot = current.file;

        return JSON.stringify({
          revision,
          stored: current.revision,
          saved: current.metadata,
          current: metadata(),
          filename: snapshot?.name ?? null,
        });
      },
      async publish({ fields }) {
        const update = transfer(board, message);
        reveal(message);

        return post(publish, snapshot, fields, update);
      },
      clear,
    };

    return runUpload(advance(event, status().allow), effects, advance, signal);
  }

  void run("loading");
  reload.onclick = () => run("reload");
  discard.onclick = () => run("discard");
  cleanup.onclick = () => run("retry");
  form.onsubmit = (event) => {
    event.preventDefault();
    event.stopPropagation();
    void run("submit");
  };

  return () => latest;
}

export function uploads(board, viewer, selection, publish, initial = [], scope = "blood") {
  const controller = new AbortController();
  const { signal } = controller;
  const main = document.querySelector("main");
  const limits = board.plan("batch-limits", selection.handoff);
  const receipt = receipts(board, viewer, main, signal);
  let writing = () => ({ busy: false, warn: false });
  const queue = document.querySelector("#queue");
  const items = queue.querySelector("#items");
  const count = queue.querySelector(".publish-bar [role=status]");
  const submit = queue.querySelector("#submit-queue");
  const bulk = queue.querySelector("fieldset");
  const pick = queue.querySelector("#pick");
  const { mode, id: receiptId, handoff } = selection;
  const entries = new Set();
  const jump = queue.querySelector("#jump-file");
  const fileList = jump.querySelector("select");
  fileList.onchange = () => {
    const card = items.children[fileList.selectedIndex - 1];
    const heading = card?.querySelector("h3");

    if (heading) heading.dataset.position = fileList.selectedOptions[0].dataset.position;
    reveal(heading || card?.querySelector("a"), "start");
    fileList.selectedIndex = 0;
  };

  const reduce = (operation, input) => board.plan(operation, JSON.stringify(input));
  let current = { state: limits.session };

  function status(event = "Inspect") {
    const { busy, warn } = writing();
    const input = { state: current.state, event, busy, warn, entries: entries.size };
    current = reduce("queue-session", input);

    return current;
  }

  // Reads may stop on disposal; publishing and local deletion still owe a
  // completion, even if the user has left this screen.
  function perform(event, step, handlers) {
    return runEffects(step(event), handlers, ({ effect, cancellable }, outcome, value) => {
      if (cancellable && signal.aborted) return { effect: "" };

      if (outcome === "error") return step({ Failure: { message: value?.message ?? "" } });

      return step({ [effect]: { value } });
    });
  }

  function plan(rows, bulk) {
    // Freeze every bounded chunk before the first POST. No native handles
    // cross the bridge and subsequent receipts don't replan the batch.
    const transfers = [];
    let totals, view;

    for (let offset = 0; offset < Math.max(1, rows.length); offset += limits.rows) {
      const chunk = rows.slice(offset, offset + limits.rows).map(({ state, select, title }) => ({
        state,
        choice: select?.value ?? "",
        invalid: title?.ariaInvalid === "true",
        title: title?.value.slice(0, limits.titleUnits).toWellFormed() ?? "",
      }));

      const session = current.state;
      const cards = items.childElementCount;
      const part = reduce("batch", { session, totals, cards, rows: chunk, bulk });
      ({ totals, view } = part);
      transfers.push(...part.transfers);

      for (const index of part.choices) rows[index].select.value = bulk;

      for (const index of part.frozen)
        rows[index].title.disabled = rows[index].select.disabled = true;

      for (const { index, text } of part.issues) {
        rows[index].error.textContent = text;
        rows[index].error.hidden = !text;
        rows[index].title.ariaInvalid = text ? "true" : null;
      }
    }

    return { transfers, view };
  }

  function refresh(audience) {
    if (current.sending) return;
    const { view } = plan([...entries], audience);

    for (const button of bulk.querySelectorAll("button"))
      button.ariaPressed = String(view.pressed === button.value);

    applyControls({ bulk, jump, submit, mixed: bulk.querySelector("legend span") }, view.controls);

    if (!jump.hidden && fileList.length !== items.childElementCount + 1) {
      const names = Array.from(items.children, (card) => card.ariaLabel);
      fileList.replaceChildren();

      for (let i = 0; i < names.length; i += limits.rows) {
        const options = board("jump-files", i, names.length, ...names.slice(i, i + limits.rows));
        fileList.insertAdjacentHTML("beforeend", options);
      }

      fileList.selectedIndex = 0;
    }

    if (count.textContent !== view.text) count.innerHTML = view.html;
  }

  // Only pointer samples survive removal, never a File or detached node.
  let previous = null;
  queue.onpointercancel = () => {
    previous = null;
  };

  const command = bindCommands({
    Remember({ hit }) {
      previous = hit;
    },
    Refocus({ selector }, { card }) {
      card.querySelector(selector).focus({ preventScroll: true });
    },
    Accept({ html, mark }, row) {
      if (mark) markAccepted(row.state.id);
      releasePreview(row.card);
      row.file = row.title = row.select = row.error = null;
      receipt.show(row.card, html);
    },
    Release({ feedback, animate: move }, { card }) {
      const survivor = card.nextElementSibling;
      releasePreview(card);
      card.remove();
      fileList.replaceChildren();
      queue.querySelector("[data-removed]").textContent = feedback;

      if (move) {
        animate(survivor, limits.settle);

        if (entries.size > 1) animate(count, limits.highlight);
      }
    },
    Restore({ message, frozen }, row) {
      disable(row.card, current.sending);

      if (frozen) row.title.disabled = row.select.disabled = true;
      const note = row.card.querySelector("[role=status]");
      note.dataset.phase = "error";
      note.textContent = message;
    },
    Retry({ html }, { card }) {
      card.querySelector("[data-retry]").hidden = false;
      receipt.show(card.querySelector("[role=status]"), html, "error");
    },
    Cleanup({ html }, row) {
      const node = row.card.querySelector(".upload-receipt");

      if (!node.querySelector("[data-cleanup]"))
        node.querySelector("a").insertAdjacentHTML("beforebegin", html);
      const retry = node.querySelector("[data-cleanup]");
      retry.disabled = false;
      retry.onclick = () => runRow(row, "Cleanup");
    },
    Cleaned({ selector }, { card }) {
      for (const node of card.querySelectorAll(selector)) node.remove();
      const message = card.querySelector("[data-cleaned]");

      if (message) message.hidden = false;
    },
    Lock({ disabled }, { card }) {
      disable(card, disabled);
    },
  });

  function runRow(row, event, update) {
    const { card, name } = row;
    const { id } = row.active;
    const focused = card.contains(document.activeElement);
    const neighbor = card.nextElementSibling || card.previousElementSibling;

    function step(action) {
      const input = { state: row.state, event: action, name, sending: current.sending };
      const plan = reduce("queue-event", input);
      ({ state: row.state, active: row.active } = plan);

      for (const change of plan.commands) command(change, row);

      if (plan.done) entries.delete(row);

      if (plan.refresh) refresh();

      if (plan.focus && focused && document.activeElement === document.body) {
        const target = card.isConnected ? card : neighbor;
        reveal(target?.querySelector(plan.focus) || main.querySelector(limits.fallback));
      }

      return plan;
    }

    return perform(event, step, {
      verify: () => stillPending(board, id, mode, receiptId),
      publish: ({ state }) => post(publish, row.file, state.stage.Publishing.fields, update),
      forget: () => forgetShare(id),
    });
  }

  items.oninput = () => refresh();

  function add(file, id = "", name = file.name) {
    const { html, state, active } = board.plan(
      "queue-item",
      name,
      file?.type ?? "",
      file?.size ?? "unavailable",
      crypto.randomUUID(),
      id,
    );

    items.insertAdjacentHTML("beforeend", html);
    const card = items.lastElementChild;
    const media = card.querySelector("img,video");

    const row = {
      file,
      state,
      active,
      card,
      select: card.querySelector("select"),
      title: card.querySelector("input"),
      error: card.querySelector("[data-title-error]"),
      name,
    };

    entries.add(row);

    if (media) media.src = URL.createObjectURL(file);

    card.querySelector("button").onclick = (event) => {
      const { pointerType: pointer, clientX: x, clientY: y, timeStamp: at } = event;
      const hit = { pointer, x, y, at, submission: state.submission };

      return runRow(row, { Remove: { hit, previous } });
    };

    card.querySelector("[data-retry]").onclick = () => {
      const retry = { submission: state.submission, invalid: row.error?.hidden === false };

      return send({ Retry: retry }, row.title);
    };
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

    if (button) refresh(button.value);
  };

  async function send(event, title) {
    const decision = status(event);

    if (decision.focusTitle) return reveal(title);

    if (!decision.start) return;
    const source = document.activeElement.closest("#items article");
    const track = queue.contains(document.activeElement);

    const progress = source?.querySelector("[role=status]") || count;

    if (track && !source) count.focus({ preventScroll: true });

    const controls = main.querySelectorAll(limits.lock);

    for (const control of controls) control.disabled = true;

    try {
      const rows = [...entries];

      const { transfers, view } = plan(rows);
      queue.dataset.sending = view.sending;

      for (const [position, { index, fields }] of transfers.entries()) {
        if (signal.aborted) break;
        const row = rows[index];
        const note = row.card.querySelector("[role=status]");
        const update = transfer(board, note, count, position, transfers.length);

        if (track && progress === note) note.focus({ preventScroll: true });
        await runRow(row, { Send: { fields } }, update);
      }
    } finally {
      status("Finish");
      delete queue.dataset.sending;

      for (const control of controls) control.disabled = false;

      const focused = track && document.activeElement === progress;
      refresh();

      if (focused) {
        const failed = limits.focusError;
        reveal(
          source?.querySelector(`${failed}, a`) ||
            items.querySelector(failed) ||
            items.querySelector("a"),
        );
      }
    }
  }

  submit.onclick = () => send("Submit");

  window.addEventListener(
    "beforeunload",
    (event) => {
      if (status().warn) event.preventDefault();
    },
    { signal },
  );
  applyControls(
    {
      pick,
      link: main.querySelector("#manual-link"),
      heading: main.querySelector("h1"),
      manual: main.querySelector("#manual"),
    },
    limits.controls,
  );

  if (!handoff) {
    pick.querySelector("input").onchange = (event) => {
      addFiles(event.target.files);
      event.target.value = "";
    };

    addFiles(initial);
    writing = draft(board, `${scope}:${viewer}`, publish, signal, status, receipt, limits);
  }

  let generation = 0;
  const shareError = main.querySelector("#share-error");
  const cleanupError = main.querySelector("#share-cleanup");
  shareError.querySelector("button").onclick = cleanupError.querySelector("button").onclick = () =>
    resume();

  function updateLink(link) {
    const url = new URL(location.href);
    const incoming = new URL(link.href).searchParams;

    for (const key of ["share", "shared"]) {
      url.searchParams.delete(key);

      if (incoming.has(key)) url.searchParams.set(key, incoming.get(key));
    }

    link.href = url.href;
  }

  const pending = main.querySelector("#pending");

  function resume(files = []) {
    receipt.resume();

    if (handoff) updateLink(main.querySelector("#manual-link"));
    queue.querySelector("[data-removed]").textContent = "";

    if (files.length) addFiles(files);
    const version = ++generation;
    const rows = [...entries];
    let snapshot;

    function step(event) {
      if (!queue.isConnected || version !== generation) return { effect: "" };
      const plan = status(event);
      queue.inert = plan.inert;
      shareError.hidden = !plan.readFailed;
      cleanupError.hidden = !plan.cleanupFailed;

      if (plan.readFailed) pending.hidden = true;

      if (plan.merge === "Phone") {
        for (const index of snapshot.plan.remove) void runRow(rows[index], "Absent");

        for (const { file, id, name } of snapshot.received) add(file, id, name);
        refresh();
      }

      if (plan.merge === "Manual") {
        pending.replaceChildren(pending.querySelector("h2"));
        pending.hidden = !snapshot.plan.pending;
        pending.insertAdjacentHTML("beforeend", snapshot.plan.pending);

        for (const link of pending.querySelectorAll("a")) updateLink(link);
      }

      return plan;
    }

    return perform("Resume", step, {
      async read() {
        const active = rows.map((row) => row.active);
        snapshot = await pendingShares(board, mode, receiptId, active);

        return snapshot.plan.cleanup.length;
      },
      async clean() {
        const results = await Promise.allSettled(snapshot.plan.cleanup.map(forgetShare));

        return results.some((result) => result.status === "rejected");
      },
    });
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

      for (const row of entries) releasePreview(row.card);
      entries.clear();
    },
  };
}
