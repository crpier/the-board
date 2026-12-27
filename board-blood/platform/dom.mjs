// Plans can update only explicitly bound nodes and properties. Never replace
// the control or rewrite unchanged live text (both disrupt assistive tech).
const properties = [
  "hidden",
  "disabled",
  "inert",
  "readOnly",
  "checked",
  "required",
  "title",
  "ariaLabel",
  "value",
  "scrollTop",
];

const flags = ["ariaDisabled", "ariaHidden", "ariaPressed", "ariaBusy", "ariaExpanded"];

export function applyControls(nodes, changes) {
  for (const change of changes) {
    const { target, text, focus, preventScroll = true } = change;

    if (!Object.hasOwn(nodes, target)) throw Error(`Unbound control: ${target}`);
    const node = nodes[target];

    // Avoid reassigning the current value: doing so can reset the caret.
    for (const name of properties) {
      if (change[name] != null && node[name] !== change[name]) node[name] = change[name];
    }

    for (const name of flags) {
      if (change[name] != null) node[name] = String(change[name]);
    }

    if (change.ariaInvalid != null) node.ariaInvalid = change.ariaInvalid ? "true" : null;

    if (text != null && node.textContent !== text) node.textContent = text;

    // An implicit -1 on a heading isn't focusable until the attribute exists.
    if (change.tabIndex != null) node.tabIndex = change.tabIndex;

    if (change.customValidity != null) node.setCustomValidity(change.customValidity);

    if (change.blur) node.blur();

    if (focus) node.focus({ preventScroll });
  }
}

export function subscribe(nodes, subscriptions, actions, parent) {
  return attach(nodes, subscriptions, parent, (action) => {
    if (!Object.hasOwn(actions, action)) throw Error(`Unbound subscription: ${action}`);

    return actions[action];
  });
}

export function listen(nodes, subscriptions, dispatch, parent) {
  return attach(nodes, subscriptions, parent, (action) => (native) => dispatch(action, native));
}

// A child lifetime lets a failed bind roll back without aborting its parent.
function attach(nodes, subscriptions, parent, resolve) {
  const scope = new AbortController();
  const signal = parent ? AbortSignal.any([parent, scope.signal]) : scope.signal;

  try {
    for (const { target, event, action, capture, prevent, stop, once, passive } of subscriptions) {
      if (!Object.hasOwn(nodes, target)) throw Error(`Unbound subscription: ${target}`);

      if (prevent && passive) throw Error(`Passive listener cannot prevent ${event}`);
      const handle = resolve(action);

      const listener =
        prevent || stop
          ? function (native) {
              if (prevent) native.preventDefault();

              if (stop) native.stopPropagation();

              return handle.call(this, native);
            }
          : handle;

      nodes[target].addEventListener(event, listener, { capture, signal, once, passive });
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
