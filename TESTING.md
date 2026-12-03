# Manual device testing

Automated tests can't cover real phones, cameras or screen readers. Run these by hand after each milestone, on the deployed GitHub Pages site unless noted.

## Milestone 1: scaffold and deploy path

Devices: an Android phone with current Chrome, an iPhone with iOS 17+ Safari, and one desktop browser.

- [ ] The site loads at `https://<user>.github.io/<repo>/` and the tab title is "Snaps".
- [ ] The status line goes through "Downloading image engine… N%" to "Image engine ready (OpenCV 4.12.0)". Note how long it takes on mobile data.
- [ ] Turn on airplane mode, close the tab, open the site again: it still loads and reaches "Image engine ready".
- [ ] Chrome on Android: "Install app" / "Add to Home screen" is offered. The installed app opens standalone with the blue icon (check the maskable icon isn't cropped badly in the launcher).
- [ ] iOS Safari: Share > Add to Home Screen shows the icon and the name "Snaps"; the home-screen app opens and works offline.
- [ ] Desktop Chrome DevTools > Application: the manifest has no errors, the service worker scope is `/<repo>/`, and Cache Storage contains `assets/opencv-*.js`.
- [ ] Deploy a change and reload twice: the new version is served (auto-update works).

## Milestone 2: design system and shell

- [ ] Light and dark: with the theme toggle on System, switch the phone's dark mode; the app follows. Set Light or Dark; it overrides the OS and survives closing and reopening the app.
- [ ] Theme toggle: TalkBack and VoiceOver read "Theme: System. Switch to Light" and announce "Theme set to …" after a tap.
- [ ] TalkBack (Android Chrome) and VoiceOver (iOS Safari) pass on each view: header, main and navigation landmarks are announced; the nav links read as "Capture, current page" etc.; after tapping a nav item, the reader lands on the view's heading.
- [ ] Keyboard (desktop, or a Bluetooth keyboard on a phone): Tab first reaches "Skip to content"; focus order is skip link, theme toggle, view content, navigation; every focused control shows a visible ring.
- [ ] Switch Access (Android) / Switch Control (iOS): every control can be reached and activated.
- [ ] 200% zoom on desktop and the largest text size on a phone: no clipped or overlapping text, no horizontal scrolling at 320 CSS px wide (reflow).
- [ ] Reduce motion on (Android: Remove animations; iOS: Reduce Motion): theme changes and button hover states switch instantly.
- [ ] Wide window (tablet landscape or desktop ≥ 840px): the navigation rail replaces the bottom bar.
- [ ] Notched phones: the top bar and bottom navigation clear the status bar and home indicator.

## Milestone 3: CV module and worker

The pipeline isn't wired to the camera UI until milestone 4, so these are the device checks to run once capture works. Use remote debugging (Chrome `chrome://inspect`, Safari Web Inspector) to see the worker's `[cv]` console lines.

- [ ] Mid-range Android, Chrome: a 5-frame capture logs `processed 5/5 frames at 2400x1800 in N ms`. N should be about 10 s or less (desktop Chromium: ~3.7 s).
- [ ] The same log line's `peak WASM heap` stays well under 1 GiB (desktop: 128 MiB at 2400px). Repeat 5 captures without reloading: the peak doesn't climb.
- [ ] iPhone, iOS 17 Safari: processing completes, and saved images encode (if `OffscreenCanvas.convertToBlob` is missing, the main-thread fallback must still produce a PNG/JPEG).
- [ ] With the working resolution set to 3000px, the same phone completes without a crash or tab reload (memory pressure).

## Milestone 4: camera and capture flow

On an Android phone (Chrome) and an iPhone (iOS 17+ Safari), using a real glossy print under a ceiling light:

- [ ] First visit: "Start camera" asks for permission; after allowing, later visits start the camera without the button.
- [ ] The rear main (wide) camera opens by default. On phones with several rear lenses, the Lens picker lists them, switching works, and the choice is remembered after a reload. It's locked once a frame is captured.
- [ ] Camera details shows the stream resolution and, after a capture, the capture resolution and method (`takePhoto` on Android Chrome, `video-frame` on iOS). The capture resolution should be the stream's full size or higher.
- [ ] Detection shows ≥ 8 fps in Camera details on a mid-range phone, and the outline follows the print smoothly (dashed while moving, solid when still).
- [ ] Auto-capture: holding straight over the print captures frame 1 after about half a second; the reticle then moves the expected way when tilting toward each marker, and each target captures when reached and held.
- [ ] The glare visibly moves across the print between frames, and the Review result has it removed.
- [ ] Manual: with Auto-capture off, the capture button works at every step; Undo removes the last frame; Finish is available from 3 frames.
- [ ] Processing a 5-frame scan takes about 10 s or less, with the progress bar advancing; the app then opens Review.
- [ ] Text and controls over the camera stay readable over a bright white print and a dark table.
- [ ] TalkBack / VoiceOver: announcements for photo detected, target guidance, each frame captured and processing are spoken without flooding; the capture button reads "Capture frame N of 5".
- [ ] Switch Access / Switch Control and a keyboard can capture, undo, finish and toggle Auto-capture.
- [ ] Leaving the Capture view turns the camera off (the browser's camera indicator goes away).

## Milestone 5: review, gallery and export

- [ ] Review after a real scan: the detected corners sit on the print's edges; drag each with a finger. The magnifier appears above the finger and makes precise placement possible, including at the top edge (the magnifier moves below).
- [ ] With a keyboard (or Bluetooth keyboard on a phone): each corner moves 1px per arrow key and 10px with Shift; TalkBack and VoiceOver read the corner name and position as it moves.
- [ ] Rotate left/right and Enhance contrast update the result within about a second on a mid-range phone.
- [ ] The before/after slider can be dragged, and the glare is visible only on the "Before" side.
- [ ] Refresh the page on Review: the scan comes back with your edits.
- [ ] Save to gallery: the snackbar appears; "View" opens the gallery with the new thumbnail first.
- [ ] Android Chrome and iOS Safari: Share opens the system share sheet with the PNG (try saving to Photos and sending in a messenger). On desktop browsers without file sharing, Share downloads instead.
- [ ] Download PNG and Download JPEG save files that open correctly; the JPEG is noticeably smaller.
- [ ] Delete asks first; Undo in the snackbar brings the scan back. The snackbar doesn't vanish while focused (TalkBack/VoiceOver) and can be dismissed.
- [ ] After the first save, the storage line reports persistent storage on Android Chrome (it may need the site to be installed or bookmarked). On iOS, check the Home Screen note reads clearly.
- [ ] VoiceOver and TalkBack: the gallery grid reads each scan's date and size; the scan dialog traps focus and Escape / the back gesture closes it, returning to the thumbnail.
- [ ] 200% zoom and largest text size on Review and Gallery: nothing overlaps or is cut off; the dialog scrolls if needed.

## Milestone 6: final pass

Performance targets (from the spec) can only be confirmed on a phone. Use a mid-range Android phone (e.g. 2–3 years old, 4–6 GB RAM) with Chrome and remote debugging:

- [ ] Camera details shows Detection ≥ 8 fps while pointing at a print.
- [ ] A 5-frame scan at Standard detail logs `processed 5/5 frames at 2400x… in N ms` with N ≤ ~10 000. Desktop Chromium reference: 2.9–3.7 s.
- [ ] Repeat at High detail (3000 px): it completes without the tab reloading; note the time and peak heap.
- [ ] iPhone (iOS 17+): the same scan completes; note the time.
- [ ] The deployed site loads under `https://<user>.github.io/<repo>/`, shows download progress for the image engine on first load (about 3.5 MiB), then works offline.
- [ ] A full pass of the earlier milestones' screen-reader, switch-access and 200% zoom checks on the final build.

## PhotoScan-style capture rework

On an Android phone and an iPhone, with real glossy prints (one with a ceiling light reflection, one slightly curled, one in an album sleeve):

- [ ] After frame 1, four dots appear on the photo near its corners and stay on it as the phone moves, including when part of the print goes off screen.
- [ ] Moving the phone so the center circle covers a dot and holding still captures a frame within about half a second; the dot disappears. Order doesn't matter.
- [ ] The glare visibly sits on a different part of the print in each dot frame.
- [ ] The dots don't feel too laggy while moving (they settle when you stop). Note the tracking rate shown in Camera details (target ≥ 8 fps on a mid-range phone).
- [ ] The result has no visible glare, no doubled edges ("ghosts") on faces or patterns, and no visible seams where glare was removed. Compare with the same print scanned in Google PhotoScan if available.
- [ ] A slightly curled print comes out without ghosting; note how much curl it tolerates.
- [ ] A nearly blank print (e.g. mostly sky) either tracks or shows the "little detail to follow" message, and the capture button still completes the scan.
- [ ] Processing a 5-frame scan at Standard detail takes about 10 s or less (desktop reference: 3.7–4.0 s).
- [ ] TalkBack / VoiceOver: "Frame 1 captured. Move the phone until the circle covers one of the 4 dots.", "Over the top-left dot. Hold still.", "Frame 3 captured. 2 dots left." and "Photo lost…" are spoken at the right moments.

## Edge finding and image quality

- [ ] Frame 1 is never taken automatically; the instruction says "Photo found…" when the outline is detected and the capture button takes it. With no outline found, the button still works.
- [ ] Open Camera details after a capture and note "Stream" and "Last capture" (resolution and `takePhoto` / `video-frame`), plus the phone and browser. This shows how much of the quality gap comes from video frames.
- [ ] After processing, Review's caption shows the blend size: it should be close to the print's size in the camera's native pixels (larger than before this change).
- [ ] Review's initial corners sit on the print's edges in these cases: white print on a light table, print with glare across an edge, print with rounded corners, print on a cluttered table.
- [ ] Move the phone quickly onto a dot: the app says "That frame was blurry…" and captures again once you hold still. Normal careful captures aren't rejected.
- [ ] Compare the saved PNG with a camera-app photo of the same print at 100% zoom: sharpness, noise and banding in smooth areas (skies, skin).

## Real-scan quality follow-up

- [ ] Rescan the same dark print. In Review, check whether the low-resolution warning appears, and open Debug: note "Capture" (resolution and method) and the lens.
- [ ] Download raw frames and send the ZIP (it holds the five captures and `capture.json`).
- [ ] Compare the new result with PhotoScan's: resolution (caption), highlight brightness (shirt, faces), evenness across the print, haze.
- [ ] Toggle Auto levels off and on: off should look like the previous, duller result; on should be brighter without crushing dark areas.
- [ ] On Android Chrome, Camera details should show `takePhoto` with the camera's full photo size (e.g. 4000×3000), not the video size.

## Corner detection on real captures

- [ ] Scan a small print (filling about a sixth of the screen) on a patterned table such as wood grain: Review's initial corners sit on the print's corners, with no table in the result.
- [ ] Scan a dark print: all five frames are accepted (no "couldn't be aligned").
- [ ] Scan a print with a reflection near one corner in frame 1: the corner is still placed on the print.
- [ ] Scan a white-bordered print: the corners sit on the outer edge of the border, not on the picture inside it.

## Default lens and saving to photos

- [ ] Android with several rear cameras: on first open (or after this update), Camera details shows "Camera 0 (main)" selected, and frame 1 is sharp at 100%.
- [ ] Choosing another lens is remembered across reloads, and choosing Camera 0 again switches back.
- [ ] Android: Save to gallery also downloads a JPEG; it appears in the phone's gallery or Google Photos under Downloads.

## Re-editing and deleting saved scans

- [ ] Save a scan, open it in the gallery, tap Edit: Review shows it with its saved corners and rotation, and the button reads "Save changes".
- [ ] Move a corner, Save changes: the gallery still has one scan, showing the change.
- [ ] With an unsaved scan in Review, Edit on a saved scan asks before discarding it.
- [ ] Delete from the scan dialog asks for confirmation, and Undo in the snackbar brings it back (still editable).


## Mobile UI simplification

- [ ] Phone: the camera fills the screen with no top bar; the instruction, dots and gear are readable over a bright and a dark background.
- [ ] The dots fill as frames are captured; TalkBack/VoiceOver reads "Frame 2 of 5, 1 captured".
- [ ] Gear opens Settings over the camera; Auto-capture, Lens and Detail work there, and the lens is locked during a scan.
- [ ] Review: the bottom bar (Retake, Save) stays on screen without scrolling; holding the photo shows "Original" and releasing returns to the result.
- [ ] Corners, drag a corner, Done: the result updates. Rotate four times returns to the start. Enhance Off/Auto/Strong each change the result.
- [ ] No sideways scrolling on Review, Gallery or the viewer.
- [ ] Gallery: tapping a scan opens it full screen; back closes it; Download uses the format chosen in Settings.
- [ ] Leave a scan in Review unsaved, go to Scan: "Continue unsaved scan" returns to it; the gallery shows the same.

## Saving to the device

- [ ] Review: the main button reads "Add to My Scans"; after tapping it, "Update My Scans". Nothing is saved to the phone's photos or downloads.
- [ ] My Scans: the hint reads "Tap a scan to save, share, edit, or delete"; each scan says "Not saved to device" until saved.
- [ ] Viewer buttons, left to right: Save, Share, Edit, Delete.
- [ ] Android Chrome: Save opens the system save dialog. Note which folder it opens in (should be Pictures) and whether the file name is filled in; tap Save. The scan shows in Google Photos (Library, On this device), and My Scans says "Saved to device".
- [ ] Android: check whether Google Photos backs up that folder by default (Library, the folder, Backup). If not, note it: the copy stays on the phone.
- [ ] Android: the dialog can create a new file (an early Android report said it could only overwrite existing ones). Cancelling leaves "Not saved to device".
- [ ] iPhone: Save opens the share sheet straight away; Save Image puts the scan in Photos. My Scans says "Saved to device".
- [ ] Share opens the share sheet (Google Photos, Messages, email are listed) on both phones.
- [ ] Edit a saved scan and Update My Scans: My Scans has one scan, now "Not saved to device"; Save puts the new version on the phone.
- [ ] Long-press: on Review's photo it shows the original with no system menu; on a My Scans thumbnail it opens the scan; on the viewer's photo nothing pops up (Android and iPhone).
- [ ] Hand the phone to someone who hasn't seen the app: can they get a scan into their Photos without help?

## Camera view fits the screen

- [ ] Galaxy Z Flip7 (installed app, and in the browser): the camera view doesn't scroll; the instruction, dots and gear are at the top, and Undo, the capture button and Finish sit just above Scan / My Scans.
- [ ] Same with the phone's font size set large (Settings, Display, Font size and style).
- [ ] Rotate to landscape and back: still no scrolling, controls visible.
- [ ] My Scans viewer: the Save, Share, Edit and Delete row is fully on screen.
