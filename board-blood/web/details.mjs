import { applyControls } from "../platform/dom.mjs";
import { guardEditor, restoreAction } from "./editor-session.mjs";
import { labelCard } from "./interactions.mjs";

export async function details(board, article, mutate, visit, checkViewer) {
  const id = article.dataset.post;
  article.insertAdjacentHTML("beforeend", board("edit-dialog", ""));
  const dialog = article.querySelector("dialog");
  const form = dialog.querySelector("form");
  const fields = form.querySelector("fieldset");
  const cancel = dialog.querySelector('[value="cancel"]');
  const save = form.querySelector('[value="save"]');
  const message = dialog.querySelector("[role=status]");
  const conflict = dialog.querySelector("#conflicts");
  const discard = dialog.querySelector("#discard-edit");
  const { title, tags } = form.elements;
  const reload = form.querySelector('[value="reload"]');
  const [saved, local] = conflict.querySelectorAll("bdi");
  const [draftTitle, draftTags] = discard.querySelectorAll("dd");

  const nodes = {
    fields,
    title,
    save,
    cancel,
    reload,
    message,
    conflict,
    discard,
    saved,
    local,
    draftTitle,
    draftTags,
    focused: title,
    heading: dialog.querySelector("h2"),
    comparisonTitle: conflict.querySelector("strong"),
    note: conflict.querySelector("#compare-note"),
    accept: conflict.querySelector('[value="latest"]'),
    mine: conflict.querySelector('[value="mine"]'),
    keep: discard.querySelector("button"),
  };

  reload.setAttribute("aria-describedby", message.id);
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
    const signal = AbortSignal.any([
      guard.signal,
      AbortSignal.timeout(Number(board("editor-deadline", "details"))),
    ]);

    const response = await fetch(`/api/meme?${new URLSearchParams({ id })}`, { signal });

    if (!response.ok) throw Error("Couldn’t load the latest details.");
    const { viewer, admin, rows } = await response.json();
    signal.throwIfAborted();

    if (!dialog.open || !article.isConnected || !checkViewer(viewer, admin))
      throw Error("Post unavailable.");
    const image = article.querySelector("img");

    const markup = board(
      "editor-card",
      id,
      viewer,
      JSON.stringify(rows),
      image?.ariaHidden === "true",
    );

    if (markup === "unavailable") throw Error("Post unavailable.");
    const template = document.createElement("template");
    template.innerHTML = markup;
    const [label, media, links] = template.content.children;
    const heading = article.querySelector(":scope > h1, :scope > :is(h2,h3) > a");
    heading.textContent = label.textContent;
    article.querySelector('a[href^="/profile/"]').textContent = rows[0].name;
    labelCard(board, article);

    if (heading.matches("h1")) document.title = label.textContent;

    if (image) {
      image.alt = media.alt;
      image.closest("a")?.setAttribute("aria-label", label.dataset.imageLink);
    }

    const video = article.querySelector("video");

    if (video) {
      video.ariaLabel = media.alt;
      article.querySelector('[value="play"]').ariaDescription = media.alt;
    }

    article.querySelector(".gif")?.setAttribute("aria-label", media.getAttribute("aria-label"));
    article.querySelector(":scope > .tags").replaceWith(links);

    return { title: rows[0].title, tags: rows[0].tags };
  }

  function plan(event, extra) {
    return board.plan(
      "details-event",
      JSON.stringify(session),
      JSON.stringify({
        event,
        local: { title: title.value, tags: tags.value },
        cancelFocused: document.activeElement === cancel,
        ...extra,
      }),
    );
  }

  function dispatch(event, extra) {
    if (!dialog.open && event !== "saved") return;
    const update = plan(event, extra);
    session = update.session;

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
    fields.inert = !conflict.hidden;

    if (update.focus === "comparisonTitle") conflict.querySelector(".comparison").scrollTop = 0;
    nodes[update.focus]?.focus({ preventScroll: update.focus === "heading" });

    if (update.timer)
      timer = setTimeout(() => dispatch(update.timer.event), Number(update.timer.delay));

    switch (update.effect) {
      case "read":
        return current()
          .finally(() => clearTimeout(timer))
          .then(
            (remote) => dispatch("loaded", { remote }),
            ({ name, message }) => dispatch("unavailable", { name, message }),
          );
      case "write": {
        clearTimeout(timer);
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
  form.oninput = ({ target, isComposing }) => {
    clearTimeout(timer);
    dispatch(target === tags ? "typing" : "edit", { composing: isComposing });
  };

  tags.onblur = () => {
    clearTimeout(timer);
    dispatch("blur");
  };

  dialog.onclick = ({ target }) => {
    if (target.matches('button[type="button"], #discard-edit button')) dispatch(target.value);
  };

  form.onsubmit = (event) => {
    event.preventDefault();
    event.stopPropagation();
    dispatch("submit");
  };

  dialog.showModal();
  await dispatch("open");
}
