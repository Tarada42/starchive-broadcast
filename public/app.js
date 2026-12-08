(() => {
  'use strict';

  const SKELETON_COUNT = 4;

  const state = {
    roster: [],
    loading: true,
    error: null,
    selectedId: null,
    filter: '',
    activeTab: 'home',
    playing: false,
    railOpen: false,
    chatHost: typeof location !== 'undefined' ? location.hostname : 'localhost'
  };

  const els = {
    liveList: document.getElementById('live-list'),
    offlineList: document.getElementById('offline-list'),
    railSearch: document.getElementById('rail-search-input'),
    topSearch: document.getElementById('top-search-input'),
    rail: document.getElementById('rail'),
    railToggle: document.getElementById('rail-toggle'),
    playerFrame: document.getElementById('player-frame'),
    playerAvatar: document.getElementById('player-avatar'),
    playerScreen: document.getElementById('player-screen'),
    playerOverlay: document.getElementById('player-overlay'),
    playButton: document.getElementById('play-button'),
    playerStatus: document.getElementById('player-status'),
    statusBadge: document.getElementById('status-badge'),
    statusViewers: document.getElementById('status-viewers'),
    djTitle: document.getElementById('dj-title'),
    liveBadge: document.getElementById('live-badge'),
    djName: document.getElementById('dj-name'),
    channelRow: document.getElementById('channel-row'),
    genreTag: document.getElementById('genre-tag'),
    followerCount: document.getElementById('follower-count'),
    chatFrame: document.getElementById('chat-frame'),
    chatPlaceholder: document.getElementById('chat-placeholder'),
    chatChannel: document.getElementById('chat-channel'),
    tabs: Array.from(document.querySelectorAll('[role="tab"]')),
    panels: Array.from(document.querySelectorAll('[role="tabpanel"]'))
  };

  function formatNumber(n) {
    if (typeof n !== 'number') return '';
    return n.toLocaleString();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getFilteredRoster() {
    const q = state.filter.trim().toLowerCase();
    if (!q) return state.roster;
    return state.roster.filter((dj) => {
      const byName = dj.name.toLowerCase().includes(q);
      const byId = String(dj.id).toLowerCase().includes(q);
      return byName || byId;
    });
  }

  function isLiveDJ(dj) {
    return dj.live === true;
  }

  function splitRoster(roster) {
    const live = [];
    const offline = [];
    for (const dj of roster) {
      if (isLiveDJ(dj)) {
        live.push(dj);
      } else {
        offline.push(dj);
      }
    }
    return { live, offline };
  }

  function getDefaultDJ(roster) {
    const firstLive = roster.find(isLiveDJ);
    return firstLive || roster[0] || null;
  }

  function createSkeletonRow() {
    const li = document.createElement('li');
    const btn = document.createElement('div');
    btn.className = 'dj-row skeleton-row';
    btn.setAttribute('aria-hidden', 'true');
    const avatar = document.createElement('div');
    avatar.className = 'skeleton-avatar skeleton';
    const lines = document.createElement('div');
    lines.className = 'skeleton-lines';
    const line1 = document.createElement('div');
    line1.className = 'skeleton-line skeleton';
    const line2 = document.createElement('div');
    line2.className = 'skeleton-line skeleton short';
    lines.append(line1, line2);
    btn.append(avatar, lines);
    li.append(btn);
    return li;
  }

  function renderSkeletonLists() {
    els.liveList.innerHTML = '';
    els.offlineList.innerHTML = '';
    for (let i = 0; i < SKELETON_COUNT; i++) {
      els.liveList.append(createSkeletonRow());
      els.offlineList.append(createSkeletonRow());
    }
  }

  function createDJRow(dj) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.className = 'dj-row';
    btn.type = 'button';
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', 'false');
    btn.setAttribute('data-id', dj.id);
    btn.setAttribute('tabindex', '0');

    const img = document.createElement('img');
    img.className = 'dj-avatar';
    img.src = escapeHtml(dj.avatar);
    img.alt = '';
    img.loading = 'lazy';

    const info = document.createElement('div');
    info.className = 'dj-info';

    const name = document.createElement('span');
    name.className = 'dj-info-name';
    name.textContent = dj.name;

    const meta = document.createElement('span');
    meta.className = 'dj-info-meta';
    const genre = dj.genre || '';
    const followers = typeof dj.followers === 'number' ? `${formatNumber(dj.followers)} followers` : '';
    meta.textContent = followers ? `${genre} • ${followers}` : genre;

    info.append(name, meta);
    btn.append(img, info);
    li.append(btn);

    function activate() {
      selectDJ(dj.id);
      if (window.innerWidth <= 939) {
        setRailOpen(false);
      }
    }

    btn.addEventListener('click', activate);
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate();
      }
    });

    return li;
  }

  function renderEmptyListMessage(listEl, message) {
    listEl.innerHTML = '';
    const li = document.createElement('li');
    li.className = 'dj-info-meta';
    li.style.padding = '0.5rem 0.75rem';
    li.textContent = message;
    listEl.append(li);
  }

  function renderRail() {
    if (state.loading) {
      renderSkeletonLists();
      return;
    }

    const filtered = getFilteredRoster();
    const { live, offline } = splitRoster(filtered);

    els.liveList.innerHTML = '';
    els.offlineList.innerHTML = '';

    if (live.length === 0) {
      renderEmptyListMessage(els.liveList, state.filter ? 'No matching live DJs' : 'No DJs live right now');
    } else {
      for (const dj of live) {
        els.liveList.append(createDJRow(dj));
      }
    }

    if (offline.length === 0) {
      renderEmptyListMessage(els.offlineList, state.filter ? 'No matching DJs' : 'No offline DJs');
    } else {
      for (const dj of offline) {
        els.offlineList.append(createDJRow(dj));
      }
    }

    // Update selection state in rail
    const rows = document.querySelectorAll('.dj-row[data-id]');
    rows.forEach((row) => {
      const selected = row.getAttribute('data-id') === state.selectedId;
      row.setAttribute('aria-selected', String(selected));
    });
  }

  function renderStageError(message) {
    els.playerScreen.innerHTML = '';
    els.playerStatus.hidden = true;
    els.liveBadge.hidden = true;
    els.djTitle.textContent = 'Something went wrong';
    els.djName.textContent = '';
    els.genreTag.textContent = '';
    els.followerCount.textContent = '';
    setTitle(null);

    const panel = document.createElement('div');
    panel.className = 'message-panel';
    panel.innerHTML = `
      <h3>Could not load the DJ roster</h3>
      <p>${escapeHtml(message)}</p>
      <button class="retry-button" id="retry-button" type="button">Retry</button>
    `;
    els.playerFrame.append(panel);
    document.getElementById('retry-button').addEventListener('click', loadRoster);
  }

  function renderEmptyStage() {
    els.playerScreen.innerHTML = '';
    els.playerStatus.hidden = true;
    els.liveBadge.hidden = true;
    els.djTitle.textContent = 'No DJs available';
    els.djName.textContent = '';
    els.genreTag.textContent = '';
    els.followerCount.textContent = '';
    setTitle(null);

    const panel = document.createElement('div');
    panel.className = 'message-panel';
    panel.innerHTML = `
      <h3>The roster is empty</h3>
      <p>Check back later, or try refreshing the page.</p>
      <button class="retry-button" id="retry-button" type="button">Retry</button>
    `;
    els.playerFrame.append(panel);
    document.getElementById('retry-button').addEventListener('click', loadRoster);
  }

  function renderOfflinePanel() {
    els.playerScreen.innerHTML = '';
    const panel = document.createElement('div');
    panel.className = 'room-panel';
    panel.innerHTML = `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" class="room-panel-icon">
        <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8z" fill="currentColor"/>
        <path d="M12 6a6 6 0 1 0 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      </svg>
      <h3>Room is still open</h3>
      <p>This DJ is offline right now, but the channel is here. Come back when the stream starts.</p>
    `;
    els.playerScreen.append(panel);
  }

  function renderLiveScreen(dj) {
    els.playerAvatar.src = escapeHtml(dj.avatar);
    els.playerAvatar.alt = '';
    els.playerAvatar.hidden = false;
    els.playerScreen.innerHTML = '';
    els.playerScreen.append(els.playerAvatar, els.playerOverlay, els.playButton);
  }

  function renderStage() {
    // Clean up any previously appended error/empty panels inside playerFrame
    const existingPanels = els.playerFrame.querySelectorAll('.message-panel');
    existingPanels.forEach((p) => p.remove());

    if (state.loading) {
      els.djTitle.textContent = 'Loading channels…';
      els.playerAvatar.hidden = true;
      els.playerScreen.innerHTML = '';
      els.playerStatus.hidden = true;
      els.liveBadge.hidden = true;
      els.djName.textContent = '';
      els.genreTag.textContent = '';
      els.followerCount.textContent = '';
      setTitle(null);
      return;
    }

    if (state.error) {
      renderStageError(state.error);
      return;
    }

    if (state.roster.length === 0) {
      renderEmptyStage();
      return;
    }

    const selected = state.roster.find((dj) => dj.id === state.selectedId);
    if (!selected) {
      // Should not happen if selectedId is initialized, but guard anyway
      renderEmptyStage();
      return;
    }

    const isLive = Boolean(selected.twitch);

    // The heading carries the set title once we have one; until then the channel
    // row below is the only place the DJ name is printed.
    els.djTitle.textContent = selected.name;
    els.liveBadge.hidden = !isLive;
    els.djName.textContent = `@${selected.id}`;
    els.genreTag.textContent = selected.genre || '';
    els.genreTag.hidden = !selected.genre;
    const hasFollowers = typeof selected.followers === 'number';
    els.followerCount.textContent = hasFollowers ? `${formatNumber(selected.followers)} followers` : '';
    els.followerCount.hidden = !hasFollowers;

    els.playerStatus.hidden = false;
    els.statusBadge.textContent = isLive ? 'LIVE' : 'OFFLINE';
    els.statusBadge.style.backgroundColor = isLive ? 'var(--live)' : 'var(--muted)';
    els.statusViewers.textContent = isLive ? 'Live on Twitch' : '';

    if (isLive) {
      renderLiveScreen(selected);
      updatePausedVisual();
    } else {
      renderOfflinePanel();
    }

    renderChat(selected);
    renderAbout(selected);
    renderHome(selected, isLive);
    setTitle(selected.name);
  }

  function renderHome(dj, isLive) {
    const el = document.getElementById('panel-home-text');
    if (!el) return;
    el.textContent = isLive
      ? `${dj.name} is on air now. Tracklists and show notes appear here when the DJ posts them.`
      : `${dj.name} is offline. Past sets live under Videos; the chat below stays open.`;
  }

  function renderAbout(dj) {
    const panel = document.getElementById('panel-about');
    if (!panel) return;
    panel.innerHTML = '';
    const p = document.createElement('p');
    p.textContent = dj.bio || 'No profile text provided yet.';
    panel.append(p);
    if (dj.twitch) {
      const link = document.createElement('a');
      link.href = `https://www.twitch.tv/${encodeURIComponent(dj.twitch)}`;
      link.rel = 'noopener noreferrer';
      link.target = '_blank';
      link.textContent = `twitch.tv/${dj.twitch}`;
      link.className = 'about-link';
      panel.append(link);
    }
  }

  function setTitle(title) {
    document.title = title ? `${title} — STArchive Broadcast` : 'STArchive Broadcast';
  }

  function renderChat(dj) {
    const existingIframe = els.chatFrame.querySelector('iframe');
    if (existingIframe) {
      existingIframe.remove();
    }
    els.chatPlaceholder.hidden = true;
    els.chatChannel.textContent = dj.name;

    if (!dj.twitch) {
      els.chatPlaceholder.hidden = false;
      els.chatPlaceholder.innerHTML = `
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" class="chat-icon">
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <p>Chat is unavailable for this DJ because no Twitch channel is linked.</p>
      `;
      return;
    }

    const iframe = document.createElement('iframe');
    iframe.setAttribute('src', `https://www.twitch.tv/embed/${encodeURIComponent(dj.twitch)}/chat?parent=${encodeURIComponent(state.chatHost)}&darkpopout`);
    iframe.setAttribute('title', `Chat for ${dj.name}`);
    els.chatFrame.append(iframe);
  }

  function renderTabs() {
    els.tabs.forEach((tab) => {
      const selected = tab.id === `tab-${state.activeTab}`;
      tab.setAttribute('aria-selected', String(selected));
      tab.setAttribute('tabindex', selected ? '0' : '-1');
    });
    els.panels.forEach((panel) => {
      const active = panel.id === `panel-${state.activeTab}`;
      panel.hidden = !active;
      panel.classList.toggle('active', active);
    });
  }

  function updatePausedVisual() {
    const pressed = state.playing;
    els.playButton.setAttribute('aria-pressed', String(pressed));
    els.playButton.setAttribute('aria-label', pressed ? 'Pause stream' : 'Play stream');
    els.playerFrame.classList.toggle('is-paused', !pressed);
  }

  function selectDJ(id) {
    state.selectedId = id;
    state.playing = false;
    state.activeTab = 'home';
    renderTabs();
    renderRail();
    renderStage();
  }

  function setRailOpen(open) {
    state.railOpen = open;
    els.rail.classList.toggle('is-open', open);
    els.railToggle.setAttribute('aria-expanded', String(open));
    els.railToggle.querySelector('.sr-only').textContent = open ? 'Close DJ list' : 'Open DJ list';
  }

  function handleSearch(value) {
    state.filter = value;
    els.railSearch.value = value;
    els.topSearch.value = value;
    renderRail();
  }

  function setupTabs() {
    els.tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        state.activeTab = tab.id.replace('tab-', '');
        renderTabs();
      });
      tab.addEventListener('keydown', (e) => {
        const tabs = els.tabs;
        const index = tabs.indexOf(tab);
        let nextIndex = index;
        if (e.key === 'ArrowRight') {
          nextIndex = (index + 1) % tabs.length;
          e.preventDefault();
        } else if (e.key === 'ArrowLeft') {
          nextIndex = (index - 1 + tabs.length) % tabs.length;
          e.preventDefault();
        } else if (e.key === 'Home') {
          nextIndex = 0;
          e.preventDefault();
        } else if (e.key === 'End') {
          nextIndex = tabs.length - 1;
          e.preventDefault();
        }
        if (nextIndex !== index) {
          tabs[nextIndex].focus();
          state.activeTab = tabs[nextIndex].id.replace('tab-', '');
          renderTabs();
        }
      });
    });
  }

  function setupPlayButton() {
    els.playButton.addEventListener('click', () => {
      state.playing = !state.playing;
      updatePausedVisual();
    });
  }

  function setupRailToggle() {
    els.railToggle.addEventListener('click', () => {
      setRailOpen(!state.railOpen);
    });

    document.addEventListener('click', (e) => {
      if (!state.railOpen) return;
      const insideRail = els.rail.contains(e.target);
      const insideToggle = els.railToggle.contains(e.target);
      if (!insideRail && !insideToggle) {
        setRailOpen(false);
      }
    });
  }

  function setupSearch() {
    const handler = (e) => handleSearch(e.target.value);
    els.railSearch.addEventListener('input', handler);
    els.topSearch.addEventListener('input', handler);
  }

  async function loadRoster() {
    state.loading = true;
    state.error = null;
    renderRail();
    renderStage();

    try {
      const res = await fetch('/api/roster');
      if (!res.ok) {
        throw new Error(`Server returned ${res.status}`);
      }
      const data = await res.json();
      if (!Array.isArray(data)) {
        throw new Error('Unexpected response from server');
      }
      state.roster = data;
      if (data.length > 0 && !state.selectedId) {
        const defaultDJ = getDefaultDJ(data);
        state.selectedId = defaultDJ ? defaultDJ.id : null;
      }
    } catch (err) {
      state.error = err.message || 'Unable to load the roster. Please try again.';
      state.roster = [];
      state.selectedId = null;
    } finally {
      state.loading = false;
      renderRail();
      renderStage();
    }
  }

  function init() {
    renderSkeletonLists();
    setupSearch();
    setupTabs();
    setupPlayButton();
    setupRailToggle();
    loadRoster();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
