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
    note.textContent = event ? feedback(event).message : "";

    if (event === "fullscreen") noteTimer = setTimeout(() => notice(), 2500);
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

  function levelDisplay(level) {
    volume.value = String(level);
    volume.ariaValueText = `${Math.round(level * 100)}%`;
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
    levelDisplay(plan.level);

    if (plan.apply) {
      video.volume = plan.level;
      video.muted = plan.muted;
    }

    // Broadcast deliberate choices only. An autoplay rejection mutes just
    // its own player, even if the browser queues volumechange afterwards.
    if (action !== "shared" && (plan.preference || plan.share))
      shareSound(plan.level, plan.preference ? plan.muted : undefined);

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

  function showAdjustment(input, held = false) {
    clearAdjustments();
    input.toggleAttribute("data-adjusting", true);

    if (!held) timer = setTimeout(clearAdjustments, input === seek && !video.paused ? 180 : 700);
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

  // Browsers can fire input on touch-down, before disambiguating a tap
  // from vertical scrolling. Defer that value until release or the first
  // native slider input during horizontal travel. No speculative seeks or
  // sound consent while the page is still deciding which gesture won.
  player.addEventListener("pointerdown", clearAdjustments, { signal });

  function bindRange(input, apply) {
    let contact;
    input.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0 || contact) return;
      const touch = event.pointerType === "touch";
      input.toggleAttribute("data-held", true);
      const rate = video.playbackRate;
      const start = video.currentTime;
      contact = {
        touch,
        horizontal: !touch,
        x: event.clientX,
        y: event.clientY,
        initial: input.value,
      };
      onRelease(event, (committed) => {
        const { target, preview } = contact;
        contact = undefined;
        input.removeAttribute("data-held");

        if (input === seek && !video.playbackRate) video.playbackRate = rate;

        if (signal.aborted || target === undefined) return;

        if (committed) {
          if (!preview || (touch && input === volume)) apply(target, false);
          showAdjustment(input);
        } else if (input === volume) audio("sync");
        else timeline(preview ? "seek" : "progress", preview ? start : video.currentTime);
      });
    };

    input.onpointermove = (event) => {
      if (contact && Math.abs(event.clientX - contact.x) > Math.abs(event.clientY - contact.y))
        contact.horizontal = true;
    };

    input.oninput = () => {
      const value = input.valueAsNumber;

      if (contact) {
        contact.target = value;

        if (!contact.horizontal) {
          input.value = contact.initial;

          return;
        }

        // Freeze the clock, not ownership. Release cannot restart playback
        // after pause or handoff. Some browsers only support live seeking.
        if (!contact.preview && input === seek && !video.paused) {
          try {
            video.playbackRate = 0;
          } catch {
            // Preserve native live seeking and cancellation.
          }
        }

        contact.preview = true;
      }

      apply(value, contact?.touch);
      showAdjustment(input, Boolean(contact));
    };
  }

  bindRange(seek, (value) => timeline("seek", value));
  bindRange(volume, (value, pending) => audio(pending ? "preview" : "volume", value));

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
  function setSound(level, muted) {
    levelDisplay(level);

    if (video.volume !== level) video.volume = level;

    if (muted !== undefined) {
      video.muted = muted;
      audio("shared");
    }
  }

  return { setSound, playback };
}
