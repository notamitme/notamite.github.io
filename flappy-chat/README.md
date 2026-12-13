# Flappy Chat

Game left, chat rooms right.

## Run
Double-click **start.bat** (Windows). It opens http://localhost:4180

Or manually, in this folder:
    node server.js

## What it does
- **Left**: Flappy Bird style game. Tap / click / Space / Up arrow to flap. Best score is saved.
- **Right**: a hidden chat panel — open it secretly:
  - press the **~** key (or **Ctrl+Shift+K**), or
  - tap the **bottom-right corner of the game 3 times** quickly
  - close it again the same way, or with the **×** in its header
- Inside, the chat rooms:
  - **Create new chat room** -> makes a room with a code like `K7@QX4M` (letters + numbers + a special character)
  - **Join** -> type someone's code, get into that room
  - Rooms stay alive until the person who created them presses **Delete** (only the owner sees that button)
  - Multiple rooms: create as many as you want, and all your rooms are listed under "Your rooms"
  - Messages update live (no refresh)

## Where rooms are saved
`data/rooms.json` — rooms and their messages survive a restart.
Delete that file to wipe every room.

## Same Wi-Fi
The server also listens on your LAN, so other devices on the same Wi-Fi can join with
`http://<your-ip>:4180` (the IP is printed when the server starts).
Over the internet, use Share on this page's card in the chat app.

## Change it
- Game feel: `G` object in `index.html` (gravity, flap, gap, speed)
- Code length / characters: `makeCode()` in `server.js`
- Port: `PORT` at the top of `server.js`
