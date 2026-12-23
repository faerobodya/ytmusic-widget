const { ipcRenderer } = require('electron');

(function () {
  // Only activate on music.youtube.com, never touch Google login pages
  if (window.location.hostname !== 'music.youtube.com') return;

  let analyser = null;
  let analyserData = null;
  let hookedVideo = null;
  let audioCtx = null;
  let lastStateJson = '';
  let lastVisSent = 0;

  function upgradeArtworkUrl(url) {
    if (!url) return '';
    // Upgrade Googleusercontent thumbnail sizes to crisp 544x544
    return url
      .replace(/=w\d+-h\d+([^&]*)/, '=w544-h544$1')
      .replace(/=s\d+([^&]*)/, '=s544$1');
  }

  function getVideoEl() {
    return document.querySelector('video.html5-main-video') || document.querySelector('video');
  }

  function hookVisualizer(video) {
    if (!video || video === hookedVideo) return;
    if (typeof video.captureStream !== 'function') return;
    try {
      const stream = video.captureStream();
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks || audioTracks.length === 0) return;

      if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        audioCtx = new AudioContextClass();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      analyserData = new Uint8Array(analyser.frequencyBinCount);
      source.connect(analyser);
      hookedVideo = video;
    } catch {
      // Safe no-op: widget will use smooth ambient animation
    }
  }

  function getVisualizerBars(video) {
    if (!video || video.paused || video.ended) return null;
    if (!analyser || !analyserData || hookedVideo !== video) {
      hookVisualizer(video);
    }
    if (!analyser || !analyserData) return null;

    try {
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      analyser.getByteFrequencyData(analyserData);
      const barCount = 24;
      const bars = [];
      let energy = 0;
      for (let i = 0; i < barCount; i++) {
        // Focus on musical lower-to-high-mid bins (0..42)
        const start = Math.floor((i / barCount) * 42);
        const end = Math.max(start + 1, Math.floor(((i + 1) / barCount) * 42));
        let sum = 0;
        for (let j = start; j < end; j++) {
          sum += analyserData[j] || 0;
        }
        const val = sum / (end - start) / 255;
        energy += val;
        bars.push(Number(val.toFixed(3)));
      }
      return energy > 0.01 ? bars : null;
    } catch {
      return null;
    }
  }

  function readLikeStatus() {
    const renderer = document.querySelector('ytmusic-player-bar ytmusic-like-button-renderer');
    if (renderer) {
      const attr = renderer.getAttribute('like-status');
      if (attr) return attr;
      const likeBtn = renderer.querySelector('#button-shape-like button, yt-button-shape button');
      if (likeBtn && likeBtn.getAttribute('aria-pressed') === 'true') return 'LIKE';
    }
    return 'INDIFFERENT';
  }

  function readShuffle() {
    const btn = document.querySelector('ytmusic-player-bar .shuffle');
    if (!btn) return false;
    const pressed = btn.getAttribute('aria-pressed');
    return pressed === 'true';
  }

  function readRepeat() {
    const playerBar = document.querySelector('ytmusic-player-bar');
    if (playerBar) {
      const mode = playerBar.getAttribute('repeat-mode');
      if (mode) return mode;
    }
    return 'NONE';
  }

  function isLoggedIn() {
    // Avatar button appears when signed in; Sign in link appears when logged out
    if (document.querySelector('ytmusic-settings-button .img, img.ytmusic-settings-button')) return true;
    const signIn = document.querySelector('a.sign-in-link');
    if (signIn && signIn.offsetParent !== null) return false;
    return null;
  }

  function readPlayerState() {
    const video = getVideoEl();
    const ms = navigator.mediaSession && navigator.mediaSession.metadata;

    const titleEl = document.querySelector('ytmusic-player-bar .title');
    const bylineEl = document.querySelector('ytmusic-player-bar .byline');
    const imgEl =
      document.querySelector('ytmusic-player-bar img.image') ||
      document.querySelector('#song-image img');

    const title = (titleEl && titleEl.textContent.trim()) || (ms && ms.title) || '';
    let artist = '';
    let album = (ms && ms.album) || '';

    if (ms && ms.artist) {
      artist = ms.artist;
    } else if (bylineEl) {
      const raw = bylineEl.textContent.replace(/\s+/g, ' ').trim();
      const parts = raw.split('•').map((s) => s.trim()).filter(Boolean);
      artist = parts[0] || raw;
      if (!album && parts.length > 1) album = parts[1];
    }

    let artwork = '';
    if (ms && ms.artwork && ms.artwork.length > 0) {
      const sorted = [...ms.artwork].sort((a, b) => {
        const aw = parseInt((a.sizes || '0').split('x')[0], 10) || 0;
        const bw = parseInt((b.sizes || '0').split('x')[0], 10) || 0;
        return bw - aw;
      });
      artwork = upgradeArtworkUrl(sorted[0].src);
    } else if (imgEl && imgEl.src) {
      artwork = upgradeArtworkUrl(imgEl.src);
    }

    const playBtn = document.querySelector('#play-pause-button');
    let isPlaying = false;
    if (video && video.readyState >= 2) {
      isPlaying = !video.paused && !video.ended;
    } else if (playBtn) {
      const label = (playBtn.getAttribute('aria-label') || playBtn.title || '').toLowerCase();
      isPlaying = label.includes('pause') || label.includes('пауз') || label.includes('призупин');
    }

    const currentTime = video && isFinite(video.currentTime) ? video.currentTime : 0;
    const duration = video && isFinite(video.duration) ? video.duration : 0;
    const volume = video && isFinite(video.volume) ? video.volume : 1;
    const muted = video ? Boolean(video.muted) : false;

    const hasTrack = Boolean(title && title !== '');

    return {
      title: hasTrack ? title : 'Нічого не грає',
      artist: hasTrack ? (artist || 'YouTube Music') : 'Натисни Play або відкрий YouTube Music',
      album,
      artwork: hasTrack ? artwork : '',
      isPlaying: hasTrack ? isPlaying : false,
      currentTime: Number(currentTime.toFixed(2)),
      duration: Number(duration.toFixed(2)),
      volume: Number(volume.toFixed(3)),
      muted,
      likeStatus: hasTrack ? readLikeStatus() : 'INDIFFERENT',
      shuffle: readShuffle(),
      repeat: readRepeat(),
      hasTrack,
      loggedIn: isLoggedIn(),
    };
  }

  function setVolumeExact(targetVol) {
    const clamped = Math.min(1, Math.max(0, targetVol));
    const video = getVideoEl();
    if (video) {
      video.volume = clamped;
      if (clamped > 0 && video.muted) video.muted = false;
    }
    const slider = document.querySelector('#volume-slider');
    if (slider) {
      const pct = Math.round(clamped * 100);
      try {
        slider.value = pct;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        slider.dispatchEvent(new CustomEvent('immediate-value-change', { bubbles: true, detail: { value: pct } }));
      } catch {
        // ignore polymer quirk
      }
    }
  }

  function findLyricsText() {
    const lyricsContainer = document.querySelector(
      'ytmusic-section-list-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] ytmusic-description-shelf-renderer .description, ' +
      '#tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] .description, ' +
      'ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] yt-formatted-string.description'
    );
    if (lyricsContainer && lyricsContainer.innerText.trim().length > 20) {
      return lyricsContainer.innerText.trim();
    }
    const shelves = document.querySelectorAll('ytmusic-description-shelf-renderer');
    for (const shelf of shelves) {
      const desc = shelf.querySelector('.description');
      if (desc && desc.innerText.trim().length > 40) {
        return desc.innerText.trim();
      }
    }
    return '';
  }

  function fetchLyrics() {
    const immediate = findLyricsText();
    if (immediate) {
      ipcRenderer.send('ytm-lyrics', { status: 'ok', text: immediate });
      return;
    }

    // Try clicking the Lyrics tab safely inside player page
    const tabs = document.querySelectorAll('tp-yt-paper-tab.ytmusic-player-page');
    let lyricsTab = null;
    for (const tab of tabs) {
      const txt = (tab.textContent || '').trim().toLowerCase();
      if (txt.includes('lyrics') || txt.includes('текст') || txt.includes('слова')) {
        lyricsTab = tab;
        break;
      }
    }
    if (lyricsTab && !lyricsTab.hasAttribute('disabled')) {
      lyricsTab.click();
      setTimeout(() => {
        const text = findLyricsText();
        if (text) {
          ipcRenderer.send('ytm-lyrics', { status: 'ok', text });
        } else {
          ipcRenderer.send('ytm-lyrics', { status: 'empty', text: '' });
        }
      }, 650);
    } else {
      ipcRenderer.send('ytm-lyrics', { status: 'empty', text: '' });
    }
  }

  function executeCommand(cmd) {
    if (!cmd || !cmd.action) return;
    const video = getVideoEl();

    switch (cmd.action) {
      case 'play-pause': {
        const btn = document.querySelector('#play-pause-button');
        if (btn) btn.click();
        else if (video) {
          if (video.paused) video.play().catch(() => {});
          else video.pause();
        }
        break;
      }
      case 'next': {
        const btn = document.querySelector('ytmusic-player-bar .next-button');
        if (btn) btn.click();
        break;
      }
      case 'prev': {
        const btn = document.querySelector('ytmusic-player-bar .previous-button');
        if (btn) btn.click();
        break;
      }
      case 'seek': {
        if (video && typeof cmd.value === 'number' && isFinite(video.duration) && video.duration > 0) {
          video.currentTime = Math.min(Math.max(0, cmd.value), video.duration);
        }
        break;
      }
      case 'set-volume': {
        if (typeof cmd.value === 'number') setVolumeExact(cmd.value);
        break;
      }
      case 'adjust-volume': {
        const cur = video ? video.volume : 1;
        setVolumeExact(cur + (cmd.value || 0));
        break;
      }
      case 'toggle-mute': {
        const btn = document.querySelector('ytmusic-player-bar .volume');
        if (btn) btn.click();
        else if (video) video.muted = !video.muted;
        break;
      }
      case 'toggle-like': {
        const btn = document.querySelector(
          'ytmusic-player-bar ytmusic-like-button-renderer #button-shape-like button, ' +
          'ytmusic-player-bar ytmusic-like-button-renderer button[aria-label*="Like"], ' +
          'ytmusic-player-bar ytmusic-like-button-renderer button[aria-label*="Подоба"]'
        );
        if (btn) btn.click();
        break;
      }
      case 'toggle-shuffle': {
        const btn = document.querySelector('ytmusic-player-bar .shuffle');
        if (btn) btn.click();
        break;
      }
      case 'toggle-repeat': {
        const btn = document.querySelector('ytmusic-player-bar .repeat');
        if (btn) btn.click();
        break;
      }
      case 'fetch-lyrics': {
        fetchLyrics();
        break;
      }
      default:
        break;
    }

    // Immediate state refresh after control click
    setTimeout(pushState, 120);
  }

  function pushState() {
    const state = readPlayerState();
    const json = JSON.stringify(state);
    if (json !== lastStateJson) {
      lastStateJson = json;
      ipcRenderer.send('ytm-state', state);
    }
  }

  function tickVisualizer() {
    const now = performance.now();
    if (now - lastVisSent >= 55) {
      lastVisSent = now;
      const video = getVideoEl();
      const bars = getVisualizerBars(video);
      if (bars) {
        ipcRenderer.send('ytm-visualizer', bars);
      }
    }
  }

  ipcRenderer.on('ytm-command', (_event, cmd) => executeCommand(cmd));

  let started = false;
  function startLoops() {
    if (started) return;
    started = true;
    setInterval(pushState, 350);
    setInterval(tickVisualizer, 55);
    pushState();
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', startLoops, { once: true });
  } else {
    startLoops();
  }
})();
