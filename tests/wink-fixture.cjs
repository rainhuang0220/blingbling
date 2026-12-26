// Synthetic buttons for tracker-only tests. The browser tests separately
// exercise the real elementFromPoint boundary, text and translation nodes.
// Geometry is in the same units as Tracker.projected. The legacy fixtures
// use a wide question strip to include the entire scripted reading trace.
'use strict'
function cards(count = 4, settings = {}) {
  function hitTest(x, y) {
    if (!Number.isFinite(x + y) || Math.abs(x) > 1.25 || Math.abs(y) > 5 / 3) return -1
    if (count === 2) {
      if (y <= (settings.promptBottom ?? 0.46)) return -1
    } else {
      if (Math.abs(y) <= (settings.promptY ?? 0.54)) return -1
      if (count === 3 && y > 0) return 2
    }
    if (Math.abs(x) < 0.125) return -1
    return Number(x > 0) + 2 * Number(count > 2 && y > 0)
  }
  return { ...settings, hitTest, bounds: [1.25, 5 / 3] }
}

module.exports = { cards }
