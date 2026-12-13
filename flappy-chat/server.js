/* Flappy Chat — game on the left, chat rooms on the right.
   Pure Node (no packages). Rooms live in memory until their owner deletes them. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 4180;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const ROOMS_FILE = path.join(DATA_DIR, 'rooms.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

/* ---------------- room store ---------------- */
// rooms: code -> { code, name, owner, createdAt, members:Set, messages:[], seen:Set }
const rooms = new Map();

function loadRooms() {
  try {
    const raw = JSON.parse(fs.readFileSync(ROOMS_FILE, 'utf8'));
    for (const r of raw) {
      rooms.set(r.code, {
        code: r.code,
        name: r.name,
        owner: r.owner,
        createdAt: r.createdAt,
        members: new Set(),
        seen: new Set(r.seen || []),
        messages: r.messages || []
      });
    }
    console.log(`loaded ${rooms.size} room(s) from disk`);
  } catch (e) {
    /* first run, nothing saved yet */
  }
}

let saveTimer = null;
function saveRooms() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const out = [...rooms.values()].map(r => ({
      code: r.code, name: r.name, owner: r.owner, createdAt: r.createdAt,
      seen: [...r.seen], messages: r.messages.slice(-300)
    }));
    fs.writeFile(ROOMS_FILE, JSON.stringify(out, null, 2), err => {
      if (err) console.error('save failed', err.message);
    });
  }, 400);
}

/* ---------------- helpers ---------------- */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion
const SPECIAL = '@#$%&*!?+-=';

function makeCode() {
  // 4 letters/digits + 1 special + 3 letters/digits  e.g. "K7@QX4M"
  const pick = (n, set) => {
    let s = '';
    for (let i = 0; i < n; i++) s += set[Math.floor(Math.random() * set.length)];
    return s;
  };
  let code;
  do {
    code = pick(4, CODE_ALPHABET) + pick(1, SPECIAL) + pick(3, CODE_ALPHABET);
  } while (rooms.has(code));
  return code;
}

function makeToken() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function roomSummary(r, viewerId) {
  return {
    code: r.code,
    name: r.name,
    owner: r.owner,
    createdAt: r.createdAt,
    isOwner: r.owner === viewerId,
    members: r.members.size,
    messages: r.messages.length
  };
}

function publicRoom(r) {
  return { code: r.code, name: r.name, createdAt: r.createdAt, messages: r.messages.slice(-200) };
}

function json(res, code, body) {
  const s = JSON.stringify(body);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(s);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 200_000) { reject(new Error('too large')); req.destroy(); return; }
      data += c;
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

/* ---------------- live connections (SSE) ---------------- */
// code -> Set of {res, userId}
const listeners = new Map();

function broadcast(code) {
  const set = listeners.get(code);
  if (!set) return;
  const room = rooms.get(code);
  const payload = JSON.stringify({
    type: 'room',
    room: room ? publicRoom(room) : null,
    gone: !room
  });
  for (const l of [...set]) {
    try { l.res.write(`data: ${payload}\n\n`); } catch { /* dropped */ }
  }
}

/* ---------------- routes ---------------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {
    if (p === '/' || p === '/index.html') {
      const file = path.join(ROOT, 'index.html');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return fs.createReadStream(file).pipe(res);
    }

    if (p === '/api/me') {
      return json(res, 200, { id: makeToken() });
    }

    // --- create a room ---
    if (p === '/api/rooms/create' && req.method === 'POST') {
      const b = await readBody(req);
      const owner = String(b.userId || '').trim() || makeToken();
      const name = (String(b.name || '').trim() || 'Untitled room').slice(0, 40);
      const code = makeCode();
      const room = {
        code, name, owner,
        createdAt: Date.now(),
        members: new Set(),
        seen: new Set([owner]),
        messages: [{
          id: makeToken(),
          system: true,
          text: `Room "${name}" created. Share code ${code} to invite people.`,
          at: Date.now()
        }]
      };
      rooms.set(code, room);
      saveRooms();
      return json(res, 200, { ok: true, code, room: publicRoom(room), myRooms: myRoomList(owner) });
    }

    // --- list rooms owned by / seen by a user ---
    if (p === '/api/rooms/mine' && req.method === 'POST') {
      const b = await readBody(req);
      const uid = String(b.userId || '');
      return json(res, 200, { myRooms: myRoomList(uid) });
    }

    // --- join a room by code ---
    if (p === '/api/rooms/join' && req.method === 'POST') {
      const b = await readBody(req);
      const uid = String(b.userId || '').trim();
      const code = String(b.code || '').trim();
      if (!uid) return json(res, 400, { error: 'No user id.' });
      if (!code) return json(res, 400, { error: 'Enter a code first.' });
      const room = rooms.get(code) || rooms.get(code.toUpperCase());
      if (!room) return json(res, 404, { error: 'No room with that code. It may have been deleted.' });
      room.members.add(uid);
      room.seen.add(uid);
      saveRooms();
      broadcast(room.code);
      return json(res, 200, { ok: true, room: publicRoom(room), myRooms: myRoomList(uid) });
    }

    // --- send a message ---
    if (p === '/api/rooms/send' && req.method === 'POST') {
      const b = await readBody(req);
      const uid = String(b.userId || '').trim();
      const code = String(b.code || '').trim();
      const text = String(b.text || '').trim().slice(0, 1000);
      const room = rooms.get(code);
      if (!room) return json(res, 404, { error: 'Room is gone.' });
      if (!text) return json(res, 400, { error: 'Empty message.' });
      room.members.add(uid);
      room.seen.add(uid);
      room.messages.push({
        id: makeToken(),
        from: String(b.nick || 'Guest').slice(0, 24) || 'Guest',
        userId: uid,
        text,
        at: Date.now()
      });
      if (room.messages.length > 500) room.messages = room.messages.slice(-400);
      saveRooms();
      broadcast(room.code);
      return json(res, 200, { ok: true });
    }

    // --- delete a room (owner only) ---
    if (p === '/api/rooms/delete' && req.method === 'POST') {
      const b = await readBody(req);
      const uid = String(b.userId || '').trim();
      const code = String(b.code || '').trim();
      const room = rooms.get(code);
      if (!room) return json(res, 404, { error: 'Room already gone.' });
      if (room.owner !== uid) return json(res, 403, { error: 'Only the person who created this room can delete it.' });
      rooms.delete(code);
      saveRooms();
      broadcast(code);
      return json(res, 200, { ok: true, myRooms: myRoomList(uid) });
    }

    // --- live updates (SSE) ---
    if (p === '/api/rooms/stream') {
      const code = url.searchParams.get('code') || '';
      const uid = url.searchParams.get('userId') || '';
      const room = rooms.get(code);
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive'
      });
      res.write(': connected\n\n');
      if (room) {
        room.members.add(uid);
        res.write(`data: ${JSON.stringify({ type: 'room', room: publicRoom(room) })}\n\n`);
      } else {
        res.write(`data: ${JSON.stringify({ type: 'room', room: null, gone: true })}\n\n`);
      }
      if (!listeners.has(code)) listeners.set(code, new Set());
      const entry = { res, userId: uid };
      listeners.get(code).add(entry);
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
      req.on('close', () => {
        clearInterval(ping);
        const set = listeners.get(code);
        if (set) { set.delete(entry); if (!set.size) listeners.delete(code); }
        const r = rooms.get(code);
        if (r) r.members.delete(uid);
      });
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  } catch (err) {
    json(res, 500, { error: err.message || 'Server error' });
  }
});

function myRoomList(uid) {
  if (!uid) return [];
  return [...rooms.values()]
    .filter(r => r.owner === uid || r.seen.has(uid))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(r => roomSummary(r, uid));
}

function localIPs() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const k of Object.keys(nets)) {
    for (const n of nets[k] || []) {
      if (n.family === 'IPv4' && !n.internal) out.push(n.address);
    }
  }
  return out;
}

loadRooms();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Flappy Chat running at http://localhost:${PORT}`);
  for (const ip of localIPs()) console.log(`  on this Wi-Fi: http://${ip}:${PORT}`);
});
