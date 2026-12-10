## What's new in v0.3.0

- **Name your devices.** Give any device your own name, such as "Garage heater", on its page. The name stays if the device gets a new address.
- **Time left for U1 prints.** The Snapmaker U1 page estimates how long the current print has left.
- **Last update time.** An offline device's page says when its readings were last updated.

### Fixes

- Controls no longer pause for a moment after each command, and a second command sent right after the first now goes through.
- A device you forget disappears from every open window, not just the one you used.
- Panda Status brightness shows correctly when the light bar reports it as text.
- U1 nozzle labels no longer shift when one extruder isn't reported, and an idle U1 shows its state instead of 0%.
- Adding a device by address can't run twice.

## Panda Hub for macOS

Download **Panda-Hub-…-mac-universal.dmg**, open it and drag Panda Hub into Applications. It runs on Apple Silicon and Intel Macs (macOS 11 or later).

The app has the Panda Hub bridge built in, so nothing else needs installing: it finds your BIQU Panda and Pop accessories and your Snapmaker U1 on your Wi-Fi. The bridge only listens on this Mac.

### First launch

This build isn't notarized by Apple yet, so macOS will say it can't check the app for malicious software. To open it the first time:

1. Open Panda Hub from Applications; macOS blocks it. Click **Done**.
2. Open **System Settings → Privacy & Security**, scroll down and click **Open Anyway** next to Panda Hub.
3. When macOS asks to let Panda Hub find devices on your local network, click **Allow**.

After that it opens normally.

Panda Hub isn't made by or affiliated with BIQU or BIGTREETECH.
