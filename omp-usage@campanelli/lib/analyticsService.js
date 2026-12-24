// Polls omp statistics and keeps the last snapshot in memory and on disk.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {readStats, statsDbPath, syncStats} from './ompClient.js';

const CACHE_DIR = 'omp-usage@campanelli';
const CACHE_NAME = 'analytics.json';
const MIN_INTERVAL = 60;
const MAX_INTERVAL = 3600;
const STALE_FLOOR_MS = 600000;

export function cacheFilePath() {
    const base = GLib.getenv('XDG_CACHE_HOME') || GLib.get_user_cache_dir();
    return GLib.build_filenamev([base, CACHE_DIR, CACHE_NAME]);
}

function makeError(message, code) {
    const error = new Error(message);
    error.code = code;
    return error;
}

function clampInterval(value) {
    const n = Number(value);
    if (!Number.isFinite(n))
        return 300;
    return Math.max(MIN_INTERVAL, Math.min(MAX_INTERVAL, Math.trunc(n)));
}

function isCancelled(error) {
    if (!error)
        return false;
    try {
        if (typeof error.matches === 'function' &&
            error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
            return true;
    } catch {
        // fall through to code checks
    }
    return error.code === Gio.IOErrorEnum.CANCELLED ||
        error.code === 'cancelled' ||
        error.code === 'G_IO_ERROR_CANCELLED' ||
        error.code === 19;
}

function finiteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

function validSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object' || snapshot.v !== 1 ||
        !finiteNumber(snapshot.now) ||
        !(snapshot.first === null || finiteNumber(snapshot.first)) ||
        !Array.isArray(snapshot.rows) || !Array.isArray(snapshot.hours) ||
        !Array.isArray(snapshot.days) || !Array.isArray(snapshot.months))
        return false;

    for (const row of snapshot.rows) {
        if (!Array.isArray(row) || row.length !== 12 ||
            typeof row[0] !== 'string' || typeof row[1] !== 'string' || typeof row[2] !== 'string')
            return false;
        for (let i = 3; i < 12; i++) {
            if (!finiteNumber(row[i]))
                return false;
        }
    }
    for (const [key, stringKey] of [['hours', false], ['days', true], ['months', true]]) {
        for (const entry of snapshot[key]) {
            if (!Array.isArray(entry) || entry.length !== 2 || !finiteNumber(entry[1]))
                return false;
            if (stringKey ? typeof entry[0] !== 'string' : !finiteNumber(entry[0]))
                return false;
        }
    }
    return true;
}

export class AnalyticsService {
    constructor({settings, onChange} = {}) {
        this._settings = settings;
        this._onChange = onChange ?? null;
        this._started = false;
        this._enabled = this._readEnabled();
        this._interval = this._readInterval();
        this._snapshot = null;
        this._snapshotAt = 0;
        this._error = null;
        this._loading = false;
        this._timerId = 0;
        this._cancellable = null;
        this._refreshPromise = null;
        this._generation = 0;
        this._cacheToken = 0;
        this._signalIds = [];
    }

    get state() {
        const intervalMs = this._interval * 1000;
        const age = this._snapshotAt > 0 ? Date.now() - this._snapshotAt : 0;
        const stale = this._snapshot !== null &&
            (this._error !== null || age > Math.max(2 * intervalMs, STALE_FLOOR_MS));
        return {
            enabled: this._enabled,
            snapshot: this._snapshot,
            snapshotAt: this._snapshotAt,
            error: this._error,
            loading: this._loading,
            stale,
        };
    }

    _readEnabled() {
        try {
            return this._settings.get_boolean('analytics-enabled');
        } catch {
            return true;
        }
    }

    _readInterval() {
        try {
            return clampInterval(this._settings.get_int('analytics-interval'));
        } catch {
            return 300;
        }
    }

    _readOmpPath() {
        try {
            return this._settings.get_string('omp-path') ?? '';
        } catch {
            return '';
        }
    }

    _notify() {
        if (this._onChange)
            this._onChange();
    }

    _connectSettings() {
        const connect = (key, callback) => {
            const id = this._settings.connect(`changed::${key}`, callback);
            this._signalIds.push(id);
        };
        connect('analytics-enabled', () => this._onEnabledChanged());
        connect('analytics-interval', () => this._onIntervalChanged());
        connect('omp-path', () => this._onOmpPathChanged());
    }

    _disconnectSettings() {
        for (const id of this._signalIds) {
            try {
                this._settings.disconnect(id);
            } catch {
                // already disconnected
            }
        }
        this._signalIds = [];
    }

    start() {
        if (this._started)
            return;
        this._started = true;
        this._connectSettings();
        this._enabled = this._readEnabled();
        this._interval = this._readInterval();
        if (!this._enabled) {
            this._cacheToken++;
            this._clearData();
            this._notify();
            return;
        }
        this._loadCache();
        this._startTimer();
        this._notify();
        this.refresh();
    }

    stop() {
        if (!this._started)
            return;
        this._started = false;
        this._disconnectSettings();
        this._stopTimer();
        this._cacheToken++;
        this._cancelRefresh();
        this._notify();
    }

    refresh() {
        if (!this._started || !this._enabled)
            return Promise.resolve();
        if (this._loading)
            return this._refreshPromise;

        this._loading = true;
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        const gen = ++this._generation;
        this._notify();

        const promise = this._runRefresh(cancellable, gen).catch(error => {
            if (gen === this._generation && !isCancelled(error))
                this._error = error;
        }).finally(() => {
            if (gen !== this._generation)
                return;
            this._loading = false;
            if (this._cancellable === cancellable)
                this._cancellable = null;
            this._refreshPromise = null;
            this._notify();
        });
        this._refreshPromise = promise;
        return promise;
    }

    refreshIfOlderThan(ms) {
        if (!this._started || !this._enabled)
            return Promise.resolve();
        if (this._snapshot !== null && this._snapshotAt > 0 &&
            Date.now() - this._snapshotAt < ms)
            return Promise.resolve();
        return this.refresh();
    }

    async _runRefresh(cancellable, gen) {
        const ompPath = this._readOmpPath();
        let syncError = null;
        try {
            await syncStats(ompPath, cancellable);
        } catch (error) {
            if (gen !== this._generation || isCancelled(error))
                return;
            if (error?.code === 'not-found') {
                this._error = error;
                return;
            }
            syncError = error;
            this._error = error;
        }
        if (gen !== this._generation)
            return;

        const dbPath = statsDbPath();
        if (!GLib.file_test(dbPath, GLib.FileTest.EXISTS)) {
            this._error = makeError(`statistics database not found: ${dbPath}`, 'stats-missing');
            return;
        }

        let snapshot;
        try {
            snapshot = await readStats(ompPath, dbPath, cancellable);
        } catch (error) {
            if (gen !== this._generation || isCancelled(error))
                return;
            this._error = error;
            return;
        }
        if (gen !== this._generation)
            return;

        this._snapshot = snapshot;
        this._snapshotAt = Date.now();
        this._error = syncError;
        this._writeCache(snapshot, this._snapshotAt);
    }

    _loadCache() {
        const token = ++this._cacheToken;
        const file = Gio.File.new_for_path(cacheFilePath());
        file.load_contents_async(null, (f, res) => {
            if (token !== this._cacheToken || !this._started || !this._enabled)
                return;
            let contents;
            try {
                [, contents] = f.load_contents_finish(res);
            } catch {
                return;
            }
            let parsed;
            try {
                parsed = JSON.parse(new TextDecoder().decode(contents));
            } catch {
                return;
            }
            if (!parsed || parsed.version !== 1 || typeof parsed.at !== 'number' ||
                !validSnapshot(parsed.snapshot))
                return;
            if (this._snapshot !== null && this._snapshotAt >= parsed.at)
                return;
            this._snapshot = parsed.snapshot;
            this._snapshotAt = parsed.at;
            this._notify();
        });
    }

    _writeCache(snapshot, at) {
        const path = cacheFilePath();
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
        } catch {
            return;
        }
        const payload = JSON.stringify({version: 1, at, snapshot});
        try {
            const file = Gio.File.new_for_path(path);
            file.replace_contents_async(new GLib.Bytes(payload), null, false,
                Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
                null, (f, res) => {
                    try {
                        f.replace_contents_finish(res);
                    } catch {
                        // cache writes are best-effort
                    }
                });
        } catch {
            // cache writes are best-effort
        }
    }

    _clearData() {
        this._snapshot = null;
        this._snapshotAt = 0;
        this._error = null;
        this._loading = false;
    }

    _cancelRefresh() {
        this._generation++;
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        this._loading = false;
        this._refreshPromise = null;
    }

    _stopTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
    }

    _startTimer() {
        this._stopTimer();
        if (!this._started || !this._enabled)
            return;
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, this._interval, () => {
            this.refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _onEnabledChanged() {
        const enabled = this._readEnabled();
        this._enabled = enabled;
        if (!enabled) {
            this._stopTimer();
            this._cacheToken++;
            this._cancelRefresh();
            this._clearData();
            this._notify();
            return;
        }
        this._interval = this._readInterval();
        this._loadCache();
        this._startTimer();
        this._notify();
        this.refresh();
    }

    _onIntervalChanged() {
        this._interval = this._readInterval();
        if (this._started && this._enabled)
            this._startTimer();
        this._notify();
    }

    _onOmpPathChanged() {
        if (!this._started || !this._enabled)
            return;
        this._cancelRefresh();
        this._notify();
        this.refresh();
    }
}
