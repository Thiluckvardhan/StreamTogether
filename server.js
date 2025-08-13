/**
 * Synctube - Real-time synced YouTube playback
 * Server: Express + Socket.io
 */
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { customAlphabet } = require('nanoid');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ['GET', 'POST'] },
  transports: ['websocket'],        // force WS
  perMessageDeflate: false          // tiny packets; avoid deflate latency
});

const nanoid = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 6);

app.use(express.static('public'));

const rooms = new Map(); // roomCode -> { hostId, videoId, state, lastUpdateTs, lastKnownTime }

function getRoomState(roomCode) {
  const r = rooms.get(roomCode);
  if (!r) return null;
  return {
    videoId: r.videoId || null,
    state: r.state ?? 2,           // 1 playing, 2 paused (YouTube states)
    lastKnownTime: r.lastKnownTime || 0,
    lastUpdateTs: r.lastUpdateTs || Date.now(),
  };
}

io.on('connection', (socket) => {
  // NTP-lite: return server time
  socket.on('clockPing', (_payload, cb) => cb && cb(Date.now()));

  // Create a new room; mark this socket as host
  socket.on('createRoom', (_payload, cb) => {
    const code = nanoid();
    rooms.set(code, { hostId: socket.id, videoId: null, state: 2, lastKnownTime: 0, lastUpdateTs: Date.now() });
    socket.join(code);
    socket.data.role = 'host';
    socket.data.room = code;
    cb && cb({ room: code });
  });

  /**
   * Join a room.
   * Options:
   *  - { room, asHost }:
   *      asHost=true  -> create room if missing and become host
   *      asHost=false -> join only if room exists (guest)
   */
  socket.on('joinRoom', ({ room, asHost = false } = {}, cb) => {
    if (!room) {
      cb && cb({ ok: false, error: 'No room code provided' });
      return;
    }

    if (!rooms.has(room)) {
      if (asHost) {
        rooms.set(room, { hostId: socket.id, videoId: null, state: 2, lastKnownTime: 0, lastUpdateTs: Date.now() });
        socket.data.role = 'host';
        console.log(`Room ${room} created, ${socket.id} is host`);
      } else {
        cb && cb({ ok: false, error: 'Room not found' });
        return;
      }
    }

    socket.join(room);
    socket.data.room = room;

    const r = rooms.get(room);
    if (asHost && r.hostId !== socket.id) {
      r.hostId = socket.id;
      socket.data.role = 'host';
      io.to(room).emit('hostChanged', { hostId: socket.id });
    } else if (!socket.data.role) {
      socket.data.role = (r.hostId === socket.id) ? 'host' : 'guest';
    }

    const state = getRoomState(room);
    cb && cb({ ok: true, state });

    // If this is a guest, ask host for a fresh snapshot
    if (r.hostId && r.hostId !== socket.id) {
      io.to(r.hostId).emit('requestSnapshot', { to: socket.id });
    }
  });

  // Explicit claim host (fallback)
  socket.on('claimHost', (cb) => {
    const room = socket.data.room;
    if (!room || !rooms.has(room)) {
      cb && cb({ ok: false, error: 'No room joined' });
      return;
    }
    rooms.get(room).hostId = socket.id;
    socket.data.role = 'host';
    io.to(room).emit('hostChanged', { hostId: socket.id });
    cb && cb({ ok: true });
  });

  // Guest asks host for a fresh snapshot
  socket.on('requestSync', () => {
    const room = socket.data.room;
    if (!room || !rooms.has(room)) return;
    const hostId = rooms.get(room)?.hostId;
    if (hostId) io.to(hostId).emit('requestSnapshot', { to: socket.id });
  });

  // Host broadcasts authoritative sync updates (periodic heartbeat + seeks)
  socket.on('hostSync', (payload) => {
    const room = socket.data.room;
    if (!room || !rooms.has(room)) return;
    if (rooms.get(room).hostId !== socket.id) return; // only host can sync

    const { videoId, state, time, sentAt } = payload || {};
    const r = rooms.get(room);
    if (typeof videoId === 'string' && videoId) r.videoId = videoId;
    if (typeof state === 'number') r.state = state;
    if (typeof time === 'number') r.lastKnownTime = time;
    r.lastUpdateTs = Date.now();

    socket.to(room).emit('sync', {
      videoId: r.videoId,
      state: r.state,
      time: r.lastKnownTime,
      serverTs: r.lastUpdateTs,
      hostSentAt: sentAt || Date.now()
    });
  });

  // Host sends a one-off snapshot to a specific client
  socket.on('snapshotFor', ({ to, videoId, state, time } = {}) => {
    const room = socket.data.room;
    if (!room || !rooms.has(room)) return;
    if (rooms.get(room).hostId !== socket.id) return;

    const r = rooms.get(room);
    io.to(to).emit('sync', {
      videoId: videoId ?? r.videoId,
      state: state ?? r.state,
      time: time ?? r.lastKnownTime,
      serverTs: Date.now(),
      hostSentAt: Date.now()
    });
  });

  // NEW: server-authoritative scheduled play
  socket.on('playAt', ({ videoId, time } = {}, cb) => {
    const room = socket.data.room;
    if (!room || !rooms.has(room)) return;
    if (rooms.get(room).hostId !== socket.id) return; // host only

    const r = rooms.get(room);
    if (typeof videoId === 'string' && videoId) r.videoId = videoId;
    if (typeof time === 'number') r.lastKnownTime = time;
    r.state = 1;
    r.lastUpdateTs = Date.now();

    // Give a small lookahead; guests use server time + their offset
    const serverStartAt = Date.now() + 400;
    io.to(room).emit('playAt', { videoId: r.videoId, time, serverStartAt });
    cb && cb({ ok: true, serverStartAt });
  });

  // NEW: pause forwarding
  socket.on('pause', ({ time } = {}) => {
    const room = socket.data.room;
    if (!room || !rooms.has(room)) return;
    if (rooms.get(room).hostId !== socket.id) return;

    const r = rooms.get(room);
    if (typeof time === 'number') r.lastKnownTime = time;
    r.state = 2;
    r.lastUpdateTs = Date.now();

    socket.to(room).emit('pause', { time });
  });

  // Optional: transfer host
  socket.on('promote', ({ to } = {}, cb) => {
    const room = socket.data.room;
    if (!room || !rooms.has(room)) return;
    if (rooms.get(room).hostId !== socket.id) return;
    rooms.get(room).hostId = to;
    io.to(room).emit('hostChanged', { hostId: to });
    cb && cb({ ok: true });
  });

  socket.on('disconnect', () => {
    const room = socket.data.room;
    if (!room || !rooms.has(room)) return;
    const r = rooms.get(room);
    if (r.hostId === socket.id) {
      io.to(room).emit('hostDisconnected');
    }
    // Cleanup empty rooms
    const size = io.sockets.adapter.rooms.get(room)?.size || 0;
    if (size === 0) rooms.delete(room);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Synctube server running on http://localhost:${PORT}`);
});
