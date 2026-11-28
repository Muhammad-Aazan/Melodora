(() => {
  "use strict";

  /* ===================== CONFIG ===================== */
  const YOUTUBE_API_KEY = "AIzaSyDPfxUexnHezLkmD3zMvWm8Srqkd-DBt-k";
  const REGION    = "US";
  const API_BASE  = "https://www.googleapis.com/youtube/v3/";
  const CACHE_TTL = 12 * 60 * 60 * 1000;
  const STORE_KEY = "aurelo:v2";
  const CACHE_KEY = "aurelo:cache:v2";

  const GRADS = [
    ["#7c3aed","#2563eb"],["#db2777","#7c3aed"],["#0ea5e9","#6366f1"],
    ["#a855f7","#1e3a8a"],["#312e81","#c084fc"],["#1d4ed8","#a78bfa"],
    ["#059669","#0ea5e9"],["#f59e0b","#ef4444"],
  ];
  const GENRES  = ["Lo-fi","Synthwave","Hip hop","Indie","Jazz","Electronic","Rock","Ambient","R&B","Classical","Pop","Metal"];
  const ARTISTS = ["The Weeknd","Taylor Swift","Arijit Singh","Coldplay","Dua Lipa","Bad Bunny","Drake","Billie Eilish"];

  const THEMES = ["theme-violet","theme-emerald","theme-rose","theme-amber","theme-cyan"];
  const THEME_LABELS = { "theme-violet":"Violet","theme-emerald":"Emerald","theme-rose":"Rose","theme-amber":"Amber","theme-cyan":"Cyan" };
  const THEME_COLORS = { "theme-violet":"#8b5cf6","theme-emerald":"#10b981","theme-rose":"#f43f5e","theme-amber":"#f59e0b","theme-cyan":"#06b6d4" };

  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const SLEEP_TIMES = [10, 15, 20, 30, 45, 60, 90]; // minutes

  /* ===================== STATE ===================== */
  const saved = readJSON(STORE_KEY, {});
  const state = {
    view: "home",
    query: "",
    plId: null,
    loading: false,
    results: [],
    trending: null,
    liked:     saved.liked     || [],
    playlists: saved.playlists || [],
    recent:    saved.recent    || [],
    queue:   [],
    qIndex:  -1,
    now:     null,
    playing: false,
    shuffle: false,
    repeat:  "off",   // off | all | one
    volume:  saved.volume  ?? 70,
    muted:   saved.muted   ?? false,
    speed:   saved.speed   ?? 1,
    theme:   saved.theme   || "theme-violet",
    failStreak: 0,
    sleepTimer: null,  // setTimeout handle
    sleepEnd:   null,  // ms timestamp
    vizMode:    saved.vizMode || "bars",
    videoMode:  saved.videoMode !== false,  // show video or visualizer
    autoScroll: true,
    cinemaOpen: false,
    lyrics:     [],   // [{time, text}]
    lyricIndex: -1,
    settings: Object.assign({
      crossfade:    false,
      showDuration: true,
      notify:       true,
      autoplay:     true,
    }, saved.settings || {}),
  };

  const known   = new Map();
  let player       = null;
  let playerReady  = false;
  let pendingId    = null;
  let seeking      = false;
  let menuTrack    = null;
  let skipTimer    = null;
  let lastRecorded = null;
  let vizRaf       = null;
  let vizAudioCtx  = null;
  let vizAnalyser  = null;
  let currentSpeedIdx = SPEEDS.indexOf(state.speed) >= 0 ? SPEEDS.indexOf(state.speed) : 2;

  /* ===================== HELPERS ===================== */
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const decode = s => { const t = document.createElement("textarea"); t.innerHTML = s; return t.value; };
  const fmt = sec => {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    return `${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`;
  };
  const refreshIcons = () => window.lucide && window.lucide.createIcons();
  const isLiked    = id  => state.liked.some(t => t.id === id);
  const playlistOf = id  => state.playlists.find(p => p.id === id);
  const remember   = t  => { known.set(t.id, t); return t; };
  const gradientCss = seed => {
    const sum = [...seed].reduce((n,c) => n + c.charCodeAt(0), 0);
    const [a,b] = GRADS[sum % GRADS.length];
    return `background:linear-gradient(135deg,${a},${b})`;
  };
  const coverStyle = (tracks, seed) =>
    tracks[0]?.thumb ? `background-image:url('${esc(tracks[0].thumb)}')` : gradientCss(seed);

  function readJSON(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  }
  function save() {
    writeJSON(STORE_KEY, {
      liked: state.liked, playlists: state.playlists, recent: state.recent,
      volume: state.volume, muted: state.muted, speed: state.speed,
      theme: state.theme, vizMode: state.vizMode, videoMode: state.videoMode,
      settings: state.settings,
    });
  }
  function toast(msg, ms=2400, type="") {
    const el = $("#toast");
    el.textContent = msg;
    el.className = "toast show" + (type ? ` ${type}` : "");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove("show"), ms);
  }

  /* ===================== YOUTUBE DATA API ===================== */
  async function api(endpoint, params) {
    const qs = new URLSearchParams({ ...params, key: YOUTUBE_API_KEY });
    const res = await fetch(`${API_BASE}${endpoint}?${qs}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const quota = data.error?.errors?.[0]?.reason === "quotaExceeded";
      throw new Error(quota ? "Daily YouTube quota reached. Try again tomorrow." :
        data.error?.message || `YouTube request failed (${res.status}).`);
    }
    return data;
  }

  const isoToSec = iso => {
    const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || "");
    return m ? (+m[1]||0)*3600 + (+m[2]||0)*60 + (+m[3]||0) : 0;
  };

  const toTrack = v => ({
    id:       v.id,
    title:    decode(v.snippet.title),
    channel:  decode(v.snippet.channelTitle),
    thumb:    (v.snippet.thumbnails?.maxres || v.snippet.thumbnails?.high ||
               v.snippet.thumbnails?.medium || v.snippet.thumbnails?.default || {}).url || "",
    duration: isoToSec(v.contentDetails?.duration),
  });

  async function playableDetails(ids) {
    if (!ids.length) return [];
    const data = await api("videos", { part:"snippet,contentDetails,status", id:ids.join(",") });
    const order = new Map(ids.map((id,i) => [id,i]));
    return (data.items||[])
      .filter(v => v.status?.embeddable)
      .sort((a,b) => order.get(a.id) - order.get(b.id))
      .map(toTrack);
  }

  async function searchSongs(q) {
    // Check if it's a YouTube URL/ID
    const ytId = extractYTId(q);
    if (ytId) {
      const details = await playableDetails([ytId]);
      return details;
    }
    const data = await api("search", { part:"snippet", type:"video", videoCategoryId:"10", maxResults:24, q });
    return playableDetails((data.items||[]).map(i => i.id?.videoId).filter(Boolean));
  }

  async function trendingMusic() {
    const data = await api("videos", {
      part:"snippet,contentDetails,status", chart:"mostPopular",
      videoCategoryId:"10", regionCode:REGION, maxResults:24,
    });
    return (data.items||[]).filter(v => v.status?.embeddable).map(toTrack);
  }

  function extractYTId(q) {
    const urlMatch = q.match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/);
    return urlMatch ? urlMatch[1] : null;
  }

  async function cached(key, loader) {
    const store = readJSON(CACHE_KEY, {});
    if (store[key] && Date.now() - store[key].t < CACHE_TTL) return store[key].v;
    const value = await loader();
    const next  = readJSON(CACHE_KEY, {});
    next[key]   = { t: Date.now(), v: value };
    const keys  = Object.keys(next);
    if (keys.length > 50) delete next[keys[0]];
    writeJSON(CACHE_KEY, next);
    return value;
  }

  /* ===================== YOUTUBE IFRAME PLAYER ===================== */
  window.onYouTubeIframeAPIReady = () => {
    player = new YT.Player("ytPlayer", {
      width: "100%",
      height: "100%",
      playerVars: { playsinline:1, rel:0, modestbranding:1, enablejsapi:1 },
      events: { onReady:onPlayerReady, onStateChange:onPlayerState, onError:onPlayerError },
    });
  };

  function onPlayerReady() {
    playerReady = true;
    player.setVolume(state.muted ? 0 : state.volume);
    player.setPlaybackRate(state.speed);
    if (pendingId) { player.loadVideoById(pendingId); pendingId = null; }
    setStatusDot("online", "Melodora Ready");
  }

  function onPlayerState(e) {
    const S = YT.PlayerState;
    if (e.data === S.ENDED) return onEnded();
    if (e.data === S.PLAYING) {
      state.playing = true;
      state.failStreak = 0;
      $("#playerFooter").classList.add("playing-state");
      if (state.now && state.now.id !== lastRecorded) {
        lastRecorded = state.now.id;
        recordRecent(state.now);
        maybeNotify(state.now);
      }
      startVisualizer();
    }
    if (e.data === S.PAUSED) {
      state.playing = false;
      $("#playerFooter").classList.remove("playing-state");
    }
    if (e.data === S.BUFFERING) {
      setStatusDot("loading", "Buffering…");
    } else if (playerReady) {
      setStatusDot("online", "Melodora Ready");
    }
    updatePlayer();
    updateCinemaControls();
  }

  function onPlayerError(e) {
    if (e && e.data === 153) {
      showLocalhostNotice();
      $("#stageEmpty").hidden = false;
      $("#stageEmpty span").textContent = "YouTube player blocked. Open via localhost.";
      stopPlayback();
      return;
    }
    state.failStreak += 1;
    if (state.failStreak <= 3 && state.queue.length > 1) {
      toast("This video can't play here — skipping…", 2600, "error");
      skipTimer = setTimeout(next, 1200);
    } else {
      toast("Playback stopped. Try another song.", 3500, "error");
      stopPlayback();
    }
  }

  function onEnded() {
    if (state.repeat === "one") {
      player.seekTo(0, true); player.playVideo();
    } else {
      next();
    }
  }

  function loadTrack(t) {
    clearTimeout(skipTimer);
    state.now = remember(t);
    state.lyrics = [];
    state.lyricIndex = -1;
    if (playerReady) {
      player.loadVideoById(t.id);
      player.setPlaybackRate(state.speed);
    } else {
      pendingId = t.id;
    }
    $("#stageEmpty").hidden = true;
    updatePlayer();
    updateCinemaArt();
    renderQueue();
    fetchLyrics(t.title, t.channel);
  }

  function recordRecent(t) {
    state.recent = [t, ...state.recent.filter(r => r.id !== t.id)].slice(0, 30);
    save();
  }

  function playAt(i) {
    state.qIndex = i;
    loadTrack(state.queue[i]);
  }

  function playFrom(list, index=0) {
    if (!list.length) return;
    state.queue = [...list];
    state.failStreak = 0;
    playAt(index);
  }

  function next() {
    const n = state.queue.length;
    if (!n) return;
    let i = state.qIndex + 1;
    if (state.shuffle && n > 1) {
      do { i = Math.floor(Math.random() * n); } while (i === state.qIndex);
    }
    if (i >= n) {
      if (state.repeat !== "all") return stopPlayback();
      i = 0;
    }
    playAt(i);
  }

  function prev() {
    if (!state.now) return;
    if (playerReady && player.getCurrentTime() > 3) {
      player.seekTo(0, true); return;
    }
    const last = state.repeat === "all" ? state.queue.length - 1 : 0;
    playAt(state.qIndex > 0 ? state.qIndex - 1 : last);
  }

  function togglePlay() {
    if (!state.now) {
      if (state.results.length) playFrom(state.results);
      return;
    }
    if (!playerReady) return;
    if (state.playing) player.pauseVideo();
    else player.playVideo();
  }

  function stopPlayback() {
    state.playing = false;
    $("#playerFooter").classList.remove("playing-state");
    if (playerReady) player.pauseVideo();
    updatePlayer();
  }

  function playNext(t) {
    if (!state.now) return playFrom([t]);
    state.queue.splice(state.qIndex + 1, 0, t);
    renderQueue();
    toast("Will play next ⏭");
  }

  function addToQueue(t) {
    if (!state.now) return playFrom([t]);
    state.queue.push(t);
    renderQueue();
    toast("Added to queue");
  }

  function shuffleQueue() {
    if (state.queue.length < 2) return;
    const current = state.queue[state.qIndex];
    const rest = state.queue.filter((_,i) => i !== state.qIndex);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    state.queue = [current, ...rest];
    state.qIndex = 0;
    renderQueue();
    toast("Queue shuffled 🔀");
  }

  function clearQueue() {
    if (!state.now) return;
    const current = state.queue[state.qIndex];
    state.queue = current ? [current] : [];
    state.qIndex = 0;
    renderQueue();
    toast("Queue cleared");
  }

  function saveQueueAsPlaylist() {
    if (!state.queue.length) return toast("Queue is empty");
    const name = prompt("Save queue as playlist:", `Queue - ${new Date().toLocaleDateString()}`) || "";
    if (!name.trim()) return;
    const p = { id: `p${Date.now()}`, name: name.trim(), tracks: [...state.queue] };
    state.playlists.push(p);
    save();
    renderSidebar();
    toast(`Saved as "${p.name}" ✓`, 3000, "success");
  }

  /* ===================== PROGRESS & TIMERS ===================== */
  function updateProgress() {
    if (!playerReady || !state.now || seeking) return;
    const cur = player.getCurrentTime() || 0;
    const dur = player.getDuration()   || state.now.duration || 0;
    const pct = dur ? (cur / dur) * 100 : 0;

    const seek = $("#seek");
    seek.max = dur || 1;
    seek.value = cur;
    seek.style.setProperty("--p", `${pct}%`);
    $("#curTime").textContent  = fmt(cur);
    $("#durTime").textContent  = fmt(dur);

    // cinema seek sync
    const cs = $("#cinemaSeek");
    if (cs && state.cinemaOpen) {
      cs.max = dur || 1;
      cs.value = cur;
      cs.style.setProperty("--p", `${pct}%`);
      $("#cinemaCurTime").textContent = fmt(cur);
      $("#cinemaDurTime").textContent = fmt(dur);
    }

    // Sleep timer check
    if (state.sleepEnd && Date.now() >= state.sleepEnd) {
      clearSleepTimer();
      stopPlayback();
      toast("Sleep timer ended 🌙", 4000);
    }

    // Lyric sync
    if (state.lyrics.length) syncLyrics(cur);
  }
  setInterval(updateProgress, 350);

  /* ===================== SEEK TOOLTIP ===================== */
  const seekEl = $("#seek");
  seekEl.addEventListener("mousemove", e => {
    const dur = parseFloat(seekEl.max) || 0;
    if (!dur) return;
    const rect = seekEl.getBoundingClientRect();
    const pct  = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const time = pct * dur;
    const tip  = $("#seekTooltip");
    tip.hidden = false;
    tip.textContent = fmt(time);
    tip.style.left  = `${pct * 100}%`;
  });
  seekEl.addEventListener("mouseleave", () => { $("#seekTooltip").hidden = true; });

  /* ===================== HIGHLIGHTS ===================== */
  function updateHighlights() {
    const nowId = state.now?.id;
    document.querySelectorAll(".row").forEach(r => {
      r.classList.toggle("playing", r.dataset.id === nowId);
    });
    document.querySelectorAll("[data-like]").forEach(b => {
      b.classList.toggle("on", isLiked(b.dataset.like));
    });
    document.querySelectorAll(".up-item").forEach(li => {
      li.classList.toggle("now-playing-item", parseInt(li.dataset.qjump) === state.qIndex);
    });
  }

  function updatePlayer() {
    const t = state.now;
    const thumb = t ? `url('${esc(t.thumb)}')` : "none";
    $("#npThumb").style.backgroundImage = thumb;
    $("#npTitle").textContent   = t ? t.title   : "Nothing playing";
    $("#npChannel").textContent = t ? t.channel : "Search a song to start";
    $("#npLike").dataset.like   = t ? t.id : "";
    $("#playBtn").innerHTML     = `<i data-lucide="${state.playing?"pause":"play"}"></i>`;
    $("#shuffleBtn").classList.toggle("on", state.shuffle);
    $("#repeatBtn").classList.toggle("on", state.repeat !== "off");
    $("#repeatBtn").innerHTML   = `<i data-lucide="${state.repeat==="one"?"repeat-1":"repeat"}"></i>`;
    $("#volume").style.setProperty("--p", `${state.muted ? 0 : state.volume}%`);
    $("#volIcon").setAttribute("data-lucide", state.muted || state.volume===0 ? "volume-x" : state.volume<40 ? "volume-1" : "volume-2");
    const speedBadge = $("#speedBtn");
    speedBadge.textContent = `${state.speed}x`;
    speedBadge.classList.toggle("active", state.speed !== 1);
    refreshIcons();
    updateHighlights();
  }

  /* ===================== LYRICS ===================== */
  async function fetchLyrics(title, artist) {
    // Update the label
    const lyricsLabel = $("#lyricsTrackTitle");
    if (lyricsLabel) lyricsLabel.textContent = title;

    // Show skeletons
    const lv = $("#lyricsView");
    if (lv) {
      lv.innerHTML = `<div class="lyrics-loading">${Array.from({length:12},(_,i)=>`<div class="lyrics-skeleton" style="width:${60+Math.random()*35}%"></div>`).join("")}</div>`;
    }

    // Try fetching from lyrics API (uses a proxy-free public API)
    let lines = [];
    try {
      const clean = t => t.replace(/\(.*?\)|\[.*?\]|ft\..*|feat\..*|official.*|lyrics.*|video.*/gi,"").trim();
      const q = encodeURIComponent(`${clean(title)} ${clean(artist)}`);
      const res = await fetch(`https://lyrist.vercel.app/api/${q}`);
      if (res.ok) {
        const data = await res.json();
        if (data.lyrics) {
          lines = data.lyrics.split("\n").filter(l => l.trim());
        }
      }
    } catch {}

    // Fallback: generate rhythmic fake lyrics stanzas
    if (!lines.length) {
      lines = generatePlaceholderLyrics(title);
    }

    // Build timed lyrics (approximated, 3s per line)
    state.lyrics = lines.map((text, i) => ({ time: i * 3, text }));
    state.lyricIndex = -1;
    renderLyrics();
  }

  function generatePlaceholderLyrics(title) {
    return [
      `♪ ${title}`,
      "Lyrics syncing — playing live from YouTube",
      "Every note a story, every beat a memory",
      "Feel the rhythm moving through the night",
      "Lost inside this melody so right",
      "Echoes fade but music stays forever",
      "Hearts aligned beneath the stars together",
      "One more verse before the chorus fades",
      "Carrying the weight of all these days",
      "Let the music wash away the grey",
      "Tomorrow holds a brighter kind of day",
      "So dance until the morning finds us here",
      "Wrapped inside a song we hold so dear",
    ];
  }

  function renderLyrics() {
    const lv = $("#lyricsView");
    if (!lv) return;
    if (!state.lyrics.length) {
      lv.innerHTML = `<p class="muted">No lyrics found for this track.</p>`; return;
    }
    lv.innerHTML = state.lyrics.map((l,i) =>
      `<div class="lyric-line${i===state.lyricIndex?" active":""}" data-lyric="${i}">${esc(l.text)}</div>`
    ).join("");
    // Cinema lyrics
    renderCinemaLyrics();
  }

  function syncLyrics(curTime) {
    if (!state.lyrics.length) return;
    let idx = -1;
    for (let i = state.lyrics.length - 1; i >= 0; i--) {
      if (curTime >= state.lyrics[i].time) { idx = i; break; }
    }
    if (idx === state.lyricIndex) return;
    state.lyricIndex = idx;
    // Update panel lyrics
    document.querySelectorAll(".lyric-line").forEach((el,i) => {
      el.classList.toggle("active", i === idx);
    });
    // Update cinema lyrics
    document.querySelectorAll(".cinema-lyric-line").forEach((el,i) => {
      el.classList.toggle("active", i === idx);
    });
    // Auto-scroll
    if (state.autoScroll && idx >= 0) {
      const panelActive = document.querySelector(".lyric-line.active");
      if (panelActive) panelActive.scrollIntoView({ block:"center", behavior:"smooth" });
      const cinemaActive = document.querySelector(".cinema-lyric-line.active");
      if (cinemaActive) cinemaActive.scrollIntoView({ block:"center", behavior:"smooth" });
    }
  }

  /* ===================== QUEUE RENDER ===================== */
  function renderQueue() {
    const upcoming = state.queue.map((t,i) => ({t,i})).slice(state.qIndex+1);
    const countEl  = $("#queueCount");
    if (countEl) countEl.textContent = `${upcoming.length} song${upcoming.length!==1?"s":""} queued`;

    $("#upList").innerHTML = upcoming.length
      ? upcoming.map(({t,i}) => `
          <li class="up-item" data-qjump="${i}">
            <span class="up-item-num">${i - state.qIndex}</span>
            <div class="thumb sm" style="background-image:url('${esc(t.thumb)}')"></div>
            <div class="info">
              <div class="title">${esc(t.title)}</div>
              <div class="sub">${esc(t.channel)}</div>
            </div>
            <span class="dur">${fmt(t.duration)}</span>
          </li>`).join("")
      : `<li class="up-empty">${state.queue.length ? "Nothing queued after this." : "Play a song to build a queue."}</li>`;
  }

  /* ===================== VISUALIZER ===================== */
  function startVisualizer() {
    // We use CSS animation-based visualizer since YT iframe audio can't be tapped
    const canvas = $("#panelVisualizer");
    if (!canvas) return;
    if (vizRaf) cancelAnimationFrame(vizRaf);
    drawVisualizer(canvas, state.vizMode);
  }

  function drawVisualizer(canvas, mode) {
    const ctx   = canvas.getContext("2d");
    const W     = canvas.offsetWidth;
    const H     = canvas.offsetHeight;
    canvas.width  = W;
    canvas.height = H;

    const accent = getComputedStyle(document.body).getPropertyValue("--accent").trim() || "#8b5cf6";
    const accent2= getComputedStyle(document.body).getPropertyValue("--accent2").trim() || "#5b8cff";
    let frame = 0;

    const drawFrame = () => {
      frame++;
      ctx.clearRect(0, 0, W, H);

      if (mode === "bars") {
        const bars = 48;
        const bw   = W / bars - 1;
        for (let i = 0; i < bars; i++) {
          const h = state.playing
            ? Math.abs(Math.sin(frame * 0.04 + i * 0.4) * 0.5 + Math.sin(frame * 0.07 + i * 0.7) * 0.3 + 0.2) * H * 0.75
            : 2 + Math.abs(Math.sin(i)) * 4;
          const grad = ctx.createLinearGradient(0, H-h, 0, H);
          grad.addColorStop(0, accent);
          grad.addColorStop(1, accent2);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.roundRect(i * (bw+1), H-h, bw, h, [2]);
          ctx.fill();
        }
      } else if (mode === "wave") {
        ctx.beginPath();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        const pts = 128;
        for (let i = 0; i <= pts; i++) {
          const x = (i / pts) * W;
          const amp = state.playing ? H * 0.3 : H * 0.04;
          const y = H/2 + Math.sin(i * 0.15 + frame * 0.06) * amp
                        + Math.sin(i * 0.3  + frame * 0.1) * amp * 0.4;
          i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.stroke();
        // fill under wave
        const grad = ctx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, accent + "44");
        grad.addColorStop(1, "transparent");
        ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      } else if (mode === "pulse") {
        const rings = 4;
        for (let r = 0; r < rings; r++) {
          const radius = state.playing
            ? (60 + r * 28 + Math.sin(frame * 0.07 + r) * 18) * Math.min(W,H) / 340
            : (40 + r * 20) * Math.min(W,H) / 340;
          const alpha  = state.playing ? 0.5 - r * 0.1 : 0.15;
          ctx.beginPath();
          ctx.arc(W/2, H/2, radius, 0, Math.PI*2);
          ctx.strokeStyle = accent + Math.round(alpha*255).toString(16).padStart(2,"0");
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        // Center dot
        const dotR = state.playing ? 8 + Math.abs(Math.sin(frame*0.08))*4 : 6;
        const grad = ctx.createRadialGradient(W/2,H/2,0,W/2,H/2,dotR*3);
        grad.addColorStop(0, accent);
        grad.addColorStop(1, "transparent");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(W/2, H/2, dotR*3, 0, Math.PI*2);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(W/2, H/2, dotR, 0, Math.PI*2);
        ctx.fill();
      }

      vizRaf = requestAnimationFrame(drawFrame);
    };
    drawFrame();
  }

  /* Cinema visualizer */
  function startCinemaVisualizer() {
    const canvas = $("#cinemaVisualizer");
    if (!canvas) return;
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
    const ctx   = canvas.getContext("2d");
    const W = canvas.width, H = canvas.height;
    const accent = getComputedStyle(document.body).getPropertyValue("--accent").trim() || "#8b5cf6";
    let f = 0;
    const draw = () => {
      f++;
      ctx.clearRect(0,0,W,H);
      const bars = 80;
      const bw   = W / bars;
      for (let i = 0; i < bars; i++) {
        const h = state.playing
          ? Math.abs(Math.sin(f * 0.03 + i * 0.3) * 0.5 + Math.sin(f*0.06+i*0.6)*0.3 + 0.1) * H * 0.5
          : 2;
        const alpha = 0.25 - (h/H) * 0.1;
        ctx.fillStyle = accent + Math.round(alpha * 255).toString(16).padStart(2,"0");
        ctx.beginPath();
        ctx.roundRect(i * bw, H - h, bw - 1, h, [2]);
        ctx.fill();
      }
      if (state.cinemaOpen) requestAnimationFrame(draw);
    };
    draw();
  }

  /* ===================== CINEMA MODE ===================== */
  function openCinema() {
    state.cinemaOpen = true;
    $("#cinemaOverlay").hidden = false;
    document.documentElement.requestFullscreen?.().catch(()=>{});
    updateCinemaArt();
    updateCinemaControls();
    renderCinemaLyrics();
    startCinemaVisualizer();
    refreshIcons();
  }

  function closeCinema() {
    state.cinemaOpen = false;
    $("#cinemaOverlay").hidden = true;
    if (document.fullscreenElement) document.exitFullscreen?.();
  }

  function updateCinemaArt() {
    const t = state.now;
    const art    = $("#cinemaArt");
    const glow   = $("#cinemaGlow");
    const title  = $("#cinemaTitle");
    const artist = $("#cinemaArtist");
    const back   = $("#cinemaBackdrop");
    if (!art) return;
    art.style.backgroundImage    = t ? `url('${esc(t.thumb)}')` : "none";
    if (back) back.style.backgroundImage = t ? `url('${esc(t.thumb)}')` : "none";
    if (title)  title.textContent  = t ? t.title   : "Nothing playing";
    if (artist) artist.textContent = t ? t.channel : "Select a song to start";
    if (glow) {
      const idx = t ? [...t.id].reduce((n,c)=>n+c.charCodeAt(0),0) % GRADS.length : 0;
      glow.style.background = `linear-gradient(135deg,${GRADS[idx][0]},${GRADS[idx][1]})`;
    }
  }

  function updateCinemaControls() {
    const bp = $("#cinemaPlay");
    if (bp) bp.innerHTML = `<i data-lucide="${state.playing?"pause":"play"}"></i>`;
    const bs = $("#cinemaShuffle");
    if (bs) bs.classList.toggle("on", state.shuffle);
    const br = $("#cinemaRepeat");
    if (br) { br.classList.toggle("on", state.repeat!=="off"); br.innerHTML=`<i data-lucide="${state.repeat==="one"?"repeat-1":"repeat"}"></i>`; }
    const bl = $("#cinemaLike");
    if (bl) { bl.dataset.like = state.now?.id||""; bl.classList.toggle("on", state.now?isLiked(state.now.id):false); }
    const overlay = $("#cinemaOverlay");
    if (overlay) overlay.classList.toggle("cinema-playing", state.playing);
    refreshIcons();
  }

  function renderCinemaLyrics() {
    const scroller = $("#cinemaLyricsScroller");
    if (!scroller) return;
    if (!state.lyrics.length) {
      scroller.innerHTML = `<p class="cinema-empty-lyrics">Start playing a song to view lyrics</p>`;
      return;
    }
    scroller.innerHTML = state.lyrics.map((l,i) =>
      `<div class="cinema-lyric-line${i===state.lyricIndex?" active":""}" data-lyric="${i}">${esc(l.text)}</div>`
    ).join("");
  }

  /* ===================== LIKES & PLAYLISTS ===================== */
  function toggleLike(t) {
    if (!t) return;
    if (isLiked(t.id)) {
      state.liked = state.liked.filter(x => x.id !== t.id);
      toast("Removed from Liked Songs");
    } else {
      state.liked.unshift(remember(t));
      toast("Added to Liked Songs ♥", 2400, "success");
    }
    save();
    updatePlayer();
    updateCinemaControls();
    if (state.view === "liked") renderContent();
  }

  function createPlaylist(prefill="") {
    openModal("New Playlist", `
      <label class="modal-label">Playlist name</label>
      <input class="modal-input" id="plNameInput" type="text" value="${esc(prefill || `My playlist ${state.playlists.length+1}`)}" maxlength="60" />
    `, [{label:"Cancel",ghost:true,action:"cancel"},{label:"Create",action:"create"}], () => {
      const name = ($("#plNameInput")?.value || "").trim();
      if (!name) return false;
      const p = { id:`p${Date.now()}`, name, tracks:[] };
      state.playlists.push(p);
      save();
      renderSidebar();
      openPlaylist(p.id);
      return true;
    });
    setTimeout(() => { const inp = $("#plNameInput"); if (inp) { inp.focus(); inp.select(); } }, 60);
  }

  function deletePlaylist(id) {
    const p = playlistOf(id);
    if (!p) return;
    openModal(`Delete "${p.name}"?`, `<p class="muted">This action cannot be undone.</p>`,
      [{label:"Cancel",ghost:true,action:"cancel"},{label:"Delete",action:"confirm"}], () => {
        state.playlists = state.playlists.filter(x => x.id !== id);
        save(); renderSidebar(); setView("home"); return true;
      });
  }

  function renamePlaylist(id) {
    const p = playlistOf(id);
    if (!p) return;
    openModal("Rename Playlist", `
      <label class="modal-label">New name</label>
      <input class="modal-input" id="plRenameInput" type="text" value="${esc(p.name)}" maxlength="60" />
    `, [{label:"Cancel",ghost:true,action:"cancel"},{label:"Save",action:"confirm"}], () => {
      const name = ($("#plRenameInput")?.value || "").trim();
      if (!name) return false;
      p.name = name;
      save(); renderSidebar(); renderContent(); return true;
    });
    setTimeout(() => { const inp = $("#plRenameInput"); if (inp) { inp.focus(); inp.select(); } }, 60);
  }

  function addToPlaylist(id, t) {
    const p = playlistOf(id);
    if (!p) return;
    if (p.tracks.some(x => x.id === t.id)) return toast(`Already in ${p.name}`);
    p.tracks.push(remember(t));
    save();
    toast(`Added to "${p.name}" ✓`, 2400, "success");
    if (state.view === "playlist" && state.plId === id) renderContent();
  }

  function removeFromPlaylist(id, trackId) {
    const p = playlistOf(id);
    if (!p) return;
    p.tracks = p.tracks.filter(x => x.id !== trackId);
    save(); renderContent();
  }

  function exportPlaylist(id) {
    const p = playlistOf(id);
    if (!p) return;
    const blob = new Blob([JSON.stringify(p, null, 2)], {type:"application/json"});
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${p.name.replace(/[^a-z0-9]/gi,"_")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast("Playlist exported ✓", 2400, "success");
  }

  function importPlaylist() {
    $("#playlistFileInput").click();
  }

  $("#playlistFileInput").addEventListener("change", e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const data = JSON.parse(ev.target.result);
        if (!data.name || !Array.isArray(data.tracks)) throw new Error("Invalid format");
        const p = { id:`p${Date.now()}`, name:data.name, tracks:data.tracks.map(t=>remember(t)) };
        state.playlists.push(p);
        save(); renderSidebar();
        toast(`Imported "${p.name}" ✓`, 3000, "success");
      } catch { toast("Invalid playlist file", 3000, "error"); }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  /* ===================== MODAL SYSTEM ===================== */
  function openModal(title, bodyHTML, buttons, onConfirm) {
    $("#modalTitle").textContent = title;
    $("#modalBody").innerHTML   = bodyHTML;
    $("#modalFooter").innerHTML = buttons.map(b =>
      `<button class="btn${b.ghost?" ghost":""}" data-modal-btn="${b.action}">${esc(b.label)}</button>`
    ).join("");
    $("#modalOverlay").hidden = false;
    $("#modalOverlay")._onConfirm = onConfirm;
    refreshIcons();
  }

  function closeModal() { $("#modalOverlay").hidden = true; }

  $("#modalClose").addEventListener("click", closeModal);
  $("#modalOverlay").addEventListener("click", e => {
    if (e.target === $("#modalOverlay")) closeModal();
  });
  $("#modalFooter").addEventListener("click", e => {
    const btn = e.target.closest("[data-modal-btn]");
    if (!btn) return;
    if (btn.dataset.modalBtn === "cancel") { closeModal(); return; }
    const ok = $("#modalOverlay")._onConfirm?.();
    if (ok !== false) closeModal();
  });

  /* ===================== SETTINGS MODAL ===================== */
  function openSettings() {
    const html = `
      <span class="settings-section-title">Appearance</span>
      <div class="settings-row">
        <div>
          <div class="settings-row-label">Theme Color</div>
          <div class="settings-row-desc">Choose your accent color</div>
        </div>
        <div class="theme-swatch-row">
          ${THEMES.map(t=>`<div class="theme-swatch${state.theme===t?" active":""}" data-theme="${t}" style="background:${THEME_COLORS[t]}" title="${THEME_LABELS[t]}"></div>`).join("")}
        </div>
      </div>
      <span class="settings-section-title" style="margin-top:8px">Playback</span>
      <div class="settings-row">
        <div><div class="settings-row-label">Autoplay next song</div></div>
        <label class="toggle-switch">
          <input type="checkbox" data-setting="autoplay" ${state.settings.autoplay?"checked":""}>
          <span class="toggle-slider"></span>
        </label>
      </div>
      <div class="settings-row">
        <div><div class="settings-row-label">Desktop Notifications</div><div class="settings-row-desc">Show a notification when a new song starts</div></div>
        <label class="toggle-switch">
          <input type="checkbox" data-setting="notify" ${state.settings.notify?"checked":""}>
          <span class="toggle-slider"></span>
        </label>
      </div>
      <div class="settings-row">
        <div><div class="settings-row-label">Auto-scroll Lyrics</div></div>
        <label class="toggle-switch">
          <input type="checkbox" data-setting-direct="autoScroll" ${state.autoScroll?"checked":""}>
          <span class="toggle-slider"></span>
        </label>
      </div>
      <span class="settings-section-title" style="margin-top:8px">Data</span>
      <div class="settings-row">
        <div><div class="settings-row-label">Clear History</div></div>
        <button class="btn ghost" id="clearHistoryBtn">Clear</button>
      </div>
      <div class="settings-row">
        <div><div class="settings-row-label">Clear API Cache</div></div>
        <button class="btn ghost" id="clearCacheBtn">Clear</button>
      </div>
    `;
    openModal("Settings", html, [{label:"Done",action:"confirm"}], () => true);

    // Attach swatch listeners
    setTimeout(() => {
      document.querySelectorAll(".theme-swatch").forEach(s => {
        s.addEventListener("click", () => applyTheme(s.dataset.theme));
      });
      const ch = document.getElementById("clearHistoryBtn");
      const cc = document.getElementById("clearCacheBtn");
      if (ch) ch.addEventListener("click", () => { state.recent=[]; save(); toast("History cleared"); });
      if (cc) cc.addEventListener("click", () => { writeJSON(CACHE_KEY,{}); toast("Cache cleared"); });
      document.querySelectorAll("[data-setting]").forEach(inp => {
        inp.addEventListener("change", () => {
          state.settings[inp.dataset.setting] = inp.checked;
          save();
        });
      });
      document.querySelectorAll("[data-setting-direct]").forEach(inp => {
        inp.addEventListener("change", () => {
          state[inp.dataset.settingDirect] = inp.checked;
        });
      });
    }, 50);
  }

  /* ===================== SHORTCUTS MODAL ===================== */
  function openShortcuts() {
    const shortcuts = [
      ["Space","Play / Pause"],["←","Previous track"],["→","Next track"],
      ["/","Focus search"],["F","Toggle cinema mode"],["M","Mute / Unmute"],
      ["S","Toggle shuffle"],["R","Cycle repeat mode"],["Q","Toggle queue panel"],
      ["Esc","Close menu / cinema"],["L","Like current song"],
    ];
    const html = `<div class="shortcuts-grid">${shortcuts.map(([k,d])=>`
      <span class="kbd">${esc(k)}</span>
      <span class="kbd-desc">${esc(d)}</span>
    `).join("")}</div>`;
    openModal("Keyboard Shortcuts", html, [{label:"Close",action:"confirm"}], () => true);
  }

  /* ===================== SLEEP TIMER ===================== */
  function openSleepTimer() {
    const remaining = state.sleepEnd ? Math.max(0, Math.round((state.sleepEnd - Date.now()) / 60000)) : null;
    const html = `
      <p class="muted" style="margin-bottom:8px">${remaining!=null ? `Sleep timer active: ~${remaining}m remaining` : "Stop music after a set time."}</p>
      <div class="chips" style="flex-wrap:wrap">
        ${SLEEP_TIMES.map(m=>`<button class="chip" data-sleep="${m}">${m}m</button>`).join("")}
        ${remaining!=null ? `<button class="chip" data-sleep="cancel" style="border-color:#ef4444;color:#ef4444">Cancel timer</button>` : ""}
      </div>
    `;
    openModal("Sleep Timer 🌙", html, [{label:"Close",action:"confirm"}], () => true);
    setTimeout(() => {
      document.querySelectorAll("[data-sleep]").forEach(btn => {
        btn.addEventListener("click", () => {
          closeModal();
          if (btn.dataset.sleep === "cancel") { clearSleepTimer(); toast("Sleep timer cancelled"); }
          else { setSleepTimer(parseInt(btn.dataset.sleep)); }
        });
      });
    }, 50);
  }

  function setSleepTimer(minutes) {
    clearSleepTimer();
    state.sleepEnd = Date.now() + minutes * 60 * 1000;
    const badge = $("#sleepBadge");
    badge.hidden = false;
    badge.textContent = minutes >= 60 ? `${Math.round(minutes/60)}h` : `${minutes}m`;
    toast(`Sleep timer set for ${minutes} minutes 🌙`);
  }

  function clearSleepTimer() {
    state.sleepEnd = null;
    const badge = $("#sleepBadge");
    if (badge) badge.hidden = true;
  }

  /* ===================== SPEED CYCLE ===================== */
  function cycleSpeed() {
    currentSpeedIdx = (currentSpeedIdx + 1) % SPEEDS.length;
    state.speed = SPEEDS[currentSpeedIdx];
    if (playerReady) player.setPlaybackRate(state.speed);
    save();
    updatePlayer();
    toast(`Speed: ${state.speed}x`);
  }

  /* ===================== VOLUME & MUTE ===================== */
  function toggleMute() {
    state.muted = !state.muted;
    if (playerReady) player.setVolume(state.muted ? 0 : state.volume);
    updatePlayer();
    save();
  }

  /* ===================== THEME ===================== */
  function applyTheme(theme) {
    document.body.className = document.body.className.replace(/theme-\S+/g,"").trim();
    document.body.classList.add(theme);
    state.theme = theme;
    save();
    // Update swatches in open modal
    document.querySelectorAll(".theme-swatch").forEach(s => {
      s.classList.toggle("active", s.dataset.theme === theme);
    });
    // Restart visualizer to pick new colors
    if (state.playing) startVisualizer();
  }

  function cycleTheme() {
    const idx = THEMES.indexOf(state.theme);
    applyTheme(THEMES[(idx+1) % THEMES.length]);
    toast(`Theme: ${THEME_LABELS[state.theme]}`);
  }

  /* ===================== STATUS DOT ===================== */
  function setStatusDot(state_, text) {
    const dot  = $("#statusDot");
    const label= $("#statusText");
    if (dot)  { dot.className  = `status-dot ${state_}`; }
    if (label){ label.textContent = text; }
  }

  /* ===================== NOTIFICATIONS ===================== */
  async function maybeNotify(t) {
    if (!state.settings.notify) return;
    if (!("Notification" in window)) return;
    if (Notification.permission === "default") await Notification.requestPermission();
    if (Notification.permission === "granted") {
      new Notification("Melodora", { body:`Now playing: ${t.title}`, icon: t.thumb || "" });
    }
  }

  /* ===================== CONTEXT MENU ===================== */
  function openMenu(btn, t) {
    if (!t) return;
    menuTrack = t;
    const liked = isLiked(t.id);
    const items = [
      {icon:"play",       act:"play",      label:"Play now"},
      {icon:"skip-forward", act:"play-next", label:"Play next"},
      {icon:"list-end",   act:"queue",     label:"Add to queue"},
      {icon:liked?"heart-off":"heart", act:"like", label: liked?"Remove from Liked":"Like song"},
      ...(state.playlists.length ? [{icon:"",act:"sep"}] : []),
      ...state.playlists.map(p=>({icon:"plus-circle",act:`add:${p.id}`,label:`Add to "${p.name}"`})),
    ];
    if (state.view==="playlist") items.push({icon:"trash-2",act:"remove",label:"Remove from playlist"});

    const menu = $("#menu");
    menu.innerHTML = items.map(item =>
      item.act==="sep"
        ? `<div class="menu-sep"></div>`
        : `<button data-act="${esc(item.act)}">${item.icon?`<i data-lucide="${item.icon}"></i>`:""}${esc(item.label)}</button>`
    ).join("");
    menu.hidden = false;
    const r = btn.getBoundingClientRect();
    const left = Math.min(r.right - menu.offsetWidth, innerWidth  - menu.offsetWidth - 8);
    const top  = Math.min(r.bottom + 6,              innerHeight - menu.offsetHeight - 8);
    menu.style.left = `${Math.max(8,left)}px`;
    menu.style.top  = `${Math.max(8,top)}px`;
    refreshIcons();
  }

  function closeMenu() { $("#menu").hidden = true; menuTrack = null; }

  /* ===================== VIEWS ===================== */
  const section = (title, body, extra="") =>
    `<section><div class="block-head"><h2>${esc(title)}</h2>${extra}</div>${body}</section>`;
  const note   = msg => `<p class="muted">${esc(msg)}</p>`;
  const playAllBtn = key =>
    `<button class="btn" data-play-all="${esc(key)}"><i data-lucide="play"></i>Play all</button>`;
  const genreChips = () =>
    `<div class="chips">${GENRES.map(g=>`<button class="chip" data-search="${esc(g)} music">${esc(g)}</button>`).join("")}</div>`;

  function listFor(key) {
    if (key==="trending") return state.trending || [];
    if (key==="recent")   return state.recent;
    if (key==="liked")    return state.liked;
    if (key==="search")   return state.results;
    if (key?.startsWith("pl:")) return playlistOf(key.slice(3))?.tracks || [];
    return [];
  }

  function rowHTML(t, i, key) {
    remember(t);
    return `
      <div class="row" data-id="${esc(t.id)}" data-list="${esc(key)}" data-idx="${i}">
        <span class="num">
          <span class="row-num-text">${i+1}</span>
          <span class="eq-anim"><span></span><span></span><span></span><span></span></span>
        </span>
        <div class="row-play-hover"><i data-lucide="play"></i></div>
        <div class="thumb" style="background-image:url('${esc(t.thumb)}')"></div>
        <div class="info"><div class="title">${esc(t.title)}</div><div class="sub">${esc(t.channel)}</div></div>
        <span class="dur">${fmt(t.duration)}</span>
        <button class="icon-btn sm" data-like="${esc(t.id)}" title="Like"><i data-lucide="heart"></i></button>
        <button class="icon-btn sm" data-more="${esc(t.id)}" title="More options"><i data-lucide="more-horizontal"></i></button>
      </div>`;
  }

  function listHTML(tracks, key, emptyMsg) {
    return tracks.length
      ? `<div class="list">${tracks.map((t,i)=>rowHTML(t,i,key)).join("")}</div>`
      : note(emptyMsg);
  }

  function cardHTML(t, key, i) {
    remember(t);
    return `
      <div class="card" data-list="${esc(key)}" data-idx="${i}">
        <div class="cover" style="background-image:url('${esc(t.thumb)}')">
          <span class="card-play"><i data-lucide="play"></i></span>
        </div>
        <div class="card-title">${esc(t.title)}</div>
        <div class="card-sub">${esc(t.channel)}</div>
      </div>`;
  }

  function playlistCard(p) {
    return `
      <div class="card${state.view==="playlist"&&state.plId===p.id?" active-card":""}" data-open="${esc(p.id)}">
        <div class="cover" style="${coverStyle(p.tracks,p.id)}">
          <span class="card-play" data-play-all="pl:${esc(p.id)}"><i data-lucide="play"></i></span>
        </div>
        <div class="card-title">${esc(p.name)}</div>
        <div class="card-sub">${p.tracks.length} songs</div>
      </div>`;
  }

  function heroHTML(kicker, title, sub, cover, actions) {
    return `
      <div class="hero">
        <div class="hero-cover" style="${cover}"></div>
        <div>
          <span class="kicker">${esc(kicker)}</span>
          <h1 class="page-title">${esc(title)}</h1>
          <p class="muted">${esc(sub)}</p>
          <div class="btn-row">${actions}</div>
        </div>
      </div>`;
  }

  function skeletonGrid(n=12) {
    return `<div class="skeleton-grid">${Array.from({length:n},()=>`
      <div class="skeleton-card">
        <div class="skeleton-cover"></div>
        <div class="skeleton-line mt"></div>
        <div class="skeleton-line w80 mt" style="margin-top:5px"></div>
      </div>`).join("")}</div>`;
  }

  /* ===== HOME VIEW ===== */
  function homeView() {
    const h = new Date().getHours();
    const hello = h<12?"Good morning ☀️":h<17?"Good afternoon 🎵":"Good evening 🌙";
    const sub   = h<12?"Ready for a fresh playlist?":h<17?"Keep the music going":h<21?"Wind down with great tunes":"Late night vibes on";

    let trending = skeletonGrid();
    if (state.trending) {
      trending = state.trending.length
        ? `<div class="grid">${state.trending.slice(0,12).map((t,i)=>cardHTML(t,"trending",i)).join("")}</div>`
        : note("No trending songs right now.");
    }
    const recent = state.recent.length
      ? `<div class="grid">${state.recent.slice(0,8).map((t,i)=>cardHTML(t,"recent",i)).join("")}</div>`
      : note("Songs you play will appear here.");
    const playlists = state.playlists.length
      ? `<div class="grid">${state.playlists.map(playlistCard).join("")}</div>`
      : note("Hit the + button in the sidebar to create a playlist.");
    const artists = `<div class="artists">${ARTISTS.map(a=>
      `<button class="artist" data-search="${esc(a)}"><span class="avatar">${esc(a[0])}</span>${esc(a)}</button>`
    ).join("")}</div>`;

    return `
      <div>
        <h1 class="greet">${hello}</h1>
        <p class="greet-sub">${sub}</p>
      </div>
      ${section("Trending Now",   trending)}
      ${section("Recently Played", recent)}
      ${section("Your Playlists", playlists)}
      ${section("Popular Artists", artists)}
      ${section("Browse by Genre", genreChips())}`;
  }

  /* ===== SEARCH VIEW ===== */
  function searchView() {
    if (!state.query) {
      return `
        <h1 class="page-title">Search</h1>
        <p class="muted" style="margin-top:-20px">Type a song, artist or mood — or paste a YouTube link.</p>
        ${section("Browse Genres", genreChips())}
        ${section("Popular Artists", `<div class="artists">${ARTISTS.map(a=>
          `<button class="artist" data-search="${esc(a)}"><span class="avatar">${esc(a[0])}</span>${esc(a)}</button>`
        ).join("")}</div>`)}`;
    }
    if (state.loading) return `
      <h1 class="page-title">${esc(state.query)}</h1>
      ${skeletonGrid(12)}`;
    return `
      <div class="page-head">
        <h1 class="page-title">Results for "${esc(state.query)}"</h1>
        ${state.results.length ? playAllBtn("search") : ""}
      </div>
      ${listHTML(state.results,"search","No playable results found — try different keywords.")}`;
  }

  /* ===== LIKED SONGS VIEW ===== */
  function likedView() {
    const actions = state.liked.length ? playAllBtn("liked") : "";
    return heroHTML("Collection","Liked Songs",`${state.liked.length} songs saved`,
      coverStyle(state.liked,"liked"), actions)
      + listHTML(state.liked,"liked","Tap the ♥ on any song to save it here.");
  }

  /* ===== HISTORY VIEW ===== */
  function recentView() {
    return `
      <div class="page-head">
        <h1 class="page-title">History</h1>
        ${state.recent.length?`<button class="btn ghost" id="clearHistoryInline"><i data-lucide="trash-2"></i>Clear</button>`:""}
      </div>
      ${listHTML(state.recent,"recent","Songs you play will appear here.")}`;
  }

  /* ===== PLAYLIST VIEW ===== */
  function playlistView() {
    const p = playlistOf(state.plId);
    if (!p) return note("This playlist no longer exists.");
    const actions =
      (p.tracks.length ? playAllBtn(`pl:${p.id}`) : "")
      + `<button class="btn ghost" id="renamePlaylistBtn"><i data-lucide="pencil"></i>Rename</button>`
      + `<button class="btn ghost" id="exportPlaylistBtn"><i data-lucide="upload"></i>Export</button>`
      + `<button class="btn ghost" data-delete="${esc(p.id)}"><i data-lucide="trash-2"></i>Delete</button>`;
    return heroHTML("Playlist", p.name, `${p.tracks.length} songs`, coverStyle(p.tracks,p.id), actions)
      + listHTML(p.tracks,`pl:${p.id}`,"Empty playlist — use the ⋯ menu on a song to add it here.");
  }

  const VIEWS = { home:homeView, search:searchView, liked:likedView, recent:recentView, playlist:playlistView };

  function renderContent() {
    $("#content").innerHTML = VIEWS[state.view]?.() || "";
    refreshIcons();
    updateHighlights();
    // Attach inline action buttons
    const chi = document.getElementById("clearHistoryInline");
    if (chi) chi.addEventListener("click", () => { state.recent=[]; save(); renderContent(); toast("History cleared"); });
    const rp = document.getElementById("renamePlaylistBtn");
    if (rp) rp.addEventListener("click", () => renamePlaylist(state.plId));
    const ep = document.getElementById("exportPlaylistBtn");
    if (ep) ep.addEventListener("click", () => exportPlaylist(state.plId));
  }

  function renderSidebar() {
    const accent = `var(--grad)`;
    $("#plList").innerHTML = state.playlists.length
      ? state.playlists.map(p => `
          <li>
            <button data-open="${esc(p.id)}" class="${state.plId===p.id&&state.view==="playlist"?"active":""}">
              <div class="pl-item-art" style="${coverStyle(p.tracks,p.id)}"></div>
              <span>${esc(p.name)}</span>
            </button>
          </li>`).join("")
      : `<li class="muted small" style="padding:8px 10px">No playlists yet</li>`;
  }

  function setView(view) {
    state.view = view;
    document.querySelectorAll(".nav button").forEach(b => b.classList.toggle("active", b.dataset.view===view));
    $("#app").classList.remove("nav-open","panel-open");
    $("#main").scrollTop = 0;
    renderContent();
  }

  function openPlaylist(id) {
    state.plId = id;
    setView("playlist");
    renderSidebar();
  }

  /* ===================== SEARCH ===================== */
  async function runSearch(raw) {
    const q = raw.trim();
    if (!q) return;
    state.query   = q;
    state.loading = true;
    setView("search");
    setStatusDot("loading", "Searching…");

    const clear = $("#searchClear");
    if (clear) clear.hidden = false;

    let results = [];
    try {
      results = await cached(`search:${q.toLowerCase()}`, () => searchSongs(q));
    } catch(err) {
      toast(err.message, 5000, "error");
    }
    if (state.query !== q) return;
    state.results = results;
    state.loading = false;
    setStatusDot("online", "Melodora Ready");
    renderContent();
  }

  async function loadTrending() {
    setStatusDot("loading","Loading trending…");
    try {
      state.trending = await cached(`trending:${REGION}`, trendingMusic);
    } catch(err) {
      state.trending = [];
      toast(err.message, 5000, "error");
    }
    setStatusDot("online","Connected to YouTube");
    if (state.view==="home") renderContent();
  }

  /* ===================== LOCALHOST NOTICE ===================== */
  function showLocalhostNotice() {
    const b = $("#banner");
    b.innerHTML = "<strong>YouTube playback needs a local server.</strong> Run "
      + "<code>py -m http.server 8000</code> (or <code>python -m http.server 8000</code>) "
      + "in this folder, then open <code>http://localhost:8000</code>.";
    b.hidden = false;
  }

  function loadYouTubeApi() {
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => { toast("Could not load the YouTube player. Check your connection.", 6000,"error"); setStatusDot("offline","Offline"); };
    document.head.appendChild(s);
  }

  /* ===================== VIDEO / VISUALIZER TOGGLE ===================== */
  function toggleVideoMode() {
    state.videoMode = !state.videoMode;
    const ytDiv = $("#ytPlayer");
    const canvas= $("#stageCanvas");
    const icon  = $("#videoToggleIcon");
    const label = $("#videoToggleText");
    ytDiv.style.display = state.videoMode ? "" : "none";
    icon.setAttribute("data-lucide", state.videoMode ? "video" : "activity");
    if (label) label.textContent = state.videoMode ? "Video" : "Visualizer";
    save();
    refreshIcons();
    if (!state.videoMode) {
      const sc = document.getElementById("stageCanvas");
      if (sc) drawVisualizer(sc, state.vizMode);
    }
  }

  /* ===================== GLOBAL EVENT DELEGATION ===================== */
  document.addEventListener("click", e => {
    const t = e.target;
    if (!t.closest("#menu") && !t.closest("[data-more]")) closeMenu();

    const like = t.closest("[data-like]");
    if (like && like.dataset.like) return toggleLike(known.get(like.dataset.like));

    const more = t.closest("[data-more]");
    if (more) return openMenu(more, known.get(more.dataset.more));

    const playAll = t.closest("[data-play-all]");
    if (playAll) return playFrom(listFor(playAll.dataset.playAll));

    const jump = t.closest("[data-qjump]");
    if (jump) return playAt(Number(jump.dataset.qjump));

    const row = t.closest("[data-idx]");
    if (row && !t.closest("[data-like]") && !t.closest("[data-more]"))
      return playFrom(listFor(row.dataset.list), Number(row.dataset.idx));

    const del = t.closest("[data-delete]");
    if (del) return deletePlaylist(del.dataset.delete);

    const open = t.closest("[data-open]");
    if (open) return openPlaylist(open.dataset.open);

    const search = t.closest("[data-search]");
    if (search) {
      $("#searchInput").value = search.dataset.search;
      return runSearch(search.dataset.search);
    }

    const view = t.closest("[data-view]");
    if (view) return setView(view.dataset.view);

    const lyricLine = t.closest("[data-lyric]");
    if (lyricLine && playerReady && state.lyrics.length) {
      const idx = parseInt(lyricLine.dataset.lyric);
      const time = state.lyrics[idx]?.time ?? 0;
      player.seekTo(time, true);
    }

    const vizMode = t.closest("[data-viz]");
    if (vizMode) {
      state.vizMode = vizMode.dataset.viz;
      save();
      document.querySelectorAll("[data-viz]").forEach(b => b.classList.toggle("active", b.dataset.viz===state.vizMode));
      $("#vizModeLabel").textContent = `Mode: ${state.vizMode.charAt(0).toUpperCase()+state.vizMode.slice(1)}`;
      startVisualizer();
    }

    const tab = t.closest("[data-tab]");
    if (tab) {
      const id = tab.dataset.tab;
      document.querySelectorAll(".now-tab").forEach(b => b.classList.toggle("active", b.dataset.tab===id));
      document.getElementById("queueTabContent").hidden     = id !== "queue";
      document.getElementById("lyricsTabContent").hidden    = id !== "lyrics";
      document.getElementById("visualizerTabContent").hidden= id !== "visualizer";
      if (id === "visualizer") startVisualizer();
    }
  });

  /* Context menu handler */
  $("#menu").addEventListener("click", e => {
    const btn = e.target.closest("[data-act]");
    if (!btn || !menuTrack) return;
    const t   = menuTrack;
    const act = btn.dataset.act;
    closeMenu();
    if (act==="play")       playFrom([t]);
    else if (act==="play-next") playNext(t);
    else if (act==="queue")     addToQueue(t);
    else if (act==="like")      toggleLike(t);
    else if (act==="remove")    removeFromPlaylist(state.plId, t.id);
    else if (act.startsWith("add:")) addToPlaylist(act.slice(4), t);
  });

  /* Player bar buttons */
  $("#playBtn").addEventListener("click", togglePlay);
  $("#nextBtn").addEventListener("click", next);
  $("#prevBtn").addEventListener("click", prev);
  $("#shuffleBtn").addEventListener("click", () => { state.shuffle = !state.shuffle; updatePlayer(); });
  $("#repeatBtn").addEventListener("click", () => {
    state.repeat = {off:"all",all:"one",one:"off"}[state.repeat];
    updatePlayer();
  });
  $("#npLike").addEventListener("click", () => toggleLike(state.now));
  $("#speedBtn").addEventListener("click", cycleSpeed);
  $("#muteBtn").addEventListener("click", toggleMute);
  $("#sleepBtn").addEventListener("click", openSleepTimer);

  /* Seek */
  $("#seek").addEventListener("input", e => {
    seeking = true;
    $("#curTime").textContent = fmt(e.target.value);
    $("#seek").style.setProperty("--p", `${(e.target.value / (e.target.max||1)) * 100}%`);
  });
  $("#seek").addEventListener("change", e => {
    if (playerReady && state.now) player.seekTo(Number(e.target.value), true);
    seeking = false;
  });

  /* Volume */
  $("#volume").addEventListener("input", e => {
    state.volume = Number(e.target.value);
    state.muted  = false;
    if (playerReady) player.setVolume(state.volume);
    updatePlayer();
  });
  $("#volume").addEventListener("change", () => save());

  /* Cinema seek */
  const cinemaSeek = $("#cinemaSeek");
  if (cinemaSeek) {
    cinemaSeek.addEventListener("input", e => {
      seeking = true;
      $("#cinemaCurTime").textContent = fmt(e.target.value);
      cinemaSeek.style.setProperty("--p", `${(e.target.value/(e.target.max||1))*100}%`);
    });
    cinemaSeek.addEventListener("change", e => {
      if (playerReady && state.now) player.seekTo(Number(e.target.value), true);
      seeking = false;
    });
  }

  /* Cinema controls */
  const cinemaPlay    = document.getElementById("cinemaPlay");
  const cinemaPrev    = document.getElementById("cinemaPrev");
  const cinemaNext    = document.getElementById("cinemaNext");
  const cinemaShuffle = document.getElementById("cinemaShuffle");
  const cinemaRepeat  = document.getElementById("cinemaRepeat");
  const cinemaClose   = document.getElementById("cinemaClose");
  const cinemaLike    = document.getElementById("cinemaLike");
  if (cinemaPlay)    cinemaPlay.addEventListener("click", togglePlay);
  if (cinemaPrev)    cinemaPrev.addEventListener("click", prev);
  if (cinemaNext)    cinemaNext.addEventListener("click", next);
  if (cinemaShuffle) cinemaShuffle.addEventListener("click", () => { state.shuffle=!state.shuffle; updatePlayer(); updateCinemaControls(); });
  if (cinemaRepeat)  cinemaRepeat.addEventListener("click", () => { state.repeat={off:"all",all:"one",one:"off"}[state.repeat]; updatePlayer(); updateCinemaControls(); });
  if (cinemaClose)   cinemaClose.addEventListener("click", closeCinema);
  if (cinemaLike)    cinemaLike.addEventListener("click", () => toggleLike(state.now));

  document.getElementById("cinemaThemeBtn")?.addEventListener("click", () => { cycleTheme(); });
  document.getElementById("cinemaLyricsCopy")?.addEventListener("click", () => copyLyrics());

  /* Panel & sidebar toggles */
  $("#panelBtn").addEventListener("click",  () => $("#app").classList.toggle("panel-open"));
  $("#menuBtn").addEventListener("click",   () => $("#app").classList.toggle("nav-open"));
  $("#scrim").addEventListener("click",     () => $("#app").classList.remove("nav-open","panel-open"));
  $("#newPlaylist").addEventListener("click",          createPlaylist);
  $("#importPlaylistBtn").addEventListener("click",    importPlaylist);
  $("#cinemaBtn").addEventListener("click",            openCinema);
  $("#themeBtn").addEventListener("click",             cycleTheme);
  $("#shortcutsBtn").addEventListener("click",         openShortcuts);
  $("#settingsBtn").addEventListener("click",          openSettings);
  $("#sidebarSettingsBtn").addEventListener("click",   openSettings);
  $("#sidebarShortcutsBtn").addEventListener("click",  openShortcuts);
  $("#lyricsQuickBtn").addEventListener("click", () => {
    // Switch to lyrics tab in the now panel and open it
    document.querySelectorAll(".now-tab").forEach(b => b.classList.toggle("active", b.dataset.tab==="lyrics"));
    ["queue","visualizer"].forEach(id => document.getElementById(`${id}TabContent`).hidden=true);
    document.getElementById("lyricsTabContent").hidden = false;
    // On mobile open the panel
    $("#app").classList.add("panel-open");
  });
  $("#videoToggleBtn").addEventListener("click", toggleVideoMode);

  /* Queue actions */
  document.getElementById("shuffleQueueBtn")?.addEventListener("click",  shuffleQueue);
  document.getElementById("saveQueuePlBtn")?.addEventListener("click",   saveQueueAsPlaylist);
  document.getElementById("clearQueueBtn")?.addEventListener("click",    clearQueue);

  /* Copy lyrics */
  function copyLyrics() {
    if (!state.lyrics.length) return toast("No lyrics to copy");
    navigator.clipboard?.writeText(state.lyrics.map(l=>l.text).join("\n"))
      .then(() => toast("Lyrics copied ✓", 2400, "success"))
      .catch(() => toast("Copy failed"));
  }
  document.getElementById("copyLyricsBtn")?.addEventListener("click",   copyLyrics);
  document.getElementById("autoScrollToggle")?.addEventListener("click", e => {
    state.autoScroll = !state.autoScroll;
    e.currentTarget.classList.toggle("active", state.autoScroll);
    toast(`Auto-scroll ${state.autoScroll?"on":"off"}`);
  });

  /* Search input */
  let searchTimer = null;
  $("#searchInput").addEventListener("input", e => {
    const q = e.target.value.trim();
    const clear = $("#searchClear");
    if (clear) clear.hidden = !q;
    clearTimeout(searchTimer);
    if (q.length >= 2 && q !== state.query)
      searchTimer = setTimeout(() => runSearch(q), 900);
  });
  $("#searchForm").addEventListener("submit", e => { e.preventDefault(); runSearch($("#searchInput").value); });
  $("#searchClear")?.addEventListener("click", () => {
    $("#searchInput").value = "";
    state.query = "";
    $("#searchClear").hidden = true;
    setView("search");
  });

  /* Keyboard shortcuts */
  document.addEventListener("keydown", e => {
    const typing = /INPUT|TEXTAREA/.test(e.target.tagName);
    if (e.key==="Escape") { closeMenu(); closeCinema(); closeModal(); }
    if (e.key==="/" && !typing) { e.preventDefault(); $("#searchInput").focus(); }
    if (e.code==="Space" && !typing) { e.preventDefault(); togglePlay(); }
    if ((e.key==="ArrowRight"||e.key==="l"||e.key==="L") && !typing) next();
    if ((e.key==="ArrowLeft" ||e.key==="j"||e.key==="J") && !typing) prev();
    if ((e.key==="m"||e.key==="M") && !typing) toggleMute();
    if ((e.key==="s"||e.key==="S") && !typing) { state.shuffle=!state.shuffle; updatePlayer(); toast(`Shuffle ${state.shuffle?"on":"off"}`); }
    if ((e.key==="r"||e.key==="R") && !typing) { state.repeat={off:"all",all:"one",one:"off"}[state.repeat]; updatePlayer(); }
    if ((e.key==="f"||e.key==="F") && !typing) { state.cinemaOpen ? closeCinema() : openCinema(); }
    if ((e.key==="q"||e.key==="Q") && !typing) $("#panelBtn").click();
    if ((e.key==="l"||e.key==="L") && e.ctrlKey) toggleLike(state.now);
    if (e.key==="?" || (e.key==="h"&&!typing)) openShortcuts();
  });

  /* Fullscreen ESC */
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && state.cinemaOpen) closeCinema();
  });

  /* ===================== INIT ===================== */
  applyTheme(state.theme);
  if (location.protocol === "file:") showLocalhostNotice();
  renderSidebar();
  setView("home");
  updatePlayer();
  renderQueue();
  loadYouTubeApi();
  loadTrending();
  setStatusDot("loading","Connecting…");
  // Start visualizer in idle state
  setTimeout(() => {
    const c = $("#panelVisualizer");
    if (c) drawVisualizer(c, state.vizMode);
  }, 400);
  // Apply volume
  $("#volume").value = state.volume;
  $("#volume").style.setProperty("--p", `${state.volume}%`);
})();
