import { caretSnapshot, insertAtCaret } from "../platform/dom.mjs";
import { bindCommands, jsonReader, readScope } from "../platform/effects.mjs";
import { listboxKeys } from "../platform/keyboard.mjs";
import { mountIsland } from "./islands.mjs";

const endpoints = { authors: "/api/authors", tags: "/api/tags" };

export function attachSuggestions(app, board) {
  const input = app.querySelector('nav [role="combobox"]');
  const list = app.querySelector("#suggestions");
  const note = app.querySelector("#search-note");
  const done = input.form.querySelector(".search-done");

  for (const remove of app.querySelectorAll("[data-unfiltered]")) {
    remove.search = new URLSearchParams({ q: remove.dataset.unfiltered });
  }

  const invalid = app.querySelector("[data-search-error]");

  if (invalid) {
    for (const link of invalid.querySelectorAll(".search-formats a")) {
      // Keep the mobile editor from collapsing under a correction tap.
      link.onmousedown = (event) => event.preventDefault();
    }

    input.setCustomValidity(invalid.dataset.searchError);
    input.ariaInvalid = "true";
    input.addEventListener("focus", () => input.select(), { once: true });
  }

  const keys = listboxKeys(input, list, {
    decide: (snapshot) =>
      board.plan("combobox-key", JSON.stringify(snapshot), list.hidden && !note.textContent),
    close,
    refresh,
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
    const viewport = window.visualViewport;

    if (!viewport) return;
    const bottom = viewport.offsetTop + viewport.height;
    list.style.setProperty("--available", `${bottom - input.getBoundingClientRect().bottom}px`);
    showEdges();
  }

  function reset() {
    window.visualViewport?.removeEventListener("resize", fitList);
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
    if (event.target.closest('[role="option"]')) event.preventDefault();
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

      if (option.more) void refresh();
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
        window.visualViewport?.addEventListener("resize", fitList);
      }
    },
  });

  async function refresh() {
    reset();
    cursor = input.selectionStart;
    input.setCustomValidity("");
    input.removeAttribute("aria-invalid");

    if (keys.composing || cursor !== input.selectionEnd) return close();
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

  input.onfocus = ({ relatedTarget }) => {
    const edit = relatedTarget?.dataset;

    if (edit?.filter && input.value === input.defaultValue) {
      input.setSelectionRange(edit.prefix.length, edit.prefix.length + edit.filter.length);
    }

    cursor = input.selectionStart;

    if (!input.value) void refresh();
    else if (!input.validity.valid) note.textContent = input.validationMessage;
  };

  input.oninput = refresh;
  input.onselectionchange = () => {
    const action = board.plan(
      "caret-action",
      document.activeElement === input,
      input.selectionStart,
      input.selectionEnd,
      cursor,
      input.validity.valid,
    );

    if (action === "ignore") return;

    if (action === "refresh") return refresh();
    cursor = undefined;

    if (action === "close") close();
  };

  input.form.onsubmit = (event) => {
    const result = board("search-submit", input.value);
    close();

    if (result === "submit") return;
    event.preventDefault();

    if (result === "empty") return;
    input.setCustomValidity(result);
    input.ariaInvalid = "true";
    note.textContent = result;
  };

  input.onblur = close;
  done.onclick = (event) => {
    done.blur();

    if (!event.detail) app.querySelector('nav [popovertarget="menu"]')?.focus();
  };

  input.onkeydown = keys.keydown;

  return () => {
    close();
    island?.close();
    island = undefined;
  };
}
