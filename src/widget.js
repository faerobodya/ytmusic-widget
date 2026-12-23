(function () {
  const api = window.ytWidget;

  const $ = (id) => document.getElementById(id);

  let state = {
    title: 'Нічого не грає',
    artist: 'Натисни Play або відкрий YouTube Music',
    artwork: '',
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    muted: false,
    likeStatus: 'INDIFFERENT',
    shuffle: false,
    hasTrack: false,
  };

  let settings = {
    mode: 'card',
    theme: 'glass',
    opacity: 0.94,
    alwaysOnTop: true,
    aboveGames: false,
    ghostMode: false,
    showVisualizer: true,
  };

  let currentArtworkUrl = '';
  let lastArtworkRev = 0;
  let lastTrackTitle = '';
  let isSeeking = false;
  let lastStateTimeAt = performance.now();
  let volumeToastTimer = null;

  // Visualizer state
  let realBars = null;
  let lastRealBarsAt = 0;
  const smoothBars = new Array(24).fill(0.08);
  let accentRGB = [255, 56, 96];

  function formatTime(sec) {
    if (!isFinite(sec) || sec <= 0) return '0:00';
    const total = Math.floor(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  function applySettings() {
    document.body.setAttribute('data-mode', settings.mode || 'card');
    document.body.setAttribute('data-theme', settings.theme || 'glass');
    document.body.classList.toggle('ghost', Boolean(settings.ghostMode));
    document.documentElement.style.setProperty('--card-opacity', String(settings.opacity ?? 0.94));

    $('pinBtn').classList.toggle('active', Boolean(settings.alwaysOnTop));
    $('ghostBtn').classList.toggle('active', Boolean(settings.ghostMode));

    const visToggle = $('visToggle');
    if (visToggle) visToggle.checked = settings.showVisualizer !== false;

    const aboveToggle = $('aboveGamesToggle');
    if (aboveToggle) aboveToggle.checked = Boolean(settings.aboveGames);

    const opacitySlider = $('opacitySlider');
    if (opacitySlider) {
      const pct = Math.round((settings.opacity ?? 0.94) * 100);
      opacitySlider.value = String(pct);
      $('opacityVal').textContent = `${pct}%`;
    }

    document.querySelectorAll('.theme-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.themeVal === settings.theme);
    });
    document.querySelectorAll('.source-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.sourceVal === (settings.playerSource || 'browser'));
    });

    if (settings.theme === 'synth') {
      clearDynamicAccentVars();
      accentRGB = [255, 46, 196];
    } else if (settings.theme === 'warm') {
      clearDynamicAccentVars();
      accentRGB = [255, 168, 76];
    } else if (settings.theme === 'oled') {
      clearDynamicAccentVars();
      accentRGB = [255, 56, 96];
    } else if (lastArtDataUrl) {
      extractAmbientColor(lastArtDataUrl);
    }

    updateMarquee($('trackTitle'));
    updateMarquee($('pillTitle'));
  }

  let lastArtDataUrl = '';

  function clearDynamicAccentVars() {
    const root = document.documentElement.style;
    root.removeProperty('--accent-r');
    root.removeProperty('--accent-g');
    root.removeProperty('--accent-b');
    root.removeProperty('--accent2-r');
    root.removeProperty('--accent2-g');
    root.removeProperty('--accent2-b');
    root.removeProperty('--accent');
    root.removeProperty('--accent-soft');
    root.removeProperty('--accent-glow');
  }

  function updateMarquee(el) {
    if (!el || !el.parentElement) return;
    el.classList.remove('scrolling');
    el.style.removeProperty('--marquee-shift');
    el.style.removeProperty('--marquee-dur');
    requestAnimationFrame(() => {
      const parentW = el.parentElement.clientWidth;
      const textW = el.scrollWidth;
      if (parentW > 0 && textW > parentW + 8) {
        const shift = textW - parentW + 18;
        const dur = Math.max(8, Math.min(20, shift / 22 + 5));
        el.style.setProperty('--marquee-shift', `${shift}px`);
        el.style.setProperty('--marquee-dur', `${dur}s`);
        el.classList.add('scrolling');
      }
    });
  }

  function boostColor(r, g, b) {
    // Convert to HSL-ish vibrancy boost so dark/dull covers still give a gorgeous glow
    const max = Math.max(r, g, b) / 255;
    const min = Math.min(r, g, b) / 255;
    let h = 0;
    let s = 0;
    let l = (max + min) / 2;
    const d = max - min;
    if (d !== 0) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      const rn = r / 255;
      const gn = g / 255;
      const bn = b / 255;
      switch (max) {
        case rn: h = (gn - bn) / d + (gn < bn ? 6 : 0); break;
        case gn: h = (bn - rn) / d + 2; break;
        default: h = (rn - gn) / d + 4; break;
      }
      h /= 6;
    }
    s = Math.min(0.92, Math.max(0.55, s * 1.25));
    l = Math.min(0.68, Math.max(0.52, l));
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [
      Math.round(hue2rgb(h + 1 / 3) * 255),
      Math.round(hue2rgb(h) * 255),
      Math.round(hue2rgb(h - 1 / 3) * 255),
    ];
  }

  function extractAmbientColor(dataUrl) {
    if (!dataUrl || settings.theme !== 'glass') return;
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 24;
        c.height = 24;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;
        let rSum = 0, gSum = 0, bSum = 0, weightSum = 0;
        let r2 = 0, g2 = 0, b2 = 0, w2 = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          const lum = (r + g + b) / 3;
          if (lum > 24 && lum < 238) {
            const w = 0.25 + sat * 2.2;
            rSum += r * w;
            gSum += g * w;
            bSum += b * w;
            weightSum += w;
            if (i > data.length / 2) {
              r2 += r * w;
              g2 += g * w;
              b2 += b * w;
              w2 += w;
            }
          }
        }
        if (weightSum > 0) {
          const primary = boostColor(rSum / weightSum, gSum / weightSum, bSum / weightSum);
          accentRGB = primary;
          document.documentElement.style.setProperty('--accent-r', String(primary[0]));
          document.documentElement.style.setProperty('--accent-g', String(primary[1]));
          document.documentElement.style.setProperty('--accent-b', String(primary[2]));
          document.documentElement.style.setProperty('--accent', `rgb(${primary[0]}, ${primary[1]}, ${primary[2]})`);
          document.documentElement.style.setProperty('--accent-soft', `rgba(${primary[0]}, ${primary[1]}, ${primary[2]}, 0.24)`);
          document.documentElement.style.setProperty('--accent-glow', `rgba(${primary[0]}, ${primary[1]}, ${primary[2]}, 0.45)`);
          if (w2 > 0) {
            const sec = boostColor(r2 / w2, g2 / w2, b2 / w2);
            document.documentElement.style.setProperty('--accent2-r', String(sec[0]));
            document.documentElement.style.setProperty('--accent2-g', String(sec[1]));
            document.documentElement.style.setProperty('--accent2-b', String(sec[2]));
          }
        }
      } catch {
        // ignore canvas errors
      }
    };
    img.src = dataUrl;
  }

  async function updateArtwork(url, force = false) {
    if (!force && url === currentArtworkUrl) return;
    currentArtworkUrl = url;

    const cover = $('coverArt');
    const pillCover = $('pillArt');
    const fallback = $('artFallback');
    const pillFallback = $('pillFallback');
    const aura = $('auraBg');

    if (!url) {
      cover.classList.remove('loaded');
      pillCover.classList.remove('loaded');
      fallback.style.display = 'flex';
      pillFallback.style.display = 'flex';
      aura.style.backgroundImage = '';
      return;
    }

    // Fetch via Electron main process to avoid CORS taint for color extraction
    const dataUrl = await api.fetchArtworkData(url);
    if (currentArtworkUrl !== url) return;
    const finalSrc = dataUrl || url;

    cover.src = finalSrc;
    pillCover.src = finalSrc;
    cover.classList.add('loaded');
    pillCover.classList.add('loaded');
    fallback.style.display = 'none';
    pillFallback.style.display = 'none';
    aura.style.backgroundImage = `url("${finalSrc}")`;

    if (dataUrl) {
      lastArtDataUrl = dataUrl;
      extractAmbientColor(dataUrl);
    }
  }

  function applyState(next) {
    state = { ...state, ...next };
    lastStateTimeAt = performance.now();

    document.body.classList.toggle('playing', Boolean(state.isPlaying));

    const titleChanged = state.title !== lastTrackTitle;
    if (titleChanged) {
      lastTrackTitle = state.title;
      $('trackTitle').textContent = state.title;
      $('pillTitle').textContent = state.title;
      updateMarquee($('trackTitle'));
      updateMarquee($('pillTitle'));
      if (settings.mode === 'expanded' && state.hasTrack) {
        $('lyricsScroll').innerHTML = '<div class="lyrics-empty">Завантажую слова...</div>';
        api.send('fetch-lyrics');
      }
    }

    $('trackArtist').textContent = state.artist || 'YouTube Music';
    $('pillArtist').textContent = state.artist || 'YouTube Music';

    $('likeBtn').classList.toggle('active', state.likeStatus === 'LIKE');
    $('shuffleBtn').classList.toggle('active', Boolean(state.shuffle));
    $('muteBtn').classList.toggle('muted', Boolean(state.muted) || state.volume === 0);

    $('totTime').textContent = formatTime(state.duration);
    if (!isSeeking) {
      renderProgress(state.currentTime, state.duration);
    }

    const rev = next.artworkRev || 0;
    const forceArt = rev > 0 && rev !== lastArtworkRev;
    if (forceArt) lastArtworkRev = rev;
    updateArtwork(state.artwork || '', forceArt);
  }

  function renderProgress(cur, dur) {
    const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;
    $('curTime').textContent = formatTime(cur);
    $('seekFill').style.width = `${pct}%`;
    $('seekThumb').style.left = `${pct}%`;
    $('pillProgressFill').style.width = `${pct}%`;
  }

  function showVolumeToast(vol, muted) {
    const toast = $('volumeToast');
    const pct = muted ? 0 : Math.round(Math.min(1, Math.max(0, vol)) * 100);
    $('volumeToastText').textContent = muted ? 'Без звуку' : `${pct}%`;
    toast.classList.add('show');
    clearTimeout(volumeToastTimer);
    volumeToastTimer = setTimeout(() => toast.classList.remove('show'), 950);
  }

  // Smooth progress interpolation + audio visualizer loop
  const mainCanvas = $('mainVis');
  const mainCtx = mainCanvas.getContext('2d');
  const pillCanvas = $('pillVis');
  const pillCtx = pillCanvas.getContext('2d');

  function drawBars(ctx, width, height, barCount, showVis, playing, t) {
    ctx.clearRect(0, 0, width, height);
    if (!showVis) return;

    const gap = 2.5;
    const barW = Math.max(2, (width - gap * (barCount - 1)) / barCount);
    const [r, g, b] = accentRGB;

    for (let i = 0; i < barCount; i++) {
      const idx = Math.floor((i / barCount) * smoothBars.length);
      const level = smoothBars[idx];
      const barH = Math.max(3, Math.min(height - 1, level * (height - 2) + (playing ? 2 : 0)));
      const x = i * (barW + gap);
      const y = (height - barH) / 2;

      const grad = ctx.createLinearGradient(0, y, 0, y + barH);
      grad.addColorStop(0, `rgba(255,255,255,0.92)`);
      grad.addColorStop(1, `rgba(${r},${g},${b},0.9)`);
      ctx.fillStyle = playing ? grad : 'rgba(255,255,255,0.22)';

      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(x, y, barW, barH, barW / 2);
      } else {
        ctx.rect(x, y, barW, barH);
      }
      ctx.fill();
    }
  }

  function frame(now) {
    // Interpolate current time cleanly between IPC ticks
    if (state.isPlaying && !isSeeking && state.duration > 0) {
      const dt = (now - lastStateTimeAt) / 1000;
      const interp = Math.min(state.duration, state.currentTime + dt);
      renderProgress(interp, state.duration);
    }

    // Update smoothed visualizer bars (use real FFT if fresh, otherwise elegant ambient wave)
    const t = now * 0.004;
    const useReal = state.isPlaying && realBars && now - lastRealBarsAt < 450;
    for (let i = 0; i < smoothBars.length; i++) {
      let target = 0.08;
      if (state.isPlaying) {
        if (useReal) {
          target = Math.max(0.08, Math.min(1, realBars[i] * 1.35));
        } else {
          // Organic rhythmic fallback
          const waveA = Math.sin(t * 1.7 + i * 0.58) * 0.5 + 0.5;
          const waveB = Math.sin(t * 2.9 - i * 0.34) * 0.5 + 0.5;
          const envelope = 1 - Math.abs(i / smoothBars.length - 0.5) * 0.9;
          target = (0.18 + waveA * 0.45 + waveB * 0.3) * envelope;
        }
      }
      smoothBars[i] += (target - smoothBars[i]) * 0.24;
    }

    const showVis = settings.showVisualizer !== false;
    drawBars(mainCtx, mainCanvas.width, mainCanvas.height, 9, showVis, state.isPlaying, t);
    drawBars(pillCtx, pillCanvas.width, pillCanvas.height, 7, showVis, state.isPlaying, t);

    requestAnimationFrame(frame);
  }

  // Controls binding
  $('playBtn').addEventListener('click', () => api.send('play-pause'));
  $('pillPlayBtn').addEventListener('click', () => api.send('play-pause'));
  $('nextBtn').addEventListener('click', () => api.send('next'));
  $('pillNextBtn').addEventListener('click', () => api.send('next'));
  $('prevBtn').addEventListener('click', () => api.send('prev'));
  $('pillPrevBtn').addEventListener('click', () => api.send('prev'));
  $('likeBtn').addEventListener('click', () => api.send('toggle-like'));
  $('shuffleBtn').addEventListener('click', () => api.send('toggle-shuffle'));
  $('muteBtn').addEventListener('click', () => {
    api.send('toggle-mute');
    showVolumeToast(state.volume, !state.muted);
  });

  $('openYtmBtn').addEventListener('click', () => api.send('toggle-ytm'));
  $('artContainer').addEventListener('click', () => api.send('open-ytm', true));
  $('pillArtBtn').addEventListener('click', () => api.send('open-ytm', true));
  $('hideBtn').addEventListener('click', () => api.send('hide-widget'));

  $('toPillBtn').addEventListener('click', () => api.send('set-mode', 'pill'));
  $('pillExpandBtn').addEventListener('click', () => api.send('set-mode', 'card'));
  $('toExpandedBtn').addEventListener('click', () => {
    const nextMode = settings.mode === 'expanded' ? 'card' : 'expanded';
    api.send('set-mode', nextMode);
    if (nextMode === 'expanded' && state.hasTrack) {
      api.send('fetch-lyrics');
    }
  });

  $('pinBtn').addEventListener('click', () => {
    api.send('update-settings', { alwaysOnTop: !settings.alwaysOnTop });
  });
  $('ghostBtn').addEventListener('click', () => {
    api.send('update-settings', { ghostMode: !settings.ghostMode });
  });

  // Mouse wheel volume control anywhere on card
  $('glassCard').addEventListener('wheel', (e) => {
    if (e.target.closest('.lyrics-scroll') || e.target.closest('.settings-scroll')) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    const nextVol = Math.min(1, Math.max(0, (state.volume ?? 1) + delta));
    state.volume = nextVol;
    state.muted = false;
    api.send('set-volume', nextVol);
    showVolumeToast(nextVol, false);
  }, { passive: false });

  // Interactive seek bar
  const seekTrack = $('seekTrack');
  function calcSeekFromEvent(e) {
    const rect = seekTrack.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    return ratio * (state.duration || 0);
  }
  seekTrack.addEventListener('pointerdown', (e) => {
    if (!state.duration) return;
    isSeeking = true;
    seekTrack.setPointerCapture(e.pointerId);
    renderProgress(calcSeekFromEvent(e), state.duration);
  });
  seekTrack.addEventListener('pointermove', (e) => {
    if (!isSeeking) return;
    renderProgress(calcSeekFromEvent(e), state.duration);
  });
  seekTrack.addEventListener('pointerup', (e) => {
    if (!isSeeking) return;
    isSeeking = false;
    const target = calcSeekFromEvent(e);
    state.currentTime = target;
    lastStateTimeAt = performance.now();
    api.send('seek', target);
  });

  // Drawer tabs
  function switchTab(tab) {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    $('panelLyrics').classList.toggle('active', tab === 'lyrics');
    $('panelSettings').classList.toggle('active', tab === 'settings');
    if (tab === 'lyrics' && state.hasTrack) {
      api.send('fetch-lyrics');
    }
  }
  $('tabLyricsBtn').addEventListener('click', () => switchTab('lyrics'));
  $('tabSettingsBtn').addEventListener('click', () => switchTab('settings'));
  $('refreshLyricsBtn').addEventListener('click', () => {
    $('lyricsScroll').innerHTML = '<div class="lyrics-empty">Шукаю текст пісні...</div>';
    api.send('fetch-lyrics');
  });

  // Settings controls
  document.querySelectorAll('.source-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      api.send('set-source', chip.dataset.sourceVal);
    });
  });

  document.querySelectorAll('.theme-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const val = chip.dataset.themeVal;
      api.send('update-settings', { theme: val });
      if (val === 'glass' && currentArtworkUrl) {
        const tmp = currentArtworkUrl;
        currentArtworkUrl = '';
        updateArtwork(tmp);
      }
    });
  });

  $('opacitySlider').addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    $('opacityVal').textContent = `${pct}%`;
    document.documentElement.style.setProperty('--card-opacity', String(pct / 100));
  });
  $('opacitySlider').addEventListener('change', (e) => {
    api.send('update-settings', { opacity: Number(e.target.value) / 100 });
  });

  $('visToggle').addEventListener('change', (e) => {
    api.send('update-settings', { showVisualizer: e.target.checked });
  });
  $('aboveGamesToggle').addEventListener('change', (e) => {
    api.send('update-settings', { aboveGames: e.target.checked });
  });

  // IPC listeners
  api.onState((data) => applyState(data));
  api.onSettings((data) => {
    settings = { ...settings, ...data };
    applySettings();
  });
  api.onVisualizer((bars) => {
    realBars = bars;
    lastRealBarsAt = performance.now();
  });
  api.onLyrics((payload) => {
    const container = $('lyricsScroll');
    if (payload && payload.status === 'ok' && payload.text) {
      const div = document.createElement('div');
      div.className = 'lyrics-text';
      div.textContent = payload.text;
      container.innerHTML = '';
      container.appendChild(div);
    } else {
      const msg = (payload && payload.hint)
        ? payload.hint
        : 'Для цього треку текст зараз недоступний. Спробуй відкрити плеєр YouTube Music або іншу пісню.';
      container.innerHTML = `<div class="lyrics-empty">${msg}</div>`;
    }
  });

  // Boot
  api.getInitialData().then((data) => {
    if (data && data.settings) settings = { ...settings, ...data.settings };
    applySettings();
    if (data && data.state) applyState(data.state);
    requestAnimationFrame(frame);
  });
})();
