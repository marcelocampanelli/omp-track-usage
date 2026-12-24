// Small St actor helpers and focus-key restoration shared by the views.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

export function makeRow(styleClass) {
    return new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        style_class: styleClass,
        x_expand: true,
    });
}

export function makeLabel(text, styleClass) {
    return new St.Label({text, style_class: styleClass, x_expand: true});
}

export function makeWrapLabel(text, styleClass) {
    const label = new St.Label({text, style_class: `${styleClass} omp-wrap`, x_expand: true});
    label.clutter_text.line_wrap = true;
    label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

export function parseTimeValue(value) {
    if (typeof value === 'number' && Number.isFinite(value))
        return value;
    if (typeof value === 'string') {
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

export function clearsText(t, ids) {
    return ids.map(id => {
        const parts = String(id).split(':');
        const rest = parts.slice(1).join(':');
        if (rest === '5h')
            return t('window5h');
        if (rest === '7d')
            return t('window7d');
        if (rest === 'monthly')
            return t('windowMonthly');
        return rest || String(id);
    }).join(', ');
}

export function setFocusKey(actor, key) {
    actor._focusKey = key;
    return actor;
}

// Returns the focus key of the actor currently focused, provided it lives
// inside `root`; otherwise null.
export function captureFocusKey(root) {
    if (!root)
        return null;
    let actor = null;
    try {
        actor = global.stage?.get_key_focus?.() ?? null;
    } catch {
        return null;
    }
    while (actor) {
        if (actor === root)
            return actor._focusKey ?? null;
        try {
            actor = actor.get_parent?.() ?? null;
        } catch {
            return null;
        }
    }
    return null;
}

export function findFocusActor(root, key) {
    if (!root || key === null || key === undefined)
        return null;
    try {
        if (root._focusKey === key)
            return root;
        for (let child = root.get_first_child(); child; child = child.get_next_sibling()) {
            const found = findFocusActor(child, key);
            if (found)
                return found;
        }
    } catch {
        // actor destroyed during traversal
    }
    return null;
}

export function restoreFocusKey(root, key) {
    if (key === null || key === undefined)
        return;
    const actor = findFocusActor(root, key);
    if (!actor)
        return;
    try {
        actor.grab_key_focus();
    } catch {
        // actor is not focusable anymore
    }
}
