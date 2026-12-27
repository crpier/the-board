// DOM continuity only. The client owns requests, confirmation and remounts;
// Blood supplies constraints, available actions and all feedback text.
const app = document.querySelector("#app");
const actions = "form[data-account-action]";
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

function nameHint(input, invalid) {
  const hint = input.form.querySelector("#name-hint");
  const changed = input.value !== input.defaultValue;
  input.form.toggleAttribute("data-edited", changed);
  hint.firstElementChild.hidden = invalid || changed;
  hint.querySelector("[data-dirty]").hidden = invalid || !changed;
  hint.querySelector("[role=alert]").hidden = !invalid;
  hint.querySelector("small").textContent = `${input.value.length} / ${input.maxLength}`;
  input.ariaInvalid = String(invalid);

  // Show the complete draft only when the single-line field clips it.
  const preview = input.form.querySelector(".name-preview");
  preview.hidden = !changed || !input.validity.valid || input.scrollWidth <= input.clientWidth;
  preview.querySelector("strong").textContent = preview.hidden ? "" : input.value;
}

app.addEventListener(
  "invalid",
  (event) => {
    if (event.target.id !== "display-name") return;
    event.preventDefault();
    nameHint(event.target, true);
    event.target.focus();
  },
  true,
);

app.addEventListener("input", ({ target }) => {
  if (target.id !== "display-name") return;
  nameHint(target, target.ariaInvalid === "true" && !target.validity.valid);
  target.form.querySelector("output").hidden = true;
});

function returnToLink(target) {
  if (target?.dataset.accountReturn) target.dataset.returned = "";
  land(target);
}

function land(target) {
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest" });

  if (!reduced.matches)
    target.animate([{ boxShadow: "0 0 0 3px #8ceac55c" }, { boxShadow: "0 0 0 5px #8ceac500" }], {
      duration: 360,
      easing: "ease-out",
    });
}

// Track the initiating button even when a server refresh detaches its form.
// A canceled confirmation never disables it and needs no focus correction.
app.addEventListener(
  "submit",
  ({ target: form, submitter }) => {
    const more = submitter?.value === "next" && app.querySelector(".review-head");

    if (!submitter || (!more && !form.matches(actions))) return;

    if (submitter.ariaDisabled === "true") return;
    const entry = globalThis.navigation?.currentEntry;
    const url = location.href;

    // The paging form is replaced inline by the next batch. On media queues
    // start at the title, not a Retry button below the post or a prior item.
    const previous = more && form.previousElementSibling;
    const index = [...app.querySelectorAll(actions)].indexOf(form);

    const field = form.querySelector("#display-name");
    const fromField = document.activeElement === field;
    const label = submitter.textContent;
    const siblings = [...form.querySelectorAll("button:enabled")].filter((b) => b !== submitter);

    function restore() {
      if (location.href !== url || entry !== globalThis.navigation?.currentEntry) return;

      if (document.activeElement !== document.body && !form.contains(document.activeElement))
        return;

      if (form.isConnected) {
        (field ?? submitter).focus({ preventScroll: true });
        // In report rows the recovery control follows the message. Keep both in view.
        const feedback = form.querySelector("output:not([hidden])");

        if (feedback)
          (form.querySelector(".review-report .review-refresh") ?? feedback).scrollIntoView({
            block: "nearest",
          });

        return;
      }

      const rows = app.querySelectorAll(actions);
      const row = more ? previous?.nextElementSibling : rows[Math.min(index, rows.length - 1)];
      const next = row?.querySelector(fromField ? "input" : "a,button");
      land(next ?? app.querySelector(".review-empty") ?? app.querySelector(".review-head h1"));
    }

    const observer = new MutationObserver(() => {
      const pending = submitter.disabled || submitter.ariaDisabled === "true";

      for (const button of siblings) button.disabled = pending;

      if (field) field.readOnly = pending;

      if (submitter.dataset.pending)
        submitter.textContent = pending ? submitter.dataset.pending : label;

      if (pending) {
        const output = form.querySelector("output");

        if (output) {
          output.hidden = true;
          // Hidden text still contributes to an explicitly referenced description.
          output.textContent = "";
          delete output.dataset.confirmed;
        }

        return;
      }

      observer.disconnect();
      const dialog = document.querySelector("dialog[data-confirmation][open]");

      if (dialog) dialog.addEventListener("close", restore, { once: true });
      else restore();
    });

    observer.observe(submitter, {
      attributes: true,
      attributeFilter: ["disabled", "aria-disabled"],
    });
    requestAnimationFrame(() => {
      document
        .querySelector("dialog[data-confirmation][open]")
        ?.addEventListener("close", () => observer.disconnect(), { once: true });
    });
  },
  true,
);

// Only retain a presentation key, never a DOM node or a stale queue snapshot.
const origins = new WeakMap();
let followTab;

// A fresh read may invalidate the old action. On return from a queue switch,
// orient at the visible report link instead of refocusing a destructive button.
const lastReport = new WeakMap();

// A held Enter must not activate a new report or Retry when focus transfers.
app.addEventListener("keydown", (event) => {
  if (
    event.key === "Enter" &&
    event.repeat &&
    event.target.closest(".review-report, .review-retry")
  )
    event.preventDefault();
});

app.addEventListener("focusin", ({ target }) => {
  // During a delayed queue read Tab may already have moved to another
  // destination. Restore that link on the fresh page, not the initial one.
  if (followTab && app.hasAttribute("aria-busy"))
    followTab = target.closest(".review-tabs a")?.getAttribute("href");
  const report = target.closest(".review-report");

  if (report) lastReport.set(report.parentElement, report.querySelector("[data-account-return]"));
});

app.addEventListener("click", (event) => {
  const link = event.target.closest("a");

  if (!link || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;

  if (link.matches('.review-refresh[aria-busy="true"]')) {
    event.preventDefault();

    return;
  }

  followTab = link.closest(".review-tabs") && event.detail === 0 ? link.getAttribute("href") : null;
  const entry = globalThis.navigation?.currentEntry;

  if (entry && link.dataset.accountReturn) origins.set(entry, link.dataset.accountReturn);

  if (entry && link.closest(".review-tabs")) {
    const report = lastReport.get(link.closest("main"));
    const rect = report?.getBoundingClientRect();

    if (rect && rect.top >= 0 && rect.bottom <= innerHeight)
      origins.set(entry, report.dataset.accountReturn);
  }
});

globalThis.navigation?.addEventListener("navigate", (event) => {
  const link = event.sourceElement?.closest(".review-tabs a, .account-primary, .review-refresh");

  if (!link || event.defaultPrevented) return;

  if (link.matches(".review-refresh")) {
    const row = link.closest(actions);
    const index = [...app.querySelectorAll(actions)].indexOf(row);
    const key = row.querySelector("button").dataset.id;
    const top = row.getBoundingClientRect().top;
    navigation.addEventListener(
      "navigatesuccess",
      () => {
        const rows = [...app.querySelectorAll(actions)];

        const same = rows.find((item) => item.querySelector("button").dataset.id === key);
        const current = same ?? rows.at(Math.min(index, rows.length - 1));
        const note = current?.querySelector("output[data-checked]");

        if (note) {
          note.hidden = false;
          note.dataset.confirmed = same ? "same" : "replaced";
          note.textContent = same ? note.dataset.checked : note.dataset.replaced;
        }

        if (current) scrollBy(0, current.getBoundingClientRect().top - top);
        returnToLink(current?.querySelector("a,button") ?? app.querySelector(".review-empty"));
      },
      { once: true, signal: event.signal },
    );
  }

  if (link.matches(".account-primary")) {
    const timer = setTimeout(() => loginPending(link, true), 150);
    event.signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        loginPending(link, false);
      },
      { once: true },
    );
  }

  link.ariaBusy = "true";
  event.signal.addEventListener("abort", () => link.removeAttribute("aria-busy"), { once: true });
});

function loginPending(link, busy) {
  if (busy) {
    link.dataset.label = link.firstChild.data;
    link.firstChild.data = link.dataset.pending;
  } else if (link.dataset.label) {
    link.firstChild.data = link.dataset.label;
    delete link.dataset.label;
  }
}

window.addEventListener("pageshow", () => {
  const link = app.querySelector(".account-primary");

  if (link) {
    link.removeAttribute("aria-busy");
    loginPending(link, false);
  }
});

globalThis.navigation?.addEventListener("navigatesuccess", () => {
  const origin = origins.get(navigation.currentEntry);

  if (!origin) return;
  origins.delete(navigation.currentEntry);
  const target = app.querySelector(`[data-account-return="${CSS.escape(origin)}"]`);

  returnToLink(target);
});

let initial = true;

function mounted() {
  const input = app.querySelector("#display-name");

  if (input) {
    nameHint(input, false);

    if (!app.hasAttribute("aria-busy") && document.activeElement === document.body && initial) {
      app.querySelector(".account-panel h1").focus({ preventScroll: true });
    }
  }

  if (app.querySelector("main:not([aria-busy])")) initial = false;

  if (followTab && app.querySelector("main:not([aria-busy])")) {
    const destination = followTab;
    followTab = null;
    app
      .querySelector(`.review-tabs a[href="${CSS.escape(destination)}"]`)
      ?.focus({ preventScroll: true });
  }
}

new MutationObserver(mounted).observe(app, { childList: true });

mounted();
