import { caretSnapshot, insertAtCaret, subscribe } from "../platform/dom.mjs";
import { bindCommands, jsonReader, readScope } from "../platform/effects.mjs";
import { listboxKeys } from "../platform/keyboard.mjs";
import { mountIsland } from "./islands.mjs";

const endpoints = { authors: "/api/authors", tags: "/api/tags" };

export function attachSuggestions(app, board) {
  const input = app.querySelector('nav [role="combobox"]');
  const list = app.querySelector("#suggestions");
  const note = app.querySelector("#search-note");
  const { form } = input;
  const done = form.querySelector(".search-done");
  const viewport = window.visualViewport;
  const invalid = app.querySelector("[data-search-error]");
  const bindings = board.plan("search-bindings", invalid?.dataset.searchError ?? "");
  let state = bindings.state;
  const request = readScope();
  let island;
  let snapshot;

  for (const remove of app.querySelectorAll("[data-unfiltered]")) {
    remove.search = new URLSearchParams({ q: remove.dataset.unfiltered });
  }

  function validate(error) {
    input.setCustomValidity(error);
    input.ariaInvalid = error ? "true" : null;
  }

  if (bindings.error) validate(bindings.error);

  const keys = listboxKeys(input, list, {
    decide: (key) => board.plan("combobox-key", JSON.stringify(key), list.hidden, note.textContent),
    close: update,
    refresh: edit,
    onSelect() {
      delete list.dataset.pointer;
    },
  });

  function edges() {
    list.toggleAttribute("data-above", list.scrollTop > 1);
    list.toggleAttribute("data-below", list.scrollTop + list.clientHeight < list.scrollHeight - 1);
  }

  // A soft keyboard can cover part of the layout viewport.
  function fitList() {
    if (!viewport) return;
    const bottom = viewport.offsetTop + viewport.height;
    list.style.setProperty("--available", `${bottom - input.getBoundingClientRect().bottom}px`);
    edges();
  }

  const command = bindCommands({
    Get: jsonReader(endpoints, request, {
      current: () => snapshot.current(),
      select: ({ rows }) => board.plan("suggest", ...snapshot.parts, JSON.stringify(rows)),
      reply: (value, id) => island.update(value, id),
    }),
    Accept(option) {
      void update();
      state.cursor = insertAtCaret(input, option);

      if (option.more) edit();
    },
    Notice({ message }) {
      note.textContent = note.dataset[message];
    },
    Display({ group, expanded }) {
      note.textContent = "";
      list.dataset.group = group;
      list.scrollTop = 0;
      list.hidden = !expanded;
      input.ariaExpanded = String(expanded);

      if (expanded) {
        fitList();
        viewport?.addEventListener("resize", fitList, { signal: request.signal });
      }
    },
  });

  // Dismissals also retire active reads, but never start a cold mount.
  async function update(plan = "Dismiss", caret) {
    request.abort();
    note.textContent = "";
    delete list.dataset.pointer;
    keys.reset();

    if (plan === "Dismiss") return island?.update(plan);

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

  function edit(event = { type: "input" }) {
    const source = event.relatedTarget?.dataset;
    const caret = caretSnapshot(input);

    const editor = {
      event: event.type,
      detail: event.detail,
      start: input.selectionStart,
      end: input.selectionEnd,
      state,
      composing: keys.composing,
      focused: document.activeElement === input,
      valid: input.validity.valid,
      unchanged: input.value === input.defaultValue,
      prefix: source?.prefix?.length,
      filter: source?.filter?.length,
    };

    const next = board.plan("suggestion-flow", JSON.stringify(editor), ...caret.parts);
    state = next.state;

    if (next.plan) void update(next.plan, caret);

    if (next.prevent) event.preventDefault();

    if (next.error != null) {
      validate(next.error);
      note.textContent = next.error;
    }

    if (next.feedback) note.textContent = input.validationMessage;

    if (next.focus === "All") input.select();

    if (next.focus?.Range) input.setSelectionRange(next.focus.Range.start, next.focus.Range.end);

    if (next.focus?.Finish) {
      done.blur();

      if (next.focus.Finish.menu) app.querySelector('nav [popovertarget="menu"]')?.focus();
    }
  }

  const dispose = subscribe({ app, input, list, done, form }, bindings.events, {
    edit,
    keydown: keys.keydown,
    edges,
    clip: () => input.toggleAttribute("data-clipped", input.scrollLeft > 1),
    retain(event) {
      if (event.target.closest(bindings.retain)) event.preventDefault();
    },
    pointer(event) {
      if (event.pointerType === "mouse") list.dataset.pointer = "";
    },
  });

  return () => {
    dispose();
    void update();
    island?.close();
    island = undefined;
  };
}
