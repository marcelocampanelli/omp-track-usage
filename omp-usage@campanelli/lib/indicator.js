// Top-bar indicator composition: owns the services, views and menu actions.

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {createTranslator, resolveLanguage} from './i18n.js';
import {AlertController} from './alertController.js';
import {MenuView} from './menuView.js';
import {Notifier} from './notifier.js';
import {PanelView} from './panelView.js';
import {ResetController} from './resetController.js';
import {UsageService} from './usageService.js';

export const Indicator = GObject.registerClass(
class OmpUsageIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'OMP Usage', false);

        this._extension = extension;
        this._settings = extension.getSettings();
        this._destroyed = false;

        this._ctx = {
            t: null,
            lang: null,
            settings: this._settings,
            iconsDir: extension.dir.get_child('icons'),
        };
        this._updateTranslator();

        this._notifier = new Notifier(this._ctx.t('notifySource'));

        this._panelView = new PanelView(this._ctx);
        this.add_child(this._panelView.actor);

        this._alerts = new AlertController(this._ctx, this._notifier);
        this._reset = new ResetController(this._ctx, {
            notifier: this._notifier,
            closeMenu: () => this._menuView.closeMenu(),
            onBusyChange: busy => this._menuView.setResetBusy(busy),
            onSpent: () => this._usage.refresh({force: true}),
        });
        this._menuView = new MenuView(this._ctx, {
            menu: this.menu,
            onRefresh: () => this._usage.manualRefresh(),
            onPreferences: () => this._extension.openPreferences(),
            onReset: report => this._reset.start(report),
            isResetBusy: () => this._reset.busy,
        });
        this._usage = new UsageService({
            settings: this._settings,
            onChange: () => this._refreshViews(),
            onData: data => this._alerts.process(data),
        });

        this._settings.connectObject('changed::language', () => {
            this._updateTranslator();
            this._refreshViews();
        }, this);
        this.menu.connectObject('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._usage.refreshIfOlderThan(30000);
        }, this);

        this._refreshViews();
        this._usage.start();
    }

    _updateTranslator() {
        const language = this._settings.get_string('language');
        const systemLanguages = GLib.get_language_names();
        this._ctx.t = createTranslator(language, systemLanguages);
        this._ctx.lang = resolveLanguage(language, systemLanguages);
    }

    _refreshViews() {
        if (this._destroyed)
            return;
        const state = {usage: this._usage.state, analytics: null, period: null};
        this.accessible_name = this._panelView.render(state);
        this._menuView.render(state);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        this._usage?.stop();
        this._reset?.stop();
        this._settings.disconnectObject(this);
        this.menu.disconnectObject(this);
        this._menuView?.destroy();
        this._panelView?.destroy();
        if (this._notifier) {
            this._notifier.destroy();
            this._notifier = null;
        }

        super.destroy();
    }
});
