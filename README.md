# Afterglow: a music visualizer for RayNeo X3 Pro

Afterglow is an Android app for the RayNeo X3 Pro glasses that draws audio-reactive visuals while music plays. It listens either to the media playing on the glasses or to the microphone. It draws each frame once per eye on a black background, and black shows as transparent on the glasses.

## Visuals

| Name | What it shows |
|---|---|
| Spectrum | Mirrored frequency bars with falling peak markers |
| Warp | A flight through a starfield laid out like a spectrum, with one effect per part of the music (see below) |
| Morph | A glowing wireframe that melts from one shape into the next: sphere, torus, star, knot, vase, rounded cube and teardrop (see below) |
| Fireflies | Drifting points that brighten with their frequency band and scatter on beats |

There are seven color palettes: Neon, Sunset, Ocean, Lime, Ember, Rainbow and Ice.

### How the music is read

Every visual draws from the same analysis of the spectrum:
- **Loudness** compared with the song's recent loud parts, so quiet passages look quiet. The automatic gain moves at about 0.6 dB a second.
- **Kick, snare and hi-hat hits**, each found by sudden rises in its own frequency range. A hit that trips both the kick and snare detectors counts as whichever it stands out in more.
- **Beats** that follow the tempo once one is clear (from the autocorrelation of the last 8 seconds of hits), with a count of where each beat falls in the bar. Until a tempo is found, kicks act as beats.
- **Melody presence**, from strong harmonic peaks between 250 Hz and 3.5 kHz (a voice or a lead instrument), and its rough pitch.
- **Section changes** when the overall sound shifts. A change counts as a drop when the loudness jumps up with it.

### Warp

| Part of the music | Effect |
|---|---|
| Loudness | Speed, how many stars show, brightness and streak length |
| Beat | A shockwave ring shaped by the spectrum, doubled on the strongest beat of the bar, and a brightness pulse |
| Kick | A speed surge |
| Snare | The nearest stars flare white and the view rolls |
| Hi-hat | Sparks thrown from the core |
| Melody | Two ribbons orbiting the core, brighter with the melody and higher for a higher pitch |
| Section change | The colors move on and the roll reverses |
| Drop | A hyperjump with a flash |

Each star belongs to a frequency band by its angle (lows at the bottom, highs at the top), so an active instrument also brightens its own sector.

### Morph

Each ring of the shape belongs to a frequency band, low at the bottom, and swells with it. Each ring is compared with its own recent peak, so a range that is quiet in a piece (such as the top of a piano) still moves.

| Part of the music | Effect |
|---|---|
| Loudness | Size, brightness and spin speed |
| Beat | A ripple running down the shape, stronger on the first beat of the bar |
| Kick | A quick swell |
| Snare | A twist |
| Hi-hat | Sparks on the surface |
| Melody | Waves around the rings, more of them for a higher pitch |
| Section change | Melts into the next shape and moves the colors on (also every 28 seconds without one) |
| Drop | A fast melt with a burst outward |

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
| Visual | Spectrum, Warp, Morph or Fireflies |
| Colors | Any of the seven palettes |
| Audio | Built-in music (the app's own player), Media playback (music playing on the glasses) or Microphone (music in the room) |
| Track | With built-in music: which track is playing. Tap for the next one |
| Music | With built-in music: Playing or Paused. Tap to switch |
| Sensitivity | Low, Normal, High. Raise it for quiet music |
| Brightness | 40% to 100% |
| Change visual | Off, or move to the next visual every 1, 3 or 5 minutes |
| Display | Automatic, Side by side, or Single image. Automatic uses side by side when the screen is more than 2.2 times wider than it is tall, as on the X3 Pro's 1280×480 display |
| Depth | Moves the two eye images apart so the visuals sit farther away. Off, Low, Medium, High |

## Audio sources

**Built-in music** plays audio files packed into the app and analyzes the decoded samples at the playback position, so the visuals get the exact spectrum, full bass and the music's real loudness, independent of the volume setting. It is the default source. The app comes with six Chopin nocturnes from Musopen, which are public domain or CC0 (see `music/bundled/CREDITS.md`). To add your own music, put the files in `music/` and build again (see `music/README.md`). Tracks play in order and move on by themselves; the title shows at the bottom of the view when a track starts. While a phone streams music to the glasses over Bluetooth, the RayNeo system suspends the app's own playback, so pause the phone first.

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

Audio files in `music/` and `music/bundled/` are packed into the APK as `assets/music/`, uncompressed so the player can read them in place. The six bundled tracks add about 30 MB.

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
    AudioEngine.java    the three audio sources, each turned into spectrum and waveform frames
    MusicPlayer.java    built-in music: decodes, plays, and keeps the samples for analysis
  assets/web/
    index.html
    js/audio.js         audio sources, analyzer (bands, beats, waveform)
    js/palettes.js      color palettes
    js/scenes.js        the visuals
    js/app.js           main loop, per-eye drawing, settings, input
  res/                  app name and icon
music/                  your own audio files (ignored by git)
  bundled/              the bundled Chopin nocturnes and their credits
build.sh                builds and signs the APK
```

To add a visual, add an object with `name`, `fade` and `draw(g, S)` to `AV.SCENES` in `scenes.js`. The comment at the top of that file describes what `S` contains.

## Status

What has been checked:
- In a desktop browser with the demo signal: the visuals, the palettes, the settings menu, and the side-by-side and single-image layouts.
- Beat detection, offline with synthetic signals at 30 and 60 fps. It catches nearly every kick, including when each capture is rescaled to full scale the way Android's Visualizer does. It reports no beats in silence or on a steady pad, and a few false ones in random noise.
- In an Android 16 emulator set to 1280×480: the app starts and draws both eyes. With Chrome playing music in the background, Media playback captures it and the visuals react. Switching to Microphone opens the microphone. Swipes, taps, long press, D-pad keys and Back work as listed under Controls.

- On a RayNeo X3 Pro (Android 12, 1280×480), installed over USB: the app starts, draws both eyes at 60 frames per second, and Media playback starts without errors. With a phone streaming music to the glasses over Bluetooth, Media playback stays silent: the stream doesn't pass through Android's mixer, where the Visualizer sits. Microphone mode picks the music up faintly (around −60 dBFS) and found beats in it. Of the microphone modes the app can open, the default `MIC` and `CAMCORDER` passed the most music. `UNPROCESSED` and `VOICE_RECOGNITION` passed less.

- The glasses mask the edges of the display: about 64 px on each side of each eye and 48 px at the bottom are not shown, although the app draws there.
- The analysis, checked offline against two recordings of music from the glasses' microphone (30 and 60 seconds): the beat locks to the song's tempo (91 BPM, 91 beats a minute), the loudness drops from about 1 to 0.3 through a quiet breakdown, and section changes fall on the breakdown and on the drop after it. With the demo signal it finds the demo's 118 BPM.
- Warp runs at about 59 frames per second on the glasses with 340 stars, and Morph at 56 to 60 with a 36×18 grid. Morph draws each ring as one line and puts its widest glow only on the rings whose band is active; drawing every segment separately with glow on all of them ran at about 35. Round line ends cost about 10 frames per second there, so Warp uses square ones.
- Built-in music on the glasses: tracks play, skip and pause, titles are read from the tags, Warp runs at about 60 frames per second, and Spectrum shows the left hand and the melody as separate peaks. A piano has little above about 4 kHz, so the top of the spectrum stays low with the nocturnes.

What has not been checked:
- On the glasses: the touchpad's swipe direction and the launcher listing. If a swipe goes the wrong way, swap `"next"` and `"prev"` in `MainActivity.swipe`.
- Media playback with a music app running on the glasses themselves. Its sound also has to go through the mixer: the WebView's own Web Audio output on the X3 Pro uses a low-latency direct path (`AudioMmapOut`) that the Visualizer doesn't see.
