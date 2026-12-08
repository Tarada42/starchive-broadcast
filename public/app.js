(() => {
  "use strict";

  const state = {
    roster: [],
    selectedId: null,
    filter: "",
    detail: null,
    playing: false,
    loadingRoster: true,
    rosterError: null,
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    liveList: $("live-list"),
    offlineList: $("offline-list"),
    liveCount: $("live-count"),
    offlineCount: $("offline-count"),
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
    sub.textContent = isLive ? "on air" : "offline";
    meta.append(name, sub);

    btn.append(img, meta);

    if (isLive) {
      const listeners = document.createElement("span");
      listeners.className = "listeners";
      const dot = document.createElement("span");
      dot.className = "d";
      listeners.append(dot, document.createTextNode(String(dj.viewers ?? "")));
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
    const offline = state.roster.filter((d) => !d.live && matches(d));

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
      metaBits.push("offline");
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
    if (detail?.avatar) {
      els.art.src = detail.avatar;
      els.art.hidden = false;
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

  els.retry.addEventListener("click", () => {
    els.retry.hidden = true;
    showPlayerMessage("");
    audio.load();
    startAudio();
  });

  audio.addEventListener("playing", markPlaying);

  audio.addEventListener("timeupdate", () => {
    els.elapsed.textContent = fmtTime(audio.currentTime);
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

  els.volume.addEventListener("input", () => {
    audio.volume = Number(els.volume.value);
  });

  /* ---------------- selection ---------------- */

  async function select(id) {
    const dj = state.roster.find((d) => d.id === id);
    if (!dj) return;
    state.selectedId = id;
    state.detail = null;
    stopAudio();
    renderRail();
    history.replaceState(null, "", `/${id}`);

    els.title.textContent = dj.name || id;
    els.meta.textContent = dj.live ? "live" : "offline";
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
      els.meta.textContent = "profile unavailable";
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
    const initial = state.roster.find((d) => d.id === fromPath) || state.roster.find((d) => d.live) || state.roster[0];
    if (initial) select(initial.id);
  }

  /* ---------------- events ---------------- */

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