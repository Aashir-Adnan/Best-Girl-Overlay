# Privacy

The overlay has to know when and where you press a key, or her paws couldn't
follow. It is not a key logger, and these are the facts to check that against:

- **What it takes in:** the hardware key number, mouse clicks, mouse movement,
  and where the cursor is. Not characters, words, window titles or screen contents.
- **What happens to a key:** it becomes a spot on the keyboard picture at once
  (`key_spot` in `src-tauri/src/input/mod.rs`), her paw goes there, and it's
  gone within a fraction of a second. A spot does tell which key it was, as it
  must for her to reach it; it is never kept.
- **Nothing is stored.** All the app writes is an empty marker that
  remembers private mode, `settings.json` with her size, corner and whether to
  check for updates, an empty folder for your own scenes, and the login entry if
  you turn on "Start when I log in".
- **Nothing is sent.** The only connection the app makes is the update check:
  it downloads `latest.json` from this project's GitHub releases (when the app
  starts, then twice a day, and when you open its window) and, if you press
  **Update**, the new version. Those are plain downloads; nothing about you or
  your typing goes with them. Turn off **Check for updates** in the app window
  and it makes no connections at all. The update code (`src-tauri/src/update.rs`)
  doesn't touch input, and the page she's drawn in is blocked from reaching the
  internet (`csp` in `tauri.conf.json`).
- **Only genuine updates install.** Each release is signed with this project's
  key, and the app refuses a download whose signature doesn't match the public
  key built into it.
- **Private mode** closes the input devices; it doesn't just ignore them.

Checked automatically on every push: a test fails if the input code gains file,
network, logging or key-to-text calls, and another presses keys on Windows and
X11 to confirm that private mode hears nothing.
