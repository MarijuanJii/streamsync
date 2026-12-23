/* StreamSync MAIN-world script, registered by background.js at document_start
 * on music.youtube.com (scripting.registerContentScripts, world: 'MAIN').
 *
 * YouTube Music installs a beforeunload handler that makes Firefox show a
 * "Leave site?" dialog on every hard navigation — including the track-change
 * fallback navigations StreamSync performs. Running in the page's MAIN world
 * at document_start neutralises it before YTM's own bundle executes:
 *   1. a capture-phase guard (registered through the ORIGINAL addEventListener)
 *      stops any already-registered handler via stopImmediatePropagation;
 *   2. window.onbeforeunload is pinned to null and every assignment ignored;
 *   3. EventTarget.prototype.addEventListener drops future 'beforeunload'
 *      registrations aimed at window/document. */

(() => {
  'use strict';

  const origAdd = EventTarget.prototype.addEventListener;

  // Guard FIRST, through the original method: it must survive the patch below.
  // beforeunload is dispatched on window itself, so a guard registered here —
  // before YTM's bundle runs — fires first and stopImmediatePropagation keeps
  // later handlers from setting ev.returnValue (which triggers the dialog).
  try {
    if (typeof origAdd === 'function') {
      origAdd.call(window, 'beforeunload', (ev) => {
        try { ev.stopImmediatePropagation(); } catch { /* ignore */ }
      }, true);
    }
  } catch { /* ignore */ }

  // Pin onbeforeunload to null and swallow every future assignment.
  try {
    Object.defineProperty(window, 'onbeforeunload', {
      configurable: true,
      get() { return null; },
      set() { /* StreamSync: beforeunload handlers are ignored */ },
    });
  } catch { /* ignore */ }

  // Drop future 'beforeunload' registrations on window/document. Other event
  // types and other targets pass through untouched.
  if (typeof origAdd === 'function' && !origAdd.__streamsyncPatched) {
    const patched = function (type, listener, opts) {
      if (type === 'beforeunload' && (this === window || this === document)) return;
      return origAdd.call(this, type, listener, opts);
    };
    patched.__streamsyncPatched = true;
    EventTarget.prototype.addEventListener = patched;
  }
})();
