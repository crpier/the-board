import { bindField, focusTarget } from "../platform/dom.mjs";
import { mountIsland } from "./islands.mjs";
import { browser } from "./runtime.mjs";

const flow = (...args) => browser.plan("account-flow", ...args);
const rows = () => [...app.querySelectorAll(actions)];
const currentEntry = () => globalThis.navigation?.currentEntry;
let bindings;
let state = {};

function change(event) {
  const next = flow("change", JSON.stringify(state), JSON.stringify(event));
  state = next.state;

  return next;
}

const app = document.querySelector("#app");
const actions = "form[data-account-action]";
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

// Mount off-document: never replace an input someone has already started
// editing. Only the compiled module is reusable, not an account's instance.
let activeSettings;

export function prepareSettings(name, signal) {
  const root = document.createElement("div");

  return mountIsland("settings", root, signal, {
    initial: { name, units: name.length },
    bind(island) {
      bindField(root.querySelector("#display-name"), island, {
        preview: root.querySelector(".name-preview"),
        mirror: root.querySelector(".name-preview strong"),
        output: root.querySelector("output"),
      });
    },
  });
}

export function showSettings(next) {
  activeSettings?.close();
  activeSettings = next;
  app.querySelector(".account-panel").append(next.root);
}

function land(target, returned = false) {
  if (!target) return;

  if (returned && target.dataset.accountReturn) target.dataset.returned = "";
  focusTarget(target, "nearest");

  if (!reduced.matches) target.animate(bindings.pulse, bindings.options);
}

export function reviewLanding(mode, rows, position, match = -1) {
  const plan = browser.plan("review-landing", mode, position, rows.length, match);
  const row = rows[plan.index];

  return { row, target: row?.querySelector(plan.target), result: plan.result };
}

// Keep live handles here, including the entry identity across a remount.
export function beginAccountWrite(button) {
  const form = button.form;

  if (!form.matches("[data-account-action], [data-account-more]")) return;
  const field = form.querySelector("#display-name");
  const editing = document.activeElement === field;
  const more = form.hasAttribute("data-account-more");
  const entry = currentEntry();
  const url = location.href;
  const previous = form.previousElementSibling;
  const index = rows().indexOf(form);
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
    const fresh = form.isConnected || more ? [] : rows();

    const target = flow(
      "restore",
      JSON.stringify({
        field: editing,
        more,
        index,
        count: fresh.length,
        same_url: location.href === url,
        same_entry: entry === currentEntry(),
        idle: document.activeElement === document.body,
        inside: form.contains(document.activeElement),
        connected: form.isConnected,
        feedback: output?.hidden === false,
      }),
    );

    if (target === "none") return;

    if (target.Form) {
      focusTarget(field ?? button);

      if (target.Form.feedback)
        (form.querySelector(".review-report .review-refresh") ?? output).scrollIntoView({
          block: "nearest",
        });

      return;
    }

    const next = target.Row
      ? fresh[target.Row.index]?.querySelector(target.Row.target)
      : previous?.nextElementSibling?.querySelector(target.Append.target);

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
const lastReport = new WeakMap();
const tabOf = (node) => node.closest("[data-account-tab]")?.dataset.accountTab ?? "";

app.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.repeat && event.target.closest("[data-queue-key]"))
    event.preventDefault();
});

app.addEventListener("focusin", ({ target }) => {
  if (state.follow) change({ Focus: { busy: app.hasAttribute("aria-busy"), tab: tabOf(target) } });
  const report = target.closest(".review-report");

  if (report) lastReport.set(report.parentElement, report.querySelector("[data-account-return]"));
});

app.addEventListener("click", (event) => {
  const link = event.target.closest("a");

  if (!bindings || !link || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
    return;
  const tab = tabOf(link);
  const report = tab ? lastReport.get(link.closest("main")) : null;
  const { top = 0, bottom = 0 } = report?.getBoundingClientRect() ?? {};

  const { prevent, remember } = change({
    Click: {
      tab,
      keyboard: event.detail === 0,
      busy: link.matches('[data-refresh][aria-busy="true"]'),
      origin: link.dataset.accountReturn ?? "",
      report: report?.dataset.accountReturn ?? "",
      top,
      bottom,
      height: innerHeight,
    },
  });

  if (prevent) event.preventDefault();
  const entry = currentEntry();

  if (entry && remember) origins.set(entry, remember);
});

globalThis.navigation?.addEventListener("navigate", (event) => {
  const link = event.sourceElement?.closest("[data-account-nav]");

  if (!link || event.defaultPrevented) return;

  if (link.hasAttribute("data-refresh")) {
    const row = link.closest(actions);
    const index = rows().indexOf(row);
    const key = row.dataset.queueKey;
    const top = row.getBoundingClientRect().top;
    navigation.addEventListener(
      "navigatesuccess",
      () => {
        const fresh = rows();

        const match = fresh.findIndex((item) => item.dataset.queueKey === key);
        const { row: current, target, result } = reviewLanding("refresh", fresh, index, match);
        const note = current?.querySelector("output[data-same]");

        if (note) {
          note.hidden = false;
          note.dataset.confirmed = result;
          note.textContent = note.dataset[result];
        }

        if (current) scrollBy(0, current.getBoundingClientRect().top - top);
        land(target ?? app.querySelector(".review-empty"), true);
      },
      { once: true, signal: event.signal },
    );
  }

  link.ariaBusy = "true";
  const label = link.firstChild;

  const pending = document.createTextNode(link.dataset.pending ?? "");

  const timer = link.dataset.pendingDelay
    ? setTimeout(() => label.replaceWith(pending), Number(link.dataset.pendingDelay))
    : undefined;

  function restore() {
    clearTimeout(timer);

    pending.replaceWith(label);
    link.removeAttribute("aria-busy");
  }

  event.signal.addEventListener("abort", restore, { once: true });

  if (timer !== undefined)
    window.addEventListener("pageshow", restore, { once: true, signal: event.signal });
});

globalThis.navigation?.addEventListener("navigatesuccess", () => {
  const origin = origins.get(navigation.currentEntry);

  if (!origin) return;
  origins.delete(navigation.currentEntry);
  const target = app.querySelector(`[data-account-return="${CSS.escape(origin)}"]`);

  land(target, true);
});

new MutationObserver(() => {
  if (!browser) return;
  bindings ??= flow("bindings");

  if (activeSettings && !activeSettings.root.isConnected) {
    activeSettings.close();
    activeSettings = undefined;
  }

  const { heading, tab } = change({
    Mount: {
      ready: !!app.querySelector("main:not([aria-busy])"),
      settings: !!activeSettings,
      busy: app.hasAttribute("aria-busy"),
      idle: document.activeElement === document.body,
    },
  });

  if (heading) focusTarget(app.querySelector(".account-panel h1"));

  if (tab) focusTarget(app.querySelector(`[data-account-tab="${CSS.escape(tab)}"]`));
}).observe(app, { childList: true });
