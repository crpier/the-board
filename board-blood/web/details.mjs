import { applyControls, listen } from "../platform/dom.mjs";
import { InvalidMessage } from "./bridge.mjs";
import { guardEditor } from "./editor-session.mjs";
import { labelCard } from "./interactions.mjs";

export function details(board, article, mutate, visit, checkViewer) {
  const id = article.dataset.post;
  const mount = board.message("details-mount", { id });
  article.insertAdjacentHTML("beforeend", mount.html);
  const dialog = article.querySelector("dialog");
  const nodes = { dialog };

  for (const node of dialog.querySelectorAll("[data-detail]")) nodes[node.dataset.detail] = node;
  let session = mount.start.session;
  let timer;

  const guard = guardEditor(
    board,
    dialog,
    visit,
    () => plan({ event: "departure" }),
    { id, command: "edit" },
    () => dispatch({ event: "cancel" }),
  );

  guard.signal.addEventListener("abort", () => clearTimeout(timer));

  function plan({ rows, ...event }) {
    const local = { title: nodes.title.value, tags: nodes.tags.value };
    const cancelFocused = document.activeElement === nodes.cancel;

    const input = { id, local, cancelFocused, ...event };

    try {
      return board.message("details-event", { session, input, rows });
    } catch (error) {
      // A malformed read must release a pending conflict refresh just like a missing row.
      if (event.event !== "loaded" || !(error instanceof InvalidMessage)) throw error;

      return board.message("details-event", { session, input, rows: [] });
    }
  }

  function dispatch(input) {
    if (!dialog.open) return;
    const update = plan(input);
    session = update.session;

    return execute(update.effects);
  }

  function refresh(card) {
    const image = article.querySelector("img");
    const title = article.querySelector(".post-info :is(h1,h2,h3)");
    const heading = title.querySelector("a") ?? title;
    title.classList.toggle("sr-only", card.untitled);

    if (heading !== title) heading.tabIndex = card.untitled ? -1 : 0;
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

  const execute = guard.bind(
    {
      Refresh: ({ card }) => refresh(card),
      Render({ status, changes, clearTimer, timer: next }) {
        if (clearTimer) clearTimeout(timer);

        if (status) dialog.dataset.state = status;
        applyControls(nodes, changes);

        if (next) timer = setTimeout(() => dispatch({ event: next.event }), next.delay);
      },
      async Read({ url, deadline }) {
        const signal = AbortSignal.any([guard.signal, AbortSignal.timeout(deadline)]);
        const response = await fetch(url, { signal });

        if (!response.ok) return { event: "unavailable" };
        const { viewer, admin, rows } = await response.json();
        signal.throwIfAborted();
        const accepted = dialog.open && article.isConnected && checkViewer(viewer, admin);
        const paused = article.querySelector("img")?.ariaHidden === "true";

        return { event: "loaded", viewer: accepted ? viewer : "", paused, rows };
      },
      async Write({ fields }) {
        const data = new FormData();

        for (const [name, value] of Object.entries(fields)) data.set(name, value);
        await mutate("edit", id, data);

        return { event: "saved" };
      },
    },
    dispatch,
    ({ status, name, message }) => ({ event: "failed", status, name, message }),
  );

  listen(
    nodes,
    mount.bindings,
    (event, native) => dispatch({ event, composing: native.isComposing }),
    guard.signal,
  );
  dialog.showModal();

  return execute(mount.start.effects);
}
