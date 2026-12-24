// Fetches subscription usage, coalesces concurrent refreshes and owns the
// refresh timer and error state.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as ompClient from './ompClient.js';

export function isCancelled(error) {
    return error?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) ?? error?.code === 'cancelled';
}

export function describeError(error, t) {
    switch (error?.code) {
    case 'not-found':
        return t('errorNoOmp');
    case 'bad-json':
        return t('errorBadJson');
    case 'timeout':
        return t('errorTimeout');
    default:
        return error?.message ? `${t('errorGeneric')} ${error.message}` : t('errorGeneric');
    }
}

export function shortError(error, t) {
    switch (error?.code) {
    case 'not-found':
        return t('errorNoOmp');
    case 'bad-json':
        return t('errorBadJson');
    case 'timeout':
        return t('errorTimeout');
    default:
        return error?.message || t('errorGeneric');
    }
}

export class UsageService {
    constructor({settings, onChange = () => {}, onData = () => {}} = {}) {
        this._settings = settings;
        this._onChange = onChange;
        this._onData = onData;

        this._data = null;
        this._dataAt = 0;
        this._error = null;

        this._fetching = false;
        this._pending = null;
        this._fetchCancellable = null;
        this._manualRefreshing = false;

        this._timerId = 0;
        this._signalIds = [];
        this._started = false;
        this._stopped = false;
    }

    get state() {
        return {
            data: this._data,
            dataAt: this._dataAt,
            error: this._error,
            refreshing: this._manualRefreshing,
        };
    }

    start() {
        if (this._started || this._stopped)
            return;
        this._started = true;
        this._signalIds = [
            this._settings.connect('changed::refresh-interval', () => this._restartTimer()),
            this._settings.connect('changed::omp-path', () => {
                this.refresh({force: true});
            }),
        ];
        this._restartTimer();
        this.refresh();
    }

    stop() {
        if (this._stopped)
            return;
        this._stopped = true;

        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._fetchCancellable) {
            this._fetchCancellable.cancel();
            this._fetchCancellable = null;
        }
        this._pending = null;
        this._manualRefreshing = false;
        for (const id of this._signalIds)
            this._settings?.disconnect(id);
        this._signalIds = [];
    }

    _restartTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._stopped)
            return;
        const seconds = Math.max(30, Math.min(3600, this._settings.get_int('refresh-interval')));
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this.refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    async refresh({force = false, invalidateFirst = false} = {}) {
        if (this._stopped)
            return;
        if (this._fetching) {
            if (force || invalidateFirst) {
                this._pending = {
                    invalidateFirst: Boolean(this._pending?.invalidateFirst || invalidateFirst),
                };
            }
            return;
        }

        this._fetching = true;
        const cancellable = new Gio.Cancellable();
        this._fetchCancellable = cancellable;
        const ompPath = this._settings.get_string('omp-path');

        try {
            if (invalidateFirst) {
                try {
                    await ompClient.invalidate(ompPath, cancellable);
                } catch (e) {
                    if (isCancelled(e))
                        return;
                }
            }
            if (this._stopped || cancellable.is_cancelled())
                return;

            const data = await ompClient.fetchUsage(ompPath, cancellable);
            if (this._stopped || cancellable.is_cancelled())
                return;

            this._data = data;
            this._dataAt = Date.now();
            this._error = null;
            this._onData(data);
            this._onChange();
        } catch (e) {
            if (this._stopped || isCancelled(e))
                return;
            this._error = e;
            this._onChange();
        } finally {
            if (this._fetchCancellable === cancellable)
                this._fetchCancellable = null;
            this._fetching = false;
            if (!this._stopped && this._pending) {
                const next = this._pending;
                this._pending = null;
                this.refresh(next);
            } else if (this._manualRefreshing && !this._stopped) {
                this._manualRefreshing = false;
                this._onChange();
            }
        }
    }

    async manualRefresh() {
        if (this._stopped || this._manualRefreshing)
            return;
        this._manualRefreshing = true;
        this._onChange();
        await this.refresh({force: true, invalidateFirst: true});
    }

    refreshIfOlderThan(ms) {
        if (this._stopped)
            return undefined;
        if (this._dataAt === 0 || Date.now() - this._dataAt > ms)
            return this.refresh();
        return undefined;
    }
}
