<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark-512.png">
    <img src="docs/brand/logo-512.png" alt="Panda Hub logo" width="160">
  </picture>
</p>

<h1 align="center">Panda Hub</h1>

[![Buy Me a Coffee](https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png)](https://buymeacoffee.com/goofoo)

Find and control your BIQU / BIGTREETECH Panda and Pop accessories from one app on iPhone, Android and the web.
The app has two sections: **Panda** (accessories for Bambu Lab printers) and **Pop · U1** (accessories for the Snapmaker U1).

![Panda Hub on iPhone](docs/screenshots/ios-preview.png)

<sub>Rendered from the app at iPhone size against the device simulator.</sub>

Tapping a device opens the web page it serves itself, inside the app. Panda Hub's own controls, history and settings are on the
**Controls** tab (**Details** for devices that take no commands). In a browser, the page loads straight from the device, so the computer has to be on the same network, and it
can't be shown when Panda Hub itself is opened over HTTPS.

A Snapmaker U1 with [Paxx extended firmware](https://github.com/paxx12-snapmaker-u1/SnapmakerU1-Extended-Firmware) opens on the printer's own
touchscreen instead, and taps there press the real screen. It needs **Remote Screen** enabled in the printer's Firmware Config; if it's off, Panda Hub says so and opens that page.

### Updating your devices

When new firmware is out, the device says so on the home screen, and the **Firmware** card on its Controls or Details tab has the button.

| Device | How it updates |
| --- | --- |
| Panda Breath with DragonBreath | Panda Hub installs it. The heater has to be off. |
| PopKnomi | Panda Hub installs it (the firmware, not your animations). |
| Snapmaker U1 with Paxx firmware | Panda Hub tells you; the printer installs it itself, from its own screen on the **Screen** tab. |
| Everything else | Use the updater on the device's own web page, on the **Web page** tab. |

Panda Hub only installs the latest release from the project's own GitHub page, and only if the file matches the checksum GitHub publishes for it.
Keep the app open and the device plugged in until it says it's done.

### Panda: for Bambu Lab printers

| Device | What you can do | Protocol |
| --- | --- | --- |
| **Panda Breath** (chamber heater and filter) | See chamber and heater temperatures. Switch it on and off, pick Auto, Always on or Drying, set the target and the bed trigger temperature, and start or stop filament drying. | WebSocket |
| **Panda Breath with [DragonBreath](https://github.com/plastikman/DragonBreath) firmware** | See chamber and heater temperatures, target, mode, fan and drying time. Read-only: change its settings on its own web page, inside the app. Listed under Pop · U1 if you have a U1 and no other Panda devices. | HTTP |
| **Panda Status** (light bar) | See and set the idle-light brightness, turn it off, and switch the light effect (Music / H2D). | WebSocket |
| **Panda PWR** (smart power switch) | See watts, volts, amps and energy used. Switch the printer's power and the USB port, run, pause or cancel a shutdown timer, and reset the energy meter. | HTTP |
| **Panda Sense Pro** (air quality monitor) | See AQI, CO₂, PM2.5, PM10, VOCs, formaldehyde, temperature and humidity. Read-only, and **bridge only** (it publishes over MQTT). | MQTT |
| **Panda Knomi** / **Panda Knomi 3D** (displays) | See the bound printer, network details and firmware. Monitor-only. | WebSocket (assumed) |
| **Panda Touch** (printer touchscreen) | See whether it's online. It has its own controls and web page. | Web page |

Not on the network, so not shown: **Panda Lux** (wired into the printer) and **Panda Sense** (plugs into Panda Touch).

### Pop · U1: for the Snapmaker U1

| Device | What you can do | Protocol |
| --- | --- | --- |
| **PopStatus** (light bar) | Turn the light bar on and off, set brightness and the light effect. | WebSocket (Panda Status family) |
| **PopKnomi** (display) | See its details. Monitor-only. | WebSocket (assumed) |
| **Snapmaker U1** (the printer) | See progress, layer, file, bed and all four nozzle temperatures, next to its Pop accessories. With Paxx firmware, also use its touchscreen. Panda Hub itself never sends the printer commands. | Moonraker HTTP |

No network features are documented for the **PopCap** enclosure.

The WebSocket devices also show their bound printer, network details and firmware. If a setup hotspot is still on, you can turn it off.
Devices marked *assumed* have no published protocol, so the app says so on their page.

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
npm run simulate       # fake devices on 127.0.0.1:18081-18088 (no Sense Pro: it needs an MQTT broker)
npm run build:web -w @panda-hub/app
npm run bridge -- --web ../app/dist
```

Open <http://localhost:8787>, then add any of these addresses:

| Address | Simulated device |
| --- | --- |
| `127.0.0.1:18081` / `:18082` / `:18083` | Panda Breath / Panda Status / Panda Knomi |
| `127.0.0.1:18084` | Panda PWR |
| `127.0.0.1:18085` | Snapmaker U1 (Moonraker) |
| `127.0.0.1:18086` / `:18087` | PopStatus / PopKnomi |
| `127.0.0.1:18088` | Panda Touch web page |
| `127.0.0.1:18089` | Panda Breath with DragonBreath firmware |

### Phone app

```sh
npm run app            # Expo dev server; scan the QR code
```

Local network access needs a development build (`npx expo run:ios` / `npx expo run:android`, or `eas build --profile development`).
Expo Go can't grant the iOS local-network permission. **Search my network** checks every address on your phone's Wi-Fi
for WebSocket devices and Panda PWR on port 80, and for a U1's Moonraker on port 7125.
You can also type a device's IP address or its default name (`PandaBreath.local`, `PandaStatus.local`, `PandaKnomi.local`,
`PopStatus.local`, ...). Add a U1 as `<ip>:7125`. Panda Touch is only found by typing its address.
Phones and browsers can't speak MQTT, so a Panda Sense Pro needs the bridge, which scans port 1883 too.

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
| `--no-update-check` | `PANDA_HUB_UPDATE_CHECK=0` | checks are on |

**Update checks.** Every few hours the bridge asks GitHub for the newest Panda Hub release, so the app can show
"a new version is available" with a download link. Along with the device firmware checks below, this is the only request the bridge makes outside your home network,
and it sends nothing about you or your devices. Turn it off with the flag or variable above.

### Bridge API

| Method | Path | Body |
| --- | --- | --- |
| GET | `/api/health` | |
| GET | `/api/devices/:id/firmware` | the device's firmware, the latest release and any running update; `?refresh=1` checks GitHub now |
| POST | `/api/devices/:id/firmware` | `{"version":"v1.1.21"}` installs that release, if it is the latest |
| GET | `/api/update` | add `?refresh=1` to check GitHub now instead of using the last answer |
| GET | `/api/devices` | |
| POST | `/api/devices` | `{"host": "192.168.1.40"}` |
| POST | `/api/scan` | |
| GET / DELETE | `/api/devices/:id` | |
| PATCH | `/api/devices/:id` | `{"name": "Garage heater"}` to rename, `{"name": null}` to go back to the device's own name |
| POST | `/api/devices/:id/commands` | `{"commands": [{"settings": {"work_on": true}}]}` |
| WS | `/api/events` | subprotocol `panda-hub` (plus the token as a second subprotocol when one is set). Frames: `devices` (full list), `device` (one changed), `removed` (`{"id"}`) |

## Desktop apps (macOS, Windows and Linux)

Download the `.dmg` from [Releases](https://github.com/kbaker827/panda-hub/releases/latest). It runs on Apple Silicon and Intel Macs, with the bridge built in, so there's nothing else to install. The build isn't notarized yet: the first time, open it, then click **Open Anyway** in System Settings → Privacy & Security.
The app tells you on its home screen when a newer release is out; **About → Check for updates** checks right away.

On Windows, download the `-win-setup.exe` (Intel/AMD and Arm in one installer; it updates itself), or a `.zip` if you'd rather not install. It isn't code-signed yet, so SmartScreen may warn the first time: click **More info → Run anyway**.

To build it yourself on a Mac: `npm ci && npm run build -w @panda-hub/core && npm run build:web && npm run dist:mac -w @panda-hub/desktop` (use `dist:win` on Windows).

Closing the window keeps the app in the tray (menu bar on a Mac) so notifications and automations keep running; right-click the icon to quit or to start Panda Hub when you sign in.

### Automations and alerts

Automations run in the bridge (desktop app, Docker or `npm run bridge`), so the bridge has to keep running. They're saved in `automations.json` in the bridge's data folder, and a countdown that's running is saved in `automations-pending.json` so it survives a restart.

- **Switch off after a print** (Panda PWR page): a set time after your Snapmaker U1 finishes a print, once the nozzle is 50°C or cooler.
- **Switch off after drying** (Panda PWR page): a set time after a Panda Breath finishes drying filament.
- **Switch off every day** (Panda PWR page): at a set time, unless the chosen printer is printing.
- **Run with a print** (Panda Breath page): on when the U1 starts printing, off when the print ends (after an optional wait); left alone while it's drying filament.

The bridge raises alerts for drying finished, prints finished or failed, heater sensor faults, devices offline for two minutes, and what automations did. The desktop app shows them as system notifications; the web app and the phone apps show them as notifications once you allow it (phones only while Panda Hub is open). **☰ Menu → Notifications** picks which alerts pop up and sets quiet hours (`GET`/`PUT /api/alert-settings`, saved in `alert-settings.json`); each device's page can mute it.

Each device's page charts its last 24 hours of readings (`GET /api/devices/:id/history`), kept in memory only, with **Export as CSV**.

### Linux

Releases include an AppImage (updates itself) and a .deb for x64 and arm64. Build locally on Linux with `npm run dist:linux -w @panda-hub/desktop`.

## iPhone and iPad app

Releases include an unsigned `-ios-unsigned.ipa`. Install it with AltStore or Sideloadly, which sign it with your own Apple ID (free Apple IDs need a refresh every 7 days). An App Store or TestFlight build needs an Apple Developer account.

## Android app

Download the `-android.apk` from [Releases](https://github.com/kbaker827/panda-hub/releases/latest) and open it on your phone (allow installs from your browser when Android asks). The app talks to devices directly on your Wi-Fi; only a Panda Sense Pro needs the bridge.

## Docker

```sh
docker run -d --name panda-hub --network host --restart unless-stopped \
  -e PANDA_HUB_TOKEN=$(openssl rand -hex 24) -v panda-hub:/data ghcr.io/kbaker827/panda-hub
```

Or use [docker-compose.yml](docker-compose.yml): put `PANDA_HUB_TOKEN=<a long random secret>` in a `.env` file next to it, then `docker compose up -d`. The bridge won't start with an example token. Each release also has the image as `.tar.gz` files (amd64 and arm64) for `docker load`.

Open `http://<server>:8787` and enter the token under **Bridge settings**. Host networking lets the bridge scan your network; images are built for amd64 and arm64 (Raspberry Pi 4/5).

## Home Assistant

Set `PANDA_HUB_MQTT_URL=mqtt://<broker>:1883` (plus `PANDA_HUB_MQTT_USER` and `PANDA_HUB_MQTT_PASSWORD` if your broker needs them). The bridge announces every device with MQTT discovery, so its readings appear as sensors: temperatures, power draw, air quality, print state and progress. Sensors show as unavailable when the bridge stops (MQTT last will).

It's read-only unless you also set `PANDA_HUB_MQTT_CONTROL=1` (or `--mqtt-control`): then each Panda PWR gets a **Power** switch and each Panda Breath a **Heater** switch in Home Assistant, and nothing else. Commands go through the same checks as the app's, so an offline device refuses them instead of queueing them. Turning it off again removes the switches from Home Assistant.

## Icon

The icon is original to this project: one hub and four accessories, in the app's device colours. The source is
[docs/brand/icon.svg](docs/brand/icon.svg), with Android adaptive variants next to it. It deliberately doesn't use
BIQU's or BIGTREETECH's logos, since Panda Hub isn't made by them.

## Development

```sh
npm test               # core + bridge tests with coverage
npm run typecheck
```

## License

MIT
