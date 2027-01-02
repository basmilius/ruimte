/* The one message that is not on the port itself: it carries the port the keys of a frame come over. */
export const FRAME_KEYS_METHOD = 'ruimte/keys';

/* A key a person pressed in a frame, or the frame losing the keyboard. */
export type FrameKeyMessage =
    | { readonly type: 'blur' }
    | {
          readonly type: 'keydown' | 'keyup';
          readonly key: string;
          readonly code: string;
          readonly metaKey: boolean;
          readonly ctrlKey: boolean;
          readonly altKey: boolean;
          readonly shiftKey: boolean;
          readonly repeat: boolean;
          readonly altGraph: boolean;
      };

/* A key the window binds, which the frame then keeps from the browser. `keys` holds the `code` or `key` it answers to. */
export interface FrameChord {
    readonly metaKey: boolean;
    readonly ctrlKey: boolean;
    readonly altKey: boolean;
    readonly shiftKey: boolean;
    readonly keys: readonly string[];
}

/*
 * Runs in the visual host page before the page an agent wrote, in the same realm, and hands the keys a
 * person presses there to the window. The page can replace any global or prototype afterwards and must
 * not get hold of the port, so every built-in used on a key is taken here first, and only a trusted
 * event counts. The window takes one port per frame, which this script sends before the page exists.
 */
export const FRAME_KEYS_SCRIPT = String.raw`(function () {
    'use strict';
    if (window.parent === window) { return; }
    var uncurry = Function.prototype.bind.bind(Function.prototype.call);
    function getter(type, name) { return uncurry(Object.getOwnPropertyDescriptor(type.prototype, name).get); }
    var keyOf = getter(KeyboardEvent, 'key'), codeOf = getter(KeyboardEvent, 'code'), repeatOf = getter(KeyboardEvent, 'repeat');
    var metaOf = getter(KeyboardEvent, 'metaKey'), ctrlOf = getter(KeyboardEvent, 'ctrlKey'), altOf = getter(KeyboardEvent, 'altKey'), shiftOf = getter(KeyboardEvent, 'shiftKey');
    var composingOf = getter(KeyboardEvent, 'isComposing'), modifierOf = uncurry(KeyboardEvent.prototype.getModifierState);
    var preventedOf = getter(Event, 'defaultPrevented'), prevent = uncurry(Event.prototype.preventDefault), pathOf = uncurry(Event.prototype.composedPath);
    // Read through a getter the page replaced, a message on the port would hand the page the port as its target.
    var dataOf = getter(MessageEvent, 'data');
    var listen = window.addEventListener.bind(window), unlisten = window.removeEventListener.bind(window);
    var channel = new MessageChannel(), port = channel.port1, post = port.postMessage.bind(port);
    var chords = [], pressed = null, sent = { __proto__: null };

    port.onmessage = function (event) { chords = dataOf(event); };

    function read(type, event) {
        return { type: type, key: keyOf(event), code: codeOf(event), metaKey: metaOf(event), ctrlKey: ctrlOf(event), altKey: altOf(event), shiftKey: shiftOf(event), repeat: repeatOf(event), altGraph: modifierOf(event, 'AltGraph') };
    }

    function isModifier(key) { return key === 'Alt' || key === 'Control' || key === 'Meta' || key === 'Shift'; }

    // The letter a key types goes before its place, as the window matches it, so AZERTY and Dvorak name the right key.
    function nameOf(press) {
        return press.key.length === 1 && /[a-z]/i.test(press.key) ? 'Key' + press.key.toUpperCase() : press.code;
    }

    function isBound(press) {
        var name = nameOf(press);
        for (var i = 0; i < chords.length; i++) {
            var chord = chords[i];
            if (chord.metaKey !== press.metaKey || chord.ctrlKey !== press.ctrlKey || chord.altKey !== press.altKey || chord.shiftKey !== press.shiftKey) { continue; }
            for (var j = 0; j < chord.keys.length; j++) {
                if (chord.keys[j] === name || chord.keys[j] === press.key) { return true; }
            }
        }
        return false;
    }

    // What edits text in a field: Option and AltGr type characters, and these keys copy, undo or move the caret.
    function editsText(press, target) {
        if (!target || !(target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) { return false; }
        if (!press.metaKey && !press.ctrlKey) { return true; }
        if (press.altKey) { return press.altGraph && !press.metaKey && press.key.length === 1; }
        return /^(Key[ACVXYZ]|Arrow\w+|Backspace|Delete|Home|End)$/.test(nameOf(press));
    }

    function onKeyDown(event) {
        if (!event.isTrusted) { return; }
        pressed = null;
        // Added again for every key, so it comes after the listeners of the page and knows what they prevented.
        unlisten('keydown', settle);
        listen('keydown', settle);
        var press = read('keydown', event);
        if (isModifier(press.key)) { post(press); return; }
        if (!composingOf(event)) { pressed = press; }
    }

    function settle(event) {
        var press = pressed;
        pressed = null;
        if (press === null || !event.isTrusted) { return; }
        var bound = isBound(press);
        if (!press.metaKey && !press.ctrlKey && !press.altKey && !(press.shiftKey && bound)) { return; }
        if (preventedOf(event) || editsText(press, pathOf(event)[0])) {
            // Option typed a character for the page, so the window lets go of the Option it saw go down.
            if (press.altKey) { post({ type: 'keyup', key: 'Alt', code: 'AltLeft', metaKey: press.metaKey, ctrlKey: press.ctrlKey, altKey: false, shiftKey: press.shiftKey, repeat: false, altGraph: false }); }
            return;
        }
        if (bound) { prevent(event); }
        sent[press.code] = true;
        post(press);
    }

    function onKeyUp(event) {
        if (!event.isTrusted) { return; }
        var release = read('keyup', event);
        if (!isModifier(release.key) && !sent[release.code]) { return; }
        delete sent[release.code];
        post(release);
    }

    function onBlur(event) {
        if (!event.isTrusted) { return; }
        sent = { __proto__: null };
        post({ type: 'blur' });
    }

    // The host page becomes the agent's page through document.open, which drops every listener of the window.
    var open = document.open.bind(document);
    document.open = function () {
        delete document.open;
        open();
        listen('keydown', onKeyDown, true);
        listen('keyup', onKeyUp, true);
        listen('blur', onBlur);
    };

    window.parent.postMessage({ jsonrpc: '2.0', method: ${JSON.stringify(FRAME_KEYS_METHOD)} }, '*', [channel.port2]);
})();`;
