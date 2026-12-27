import { applyControls, focusTarget, subscribe } from "./dom.mjs";

// A failed show must release exactly the same resources as a close.
export function showDialog(dialog, dispose, signal) {
  const close = () => dialog.close();
  dialog.onclose = () => {
    signal?.removeEventListener("abort", close);
    dispose();
    dialog.remove();
  };

  signal?.addEventListener("abort", close, { once: true });
  document.body.append(dialog);

  try {
    dialog.showModal();
  } catch (error) {
    dialog.onclose();
    throw error;
  }
}

// Native method=dialog handles ordinary choices, including the negative
// submitter. Only a configured positive submission starts an async write.
export function modalChoice(dialog, plan, commit, fallback) {
  const { accept, cancel } = plan;
  const button = (value) => dialog.querySelector(`button[value="${CSS.escape(value)}"]`);
  const nodes = { dialog, accept: button(accept), cancel: button(cancel) };

  return new Promise((resolve, reject) => {
    function bind({ bindings, controls, block, key, modifiers }) {
      applyControls(nodes, controls);

      return subscribe(nodes, bindings, {
        block() {},
        guard(event) {
          if (event.key === key && (block || modifiers.some((name) => event[name])))
            event.preventDefault();
        },
        async submit(event) {
          if (event.submitter?.value !== accept) return;
          event.preventDefault();

          if (!dialog.open) return;
          release();

          try {
            release = bind(plan.writing);
            await commit();
            dialog.close(accept);
          } catch (error) {
            if (!dialog.open) return;
            dialog.close(cancel);
            reject(error);
          }
        },
      });
    }

    let release = bind(plan.ready);
    showDialog(dialog, () => release());
    dialog.addEventListener("close", () => {
      if (document.activeElement === document.body) focusTarget(fallback?.());
      resolve(dialog.returnValue === accept);
    });
  });
}
