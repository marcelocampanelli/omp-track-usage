// Subscription limits content: providers, accounts, limits, saved resets and
// account lists without usage data.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {windowLabel} from './i18n.js';
import {
    accountLabel,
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

const BAR_WIDTH = 376;
const EXPIRY_HIGHLIGHT_MS = 24 * 3600000;

export class LimitsView {
    constructor(ctx, {onReset = () => {}, isResetBusy = () => false} = {}) {
        this._ctx = ctx;
        this._onReset = onReset;
        this._isResetBusy = isResetBusy;
        this._timeUpdaters = [];
        this._resetButtons = [];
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
        this.actor?.destroy();
        this.actor = null;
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

            const capacity = data.capacity?.[provider];
            if (Array.isArray(capacity) && capacity.length > 0) {
                providerBox.add_child(makeLabel(t('capacity'), 'omp-subhead'));
                for (const entry of capacity)
                    providerBox.add_child(makeLabel(this._capacityText(entry), 'omp-dim'));
            }
            this.actor.add_child(providerBox);
        }

        const without = data.accountsWithoutUsage ?? [];
        const disabled = data.disabledCredentials ?? [];
        const rejected = data.orgPolicyRejectedAccounts ?? [];

        if (reports.length === 0 && without.length === 0 && disabled.length === 0 && rejected.length === 0) {
            this.actor.add_child(makeWrapLabel(t('noAccounts'), 'omp-empty'));
            return;
        }

        if (without.length > 0) {
            this.actor.add_child(makeLabel(t('withoutUsage'), 'omp-subhead'));
            for (const account of without) {
                let text = `${providerName(account.provider)} · ${accountLabel(account) ?? t('accountN', {n: account.credentialId ?? '?'})}`;
                if (account.usageAuthRejected !== undefined)
                    text += ` · ${t('usageAuthRejected', {reason: account.usageAuthRejected})}`;
                this.actor.add_child(makeWrapLabel(text, 'omp-dim'));
            }
        }

        if (disabled.length > 0) {
            this.actor.add_child(makeLabel(t('disabledCredentials'), 'omp-subhead'));
            for (const account of disabled) {
                const text = `${providerName(account.provider)} · ${accountLabel(account) ?? t('accountN', {n: account.credentialId ?? '?'})}`;
                this.actor.add_child(makeWrapLabel(text, 'omp-dim'));
            }
        }

        if (rejected.length > 0) {
            this.actor.add_child(makeLabel(t('orgPolicyRejected'), 'omp-subhead'));
            for (const account of rejected) {
                const text = `${providerName(account.provider)} · ${accountLabel(account) ?? t('accountN', {n: account.credentialId ?? '?'})}`;
                this.actor.add_child(makeWrapLabel(text, 'omp-dim'));
            }
        }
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
        const accountName = accountLabel(metadata) ?? t('accountN', {n: metadata.credentialId ?? index + 1});
        box.add_child(makeLabel(`● ${accountName}`, 'omp-account-name'));

        const plan = metadata.subscriptionPlan ?? metadata.planType ?? null;
        const orgName = metadata.orgName ?? null;
        if (orgName && !(metadata.email && orgName.includes(metadata.email)) && orgName !== plan)
            box.add_child(makeLabel(orgName, 'omp-dim'));
        if (plan)
            box.add_child(makeLabel(t('plan', {plan}), 'omp-dim'));

        if (typeof report.fetchedAt === 'number' && Number.isFinite(report.fetchedAt)) {
            const fetchedAt = report.fetchedAt;
            const fetchedLabel = makeLabel('', 'omp-dim');
            box.add_child(fetchedLabel);
            this._timeUpdaters.push(nowMs => {
                fetchedLabel.text = t('fetchedAgo', {age: formatDuration(nowMs - fetchedAt)});
            });
        }

        for (const limit of report.limits ?? [])
            box.add_child(this._buildLimit(limit));

        this._buildResetSection(box, report, now);

        for (const note of report.notes ?? [])
            box.add_child(makeWrapLabel(String(note), 'omp-dim omp-note'));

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
            box.add_child(makeWrapLabel(t('policy', {
                priority: policy.priority ?? 0,
                reserve: policy.reservePct ?? 0,
                state: stateText,
                remaining,
            }), 'omp-dim'));
        }

        return box;
    }

    _buildLimit(limit) {
        const t = this._ctx.t;
        const limitBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'omp-limit',
        });

        const fraction = usedFraction(limit.amount);
        const used = fraction === null ? null : Math.round(fraction * 100);
        const level = severity(limit);

        const row = makeRow('omp-row');
        row.add_child(makeLabel(windowLabel(t, limit), 'omp-limit-name'));

        let usageText;
        if (used === null) {
            usageText = t('noData');
        } else {
            usageText = t('usedLeft', {used, left: Math.max(0, 100 - used)});
            if (limit.status === 'exhausted' && used < 100)
                usageText += ` · ${t('exhausted')}`;
        }
        const usageLabel = makeLabel(usageText, `omp-limit-usage omp-sev-${level}`);
        usageLabel.x_expand = false;
        usageLabel.x_align = Clutter.ActorAlign.END;
        row.add_child(usageLabel);
        limitBox.add_child(row);

        const track = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'omp-bar-track',
        });
        const width = fraction === null || fraction <= 0
            ? 0
            : Math.max(3, Math.min(BAR_WIDTH, Math.round(fraction * BAR_WIDTH)));
        if (width > 0) {
            const fill = new St.Widget({style_class: `omp-bar-fill omp-fill-${level}`});
            fill.set_style(`width: ${width}px;`);
            track.add_child(fill);
        }
        limitBox.add_child(track);

        const resetsAt = limit.window?.resetsAt;
        if (typeof resetsAt === 'number' && Number.isFinite(resetsAt)) {
            const resetLabel = makeLabel('', 'omp-dim');
            limitBox.add_child(resetLabel);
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
            limitBox.add_child(makeLabel(t('resetLabel', {label: limit.window.resetLabel}), 'omp-dim'));
        }

        const amountText = formatAmount(limit.amount);
        if (amountText)
            limitBox.add_child(makeLabel(amountText, 'omp-dim'));

        for (const note of limit.notes ?? [])
            limitBox.add_child(makeWrapLabel(String(note), 'omp-dim omp-note'));

        return limitBox;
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
