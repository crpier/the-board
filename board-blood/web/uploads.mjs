import { applyControls, focusTarget, subscribe } from "../platform/dom.mjs";
import { bindCommands, delay, runEffects } from "../platform/effects.mjs";
import { InvalidMessage } from "./bridge.mjs";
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
function transfer(board, note, summary, position, total) {
  note.dataset.phase = "sending";

  function update(percent) {
    const view = board.message("transfer-view", { percent, position, total });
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
  let poll, links;

  function advance(previous, outcome) {
    const queue = pending.values();
    const length = Math.min(previous?.take ?? 0, pending.size);
    links = Array.from({ length }, () => queue.next().value);

    const observation = {
      previous: previous?.effect,
      ok: outcome === "ok",
      pending: pending.size > 0,
      connected: main.isConnected,
      hidden: document.hidden,
      front: links.map((link) => (link.isConnected ? link.dataset.uploadProgress : null)),
    };

    poll = board.message("receipt-poll", observation);

    return poll;
  }

  function watch(root) {
    for (const link of root.querySelectorAll("[data-upload-progress]")) pending.add(link);

    if (!poll?.effect) void runEffects(advance(), effects, advance, signal);
  }

  async function check({ index, id, timeoutMs }) {
    const link = links[index];
    pending.add(link);

    const response = await fetch(`/api/progress?${new URLSearchParams({ id })}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      cache: "no-store",
    });

    if (!response.ok) return;
    const update = board.message("upload-progress", { viewer, id, raw: await response.text() });

    if (!update || signal.aborted || !link.isConnected) return;
    const { status, label, path, failed } = update;
    const state = link.parentElement.querySelector("[data-upload-state]");

    if (state) {
      state.textContent = status;
      state.toggleAttribute("data-failed", failed);
    }

    link.href = path;
    link.textContent = label;

    link.toggleAttribute("data-upload-progress", update.watchOnResume);
    pending.delete(link);
  }

  const effects = {
    wait: ({ ms }) => delay(ms, signal),
    batch({ reads }) {
      for (const link of links) pending.delete(link);

      return Promise.allSettled(reads.map(check));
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

// The queue holds only native snapshots. Blood starts each write against the
// last committed revision, and releases submit or cleanup when it drains.
function draft(board, owner, publish, signal, status, receipt, { bindings, settle }) {
  const nodes = {};
  const focus = new Map([[document.body, "body"]]);

  for (const { target, selector, click, origin } of bindings.nodes) {
    const node = document.querySelector(selector);
    nodes[target] = node;

    if (click) node.onclick = () => run(click);

    if (origin) focus.set(node, origin);
  }

  const { manual, form, message, tokens, output, picker, title, tags, visibility } = nodes;
  const writes = [];
  let file, savedFile, latest;
  let committed = "";
  signal.addEventListener("abort", () => releasePreview(form), { once: true });

  const editor = () => ({
    title: title.value,
    committed,
    tags: tags.value,
    visibility: visibility.value,
    count: tokens.childElementCount - 1,
    focused: tags === document.activeElement,
  });

  function clearTokens({ selector = bindings.chip }) {
    committed = "";

    for (const chip of tokens.querySelectorAll(selector)) chip.remove();
  }

  const command = bindCommands({
    Save: ({ data }) => writes.push({ data, file }),
    DropWrites: ({ count }) => writes.splice(0, count),
    ClearTokens: clearTokens,
    Phase({ phase }) {
      if (phase) message.dataset.phase = phase;
      else delete message.dataset.phase;
    },
    Focus: ({ selector, block }) => reveal(manual.querySelector(selector), block),
    Receipt: ({ html, phase }) => receipt.show(message, html, phase),
    Open({ restored }) {
      if (restored) manual.dataset.restored = "";
      manual.open = true;
    },
    Preview({ view, source }, picked) {
      releasePreview(form);
      file = { picked, saved: savedFile, empty: undefined }[source];
      output.textContent = file?.name || "";
      picker.textContent = view.label;

      if (view.html && !signal.aborted) {
        output.parentElement.insertAdjacentHTML("beforebegin", view.html);
        output.parentElement.previousElementSibling.src = URL.createObjectURL(file);
      }
    },
    Commit({ text, html }) {
      committed = text;
      tags.insertAdjacentHTML("beforebegin", html);
    },
    Remove({ text, index, animate: move }) {
      committed = text;
      tokens.children[index].remove();

      if (move) animate(tokens.children[index], settle);
    },
  });

  function advance(event, selected) {
    const focusOrigin = focus.get(document.activeElement);

    const observation = {
      event,
      state: latest?.state,
      focus: focusOrigin,
      detached: signal.aborted,
    };

    let plan;

    try {
      plan = board.message("draft-event", observation);
    } catch (error) {
      // An oversized paste can exceed the bridge limit before storage runs.
      if (
        event === "Invalid" ||
        (error.message !== "Blood input too large" &&
          !(error instanceof InvalidMessage) &&
          !(error instanceof SyntaxError))
      )
        throw error;

      return advance("Invalid");
    }

    latest = plan;
    applyControls(nodes, plan.controls);

    for (const change of plan.commands) command(change, selected);

    return plan;
  }

  async function confirm({ prompt, effect }) {
    return { Confirmed: { effect, yes: await confirmAction(browser, prompt) } };
  }

  function run(event, selected) {
    const start = advance(event, selected);

    if (!start.effect) return start;
    let snapshot;

    const effects = {
      confirmReload: confirm,
      confirmDiscard: confirm,
      clear() {
        form.reset();

        return { Reset: { editor: editor() } };
      },
      async write({ state }) {
        const { data, file } = writes.shift();
        const revision = await writeDraft(board, owner, state.revision, data, file, savedFile);
        savedFile = file;

        return { Written: { revision } };
      },
      async restore() {
        const saved = await readDraft(board, owner);

        if (signal.aborted) return;
        savedFile = saved.file;
        const nav = performance.getEntriesByType("navigation")[0];

        const visit = {
          open: manual.open,
          reload: nav?.type === "reload",
          same: nav?.name === location.href,
          top: !scrollY,
          focused: tags === document.activeElement,
        };

        return { Restored: { saved: { ...saved, file: savedFile?.type }, visit } };
      },
      async read() {
        const current = await readDraft(board, owner);
        snapshot = current.file;
        const { revision: stored, metadata: saved } = current;

        return { Read: { check: { stored, saved, current: editor(), filename: snapshot?.name } } };
      },
      async publish({ fields }) {
        const update = transfer(board, message);
        reveal(message);

        return { Published: { raw: await post(publish, snapshot, fields, update) } };
      },
    };

    // Disposing the mount may cancel a read, never publication or cleanup.
    void runEffects(start, effects, ({ effect, cancelable }, outcome, result) => {
      if (cancelable && signal.aborted) return { effect: null };

      return advance(outcome === "ok" ? result : { Fault: { effect, text: result.message } });
    });

    return start;
  }

  subscribe(nodes, bindings.events, {
    Reset: clearTokens,
    Edit({ target, isComposing }) {
      const picked = target.files?.[0];
      const selected = picked && { type: picked.type, size: picked.size };
      const composing = Boolean(isComposing);
      run({ Input: { editor: editor(), field: target.name, composing, selected } }, picked);
    },
    Commit(event) {
      if (
        event.key === bindings.commitKey &&
        run({ Enter: { editor: editor(), composing: event.isComposing } }).prevent
      )
        event.preventDefault();
    },
    Remove({ target }) {
      const chip = target.closest(bindings.chip);

      if (chip) run({ Remove: { editor: editor(), index: [...tokens.children].indexOf(chip) } });
    },
    Submit: () => run({ Submit: { allow: status().allow, file: Boolean(file) } }),
  });
  run(bindings.initial);

  return () => latest;
}

export function uploads(board, viewer, selection, publish, initial = [], scope = "blood") {
  const controller = new AbortController();
  const { signal } = controller;
  const main = document.querySelector("main");
  const limits = board.message("batch-limits", { handoff: selection.handoff });
  const receipt = receipts(board, viewer, main, signal);
  let writing = () => ({ busy: false, warn: false });

  function handles(root, bindings) {
    const nodes = {};

    for (const { target, selector } of bindings) nodes[target] = root.querySelector(selector);

    return nodes;
  }

  const nodes = handles(main, limits.nodes);
  nodes.window = window;
  const { queue, items, count, pending, fileList, pick, submit } = nodes;
  const { mode, id: receiptId, handoff } = selection;
  const entries = new Set();
  let previous = null;

  function jump() {
    const card = items.children[fileList.selectedIndex - 1];
    const heading = card?.querySelector("h3");

    if (heading) heading.dataset.position = fileList.selectedOptions[0].dataset.position;
    reveal(heading || card?.querySelector("a"), "start");
    fileList.selectedIndex = 0;
  }

  let current = { state: limits.session };

  function status(event = "Inspect", context) {
    const { busy, warn } = writing();
    const focus = context?.focus;
    const input = { state: current.state, event, busy, warn, entries: entries.size, focus };
    const plan = board.message("queue-session", input);

    current = plan;
    applyControls(nodes, plan.controls);

    for (const change of plan.commands) command(change, context);

    return plan;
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
      const chunk = rows
        .slice(offset, offset + limits.rows)
        .map(({ state, editor: { select, title } }) => ({
          state,
          choice: select?.value ?? "",
          invalid: title?.ariaInvalid === "true",
          title: title?.value.slice(0, limits.titleUnits).toWellFormed() ?? "",
        }));

      const session = current.state;
      const cards = items.childElementCount;
      const options = fileList.length;
      const part = board.message("batch", { session, totals, cards, rows: chunk, bulk, options });
      ({ totals, view } = part);
      transfers.push(...part.transfers);

      for (const { index, controls } of part.patches) applyControls(rows[index].editor, controls);
    }

    return { transfers, view };
  }

  function refresh(audience) {
    if (current.sending) return;
    const { view } = plan([...entries], audience);

    applyControls(nodes, view.controls);

    if (view.rebuild) {
      const names = Array.from(items.children, (card) => card.ariaLabel);
      fileList.replaceChildren();

      for (let i = 0; i < names.length; i += limits.rows) {
        const options = board.message("jump-files", {
          offset: i,
          total: names.length,
          names: names.slice(i, i + limits.rows),
        });

        fileList.insertAdjacentHTML("beforeend", options);
      }

      fileList.selectedIndex = 0;
    }

    if (count.textContent !== view.text) count.innerHTML = view.html;
  }

  const command = bindCommands({
    Watch({ manualLink }) {
      receipt.resume();

      if (manualLink) updateLink(nodes.link);
    },
    Phone(_, { rows, snapshot }) {
      for (const index of snapshot.plan.remove) void runRow(rows[index], "Absent");

      for (const { file, id, name } of snapshot.received) add(file, id, name);
    },
    Manual(_, { snapshot }) {
      pending.replaceChildren(pending.querySelector("h2"));
      pending.hidden = !snapshot.plan.pending;
      pending.insertAdjacentHTML("beforeend", snapshot.plan.pending);

      for (const link of pending.querySelectorAll("a")) updateLink(link);
    },
    Refresh: () => refresh(),
    Retire: (_, row) => entries.delete(row),
    FocusTitle: (_, { title }) => reveal(title),
    Unlock(_, { controls }) {
      delete queue.dataset.sending;

      for (const control of controls) control.disabled = false;
    },
    Reveal({ selectors }, { cards }) {
      for (const selector of selectors) {
        for (const card of cards) {
          const target = card.querySelector(selector);

          if (target?.isConnected) return reveal(target);
        }
      }
    },
    Remember({ hit }) {
      previous = hit;
    },
    Accept({ html, mark }, row) {
      if (mark) markAccepted(row.state.id);
      releasePreview(row.card);
      row.file = null;
      row.editor = {};
      receipt.show(row.card, html);
    },
    Release({ feedback, animate: move }, { card }) {
      const survivor = card.nextElementSibling;
      releasePreview(card);
      card.remove();
      fileList.replaceChildren();
      nodes.removed.textContent = feedback;

      if (move) {
        animate(survivor, limits.settle);

        if (entries.size > 1) animate(count, limits.highlight);
      }
    },
    Restore({ message }, { editor: { note } }) {
      note.dataset.phase = "error";
      note.textContent = message;
    },
    Retry({ html }, { editor: { note } }) {
      receipt.show(note, html, "error");
    },
    Cleanup({ html }, row) {
      const node = row.card.querySelector(".upload-receipt");

      node.querySelector("a").insertAdjacentHTML("beforebegin", html);
      node.querySelector("[data-cleanup]").onclick = () => runRow(row, "Cleanup");
    },
    Cleaned({ selector }, { card }) {
      for (const node of card.querySelectorAll(selector)) node.remove();
      card.querySelector("[data-cleaned]").hidden = false;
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
      const plan = board.message("queue-event", input);
      ({ state: row.state, active: row.active } = plan);

      for (const change of plan.commands) command(change, row);
      applyControls(row.editor, plan.controls);

      if (plan.focus && focused && document.activeElement === document.body) {
        const target = card.isConnected ? card : neighbor;
        reveal(target?.querySelector(plan.focus) || main.querySelector(limits.fallback));
      }

      return plan;
    }

    return perform(event, step, {
      verify: () => stillPending(board, id, mode, receiptId),
      publish: ({ state }) => post(publish, row.file, state.stage.Publishing.fields, update),
      forget: () => forgetShare(board, id),
    });
  }

  function add(file, id = "", name = file.name) {
    const { html, state, active } = board.message("queue-item", {
      name,
      file: file ? { type: file.type, size: file.size } : null,
      uuid: crypto.randomUUID(),
      id,
    });

    items.insertAdjacentHTML("beforeend", html);
    const card = items.lastElementChild;
    const editor = handles(card, limits.editor);
    const row = { file, state, active, card, editor, name };
    const { media, remove, retry } = editor;
    entries.add(row);

    if (media) media.src = URL.createObjectURL(file);

    remove.onclick = (event) => {
      const { pointerType: pointer, clientX: x, clientY: y, timeStamp: at } = event;
      const hit = { pointer, x, y, at, submission: state.submission };

      return runRow(row, { Remove: { hit, previous } });
    };

    retry.onclick = () => {
      const invalid = editor.error?.hidden === false;

      return send({ Retry: { submission: state.submission, invalid } }, editor.title);
    };
  }

  function addFiles(files) {
    const start = items.childElementCount;

    for (const file of files) add(file);
    refresh();

    if (files.length && pick.contains(document.activeElement))
      reveal(items.children[start]?.querySelector("h3"));
  }

  async function send(event, title) {
    const source = document.activeElement.closest("#items article");
    const focus = { card: Boolean(source), inside: queue.contains(document.activeElement) };
    const context = { focus, title, cards: [] };
    const { lock } = status(event, context);

    if (!lock) return;
    const progress = source || count;
    context.controls = main.querySelectorAll(lock);

    for (const control of context.controls) control.disabled = true;

    try {
      const rows = [...entries];

      const { transfers, view } = plan(rows);
      queue.dataset.sending = view.sending;

      for (const { position, index, fields } of transfers) {
        if (signal.aborted) break;
        const row = rows[index];
        const { note } = row.editor;
        const update = transfer(board, note, count, position, transfers.length);

        context.cards.push(row.card);

        if (progress === row.card) progress.focus({ preventScroll: true });
        await runRow(row, { Send: { fields } }, update);
      }
    } finally {
      const restore = document.activeElement === progress;
      status({ Finish: { restore } }, context);
    }
  }

  submit.onclick = () => send("Submit");
  applyControls(nodes, limits.controls);
  subscribe(
    nodes,
    limits.subscriptions,
    {
      Warn(event) {
        if (status().warn) event.preventDefault();
      },
      CancelTap() {
        previous = null;
      },
      Review: () => refresh(),
      Public: () => refresh("public"),
      SignedIn: () => refresh("hidden"),
      Jump: jump,
      Pick({ target }) {
        addFiles(target.files);
        target.value = "";
      },
      Resume: () => resume(),
    },
    signal,
  );

  if (!handoff) {
    addFiles(initial);
    writing = draft(board, `${scope}:${viewer}`, publish, signal, status, receipt, limits);
  }

  let generation = 0;

  function updateLink(link) {
    const url = new URL(location.href);
    const incoming = new URL(link.href).searchParams;

    for (const key of limits.shareKeys) {
      url.searchParams.delete(key);

      if (incoming.has(key)) url.searchParams.set(key, incoming.get(key));
    }

    link.href = url.href;
  }

  function resume(files = []) {
    if (files.length) addFiles(files);
    const version = ++generation;
    const context = { rows: [...entries] };

    function step(event) {
      if (!queue.isConnected || version !== generation) return { effect: "" };

      return status(event, context);
    }

    return perform("Resume", step, {
      async read() {
        const active = context.rows.map((row) => row.active);
        context.snapshot = await pendingShares(board, mode, receiptId, active);

        return context.snapshot.plan.cleanup.length;
      },
      async clean() {
        const results = await Promise.allSettled(
          context.snapshot.plan.cleanup.map((id) => forgetShare(board, id)),
        );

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
