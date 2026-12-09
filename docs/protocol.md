# Device protocols

BIQU / BIGTREETECH publish no API documentation for these devices. Everything below comes from community work and
**has not been checked against real hardware by this project**. Each section names its source. If you own one of these
devices, please report what it actually sends.

All three devices are ESP32-based. Each serves a web page on port 80 and a WebSocket at `ws://<device>/ws`, with no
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

## Not yet supported

Other Panda products (Panda PWR, Panda Sense, Panda Touch, ...) show up as "Panda device" with their raw details.
To add one, create a reader and command builders in `packages/core/src/devices/`, teach `identify.ts` to recognise it,
and add a panel in `apps/app/src/panels/`.
