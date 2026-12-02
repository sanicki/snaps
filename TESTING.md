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
