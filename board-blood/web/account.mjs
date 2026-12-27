import { applyControls, bindField, focusTarget, subscribe, textField } from "../platform/dom.mjs";
import { bindCommands } from "../platform/effects.mjs";
import { mountIsland } from "./islands.mjs";
import { browser } from "./runtime.mjs";

const flow = (...args) => browser.plan("account-flow", ...args);
const rows = () => [...app.querySelectorAll(bindings.rows)];
const snapshot = (name, data) => flow(name, JSON.stringify(data));
let bindings;
let state = {};

function change(event) {
  const next = flow("change", JSON.stringify(state), JSON.stringify(event));
  state = next.state;

  for (const command of next.commands) execute(command);

  return next;
}

const app = document.querySelector("#app");
const nav = globalThis.navigation;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

// Mount off-document: never replace an input someone has already started
// editing. Only the compiled module is reusable, not an account's instance.
let activeSettings;

export function prepareSettings(name, signal) {
  const root = document.createElement("div");

  return mountIsland("settings", root, signal, {
    initial: { name, units: name.length },
    bind(island) {
      const input = root.querySelector("#display-name");
      const preview = root.querySelector(".name-preview");
      const mirror = preview.querySelector("strong");

      bindField(input, island, { preview, mirror, output: root.querySelector("output") });

      // Rotation can clip a draft without an input event. Remeasure without
      // synthesizing edits, moving the caret or clearing write feedback.
      const observer = new ResizeObserver(() => {
        island.update(textField(input, "mount"));
        mirror.textContent = preview.hidden ? "" : input.value;
      });

      observer.observe(input);
      island.signal.addEventListener("abort", () => observer.disconnect(), { once: true });
    },
  });
}

export function showSettings(next) {
  activeSettings?.close();
  activeSettings = next;
  app.querySelector(".account-panel").append(next.root);
}

function land(target, returned, fallback = []) {
  for (const selector of fallback) target ??= app.querySelector(selector);

  if (!target) return;

  if (returned && target.dataset.accountReturn) target.dataset.returned = "";
  focusTarget(target, "nearest");

  if (!reduced.matches) target.animate(bindings.pulse, bindings.options);
}

const execute = bindCommands({
  Heading: ({ selector }) => focusTarget(app.querySelector(selector)),
  Tab: ({ key }) => focusTarget(app.querySelector(`[data-account-tab="${CSS.escape(key)}"]`)),
  Return: ({ key }) => land(app.querySelector(`[data-account-return="${CSS.escape(key)}"]`), true),
  Focus: ({ control }, site) => focusTarget(site[control]),
  Reveal: ({ selector }, { form, output }) =>
    (form.querySelector(selector) ?? output).scrollIntoView({ block: "nearest" }),
  Appended: ({ selector, fallback }, { previous }) =>
    land(previous?.nextElementSibling?.querySelector(selector), false, fallback),
  Land: ({ index, selector, returned, fallback }, { fresh }) =>
    land(fresh[index]?.querySelector(selector), returned, fallback),
  Align: ({ index }, { fresh, top }) => scrollBy(0, fresh[index].getBoundingClientRect().top - top),
  Confirm({ index, selector, result }, { fresh }) {
    const note = fresh[index].querySelector(selector);

    if (!note) return;
    note.hidden = false;
    note.dataset.confirmed = result;
    note.textContent = note.dataset[result];
  },
});

export function beginAccountWrite(button) {
  const form = button.form;

  if (!form.matches(bindings.writes)) return;
  const field = form.querySelector("#display-name");
  const output = form.querySelector("output");
  const entry = nav?.currentEntry;
  const url = location.href;
  const site = { form, button, field, output, previous: form.previousElementSibling };

  const lease = snapshot("write", {
    more: form.hasAttribute("data-account-more"),
    index: rows().indexOf(form),
    field: !!field,
    editing: document.activeElement === field,
    output: !!output,
    label: button.textContent,
    pending: button.dataset.pending,
  });

  const siblings = [...form.querySelectorAll(lease.siblings)].filter((b) => b !== button);

  if (output) delete output.dataset.confirmed;
  applyControls(site, lease.start);

  for (const sibling of siblings) sibling.disabled = true;

  function restore() {
    site.fresh = form.isConnected ? [] : rows();

    const commands = snapshot("restore", {
      origin: lease.origin,
      count: site.fresh.length,
      same_url: location.href === url,
      same_entry: entry === nav?.currentEntry,
      idle: document.activeElement === document.body,
      inside: form.contains(document.activeElement),
      connected: form.isConnected,
      feedback: output?.hidden === false,
    });

    for (const command of commands) execute(command, site);
  }

  return () => {
    for (const sibling of siblings) sibling.disabled = false;
    applyControls(site, lease.finish);
    const dialog = document.querySelector(lease.dialog);

    if (dialog) dialog.addEventListener(lease.resume, restore, { once: true });
    else restore();
  };
}

const origins = new WeakMap();
const lastReport = new WeakMap();
const tabOf = (node) => node.closest("[data-account-tab]")?.dataset.accountTab ?? "";

function repeat(event) {
  if (event.repeat && event.key === bindings.repeatKey && event.target.closest(bindings.repeated))
    event.preventDefault();
}

function focus({ target }) {
  app.querySelector(bindings.unfocusedMenu)?.hidePopover();

  if (state.follow) change({ Focus: { busy: app.hasAttribute("aria-busy"), tab: tabOf(target) } });
  const report = target.closest(bindings.report);

  if (report) lastReport.set(report.parentElement, report.querySelector("[data-account-return]"));
}

function click(event) {
  const link = event.target.closest("a");

  if (!link || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  const tab = tabOf(link);
  const report = tab ? lastReport.get(link.closest("main")) : null;
  const { top = 0, bottom = 0 } = report?.getBoundingClientRect() ?? {};

  const { prevent, remember } = change({
    Click: {
      tab,
      keyboard: event.detail === 0,
      busy: link.matches(bindings.busy),
      origin: link.dataset.accountReturn ?? "",
      report: report?.dataset.accountReturn ?? "",
      top,
      bottom,
      height: innerHeight,
    },
  });

  if (prevent) event.preventDefault();

  if (remember && nav?.currentEntry) origins.set(nav.currentEntry, remember);
}

function refreshRow(row, event, signal) {
  const index = rows().indexOf(row);
  const key = row.dataset.queueKey;
  const top = row.getBoundingClientRect().top;
  nav.addEventListener(event, done, { once: true, signal });

  function done() {
    const fresh = rows();
    const match = fresh.findIndex((item) => item.dataset.queueKey === key);

    for (const command of flow("refresh", index, fresh.length, match))
      execute(command, { fresh, top });
  }
}

function navigate({ sourceElement, defaultPrevented, signal }) {
  const link = sourceElement?.closest("[data-account-nav]");

  if (!link || defaultPrevented) return;
  const { refresh, pending } = JSON.parse(link.dataset.accountNav);

  if (refresh) refreshRow(link.closest(bindings.rows), refresh, signal);
  link.ariaBusy = "true";
  const label = link.firstChild;
  const original = label.data;
  let timer;

  if (pending) {
    timer = setTimeout(() => {
      label.data = pending.label;
    }, pending.delay);
    window.addEventListener(pending.reset, restore, { once: true, signal });
  }

  function restore() {
    clearTimeout(timer);

    if (pending) label.data = original;
    link.removeAttribute("aria-busy");
  }

  signal.addEventListener("abort", restore, { once: true });
}

function resume() {
  const command = origins.get(nav.currentEntry);
  origins.delete(nav.currentEntry);

  if (command) execute(command);
}

const handlers = { repeat, focus, click, navigate, resume };

// A server-rendered feed is already mounted and won't replace its children
// when the dispatcher arrives. Bind once, then observe later replacements.
export function attachAccount() {
  bindings = flow("bindings", !!nav);
  subscribe({ app, navigation: nav }, bindings.events, handlers);
  new MutationObserver(mounted).observe(app, { childList: true });
  mounted();
}

function mounted() {
  if (activeSettings && !activeSettings.root.isConnected) {
    activeSettings.close();
    activeSettings = undefined;
  }

  change({
    Mount: {
      ready: !!app.querySelector(bindings.ready),
      settings: !!activeSettings,
      busy: app.hasAttribute("aria-busy"),
      idle: document.activeElement === document.body,
    },
  });
}
