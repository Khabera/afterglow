# Music

Put your own audio files in this folder before running `build.sh`, and they are packed into the app. They play before the bundled tracks in `bundled/`, in file-name order.

- Formats: MP3, M4A/AAC, Ogg Vorbis, Opus, FLAC or WAV. Opus or MP3 keep the app small; FLAC and WAV are much larger and sound the same through the glasses' speakers.
- The app shows each file's title and artist tags, or the file name if it has none.
- Git ignores everything here except `bundled/` and this file, so your own music stays out of the repository.
