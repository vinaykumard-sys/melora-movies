# Melora Movies — Samsung Tizen TV Setup & Packaging Guide

This folder (`melora-tizen/`) is a standalone **Samsung Tizen TV 6.0+** web application (`config.xml`, `icon.png`, `index.html`, `styles.css`, `app.js`).

## 1. Prerequisites

- **Tizen Studio** (with **TV Extensions-6.0+** / Samsung TV SDK installed via Package Manager)
- **Samsung Certificate Extension** installed in Tizen Studio Package Manager
- A **Samsung account** (for generating Author & Distributor certificates)
- For on-device testing: a **Samsung Smart TV (2020+, Tizen 6.0 or newer)** on the same LAN as your development machine

## 2. Creating Samsung Developer Certificates

Retail Samsung TVs reject unsigned `.wgt` packages and packages signed only with generic Tizen certificates.

1. Open **Tizen Studio → Tools → Certificate Manager**.
2. Create a new **Samsung** certificate profile (e.g. `melora-tv`).
3. Generate an **Author Certificate** (sign in with your Samsung Developer account).
4. Generate a **Distributor Certificate**:
   - **Privilege level**: `Public` (sufficient for `tv.inputdevice`, `internet`, `application.launch`).
   - **DUID (Device Unique ID)**: Add the target TV's DUID (obtained via `sdb devices` / TV Developer Mode) when sideloading onto a physical TV.
5. Set the new profile as the active certificate profile.

## 3. Packaging & Signing the `.wgt`

### Using Tizen Studio IDE
1. **File → Import → Tizen → Tizen Project** and select `melora-tizen/`.
2. Right-click the project → **Build Signed Package** to produce `MeloraMovies.wgt`.

### Using Tizen CLI
```bash
tizen build-web -- melora-tizen
tizen package -t wgt -s melora-tv -- melora-tizen/.buildResult
```

## 4. Why Copying `.wgt` to USB Does Not Install Directly

On retail Samsung Tizen TVs, **copying a `.wgt` file onto a USB flash drive and plugging it into the TV will not install the app**:

- Tizen TV OS enforces **signed package verification** tied to either Samsung Apps Store distribution or a **DUID-bound Distributor Certificate** installed via **Developer Mode** over `sdb` (Smart Development Bridge).
- Retail TVs do not expose a general-purpose file manager or "install from USB" APK-style prompt for `.wgt` archives.
- **How sideloading actually works:**
  1. On the Samsung TV, open **Apps**, enter `12345` on the remote to open **Developer Mode**, toggle **Developer Mode = ON**, and enter your PC's LAN IP.
  2. Reboot the TV (hold Power or unplug/replug).
  3. On your PC, connect and install via `sdb` / `tizen`:
     ```bash
     sdb connect <TV_IP>:26101
     sdb devices
     tizen install -n MeloraMovies.wgt -t <TV_DEVICE_ID>
     ```

## 5. What Requires Physical Samsung TV Testing

Desktop browsers and even the Tizen TV Emulator cannot fully validate the following, so they **must be verified on physical Samsung TV hardware**:

1. **Hardware `webapis.avplay` codec & container pipeline** (H.264, HEVC, adaptive HLS `.m3u8`, audio track switching, 4K/HDR tone-mapping).
2. **Physical Samsung Remote keyCodes**:
   - `Back` (`10009`), `MediaPlayPause` (`10252`), `MediaPlay` (`415`), `MediaPause` (`19`), `MediaStop` (`413`), `MediaRewind` (`412`), `MediaFastForward` (`417`).
3. **10-foot overscan & safe margins**: Verifying that the `5vw` / `4.2vh` safe margins and focus rings are legible from 10 feet without clipping on actual TV panels.
4. **DUID-signed `.wgt` deployment**: Confirming `config.xml` privileges (`tv.inputdevice`, `internet`, `application.launch`) and `tv.display` feature pass Tizen TV installation and launch cleanly.
5. **WebView CORS & TLS behavior**: Verifying external stream URLs and certificate chains inside the TV's Tizen WebView runtime.
