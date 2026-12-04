import { slideAt, captionAt, sharedTime } from "./tutorial-timing.js";
const $ = (selector) => document.querySelector(selector);
const lang =
  new URLSearchParams(location.search).get("lang") === "de" ? "de" : "en";
const sharedMode = new URLSearchParams(location.search).get("sync") === "1";
let roomSync = null,
  roomHost = false,
  soundOverride = null,
  requestedPlaying = false,
  roomAutoplay = false,
  localPlayback = false,
  playAttempt = 0;
const text = {
  en: {
    skip: "Skip tutorial",
    sharedSkip: "Skip for everyone",
    controlled: "The host controls this shared tutorial",
    enableSound: "Enable sound / play",
    watchTv: "Eyes on the big screen.",
    watchTvText:
      "TV mode is on. The tutorial plays automatically on the host screen.",
    playHere: "Play on this device",
    mute: "Mute",
    play: "Play",
    start: "Start tutorial",
    pause: "Pause",
    previous: "Previous",
    next: "Next",
    done: "Let’s play",
    narration: "German narration / German subtitles",
    reading: "Read at your own pace with the arrows. Audio is optional.",
    seek: "Playback position",
    captions: "Subtitles",
    error: "The narration could not be played. You can still read every slide.",
    loadError: "The tutorial could not be loaded. Close it and try again.",
    ready: "Ready?",
    judge: "Memeinator",
    players: "Players",
    point: "+1 point",
    submit: "Submit meme",
    choose: "Choose a prompt",
    example: "Alex when the Wi-Fi stops working",
    saved: "SAVED",
    tv: "TV MODE",
    noSubmission: "Judges only. No submissions.",
  },
  de: {
    skip: "Anleitung überspringen",
    sharedSkip: "Für alle überspringen",
    controlled: "Der Host steuert diese gemeinsame Anleitung",
    enableSound: "Ton / Wiedergabe aktivieren",
    watchTv: "Augen auf den großen Bildschirm.",
    watchTvText:
      "Der TV-Modus ist an. Die Anleitung startet automatisch auf dem Host-Bildschirm.",
    playHere: "Auf diesem Gerät abspielen",
    mute: "Stumm",
    play: "Abspielen",
    start: "Anleitung starten",
    pause: "Pause",
    previous: "Zurück",
    next: "Weiter",
    done: "Los geht’s",
    narration: "Deutsche Erzählung / deutsche Untertitel",
    reading: "Mit den Pfeilen liest du in deinem Tempo. Der Ton ist optional.",
    seek: "Wiedergabeposition",
    captions: "Untertitel",
    error:
      "Die Erzählung konnte nicht abgespielt werden. Du kannst alle Folien trotzdem lesen.",
    loadError:
      "Die Anleitung konnte nicht geladen werden. Schließe sie und versuche es erneut.",
    ready: "Bereit?",
    judge: "Memeinator",
    players: "Spieler",
    point: "+1 Punkt",
    submit: "Meme abgeben",
    choose: "Wähle ein Thema",
    example: "Alex, wenn das WLAN ausfällt",
    saved: "GESPEICHERT",
    tv: "TV-MODUS",
    noSubmission: "Wählt das beste Meme. Gibt keines ab.",
  },
}[lang];
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const crown =
  '<svg viewBox="0 0 160 110" aria-hidden="true"><path d="M20 88 8 24l42 27L80 8l30 43 42-27-12 64Z" fill="#ffd23f" stroke="currentColor" stroke-width="6" stroke-linejoin="round"/><path d="M20 100h120" stroke="currentColor" stroke-width="7"/></svg>';
const duck =
  '<svg viewBox="0 0 80 64" aria-hidden="true"><path d="M15 31c-9 27 44 38 55 9-14 8-24 0-24-9 0-7 9-7 9-17C55-1 30-2 28 15c-1 8 3 12-1 15Z" fill="#ffd23f" stroke="currentColor" stroke-width="2"/><path d="m53 13 15 7-15 5" fill="#fa754c" stroke="currentColor" stroke-width="2"/><circle cx="43" cy="12" r="3"/></svg>';
const playIcon =
  '<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" stroke-width="3"/><path d="m39 27 34 23-34 23Z" fill="currentColor"/></svg>';
const platforms =
  '<div class="platforms"><span>YouTube</span><span>TikTok</span><span>X / Twitter</span><span>Reddit</span></div>';
function visual(id) {
  switch (id) {
    case "welcome":
      return `<div class="duck-art">${duck}<span class="stamp">PARTY STARTER</span></div>`;
    case "collection":
      return `<div class="saved-memes"><div class="saved-label">${text.saved}</div><div class="meme-stack"><span>POV:</span>${playIcon}<b>what just happened</b></div>${platforms}</div>`;
    case "crown":
      return `<div class="crown-art">${crown}<b>${text.judge}</b><span>${text.noSubmission}</span><div class="versus">? <span>/</span> Christian</div></div>`;
    case "roles":
      return `<div class="cast"><div class="character"><span>?</span><b>?</b></div><div class="character crowned">${crown}<span>C</span><b>Christian</b></div></div>`;
    case "prompt":
      return `<div class="mock-prompt"><span>THE PROMPT</span><p>${text.example}</p><div class="name-slot">Alex</div><span class="mock-button">${text.choose}</span></div>`;
    case "submit":
      return `<div class="link-art"><span>${text.players}</span><p>https://youtu.be/<br><strong>your-best-meme</strong></p><span class="mock-button">${text.submit}</span>${platforms}</div>`;
    case "watch":
      return `<div class="tv-art"><span>${text.tv}</span><div>${playIcon}</div><i></i><div class="phone-pair"><span>01</span><span>02</span><span>03</span></div></div>`;
    case "winner":
      return `<div class="winner-art">${crown}<strong>${text.point}</strong><span>Alex</span><p>${text.ready}</p></div>`;
    default:
      return "";
  }
}
const audio = $("#narration");
let data,
  index = -1,
  pendingSeek = null,
  started = false,
  closed = false;
const format = (time) =>
  `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
function close() {
  if (sharedMode) {
    requestControl("skip");
    return;
  }
  if (closed) return;
  closed = true;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  if (window.parent !== window)
    window.parent.postMessage(
      { type: "whatdaduck-tutorial-close" },
      location.origin,
    );
  else location.href = "/";
}
$("#exit").onclick = close;
$("#done").onclick = close;
document.documentElement.lang = lang;
for (const [id, key] of [
  ["exit", "skip"],
  ["play", "start"],
  ["previous", "previous"],
  ["next", "next"],
  ["done", "done"],
  ["narration-label", "narration"],
  ["reading-note", "reading"],
])
  $("#" + id).textContent = text[key];
$("#seek").setAttribute("aria-label", text.seek);
$("#captions").setAttribute("aria-label", text.captions);
function renderSlide(next) {
  if (index === next) return;
  index = next;
  const slide = data.slides[index];
  $("#slide").className = `slide slide-${slide.id}`;
  $("#slide").innerHTML =
    `<div class="slide-copy"><div class="kicker">${escape(slide.kicker[lang])}</div><h1>${escape(slide.title[lang])}</h1><p>${escape(slide.body[lang])}</p><div class="rule-note">${escape(slide.note[lang])}</div></div><div class="slide-visual">${visual(slide.id)}</div>`;
  $("#counter").textContent = `${index + 1} / ${data.slides.length}`;
  $("#previous").disabled = index === 0 || (sharedMode && !roomHost);
  $("#next").disabled =
    index === data.slides.length - 1 ||
    (sharedMode &&
      (!roomHost ||
        (roomSync && data.slides[index + 1]?.at >= roomSync.duration)));
  $("#done").hidden = sharedMode || index !== data.slides.length - 1;
  for (const [i, button] of [...$("#chapters").children].entries()) {
    button.setAttribute("aria-current", i === index ? "step" : "false");
  }
}
function update() {
  if (!data || closed) return;
  const time = roomSync ? sharedTime(roomSync) : audio.currentTime || 0;
  renderSlide(slideAt(data.slides, time));
  const cue = captionAt(data.captions, time);
  $("#speaker").textContent = cue?.speaker || "";
  $("#caption").textContent = cue?.text || "";
  $("#seek").value = String(time);
  $("#elapsed").textContent = format(time);
  if (sharedMode && roomSync) {
    $("#play").textContent = roomSync.paused ? text.play : text.pause;
    return;
  }
  $("#play").textContent = audio.paused
    ? started
      ? text.play
      : text.start
    : text.pause;
}
function seek(time) {
  if (sharedMode) {
    requestControl("seek", Math.min(time, roomSync?.duration || data.duration));
    return;
  }
  const value = Math.max(0, Math.min(time, data.duration));
  if (audio.readyState > 0) {
    try {
      audio.currentTime = value;
    } catch {
      pendingSeek = value;
    }
  } else pendingSeek = value;
  renderSlide(slideAt(data.slides, value));
  $("#elapsed").textContent = format(value);
  $("#seek").value = String(value);
  const cue = captionAt(data.captions, value);
  $("#speaker").textContent = cue?.speaker || "";
  $("#caption").textContent = cue?.text || "";
}
$("#play").onclick = async () => {
  if (!data) return;
  if (sharedMode) {
    requestControl(roomSync?.paused ? "play" : "pause");
    return;
  }
  if (!audio.paused) {
    audio.pause();
    return;
  }
  if (audio.ended) seek(0);
  try {
    await audio.play();
    started = true;
    update();
  } catch {
    $("#reading-note").textContent = text.error;
  }
};
$("#previous").onclick = () => seek(data.slides[Math.max(0, index - 1)].at);
$("#next").onclick = () =>
  seek(data.slides[Math.min(data.slides.length - 1, index + 1)].at);
$("#seek").oninput = (e) => {
  if (data) seek(Number(e.target.value));
};
$("#captions").onclick = () => {
  const show = $("#captions").getAttribute("aria-pressed") !== "true";
  $("#captions").setAttribute("aria-pressed", String(show));
  $(".caption-panel").classList.toggle("captions-hidden", !show);
};
audio.addEventListener("loadedmetadata", () => {
  if (roomSync) {
    synchronizeMedia(true);
    return;
  }
  if (pendingSeek !== null) {
    audio.currentTime = pendingSeek;
    pendingSeek = null;
  }
});
for (const event of ["timeupdate", "seeked", "play", "pause", "ended"])
  audio.addEventListener(event, update);
audio.addEventListener("error", () => {
  if (!closed) $("#reading-note").textContent = text.error;
});
window.addEventListener("pagehide", () => audio.pause());
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    close();
    return;
  }
  if (!data || ["INPUT", "BUTTON", "A"].includes(e.target.tagName)) return;
  if (e.key === "ArrowRight") {
    $("#next").click();
    e.preventDefault();
  }
  if (e.key === "ArrowLeft") {
    $("#previous").click();
    e.preventDefault();
  }
  if (e.code === "Space") {
    $("#play").click();
    e.preventDefault();
  }
});
try {
  const response = await fetch("/tutorial-data.json");
  if (!response.ok) throw Error("Missing tutorial");
  data = await response.json();
  audio.src = data.audio;
  $("#seek").max = String(data.duration);
  $("#duration").textContent = format(Math.ceil(data.duration));
  $("#chapters").innerHTML = data.slides
    .map(
      (s, i) =>
        `<button type="button" aria-label="${i + 1}: ${escape(s.title[lang])}" data-slide="${i}"><span></span></button>`,
    )
    .join("");
  for (const button of $("#chapters").children)
    button.onclick = () => seek(data.slides[Number(button.dataset.slide)].at);
  $("#play").disabled = false;
  renderSlide(0);
  update();
  if (sharedMode) {
    configureSharedControls();
    window.parent.postMessage(
      { type: "whatdaduck-tutorial-ready" },
      location.origin,
    );
  }
} catch {
  $("#slide").textContent = text.loadError;
  for (const id of ["previous", "next", "seek"]) $("#" + id).disabled = true;
}

function requestControl(action, position) {
  if (!roomHost) return;
  window.parent.postMessage(
    { type: "whatdaduck-tutorial-control", action, position },
    location.origin,
  );
}
function configureSharedControls() {
  const waiting = !roomAutoplay && !localPlayback;
  document.body.classList.toggle("tv-waiting", waiting);
  $("#tv-waiting").hidden = !waiting;
  $("#tv-title").textContent = text.watchTv;
  $("#tv-note").textContent = text.watchTvText;
  $("#play-here").textContent = text.playHere;
  const limit = roomSync?.duration || data.duration;
  $("#seek").max = String(limit);
  $("#duration").textContent = format(Math.ceil(limit));
  $("#exit").textContent = roomHost ? text.sharedSkip : text.controlled;
  $("#exit").disabled = !roomHost;
  $("#play").hidden = !roomHost;
  $("#previous").hidden = !roomHost;
  $("#next").hidden = !roomHost;
  $("#seek").disabled = !roomHost;
  $("#reading-note").textContent = text.controlled;
  $("#done").hidden = true;
  $("#sound").hidden = false;
  $("#sound").textContent =
    audio.muted || (audio.paused && !roomSync?.paused)
      ? text.enableSound
      : text.mute;
  for (const button of $("#chapters").children)
    button.disabled =
      !roomHost || data.slides[Number(button.dataset.slide)].at >= limit;
  $("#previous").disabled = index <= 0 || !roomHost;
  $("#next").disabled =
    index >= data.slides.length - 1 ||
    !roomHost ||
    data.slides[index + 1]?.at >= limit;
}
function synchronizeMedia(force = false) {
  if (!roomSync || !data || closed) return;
  const target = sharedTime(roomSync);
  const mediaTarget =
    audio.loop && audio.duration > 0
      ? target % audio.duration
      : Math.min(target, Math.max(0, audio.duration - 0.01));
  const drift = Math.abs(audio.currentTime - mediaTarget);
  if (audio.readyState > 0 && (drift > 0.6 || (force && drift > 0.05))) {
    try {
      audio.currentTime = mediaTarget;
    } catch {}
  }
  if (roomSync.paused || (!roomAutoplay && !localPlayback)) {
    playAttempt++;
    audio.pause();
    requestedPlaying = false;
  } else if (!requestedPlaying || force) {
    requestedPlaying = true;
    const attempt = ++playAttempt;
    audio.play().catch((error) => {
      if (
        attempt !== playAttempt ||
        roomSync.paused ||
        (!roomAutoplay && !localPlayback)
      )
        return;
      if (error.name === "AbortError") {
        requestedPlaying = false;
        return;
      }
      if (error.name === "NotAllowedError") {
        audio.muted = true;
        $("#sound").textContent = text.enableSound;
        audio.play().catch(() => {
          $("#reading-note").textContent = text.error;
        });
      } else $("#reading-note").textContent = text.error;
    });
  }
  update();
}
$("#play-here").onclick = () => {
  localPlayback = true;
  soundOverride = false;
  audio.muted = false;
  configureSharedControls();
  synchronizeMedia(true);
};
$("#sound").onclick = () => {
  soundOverride = audio.paused && !roomSync?.paused ? false : !audio.muted;
  audio.muted = soundOverride;
  $("#sound").textContent = audio.muted ? text.enableSound : text.mute;
  if (roomSync && !roomSync.paused) synchronizeMedia(true);
};
window.addEventListener("message", (event) => {
  if (
    !sharedMode ||
    !data ||
    event.source !== window.parent ||
    event.origin !== location.origin ||
    event.data?.type !== "whatdaduck-tutorial-sync"
  )
    return;
  const p = event.data.playback;
  if (
    !p ||
    ![p.position, p.startedAt, p.duration, p.clockOffset].every(
      Number.isFinite,
    ) ||
    typeof p.paused !== "boolean"
  )
    return;
  roomSync = p;
  roomHost = event.data.host === true;
  roomAutoplay = event.data.autoplay === true;
  audio.loop = data.duration < 15;
  audio.muted = soundOverride === null ? false : soundOverride;
  configureSharedControls();
  synchronizeMedia(true);
});
setInterval(() => {
  if (roomSync) synchronizeMedia();
}, 250);
