import { applyControls, caretSnapshot, insertAtCaret, subscribe } from "../platform/dom.mjs";
import { bindCommands, jsonReader, readScope } from "../platform/effects.mjs";
import { listboxKeys } from "../platform/keyboard.mjs";
import { mountIsland } from "./islands.mjs";

const endpoints = { authors: "/api/authors", tags: "/api/tags" };

export function attachSuggestions(app, board) {
  const nodes = Object.fromEntries(
    Array.from(app.querySelectorAll("nav [data-search]"), (node) => [node.dataset.search, node]),
  );

  nodes.app = app;
  const { input, list, note } = nodes;
  const viewport = window.visualViewport;
  const invalid = app.querySelector("[data-search-error]");
  const bindings = board.plan("search-bindings", invalid?.dataset.searchError ?? "");
  const { scrollTolerance } = bindings;
  let state = bindings.state;
  const request = readScope();
  let island;
  let snapshot;

  const keys = listboxKeys(input, list, {
    decide: (key) => board.plan("combobox-key", JSON.stringify(key), list.hidden, note.textContent),
    close: replace,
    refresh: edit,
    onSelect() {
      delete list.dataset.pointer;
    },
  });

  function edges() {
    const { scrollTop, scrollHeight, clientHeight } = list;
    list.toggleAttribute("data-above", scrollTop > scrollTolerance);
    list.toggleAttribute("data-below", scrollTop + clientHeight < scrollHeight - scrollTolerance);
  }

  function fit() {
    const { offsetTop, height } = viewport;
    const { bottom } = input.getBoundingClientRect();
    list.style.setProperty(
      "--available",
      board("search-space", JSON.stringify({ offsetTop, height, bottom })),
    );
    edges();
  }

  async function replace({ plan } = {}, caret) {
    request.abort();
    note.textContent = "";
    delete list.dataset.pointer;
    keys.reset();

    if (!plan) return island?.update(bindings.dismiss);

    snapshot = caret;
    const signal = request.start();

    if (!island) {
      try {
        const mounted = await mountIsland("suggestions", list, signal, { onCommand: command });

        if (signal.aborted || !caret.current()) return mounted.close();
        island = mounted;
      } catch {
        if (!signal.aborted && caret.current()) note.textContent = note.dataset.failed;

        return;
      }
    }

    island.update(plan);
  }

  const command = bindCommands({
    Get: jsonReader(endpoints, request, {
      current: () => snapshot.current(),
      select: ({ rows }) => board.plan("suggest", ...snapshot.parts, JSON.stringify(rows)),
      reply: (value, id) => island.update(value, id),
    }),
    Accept(option) {
      state.cursor = insertAtCaret(input, option);
    },
    Refresh: edit,
    Controls: ({ changes }) => applyControls(nodes, changes),
    Notice: ({ message }) => {
      note.textContent = note.dataset[message];
    },
    Display({ group, changes }) {
      list.dataset.group = group;
      applyControls(nodes, changes);
    },
    Fit({ events }) {
      if (!viewport) return;
      fit();
      subscribe({ viewport }, events, { fit }, request.signal);
    },
    Select: ({ start, end }) => input.setSelectionRange(start, end),
    Start: replace,
    Dismiss: replace,
  });

  function edit(event = {}) {
    const source = event.relatedTarget?.dataset;
    const caret = caretSnapshot(input);

    const editor = {
      event: event.type,
      detail: event.detail,
      start: input.selectionStart,
      end: input.selectionEnd,
      units: input.value.length,
      state,
      composing: keys.composing,
      focused: document.activeElement === input,
      valid: input.validity.valid,
      message: input.validationMessage,
      unchanged: input.value === input.defaultValue,
      prefix: source?.prefix?.length,
      filter: source?.filter?.length,
    };

    const next = board.plan("suggestion-flow", JSON.stringify(editor), ...caret.parts);
    state = next.state;

    if (next.prevent) event.preventDefault();

    for (const step of next.commands) command(step, caret);
  }

  for (const step of bindings.initial) command(step);

  // A native search may already be in progress when the feed becomes interactive.
  if (document.activeElement === input && input.value !== input.defaultValue) edit();

  const dispose = subscribe(nodes, bindings.events, {
    edit,
    keydown: keys.keydown,
    edges,
    clip: () => input.toggleAttribute("data-clipped", input.scrollLeft > scrollTolerance),
    retain(event) {
      if (event.target.closest(bindings.retain)) event.preventDefault();
    },
    pointer(event) {
      if (event.pointerType === "mouse") list.dataset.pointer = "";
    },
  });

  return () => {
    dispose();
    void replace();
    island?.close();
    island = undefined;
  };
}
