import { getJson, readScope } from "../platform/effects.mjs";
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
    onSelect() {
      delete list.dataset.pointer;
    },
  });

  let island;
  let parts;
  const request = readScope();
  let cursor;
  let composing = false;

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

  function accept({ before, after, more, inset }) {
    close();
    // Programmatic selection alone can leave a newly inserted caret offscreen.
    // Measure the actual prefix in this input, including its native clear affordance.
    input.value = before;
    const overflow = input.scrollWidth - input.clientWidth;

    if (after) input.value += after;
    cursor = before.length;
    input.focus();
    input.setSelectionRange(cursor, cursor);
    input.scrollLeft = overflow > 0 ? overflow + inset : 0;

    if (more) void refresh();
  }

  // The caret can move before selectionchange fires. Check the native snapshot
  // as well as cancellation before handing a response to the island.
  function current(signal) {
    return (
      !signal.aborted &&
      input.value === parts.join("") &&
      input.selectionStart === cursor &&
      input.selectionEnd === cursor
    );
  }

  async function lookup(plan, id) {
    const { signal } = request;
    let rows;

    try {
      ({ rows } = await getJson(endpoints, plan, signal));
    } catch {
      if (current(signal)) island.update(null, id);

      return;
    }

    if (current(signal)) island.update(board.plan("suggest", ...parts, JSON.stringify(rows)), id);
  }

  list.onmousedown = (event) => {
    if (event.target.closest('[role="option"]')) event.preventDefault();
  };

  function command(action, id) {
    if (action.Get) return void lookup(action.Get.request, id);

    if (action.Accept) return accept(action.Accept);

    if (action === "Failed") {
      note.textContent = note.dataset.failed;

      return;
    }

    if (action === "Loading") {
      note.textContent = note.dataset.loading;

      return;
    }

    note.textContent = "";
    list.dataset.group = action.Display.group;
    list.scrollTop = 0;
    list.hidden = !list.childElementCount;
    input.ariaExpanded = String(!list.hidden);

    if (!list.hidden) {
      fitList();
      window.visualViewport?.addEventListener("resize", fitList);
    }
  }

  async function refresh() {
    reset();
    cursor = input.selectionStart;
    input.setCustomValidity("");
    input.removeAttribute("aria-invalid");

    if (composing || cursor !== input.selectionEnd) return close();
    const value = input.value;
    parts = [value.slice(0, cursor), value.slice(cursor)];
    const plan = board.plan("suggest", ...parts);

    if (!island && plan.length === 0) return;
    const signal = request.start();

    if (!island) {
      try {
        const mounted = await mountIsland("suggestions", list, signal, { onCommand: command });

        if (!current(signal)) return mounted.close();
        island = mounted;
      } catch {
        if (current(signal)) note.textContent = note.dataset.failed;

        return;
      }
    }

    island.update(plan);
  }

  input.addEventListener("compositionstart", () => {
    composing = true;
    close();
  });
  input.addEventListener("compositionend", () => {
    composing = false;

    if (document.activeElement === input) void refresh();
  });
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

  input.onkeydown = (event) => keys.keydown(event, composing);

  return () => {
    close();
    island?.close();
    island = undefined;
  };
}
