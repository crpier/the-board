import { applyControls, listen } from "../platform/dom.mjs";
import { bindCommands } from "../platform/effects.mjs";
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
  const nodes = { player, toggle, sound, screen, retry, video, seek, reduced, document };
  const ranges = { seek, volume };

  const timers = {},
    presses = {},
    drags = {};

  let frame, cue;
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

  function track(target, events) {
    const input = ranges[target];

    return listen(
      { input, window },
      events,
      (event, e) =>
        dispatch(event, {
          pointer: {
            target,
            press: presses[target],
            value: input.value,
            id: e.pointerId,
            primary: e.isPrimary,
            button: e.button,
            x: e.clientX,
            y: e.clientY,
            touch: e.pointerType === "touch",
          },
        }),
      signal,
    );
  }

  function dispatch(event, extra) {
    if (signal.aborted && event !== "dispose") return;
    const audio = bindings.audio.includes(event);
    const target = extra?.pointer?.target;

    const plan = board.message("video-event", {
      sample: {
        event,
        rate: video.playbackRate,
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
      },
      savedVolume: audio ? (preference("video-volume") ?? "") : "",
      sessionAudio: audio ? (preference("audio") ?? "") : "",
    });

    if (target) presses[target] = plan.press;

    for (const command of plan.commands) apply(command, target);
  }

  const apply = bindCommands({
    Focus: () => toggle.focus({ preventScroll: true }),
    Controls: ({ changes }) => applyControls(controls, changes),
    Label: ({ target, control }) => label(nodes[target], control),
    Animate({ active }) {
      cancelAnimationFrame(frame);

      if (active) frame = requestAnimationFrame(paint);
    },
    Reveal: () =>
      screen.closest(".transport").scrollIntoView({ block: "nearest", behavior: "instant" }),
    Note({ message }) {
      note.textContent = message;
    },
    Timer({ event, delay }) {
      clearTimeout(timers[event]);

      if (delay) timers[event] = setTimeout(() => dispatch(event), delay);
    },
    Clock({ clock: { position, preview, duration, label: clock } }) {
      lastTime = position;
      range(seek, position, preview, preview, duration);

      if (output.value !== clock) output.value = clock;
    },
    Seek({ position }) {
      video.currentTime = position;
    },
    Volume: ({ level, percent, feedback }) => range(volume, level, percent, feedback, 1),
    Level({ level }) {
      video.volume = level;
    },
    Mute({ muted }) {
      video.muted = muted;
    },
    Share: ({ shared }) => shareSound(shared),
    Consent: ({ choice }) => preference("audio", choice),
    Adjust({ target }) {
      for (const [name, input] of Object.entries(ranges))
        input.toggleAttribute("data-adjusting", name === target);
    },
    Track({ events }, target) {
      drags[target]?.();
      drags[target] = track(target, events);
      ranges[target].toggleAttribute("data-held", true);
    },
    Release({ target }) {
      drags[target]();
      delete drags[target];
      ranges[target].removeAttribute("data-held");
    },
    Rate({ rate }) {
      try {
        video.playbackRate = rate;
      } catch {
        // Some browsers only support live seeking.
      }
    },
    Reset({ value }, target) {
      ranges[target].value = value;
    },
    Load: () => video.load(),
    Toggle: () => togglePlayback(),
    Cue({ show }) {
      cue?.remove();

      if (!show) return;
      cue = toggle.querySelector("svg").cloneNode(true);
      cue.classList.add("picture-cue");
      player.append(cue);
    },
    Dispatch: ({ event }) => dispatch(event),
    Fullscreen({ enter }) {
      const request = enter ? player.requestFullscreen() : document.exitFullscreen();
      request.then(
        () => dispatch("fullscreenchange"),
        () => dispatch("denied"),
      );
    },
  });

  toggle.ariaDescription = video.ariaLabel;
  screen.hidden = !document.fullscreenEnabled;
  listen(nodes, bindings.events, (event) => dispatch(event), signal);

  for (const name of Object.keys(ranges)) track(name, bindings.ranges);
  signal.addEventListener(
    "abort",
    () => dispatch("dispose", { heldSeek: presses.seek, heldVolume: !!presses.volume }),
    { once: true },
  );
  dispatch("mount");

  return {
    setSound: (shared) => dispatch("shared", { shared }),
    playback: () => dispatch("playback"),
  };
}
