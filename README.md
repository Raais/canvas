# canvas

**Implemented by Cursor Grok 4.7.**

canvas is a local-first spatial notebook and moodboard. Arrange text, Markdown, code, images, file attachments, voice notes, links, drawings, and groups on an infinite canvas. The board stays in this browser. There is no account, backend, or upload server.

The first board follows the system's light or dark theme. The sun and moon button changes it. Project → Canvas background can use dots, a grid, a cross, a blank canvas, Dither Atlas, or topographic contours. An existing board keeps the background it already saved.

## What you can do

- Copy and paste selected notes and groups with the system clipboard. External text and screenshots still paste as new notes.
- Switch a note between text and code. Clearly fenced code is recognized when it is pasted.
- Lock an image to its ratio, or stretch it to the frame.
- Drag a group from its title or from empty space inside the frame. Dragging a note inside the frame moves only that note.
- Choose dark or light for the open board. The choice is saved with the board and restored from a ZIP archive. The first board starts with the system's theme, and clearing the board keeps the current one. After that, the operating system does not change it.
- Flip an image horizontally or vertically. The original image bytes stay unchanged. Rotate turns the picture inside its frame.
- Draw an undirected link by dragging from one handle to another. A new link remembers its rest length and does not pull until it is stretched. Select one link to give it a short label, or to draw it solid, dashed, or as a red string. The label and style do not change the tether.
- Press Cmd+K or Ctrl+K, or the search icon, to find note text, script titles and source, group labels, saved views, and dates. Search stays in this browser and is not saved. Script input, results, and logs are not indexed.
- Save the current camera as a named view and return to it later. Views are part of the board, and they stay put when a note edit is undone.
- Group notes from a selection or with the Frame tool. Groups stay flat, move as one body, and keep their children at the same world position when grouped or ungrouped.
- Undo and redo recent edits until the page reloads. If the change is off-screen, the view moves to it. History is not stored in IndexedDB.
- Read the cursor and the selected object in world coordinates.
- Press G with one node selected to bring that node into view. Press Z with nothing selected to zoom out as far as the canvas allows, keeping the current center in place. Press U to shrink that node to its smallest allowed size. Press [ to zoom out one step and ] to zoom in, the same steps as the zoom buttons, or hold either to keep going. Cmd+G or Ctrl+G still groups the selection, and Shift with that shortcut ungroups it.
- Press Shift+C with one node selected to copy what is inside it: a stored image as a picture, a linked image or website as its address, and a note as its text. The picture is the original, without rotation or flips, converted to PNG. A GIF copies its first frame. Cmd+C or Ctrl+C still copies the node itself.
- Press F with one note selected to change its text with one of 37 functions: letter case, trimming, sorting and removing duplicate lines, Base64, URL, hex and HTML encoding, JSON formatting, taking one field out of JSON, hashes, reading a JWT, and counting. Type to find a function and see the result first. Enter puts it in a new note beside the original, Shift+Enter replaces the text, and Copy copies it. **Link new note** also connects the two. Replacing through a mirror changes the original and all its mirrors. An unlocked protected note can be replaced or copied, but not turned into a new note, because that would store the text without encryption. JSON keeps long numbers and repeated keys exactly as written. Everything runs in this browser.
- **Script Nodes** keep a JavaScript or TypeScript snippet on the board. Use the toolbar **New script** button, or **Create Script from Code Note** on an unprotected JavaScript or TypeScript code note. A new script starts as JavaScript with `const value = input; console.log(value); value` and input `null`. It stays idle until you press Run. Open the card to edit the name, language, source, and JSON input. Apply saves the draft; dirty Run saves once and then runs that snapshot. Results, logs, and TypeScript output stay in memory and are not saved, copied into search, or restored after reload. **Create result note** turns a current successful complete result into an ordinary note. Scripts cannot be mirrored, password-protected, or used as live-step inputs. Source and input are ordinary board content, so do not paste secrets. Project → Script Playground remains a separate scratchpad with its own local draft.
- **Live steps** keep a result up to date. Press F on a note, pick a function and choose **Live step** (Cmd or Ctrl+Enter). The step shows its result and runs again shortly after the text changes. Press F on a step to add the next one, so a note can go through Base64 decode, then Format JSON, then Extract field. Drag from a note, mirror or step onto a step to change what it reads. One note can feed several steps, and each step reads one. A failed step only stops the steps after it. The arrow on a step's header hides its result, the snowflake freezes it into a normal note, and Enter changes its function. Input arrows never pull nodes. While a step updates, its old result fades and cannot be copied or frozen. Results are worked out in memory and are not saved with the board. Protected notes, Shuffle and text over 2 million characters cannot be used in live steps, and all results on a board can hold 20 million characters together.
- Project → Keyboard shortcuts lists every shortcut in the app.
- Press P for the pen and E for the eraser. A pen stroke becomes one drawing. The eraser removes each stroke it touches, and one sweep is one undo.
- Add a website from the toolbar, or paste or drop a single http or https address. The card stores the address and a title. It does not load the page.
- Record a voice note from the toolbar. The recording stays in this browser as a blob next to the board. The canvas does not transcribe it or upload it.
- Preview a PDF attachment in the canvas. A newly opened PDF starts in continuous Scroll; Pages shows one page at a time for that viewing session. The viewer reads the file already stored in this browser. It does not upload the PDF or change the board.
- Export the open board as a `.canvas.zip` archive, start a blank board, or import an archive in place of the current one.
- See an approximate size for canvas data, plus the browser's estimate for this whole origin.

## Storage

Notes, image bytes, positions, dimensions, links, groups, and the viewport are stored in IndexedDB in a database named `raais-canvas-db`. Saves are automatic, and waiting work is written when the tab is hidden or closing. The browser asks before leaving while an edit is still unsaved. If a save fails, the open board stays on screen, the toolbar reports the failure, and canvas keeps retrying. **Try again** retries at once.

The board itself is not stored in `localStorage`. A board's appearance is part of the document, not a separate site setting. `localStorage` holds only the optional image-optimization preference, the AI access key, whether AI access is on, and when the board was last exported. GitHub Pages sites on `raais.github.io` share one origin, so the browser quota shown in the project menu is not exclusive to canvas.

canvas asks the browser for persistent storage once a board has something in it, but the browser can refuse, and it can still delete site data. An exported archive is the copy to keep. A changed board with no export in two weeks shows a small reminder, and Later hides it for a week. canvas does not upload the board anywhere. External image links are recorded as URLs only; their bytes are not included. A website card stores its address in the board and in an exported ZIP. That address is not encrypted. A query string can contain a private token, so do not bookmark a secret URL you would not want in a backup.

Boards are document schema 20. A new ZIP archive is format 2, and older format 1 archives still import. A copied selection is still clipboard format 1. Schema 13 through 19 boards open and are saved as schema 20. An older copy of canvas will not open a schema 20 board, so export a backup before upgrading. A text note can have live mirrors: each mirror is another placement of the same note, with its own position and color, and it does not store a second copy of the text. An ordinary ZIP can be kept as a suitcase, browsed, and unpacked into notes. A `.canvas.zip` board backup still opens only from Project → Import. A voice note stores its title, duration, and a reference to an audio blob in the assets store. The board JSON does not contain the audio bytes. Image rotation is stored on the image note in degrees and is omitted at 0°. Text, image, and file notes may store `lastEditedAt`. Pulling force is a project setting: it is omitted while on, and stored as `physicsEnabled: false` when off. A password-protected note stores ciphertext instead of its text. Labels, link styles, saved views, and a Topographic Contours seed travel with the board JSON. Older boards migrate forward without changing their saved background or inventing dates. There is no remote search service.

One tab owns writing, using a browser lock named `raais-canvas-active-board-v1` when the browser provides it. Other tabs can pan, zoom, search, recall saved views, and inspect, but they do not save. If a tab has open edits when it loses the board, it keeps them in memory and offers **Download recovery ZIP**. Reload asks before discarding those edits. IndexedDB still refuses a stale revision. Embedded images and file attachments must be 64 MiB or smaller, and a backup must stay within 256 MiB including the manifest. The project menu warns when a board is near or past that limit. Copying a note out of a group pastes it in world coordinates. Escape finishes a note edit and cancels a group rename. Delete contents asks before removing a group and its children. Checklists toggle for unordered, ordered, nested, and quoted tasks.

## Node dates

A text note's date is the last time its text actually changed. Moving, resizing, grouping, physics, colors, presentation, and code language do not change it. An image's date is the moment that image node was added. A file attachment uses the same kind of date: the moment the file card was added. Rotation, flips, stretch, corners, and resizing leave it alone. Groups have no date. Older notes and images without a stored time show `-` until a text note is genuinely edited; an old image stays undated. The label sits outside the bottom-right of the frame, for example `2m ago | 14/11`, and refreshes about once a minute without saving. An embedded image puts its stored file size first, using the bytes kept for that asset, for example `0.3MB | 3m ago | 15/11`. A file under 0.1 MB shows `<0.1MB`. An undated embedded image with a known size shows `0.3MB | -`. An external image, or an embedded image whose asset is missing, keeps the date alone. The label still appears only while the note is hovered, selected, or focused, unless Project → Experimental features has Dates always shown turned on. A copied or duplicated note gets a new time. A ZIP import keeps the times and the stored asset bytes.

## Search

Ctrl+K still ranks note titles, note text, file names, website titles, website addresses, and group labels locally, including short prefixes and small typos, through MiniSearch plus a substring pass. Drawings are ink, so they are left out of text search and date search. A query that is also a date, such as `today`, `yesterday`, `last friday`, `june`, `june 2025`, `14/11`, or `2025`, lists dated text, image, file, and website notes in that range and content matches underneath. `edited:yesterday` searches dates only. Groups never match a date. Saved views whose name contains what you typed are listed first, and choosing one moves the camera there. `may need fixing` stays a text search. Date matches can focus an image. Search is downloaded with the app and works offline.

## Node physics

Project → Node physics has **Pulling force**. It starts on, including for boards saved before schema 10. The choice is part of the board, so a ZIP keeps it and a read-only tab cannot change it. Turning it off does not move nodes or rewrite dates. While it is on, dragging still uses the same tension tether as before. Hold Shift while dragging exactly one note, image, file, website, or group frame to temporarily reverse the setting: on becomes a free drag, and off becomes a pull. Releasing Shift during the drag restores the project setting immediately. Dragging several selected nodes at once follows the project setting, and Shift does not reverse it. Selection, resizing, and panning do not use this override. Shift still starts a selection box on empty canvas, and Cmd or Ctrl still adds to the selection.

## Drawings

Pen and Eraser sit with the other tools. Pen keeps five colors — Ink, Blue, Sage, Rose, and Sand — and three brushes, Fineliner, Fountain Pen, and Brush Pen. Fountain Pen starts selected. Ink is dark on a light board and light on a dark board. The choice is not saved as a preference; each new stroke stores its own color, brush, and width. Drawings made before these brushes keep their original constant-width look. One pointer gesture creates one drawing node, including a tap, which becomes a dot. The stroke is stored as coordinates on that node, not as an image or a generated outline. Drawings can be selected, moved, copied, grouped, and deleted. They have no resize handles, no link handles, and no spring of their own. A group that contains drawings still moves as one body. Click and drag the ink itself: empty space inside a scribble's rectangle stays open to whatever is underneath. The eraser deletes a whole stroke when it touches any part of the line, and a single swipe is a single undo. It does not erase notes, images, files, websites, groups, or links. Hold Space to pan while Pen or Eraser is selected. The wheel still zooms. A stroke in progress is cancelled by Escape, a second finger, or leaving the page, and it is not saved. Pinch zoom stays available in Select. Read-only tabs cannot draw or erase. A board holds at most 2,000 drawings.

## Websites

Add website, or paste or drop one http or https address onto the board. The card shows a title, the site name, and actions to edit or open the address. Opening uses a new tab and leaves canvas where it is. The card is a bookmark: canvas does not fetch the page, a preview, or a favicon, and it does not embed the site. A pasted image address, such as a URL ending in `.png` or `.webp`, still becomes an image. A sentence that merely contains a URL stays a note. The same address can appear on more than one card. Changing the title or address updates the card's date. Moving and resizing do not.

## File attachments

Add file, next to Add image, or drop files onto the board. A Markdown, plain-text, or recognized code file under 1 MiB becomes that kind of note and keeps its filename. A PNG, JPEG, WebP, GIF, or AVIF still becomes an image. Everything else, including ZIP, SVG, CSV, and `.env`, becomes a file card. PDF file cards open in the preview. The card can be moved, resized, linked, grouped, copied, and deleted like any other note. Download saves the original bytes. canvas does not edit the file.

Each attachment must be 64 MiB or smaller. Images and file attachments share the existing 256 MiB backup limit. A recognized text file larger than 1 MiB is stored as a file attachment instead of a note. File bytes are not compressed, converted, or encrypted. They are stored in this browser and included in a project export. Do not attach secrets you would not want exposed to someone holding the archive. Password-protected notes are separate: only those notes are encrypted, and a file card cannot be locked.

## Password-protected notes

Text, Markdown, and code notes can be password protected from the note's toolbar. The password is not stored. The note's text is encrypted in this browser, and the saved board, ZIP backup, and copied selection keep only that encrypted form. A locked note can still be moved, resized, grouped, linked, and deleted with the normal Delete key. Its words are left out of Ctrl+K, including while it is unlocked. A date search can still find it, labeled Password protected. Unlocking with the password shows the note again. Lock hides it. Remove password protection, while it is unlocked, turns it back into an ordinary note. If the password is forgotten, the note cannot be recovered. A ZIP exported before the note was protected still contains the old text. Importing a protected board does not ask for passwords; the notes start locked.

## Image rotation

Select an image and choose Rotate. A slider sets any angle from −180° to 180°. −15° and +15° step from the current angle, and Reset returns to 0°. The rectangular frame, resize handles, selection outline, and connection handles stay fixed. The picture rotates and scales inside the frame so the corners stay filled, and the extra pixels are clipped. At 0° the picture looks the same as before. Horizontal and vertical flips stay independent of the angle. Existing images start at 0°. The angle is kept across reload, offline use, ZIP export, and copy and paste.

## Experimental features

Project → Experimental features holds five display switches. They start off, and they are remembered in this browser only. They are not part of the board, and a ZIP does not change them. A read-only tab can still turn them on.

- Readable titles when zoomed out: below half size, a note shows its first line in large text. A locked note says Password protected.
- Note facts: a quiet header says whether the note is text, Markdown, code, or a mirror, and a footer counts tasks, words or lines, links, and mirrors. Notes shorter than 112 pixels keep the ordinary look.
- Hidden text count: a note with more text than fits says how many lines are out of view.
- Dates always shown: every note shows when it was last edited. An edit from today is brighter.
- Group summaries: each group says how many items it holds and how many links touch them.

## Image optimization

Project → Image storage has **Optimize new images**. It starts off, including after an upgrade, until you turn it on. The choice is remembered in this browser only. It is not part of the board, and importing a ZIP does not change it.

When it is on, newly pasted, dropped, or selected PNG and JPEG pictures are resized so the long side is at most 2560 pixels and encoded as WebP at quality 82%. The WebP replaces the original only when it is at least 15% smaller and still fits the backup limits. Otherwise the original file is kept. The compression is lossy: photographs usually hold up, while screenshots, diagrams, and small text can look softer. Turn the setting off before adding images that need to stay sharp.

GIF, animated PNG, WebP, and AVIF files are stored unchanged, so an animation is not flattened. An ordinary PNG is still eligible. A savings note disappears after a few seconds, or sooner if it is dismissed. Images already on the board are left alone. External image links are not downloaded or recompressed. Encoding runs in a Web Worker with the browser's own WebP encoder, including while canvas is open offline after the app has been cached. A picture can still be rejected when the stored file would be over 64 MiB or the board would no longer fit in a 256 MiB archive.

## AI access

A local AI app such as Codex can edit the open board through an MCP server that runs on the same computer. It can create, edit, move, resize, link, group, mirror, draw, and delete, and it can move the camera. Edits appear live, and each batch is one undo.

1. In canvas, open Project → AI access and copy the key.
2. Register the server, using the full path to this repository:

   ```sh
   codex mcp add canvas --env CANVAS_KEY=<key> -- bun /path/to/canvas/mcp/server.ts
   ```

3. Turn on AI access. Chrome may ask to let the page reach apps on this device.

It starts off. The server listens only on `127.0.0.1` port 47821, accepts only the canvas page, and both sides must hold the key. The connected app can read note text and view images, and may send them to its AI provider. Password-protected notes are reported only as locked, even while they are open. An edit is refused if the board changed since the app last read it, or if it touches the note being typed in. A read-only tab cannot be edited.

The app does not have to work out coordinates:

- `find` starts with a short outline of the board, then searches by text, by everything linked to a node, by group, by kind, or by area.
- `create_diagram` takes notes and links. canvas sizes each note to its text and places the result in empty space.
- `arrange` lays out existing nodes as a tree, row, column, or grid, lines them up, or places them beside another node.

`transform` runs one function on a note and returns the result, puts it in a new note, or replaces the text. `create_step`, `edit_step` and `freeze_step` in `apply` do the same for live steps, and reads wait until live steps are up to date. `create_script` and `edit_script` create and edit inert script nodes. They never run a script, and there is no AI command to run, stop, or read a script result. A broad board read reports a script title, language, a bounded source snippet, and the input length. Input text is returned only when the read names that script.

`view_image` gives the app a scaled-down copy of an image on the board. An image added as a web link returns only its address. PDFs, other files, voice notes, and drawings are described but not shown.

After an edit, canvas warns about overlaps, cut-off text, and covered group names that the edit caused. It never moves anything to fix them, because an overlap can be intended. When an edit is refused because the board changed, the reply lists what changed. Layout uses [Dagre](https://github.com/dagrejs/dagre), which loads the first time it is needed.

The same tools work in the browser console: `canvas.help()` lists them, then `canvas.find()`, `await canvas.createDiagram({...})`, `await canvas.arrange({...})`, `await canvas.viewImage({...})`, `canvas.apply([...])`, and `canvas.setCamera({...})`. A new feature becomes available to both by adding one entry to `src/automation/commands.ts`. Adding images or files, voice notes, passwords, saved views, and imports are not available to AI yet.

`bun mcp/eval.ts --model <model>` gives a model ten small canvas tasks, with and without `find`, `create_diagram`, and `arrange`, and reports how many it completed. It uses temporary boards in memory, the signed-in Codex account, and that account's quota.

## Install and offline

A current Chromium browser can install canvas from the address bar or the browser menu. Installation is optional. The page at `https://raais.github.io/canvas/` and an installed window use the same editor.

Open canvas online once and let it finish loading. After that, the app shell is stored on the device and canvas can open without a network. Notes and embedded images come from IndexedDB on this origin, not from the service worker. External image links are not downloaded, so those pictures can fail offline. The first visit still needs a network. The browser can still clear or evict site data. An installed app is not a backup, and it does not sync to another browser, profile, or device. Export a `.canvas.zip` archive when you need a copy you can keep.

A newer version shows **Update available**. Later leaves the current version running. Update now reloads only after the open note or relationship edit is finished and the board has been stored. A failed save, a recovery copy, or a tab that does not own unsaved work stays on the current version.

## Known limitations

- Groups cannot contain other groups.
- Physics is a weak tension-only tether. It does not run a force-directed layout, and links inside one group do not move that group. Project → Node physics can turn pulling off. Shift reverses that choice only while one node is dragged.
- Deleting a group frame keeps the notes. Delete contents is the separate action that removes the notes too.
- Undo cannot survive a reload, an import, or a new board.
- There is no cloud backup, account, or multi-project library.
- Dither Atlas is static and grayscale. Renderer v3 is the look for newly enabled Atlas, with the Void Mask on. Renderers v1 and v2 remain available for older projects. The tuning lab is part of the app, but its adjustments are not stored. Very large world coordinates lose some GPU precision. Discrete zoom steps can pop between pixel sizes.
- Topographic Contours is static and uses the Atlas v3 terrain field. Contours v1 fades crowded lines when zoomed far out, so a very low zoom stays sparse. The same large coordinates lose some GPU precision. The contours lab is temporary and is not stored.
- A procedural background loads only while it is selected. Dots, Grid, Cross, and Blank boards do not start WebGL. A new board starts on Atlas v3. An older board keeps its saved background.
- Offline use starts only after a successful online load. The service worker stores the app, not the board. External images are not cached. Installation does not copy the board to another browser.

## Requirements

- [Bun](https://bun.sh) 1.3 or newer
- A current desktop browser. Chromium and Safari on macOS are the primary targets.

## Local development

```sh
bun install
bun run dev
```

Vite serves the app under `/canvas/`, the same path GitHub Pages uses.

```sh
bun run typecheck
bun test
bun run build
```

## Persistence

Notes, image bytes, positions, dimensions, and the viewport are stored in IndexedDB in a database named `raais-canvas-db`. GitHub Pages sites on `raais.github.io` share one origin, so the database name is specific to this app.

Browser storage can be cleared by the browser or by site-data controls. Export a `.canvas.zip` archive if you need a copy you can keep. Do not treat the stored board as a permanent archive by itself.

An image pasted or dropped as a file is stored as the original bytes. An image that arrives only as an `http` or `https` link stays a link. canvas does not download it. That picture can disappear later if the remote host changes or refuses to be displayed. A broken link stays on the board so the URL is not thrown away.

If a save fails, the open board stays on screen and the toolbar reports the failure. canvas does not claim the board was stored.

The application itself is a static site. Opening it requires the page to load. After that, the stored board does not contact an application server.

## Deployment

Production: [https://raais.github.io/canvas/](https://raais.github.io/canvas/)

Pushes to `main` install with `bun ci`, build the Vite app, and deploy `dist` to GitHub Pages with GitHub Actions. The production base path is `/canvas/`.
