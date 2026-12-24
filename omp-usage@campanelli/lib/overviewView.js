// Overview segment: KPIs, token chart and per-provider share summary.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {chartSeries, summarize} from './analytics.js';
import {formatCost, formatPercent, formatTokens} from './format.js';
import {formatDate, formatDuration, providerName} from './model.js';
import {providerIconFile} from './providerIcons.js';
import {
    captureFocusKey,
    makeLabel,
    makeRow,
    restoreFocusKey,
} from './widgets.js';

const PERIOD_LONG_KEYS = {
    '24h': 'period24hLong',
    '7d': 'period7dLong',
    '30d': 'period30dLong',
    'all': 'periodAllLong',
};
const TRACK_WIDTH = 96;
const CHART_HEIGHT = 46;
const CHART_MAX_BARS = 30;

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

function makeKpi(value, label, expand) {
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

export class OverviewView {
    constructor(ctx) {
        this._ctx = ctx;
        this._destroyed = false;
        this._state = {};
        this._timeUpdaters = [];
        this._icons = new Map();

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

        const firstRow = makeRow('omp-kpis');
        firstRow.add_child(makeKpi(
            formatTokens(summary.tokens, compact, lang), t('tokens'), true));
        firstRow.add_child(makeKpi(
            formatCost(summary, lang), t('costEstimate'), false));
        this.actor.add_child(firstRow);

        const secondRow = makeRow('omp-kpis');
        secondRow.add_child(makeKpi(
            formatPercent(summary.cacheRate, lang), t('cacheRate'), true));
        secondRow.add_child(makeKpi(
            formatTokens(summary.requests, compact, lang), t('requests'), false));
        this.actor.add_child(secondRow);

        const chart = this._buildChart(snapshot, period, compact, t, lang);
        if (chart)
            this.actor.add_child(chart);

        this._buildProviderSummary(summary, compact, t, lang);

        if (summary.unpricedRequests > 0)
            this.actor.add_child(this._noteRow(t, summary.unpricedRequests));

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

    _buildChart(snapshot, period, compact, t, lang) {
        const series = chartSeries(snapshot, period).slice(-CHART_MAX_BARS);
        const peak = series.reduce((max, point) => Math.max(max, point.tokens), 0);
        if (series.length === 0 || peak <= 0)
            return null;

        const chart = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'omp-chart',
            x_expand: true,
        });
        chart.accessible_name = t('chartLabel', {
            peak: formatTokens(peak, compact, lang),
        });

        for (const point of series) {
            const slot = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                x_expand: true,
                y_expand: true,
            });
            if (point.tokens > 0) {
                const bar = new St.Widget({
                    style_class: 'omp-chart-bar',
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.END,
                });
                const height = Math.max(2, Math.round(point.tokens / peak * CHART_HEIGHT));
                bar.set_style(`width: 8px; height: ${height}px;`);
                slot.add_child(bar);
            }
            chart.add_child(slot);
        }
        return chart;
    }

    _buildProviderSummary(summary, compact, t, lang) {
        const hidden = this._hiddenProviders();
        const hiddenEntries = [];
        let hiddenTokens = 0;

        for (const provider of summary.providers) {
            if (hidden.has(provider.provider)) {
                hiddenEntries.push(provider);
                hiddenTokens += provider.tokens;
                continue;
            }
            const row = makeRow('omp-list-row');
            const icon = this._providerIcon(provider.provider);
            if (icon)
                row.add_child(icon);
            row.add_child(makeLabel(providerName(provider.provider), 'omp-limit-name'));

            const track = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                style_class: 'omp-share-track',
                y_align: Clutter.ActorAlign.CENTER,
            });
            track.set_style(`width: ${TRACK_WIDTH}px;`);
            if (provider.share > 0) {
                const fill = new St.Widget({style_class: 'omp-share-fill'});
                const width = Math.max(2, Math.round(provider.share * TRACK_WIDTH));
                fill.set_style(`width: ${Math.min(TRACK_WIDTH, width)}px;`);
                track.add_child(fill);
            }
            row.add_child(track);

            const tokensLabel = makeLabel(
                formatTokens(provider.tokens, compact, lang), 'omp-num');
            tokensLabel.x_expand = false;
            tokensLabel.x_align = Clutter.ActorAlign.END;
            row.add_child(tokensLabel);
            this.actor.add_child(row);
        }

        if (hiddenEntries.length > 0) {
            this.actor.add_child(makeLabel(t('hiddenProviders', {
                n: hiddenEntries.length,
                tokens: formatTokens(hiddenTokens, compact, lang),
            }), 'omp-dim'));
        }
    }
}
