# Brilliant Trainer

A mobile-first PWA that trains you to spot sound sacrifices ("brilliant moves") in real chess game positions.

## Features
- 64,211 brilliant positions from 6 top players (Hikaru, Naroditsky, Caruana, abobkr02, sombrini, Witty_Alien)
- Interactive board with drag & drop
- Progressive hints, 3 attempts, auto-reveal
- XP + streak tracking (IndexedDB, export/import)
- Offline-first PWA (installable on Android)
- Game context: players, result, opening, time control

## Run locally
    python3 -m http.server 8765 --bind 0.0.0.0

Then open http://localhost:8765

## Deploy
Push to GitHub -> Settings -> Pages -> branch: main -> /root
