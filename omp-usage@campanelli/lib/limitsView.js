// Subscription limits content: providers, accounts, limits, saved resets and
// account lists without usage data.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {windowLabel} from './i18n.js';
import {
    accountName,
    activeCredits,
    canRedeem,
    formatAmount,
    formatDate,
    formatDuration,
    providerName,
    severity,
    usedFraction,
} from './model.js';
import {
    captureFocusKey,
    clearsText,
    makeLabel,
    makeRow,
    makeWrapLabel,
    parseTimeValue,
    restoreFocusKey,
    setFocusKey,
} from './widgets.js';

const COMPACT_BAR_WIDTH = 64;
const EXPIRY_HIGHLIGHT_MS = 24 * 3600000;

export class LimitsView {
    constructor(ctx, {onReset = () => {}, isResetBusy = () => false} = {}) {
        this._ctx = ctx;
        this._onReset = onReset;
        this._isResetBusy = isResetBusy;
        this._timeUpdaters = [];
        this._resetButtons = [];
        this._expanded = new Set();
        this._expandedSections = new Set();
        this._lastState = null;
        this._destroyed = false;

        this.actor = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this.actor.set_style('spacing: 10px;');
        this.actor.visible = false;
    }

    render(state = {}) {
        if (this._destroyed)
            return;
        this._lastState = state;

        const focusKey = captureFocusKey(this.actor);
        this._timeUpdaters = [];
        this._resetButtons = [];
        this.actor.destroy_all_children();

        const data = state?.usage?.data ?? null;
        if (!data) {
            this.actor.visible = false;
            return;
        }

        this.actor.visible = true;
        const now = Date.now();
        this._buildDataSections(data, now);
        this.tick(now);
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

    setResetBusy(busy) {
        for (const button of this._resetButtons) {
            try {
                button.sensitive = !busy;
            } catch {
                // actor already destroyed
            }
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._timeUpdaters = [];
        this._resetButtons = [];
        this._lastState = null;
        this.actor?.destroy();
        this.actor = null;
    }

    _hiddenIds() {
        return this._ctx.settings?.get_boolean('hide-account-ids') ?? false;
    }

    _accountText(obj, fallbackIndex = '?') {
        const t = this._ctx.t;
        const credentialId = obj?.credentialId;
        return accountName(obj, {
            hidden: this._hiddenIds(),
            fallback: t('accountN', {n: credentialId ?? fallbackIndex}),
        });
    }

    _toggle(key, set) {
        if (set.has(key))
            set.delete(key);
        else
            set.add(key);
        this.render(this._lastState ?? {});
    }

    _severityBox(level, text, extraClass = 'omp-limit-usage') {
        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'omp-limit-status',
            x_expand: false,
        });
        if (level === 'warning' || level === 'critical') {
            const iconName = level === 'warning'
                ? 'dialog-warning-symbolic'
                : 'dialog-error-symbolic';
            box.add_child(new St.Icon({
                icon_name: iconName,
                style_class: `omp-status-icon omp-text-${level}`,
            }));
        }
        const cls = level === 'unknown'
            ? `${extraClass} omp-dim`
            : `${extraClass} omp-text-${level}`;
        const label = makeLabel(text, cls);
        label.x_expand = true;
        label.x_align = Clutter.ActorAlign.END;
        box.add_child(label);
        return box;
    }

    _buildDataSections(data, now) {
        const t = this._ctx.t;
        const reports = data.reports ?? [];

        const groups = new Map();
        for (const report of reports) {
            const list = groups.get(report.provider) ?? [];
            list.push(report);
            groups.set(report.provider, list);
        }

        for (const [provider, providerReports] of groups) {
            const providerBox = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                style_class: 'omp-provider',
            });
            providerBox.add_child(makeLabel(providerName(provider), 'omp-provider-name'));
            let index = 0;
            for (const report of providerReports)
                providerBox.add_child(this._buildReport(report, index++, now));
            this.actor.add_child(providerBox);
        }

        const without = data.accountsWithoutUsage ?? [];
        const disabled = data.disabledCredentials ?? [];
        const rejected = data.orgPolicyRejectedAccounts ?? [];

        const capacityEntries = [];
        for (const [provider, entries] of Object.entries(data.capacity ?? {})) {
            if (Array.isArray(entries) && entries.length > 0)
                capacityEntries.push([provider, entries]);
        }

        if (reports.length === 0 && without.length === 0 && disabled.length === 0 &&
            rejected.length === 0 && capacityEntries.length === 0) {
            this.actor.add_child(makeWrapLabel(t('noAccounts'), 'omp-empty'));
            return;
        }

        if (capacityEntries.length > 0) {
            const {wrapper, details} = this._buildSection('capacity', t('capacity'));
            for (const [provider, entries] of capacityEntries) {
                details.add_child(makeLabel(providerName(provider), 'omp-limit-name'));
                for (const entry of entries)
                    details.add_child(makeLabel(this._capacityText(entry), 'omp-dim'));
            }
            this.actor.add_child(wrapper);
        }

        if (without.length > 0) {
            const {wrapper, details} = this._buildSection('without', t('withoutUsage'));
            for (const account of without) {
                let text = `${providerName(account.provider)} · ${this._accountText(account)}`;
                if (account.usageAuthRejected !== undefined)
                    text += ` · ${t('usageAuthRejected', {reason: account.usageAuthRejected})}`;
                details.add_child(makeWrapLabel(text, 'omp-dim'));
            }
            this.actor.add_child(wrapper);
        }

        if (disabled.length > 0) {
            const {wrapper, details} = this._buildSection('disabled', t('disabledCredentials'));
            for (const account of disabled) {
                const text = `${providerName(account.provider)} · ${this._accountText(account)}`;
                details.add_child(makeWrapLabel(text, 'omp-dim'));
            }
            this.actor.add_child(wrapper);
        }

        if (rejected.length > 0) {
            const {wrapper, details} = this._buildSection('rejected', t('orgPolicyRejected'));
            for (const account of rejected) {
                const text = `${providerName(account.provider)} · ${this._accountText(account)}`;
                details.add_child(makeWrapLabel(text, 'omp-dim'));
            }
            this.actor.add_child(wrapper);
        }
    }

    _buildSection(key, title) {
        const t = this._ctx.t;
        const sectionKey = `section:${key}`;
        const open = this._expandedSections.has(sectionKey);

        const wrapper = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'omp-provider',
        });

        const button = new St.Button({
            style_class: 'omp-expander',
            reactive: true,
            can_focus: true,
        });
        const row = makeRow('omp-row');
        row.add_child(this._arrow(open));
        row.add_child(makeLabel(title, 'omp-subhead'));
        button.add_child(row);
        setFocusKey(button, sectionKey);
        button.accessible_name = `${title} — ${open ? t('hideDetails') : t('showDetails')}`;
        button.connect('clicked', () => this._toggle(sectionKey, this._expandedSections));

        const details = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'omp-details',
            visible: open,
        });

        wrapper.add_child(button);
        wrapper.add_child(details);
        return {wrapper, details};
    }

    _arrow(open) {
        const arrow = makeLabel(open ? '▾' : '▸', 'omp-dim');
        arrow.x_expand = false;
        return arrow;
    }

    _capacityText(entry) {
        const t = this._ctx.t;
        let windowLabelText = entry.window ?? '';
        if (windowLabelText === 'Monthly' || windowLabelText === 'monthly')
            windowLabelText = t('windowMonthly');
        if (entry.meter)
            windowLabelText += ` (${entry.meter})`;
        const accounts = entry.accounts ?? 0;
        return t('capacityLine', {
            window: windowLabelText,
            used: Number(entry.usedAccounts ?? 0).toFixed(2),
            accounts,
            accountWord: accounts === 1 ? t('accountSingular') : t('accountPlural'),
            left: Number(entry.remainingAccounts ?? 0).toFixed(2),
        });
    }

    _buildReport(report, index, now) {
        const t = this._ctx.t;
        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'omp-account',
        });

        const metadata = report.metadata ?? {};
        const accountKey = `${report.provider}|${metadata.credentialId ?? index}`;
        const expanded = this._expanded.has(accountKey);
        const accountText = this._accountText(metadata, index + 1);
        const plan = metadata.subscriptionPlan ?? metadata.planType ?? null;
        const hidden = this._hiddenIds();

        const header = new St.Button({
            style_class: 'omp-expander',
            reactive: true,
            can_focus: true,
        });
        const headerRow = makeRow('omp-row');
        headerRow.add_child(this._arrow(expanded));
        const nameLabel = makeLabel(accountText, 'omp-account-name');
        nameLabel.x_expand = true;
        nameLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        headerRow.add_child(nameLabel);
        if (plan) {
            const planLabel = makeLabel(String(plan), 'omp-dim');
            planLabel.x_expand = false;
            planLabel.x_align = Clutter.ActorAlign.END;
            headerRow.add_child(planLabel);
        }
        header.add_child(headerRow);
        setFocusKey(header, `account:${accountKey}`);
        header.accessible_name = `${accountText} — ${expanded ? t('hideDetails') : t('showDetails')}`;
        header.connect('clicked', () => this._toggle(accountKey, this._expanded));
        box.add_child(header);

        const limits = report.limits ?? [];
        for (const limit of limits)
            box.add_child(this._buildCompactLimit(limit));

        if (expanded)
            box.add_child(this._buildDetails(report, limits, now, hidden));
        else
            this._buildResetSummary(box, report, now);

        return box;
    }

    _buildCompactLimit(limit) {
        const t = this._ctx.t;
        const row = makeRow('omp-row');
        const nameLabel = makeLabel(windowLabel(t, limit), 'omp-limit-name');
        nameLabel.x_expand = true;
        nameLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        row.add_child(nameLabel);

        const fraction = usedFraction(limit.amount);
        const used = fraction === null ? null : Math.round(fraction * 100);
        const level = severity(limit);

        const track = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'omp-bar-track',
            x_expand: false,
        });
        track.set_style(`width: ${COMPACT_BAR_WIDTH}px; margin: 0;`);
        const width = fraction === null || fraction <= 0
            ? 0
            : Math.max(2, Math.min(COMPACT_BAR_WIDTH, Math.round(fraction * COMPACT_BAR_WIDTH)));
        if (width > 0) {
            const fill = new St.Widget({style_class: `omp-bar-fill omp-fill-${level}`});
            fill.set_style(`width: ${width}px;`);
            track.add_child(fill);
        }
        row.add_child(track);

        row.add_child(this._severityBox(level, used === null ? '–' : `${used}%`));

        const resetsAt = parseTimeValue(limit.window?.resetsAt);
        if (resetsAt !== null) {
            const resetLabel = makeLabel('', 'omp-dim omp-limit-reset');
            resetLabel.x_expand = false;
            resetLabel.x_align = Clutter.ActorAlign.END;
            resetLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            row.add_child(resetLabel);
            this._timeUpdaters.push(nowMs => {
                if (resetsAt <= nowMs)
                    resetLabel.text = t('resetting');
                else
                    resetLabel.text = formatDuration(resetsAt - nowMs);
            });
        } else if (limit.window?.resetLabel) {
            const resetLabel = makeLabel(
                t('resetLabel', {label: limit.window.resetLabel}), 'omp-dim omp-limit-reset');
            resetLabel.x_expand = false;
            resetLabel.x_align = Clutter.ActorAlign.END;
            resetLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            row.add_child(resetLabel);
        }

        return row;
    }

    _buildResetSummary(box, report, now) {
        const t = this._ctx.t;
        const credits = activeCredits(report, now);
        if (credits.length === 0)
            return;

        const count = report.resetCredits?.availableCount ?? credits.length;
        const first = credits.find(credit => parseTimeValue(credit.expiresAt) !== null);
        const expiresAt = first ? parseTimeValue(first.expiresAt) : null;
        if (expiresAt === null) {
            box.add_child(makeLabel(t('savedResets', {count}), 'omp-dim'));
            return;
        }

        const label = makeLabel('', 'omp-dim');
        box.add_child(label);
        this._timeUpdaters.push(nowMs => {
            const remaining = expiresAt - nowMs;
            if (remaining <= 0)
                label.text = t('savedResets', {count});
            else
                label.text = t('savedResetSummary', {
                    count,
                    duration: formatDuration(remaining),
                });
        });
    }

    _buildDetails(report, limits, now, hidden) {
        const t = this._ctx.t;
        const details = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'omp-details',
        });

        const metadata = report.metadata ?? {};
        const plan = metadata.subscriptionPlan ?? metadata.planType ?? null;
        const orgName = metadata.orgName ?? null;
        if (!hidden && orgName && !(metadata.email && orgName.includes(metadata.email)) && orgName !== plan)
            details.add_child(makeLabel(orgName, 'omp-dim'));

        if (typeof report.fetchedAt === 'number' && Number.isFinite(report.fetchedAt)) {
            const fetchedAt = report.fetchedAt;
            const fetchedLabel = makeLabel('', 'omp-dim');
            details.add_child(fetchedLabel);
            this._timeUpdaters.push(nowMs => {
                fetchedLabel.text = t('fetchedAgo', {age: formatDuration(nowMs - fetchedAt)});
            });
        }

        for (const limit of limits) {
            details.add_child(makeLabel(windowLabel(t, limit), 'omp-limit-name'));
            const fraction = usedFraction(limit.amount);
            const used = fraction === null ? null : Math.round(fraction * 100);
            if (used === null) {
                details.add_child(makeLabel(t('noData'), 'omp-dim'));
            } else {
                let usageText = t('usedLeft', {used, left: Math.max(0, 100 - used)});
                if (limit.status === 'exhausted' && used < 100)
                    usageText += ` · ${t('exhausted')}`;
                details.add_child(makeLabel(usageText, 'omp-dim'));
            }
            const resetsAt = parseTimeValue(limit.window?.resetsAt);
            if (resetsAt !== null) {
                const resetLabel = makeLabel('', 'omp-dim');
                details.add_child(resetLabel);
                this._timeUpdaters.push(nowMs => {
                    if (resetsAt <= nowMs)
                        resetLabel.text = t('resetting');
                    else
                        resetLabel.text = t('resetsIn', {
                            duration: formatDuration(resetsAt - nowMs),
                            date: formatDate(resetsAt, nowMs, this._ctx.lang),
                        });
                });
            } else if (limit.window?.resetLabel) {
                details.add_child(makeLabel(
                    t('resetLabel', {label: limit.window.resetLabel}), 'omp-dim'));
            }

            const amountText = formatAmount(limit.amount);
            if (amountText)
                details.add_child(makeLabel(amountText, 'omp-dim'));

            for (const note of limit.notes ?? [])
                details.add_child(makeWrapLabel(String(note), 'omp-dim omp-note'));
        }

        this._buildResetSection(details, report, now);

        for (const note of report.notes ?? [])
            details.add_child(makeWrapLabel(String(note), 'omp-dim omp-note'));

        if (report.policy) {
            const policy = report.policy;
            const states = {
                'eligible': t('polEligible'),
                'inside-reserve': t('polInsideReserve'),
                'exhausted': t('polExhausted'),
            };
            const stateText = states[policy.state] ?? t('polUnknown');
            const remaining = typeof policy.remainingPct === 'number' && Number.isFinite(policy.remainingPct)
                ? t('policyRemaining', {pct: policy.remainingPct.toFixed(1)})
                : '';
            details.add_child(makeWrapLabel(t('policy', {
                priority: policy.priority ?? 0,
                reserve: policy.reservePct ?? 0,
                state: stateText,
                remaining,
            }), 'omp-dim'));
        }

        return details;
    }

    _buildResetSection(box, report, now) {
        const t = this._ctx.t;
        const resetCredits = report.resetCredits;
        const credits = activeCredits(report, now);
        if (credits.length === 0 && !resetCredits?.reason)
            return;

        if (credits.length > 0) {
            box.add_child(makeLabel(t('savedResets', {
                count: resetCredits.availableCount ?? credits.length,
            }), 'omp-subhead'));

            for (const credit of credits) {
                const creditBox = new St.BoxLayout({
                    orientation: Clutter.Orientation.VERTICAL,
                    style_class: 'omp-credit',
                });
                const row = makeRow('omp-row');
                row.add_child(makeLabel(credit.title ?? t('savedReset'), 'omp-credit-title'));
                const expiryLabel = new St.Label({style_class: 'omp-dim'});
                expiryLabel.x_expand = false;
                row.add_child(expiryLabel);
                creditBox.add_child(row);

                const expiresAt = parseTimeValue(credit.expiresAt);
                this._timeUpdaters.push(nowMs => {
                    if (expiresAt === null) {
                        expiryLabel.text = '';
                        return;
                    }
                    const remaining = expiresAt - nowMs;
                    if (remaining <= 0) {
                        expiryLabel.text = t('expired');
                        creditBox.remove_style_class_name('omp-expiring');
                        return;
                    }
                    expiryLabel.text = t('expiresIn', {
                        duration: formatDuration(remaining),
                        date: formatDate(expiresAt, nowMs, this._ctx.lang),
                    });
                    if (remaining <= EXPIRY_HIGHLIGHT_MS)
                        creditBox.add_style_class_name('omp-expiring');
                    else
                        creditBox.remove_style_class_name('omp-expiring');
                });

                if (credit.clears?.length) {
                    creditBox.add_child(makeWrapLabel(
                        t('clears', {list: clearsText(t, credit.clears)}), 'omp-dim'));
                }
                box.add_child(creditBox);
            }
        }

        if (canRedeem(report)) {
            const button = new St.Button({
                label: t('useReset'),
                style_class: 'omp-reset-button',
                reactive: true,
                can_focus: true,
                x_align: Clutter.ActorAlign.START,
            });
            button.sensitive = !this._isResetBusy();
            setFocusKey(button, `reset:${report.provider}:${report.metadata?.credentialId ?? ''}`);
            button.connect('clicked', () => this._onReset(report));
            this._resetButtons.push(button);
            box.add_child(button);
        } else if (resetCredits?.reason) {
            box.add_child(makeWrapLabel(String(resetCredits.reason), 'omp-dim'));
        }
    }
}
