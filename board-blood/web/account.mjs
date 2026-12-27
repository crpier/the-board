import { textField } from "../platform/dom.mjs";
import { browser } from "./runtime.mjs";

// DOM continuity only. The client owns requests, confirmation and remounts;
// Blood supplies constraints, available actions and all feedback text.
const app = document.querySelector("#app");
const actions = "form[data-account-action]";
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

// Mount off-document: never replace an input someone has already started
// editing. Only the compiled module is reusable, not an account's instance.
let settingsModule;
let activeSettings;

export async function prepareSettings(name, signal) {
  const [{ mountWasm }, module] = await Promise.all([
    import("/blood-dom.mjs"),
    settingsModule ?? WebAssembly.compileStreaming(fetch("/settings.wasm", { signal })),
  ]);

  signal.throwIfAborted();
  settingsModule = module;
  const root = document.createElement("div");

  const island = await mountWasm(module, root, {
    state: JSON.stringify({ name, units: name.length }),
  });

  const input = root.querySelector("#display-name");

  if (!input || signal.aborted) {
    island.close();
    signal.throwIfAborted();
    throw Error("Settings unavailable.");
  }

  const preview = root.querySelector(".name-preview");

  function update(event) {
    const rejected = event.type === "invalid";

    if (rejected) event.preventDefault();
    // HOST_CUSTOM carries only native validity and geometry, not the draft.
    island.notify(
      15,
      Number(rejected),
      JSON.stringify(textField(input, rejected ? "reject" : "edit")),
    );
    preview.querySelector("strong").textContent = preview.hidden ? "" : input.value;

    if (rejected) input.focus();
    else root.querySelector("output").hidden = true;
  }

  input.addEventListener("input", update);
  input.addEventListener("invalid", update);

  return { root, close: island.close };
}

export function showSettings(next) {
  activeSettings?.close();
  activeSettings = next;
  app.querySelector(".account-panel").append(next.root);
}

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

export function reviewLanding(mode, rows, position, match = -1) {
  const { index, target, result } = browser.plan(
    "review-landing",
    mode,
    position,
    rows.length,
    match,
  );

  const row = rows[index];

  return { row, target: row?.querySelector(target), result };
}

// Begin only after confirmation, not on speculative submit. Track the entry
// across a remount; a later navigation or deliberate focus change wins.
export function beginAccountWrite(button) {
  const form = button.form;
  const more = button.value === "next" && app.querySelector(".review-head");

  if (!more && !form.matches(actions)) return;
  const entry = globalThis.navigation?.currentEntry;
  const url = location.href;
  const previous = more && form.previousElementSibling;
  const index = [...app.querySelectorAll(actions)].indexOf(form);
  const field = form.querySelector("#display-name");
  const fromField = document.activeElement === field;
  const label = button.textContent;
  const siblings = [...form.querySelectorAll("button:enabled")].filter((b) => b !== button);
  const output = form.querySelector("output");

  if (output) {
    output.hidden = true;
    output.textContent = "";
    delete output.dataset.confirmed;
  }

  function pending(busy) {
    for (const other of siblings) other.disabled = busy;

    if (field) field.readOnly = busy;

    if (button.dataset.pending) button.textContent = busy ? button.dataset.pending : label;
  }

  function restore() {
    if (location.href !== url || entry !== globalThis.navigation?.currentEntry) return;

    if (document.activeElement !== document.body && !form.contains(document.activeElement)) return;

    if (form.isConnected) {
      (field ?? button).focus({ preventScroll: true });

      if (output && !output.hidden)
        (form.querySelector(".review-report .review-refresh") ?? output).scrollIntoView({
          block: "nearest",
        });

      return;
    }

    const next = more
      ? previous?.nextElementSibling?.querySelector("a,button")
      : reviewLanding(fromField ? "field" : "write", app.querySelectorAll(actions), index).target;

    land(next ?? app.querySelector(".review-empty") ?? app.querySelector(".review-head h1"));
  }

  pending(true);

  return () => {
    pending(false);
    const dialog = document.querySelector("dialog[data-confirmation][open]");

    if (dialog) dialog.addEventListener("close", restore, { once: true });
    else restore();
  };
}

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

        const match = rows.findIndex((item) => item.querySelector("button").dataset.id === key);
        const { row: current, target, result } = reviewLanding("refresh", rows, index, match);
        const note = current?.querySelector("output[data-checked]");

        if (note) {
          note.hidden = false;
          note.dataset.confirmed = result;
          note.textContent = result === "same" ? note.dataset.checked : note.dataset.replaced;
        }

        if (current) scrollBy(0, current.getBoundingClientRect().top - top);
        returnToLink(target ?? app.querySelector(".review-empty"));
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
  if (activeSettings && !activeSettings.root.isConnected) {
    activeSettings.close();
    activeSettings = undefined;
  }

  if (activeSettings) {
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
