# Screeps Mobile UX

A userscript that makes the [Screeps](https://screeps.com/) web client easier to use on a phone.

## Features

- Larger, adjustable mobile UI
- Touch-friendly same-tile object picker
- Room-edge navigation
- Touch pan and pinch zoom for world maps
- Long press a room on the new map to show its native room-info tooltip
- Touch resize for Script / Console / Memory
- Mobile navbar and room-control layout fixes
- Switch between the new WebGL map and classic map

## Install

Install this userscript:

**[screeps-mobile.user.js](https://raw.githubusercontent.com/sy-harabi/screeps-mobile-tools/main/screeps-mobile.user.js)**

### Android

Use Firefox with **Violentmonkey** or **Tampermonkey**, open the link above, install, then reload Screeps.

### iPhone / iPad

Use Safari with the **Userscripts** extension:

1. Install Userscripts and enable its Safari extension.
2. Allow it to run on `screeps.com`.
3. Open the userscript link above in Safari and install it.
4. Reload Screeps.

**iOS/iPadOS 15.4+ recommended.** iPad Safari has been tested, including the previous alpha-map pan and pinch zoom. iPhone has not yet been physically verified.

## Usage

Tap the floating **⚙** button to change UI size or switch between the new and classic world maps. The map choice uses Screeps’ native preference and reloads the client. Old userscript URL preferences are no longer enforced.

On the new map, tap to enter a room; hold for 500 ms to inspect its room info without entering. After inspection begins, small finger movements are ignored and sliding farther inspects other rooms instead of panning. The tooltip stays visible after release until the next touch; pinching cancels inspection. To pan, lift your finger and start a new drag.

Most behavior can also be changed in the `CONFIG` block near the top of `screeps-mobile.user.js`.

The December 2026 client uses the new map by default at `#!/map`. Its pan, tap and pinch controls now use the native renderer rather than Angular debug APIs.

## Updates

The repo includes:

- `screeps-mobile.user.js` — full userscript
- `screeps-mobile.meta.js` — update metadata

When releasing a new version, keep `@version` synchronized in both files and `SM_VERSION` in the userscript.

Run the map gesture and routing regression tests with `node --test tests/world-map.test.js`. These simulate the current renderer’s event contract; physical-device testing is still needed for the December 2026 map.

## Diagnostics

If something breaks, **triple-tap the burger/logo** to open the diagnostic dump. On desktop, run:

```js
__smDump()
```

The script is built against the live Screeps web client, so client updates may occasionally break selectors or internal APIs.

## License

MIT — see [LICENSE](LICENSE).
