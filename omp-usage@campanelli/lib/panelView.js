// Top-bar indicator content: one entry per provider with icon or short name.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import {panelEntries, providerName, shortName} from './model.js';
import {providerIconFile} from './providerIcons.js';

export class PanelView {
    constructor(ctx) {
        this._ctx = ctx;
        this._panelItems = [];
        this._destroyed = false;

        this.actor = new St.BoxLayout({
            style_class: 'omp-panel-box',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._icon = new St.Icon({
            icon_name: 'utilities-system-monitor-symbolic',
            style_class: 'system-status-icon',
        });
        this.actor.add_child(this._icon);
        this._panelLabels = new St.BoxLayout({
            style_class: 'omp-panel-labels',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.actor.add_child(this._panelLabels);
    }

    render(state = {}) {
        if (this._destroyed)
            return '';

        const usage = state.usage ?? {};
        const data = usage.data ?? null;
        const error = usage.error ?? null;

        const entries = [];
        if (!data) {
            this._icon.icon_name = error
                ? 'dialog-warning-symbolic'
                : 'utilities-system-monitor-symbolic';
            if (!error)
                entries.push({text: '…', iconFile: null, name: null, cls: null});
        } else {
            this._icon.icon_name = 'utilities-system-monitor-symbolic';
            for (const entry of panelEntries(data)) {
                const pct = entry.fraction === null ? '–' : `${Math.round(entry.fraction * 100)}%`;
                const cls = entry.severity === 'critical'
                    ? 'omp-critical'
                    : entry.severity === 'warning' ? 'omp-warning' : null;
                const iconFile = providerIconFile(entry.provider);
                entries.push({
                    text: iconFile ? pct : `${shortName(entry.provider)} ${pct}`,
                    iconFile,
                    name: `${providerName(entry.provider)} ${pct}`,
                    cls,
                });
            }
        }

        while (this._panelItems.length > entries.length)
            this._panelItems.pop().box.destroy();
        while (this._panelItems.length < entries.length) {
            const box = new St.BoxLayout({
                style_class: 'omp-panel-item',
                y_align: Clutter.ActorAlign.CENTER,
            });
            const icon = new St.Icon({
                style_class: 'omp-panel-provider-icon',
                y_align: Clutter.ActorAlign.CENTER,
            });
            const label = new St.Label({
                style_class: 'omp-panel-label',
                y_align: Clutter.ActorAlign.CENTER,
            });
            box.add_child(icon);
            box.add_child(label);
            this._panelLabels.add_child(box);
            this._panelItems.push({box, icon, label});
        }
        entries.forEach((entry, index) => {
            const {box, icon, label} = this._panelItems[index];
            label.text = entry.text;
            icon.gicon = entry.iconFile
                ? new Gio.FileIcon({
                    file: this._ctx.iconsDir.get_child(entry.iconFile),
                })
                : new Gio.ThemedIcon({name: 'computer-chip-symbolic'});
            icon.fallback_icon_name = 'utilities-system-monitor-symbolic';
            icon.visible = entry.name !== null;
            box.remove_style_class_name('omp-warning');
            box.remove_style_class_name('omp-critical');
            if (entry.cls)
                box.add_style_class_name(entry.cls);
        });
        const names = entries.map(entry => entry.name).filter(name => name !== null);
        this._icon.visible = names.length === 0;
        this._panelLabels.visible = entries.length > 0;
        return ['OMP Usage', ...names].join(', ');
    }

    tick() {
        // The panel has no time-dependent labels.
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._panelItems = [];
        this.actor?.destroy();
        this.actor = null;
    }
}
