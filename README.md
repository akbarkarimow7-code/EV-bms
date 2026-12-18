# EV Battery Monitor: live dashboard

A public web dashboard for the ESP32 EV battery thermal management device.

```
ESP32 ──MQTT (TLS, port 2890)──► turin.iotserver.uz ◄──MQTT── server.js ──live stream──► every visitor's browser
```

`server.js` connects to the broker exactly like the ESP32 (same host, port, user and password from `config.h`). It subscribes to `ev/bms01/#` and pushes every reading to all open dashboards. The MQTT password stays on the server. Visitors only see the data.

## What it shows
- Battery temperature (turns red at maxTemp or above), humidity, cooler threshold
- Temperature history chart (last 30 minutes) with the threshold line and cooler-running periods
- Cooler, alarm, charge port and mode
- Device online/offline (from the `ev/bms01/status` message the broker posts when the device drops off) and a "no data" warning
- Event log and CSV download
- Remote control (AUTO/MANUAL, cooler ON/OFF, threshold, mute). Locked behind an admin key; hidden completely if `ADMIN_KEY` is empty.

## Run on your computer
1. Install Node.js 18 or newer.
2. In this folder: `npm install`
3. Copy `.env.example` to `.env` and fill in `MQTT_PASS` (and `ADMIN_KEY` if you want remote control).
4. `npm start`, then open http://localhost:3000

## Put it online for everyone (Render, free)
1. Upload this folder to a GitHub repository. `.env` is in `.gitignore`, so the password is **not** uploaded.
2. On render.com: **New → Web Service** → choose the repository.
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: Free
3. Under **Environment**, add the variables from `.env.example` (`MQTT_URL`, `MQTT_USER`, `MQTT_PASS`, `TOPIC_PREFIX`, `ADMIN_KEY`). Don't add `PORT`, because Render sets it.
4. Deploy. Your public link looks like `https://ev-battery-monitor.onrender.com`.

Note: Render's free plan puts the service to sleep when nobody visits for a while. The first visit then takes about a minute to wake up, and the chart history starts again from empty. Railway, Fly.io or any VPS work the same way (`npm install`, `npm start`, the same environment variables).

## Files
- `server.js`: MQTT client + web server (Server-Sent Events at `/events`, latest reading at `/api/latest`, commands at `POST /api/cmd`)
- `public/index.html`: the dashboard page
- `.env.example`: settings template
