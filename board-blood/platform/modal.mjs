import { focusTarget } from "./dom.mjs";

// Native method=dialog handles ordinary choices. Only a confirmed asynchronous
// write locks controls. Never return focus over a newer navigation or dialog.
export function modalChoice(dialog, { decide, commit, fallback }) {
  let busy = false;
  dialog.onkeydown = (event) => {
    const modified =
      event.repeat ||
      event.isComposing ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey;

    if (decide("key", busy, event.key, modified) === "block") event.preventDefault();
  };

  document.body.append(dialog);

  return new Promise((resolve, reject) => {
    dialog.oncancel = (event) => {
      if (decide("cancel", busy, "", false) === "block") event.preventDefault();
    };

    dialog.onsubmit = async (event) => {
      const effect = decide("submit", busy, event.submitter?.value ?? "", Boolean(commit));

      if (effect === "native") return;
      event.preventDefault();

      if (effect !== "commit" || !dialog.open) return;
      busy = true;

      dialog.setAttribute("aria-busy", "true");

      for (const button of dialog.querySelectorAll("button")) button.ariaDisabled = "true";
      const status = dialog.querySelector("[role=status]");

      if (status.textContent)
        dialog.querySelector("[value=yes]").replaceChildren(status.textContent);
      status.remove();

      try {
        await commit();
        dialog.close("yes");
      } catch (error) {
        if (!dialog.open) return;
        dialog.close("no");
        reject(error);
      }
    };

    dialog.onclose = () => {
      dialog.remove();

      if (document.activeElement === document.body) focusTarget(fallback?.());
      resolve(dialog.returnValue === "yes");
    };

    try {
      dialog.showModal();
    } catch (error) {
      dialog.remove();
      reject(error);
    }
  });
}
