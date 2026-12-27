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
    const space = bottom - input.getBoundingClientRect().bottom - 32;
    list.style.setProperty("--search-space", `${Math.max(46, space)}px`);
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
    list.hidden = true;
    input.ariaExpanded = "false";
    list.replaceChildren();
  }

  function accept({ before, after, more }) {
    close();
    // Programmatic selection alone can leave a newly inserted caret offscreen.
    // Measure the actual prefix in this input, including its native clear affordance.
    input.value = before;
    const overflow = input.scrollWidth - input.clientWidth;

    if (after) input.value += after;
    cursor = before.length;
    input.focus();
    input.setSelectionRange(cursor, cursor);
    input.scrollLeft = overflow > 0 ? overflow + 16 : 0;

    if (more) refresh();
  }

  function display(options, group = "") {
    list.dataset.group = group;
    clearTimeout(pending);
    note.textContent = "";
    list.replaceChildren();

    for (const [index, option] of options.entries()) {
      const row = document.createElement("div");
      row.id = `suggestion-${index}`;
      row.role = "option";
      row.ariaSelected = "false";
      row.ariaLabel = option.before + option.after;
      const label = document.createElement("span");
      label.textContent = option.label;
      row.append(label);

      if (option.hint) {
        const hint = document.createElement("small");
        hint.textContent = option.hint;
        row.append(hint);
      } else row.title = option.label;
      row.onmousedown = (event) => event.preventDefault();
      row.onclick = () => accept(option);
      list.append(row);
    }

    list.scrollTop = 0;
    list.hidden = !options.length;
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
    const plan = JSON.parse(board("suggest", ...parts));

    if (Array.isArray(plan)) return display(plan);
    close();
    const { endpoint, q, delay, timeout } = plan;
    request = new AbortController();
    const { signal } = request;

    async function lookup() {
      pending = setTimeout(() => (note.textContent = note.dataset.loading), 300);

      try {
        const read = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);

        const response = await fetch(`/api/${endpoint}?${new URLSearchParams({ q })}`, {
          signal: read,
        });

        if (!response.ok) throw Error();
        const { rows } = await response.json();
        read.throwIfAborted();

        if (value !== input.value || cursor !== input.selectionStart) return;
        display(JSON.parse(board("suggest", ...parts, JSON.stringify(rows))), plan.label);
      } catch {
        if (signal.aborted) return;
        close();
        note.textContent = note.dataset.failed;
      }
    }

    timer = setTimeout(() => void lookup(), delay);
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
    if (document.activeElement !== input) return;

    if (input.selectionEnd !== input.selectionStart) {
      cursor = undefined;

      if (input.validity.valid) close();
    } else if (input.selectionStart !== cursor) refresh();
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
    if (
      composing ||
      event.isComposing ||
      event.shiftKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    )
      return;
    const rows = list.children;

    const key = board("suggestion-key", event.key, String(selected), String(rows.length));

    if (key === "ignore") return;
    event.preventDefault();

    if (key === "close") {
      if (list.hidden && !note.textContent) input.blur();

      return close();
    }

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
