import { guardEditor, restoreAction } from "./editor-session.mjs";
import { labelCard } from "./interactions.mjs";
import { attachTags } from "./navigation.mjs";

export async function details(board, article, mutate, visit, checkViewer) {
  const id = article.dataset.post;
  article.insertAdjacentHTML("beforeend", board("edit-dialog", ""));
  const dialog = article.querySelector("dialog");
  const form = dialog.querySelector("form");
  const fields = form.querySelector("fieldset");
  const cancel = dialog.querySelector('[value="cancel"]');
  const save = form.querySelector('[value="save"]');
  const message = dialog.querySelector("[role=status]");
  save.setAttribute("aria-describedby", message.id);
  const conflict = dialog.querySelector("#conflicts");
  const discard = dialog.querySelector("#discard-edit");
  const { title, tags } = form.elements;
  const reload = form.querySelector('[value="reload"]');
  let base;
  let latest;
  let focused = title;
  let phase = "loading";
  let retry;
  let pause;

  const guard = guardEditor(board, dialog, visit, departure, close);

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
      String(image?.ariaHidden === "true"),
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
    attachTags(links, board);
    article.querySelector(":scope > .tags").replaceWith(links);

    return rows[0];
  }

  function savePlan(next = phase) {
    return JSON.parse(board("detail-save", next, String(Boolean(retry)), String(!save.disabled)));
  }

  function departure() {
    const { exit } = savePlan();

    return exit === "draft" ? plan().exit : exit;
  }

  function plan(action = conflict.hidden ? "edit" : "conflict") {
    return JSON.parse(
      board(
        "details-state",
        action,
        base.title,
        base.tags,
        title.value,
        tags.value,
        latest?.title ?? "",
        latest?.tags ?? "",
      ),
    );
  }

  function refresh(result = plan()) {
    save.disabled = !result.save;
    tags.setAttribute("aria-invalid", String(result.invalid));
    dialog.dataset.state = result.invalid ? "error" : phase;

    if (message.textContent !== result.message) message.textContent = result.message;
  }

  function close() {
    const action = departure();

    if (action === "wait") return;

    if (action === "leave") return dialog.close();

    if (!discard.hidden) return;
    form.inert = true;
    const [draftTitle, draftTags] = discard.querySelectorAll("dd");
    draftTitle.textContent = title.value || "—";
    draftTags.textContent = tags.value || "—";
    discard.hidden = false;
    discard.querySelector("button").focus();
  }

  function resume() {
    guard.stay();
    discard.hidden = true;
    form.inert = false;

    if (conflict.hidden) focused.focus();
    else conflict.querySelector("strong").focus();
  }

  dialog.oncancel = (event) => {
    event.preventDefault();

    if (discard.hidden) close();
    else resume();
  };

  dialog.onclose = () => {
    dialog.remove();

    clearTimeout(pause);

    if (!visit.aborted && !guard.leaving) restoreAction(id, "edit");
  };

  form.addEventListener("focusin", (event) => {
    if (event.target.matches("input")) focused = event.target;
  });

  form.oninput = (event) => {
    clearTimeout(pause);

    if (event.target !== tags) return refresh();
    refresh(plan("typing"));

    if (!event.isComposing)
      pause = setTimeout(() => refresh(), Number(board("editor-deadline", "tag-pause")));
  };

  tags.onblur = () => {
    clearTimeout(pause);

    if (phase === "edit" || phase === "review") refresh();
  };

  cancel.onclick = close;
  discard.onclick = (event) => {
    if (event.target.value === "discard") guard.discard();

    if (event.target.value === "keep") resume();
  };

  function compare() {
    const result = plan("conflict");
    const { field, values } = result;

    if (title.value !== values.title) title.value = values.title;

    if (tags.value !== values.tags) tags.value = values.tags;
    const [saved, local] = conflict.querySelectorAll("bdi");
    fields.inert = Boolean(field);
    conflict.hidden = !field;

    if (field) {
      saved.textContent = latest[field] || "—";
      local.textContent = values[field] || "—";
      conflict.querySelector("strong").textContent = `The saved ${field} changed`;
      conflict.querySelector('[value="latest"]').textContent = `Use latest ${field}`;
      conflict.querySelector('[value="mine"]').textContent = `Keep my ${field}`;
      conflict.querySelector(".comparison").scrollTop = 0;
      conflict.querySelector("#compare-note").textContent = result.message;
      conflict.querySelector("strong").focus();
    } else {
      saved.textContent = local.textContent = "";
      base = latest;
      phase = "edit";

      if (!fields.disabled) focused.focus();
    }

    refresh(result);
  }

  conflict.onclick = (event) => {
    if (!event.target.matches("button")) return;
    const { field, values } = plan(event.target.value);

    if (!field) return;
    const input = form.elements[field];

    if (input.value !== values[field]) input.value = values[field];
    // Advance only this field's baseline. The next comparison still needs
    // the original version of any other field edited in both windows.
    base = { ...base, [field]: latest[field] };
    compare();
  };

  async function submit() {
    const { submit } = savePlan();

    if (submit === "ignore") return;
    const data = submit === "retry" ? retry : new FormData(form);
    data.set("old_title", base.title);
    data.set("old_tags", base.tags);
    phase = dialog.dataset.state = "saving";
    dialog.querySelector("h2").focus({ preventScroll: true });
    save.disabled = cancel.disabled = fields.disabled = true;
    const pending = savePlan();
    save.textContent = pending.label;
    message.textContent = pending.message;

    try {
      await mutate("edit", id, data);
      dialog.close();

      if (!visit.aborted) restoreAction(id, "edit");
    } catch (error) {
      const state = board(
        "editor-failure",
        "details",
        String(error.status ?? 0),
        error.name,
        "false",
      );

      const next = savePlan(state);
      retry = next.freeze ? data : null;
      title.readOnly = tags.readOnly = next.freeze;
      save.textContent = next.label;
      cancel.textContent = next.cancel;

      if (state === "conflict") {
        try {
          latest = await current();
        } catch (readError) {
          phase = "edit";
          dialog.dataset.state = "error";
          throw readError;
        }

        phase = next.phase;
        compare();
      } else {
        phase = next.phase;
        dialog.dataset.state = "error";
        message.textContent = next.message || error.message;
      }
    } finally {
      cancel.disabled = fields.disabled = false;

      if (conflict.hidden) save.disabled = !retry && !plan().save;

      if (dialog.open) {
        if (!conflict.hidden) conflict.querySelector("strong").focus();
        else if (retry) save.focus();
        else focused.focus();
      }
    }
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    event.stopPropagation();

    submit().catch((error) => {
      message.textContent = error.message;
    });
  };

  async function load() {
    if (reload.ariaDisabled === "true") return;

    const loading = () => {
      dialog.dataset.state = "loading";
      message.textContent = "Loading current details…";
    };

    // Keep retry focus until the read resolves. Don't flash a new
    // skeleton or move through the heading for a fast response.
    let progress;

    if (reload.hidden) {
      loading();
      dialog.querySelector("h2").focus();
    } else {
      reload.ariaDisabled = "true";
      progress = setTimeout(loading, Number(board("editor-deadline", "progress")));
    }

    try {
      base = await current();
      phase = "edit";
      reload.hidden = true;
      save.hidden = false;
      title.value = base.title;
      tags.value = base.tags;
      fields.disabled = false;
      refresh();

      if (document.activeElement !== cancel) title.focus();
    } catch (error) {
      if (!dialog.open) return;
      message.textContent = error.name === "TimeoutError" ? "Loading timed out." : error.message;
      dialog.dataset.state = "unavailable";
      reload.setAttribute("aria-describedby", message.id);
      reload.hidden = false;
      save.hidden = true;

      if (document.activeElement !== cancel) reload.focus();
    } finally {
      clearTimeout(progress);
      reload.removeAttribute("aria-disabled");
    }
  }

  reload.onclick = load;
  dialog.showModal();
  await load();
}
