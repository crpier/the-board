// Plans can update only explicitly bound nodes and properties. Never replace
// the control or rewrite unchanged live text (both disrupt assistive tech).
export function applyControls(nodes, changes) {
  for (const { target, hidden, disabled, ariaDisabled, text } of changes) {
    if (!Object.hasOwn(nodes, target)) throw Error(`Unbound control: ${target}`);
    const node = nodes[target];

    if (hidden != null) node.hidden = hidden;

    if (disabled != null) node.disabled = disabled;

    if (ariaDisabled != null) node.ariaDisabled = String(ariaDisabled);

    if (text != null && node.textContent !== text) node.textContent = text;
  }
}

// Attach only to handles supplied by this mount. Roll back partial attachment
// on failure, and let the owner tear down all listeners in a single call.
export function subscribe(nodes, subscriptions, actions) {
  const scope = new AbortController();

  try {
    for (const { target, event, action, capture } of subscriptions) {
      if (!Object.hasOwn(nodes, target) || !Object.hasOwn(actions, action))
        throw Error(`Unbound subscription: ${target}/${action}`);
      nodes[target].addEventListener(event, actions[action], { capture, signal: scope.signal });
    }
  } catch (error) {
    scope.abort();
    throw error;
  }

  return () => scope.abort();
}

// No raw input value, default value or form object crosses into Wasm.
export function textField(input, event) {
  return {
    event,
    changed: input.value !== input.defaultValue,
    valid: input.validity.valid,
    reported: input.ariaInvalid === "true",
    clipped: input.scrollWidth > input.clientWidth,
    units: input.value.length,
    limit: input.maxLength,
  };
}

// Let the caller supply a live reference, not an unrestricted selector.
export function focusTarget(node, block) {
  node?.focus({ preventScroll: true });

  if (block) node?.scrollIntoView({ block });
}

// The island returns visibility synchronously. Mirror the live value locally
// only when requested, preserving native selection and composition.
export function bindField(input, { signal, update }, { preview, mirror, output } = {}) {
  function changed(event) {
    const rejected = event.type === "invalid";

    if (rejected) event.preventDefault();
    update(textField(input, rejected ? "reject" : "edit"));

    if (mirror) mirror.textContent = preview.hidden ? "" : input.value;

    if (rejected) input.focus();
    else if (output) output.hidden = true;
  }

  input.addEventListener("input", changed, { signal });
  input.addEventListener("invalid", changed, { signal });
}

// The native caret may already have moved before selectionchange fires.
export function caretSnapshot(input) {
  const value = input.value;
  const start = input.selectionStart;

  return {
    parts: [value.slice(0, start), value.slice(start)],
    current: () =>
      input.value === value && input.selectionStart === start && input.selectionEnd === start,
  };
}

// Preserve the browser's own clear affordance and measure the actual prefix
// before appending the suffix. Selection alone may leave the caret offscreen.
export function insertAtCaret(input, { before, after, inset }) {
  input.value = before;
  const overflow = input.scrollWidth - input.clientWidth;

  if (after) input.value += after;
  input.focus();
  input.setSelectionRange(before.length, before.length);
  input.scrollLeft = overflow > 0 ? overflow + inset : 0;

  return before.length;
}
