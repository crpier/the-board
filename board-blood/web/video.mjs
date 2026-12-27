import { applyControls } from "../platform/dom.mjs";
import { preference } from "./preferences.mjs";

export function attachPlayer(board, video, signal, togglePlayback, shareSound) {
  const player = video.closest(".player");
  const [toggle, sound, screen] = player.querySelectorAll(".transport button");
  const [seek, volume] = player.querySelectorAll("input");
  const output = player.querySelector("output");
  const status = player.querySelector(".media-status");
  const retry = status.querySelector("button");
  const controls = { status, retry, label: status.querySelector("span") };
  const note = player.querySelector(".player-note");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const bindings = board.plan("video-bindings", "");
  let frame, noteTimer, bufferTimer, adjustmentTimer, cue;
  let lastTime = 0;

  function label(button, plan) {
    if (button.dataset.icon === plan.icon) return;
    button.dataset.icon = plan.icon;
    button.ariaLabel = button.title = plan.label;

    for (const path of button.querySelectorAll("[data-icon]"))
      path.toggleAttribute("hidden", path.dataset.icon !== plan.icon);
  }

  function fill(input, fraction) {
    input.parentElement.style.setProperty("--position", fraction);
  }

  function range(input, value, text, tip, maximum) {
    input.max = String(maximum);
    input.disabled = !maximum;
    input.value = String(value);
    input.ariaValueText = text;
    input.nextElementSibling.textContent = tip;
    fill(input, maximum ? value / maximum : 0);
  }

  // Keep the frame hot path local; the precise tip needs faster updates
  // than the browser's ~4Hz timeupdate only during an active adjustment.
  function paint() {
    if (
      seek.hasAttribute("data-adjusting") &&
      Math.abs(lastTime - video.currentTime) >= bindings.previewInterval
    )
      dispatch("timeupdate");
    else if (video.duration) fill(seek, video.currentTime / video.duration);
    frame = requestAnimationFrame(paint);
  }

  function clearAdjustments() {
    clearTimeout(adjustmentTimer);
    volume.removeAttribute("data-adjusting");
    seek.removeAttribute("data-adjusting");
  }

  function dispatch(event, extra, input = volume) {
    if (signal.aborted) return;

    const audio = bindings.audio.includes(event);

    const plan = board.plan(
      "video-event",
      JSON.stringify({
        event,
        paused: video.paused,
        muted: video.muted,
        volume: String(video.volume),
        time: String(video.currentTime),
        duration: String(video.duration),
        ready: video.readyState,
        failed: !!video.error,
        reduced: reduced.matches,
        full: document.fullscreenElement === player,
        wasFull: screen.dataset.icon === "exit",
        occupied: !!document.fullscreenElement,
        retryFocused: document.activeElement === retry,
        retryPending: retry.ariaDisabled === "true",
        ...extra,
      }),
      audio ? (preference("video-volume") ?? "") : "",
      audio ? (preference("audio") ?? "") : "",
    );

    render(plan, input);
    perform(plan);

    return plan.press;
  }

  function render(plan, input) {
    if (plan.focus) toggle.focus({ preventScroll: true });
    applyControls(controls, plan.controls);

    if (plan.note) {
      clearTimeout(noteTimer);
      clearTimeout(bufferTimer);
      note.textContent = plan.note.message;

      if (plan.note.dismiss) noteTimer = setTimeout(() => dispatch("clear"), plan.note.dismiss);
    }

    if (plan.wait) {
      clearTimeout(bufferTimer);
      bufferTimer = setTimeout(() => dispatch("buffering"), plan.wait);
    }

    if (plan.toggle) {
      label(toggle, plan.toggle);
      cancelAnimationFrame(frame);

      if (plan.animate) frame = requestAnimationFrame(paint);
    }

    if (plan.screen) {
      clearAdjustments();

      if (plan.reveal)
        screen.closest(".transport").scrollIntoView({ block: "nearest", behavior: "instant" });
      label(screen, plan.screen);
    }

    if (plan.freeze) {
      try {
        video.playbackRate = 0;
      } catch {
        // Some browsers only support live seeking.
      }
    }

    if (plan.reset != null) input.value = plan.reset;

    if (plan.clock) {
      const { position, preview, duration, label: clock } = plan.clock;
      lastTime = position;
      range(seek, position, preview, preview, duration);

      if (plan.clock.seek) video.currentTime = position;

      if (output.value !== clock) output.value = clock;
    }

    // Apply sound inside the gesture, before play() spends the activation.
    if (plan.audio) {
      const { level, percent, feedback, apply, muted, share, preference: consent } = plan.audio;
      label(sound, plan.audio);
      range(volume, level, percent, feedback, 1);

      if (apply && video.volume !== level) video.volume = level;

      if (apply && video.muted !== muted) video.muted = muted;

      if (share) shareSound(plan.audio);

      if (consent) preference("audio", consent);
    }

    if (plan.adjustment != null) {
      clearAdjustments();
      input.toggleAttribute("data-adjusting", true);

      if (plan.adjustment) adjustmentTimer = setTimeout(clearAdjustments, plan.adjustment);
    }
  }

  function perform(plan) {
    switch (plan.action) {
      case "reload":
        video.load();
        togglePlayback();
        break;
      case "toggle":
        cue?.remove();

        if (plan.cue) {
          cue = toggle.querySelector("svg").cloneNode(true);
          cue.classList.add("picture-cue");
          player.append(cue);
        }

        togglePlayback();
        dispatch("timeupdate");
        break;
      case "enter":
      case "exit": {
        const request =
          plan.action === "exit" ? document.exitFullscreen() : player.requestFullscreen();

        request.then(
          () => dispatch("fullscreenchange"),
          () => dispatch("denied"),
        );
      }
    }
  }

  // A native range can finish off-track. One listener lifetime per press
  // keeps an interrupted drag from affecting a later gesture.
  for (const input of [seek, volume]) {
    let press = null;

    function sample(event, pointer) {
      press = dispatch(
        event,
        {
          pointer: {
            press,
            seek: input === seek,
            value: input.value,
            x: pointer?.clientX,
            y: pointer?.clientY,
            touch: pointer?.pointerType === "touch",
          },
        },
        input,
      );
    }

    input.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0 || press) return;
      input.toggleAttribute("data-held", true);
      const rate = video.playbackRate;
      sample("down", event);
      const drag = new AbortController();
      const options = { signal: drag.signal, capture: true };

      function release(end) {
        if (end.pointerId !== undefined && end.pointerId !== event.pointerId) return;
        drag.abort();
        input.removeAttribute("data-held");

        if (input === seek && !video.playbackRate) video.playbackRate = rate;

        if (end.type !== "pointerup") clearAdjustments();
        sample(end.type === "pointerup" ? "commit" : "cancel");
      }

      window.addEventListener("pointerup", release, options);
      window.addEventListener("pointercancel", release, options);
      window.addEventListener("blur", release, { signal: drag.signal });
      signal.addEventListener("abort", release, options);
    };

    input.onpointermove = (event) => {
      if (press && !press.horizontal) sample("moveRange", event);
    };

    input.oninput = () => sample("input");
  }

  toggle.ariaDescription = video.ariaLabel;
  screen.hidden = !document.fullscreenEnabled;
  const playback = () => dispatch("playback");

  for (const [action, node] of Object.entries({ toggle, sound, screen, retry, picture: video }))
    node.addEventListener("click", () => dispatch(action), { signal });

  for (const event of bindings.media)
    video.addEventListener(event, () => dispatch(event), { signal });
  reduced.addEventListener("change", playback, { signal });
  document.addEventListener("fullscreenchange", () => dispatch("fullscreenchange"), { signal });
  player.addEventListener("pointerdown", clearAdjustments, { signal });
  signal.addEventListener(
    "abort",
    () => {
      cancelAnimationFrame(frame);
      clearAdjustments();
      clearTimeout(noteTimer);
      clearTimeout(bufferTimer);
    },
    { once: true },
  );
  dispatch("mount");

  return { setSound: (shared) => dispatch("shared", { shared }), playback };
}
