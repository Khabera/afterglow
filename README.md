# Afterglow: a music visualizer for RayNeo X3 Pro

Afterglow is an Android app for the RayNeo X3 Pro glasses that draws audio-reactive visuals while music plays. It listens either to the media playing on the glasses or to the microphone. It draws each frame once per eye on a black background, and black shows as transparent on the glasses.

## Visuals

| Name | What it shows |
|---|---|
| Spectrum | Mirrored frequency bars with falling peak markers |
| Warp | A flight through a starfield laid out like a spectrum: each star belongs to a frequency band by its angle (lows at the bottom, highs at the top), so active instruments brighten and speed up their own sector. Kicks surge the speed and send a shockwave shaped by the spectrum, treble hits throw sparks, and a sudden rise in loudness triggers a hyperjump |
| Fireflies | Drifting points that brighten with their frequency band and scatter on beats |

There are seven color palettes: Neon, Sunset, Ocean, Lime, Ember, Rainbow and Ice.

## Controls

On the temple touchpad:

| Gesture | Action |
|---|---|
| Swipe forward or back | Next or previous visual |
| Tap | Next color palette |
| Long press | Open or close settings |
| Double tap | Close settings, or exit the app |

In settings, swipe to move between rows and tap to change the selected row. Settings are saved between sessions.

If the touchpad sends key events instead of touches, the app also accepts D-pad left/right/up/down, Enter or D-pad center (tap; hold for settings), Menu (settings) and Back.

## Settings

| Setting | Options |
|---|---|
| Visual | Spectrum, Warp or Fireflies |
| Colors | Any of the seven palettes |
| Audio | Media playback (music playing on the glasses) or Microphone (music in the room) |
| Sensitivity | Low, Normal, High. Raise it for quiet music |
| Brightness | 40% to 100% |
| Change visual | Off, or move to the next visual every 1, 3 or 5 minutes |
| Display | Automatic, Side by side, or Single image. Automatic uses side by side when the screen is more than 2.2 times wider than it is tall, as on the X3 Pro's 1280×480 display |
| Depth | Moves the two eye images apart so the visuals sit farther away. Off, Low, Medium, High |

## Audio sources

**Media playback** uses Android's `Visualizer` on the output mix, so it picks up any music app playing on the glasses. Visuals react to the audio after volume, so very low volume gives weak visuals. Raise Sensitivity if that happens. Some Android builds don't allow apps to read the output mix; the app then shows a message, and you can switch Audio to Microphone.

**Microphone** suits music from speakers in the room, or when the music plays on another device. It is also the source to use when a phone streams music to the glasses over Bluetooth. On the X3 Pro that stream bypasses Android's audio mixer, so Media playback can't see it, and the microphone picks it up from the glasses' own speakers. Those speakers give almost nothing below about 150 Hz, so in Microphone mode the bass level and the beats are read from 150–450 Hz.

Both sources need the microphone permission. The app asks for it the first time it starts.

## Build

The build script calls the Android SDK tools directly (`aapt2`, `javac`, `d8`, `zipalign`, `apksigner`). It needs no Gradle and no network.

Requirements:
- An Android SDK with build-tools and at least one platform. The Android Studio default location is found automatically; otherwise set `ANDROID_HOME`.
- JDK 11 or newer. Android Studio's bundled JDK is found automatically; otherwise set `JAVA_HOME`.
- Bash (Git Bash on Windows).

```bash
bash build.sh
```

The output is `build/afterglow.apk`. The first build creates a signing key in `keystore/afterglow-debug.jks`. Keep that file: Android only installs updates that are signed with the same key.

## Install on the glasses

Turn on developer mode and USB debugging on the X3 Pro, connect it by USB, then run:

```powershell
adb install -r build/afterglow.apk
```

Start the app from the glasses' launcher, or run:

```powershell
adb shell am start -n app.afterglow.visualizer/.MainActivity
```

The manifest includes the `com.rayneo.mercury.app` meta-data entry that the RayNeo ARDK notes use to list an app in the glasses' launcher. If Afterglow doesn't appear there, start it with the `adb` command above.

## Preview on a computer

The visuals are plain HTML and JavaScript in `app/assets/web/`. To preview them in a browser, serve that folder:

```powershell
python -m http.server 8765 --directory app/assets/web
```

Then open `http://localhost:8765`. In the browser, Audio offers a built-in demo signal (a synthetic 118 BPM groove) or the microphone. Keys: arrow keys change visuals or move in settings, Enter changes colors, M opens settings, Esc closes them. Make the window 1280×480 to see the side-by-side layout.

## Project layout

```
app/
  AndroidManifest.xml
  java/app/afterglow/visualizer/
    MainActivity.java   full-screen WebView, touchpad and key input, permission
    AudioEngine.java    media playback (Visualizer) and microphone (AudioRecord + FFT)
  assets/web/
    index.html
    js/audio.js         audio sources, analyzer (bands, beats, waveform)
    js/palettes.js      color palettes
    js/scenes.js        the visuals
    js/app.js           main loop, per-eye drawing, settings, input
  res/                  app name and icon
build.sh                builds and signs the APK
```

To add a visual, add an object with `name`, `fade` and `draw(g, S)` to `AV.SCENES` in `scenes.js`. The comment at the top of that file describes what `S` contains.

## Status

What has been checked:
- In a desktop browser with the demo signal: the visuals, the palettes, the settings menu, and the side-by-side and single-image layouts.
- Beat detection, offline with synthetic signals at 30 and 60 fps. It catches nearly every kick, including when each capture is rescaled to full scale the way Android's Visualizer does. It reports no beats in silence or on a steady pad, and a few false ones in random noise.
- In an Android 16 emulator set to 1280×480: the app starts and draws both eyes. With Chrome playing music in the background, Media playback captures it and the visuals react. Switching to Microphone opens the microphone. Swipes, taps, long press, D-pad keys and Back work as listed under Controls.

- On a RayNeo X3 Pro (Android 12, 1280×480), installed over USB: the app starts, draws both eyes at 60 frames per second, and Media playback starts without errors. With a phone streaming music to the glasses over Bluetooth, Media playback stays silent: the stream doesn't pass through Android's mixer, where the Visualizer sits. Microphone mode picks the music up faintly (around −60 dBFS) and found beats in it. Of the microphone modes the app can open, the default `MIC` and `CAMCORDER` passed the most music. `UNPROCESSED` and `VOICE_RECOGNITION` passed less.

What has not been checked:
- On the glasses: the touchpad's swipe direction and the launcher listing. If a swipe goes the wrong way, swap `"next"` and `"prev"` in `MainActivity.swipe`.
- The glasses mask the edges of the display: about 64 px on each side of each eye and 48 px at the bottom are not shown, although the app draws there.
- Warp runs at about 58 frames per second on the glasses with 340 stars. Round line ends cost about 10 frames per second there, so Warp uses square ones.
- Media playback with a music app running on the glasses themselves. Its sound also has to go through the mixer: the WebView's own Web Audio output on the X3 Pro uses a low-latency direct path (`AudioMmapOut`) that the Visualizer doesn't see.
