// Headless harness: opens the OMP Usage menu, optionally selects a tab,
// screenshots the shell, then disables and re-enables the target extension.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const TARGET = 'omp-usage@campanelli';

Gio._promisify(Shell.Screenshot.prototype, 'screenshot', 'screenshot_finish');

function sleep(ms) {
    return new Promise(resolve => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

function findByFocusKey(actor, key) {
    if (!actor)
        return null;
    try {
        if (actor._focusKey === key)
            return actor;
        for (let child = actor.get_first_child(); child; child = child.get_next_sibling()) {
            const found = findByFocusKey(child, key);
            if (found)
                return found;
        }
    } catch {
        // actor destroyed during traversal
    }
    return null;
}

export default class OmpUsageHarnessExtension extends Extension {
    enable() {
        this._enabled = true;
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._timeoutId = 0;
            this._run().catch(e => {
                logError(e, 'omp-usage-harness');
                global.context.terminate();
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        this._enabled = false;
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
    }

    async _waitForIndicator() {
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
            const indicator = Main.panel?.statusArea?.[TARGET] ?? null;
            if (indicator?.menu)
                return indicator;
            await sleep(100);
        }
        return null;
    }

    async _screenshot(path) {
        const file = Gio.File.new_for_path(path);
        const stream = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        try {
            const shooter = new Shell.Screenshot();
            await shooter.screenshot(false, stream);
        } finally {
            stream.close(null);
        }
    }

    async _run() {
        const shotPath = GLib.getenv('HARNESS_SHOT');
        if (!shotPath)
            throw new Error('HARNESS_SHOT is not set');

        const indicator = await this._waitForIndicator();
        if (!indicator)
            throw new Error(`extension ${TARGET} did not appear in the panel`);

        // Give the initial fake-omp fetch and first render time to settle.
        await sleep(1000);

        indicator.menu.open();
        await sleep(500);

        const tab = GLib.getenv('HARNESS_TAB');
        if (tab) {
            const button = findByFocusKey(indicator.menu.actor, `tab:${tab}`);
            if (button) {
                try {
                    button.checked = true;
                } catch {
                    // non-toggle button
                }
                try {
                    button.emit('clicked', button);
                } catch {
                    // ignore
                }
                await sleep(400);
            }
        }

        const period = GLib.getenv('HARNESS_PERIOD');
        if (period) {
            const button = findByFocusKey(indicator.menu.actor, `period:${period}`);
            if (button) {
                try {
                    button.checked = true;
                    button.emit('clicked', button);
                } catch {
                    // ignore
                }
                await sleep(300);
            }
        }

        const expandKey = GLib.getenv('HARNESS_EXPAND');
        if (expandKey) {
            const button = findByFocusKey(indicator.menu.actor, expandKey);
            if (button) {
                try {
                    button.emit('clicked', button);
                } catch {
                    // ignore
                }
                await sleep(300);
            }
        }

        await this._screenshot(shotPath);

        indicator.menu.close();
        await sleep(200);

        const manager = Main.extensionManager;
        await manager._callExtensionDisable(TARGET);
        await sleep(200);
        await manager._callExtensionEnable(TARGET);
        await sleep(500);
        // Leave the extension disabled so no fetch survives shell termination.
        await manager._callExtensionDisable(TARGET);
        await sleep(400);

        global.context.terminate();
    }
}
