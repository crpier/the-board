import { applyControls } from "../platform/dom.mjs";
import { guardEditor, restoreAction } from "./editor-session.mjs";
import { labelCard } from "./interactions.mjs";

export async function details(board, article, mutate, visit, checkViewer) {
  const id = article.dataset.post;
  const mount = board.plan("details-mount", id);
  article.insertAdjacentHTML("beforeend", mount.html);
  const dialog = article.querySelector("dialog");

  const nodes = Object.fromEntries(
    Array.from(dialog.querySelectorAll("[data-detail]"), (node) => [node.dataset.detail, node]),
  );

  const { title, tags, form } = nodes;
  nodes.focused = title;
  let session = {};
  let timer;

  const guard = guardEditor(
    board,
    dialog,
    visit,
    () => plan("departure").exit,
    () => dispatch("cancel"),
  );

  async function current() {
    const signal = AbortSignal.any([guard.signal, AbortSignal.timeout(mount.deadline)]);
    const response = await fetch(mount.url, { signal });

    if (!response.ok) return dispatch("unavailable");
    const { viewer, admin, rows } = await response.json();
    signal.throwIfAborted();
    const accepted = dialog.open && article.isConnected && checkViewer(viewer, admin);
    const paused = article.querySelector("img")?.ariaHidden === "true";
    dispatch("loaded", { id, viewer: accepted ? viewer : "", paused }, rows);
  }

  function refresh(card) {
    const image = article.querySelector("img");
    const heading = article.querySelector(":scope > h1, :scope > :is(h2,h3) > a");
    heading.textContent = card.title;
    article.querySelector('a[href^="/profile/"]').textContent = card.name;
    labelCard(board, article);

    if (heading.matches("h1")) document.title = card.title;

    if (image) {
      image.alt = card.alt;
      image.closest("a")?.setAttribute("aria-label", card.imageLink);
    }

    const video = article.querySelector("video");

    if (video) {
      video.ariaLabel = card.alt;
      article.querySelector('[value="play"]').ariaDescription = card.alt;
    }

    article.querySelector(".gif")?.setAttribute("aria-label", card.gif);
    article.querySelector(":scope > .tags").outerHTML = card.links;
  }

  function plan(event, extra, rows) {
    return board.plan(
      "details-event",
      JSON.stringify(session),
      JSON.stringify({
        event,
        local: { title: title.value, tags: tags.value },
        cancelFocused: document.activeElement === nodes.cancel,
        ...extra,
      }),
      JSON.stringify(rows) ?? "",
    );
  }

  function dispatch(event, extra, rows) {
    if (!dialog.open && event !== "saved") return;
    const update = plan(event, extra, rows);
    session = update.session;

    if (update.clearTimer) clearTimeout(timer);

    if (update.card) refresh(update.card);

    if (update.status) dialog.dataset.state = update.status;

    if (update.values) {
      for (const field of [title, tags]) {
        const next = update.values[field.name];

        if (field.value !== next) field.value = next;
      }
    }

    if (update.invalid != null) tags.ariaInvalid = String(update.invalid);
    title.readOnly = tags.readOnly = update.freeze;
    applyControls(nodes, update.controls);
    form.inert = session.confirming;
    nodes.fields.inert = update.blockFields;

    if (update.focus === "comparisonTitle") nodes.comparison.scrollTop = 0;
    nodes[update.focus]?.focus({ preventScroll: update.focus === "heading" });

    if (update.timer) timer = setTimeout(() => dispatch(update.timer.event), update.timer.delay);

    switch (update.effect) {
      case "read":
        return current().catch(({ name, message }) => dispatch("unavailable", { name, message }));
      case "write": {
        const data = new FormData();

        for (const [name, value] of Object.entries(session.pending)) data.set(name, value);

        return mutate("edit", id, data).then(
          () => dispatch("saved"),
          ({ status, name, message }) => dispatch("rejected", { status, name, message }),
        );
      }

      case "stay":
        return guard.stay();
      case "discard":
        return guard.discard();
      case "close":
        return dialog.close();
      case "restore":
        dialog.close();

        if (!visit.aborted) restoreAction(board, id, "edit");
    }
  }

  dialog.oncancel = (event) => {
    event.preventDefault();
    dispatch("escape");
  };

  dialog.onclose = () => {
    dialog.remove();
    clearTimeout(timer);

    if (!visit.aborted && !guard.leaving) restoreAction(board, id, "edit");
  };

  form.addEventListener("focusin", ({ target }) => {
    if (target.matches("input")) nodes.focused = target;
  });

  for (const { target, event, action } of mount.bindings) {
    nodes[target].addEventListener(event, (native) => {
      if (event === "submit") {
        native.preventDefault();
        native.stopPropagation();
      }

      dispatch(action, { composing: native.isComposing });
    });
  }

  dialog.showModal();
  await dispatch("open");
}
