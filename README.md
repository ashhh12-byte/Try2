# Maldevta to Sarona 3D Hill Climb Simulator

A lightweight, mobile-optimized (8GB RAM target) 3D mountain driving simulator built with **Three.js** and **Cannon-es** via ES Module CDN imports.

## How to Run (Important!)
Because this project uses ES Modules (`<script type="module">`), **do not double-click `index.html`** directly from your file manager (`file://` blocks ES modules in browsers). Serve it with a local HTTP server:

```bash
# Python 3
python -m http.server 8000
```
Then open `http://localhost:8000` in your browser (or your phone browser on the same Wi-Fi network).

## Controls
- **Mobile Touch:** On-screen steering wheel (toggleable to Left/Right buttons), Gas & Brake pedals, Gear Selector (`D`, `L`, `R`), and Handbrake (`P`).
- **Keyboard:** `W`/`A`/`S`/`D` or Arrow Keys.
- **Load DEM Button:** Upload a grayscale elevation PNG to replace the procedural Maldevta–Sarona terrain.
