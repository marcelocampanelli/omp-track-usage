// Confirmation flow and omp invocation for spending a saved reset.

import Gio from 'gi://Gio';

import {windowLabel} from './i18n.js';
import {
    accountName,
    formatDate,
    formatDuration,
    pickCredit,
    usedFraction,
} from './model.js';
import * as ompClient from './ompClient.js';
import {ResetDialog} from './resetDialog.js';
import {isCancelled, shortError} from './usageService.js';
import {clearsText, parseTimeValue} from './widgets.js';

export class ResetController {
    constructor(ctx, {
        notifier = null,
        closeMenu = () => {},
        onBusyChange = () => {},
        onSpent = () => {},
    } = {}) {
        this._ctx = ctx;
        this._notifier = notifier;
        this._closeMenu = closeMenu;
        this._onBusyChange = onBusyChange;
        this._onSpent = onSpent;

        this._busy = false;
        this._stopped = false;
        this._dialog = null;
        this._listCancellable = null;
    }

    get busy() {
        return this._busy;
    }

    start(report) {
        if (this._stopped || this._busy)
            return;
        this._closeMenu();
        this._setBusy(true);
        this._checkAndConfirm(report).catch(() => {
            // _checkAndConfirm handles its own errors
        });
    }

    async _checkAndConfirm(report) {
        const t = this._ctx.t;
        const provider = report.provider;
        const credentialId = report.metadata?.credentialId;
        const ompPath = this._ctx.settings.get_string('omp-path');

        const cancellable = new Gio.Cancellable();
        this._listCancellable = cancellable;
        let data;
        try {
            data = await ompClient.listResets(ompPath, provider, cancellable);
        } catch (e) {
            if (this._stopped || isCancelled(e))
                return;
            this._notify(t('resetUnavailable'),
                t('listResetsFailed', {message: shortError(e, t)}), 'high');
            this._setBusy(false);
            return;
        } finally {
            if (this._listCancellable === cancellable)
                this._listCancellable = null;
        }
        if (this._stopped)
            return;

        const account = (data.accounts ?? []).find(a =>
            a.provider === provider && a.credentialId === credentialId) ?? null;
        const credit = pickCredit(account);
        if (!account || !credit) {
            const reason = account?.unavailableReason ?? account?.error ?? t('resetUnavailable');
            this._notify(t('resetUnavailable'), String(reason), 'high');
            this._setBusy(false);
            return;
        }

        const now = Date.now();
        const hidden = this._ctx.settings.get_boolean('hide-account-ids');
        const accountText = accountName(account, {
            hidden,
            fallback: t('accountN', {n: account.credentialId ?? ''}),
        });
        const creditTitle = credit.title ? `${credit.title} (${credit.id})` : credit.id;
        const lines = [
            t('dialogAccount', {account: accountText}),
            t('dialogCredit', {title: creditTitle}),
        ];
        const expiresAt = parseTimeValue(credit.expiresAt);
        if (expiresAt !== null) {
            const dateText = `${formatDate(expiresAt, now, this._ctx.lang)} (${formatDuration(expiresAt - now)})`;
            lines.push(t('dialogExpires', {date: dateText}));
        }
        if (credit.clears?.length)
            lines.push(t('dialogClears', {list: clearsText(t, credit.clears)}));

        const usage = this._usageSummary(report, credit);
        if (usage.text)
            lines.push(t('dialogUsage', {list: usage.text}));
        if (usage.max !== null && usage.max < 0.5)
            lines.push(t('dialogLowUsage', {pct: Math.round(usage.max * 100)}));

        this._dialog = new ResetDialog({
            title: t('dialogTitle'),
            description: lines.join('\n'),
            warn: t('dialogIrreversible'),
            confirmLabel: t('dialogConfirm'),
            cancelLabel: t('dialogCancel'),
            onConfirm: () => {
                this._dialog = null;
                if (!this._stopped)
                    this._spendReset(account, credit);
            },
            onCancel: () => {
                this._dialog = null;
                if (!this._stopped)
                    this._setBusy(false);
            },
        });
        this._dialog.open();
    }

    async _spendReset(account, credit) {
        const t = this._ctx.t;
        const ompPath = this._ctx.settings.get_string('omp-path');

        let result = null;
        try {
            result = await ompClient.redeem(ompPath, account.provider, account.credentialId, credit.id);
        } catch (e) {
            if (!this._stopped)
                this._notify(t('resetNotConfirmed'), e?.message || t('resetNoMessage'), 'high');
            this._setBusy(false);
            return;
        }
        if (!this._stopped) {
            if (result.ok)
                this._notify(t('resetSpent'), result.message || t('resetNoOutput'), 'normal');
            else
                this._notify(t('resetNotConfirmed'), result.message || t('resetNoMessage'), 'high');
        }

        if (this._stopped)
            return;

        try {
            await ompClient.invalidate(ompPath);
        } catch {
            // the next fetch reports any problem
        }
        if (this._stopped)
            return;
        this._setBusy(false);
        this._onSpent();
    }

    _setBusy(busy) {
        this._busy = busy;
        this._onBusyChange(busy);
    }

    _notify(title, body, urgency = 'normal') {
        if (this._stopped)
            return;
        this._notifier?.notify({title, body, urgency});
    }

    _usageSummary(report, credit) {
        const t = this._ctx.t;
        const limitsById = new Map((report.limits ?? []).map(limit => [limit.id, limit]));
        const entries = [];
        let max = null;
        const add = (fraction, id) => {
            if (typeof fraction !== 'number' || !Number.isFinite(fraction))
                return;
            const limit = limitsById.get(id);
            let name;
            if (limit) {
                name = windowLabel(t, limit);
            } else {
                const rest = String(id ?? '').split(':').slice(1).join(':');
                if (rest === '5h')
                    name = t('window5h');
                else if (rest === '7d')
                    name = t('window7d');
                else if (rest === 'monthly')
                    name = t('windowMonthly');
                else
                    name = rest || String(id ?? '');
            }
            entries.push(`${name} ${Math.round(fraction * 100)}%`);
            max = max === null ? fraction : Math.max(max, fraction);
        };

        if (credit.usedFractions && typeof credit.usedFractions === 'object') {
            for (const [id, fraction] of Object.entries(credit.usedFractions))
                add(fraction, id);
        } else {
            for (const limit of report.limits ?? [])
                add(usedFraction(limit.amount), limit.id);
        }
        return {text: entries.join(', '), max};
    }

    stop() {
        if (this._stopped)
            return;
        this._stopped = true;
        if (this._listCancellable) {
            this._listCancellable.cancel();
            this._listCancellable = null;
        }
        if (this._dialog) {
            const dialog = this._dialog;
            this._dialog = null;
            dialog.destroy();
        }
        this._busy = false;
    }
}
