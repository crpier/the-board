// The owner binds keydown to the editor and resets before replacing options.
// Focus stays on the editor; acceptance follows the option's normal click path.
export function listboxKeys(input, list, { decide, close, onSelect }) {
  let selected = null;

  function reset() {
    if (selected !== null) list.children[selected].ariaSelected = "false";
    selected = null;
    input.removeAttribute("aria-activedescendant");
  }

  function keydown(event, composing = false) {
    const rows = list.children;

    const action = decide({
      key: event.key,
      selected,
      count: rows.length,
      composing: composing || event.isComposing,
      modified: event.shiftKey || event.metaKey || event.ctrlKey || event.altKey,
    });

    if (action === "Native") return;
    event.preventDefault();

    if (action === "Blur") input.blur();

    if (action === "Blur" || action === "Dismiss") return close();

    if (action === "Accept") return rows[selected].click();
    onSelect?.();

    if (selected !== null) rows[selected].ariaSelected = "false";
    selected = action.Select.index;
    rows[selected].ariaSelected = "true";
    input.setAttribute("aria-activedescendant", rows[selected].id);

    if (selected === 0) list.scrollTop = 0;
    else rows[selected].scrollIntoView({ block: "nearest" });
  }

  return { keydown, reset };
}
