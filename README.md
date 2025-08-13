# Synctube — Real-time Synced YouTube Playback

Play any YouTube video in sync across multiple devices using the official **YouTube IFrame Player API** and **Socket.io** rooms.

## Features
- Create a room as **Host** and share a 6-character code
- Guests join on phones/laptops via a simple link
- Host actions (load/play/pause/seek) instantly sync to all guests
- Periodic drift correction to keep everyone aligned
- Handles autoplay restrictions with a one-time "Tap to Join" on guests

## Tech
- Node.js + Express (static hosting)
- Socket.io (real-time signaling)
- YouTube IFrame Player API (official player, TOS-compliant)

## Quick Start
```bash
# 1) Extract and install
npm install

# 2) Run the server
npm start

# 3) Open the app
# Host machine:
http://localhost:3000/
# Click "Create Room" -> "Open Host Console"
# Paste a YouTube link/ID and hit "Load Video"

# Guests:
# Open the Guest link shown on Host page (same network / port forwarded if remote)
```

> Tip: For guests on a different device/network, expose the server via your LAN IP (e.g. `http://192.168.1.5:3000/`) or use a tunnel like `ngrok`.

## How Sync Works
- The **host** sends `videoId`, `state` (playing/paused), `currentTime` on every interaction and every 2 seconds.
- The **server** timestamps it and broadcasts to guests.
- **Guests** adjust if drift exceeds ~250ms, and load the correct video if needed.

## Notes & Limits
- This uses YouTube’s official iframe; you **cannot** strip audio or download streams.
- Short-form videos may behave differently; standard videos are recommended.
- This is an in-memory server; rooms reset when the server restarts.

## Project Structure
```
synctube/
├─ server.js
├─ package.json
├─ public/
│  ├─ index.html     # Landing: create host / join as guest
│  ├─ host.html      # Host control panel
│  ├─ guest.html     # Guest player
│  ├─ utils.js       # Helper functions (videoId parsing, drift calc)
│  └─ styles.css
└─ README.md
```

## License
MIT
