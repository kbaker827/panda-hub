# Panda Hub

Find and control your BIQU / BIGTREETECH Panda accessories from one app on iPhone, Android and the web.

| Device | What you can do |
| --- | --- |
| **Panda Breath** (chamber heater and filter) | See chamber and heater temperatures. Switch it on and off, pick Auto, Always on or Drying, set the target and the bed trigger temperature, and start or stop filament drying. |
| **Panda Status** (light bar) | See and set the idle-light brightness, turn it off, and switch the light effect (Music / H2D). |
| **Panda Knomi** (display) | See its bound printer, network details and firmware. It is monitor-only, so there's nothing to control. |

Every device also shows its bound Bambu Lab printer, its network details and its firmware. If its setup hotspot is still on, you can turn it off.

> Panda Hub is an independent project. It is not made by, or affiliated with, BIQU or BIGTREETECH.
> The device protocols are community reverse-engineered, and **nothing here has been tested on real hardware yet**.
> See [docs/protocol.md](docs/protocol.md).

## How it fits together

```
 iPhone / Android app ──── ws://<device>/ws ────▶ Panda devices on your Wi-Fi
                                                      ▲
 Web browser ── HTTP + WebSocket ──▶ bridge ─── ws ───┘
```

- **Phone apps** talk to each device directly on your home network.
- **Browsers can't**: they can't search a network, and an HTTPS page can't open plain `ws://` connections. So the web app goes
  through the **bridge**, a small service you run on a computer at home. It finds the devices, keeps a connection to each one,
  and serves the web app.

| Folder | What it is |
| --- | --- |
| `packages/core` | Device protocols, state parsing, command builders, connection and device registry. Shared by everything else. |
| `apps/bridge` | Node service: network scan, HTTP API, live updates over WebSocket, serves the web app. Also includes a device simulator. |
| `apps/app` | Expo (React Native) app. Builds for iOS, Android and the web. |

## Quick start

Requires Node 20 or newer.

```sh
npm install
npm run build          # builds the core library and the bridge
```

### Try it without hardware

```sh
npm run simulate       # fake Breath, Status and Knomi on 127.0.0.1:18081-18083
npm run build:web -w @panda-hub/app
npm run bridge -- --web ../app/dist
```

Open <http://localhost:8787>, then add `127.0.0.1:18081`, `127.0.0.1:18082` and `127.0.0.1:18083`.

### Phone app

```sh
npm run app            # Expo dev server; scan the QR code
```

Local network access needs a development build (`npx expo run:ios` / `npx expo run:android`, or `eas build --profile development`).
Expo Go can't grant the iOS local-network permission. **Search my network** checks every address on your phone's Wi-Fi.
You can also type a device's IP address or its default name (`PandaBreath.local`, `PandaStatus.local`, `PandaKnomi.local`).

### Web app through the bridge

On the computer that will run the bridge:

```sh
npm run build:web -w @panda-hub/app
npm run bridge -- --web ../app/dist
```

By default the bridge only accepts this computer (`127.0.0.1`). It rejects pages from other websites and DNS-rebinding
tricks, because it can switch a heater on. To use it from a phone's browser or another computer, give it a token:

```sh
PANDA_HUB_TOKEN=<at least 16 letters/digits> npm run bridge -- --host 0.0.0.0 --web ../app/dist
```

Then open `http://<that computer>:8787` and enter the token under **Bridge**. Don't expose the bridge to the internet.

| Bridge option | Env var | Default |
| --- | --- | --- |
| `--host` | `PANDA_HUB_HOST` | `127.0.0.1` |
| `--port` | `PANDA_HUB_PORT` | `8787` |
| `--token` | `PANDA_HUB_TOKEN` | none (required unless the host is loopback) |
| `--data` | `PANDA_HUB_DATA` | `./data` (saved devices) |
| `--web` | `PANDA_HUB_WEB` | none (API only) |

### Bridge API

| Method | Path | Body |
| --- | --- | --- |
| GET | `/api/health` | |
| GET | `/api/devices` | |
| POST | `/api/devices` | `{"host": "192.168.1.40"}` |
| POST | `/api/scan` | |
| GET / DELETE | `/api/devices/:id` | |
| POST | `/api/devices/:id/commands` | `{"commands": [{"settings": {"work_on": true}}]}` |
| WS | `/api/events` | subprotocol `panda-hub` (plus the token as a second subprotocol when one is set) |

## Development

```sh
npm test               # core + bridge tests with coverage
npm run typecheck
```

## License

MIT
