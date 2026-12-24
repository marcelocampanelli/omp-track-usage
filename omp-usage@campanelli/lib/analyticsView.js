// Analytics segment: token breakdown, cache savings and provider/model costs.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {summarize} from './analytics.js';
import {formatCost, formatTokens, formatUsd} from './format.js';
import {formatDate, formatDuration, providerName} from './model.js';
import {providerIconFile} from './providerIcons.js';
import {
    captureFocusKey,
    makeLabel,
    makeRow,
    restoreFocusKey,
    setFocusKey,
} from './widgets.js';

const PERIOD_LONG_KEYS = {
    '24h': 'period24hLong',
    '7d': 'period7dLong',
    '30d': 'period30dLong',
    'all': 'periodAllLong',
};

function wrapTextLabel(text, styleClass) {
    const label = new St.Label({
        text,
        style_class: styleClass,
        x_expand: true,
    });
    label.clutter_text.line_wrap = true;
    label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

function ellipsizedLabel(text, styleClass) {
    const label = new St.Label({
        text,
        style_class: styleClass,
        x_expand: true,
    });
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    label.clutter_text.single_line_mode = true;
    return label;
}

function errorMessage(t, error) {
    switch (error?.code) {
    case 'stats-unsupported':
        return t('errorStatsUnsupported');
    case 'stats-missing':
        return t('errorStatsMissing');
    default:
        return t('errorStats');
    }
}

function makeMetric(value, label, expand) {
    const box = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        style_class: 'omp-kpi',
    });
    if (expand)
        box.x_expand = true;
    box.add_child(makeLabel(value, 'omp-kpi-value'));
    box.add_child(wrapTextLabel(label, 'omp-kpi-label'));
    return box;
}

function periodCaption(t, snapshot, period, lang, now) {
    let text = t(PERIOD_LONG_KEYS[period] ?? PERIOD_LONG_KEYS['7d']);
    const first = snapshot?.first;
    if (period === 'all' && typeof first === 'number' && Number.isFinite(first)) {
        text += ` · ${t('sinceDate', {date: formatDate(first, now, lang)})}`;
    }
    return makeLabel(text, 'omp-dim');
}

export class AnalyticsView {
    constructor(ctx) {
        this._ctx = ctx;
        this._destroyed = false;
        this._state = {};
        this._timeUpdaters = [];
        this._icons = new Map();
        this._collapsed = new Set();

        this.actor = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this.actor.set_style('spacing: 10px;');
    }

    render(state = {}) {
        if (this._destroyed)
            return;
        this._state = state;
        const t = this._ctx.t;
        const lang = this._ctx.lang;
        const focusKey = captureFocusKey(this.actor);
        this._timeUpdaters = [];
        this.actor.destroy_all_children();

        const analytics = state.analytics ?? {};
        const snapshot = analytics.snapshot ?? null;
        const period = state.period ?? '7d';
        const now = Date.now();

        if (!snapshot) {
            if (analytics.error)
                this.actor.add_child(this._errorBanner(t, analytics.error));
            else
                this.actor.add_child(makeLabel(t('loading'), 'omp-dim'));
            restoreFocusKey(this.actor, focusKey);
            return;
        }

        if (analytics.stale)
            this.actor.add_child(this._staleBanner(t, analytics.snapshotAt ?? 0));

        this.actor.add_child(periodCaption(t, snapshot, period, lang, now));

        const summary = summarize(snapshot, period);
        if (summary.tokens === 0 && summary.requests === 0) {
            this.actor.add_child(wrapTextLabel(t('analyticsEmpty'), 'omp-empty omp-dim'));
            restoreFocusKey(this.actor, focusKey);
            return;
        }

        const compact = this._boolSetting('compact-numbers', true);
        const showModels = this._boolSetting('show-model-breakdown', true);

        const detailRow = makeRow('omp-kpis');
        detailRow.add_child(makeMetric(
            formatTokens(summary.input, compact, lang), t('inputTokens'), true));
        detailRow.add_child(makeMetric(
            formatTokens(summary.output, compact, lang), t('outputTokens'), true));
        this.actor.add_child(detailRow);

        const cacheRow = makeRow('omp-kpis');
        cacheRow.add_child(makeMetric(
            formatTokens(summary.cacheRead, compact, lang), t('cacheRead'), true));
        cacheRow.add_child(makeMetric(
            formatTokens(summary.cacheWrite, compact, lang), t('cacheWrite'), true));
        this.actor.add_child(cacheRow);

        const savingsRow = makeRow('omp-list-row');
        savingsRow.add_child(makeLabel(t('cacheSavings'), 'omp-dim'));
        const savingsLabel = makeLabel(
            summary.savings === null ? '—' : formatUsd(summary.savings, lang),
            'omp-num');
        savingsLabel.x_expand = false;
        savingsLabel.x_align = Clutter.ActorAlign.END;
        savingsRow.add_child(savingsLabel);
        this.actor.add_child(savingsRow);

        this.actor.add_child(makeLabel(t('byProvider'), 'omp-subhead'));
        this._buildProviderList(summary, showModels, compact, t, lang);

        if (summary.unpricedRequests > 0)
            this.actor.add_child(this._noteRow(t, summary.unpricedRequests));

        this.actor.add_child(wrapTextLabel(t('costNotBilled'), 'omp-dim'));

        restoreFocusKey(this.actor, focusKey);
    }

    tick(nowMs) {
        for (const updater of this._timeUpdaters) {
            try {
                updater(nowMs);
            } catch {
                // actor was destroyed during a rebuild
            }
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._timeUpdaters = [];
        this._icons = new Map();
        this._collapsed = new Set();
        this.actor?.destroy();
        this.actor = null;
    }

    _boolSetting(key, fallback) {
        try {
            return this._ctx.settings.get_boolean(key);
        } catch {
            return fallback;
        }
    }

    _hiddenProviders() {
        try {
            return new Set(this._ctx.settings.get_strv('hidden-providers') ?? []);
        } catch {
            return new Set();
        }
    }

    _providerIcon(provider) {
        const file = providerIconFile(provider);
        const dir = this._ctx.iconsDir;
        if (!file || !dir)
            return null;
        if (!this._icons.has(file)) {
            try {
                this._icons.set(file, new Gio.FileIcon({file: dir.get_child(file)}));
            } catch {
                return null;
            }
        }
        return new St.Icon({
            gicon: this._icons.get(file),
            icon_size: 14,
            style_class: 'omp-panel-provider-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
    }

    _errorBanner(t, error) {
        const row = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'omp-banner',
            x_expand: true,
        });
        row.add_child(new St.Icon({
            icon_name: 'dialog-error-symbolic',
            style_class: 'omp-status-icon omp-text-critical',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        row.add_child(wrapTextLabel(errorMessage(t, error), 'omp-text-critical'));
        return row;
    }

    _staleBanner(t, snapshotAt) {
        const row = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'omp-banner',
            x_expand: true,
        });
        row.add_child(new St.Icon({
            icon_name: 'dialog-warning-symbolic',
            style_class: 'omp-status-icon omp-text-warning',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const label = wrapTextLabel('', 'omp-text-warning');
        row.add_child(label);
        this._timeUpdaters.push(nowMs => {
            const age = formatDuration(Math.max(0, nowMs - snapshotAt));
            label.text = t('analyticsStale', {age});
        });
        return row;
    }

    _noteRow(t, count) {
        const row = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'omp-row',
            x_expand: true,
        });
        row.add_child(new St.Icon({
            icon_name: 'dialog-information-symbolic',
            style_class: 'omp-status-icon omp-text-warning',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        row.add_child(wrapTextLabel(
            t('unpricedNote', {n: count}), 'omp-dim'));
        return row;
    }

    _buildProviderList(summary, showModels, compact, t, lang) {
        const hidden = this._hiddenProviders();
        const hiddenEntries = [];
        let hiddenTokens = 0;

        for (const provider of summary.providers) {
            if (hidden.has(provider.provider)) {
                hiddenEntries.push(provider);
                hiddenTokens += provider.tokens;
                continue;
            }
            this.actor.add_child(
                this._buildProviderRow(provider, showModels, compact, t, lang));

            if (!showModels || provider.models.length === 0)
                continue;
            if (this._collapsed.has(provider.provider))
                continue;

            const modelBox = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                style_class: 'omp-details',
                x_expand: true,
            });
            modelBox.set_style('margin-left: 20px;');
            for (const model of provider.models)
                modelBox.add_child(this._buildModelRow(model, compact, t, lang));
            this.actor.add_child(modelBox);
        }

        if (hiddenEntries.length > 0) {
            this.actor.add_child(makeLabel(t('hiddenProviders', {
                n: hiddenEntries.length,
                tokens: formatTokens(hiddenTokens, compact, lang),
            }), 'omp-dim'));
        }
    }

    _buildProviderRow(provider, showModels, compact, t, lang) {
        const row = makeRow('omp-list-row');
        const expanded = !this._collapsed.has(provider.provider);

        if (showModels && provider.models.length > 0) {
            const expander = new St.Button({
                label: expanded ? '▾' : '▸',
                style_class: 'omp-expander',
                toggle_mode: false,
                can_focus: true,
                reactive: true,
                accessible_name: providerName(provider.provider),
            });
            setFocusKey(expander, `analytics:provider:${provider.provider}`);
            expander.connect('clicked', () => this._toggleProvider(provider.provider));
            row.add_child(expander);
        }

        const icon = this._providerIcon(provider.provider);
        if (icon)
            row.add_child(icon);
        row.add_child(ellipsizedLabel(providerName(provider.provider), 'omp-limit-name'));

        const tokensLabel = makeLabel(
            formatTokens(provider.tokens, compact, lang), 'omp-num');
        tokensLabel.x_expand = false;
        tokensLabel.x_align = Clutter.ActorAlign.END;
        row.add_child(tokensLabel);

        const costLabel = makeLabel(formatCost(provider, lang), 'omp-num');
        costLabel.x_expand = false;
        costLabel.x_align = Clutter.ActorAlign.END;
        row.add_child(costLabel);
        return row;
    }

    _buildModelRow(model, compact, t, lang) {
        const row = makeRow('omp-list-row');
        const name = model.model === '' ? t('otherModels') : model.model;
        row.add_child(ellipsizedLabel(name, 'omp-dim'));

        const tokensLabel = makeLabel(
            formatTokens(model.tokens, compact, lang), 'omp-num omp-dim');
        tokensLabel.x_expand = false;
        tokensLabel.x_align = Clutter.ActorAlign.END;
        row.add_child(tokensLabel);

        const costLabel = makeLabel(formatCost(model, lang), 'omp-num');
        costLabel.x_expand = false;
        costLabel.x_align = Clutter.ActorAlign.END;
        row.add_child(costLabel);
        return row;
    }

    _toggleProvider(provider) {
        if (this._collapsed.has(provider))
            this._collapsed.delete(provider);
        else
            this._collapsed.add(provider);
        this.render(this._state);
    }
}
