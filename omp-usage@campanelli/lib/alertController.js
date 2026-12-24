// Turns usage snapshots into desktop notifications (usage thresholds and
// saved-reset expiry) and keeps the notified state in GSettings.

import {
    accountName,
    expiryAlerts,
    formatDate,
    formatDuration,
    parseNotifiedState,
    providerName,
    usageAlerts,
} from './model.js';

export class AlertController {
    constructor(ctx, notifier) {
        this._ctx = ctx;
        this._notifier = notifier;
    }

    process(data) {
        const t = this._ctx.t;
        const now = Date.now();
        const previous = parseNotifiedState(this._ctx.settings.get_string('notified-state'));
        const state = {usage: previous.usage, expiry: previous.expiry};
        if (this._ctx.settings.get_boolean('notify-usage')) {
            const result = usageAlerts(data, state.usage);
            state.usage = result.state;
            for (const alert of result.alerts)
                this._notifyUsageAlert(alert, now);
        }
        if (this._ctx.settings.get_boolean('notify-reset-expiry')) {
            const result = expiryAlerts(data, state.expiry, now);
            state.expiry = result.state;
            for (const alert of result.alerts)
                this._notifyExpiryAlert(alert, now);
        }

        const serialized = JSON.stringify(state);
        if (serialized !== JSON.stringify(previous))
            this._ctx.settings.set_string('notified-state', serialized);
    }

    _notify(title, body, urgency = 'normal') {
        this._notifier?.notify({title, body, urgency});
    }

    _alertWindowLabel(alert) {
        const t = this._ctx.t;
        if (alert.windowId === '5h')
            return t('window5h');
        if (alert.windowId === '7d')
            return t('window7d');
        if (alert.windowId === 'monthly')
            return t('windowMonthly');
        return alert.label;
    }

    _accountLabel(alert) {
        const t = this._ctx.t;
        const hidden = this._ctx.settings.get_boolean('hide-account-ids');
        const source = alert.metadata ?? (alert.account ? {email: alert.account} : {});
        return accountName(source, {
            hidden,
            fallback: t('accountN', {n: alert.credentialId ?? ''}),
        });
    }

    _notifyUsageAlert(alert, now) {
        const t = this._ctx.t;
        const provider = providerName(alert.provider);
        const windowText = this._alertWindowLabel(alert);
        const used = Math.round(alert.fraction * 100);
        const account = this._accountLabel(alert);
        const exhausted = alert.status === 'exhausted' || alert.fraction >= 1;

        const title = exhausted
            ? t('notifyUsageExhaustedTitle', {provider, window: windowText})
            : t('notifyUsageTitle', {provider, window: windowText, used});

        let body;
        if (typeof alert.resetsAt === 'number' && Number.isFinite(alert.resetsAt) && alert.resetsAt > now) {
            body = t(exhausted ? 'notifyUsageBodyExhaustedReset' : 'notifyUsageBodyReset', {
                account,
                window: windowText,
                used,
                duration: formatDuration(alert.resetsAt - now),
                date: formatDate(alert.resetsAt, now, this._ctx.lang),
            });
        } else {
            body = t('notifyUsageBody', {account, window: windowText, used});
        }
        const urgency = exhausted || alert.fraction >= 0.95 ? 'high' : 'normal';
        this._notify(title, body, urgency);
    }

    _notifyExpiryAlert(alert, now) {
        const t = this._ctx.t;
        const account = this._accountLabel(alert);
        const title = t('notifyExpiryTitle', {
            provider: providerName(alert.provider),
            duration: formatDuration(alert.expiresAt - now),
        });
        const body = t('notifyExpiryBody', {
            account,
            title: alert.title ?? t('savedReset'),
            date: formatDate(alert.expiresAt, now, this._ctx.lang),
        });
        this._notify(title, body, 'normal');
    }
}
