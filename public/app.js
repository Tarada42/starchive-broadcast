(() => {
  "use strict";

  const state = {
    roster: [],
    selectedId: null,
    filter: "",
    offlineSort: "newest",
    detail: null,
    playing: false,
    mode: "live",
    currentSet: null,
    loadingRoster: true,
    rosterError: null,
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    liveList: $("live-list"),
    offlineList: $("offline-list"),
    liveCount: $("live-count"),
    offlineCount: $("offline-count"),
    offlineSort: $("offline-sort"),
    search: $("search"),
    rail: $("rail"),
    railToggle: $("rail-toggle"),
    railBody: $("rail-body"),
    stage: $("stage"),
    art: $("player-art"),
    playerMsg: $("player-msg"),
    playerMsgText: $("player-msg-text"),
    flagLive: $("flag-live"),
    flagGenre: $("flag-genre"),
    flagViewers: $("flag-viewers"),
    play: $("play"),
    skipBack: $("skip-back"),
    skipForward: $("skip-forward"),
    stop: $("stop"),
    progress: $("progress"),
    progressFill: $("progress-fill"),
    elapsed: $("elapsed"),
    volume: $("volume"),
    retry: $("retry"),
    title: $("dj-title"),
    meta: $("dj-meta"),
    twitchLink: $("twitch-link"),
    archiveLink: $("archive-link"),
    chanRow: $("chan-row"),
    chanAvatar: $("chan-avatar"),
    chanHandle: $("chan-handle"),
    chanBio: $("chan-bio"),
    tabs: [$("tab-home"), $("tab-about"), $("tab-videos")],
    panels: [$("panel-home"), $("panel-about"), $("panel-videos")],
    homeText: $("panel-home-text"),
    aboutBio: $("about-bio"),
    aboutFacts: $("about-facts"),
    aboutLinks: $("about-links"),
    videosLink: $("videos-link"),
    archiveList: $("archive-list"),
    chatTitle: $("chat-title"),
    chatState: $("chat-state"),
    chatFrame: $("chat-frame"),
    chatFallback: $("chat-fallback"),
  };

  const audio = new Audio();
  audio.preload = "none";
  audio.volume = Number(els.volume.value);

  const ARCHIVE_BASE = "https://starchive.streambox.space";
  const fmtTime = (s) => {
    const total = Math.max(0, Math.floor(s));
    const m = Math.floor(total / 60);
    const sec = String(total % 60).padStart(2, "0");
    return `${m}:${sec}`;
  };

  const relFromMs = (ms) => {
    if (!Number.isFinite(ms)) return "";
    const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.round(mins / 60);
    if (hours < 36) return `${hours} h ago`;
    const days = Math.round(hours / 24);
    if (days < 60) return `${days} days ago`;
    return `${Math.round(days / 30)} months ago`;
  };

  const relTime = (iso) => {
    if (!iso) return "";
    const then = new Date(iso).getTime();
    if (!Number.isFinite(then)) return "";
    const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.round(mins / 60);
    if (hours < 36) return `${hours} h ago`;
    return `${Math.round(hours / 24)} days ago`;
  };

  /* ---------------- rail ---------------- */

  function matches(dj) {
    if (!state.filter) return true;
    const q = state.filter.toLowerCase();
    return dj.id.toLowerCase().includes(q) || (dj.name || "").toLowerCase().includes(q);
  }

  function chanButton(dj, isLive) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `chan ${isLive ? "live" : "offline"}`;
    btn.dataset.id = dj.id;
    btn.setAttribute("aria-pressed", String(state.selectedId === dj.id));
    if (state.selectedId === dj.id) btn.classList.add("sel");

    const img = document.createElement("img");
    img.className = "avatar";
    img.alt = "";
    img.loading = "lazy";
    if (dj.avatar) img.src = dj.avatar;

    const meta = document.createElement("span");
    meta.className = "meta";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = dj.name || dj.id;
    const sub = document.createElement("span");
    sub.className = "sub";
    sub.textContent = isLive ? "on air" : (dj.lastSetAt ? `last set ${relFromMs(dj.lastSetAt)}` : "no archived sets");
    meta.append(name, sub);

    btn.append(img, meta);

    if (isLive) {
      const listeners = document.createElement("span");
      listeners.className = "listeners";
      listeners.textContent = Number.isFinite(dj.viewers) ? String(dj.viewers) : "";
      btn.append(listeners);
    }

    btn.addEventListener("click", () => select(dj.id));
    return btn;
  }

  function renderRail() {
    if (state.loadingRoster) {
      els.liveList.innerHTML = "";
      els.offlineList.innerHTML = "";
      for (let i = 0; i < 3; i += 1) {
        const sk = document.createElement("div");
        sk.className = "skeleton";
        els.offlineList.append(sk);
      }
      return;
    }

    const live = state.roster.filter((d) => d.live && matches(d));
    // Default order is "who was on last" (archive folder mtime); the header
    // select can switch to alphabetical without touching anything else.
    const offline = state.roster.filter((d) => !d.live && matches(d));
    if (state.offlineSort === "az" || state.offlineSort === "za") {
      const dir = state.offlineSort === "az" ? 1 : -1;
      offline.sort((a, b) => dir * (a.name || a.id).localeCompare(b.name || b.id, undefined, { sensitivity: "base" }));
    } else if (state.offlineSort === "oldest") {
      // DJs with no archived set are not "oldest" — they sink to the bottom.
      const key = (d) => (d.lastSetAt == null ? Number.POSITIVE_INFINITY : d.lastSetAt);
      offline.sort((a, b) => key(a) - key(b));
    } else {
      offline.sort((a, b) => (b.lastSetAt || 0) - (a.lastSetAt || 0));
    }

    els.liveList.innerHTML = "";
    els.offlineList.innerHTML = "";
    els.liveCount.textContent = String(live.length);
    els.offlineCount.textContent = String(offline.length);

    if (live.length === 0) {
      const li = document.createElement("li");
      li.className = "chan offline";
      li.style.cursor = "default";
      li.textContent = state.filter ? "No live DJ matches that search." : "Nobody is on air right now.";
      els.liveList.append(li);
    }
    for (const dj of live) {
      const li = document.createElement("li");
      li.append(chanButton(dj, true));
      els.liveList.append(li);
    }
    for (const dj of offline) {
      els.offlineList.append(chanButton(dj, false));
    }
  }

  /* ---------------- stage ---------------- */

  function setTabs(active) {
    els.tabs.forEach((tab, i) => {
      const on = i === active;
      tab.setAttribute("aria-selected", String(on));
      tab.classList.toggle("on", on);
      tab.tabIndex = on ? 0 : -1;
      els.panels[i].hidden = !on;
    });
  }

  function showPlayerMessage(text, showRetry = false) {
    els.playerMsgText.textContent = text || "";
    els.playerMsg.hidden = !text;
    if (!text) els.retry.hidden = true;
    else if (showRetry) els.retry.hidden = false;
  }

  function renderOfflineStage(dj) {
    showPlayerMessage(`${dj.name || dj.id} is off air. The room stays open.`);
    els.play.disabled = true;
    els.play.classList.remove("is-playing");
    els.play.setAttribute("aria-pressed", "false");
    els.progress.classList.remove("is-live");
    els.progressFill.style.width = "0";
    els.elapsed.textContent = "0:00";
    els.flagLive.hidden = true;
    els.flagViewers.hidden = true;
    stopAudio();
  }

  function renderLiveStage(dj, detail) {
    showPlayerMessage("");
    els.play.disabled = false;
    els.flagLive.hidden = false;
    const viewers = detail?.live?.viewers;
    els.flagViewers.textContent = Number.isFinite(viewers) ? `${viewers} watching` : "";
    els.flagViewers.hidden = !Number.isFinite(viewers);
    const genre = detail?.live?.game;
    els.flagGenre.textContent = genre || "";
    els.flagGenre.hidden = !genre;
    els.progress.classList.add("is-live");
  }

  function renderDetail(dj, detail) {
    // The Icecast roster decides who is on air; the profile API only decorates it.
    const live = Boolean(dj.live);
    const title = live && detail.live.title ? detail.live.title : (dj.name || dj.id);

    els.title.textContent = title;

    const metaBits = [];
    if (live) {
      if (Number.isFinite(detail.live.viewers)) metaBits.push(`${detail.live.viewers} watching`);
      if (detail.live.startedAt) metaBits.push(`on air since ${relTime(detail.live.startedAt)}`);
    } else {
      metaBits.push(dj.lastSetAt ? `last set ${relFromMs(dj.lastSetAt)}` : "offline");
    }
    if (detail?.createdAt) metaBits.push(`on Twitch since ${new Date(detail.createdAt).getFullYear()}`);
    els.meta.textContent = metaBits.join(" · ");

    els.chanHandle.textContent = `@${dj.id}`;
    const bio = detail?.bio || "";
    els.chanBio.textContent = bio || "No profile text yet.";
    if (detail?.avatar || dj.avatar) {
      els.chanAvatar.src = detail?.avatar || dj.avatar;
      els.chanAvatar.hidden = false;
    } else {
      els.chanAvatar.hidden = true;
    }
    const artUrl = detail?.avatar || dj.avatar;
    if (artUrl) {
      els.art.src = artUrl;
      els.art.hidden = false;
    } else {
      els.art.removeAttribute("src");
      els.art.hidden = true;
    }

    const twitch = detail?.socials?.twitch || `https://www.twitch.tv/${dj.twitch || dj.id}`;
    els.twitchLink.href = twitch;
    els.twitchLink.hidden = false;
    const archiveUrl = `${ARCHIVE_BASE}/${encodeURIComponent(dj.id)}/`;
    els.archiveLink.href = archiveUrl;
    els.archiveLink.hidden = false;
    els.videosLink.href = archiveUrl;

    els.homeText.textContent = live
      ? `${dj.name || dj.id} is on air now${detail.live.title ? `: “${detail.live.title}”` : "."} Tracklists and notes appear here when the DJ posts them.`
      : `${dj.name || dj.id} is offline. Past sets are in the archive; the chat stays open.`;

    // About panel: everything we actually know, nothing invented.
    els.aboutBio.textContent = bio || "This DJ has not written a profile yet.";
    els.aboutFacts.innerHTML = "";
    const facts = [
      ["Display name", detail?.name || dj.name || dj.id],
      ["Handle", `@${dj.id}`],
      ["Joined Twitch", detail?.createdAt ? new Date(detail.createdAt).toLocaleDateString("en-GB", { year: "numeric", month: "short" }) : "unknown"],
      ["Now", live ? `live${Number.isFinite(detail.live.viewers) ? ` · ${detail.live.viewers} watching` : ""}` : "offline"],
      ["Last set", dj.lastSetAt ? relFromMs(dj.lastSetAt) : "no recordings"],
      ["Archive", `${ARCHIVE_BASE.replace("https://", "")}/${dj.id}/`],
    ];
    for (const [k, v] of facts) {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      els.aboutFacts.append(dt, dd);
    }

    els.aboutLinks.innerHTML = "";
    const socials = detail?.socials || {};
    const entries = Object.entries(socials).filter(([, url]) => typeof url === "string" && /^https?:\/\//.test(url));
    if (entries.length === 0) {
      const li = document.createElement("li");
      li.textContent = "No social links published.";
      li.style.color = "var(--dim)";
      els.aboutLinks.append(li);
    }
    for (const [key, url] of entries) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = key;
      li.append(a);
      els.aboutLinks.append(li);
    }

    if (live) renderLiveStage(dj, detail);
    else renderOfflineStage(dj);

    loadArchive(dj);

    renderChat(dj, live);
  }

  /* ---------------- chat ---------------- */

  function renderChat(dj, live) {
    els.chatTitle.textContent = `${dj.name || dj.id} chat`;
    const login = dj.twitch || dj.id;
    if (!login) {
      els.chatFrame.hidden = true;
      els.chatFallback.hidden = false;
      els.chatFallback.textContent = "This DJ has no Twitch channel, so there is no chat.";
      els.chatState.textContent = "unavailable";
      els.chatState.previousElementSibling.classList.remove("on");
      return;
    }
    const src = `https://www.twitch.tv/embed/${encodeURIComponent(login)}/chat?parent=${encodeURIComponent(location.hostname)}&darkpopout`;
    if (els.chatFrame.src !== src) els.chatFrame.src = src;
    els.chatFrame.hidden = false;
    els.chatFallback.hidden = true;
    els.chatState.textContent = live ? "open" : "idle";
    els.chatState.previousElementSibling.classList.toggle("on", live);
  }

  /* ---------------- archive ---------------- */

  const archiveCache = new Map();

  function renderArchive(sets) {
    els.archiveList.innerHTML = "";
    if (!sets.length) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = "No recorded sets for this DJ yet.";
      els.archiveList.append(li);
      return;
    }
    for (const set of sets) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "set";
      if (state.currentSet && state.currentSet.id === set.id) btn.classList.add("playing");

      const icon = document.createElement("span");
      icon.className = "set-icon";
      icon.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="8,5 19,12 8,19"/></svg>';

      const body = document.createElement("span");
      body.className = "set-body";
      const title = document.createElement("span");
      title.className = "set-title";
      title.textContent = set.title || set.date || "Recording";
      const meta = document.createElement("span");
      meta.className = "set-meta";
      meta.textContent = set.size ? `${set.size} recording` : "recording";
      body.append(title, meta);

      btn.append(icon, body);
      btn.addEventListener("click", () => playSet(set));
      li.append(btn);
      els.archiveList.append(li);
    }
  }

  async function loadArchive(dj) {
    els.archiveList.innerHTML = "";
    const loading = document.createElement("li");
    loading.className = "muted";
    loading.textContent = "Loading sets…";
    els.archiveList.append(loading);

    if (archiveCache.has(dj.id)) {
      renderArchive(archiveCache.get(dj.id));
      return;
    }
    try {
      const res = await fetch(`/api/archive/${encodeURIComponent(dj.id)}`);
      if (!res.ok) throw new Error(`archive ${res.status}`);
      const sets = await res.json();
      archiveCache.set(dj.id, sets);
      if (state.selectedId === dj.id) renderArchive(sets);
    } catch (err) {
      if (state.selectedId !== dj.id) return;
      els.archiveList.innerHTML = "";
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = "The archive could not be loaded right now.";
      els.archiveList.append(li);
    }
  }

  function playSet(set) {
    if (!set?.url) return;
    state.mode = "archive";
    state.currentSet = set;
    els.play.disabled = false;
    els.flagLive.hidden = true;
    els.flagGenre.textContent = "REPLAY";
    els.flagGenre.hidden = false;
    els.flagViewers.hidden = true;
    els.progress.classList.remove("is-live");
    els.title.textContent = set.title || "Recording";
    showPlayerMessage("");
    if (startTimer) clearTimeout(startTimer);
    startTimer = setTimeout(() => {
      if (!state.playing) markFailed("The recording did not start. Press retry.");
    }, 6000);
    audio.src = set.url;
    updateTransport();
    audio.play().then(markPlaying).catch(() => markFailed("Could not play this recording."));
    [...els.archiveList.querySelectorAll(".set")].forEach((el) => el.classList.remove("playing"));
    const buttons = [...els.archiveList.querySelectorAll(".set")];
    const index = (state.detailSets || []).findIndex((s) => s.id === set.id);
    if (index >= 0 && buttons[index]) buttons[index].classList.add("playing");
    renderArchiveButtons();
  }

  function renderArchiveButtons() {
    const sets = archiveCache.get(state.selectedId) || [];
    const buttons = [...els.archiveList.querySelectorAll(".set")];
    buttons.forEach((btn, i) => btn.classList.toggle("playing", Boolean(state.currentSet) && sets[i]?.id === state.currentSet.id));
  }

  /* ---------------- audio ---------------- */

  function stopAudio() {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    state.playing = false;
    els.play.classList.remove("is-playing");
    els.play.setAttribute("aria-pressed", "false");
    els.play.setAttribute("aria-label", "Play stream");
  }

  let startTimer = null;

  function markPlaying() {
    if (startTimer) {
      clearTimeout(startTimer);
      startTimer = null;
    }
    state.playing = true;
    els.play.classList.add("is-playing");
    updateTransport();
    els.play.setAttribute("aria-pressed", "true");
    els.play.setAttribute("aria-label", "Pause stream");
    showPlayerMessage("");
    els.retry.hidden = true;
  }

  function markFailed(text) {
    if (startTimer) {
      clearTimeout(startTimer);
      startTimer = null;
    }
    state.playing = false;
    els.play.classList.remove("is-playing");
    els.play.setAttribute("aria-pressed", "false");
    els.play.setAttribute("aria-label", "Play stream");
    showPlayerMessage(text, true);
  }

  const SEEK_STEP = 30;

  function isSeekable() {
    return Number.isFinite(audio.duration) && audio.duration > 0;
  }

  function updateTransport() {
    const canSeek = isSeekable();
    for (const btn of [els.skipBack, els.skipForward]) {
      btn.disabled = !canSeek;
      btn.title = canSeek ? "30 seconds" : "Not available on a live stream";
    }
    els.stop.disabled = !state.playing && !state.currentSet;
  }

  function stopPlayback() {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    state.playing = false;
    state.currentSet = null;
    els.play.classList.remove("is-playing");
    els.play.setAttribute("aria-pressed", "false");
    els.play.setAttribute("aria-label", "Play stream");
    els.progressFill.style.width = "0";
    els.progress.setAttribute("aria-valuenow", "0");
    els.progress.classList.remove("is-live");
    els.elapsed.textContent = "0:00";
    showPlayerMessage("Stopped.");
    els.retry.hidden = true;
    const dj = state.roster.find((d) => d.id === state.selectedId);
    els.play.disabled = !dj || !dj.live;
    updateTransport();
  }

  function skip(seconds) {
    if (!isSeekable()) return;
    audio.currentTime = Math.min(audio.duration, Math.max(0, audio.currentTime + seconds));
  }

  function startAudio() {
    const dj = state.roster.find((d) => d.id === state.selectedId);
    if (!dj || !dj.live) return;
    const src = `/stream/${encodeURIComponent(dj.id)}`;
    if (audio.src !== new URL(src, location.href).href) {
      audio.src = src;
    }
    showPlayerMessage("Connecting…");
    // A stream that never starts leaves play() pending forever; time it out so
    // the interface says something instead of silently doing nothing.
    if (startTimer) clearTimeout(startTimer);
    startTimer = setTimeout(() => {
      if (!state.playing) markFailed("The stream did not start. Press retry.");
    }, 5000);

    audio.play().then(markPlaying).catch(() => {
      markFailed("Playback was blocked or the stream is unavailable.");
    });
  }

  els.play.addEventListener("click", () => {
    if (state.playing) {
      audio.pause();
      state.playing = false;
      els.play.classList.remove("is-playing");
      els.play.setAttribute("aria-pressed", "false");
      els.play.setAttribute("aria-label", "Play stream");
    } else {
      startAudio();
    }
  });

  els.skipBack.addEventListener("click", () => skip(-SEEK_STEP));
  els.skipForward.addEventListener("click", () => skip(SEEK_STEP));
  els.stop.addEventListener("click", stopPlayback);

  document.addEventListener("keydown", (ev) => {
    const tag = (ev.target && ev.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.code === "Space") {
      ev.preventDefault();
      els.play.click();
      return;
    }
    if (ev.key === "ArrowLeft" && isSeekable()) {
      ev.preventDefault();
      skip(-SEEK_STEP);
    } else if (ev.key === "ArrowRight" && isSeekable()) {
      ev.preventDefault();
      skip(SEEK_STEP);
    }
  });

  els.retry.addEventListener("click", () => {
    els.retry.hidden = true;
    showPlayerMessage("");
    audio.load();
    startAudio();
  });

  audio.addEventListener("playing", () => {
    markPlaying();
    updateTransport();
  });

  audio.addEventListener("loadedmetadata", updateTransport);
  audio.addEventListener("durationchange", updateTransport);
  audio.addEventListener("emptied", updateTransport);
  audio.addEventListener("ended", () => {
    state.playing = false;
    els.play.classList.remove("is-playing");
    els.play.setAttribute("aria-pressed", "false");
    showPlayerMessage("Finished.");
    updateTransport();
  });

  audio.addEventListener("timeupdate", () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      const pct = Math.min(100, (audio.currentTime / audio.duration) * 100);
      els.progressFill.style.width = `${pct}%`;
      els.progress.setAttribute("aria-valuenow", String(Math.round(pct)));
      els.elapsed.textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(audio.duration)}`;
    } else {
      els.elapsed.textContent = fmtTime(audio.currentTime);
    }
  });

  audio.addEventListener("error", () => {
    if (!state.playing) return;
    showPlayerMessage("Stream dropped. Press retry.");
    els.retry.hidden = false;
    state.playing = false;
    els.play.classList.remove("is-playing");
  });

  audio.addEventListener("pause", () => {
    if (audio.ended) return;
  });

  els.progress.addEventListener("click", (ev) => {
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
    const rect = els.progress.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * audio.duration;
  });

  els.volume.addEventListener("input", () => {
    audio.volume = Number(els.volume.value);
  });

  /* ---------------- selection ---------------- */

  async function select(id) {
    const dj = state.roster.find((d) => d.id === id);
    if (!dj) return;
    state.selectedId = id;
    state.detail = null;
    state.mode = "live";
    state.currentSet = null;
    stopAudio();
    renderRail();
    history.replaceState(null, "", `/${id}`);

    els.title.textContent = dj.name || id;
    els.meta.textContent = dj.live
      ? "live"
      : (dj.lastSetAt ? `last set ${relFromMs(dj.lastSetAt)}` : "offline");
    if (dj.avatar) {
      els.art.src = dj.avatar;
      els.art.hidden = false;
    } else {
      els.art.removeAttribute("src");
      els.art.hidden = true;
    }
    els.homeText.textContent = "Loading profile…";
    renderChat(dj, Boolean(dj.live));
    if (dj.live) {
      els.play.disabled = false;
      showPlayerMessage("");
    } else {
      els.play.disabled = true;
      showPlayerMessage(`${dj.name || dj.id} is off air. The room stays open.`);
    }

    try {
      const res = await fetch(`/api/dj/${encodeURIComponent(id)}`);
      if (res.status === 404) {
        renderDetail(dj, null);
        return;
      }
      if (!res.ok) throw new Error(`profile ${res.status}`);
      const detail = await res.json();
      state.detail = detail;
      if (state.selectedId !== id) return;
      renderDetail(dj, detail);
    } catch (err) {
      renderDetail(dj, null);
      els.meta.textContent = dj.live ? "live" : (dj.lastSetAt ? `last set ${relFromMs(dj.lastSetAt)}` : "offline");
      els.homeText.textContent = "Profile details are unavailable right now; the archive and chat still work.";
    }
  }

  /* ---------------- roster ---------------- */

  async function loadRoster() {
    state.loadingRoster = true;
    state.rosterError = null;
    renderRail();
    try {
      const res = await fetch("/api/roster");
      if (!res.ok) throw new Error(`roster ${res.status}`);
      const roster = await res.json();
      state.roster = Array.isArray(roster) ? roster : [];
      if (state.roster.length === 0) throw new Error("empty roster");
    } catch (err) {
      state.rosterError = err;
      state.roster = [];
    } finally {
      state.loadingRoster = false;
      renderRail();
    }

    if (state.rosterError) {
      els.title.textContent = "Could not load the DJ list";
      els.meta.textContent = "";
      els.homeText.textContent = "The roster API did not answer. Try again in a moment.";
      showPlayerMessage("Roster unavailable.");
      return;
    }

    const fromPath = decodeURIComponent(location.pathname.replace(/^\/+|\/+$/g, ""));
    // No DJ in the path: open a random DJ from the roster (a different one on each visit)
    // instead of always falling back to the same entry in djs.json.
    const initial =
      state.roster.find((d) => d.id === fromPath) ||
      state.roster[Math.floor(Math.random() * state.roster.length)];
    if (initial) select(initial.id);
  }

  /* ---------------- events ---------------- */

  try {
    const saved = localStorage.getItem("offlineSort");
    if (["newest", "oldest", "az", "za"].includes(saved)) {
      state.offlineSort = saved;
      els.offlineSort.value = saved;
    }
  } catch (err) {}

  els.offlineSort.addEventListener("change", () => {
    state.offlineSort = els.offlineSort.value;
    try { localStorage.setItem("offlineSort", state.offlineSort); } catch (err) {}
    renderRail();
  });

  els.search.addEventListener("input", () => {
    state.filter = els.search.value.trim();
    renderRail();
  });

  els.tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => setTabs(i));
    tab.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      const next = (i + (e.key === "ArrowRight" ? 1 : els.tabs.length - 1)) % els.tabs.length;
      setTabs(next);
      els.tabs[next].focus();
    });
  });

  els.railToggle.addEventListener("click", () => {
    const open = els.railBody.classList.toggle("open");
    els.railToggle.setAttribute("aria-expanded", String(open));
  });

  loadRoster();
})();