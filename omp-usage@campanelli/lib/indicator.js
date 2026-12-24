// Top-bar indicator composition: owns the services, views and menu actions.

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {createTranslator, resolveLanguage} from './i18n.js';
import {AlertController} from './alertController.js';
import {PERIODS} from './analytics.js';
import {AnalyticsService} from './analyticsService.js';
import {MenuView} from './menuView.js';
import {Notifier} from './notifier.js';
import {PanelView} from './panelView.js';
import {ResetController} from './resetController.js';
import {UsageService} from './usageService.js';

const RERENDER_KEYS = [
    'show-subscriptions',
    'show-panel-tokens',
    'show-panel-cost',
    'panel-metric-style',
    'compact-numbers',
    'show-model-breakdown',
    'hidden-providers',
    'hide-account-ids',
    'analytics-enabled',
    'analytics-interval',
];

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
        this._period = this._readPeriod();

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
            onRefresh: () => {
                this._usage.manualRefresh();
                this._analytics.refresh();
            },
            onPreferences: () => this._extension.openPreferences(),
            onReset: report => this._reset.start(report),
            isResetBusy: () => this._reset.busy,
            onPeriod: period => {
                this._period = period;
                this._refreshViews();
            },
        });
        this._usage = new UsageService({
            settings: this._settings,
            onChange: () => this._refreshViews(),
            onData: data => this._alerts.process(data),
        });
        this._analytics = new AnalyticsService({
            settings: this._settings,
            onChange: () => this._refreshViews(),
        });

        this._settings.connectObject('changed::language', () => {
            this._updateTranslator();
            this._refreshViews();
        }, this);
        for (const key of RERENDER_KEYS) {
            this._settings.connectObject(`changed::${key}`, () => {
                this._refreshViews();
            }, this);
        }
        this._settings.connectObject('changed::analytics-period', () => {
            this._period = this._readPeriod();
            this._refreshViews();
        }, this);
        this.menu.connectObject('open-state-changed', (_menu, isOpen) => {
            if (isOpen) {
                this._usage.refreshIfOlderThan(30000);
                this._analytics.refreshIfOlderThan(60000);
            }
        }, this);

        this._refreshViews();
        this._usage.start();
        this._analytics.start();
    }

    _readPeriod() {
        try {
            const period = this._settings.get_string('analytics-period');
            return PERIODS.includes(period) ? period : '7d';
        } catch {
            return '7d';
        }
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
        const state = {
            usage: this._usage.state,
            analytics: this._analytics.state,
            period: this._period,
        };
        this.accessible_name = this._panelView.render(state);
        this._menuView.render(state);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        this._analytics?.stop();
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
        this._analytics = null;

        super.destroy();
    }
});
