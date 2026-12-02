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
