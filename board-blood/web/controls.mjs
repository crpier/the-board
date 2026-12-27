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
