## What's new in v0.6.2

- **More automations.** On a Panda PWR's page: **Switch off after drying** (after a Panda Breath finishes drying filament) and **Switch off every day** at a set time, which leaves the power on while your printer prints. On a Panda Breath's page: **Run with a print** switches it on when your Snapmaker U1 starts printing and off when the print ends.
- **Notification settings.** Under **☰ Menu → Notifications**, choose which alerts pop up and set quiet hours; mute a single device on its own page. Every alert still shows under Recent alerts.
- **Notifications on phones and in the browser.** The Android and iPhone apps and the web app pop up alerts (print finished, drying done, device offline) while Panda Hub is open, once you allow notifications.
- **Restart to update.** When the installed Windows app or the Linux AppImage has downloaded an update, **Restart to update** appears in the tray menu and in the app.
- **Update check on phones.** The Android and iPhone apps check GitHub for a newer release and link straight to the new APK or IPA.
- **Home Assistant switches (opt-in).** Set `PANDA_HUB_MQTT_CONTROL=1` to switch each Panda PWR and Panda Breath on and off from Home Assistant. Offline devices refuse instead of queueing.
- **Export history.** Each device's History card has **Export as CSV**.

### Fixes

- The sample `docker-compose.yml` no longer carries a placeholder token, and the bridge refuses to start with one.
- Saving any automation no longer cancels a switch-off that was already counting down, and a countdown survives a restart of the bridge or desktop app.
- Home Assistant gets every change: one that arrived within 10 seconds of the last is now sent a moment later instead of being dropped. Sensors show as unavailable when the bridge stops, and renamed devices are renamed in Home Assistant.
- Automations and mutes for a device are removed when you forget it.
- The update messages match how each copy updates: the installed desktop apps update themselves; the phone apps aren't in an app store.
- A release now publishes every platform that built, and says which (if any) is still to come.

## Also new since v0.6.0 (v0.6.1)

- **Menu at the top.** Appearance (System, Light or Dark) and **Check for updates** now live under the **☰ Menu** button at the top of the home screen, instead of at the bottom of the page.
- On phones the Panda Hub title stays on one line next to the header buttons.
- **Linux app.** Panda Hub now runs on Linux too: an **AppImage** that updates itself, or a **.deb** for Ubuntu, Debian and Raspberry Pi OS, for Intel/AMD and Arm.
- **iPhone and iPad app (sideload).** **Panda-Hub-…-ios-unsigned.ipa** installs with a sideloading tool such as AltStore or Sideloadly, which signs it with your own Apple ID.
- **Android app.** Download **Panda-Hub-…-android.apk** to install Panda Hub on an Android phone or tablet. It talks to your devices directly over Wi-Fi, no bridge needed (a Panda Sense Pro still needs the bridge).
- **Docker image files.** Each release now carries the Docker image as files (amd64 and arm64) and a ready-made **docker-compose.yml**, as well as the image on `ghcr.io/kbaker827/panda-hub`.

## Also new since v0.5.1 (v0.6.0)

- **Switch the printer off after a print.** On a Panda PWR's page, turn on *Switch off after a print* and pick your Snapmaker U1. After a finished print Panda Hub waits the time you choose, then until the nozzle is 50°C or cooler, then switches the power off. A new print cancels it; a cancelled or failed print never triggers it.
- **Notifications.** The desktop app tells you when drying finishes, a print finishes or fails, a Panda Breath reports a heater sensor fault, or a device has been offline for two minutes. The home screen lists recent alerts too.
- **History charts.** Each device's page charts its last 24 hours: chamber and heater temperature, power draw, air quality, bed and nozzle temperature.
- **Runs in the tray.** Closing the window keeps Panda Hub running in the tray (menu bar on a Mac), so alerts and automations keep working. Right-click the icon to quit, or to have Panda Hub start when you sign in.
- **Updates itself on Windows.** The installed Windows app downloads new versions in the background and installs them when you quit.
- **Windows on Arm.** The Windows installer now includes a native Arm64 build.
- **Home Assistant.** Run the bridge with `PANDA_HUB_MQTT_URL=mqtt://your-broker:1883` and every device's readings appear in Home Assistant as sensors. Read-only: Home Assistant can't control devices through it.
- **Docker image.** `ghcr.io/kbaker827/panda-hub` runs the bridge and web app on a home server, NAS or Raspberry Pi. See the README.

### Fixes

- A Panda PWR command the device refuses now shows an error instead of looking like it worked.
- A device that loses power without saying goodbye now shows as offline within about two minutes, instead of staying "Live".
- Addresses like `snapmaker-u1.local:7125` are accepted even when the name also has an IPv6 address.
- A damaged saved-device list no longer stops Panda Hub from starting; it's set aside and Panda Hub starts fresh.
- A scan no longer lists one device twice, under its default name and its address.
- Picking a drying preset on the Panda Breath shows that preset's temperature and time.
- The desktop app keeps your Light/Dark choice even when its usual port is busy.

## Also new since v0.5.0 (v0.5.1)

- **Panda Hub for Windows.** Panda Hub now comes as a Windows app too, with the bridge built in, just like the Mac app. See *Panda Hub for Windows* below.

## Also new since v0.4.0 (v0.5.0)

- **Update notices.** Panda Hub now tells you on its home screen when a newer version is out, with a Download button. **About → Check for updates** checks right away. It asks GitHub every few hours and sends nothing about you or your devices.

## Also new since v0.3.0 (v0.4.0)

- **Dark mode.** Panda Hub now matches your computer's light or dark appearance and switches when it does.
- **Pick your own.** Use the Dark / Light button at the top of the home screen, or the Appearance card (System, Light or Dark). Panda Hub remembers your choice.

## Also new since v0.2.0 (v0.3.0)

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

## Panda Hub for Windows

Download **Panda-Hub-…-win-setup.exe** and run it. It runs on Windows 10 and 11, on Intel/AMD and Arm PCs, and updates itself from then on. If you'd rather not install anything, download **Panda-Hub-…-win-x64.zip** (or **-win-arm64.zip**), unzip it and open **Panda Hub.exe**; the zip doesn't update itself.

The bridge is built in and only listens on this PC.

### First launch

This build isn't code-signed yet, so Windows SmartScreen may say it protected your PC. Click **More info**, then **Run anyway**. If Windows Firewall asks about Panda Hub, allow it on **Private networks** so it can find your devices on your Wi-Fi.

## Panda Hub for Linux

Download **Panda-Hub-…-linux-x86_64.AppImage** (Intel/AMD) or **-linux-arm64.AppImage** (Arm, such as a Raspberry Pi 4/5 with a 64-bit OS), make it executable (`chmod +x`) and run it; it updates itself. On Ubuntu, Debian or Raspberry Pi OS you can instead install **Panda-Hub-…-linux-amd64.deb** or **-linux-arm64.deb** with `sudo apt install ./<file>.deb`; a .deb is updated by installing the next one. Some distributions need `libfuse2` for AppImages. Closing the window keeps Panda Hub in the system tray where the desktop has one.

## Panda Hub for Android

Download **Panda-Hub-…-android.apk** on your phone and open it. Android asks you to allow installs from your browser or Files app the first time; allow it, install, then switch it off again if you like. It runs on Android 7 or later. The phone needs to be on the same Wi-Fi as your devices.

## Panda Hub for iPhone and iPad

Panda Hub isn't on the App Store. Download **Panda-Hub-…-ios-unsigned.ipa** and install it with [AltStore](https://altstore.io) or [Sideloadly](https://sideloadly.io), which sign it with your own Apple ID. With a free Apple ID the app has to be refreshed every 7 days (AltStore does this for you). Allow **Local Network** when iOS asks, so the app can find your devices. It talks to your devices directly on your Wi-Fi.

## Panda Hub in Docker

Pull `ghcr.io/kbaker827/panda-hub`, or download **panda-hub-docker-…-amd64.tar.gz** (most PCs and NAS boxes) or **-arm64.tar.gz** (Raspberry Pi 4/5) and load it with `gunzip -c <file> | docker load`. Download **panda-hub-docker-compose.yml**, put `PANDA_HUB_TOKEN=<a long random secret>` in a `.env` file next to it (for example `echo "PANDA_HUB_TOKEN=$(openssl rand -hex 24)" > .env`), and run `docker compose -f panda-hub-docker-compose.yml up -d`. Open `http://<server>:8787` and enter the token under **Bridge settings**.

Panda Hub isn't made by or affiliated with BIQU or BIGTREETECH.
