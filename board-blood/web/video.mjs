import { preference } from "./preferences.mjs";

export function attachPlayer(board, video, signal, togglePlayback, shareSound) {
  const player = video.closest(".player");
  const [toggle, sound, screen] = player.querySelectorAll(".transport button");
  const [seek, volume] = player.querySelectorAll("input");
  toggle.ariaDescription = video.ariaLabel;
  const output = player.querySelector("output");
  const status = player.querySelector(".media-status");
  const retry = status.querySelector("button");
  const note = player.querySelector(".player-note");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let frame, noteTimer, bufferTimer;

  function label(button, plan) {
    if (button.dataset.icon === plan.icon) return;
    button.dataset.icon = plan.icon;
    button.ariaLabel = button.title = plan.label;

    for (const path of button.querySelectorAll("[data-icon]"))
      path.toggleAttribute("hidden", path.dataset.icon !== plan.icon);
  }

  function feedback(event) {
    return JSON.parse(
      board("media-feedback", event, "video", String(video.readyState), String(!!video.error)),
    );
  }

  function notice(event) {
    clearTimeout(noteTimer);
    clearTimeout(bufferTimer);
    const plan = event && feedback(event);
    note.textContent = plan?.message ?? "";

    if (plan?.dismiss) noteTimer = setTimeout(() => notice(), plan.dismiss);
  }

  function update(event) {
    const plan = feedback(event);
    const pending = plan.reload === "video";

    // Keep retry in the tab order across a failed attempt. Move focus only
    // when the button is disappearing and still owns the user's focus.
    if (!plan.message && document.activeElement === retry) toggle.focus({ preventScroll: true });
    status.hidden = !plan.message;
    status.querySelector("span").textContent = plan.message;
    retry.hidden = !plan.retry && !pending;
    retry.ariaDisabled = String(pending);

    if (pending) {
      video.load();
      togglePlayback();
    }
  }

  retry.onclick = () => {
    if (retry.ariaDisabled !== "true") update("retry");
  };

  for (const name of ["loadeddata", "error"])
    video.addEventListener(
      name,
      () => {
        notice();
        update("observe");
        playback();
      },
      { signal },
    );

  // Ignore the short waits produced by normal startup and scrubbing.
  video.addEventListener(
    "waiting",
    () => {
      clearTimeout(bufferTimer);
      bufferTimer = setTimeout(() => notice("waiting"), 220);
    },
    { signal },
  );

  for (const name of ["playing", "pause", "emptied"])
    video.addEventListener(name, () => notice(), { signal });

  function playback() {
    label(
      toggle,
      JSON.parse(board("control-label", video.error ? "retry" : "play", String(!video.paused))),
    );
    cancelAnimationFrame(frame);

    if (!video.paused && !reduced.matches) frame = requestAnimationFrame(paint);
  }

  // Keep the thumb smooth without continuously rebuilding the clock. The
  // precise tip needs faster updates than the browser's ~4Hz timeupdate.
  let lastTime = 0;

  function paint() {
    if (seek.hasAttribute("data-adjusting") && Math.abs(lastTime - video.currentTime) >= 0.05)
      progress();
    else if (video.duration) fill(seek, video.currentTime / video.duration);
    frame = requestAnimationFrame(paint);
  }

  function fill(input, fraction) {
    input.parentElement.style.setProperty("--position", fraction);
  }

  function timeline(event, time) {
    const plan = JSON.parse(board("timeline", event, String(time), String(video.duration)));
    lastTime = plan.position;
    seek.max = String(plan.duration);
    seek.disabled = !plan.duration;
    seek.value = String(plan.position);
    seek.ariaValueText = plan.preview;
    seek.nextElementSibling.textContent = plan.preview;
    fill(seek, plan.duration ? plan.position / plan.duration : 0);

    if (plan.seek) video.currentTime = plan.position;

    if (output.value !== plan.label) output.value = plan.label;
  }

  function levelDisplay({ level, percent }) {
    volume.value = String(level);
    volume.ariaValueText = percent;
    volume.nextElementSibling.textContent = volume.ariaValueText;
    fill(volume, level);
  }

  function audio(action, level = video.volume) {
    const plan = JSON.parse(
      board(
        "sound",
        action,
        String(level),
        String(video.muted),
        preference("video-volume") ?? "",
        preference("audio") ?? "",
      ),
    );

    label(sound, plan);
    levelDisplay(plan);

    if (plan.apply) {
      video.volume = plan.level;
      video.muted = plan.muted;
    }

    // Broadcast deliberate choices only. An autoplay rejection mutes just
    // its own player, even if the browser queues volumechange afterwards.
    if (plan.share) shareSound(plan);

    if (plan.preference) preference("audio", plan.preference);
    volume.nextElementSibling.textContent = plan.feedback || volume.ariaValueText;
  }

  function fullscreen() {
    clearAdjustments();
    const full = document.fullscreenElement === player;

    // A rotation while fullscreen can leave the exit control below the
    // new fold. Preserve the existing scroll offset if it's still in view.
    if (!full && screen.dataset.icon === "exit" && !signal.aborted)
      screen.closest(".transport").scrollIntoView({ block: "nearest", behavior: "instant" });

    label(screen, JSON.parse(board("control-label", "screen", String(full))));
  }

  // A tap on the picture is far from the transport on a fullscreen display.
  // Briefly echo the action taken, not the next action on the button.
  let cue;
  toggle.onclick = video.onclick = (event) => {
    if (video.error) return retry.click();
    cue?.remove();

    if (event.currentTarget === video) {
      cue = toggle.querySelector("svg").cloneNode(true);
      cue.classList.add("picture-cue");
      player.append(cue);
    }

    // Apply sound inside the gesture, before play() spends the activation.
    if (video.paused) audio("play");
    togglePlayback();
    progress();
  };

  sound.onclick = () => {
    audio("toggle");
    showAdjustment(volume);
  };

  // A native touch tap may deliver input and pointerup in the same frame.
  let timer;

  function clearAdjustments() {
    clearTimeout(timer);
    volume.removeAttribute("data-adjusting");
    seek.removeAttribute("data-adjusting");
  }

  function showAdjustment(input, delay = 700) {
    clearAdjustments();
    input.toggleAttribute("data-adjusting", true);

    if (delay) timer = setTimeout(clearAdjustments, delay);
  }

  // Native ranges may finish off-track. Use one listener lifetime per press
  // so a completed or interrupted drag cannot affect the next gesture.
  function onRelease(pointer, finish) {
    const drag = new AbortController();
    const options = { signal: drag.signal, capture: true };

    function release(end) {
      if (end.pointerId !== undefined && end.pointerId !== pointer.pointerId) return;
      drag.abort();

      if (end.type !== "pointerup") clearAdjustments();
      finish(end.type === "pointerup");
    }

    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    window.addEventListener("blur", release, { signal: drag.signal });
    signal.addEventListener("abort", release, options);
  }

  player.addEventListener("pointerdown", clearAdjustments, { signal });

  function bindRange(input) {
    let press = null;

    function dispatch(event, pointer) {
      const plan = JSON.parse(
        board(
          "player-range",
          event,
          JSON.stringify(press),
          JSON.stringify({
            seek: input === seek,
            paused: video.paused,
            value: input.value,
            time: String(video.currentTime),
            x: pointer?.clientX ?? 0,
            y: pointer?.clientY ?? 0,
            touch: pointer?.pointerType === "touch",
          }),
        ),
      );

      press = plan.press;

      if (plan.freeze) {
        try {
          video.playbackRate = 0;
        } catch {
          // Some browsers only support live seeking.
        }
      }

      if (plan.action === "reset") input.value = plan.value;
      else if (plan.action === "sync") audio("sync");
      else if (plan.action) {
        if (input === seek) timeline(plan.action, plan.value);
        else audio(plan.action, plan.value);
      }

      if (plan.show) showAdjustment(input, plan.delay);
    }

    input.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0 || press) return;
      input.toggleAttribute("data-held", true);
      const rate = video.playbackRate;
      dispatch("down", event);
      onRelease(event, (committed) => {
        input.removeAttribute("data-held");

        if (input === seek && !video.playbackRate) video.playbackRate = rate;

        if (!signal.aborted) dispatch(committed ? "commit" : "cancel");
      });
    };

    input.onpointermove = (event) => {
      if (press && !press.horizontal) dispatch("move", event);
    };

    input.oninput = () => dispatch("input");
  }

  bindRange(seek);
  bindRange(volume);

  screen.hidden = !document.fullscreenEnabled;
  screen.onclick = () => {
    note.replaceChildren();

    const request = document.fullscreenElement
      ? document.exitFullscreen()
      : player.requestFullscreen();

    request.then(fullscreen, () => {
      if (!signal.aborted) notice("fullscreen");
    });
  };

  for (const name of ["play", "pause"]) video.addEventListener(name, playback, { signal });
  reduced.addEventListener("change", playback, { signal });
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

  // A pause can land between timeupdate ticks. Sync the range immediately
  // so the next keyboard seek starts from the paused frame.
  const progress = () => timeline("progress", video.currentTime);

  for (const name of ["timeupdate", "durationchange", "pause", "seeked", "emptied"])
    video.addEventListener(name, progress, { signal });
  video.addEventListener("volumechange", () => audio("sync"), { signal });
  document.addEventListener("fullscreenchange", fullscreen, { signal });
  playback();
  progress();
  audio("init");
  fullscreen();
  update("observe");

  // volumechange is queued by the browser. Reflect the shared level on
  // the slider in the same turn as the underlying media element.
  function setSound(plan) {
    levelDisplay(plan);
    const { level, muted } = plan;

    if (video.volume !== level) video.volume = level;

    if (plan.preference) {
      video.muted = muted;
      audio("shared");
    }
  }

  return { setSound, playback };
}
