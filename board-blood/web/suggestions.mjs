import { caretSnapshot, insertAtCaret } from "../platform/dom.mjs";
import { bindCommands, jsonReader, readScope } from "../platform/effects.mjs";
import { listboxKeys } from "../platform/keyboard.mjs";
import { mountIsland } from "./islands.mjs";

const endpoints = { authors: "/api/authors", tags: "/api/tags" };

export function attachSuggestions(app, board) {
  const input = app.querySelector('nav [role="combobox"]');
  const list = app.querySelector("#suggestions");
  const note = app.querySelector("#search-note");
  const viewport = window.visualViewport;

  for (const remove of app.querySelectorAll("[data-unfiltered]")) {
    remove.search = new URLSearchParams({ q: remove.dataset.unfiltered });
  }

  // Keep the mobile editor open on both correction and completion taps.
  const retain = (event) => event.preventDefault();

  for (const link of app.querySelectorAll("[data-search-error] .search-formats a"))
    link.onmousedown = retain;
  const invalid = app.querySelector("[data-search-error]");

  if (invalid) {
    input.setCustomValidity(invalid.dataset.searchError);
    input.ariaInvalid = "true";
    input.addEventListener("focus", () => input.select(), { once: true });
  }

  const keys = listboxKeys(input, list, {
    decide: (snapshot) =>
      board.plan("combobox-key", JSON.stringify(snapshot), list.hidden && !note.textContent),
    close,
    refresh: edit,
    onSelect() {
      delete list.dataset.pointer;
    },
  });

  let island;
  let snapshot;
  const request = readScope();
  let cursor;

  function showEdges() {
    list.toggleAttribute("data-above", list.scrollTop > 1);
    list.toggleAttribute("data-below", list.scrollTop + list.clientHeight < list.scrollHeight - 1);
  }

  list.onscroll = showEdges;
  input.onscroll = () => input.toggleAttribute("data-clipped", input.scrollLeft > 1);

  // A soft keyboard can cover part of the layout viewport.
  function fitList() {
    if (!viewport) return;
    const bottom = viewport.offsetTop + viewport.height;
    list.style.setProperty("--available", `${bottom - input.getBoundingClientRect().bottom}px`);
    showEdges();
  }

  function reset() {
    request.abort();
    note.textContent = "";
    delete list.dataset.pointer;
    keys.reset();
  }

  function close() {
    reset();
    island?.update([]);
  }

  list.onmousedown = (event) => {
    if (event.target.closest('[role="option"]')) retain(event);
  };

  const command = bindCommands({
    Get: jsonReader(endpoints, request, {
      current: () => snapshot.current(),
      select: ({ rows }) => board.plan("suggest", ...snapshot.parts, JSON.stringify(rows)),
      reply: (value, id) => island.update(value, id),
    }),
    Accept(option) {
      close();
      cursor = insertAtCaret(input, option);

      if (option.more) edit();
    },
    Notice({ message }) {
      note.textContent = note.dataset[message];
    },
    Display({ group }) {
      note.textContent = "";
      list.dataset.group = group;
      list.scrollTop = 0;
      list.hidden = !list.childElementCount;
      input.ariaExpanded = String(!list.hidden);

      if (!list.hidden) {
        fitList();
        viewport?.addEventListener("resize", fitList, { signal: request.signal });
      }
    },
  });

  async function lookup() {
    reset();
    snapshot = caretSnapshot(input);
    const plan = board.plan("suggest", ...snapshot.parts);

    if (!island && plan.length === 0) return;
    const signal = request.start();

    if (!island) {
      try {
        const mounted = await mountIsland("suggestions", list, signal, {
          onCommand: command,
        });

        if (signal.aborted || !snapshot.current()) return mounted.close();
        island = mounted;
      } catch {
        if (!signal.aborted && snapshot.current()) note.textContent = note.dataset.failed;

        return;
      }
    }

    island.update(plan);
  }

  // A parked pointer must not highlight a newly inserted or recycled row.
  list.onpointermove = (event) => {
    if (event.pointerType === "mouse") list.dataset.pointer = "";
  };

  function edit(event = { type: "input" }) {
    const source = event.relatedTarget?.dataset;

    const editor = {
      event: event.type,
      start: input.selectionStart,
      end: input.selectionEnd,
      cursor,
      composing: keys.composing,
      focused: document.activeElement === input,
      valid: input.validity.valid,
      unchanged: input.value === input.defaultValue,
      prefix: source?.prefix?.length,
      filter: source?.filter?.length,
    };

    const plan = board.plan("suggestion-flow", JSON.stringify(editor), input.value);

    cursor = plan.cursor;

    for (const step of plan.steps) {
      if (step === "Dismiss") close();
      else if (step === "Lookup") void lookup();
      else if (step === "Prevent") event.preventDefault();
      else if (step.Select) input.setSelectionRange(step.Select.start, step.Select.end);
      else if (step === "Feedback") note.textContent = input.validationMessage;
      else if (step.Validate) {
        const { error } = step.Validate;
        input.setCustomValidity(error);
        input.ariaInvalid = error ? "true" : null;
        note.textContent = error;
      }
    }
  }

  for (const type of ["focus", "input", "selectionchange", "blur"])
    input.addEventListener(type, edit);
  input.form.onsubmit = edit;
  input.form.querySelector(".search-done").onclick = (event) => {
    event.currentTarget.blur();

    if (!event.detail) app.querySelector('nav [popovertarget="menu"]')?.focus();
  };

  input.onkeydown = keys.keydown;

  return () => {
    close();
    island?.close();
    island = undefined;
  };
}
