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
