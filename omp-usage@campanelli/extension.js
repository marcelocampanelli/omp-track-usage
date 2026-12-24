import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Indicator} from './lib/indicator.js';

// Index inside each panel box; -1 appends.
const PANEL_INDEX = {left: -1, center: -1, right: 0};

export default class OmpUsageExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._indicator = new Indicator(this);
        const position = this._settings.get_string('panel-position');
        Main.panel.addToStatusArea(this.uuid, this._indicator, PANEL_INDEX[position], position);
        this._settings.connectObject('changed::panel-position', () => this._moveIndicator(), this);
    }

    disable() {
        this._settings?.disconnectObject(this);
        this._settings = null;
        this._indicator?.destroy();
        this._indicator = null;
    }

    _moveIndicator() {
        const position = this._settings.get_string('panel-position');
        const box = {
            left: Main.panel._leftBox,
            center: Main.panel._centerBox,
            right: Main.panel._rightBox,
        }[position];
        const {container, menu} = this._indicator;
        menu.close();
        container.get_parent()?.remove_child(container);
        box.insert_child_at_index(container, PANEL_INDEX[position]);
    }
}
