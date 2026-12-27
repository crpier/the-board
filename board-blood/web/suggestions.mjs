import { runEffects } from "./effects.mjs";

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

  let selected = -1;
  let timer;
  let pending;
  let request;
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
    request?.abort();
    clearTimeout(timer);
    clearTimeout(pending);
    note.textContent = "";
    delete list.dataset.pointer;
    selected = -1;
    input.removeAttribute("aria-activedescendant");
  }

  function close() {
    reset();
    hide();
  }

  function hide() {
    list.hidden = true;
    input.ariaExpanded = "false";
    list.replaceChildren();
  }

  function accept({ before, after, more }, inset) {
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

    if (more) refresh();
  }

  function display(options, group = "") {
    list.dataset.group = group;
    const plan = board.plan("suggestion-list", JSON.stringify(options));
    list.innerHTML = plan.html;
    list.style.setProperty("--search-space", plan.space);

    for (const [index, option] of options.entries()) {
      const row = list.children[index];
      row.onmousedown = (event) => event.preventDefault();
      row.onclick = () => accept(option, plan.inset);
    }

    list.scrollTop = 0;
    list.hidden = !plan.html;
    input.ariaExpanded = String(!list.hidden);

    if (!list.hidden) {
      fitList();
      window.visualViewport?.addEventListener("resize", fitList);
    }
  }

  function refresh() {
    reset();
    cursor = input.selectionStart;
    input.setCustomValidity("");
    input.removeAttribute("aria-invalid");

    if (composing || cursor !== input.selectionEnd) return close();
    const value = input.value;
    const parts = [value.slice(0, cursor), value.slice(cursor)];
    const plan = board.plan("suggestion-effects", ...parts);
    request = new AbortController();
    const { signal } = request;

    const handlers = {
      debounce({ lookup }) {
        hide();

        return new Promise((resolve) => {
          timer = setTimeout(resolve, lookup.delay);
          signal.addEventListener("abort", resolve, { once: true });
        });
      },
      async request() {
        const { endpoint, q, timeout, pending: wait } = plan.lookup;
        pending = setTimeout(() => (note.textContent = note.dataset.loading), wait);
        const read = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);

        const response = await fetch(`/api/${endpoint}?${new URLSearchParams({ q })}`, {
          signal: read,
        });

        if (!response.ok) throw Error();
        const { rows } = await response.json();
        read.throwIfAborted();

        return JSON.stringify(rows);
      },
      display: ({ options }) => display(options, plan.lookup?.label),
      failed() {
        close();
        note.textContent = note.dataset.failed;
      },
    };

    function advance(step, status, result) {
      if (status === "ok" && step.next) return step.next;
      clearTimeout(pending);
      note.textContent = "";

      return board.plan(
        "suggestion-effects",
        ...parts,
        status,
        input.value,
        parts[0].length === input.selectionStart,
        parts[0].length === input.selectionEnd,
        status === "ok" ? result : "",
      );
    }

    void runEffects(plan, handlers, advance, signal);
  }

  input.addEventListener("compositionstart", () => {
    composing = true;
    close();
  });
  input.addEventListener("compositionend", () => {
    composing = false;

    if (document.activeElement === input) refresh();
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

    if (!input.value) refresh();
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

  input.onkeydown = (event) => {
    const rows = list.children;

    const key = board.plan(
      "combobox-key",
      event.key,
      selected,
      rows.length,
      composing || event.isComposing,
      event.shiftKey || event.metaKey || event.ctrlKey || event.altKey,
      list.hidden && !note.textContent,
    );

    if (key === "ignore") return;
    event.preventDefault();

    if (key === "blur") input.blur();

    if (key === "blur" || key === "close") return close();

    if (key === "accept") return rows[selected].click();
    delete list.dataset.pointer;

    if (selected >= 0) rows[selected].ariaSelected = "false";
    selected = Number(key);
    rows[selected].ariaSelected = "true";
    input.setAttribute("aria-activedescendant", rows[selected].id);

    if (selected === 0) list.scrollTop = 0;
    else rows[selected].scrollIntoView({ block: "nearest" });
  };

  return close;
}
