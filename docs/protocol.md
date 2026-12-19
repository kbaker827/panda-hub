# Device protocols

BIQU / BIGTREETECH publish no API documentation for these devices. Everything below comes from community work and
**has not been checked against real hardware by this project**. Each section names its source. If you own one of these
devices, please report what it actually sends.

Panda Hub talks to four kinds of device. Each kind has its own section below.

| Transport | Devices | Port |
| --- | --- | --- |
| WebSocket JSON at `ws://<device>/ws` | Panda Breath, Panda Status, Panda Knomi, Panda Knomi 3D, PopStatus, PopKnomi | 80 |
| HTTP (`GET /update_ele_data`, `POST /set`) | Panda PWR | 80 |
| MQTT, the device's own broker | Panda Sense Pro | 1883 |
| Moonraker HTTP | Snapmaker U1 | 7125 |
| A web page, checked for reachability only | Panda Touch | 80 |

The WebSocket devices are ESP32-based. Each serves a web page on port 80 and a WebSocket at `ws://<device>/ws`, with no
authentication. Messages are JSON objects whose top-level keys group the fields:

```json
{ "settings": { "work_on": true } }
```

Roots seen so far: `settings`, `printer`, `sta` (Wi-Fi client), `ap` (setup hotspot), `wifi`, `led`.
A device sends its state when a client connects, then pushes partial updates. Commands use the same shape.
There is no confirmed "get state" command and no acknowledgement, so the clients reconnect about 3 s after sending to
pick up a fresh snapshot (`resyncAfterSendMs` in `PandaConnection`).

The setup hotspot is named `Panda_<Model>_<12 hex MAC>`. Panda Hub uses that MAC as the device id, so a device keeps its
identity when DHCP gives it a new address.

## Panda Breath

Source: [pandabreath-klipper protocol notes](https://justinh-rahb.github.io/pandabreath-klipper/protocol/) (reverse-engineered).
mDNS name `PandaBreath.local`.

| Field (`settings.`) | Direction | Meaning |
| --- | --- | --- |
| `cal_warehouse_temp` / `warehouse_temper` / `chamber_temp` | read | Chamber °C (calibrated / raw / v1.0.4 alias) |
| `cal_ptc_temp` | read | Heater element °C |
| `work_on` | both | On / off |
| `work_mode` | both | 1 Auto, 2 Always on, 3 Filament drying |
| `target_temp` (v1.0.4+), `set_temp` (Always on), `temp` (Auto) | write | Target chamber °C, 0-60. Panda Hub sends the legacy and new names together. |
| `hotbedtemp` | write | Auto mode: bed °C that starts the heater |
| `filament_drying_mode` | both | 1 PLA, 2 PETG, 3 custom |
| `filament_temp`, `filament_timer` | write | Drying °C (40-60) and hours. The device stops at 12 h regardless. |
| `isrunning` + `drying_running` | write | Start (1 / true) or stop (0 / false) drying |
| `remaining_seconds` / `drying_remaining_min` | read | Drying time left |
| `ptc_sensor_status` | read | 0 ok, 1 open circuit, 2 short |
| `reset` | write | 1 = reboot |

Not exposed in the app on purpose: `factory_reset`, Wi-Fi credentials, printer access codes, and OTA uploads.

## Panda Breath with DragonBreath firmware

[DragonBreath](https://github.com/plastikman/DragonBreath) replaces BIQU's firmware and has no state WebSocket at `/ws`. Checked on a
real device running v1.1.19:

- `GET /api/v2/info` has `"project": "dragonbreath"`, which is how Panda Hub recognises it.
- `GET /api/v2/state` has the readings (`sensors`, `target`, `mode`, `fan`, `drying`, `safety`) and a stable `device_id`.

Panda Hub only reads from it. Heater, fan and drying settings stay on its own web page.

## Panda Status

Source: the MIT-licensed [ping-localhost/panda-status](https://github.com/ping-localhost/panda-status) Home Assistant integration.

| Field | Direction | Meaning |
| --- | --- | --- |
| `settings.list2[1].brightness`, fallback `led.brightness` | read | Idle light brightness 0-100 |
| `settings.current_mode` | read | Light effect: 0 Music, 1 H2D |
| `settings.rgb_info_mode` | write | Set light effect; also sent as 1 before setting idle brightness |
| `settings.rgb_info_brightness` (string) + `device_wakeup: 1` | write | Idle brightness, 0 = off |
| `ap.on` | both | Setup hotspot 1 / 0 |
| `printer.name`, `printer.sn`, `printer.ip`, `printer.state` | read | Bound printer |
| `sta.ip`, `sta.hostname`, `sta.state` | read | Network |

## Panda Knomi

The firmware is closed and published only as binaries ([bigtreetech/PandaKnomi](https://github.com/bigtreetech/PandaKnomi)).
BTT describes the device as monitor-only. Panda Hub assumes it shares the WebSocket and envelope of the other Panda
devices and only reads from it. Default name `PandaKnomi.local`. Don't change its hostname: community reports say that
bricks firmware v1.0.2.

## Panda Knomi 3D

Monitor-only, per [BTT's wiki](https://global.bttwiki.com/Panda_Knomi_3D.html). Default name `PandaKnomi3D.local`,
setup hotspot `Panda_Knomi_3D_<MAC>`. Panda Hub assumes the same WebSocket as Panda Knomi and only reads from it.

## Panda PWR

Source: the MIT-licensed [62fixolab/HA-Panda-PWR](https://github.com/62fixolab/HA-Panda-PWR) Home Assistant integration.

- `GET /update_ele_data` returns `power_state`, `usb_state`, `voltage`, `current`, `power`, `ele` (kWh), `countdown`
  (seconds), `countdown_state` (0 stopped, 1 running, 2 paused by Panda Touch, 3 paused) and `auto_poweroff`. The
  firmware sends some numbers as strings.
- `GET /get_state` returns firmware, station IP and the setup hotspot's name **and password**. Panda Hub drops every
  key that looks like a password, key or token before keeping the reply.
- `POST /set` with a form body: `power=0|1`, `usb=0|1`, `countdown_val=<s>` (max 86400), `countdown_ctl=0|1|3`,
  `auto_poweroff=0|1`, `reset_usage=1`. Several fields can go in one body. `factory=1` (factory reset) exists, and the
  bridge refuses it.
- Starting the timer sends `countdown_val`, `countdown_ctl=1` and `auto_poweroff=1` together, as the official web page does.
- Setup hotspot `PandaPWR_<6 letters>`. Panda Hub uses those letters as the device id.

Inside Panda Hub, PWR commands travel as `{"pwr": {"power": 1}}` so the bridge can check them like every other command.
The bridge refuses `pwr` commands for other devices, and other devices' commands for a PWR.

## Panda Sense Pro

Source: BTT's own [moonraker_panda_sense_pro.conf](https://github.com/bigtreetech/PandaSensePro). The device runs an MQTT
broker on port 1883 and publishes JSON to `pandasensepro/sensor`:

```json
{ "data": { "temper": 24.5, "humidity": 41, "pm2.5": 3, "pm10": 5, "co2": 620, "etvoc": 0.1, "ch2o": 0.01, "aqi": 12 } }
```

Read-only. Browsers and the phone app can't open raw MQTT connections, so only the bridge reads it.

## Panda Touch

A 5" screen for Bambu Lab printers with its own web page for updates. No API is documented, so Panda Hub only checks
that the page answers, and recognises it by "Panda Touch" in that page. That check is unconfirmed. Panda Sense (the
small temperature sensor) plugs into Panda Touch and is not on the network itself.

## PopStatus (Snapmaker U1)

PopStatus runs the Panda Status firmware family on an ESP32-C3 with a 27-LED bar
([justinh-rahb/DragonStatus](https://github.com/justinh-rahb/DragonStatus) notes; a later capture identifies as
`u1_status_2026_05_15`). Its stock page uses `ws://<ip>/ws` and turns the bar on and off with
`{"rgb_switch": {"total_switch": 0|1}}`
([Javimega999/popstatus-u1-custom-firmware](https://github.com/Javimega999/popstatus-u1-custom-firmware/blob/main/docs/hardware.md)).
Brightness and effect are **assumed** to use the Panda Status commands. A Status-shaped snapshot is treated as a
PopStatus when its hostname, hotspot or firmware name says so.

## PopKnomi (Snapmaker U1)

Firmware is published only as an image ([bigtreetech/PopKnomi](https://github.com/bigtreetech/PopKnomi)). Panda Hub
assumes it matches Panda Knomi and only reads from it.

## Snapmaker U1

Read through Moonraker on port 7125. Other Klipper printers run Moonraker too, so Panda Hub checks that
`GET /machine/system_info` names a Snapmaker U1 (or, if it names nothing, that there are four extruders). It uses `GET /server/info` to find it, then
`GET /printer/objects/query?webhooks&print_stats&display_status&virtual_sdcard&heater_bed&extruder&extruder1&extruder2&extruder3`.
Panda Hub never sends the printer commands.

About once a minute it also reads `software_version` from `GET /printer/info`. If that contains `paxx` (Paxx extended firmware), it asks port 80 for
`GET /screen/snapshot`: a picture means the touchscreen is shared, a 502 that Remote Screen is disabled, a 404 that this build has no such feature.
The app then embeds the firmware's own page, `/screen/`. That page sends taps to the printer; Panda Hub doesn't.

## Firmware updates

`packages/core/src/firmware.ts`. Both uploads are the raw application image as the body of a POST, the way the device's own page sends it:

| Device | Release | Upload |
| --- | --- | --- |
| DragonBreath | `plastikman/DragonBreath`, `dragonbreath-v*.bin` (not `-factory`) | `/api/v1/system/update`, or `/update`; header `X-DragonBreath-Auth: web` |
| PopKnomi | `bigtreetech/PopKnomi`, `pop_knomi_*.bin` (not `.img`) | `/ota`; header `OTA-Type: ota_fw` |

An update counts as done only when the device reports the new version. DragonBreath answers 409 while heating and 403 when a control token is set.
The PopKnomi upload follows its page's code and has not been tried on a real one, because there is no newer release yet.

For a U1, Panda Hub reads the update channel and firmware profile from Firmware Config (`/firmware-config/api/settings` and `/api/status`) and compares
`software_version` with the matching Paxx release. The printer does the installing.

## Adding a device

Add it to `packages/core/src/catalog.ts` (family, transport, names), write a reader (and command builders if it has
controls) in `packages/core/src/devices/`, handle its transport in `probes.ts` if it's new, allow its command fields in
`apps/bridge/src/validate.ts`, and add a panel in `apps/app/src/panels/`.
