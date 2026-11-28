# 🎵 Melodora — Stream • Discover • Enjoy

A modern, high-performance web music player powered by the YouTube Player API with rich visualizers, synchronized lyrics, custom playlists, and immersive cinema mode.

![Melodora](https://raw.githubusercontent.com/Muhammad-Aazan/Melodora/main/preview.png)

## ✨ Features

- **🎧 Seamless Streaming**: Stream millions of songs, tracks, artists, and playlists directly via YouTube.
- **🎤 Synchronized Lyrics**: Real-time line-by-line lyrics with auto-scroll and click-to-seek support.
- **🌊 Interactive Audio Visualizer**: 3 dynamic visualizer modes (Frequency Bars, Smooth Waveform, Radial Pulse).
- **🎬 Fullscreen Cinema Mode**: Ambient backdrop glow, animated vinyl cover art, and dedicated distraction-free playback controls.
- **🎨 5 Stunning Themes**: Violet, Emerald, Rose, Amber, and Cyan with instant color transitions.
- **📂 Complete Library Management**:
  - Liked Songs collection
  - Custom user playlists (Create, Rename, Delete, Export & Import JSON)
  - Up Next queue management (Shuffle queue, Save queue as playlist, Clear queue)
  - Playback history
- **⏱️ Playback Control**:
  - Variable speed selector (0.5x, 0.75x, 1x, 1.25x, 1.5x, 1.75x, 2x)
  - Sleep timer (10m, 15m, 20m, 30m, 45m, 60m, 90m) with auto-pause
  - Mute/unmute with volume slider
  - Shuffle and Repeat (Off / All / One)
- **⌨️ Keyboard Shortcuts**:
  - `Space`: Play / Pause
  - `←` / `J`: Previous track
  - `→` / `L`: Next track
  - `M`: Mute / Unmute
  - `S`: Toggle Shuffle
  - `R`: Cycle Repeat mode
  - `F`: Toggle Fullscreen Cinema mode
  - `Q`: Toggle Queue / Video panel
  - `/`: Quick Search focus
  - `?`: Shortcuts dialog

## 🚀 Getting Started

### Local Development

Because YouTube's Iframe API requires an HTTP/HTTPS origin, serve the files via a local server:

```bash
# Using Python
python -m http.server 8000

# Using Node.js
npx serve .
```

Then open `http://localhost:8000` in your browser.

## 🛠️ Built With

- **HTML5 & CSS3** (Vanilla, modern CSS variables, glassmorphism, responsive grid)
- **Vanilla JavaScript** (Modern ES6+, modular state architecture)
- **YouTube Iframe API** & **YouTube Data API v3**
- **Lucide Icons**
- **Fonts**: Sora & Inter

## 📄 License

MIT License © 2026 Muhammad-Aazan
