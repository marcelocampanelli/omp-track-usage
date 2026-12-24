// Top-bar indicator content: subscription limits plus optional token and cost
// indicators, each entry shown with an icon or short text.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import {summarize} from './analytics.js';
import {formatCost, formatTokens} from './format.js';
import {panelEntries, providerName, shortName} from './model.js';
import {providerIconFile} from './providerIcons.js';

const GENERIC_ICON = 'utilities-system-monitor-symbolic';
const PROVIDER_FALLBACK_ICON = 'computer-chip-symbolic';
const METRIC_TOKENS_ICON = 'metric-tokens-symbolic.svg';

export class PanelView {
    constructor(ctx) {
        this._ctx = ctx;
        this._panelItems = [];
        this._fileIcons = new Map();
        this._themedIcons = new Map();
        this._destroyed = false;

        this.actor = new St.BoxLayout({
            style_class: 'omp-panel-box',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._icon = new St.Icon({
            icon_name: GENERIC_ICON,
            style_class: 'system-status-icon',
        });
        this.actor.add_child(this._icon);
        this._panelLabels = new St.BoxLayout({
            style_class: 'omp-panel-labels',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.actor.add_child(this._panelLabels);
    }

    _settingBool(key, fallback) {
        try {
            return this._ctx.settings?.get_boolean(key) ?? fallback;
        } catch {
            return fallback;
        }
    }

    _settingString(key, fallback) {
        try {
            return this._ctx.settings?.get_string(key) ?? fallback;
        } catch {
            return fallback;
        }
    }

    _fileIcon(fileName) {
        let icon = this._fileIcons.get(fileName);
        if (!icon) {
            icon = new Gio.FileIcon({
                file: this._ctx.iconsDir.get_child(fileName),
            });
            this._fileIcons.set(fileName, icon);
        }
        return icon;
    }

    _themedIcon(name) {
        let icon = this._themedIcons.get(name);
        if (!icon) {
            icon = new Gio.ThemedIcon({name});
            this._themedIcons.set(name, icon);
        }
        return icon;
    }

    _subscriptionEntries(data, error) {
        if (!data) {
            if (error)
                return {entries: [], genericIcon: 'dialog-warning-symbolic'};
            return {
                entries: [{
                    text: '…',
                    iconFile: null,
                    iconName: null,
                    showIcon: false,
                    name: null,
                    cls: null,
                    statusIcon: null,
                }],
                genericIcon: GENERIC_ICON,
            };
        }

        const entries = panelEntries(data).map(entry => {
            const pct = entry.fraction === null ? '–' : `${Math.round(entry.fraction * 100)}%`;
            const iconFile = providerIconFile(entry.provider);
            let cls = null;
            let statusIcon = null;
            if (entry.severity === 'critical') {
                cls = 'omp-critical';
                statusIcon = 'dialog-error-symbolic';
            } else if (entry.severity === 'warning') {
                cls = 'omp-warning';
                statusIcon = 'dialog-warning-symbolic';
            }
            return {
                text: iconFile ? pct : `${shortName(entry.provider)} ${pct}`,
                iconFile,
                iconName: iconFile ? null : PROVIDER_FALLBACK_ICON,
                showIcon: true,
                name: `${providerName(entry.provider)} ${pct}`,
                cls,
                statusIcon,
            };
        });
        return {entries, genericIcon: GENERIC_ICON};
    }

    render(state = {}) {
        if (this._destroyed)
            return '';

        const ctx = this._ctx;
        const t = ctx.t ?? (key => key);
        const usage = state.usage ?? {};
        const data = usage.data ?? null;
        const error = usage.error ?? null;
        const analytics = state.analytics ?? null;
        const analyticsEnabled = analytics ? analytics.enabled !== false : true;
        const snapshot = analytics?.snapshot ?? null;
        const compactNumbers = this._settingBool('compact-numbers', true);
        const metricStyle = this._settingString('panel-metric-style', 'icon');
        const showTokens = this._settingBool('show-panel-tokens', false);
        const showCost = this._settingBool('show-panel-cost', false);

        let entries = [];
        let genericIcon = GENERIC_ICON;

        if (this._settingBool('show-subscriptions', true)) {
            const result = this._subscriptionEntries(data, error);
            entries = result.entries;
            genericIcon = result.genericIcon;
        }

        let totals = null;
        if (analyticsEnabled && snapshot && (showTokens || showCost))
            totals = summarize(snapshot, 'all');

        if (analyticsEnabled && showTokens) {
            const tokensText = totals
                ? formatTokens(totals.tokens, compactNumbers, ctx.lang)
                : '…';
            const textStyle = metricStyle === 'text';
            entries.push({
                text: textStyle ? `${tokensText} ${t('tokens')}` : tokensText,
                iconFile: textStyle ? null : METRIC_TOKENS_ICON,
                iconName: null,
                showIcon: !textStyle,
                name: t('panelTokens', {tokens: tokensText}),
                cls: null,
                statusIcon: null,
            });
        }

        if (analyticsEnabled && showCost) {
            const costText = totals ? formatCost(totals, ctx.lang) : '…';
            entries.push({
                text: costText,
                iconFile: null,
                iconName: null,
                showIcon: false,
                name: t('panelCost', {cost: costText}),
                cls: null,
                statusIcon: null,
            });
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
            const statusIcon = new St.Icon({
                style_class: 'omp-status-icon',
                y_align: Clutter.ActorAlign.CENTER,
            });
            box.add_child(icon);
            box.add_child(label);
            box.add_child(statusIcon);
            this._panelLabels.add_child(box);
            this._panelItems.push({box, icon, label, statusIcon});
        }
        entries.forEach((entry, index) => {
            const {box, icon, label, statusIcon} = this._panelItems[index];
            label.text = entry.text;
            if (entry.showIcon) {
                icon.gicon = entry.iconFile
                    ? this._fileIcon(entry.iconFile)
                    : this._themedIcon(entry.iconName ?? PROVIDER_FALLBACK_ICON);
                icon.fallback_icon_name = GENERIC_ICON;
                icon.visible = true;
            } else {
                icon.gicon = null;
                icon.visible = false;
            }
            if (entry.statusIcon) {
                statusIcon.icon_name = entry.statusIcon;
                statusIcon.visible = true;
            } else {
                statusIcon.visible = false;
            }
            box.remove_style_class_name('omp-warning');
            box.remove_style_class_name('omp-critical');
            if (entry.cls)
                box.add_style_class_name(entry.cls);
        });

        this._icon.icon_name = genericIcon;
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
        this._fileIcons.clear();
        this._themedIcons.clear();
        this.actor?.destroy();
        this.actor = null;
    }
}
