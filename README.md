# Laundry Guardian

Hostel laundry tracking with RFID: an **Arduino UNO + MFRC522 reader** identifies each laundry bag, a **Node.js server** validates every stage (Washing → Drying → Ready → Collected) and a **web dashboard** shows admins and students where each bag is. ECE120 project, Lovely Professional University.

**Live demo (sample data, runs in the browser):** `https://<your-username>.github.io/<repo-name>/`
Demo logins: admin `admin` / `demo123`, student `12345678` / `demo123`.

## Features
- Admin and student logins; students sign up with a **Tag ID issued by the admin**; password change; admin can reset a student password
- Live activity log, station selection, tag registration, secure 4-digit pickup code (visible only to the student)
- Anomaly detection (unknown tag, duplicate scan, wrong station), missing-bag flag, ETA estimate from past stage times
- Tag is reset for reuse after a verified pickup; round history is kept
- LCD, LEDs and buzzer feedback at the station

## How it works
```
RFID tag -> RC522 -> Arduino UNO --USB serial--> Node.js server -> web dashboard (admin / student)
                         ^                              |
                         +---- LCD, LEDs, buzzer <------+  (reply: RES:<R/Y/G>|line1|line2)
```

## Run it on your laptop (real hardware)
1. Install Node.js (LTS) and the Arduino IDE (libraries: *MFRC522* by GithubCommunity, *LiquidCrystal I2C* by Frank de Brabander).
2. Upload `arduino/LaundryGuardian/LaundryGuardian.ino` to the Arduino UNO (close the server first).
3. Copy `.env.example` to `.env` and set `ADMIN_PASS` and `COM` (your Arduino port).
4. In this folder run: `npm install` then `node server.js` (or double-click `START.bat` on Windows).
5. Open http://localhost:3000 and sign in as admin.

## Pins (Arduino UNO)
| Part | Pin |
|---|---|
| RC522 SDA / SCK / MOSI / MISO / RST | D10 / D13 / D11 / D12 / D9 (3.3 V power) |
| LCD 16x2 I2C SDA / SCL | A4 / A5 |
| Red / Yellow / Green LED (220 ohm each) | D3 / D4 / D5 |
| Buzzer | D6 |

## Files
- `server.js`, `serial.js` – backend and Arduino bridge
- `public/index.html` – website (the same file is copied to `docs/index.html` for GitHub Pages, where it runs in demo mode)
- `arduino/` – firmware and a pin finder test sketch

> GitHub Pages can only host static files, so the live demo uses sample data. The real system needs the laptop connected to the Arduino.

## Deploy online (Render + Upstash, both free)
The website and server run on **Render**; the saved data (tags, accounts) is kept in **Upstash Redis**, because Render's free disk is erased on every restart. The Arduino stays on one laptop and talks to the online server through `bridge.js`.

1. Upstash: create a free Redis database and copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
2. Render: New > Web Service > this repo. Build command `npm install`, start command `node start.js`, instance type Free, region Singapore.
   Environment variables: `ADMIN_USER`, `ADMIN_PASS`, `DEVICE_KEY` (a long secret), `COOKIE_SECURE=1`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`.
3. On the laptop with the Arduino, put `SERVER_URL`, `DEVICE_KEY` and `COM` in `.env` and run `node bridge.js` (instead of `node server.js`).

Never commit `.env`. The free Render service sleeps after 15 minutes without requests and needs about a minute to wake up; while `bridge.js` runs it pings the server every 10 seconds, which keeps it awake.
