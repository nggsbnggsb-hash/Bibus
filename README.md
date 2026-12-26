# Bibus

A music player written in Rust. It plays YouTube Music and your own files on Android, Linux and Windows, and there's an app for Wear OS watches too.

I made it because I wanted good audio quality and an app I could change however I like.

![Bibus on desktop, four themes](docs/desktop.jpg)

## What it does

- YouTube Music search, no account needed, streamed at the best quality available
- Local files on PC (FLAC, WAV, ALAC, MP3, Opus...), sent to the system without re-encoding
- Downloads with tags and cover
- Follow artists, select and manage many tracks at once
- Synced lyrics, word by word when available
- Android Auto support
- Wear OS app: control the phone, or download tracks and listen from the watch
- Shared playlists: send a friend a code and keep the same playlist, no account
- Sync between your devices over Wi-Fi with a QR code
- Playlist import from Spotify
- Themes, colors, fonts, layout, icons, custom CSS
- A pair of eyes that move with the music

![Bibus on Android](docs/phone.jpg)

## Download

Get it from [Releases](https://github.com/nggsbnggsb-hash/bibus/releases/latest).

| | |
|---|---|
| Android | `Bibus-android.apk` |
| Wear OS | `Bibus-orologio.apk` |
| Linux | `Bibus-linux`, then `chmod +x Bibus-linux` |
| Windows | `Bibus-windows.exe` |

On Arch you also need `webkit2gtk-4.1 gst-plugins-good gst-libav`.

To update, open Customize and press the icon next to the version. Bibus never checks on its own. The watch app is updated by hand.

## Building

Instructions are in [gabify/README.md](gabify/README.md) (in Italian).

## Notes

Bibus is not affiliated with YouTube or Google. Using YouTube Music outside the official apps is against its terms of service, so that's up to you. YouTube changes often and playback can break until the next update.

Inspired by [Metrolist](https://github.com/MetrolistGroup/Metrolist). Coded with Claude.

Licensed under [GPL-3.0](LICENSE). The photos in the Angel theme belong to their authors and are not covered.
