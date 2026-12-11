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
  remembers private mode, the size you picked, an empty folder for your own scenes, and the login
  entry if you turn on "Start when I log in".
- **Nothing is sent.** The app has no networking library and no updater, and the
  page it draws in is blocked from reaching the internet (`csp` in
  `tauri.conf.json`).
- **Private mode** closes the input devices; it doesn't just ignore them.

Checked automatically on every push: a test fails if the input code gains file,
network, logging or key-to-text calls, and another presses keys on Windows and
X11 to confirm that private mode hears nothing.
