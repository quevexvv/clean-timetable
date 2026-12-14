# Clean Timetable for TPU

[Русский](README.md)

Hide classes, add classes from other groups, and follow instructor consultations on the Tomsk Polytechnic University timetable. Both sites use the same rules for a group, stored locally in your browser. [my-rasp](https://my-rasp.tpu.ru/) · [ro-rasp](https://ro-rasp.tpu.ru/)

The extension follows your browser language. It supports Russian and English and defaults to Russian for other languages.

[Install for Firefox](https://addons.mozilla.org/en-US/firefox/addon/clean-timetable-for-tpu/)

![Full group timetable and the timetable after filtering](docs/assets/listing/github-social.png)

## Release downloads

The [v1.2.0 release](https://github.com/quevexvv/clean-timetable/releases/tag/v1.2.0) includes two ready-to-install ZIP archives. Installing from a ZIP requires no Node.js setup.

- [Firefox ZIP](https://github.com/quevexvv/clean-timetable/releases/download/v1.2.0/Clean-Timetable-for-TPU-Firefox-1.2.0.zip) for temporary installation through `about:debugging`.
- [Chromium ZIP](https://github.com/quevexvv/clean-timetable/releases/download/v1.2.0/Clean-Timetable-for-TPU-Chrome-1.2.0.zip) for Chrome, Edge, and other Chromium-based browsers. Extract it and load the folder containing `manifest.json` in developer mode.

[Firefox guide](docs/en/firefox.md) · [Chromium guide](docs/en/chromium.md)

## Install from source

Use Node.js 22.23.1 or later and run `npm ci` from the repository root. Build the version for your browser.

| Browser                                                                  | Command                  | Load this build                                                                                                    |
| ------------------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Firefox, Firefox ESR, Zen, LibreWolf, Waterfox, and Floorp on Gecko 142+ | `npm run build:firefox`  | Open `about:debugging`, choose **Load Temporary Add-on**, and select the Firefox ZIP you built in `dist/`. |
| Chrome, Edge, and other Chromium 109+ browsers                           | `npm run build:chromium` | Open the browser’s extensions page, enable developer mode, and select `dist/chromium/` with **Load unpacked**.     |

## Customize your timetable

Reload your group timetable. The **My timetable** panel starts hidden. Click the extension icon to open or close it above the table. You can pin the icon from the browser’s extensions menu.

### Hide or restore a class

To hide a class, open **Configure** below it.

- **Always hide** matches the subject, instructor, and class type across weeks for the same group. A lecture and a lab count as different classes.
- **Skip this class** hides one occurrence at the selected date and time.
- The **Full timetable** switch in the panel shows hidden classes. **Restore this class** restores one occurrence and keeps the recurring rule in place.

Remove a recurring rule under **Recurring rules**. One-off skips remain in effect. The filter changes how your group's timetable appears in the browser.

### Add a class from another timetable

Open another group's class or a consultation on an instructor's timetable. Choose **Configure → Add to timetable** and select your group. The extension remembers your last selection.

- **Add this class** applies only to the selected date and time.
- **Always add** follows all classes with the same subject, instructor and class type in the source group. A consultation subscription follows the selected instructor.

When you open a week, the extension loads the source timetables from the current TPU site. Reload to see schedule changes and cancellations. Group searches send your query to the TPU site. Your changes stay in your browser.

Overlapping classes share a cell and keep their original colors. Select **Configure** to see a class’s source group. For consultations, the instructor’s name links to their timetable.

Choose **Skip this class** to skip one occurrence or **Unsubscribe** to stop following the class. To remove a one-time addition, choose **Remove this class**. Manage all additions under **My timetable → Added classes**.

## Develop

`npm run dev` loads the extension temporarily in Firefox. To use another Firefox-based browser, pass its path, for example `npm run dev -- --firefox /path/to/zen`.

### Repository layout

| Directory        | Contents                                                              |
| ---------------- | --------------------------------------------------------------------- |
| `src/extension/` | Shared filtering code, timetable UI, and Firefox manifest             |
| `src/chromium/`  | Chromium API adapter and entry point                                  |
| `scripts/`       | Build scripts                                                         |
| `docs/`          | Installation guides in Russian and English                            |
| `dist/`          | Unpacked `firefox/` and `chromium/` builds and a ZIP for each browser |

## License

The code is distributed under the MIT License. [License text](LICENSE)
