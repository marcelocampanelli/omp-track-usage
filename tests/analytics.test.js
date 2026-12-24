// Analytics tests: run with `gjs -m tests/analytics.test.js`.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as query from '../omp-usage@campanelli/lib/analyticsQuery.js';
import * as analytics from '../omp-usage@campanelli/lib/analytics.js';
import * as format from '../omp-usage@campanelli/lib/format.js';
import * as ompClient from '../omp-usage@campanelli/lib/ompClient.js';
import {AnalyticsService, cacheFilePath} from '../omp-usage@campanelli/lib/analyticsService.js';

const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const FIXTURES = GLib.build_filenamev([HERE, 'fixtures']);
const FAKE_OMP = GLib.build_filenamev([HERE, 'fake-omp']);
const TMP_ROOT = GLib.dir_make_tmp('omp-usage-test-XXXXXX');
const TEST_CACHE_HOME = GLib.build_filenamev([TMP_ROOT, 'cache-home']);
GLib.mkdir_with_parents(TEST_CACHE_HOME, 0o700);
GLib.setenv('XDG_CACHE_HOME', TEST_CACHE_HOME, true);

function readText(path) {
    const [ok, bytes] = GLib.file_get_contents(path);
    if (!ok)
        throw new Error(`cannot read ${path}`);
    return new TextDecoder().decode(bytes);
}

function writeText(path, text) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
    if (!GLib.file_set_contents(path, text))
        throw new Error(`cannot write ${path}`);
}

function removeFile(path) {
    try {
        Gio.File.new_for_path(path).delete(null);
    } catch {
        // already absent
    }
}

function setEnv(key, value) {
    if (value === null)
        GLib.unsetenv(key);
    else
        GLib.setenv(key, value, true);
}

function setMode(mode) {
    setEnv('FAKE_OMP_MODE', mode);
}

async function withMode(mode, fn) {
    setMode(mode);
    try {
        return await fn();
    } finally {
        setMode(null);
    }
}

function sleep(ms) {
    return new Promise(resolve => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

async function waitFor(predicate, timeoutMs = 4000) {
    const started = Date.now();
    while (!predicate()) {
        if (Date.now() - started > timeoutMs)
            throw new Error('timed out waiting for condition');
        await sleep(20);
    }
}

function countLogLines(path) {
    if (!GLib.file_test(path, GLib.FileTest.EXISTS))
        return 0;
    return readText(path).split('\n').filter(line => line.length > 0).length;
}

function makeDataDir(name, {withDb = true} = {}) {
    const base = GLib.build_filenamev([TMP_ROOT, name]);
    const ompDir = GLib.build_filenamev([base, 'omp']);
    GLib.mkdir_with_parents(ompDir, 0o700);
    const dbPath = GLib.build_filenamev([ompDir, 'stats.db']);
    if (withDb)
        writeText(dbPath, '');
    return {base, dbPath};
}

function errorCode(fn) {
    try {
        fn();
    } catch (error) {
        return error.code;
    }
    return null;
}

async function rejectionCode(promise) {
    try {
        await promise;
    } catch (error) {
        return error.code ?? error.message;
    }
    return null;
}

let failures = 0;
let total = 0;
const tests = [];

function test(name, fn) {
    tests.push({name, fn});
}

function eq(actual, expected, message = '') {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b)
        throw new Error(`${message} expected ${b}, got ${a}`);
}

function ok(value, message = 'expected truthy value') {
    if (!value)
        throw new Error(message);
}

function approx(actual, expected, epsilon = 1e-9, message = '') {
    if (typeof actual !== 'number' || Math.abs(actual - expected) > epsilon)
        throw new Error(`${message} expected ~${expected}, got ${actual}`);
}

function encodeTable(object) {
    const hex = new TextEncoder().encode(JSON.stringify(object))
        .reduce((text, byte) => text + byte.toString(16).padStart(2, '0').toUpperCase(), '');
    const lines = ['| a | b | c |', '| --- | --- | --- |'];
    for (let i = 0; i < hex.length; i += 108) {
        const chunk = hex.slice(i, i + 108);
        const cells = [chunk.slice(0, 36), chunk.slice(36, 72), chunk.slice(72, 108)];
        lines.push(`| ${cells.map(cell => cell.padEnd(36)).join(' | ')} |`);
    }
    return lines.join('\n');
}

function localDateKey(date) {
    const two = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

class FakeSettings {
    constructor(values = {}) {
        this.values = {
            'analytics-enabled': true,
            'analytics-interval': 300,
            'omp-path': FAKE_OMP,
            ...values,
        };
        this.handlers = new Map();
        this.nextId = 1;
    }

    get_boolean(key) {
        return !!this.values[key];
    }

    get_int(key) {
        return Number(this.values[key]);
    }

    get_string(key) {
        return this.values[key] ?? '';
    }

    connect(signal, callback) {
        const id = this.nextId++;
        this.handlers.set(id, {signal, callback});
        return id;
    }

    disconnect(id) {
        this.handlers.delete(id);
    }

    emit(key) {
        const signal = `changed::${key}`;
        for (const {signal: registered, callback} of [...this.handlers.values()]) {
            if (registered === signal)
                callback(this, key);
        }
    }
}

const fixtureText = readText(GLib.build_filenamev([FIXTURES, 'stats-read.txt']));
const fixtureSnapshot = query.decodeSnapshot(fixtureText);

const originalCachePath = cacheFilePath();
const originalCacheDir = GLib.path_get_dirname(originalCachePath);
const originalCacheDirExisted = GLib.file_test(originalCacheDir, GLib.FileTest.IS_DIR);
const originalCache = GLib.file_test(originalCachePath, GLib.FileTest.EXISTS)
    ? readText(originalCachePath)
    : null;

function restoreRealCache() {
    if (originalCache !== null) {
        writeText(originalCachePath, originalCache);
    } else {
        removeFile(originalCachePath);
        if (!originalCacheDirExisted) {
            try {
                Gio.File.new_for_path(originalCacheDir).delete(null);
            } catch {
                // directory not empty or already gone
            }
        }
    }
}

// --- pure query -----------------------------------------------------------

test('snapshotSql embeds the integer now and has no placeholder', () => {
    const sql = query.snapshotSql(1234567890.9);
    ok(sql.includes('SELECT 1234567890)'));
    ok(!sql.includes('SELECT NOW'));
    ok(!sql.includes("unixepoch('subsec')"));
});

test('decodeSnapshot: reads the fixture with all special models', () => {
    const snapshot = query.decodeSnapshot(fixtureText);
    eq(snapshot.v, 1);
    eq(snapshot.now, 1798142400000);
    ok(Array.isArray(snapshot.rows));
    ok(Array.isArray(snapshot.hours));
    ok(Array.isArray(snapshot.days));
    ok(Array.isArray(snapshot.months));
    const providers = new Set(snapshot.rows.map(row => row[1]));
    eq([...providers].sort(), ['anthropic', 'openai-codex', 'openrouter']);
    const allRows = snapshot.rows.filter(row => row[0] === 'all');
    const accent = allRows.find(row => row[2].includes('ção') && row[2].includes('|'));
    ok(accent, 'accented model with pipe is present');
    ok(allRows.some(row => row[2] === ''), 'other models row is present');
    const unpriced = allRows.find(row => row[2].includes('llama'));
    ok(unpriced && unpriced[8] === 0, 'unpriced model has zero cost');
    ok(unpriced[4] + unpriced[5] + unpriced[6] + unpriced[7] > 0);
});

test('decodeSnapshot: rejects truncated cells, non-hex, capped output and bad shape', () => {
    eq(errorCode(() => query.decodeSnapshot('| a | b | c |\n| --- | --- | --- |\n| 7B2G | | |')), 'stats-unsupported');
    const lines = fixtureText.trimEnd().split('\n');
    eq(errorCode(() => query.decodeSnapshot(lines.slice(0, -1).join('\n'))), 'stats-unsupported');
    eq(errorCode(() => query.decodeSnapshot(`${fixtureText}\n[Output capped at 1000 lines]`)), 'stats-unsupported');
    eq(errorCode(() => query.decodeSnapshot(encodeTable({v: 2, rows: [], hours: [], days: [], months: []}))), 'stats-unsupported');
    eq(errorCode(() => query.decodeSnapshot(encodeTable({v: 1, rows: [], hours: [], days: []}))), 'stats-unsupported');
});

test('decodeSnapshot: accepts an empty snapshot', () => {
    const empty = {
        v: 1, now: 1798142400000, first: null,
        rows: [], hours: [], days: [], months: [],
    };
    const snapshot = query.decodeSnapshot(encodeTable(empty));
    eq(snapshot, empty);
});

// --- pure analytics -------------------------------------------------------

test('summarize: fixture 24h totals, providers, models and cost states', () => {
    const summary = analytics.summarize(fixtureSnapshot, '24h');
    eq(summary.requests, 10);
    eq(summary.input, 1150);
    eq(summary.output, 410);
    eq(summary.cacheRead, 1400);
    eq(summary.cacheWrite, 300);
    eq(summary.tokens, 3260);
    eq(summary.costState, 'partial');
    eq(summary.unpricedRequests, 4);
    approx(summary.cost, 0.39, 1e-9);
    approx(summary.cacheRate, 1400 / 2550, 1e-9);
    approx(summary.savings, 0.605, 1e-9);

    eq(summary.providers.map(p => p.provider), ['anthropic', 'openai-codex', 'openrouter']);
    eq(summary.providers.map(p => p.tokens), [1450, 1000, 810]);
    approx(summary.providers[0].share, 1450 / 3260, 1e-9);
    eq(summary.providers[0].costState, 'priced');
    eq(summary.providers[2].costState, 'partial');
    eq(summary.providers[2].unpricedRequests, 4);

    const anthropicModels = summary.providers[0].models;
    eq(anthropicModels.map(m => m.model), ['claude-opus-5-6', 'claude-haiku-5-5']);
    eq(anthropicModels.map(m => m.tokens), [1150, 300]);
    approx(anthropicModels[0].share, 1150 / 3260, 1e-9);

    const openrouterModels = summary.providers[2].models;
    eq(openrouterModels.map(m => m.model), ['meta-llama/llama-4|ção rápida', 'free-tier-partial', '']);
    const accent = openrouterModels[0];
    const partial = openrouterModels[1];
    const other = openrouterModels[2];
    eq(accent.costState, 'none');
    eq(accent.cost, 0);
    eq(accent.unpricedRequests, 3);
    eq(partial.costState, 'partial');
    eq(partial.unpricedRequests, 1);
    eq(other.costState, 'priced');
});

test('summarize: fixture periods filter rows', () => {
    const expectedTokens = { '7d': 6590, '30d': 13180, all: 26360 };
    for (const [period, tokens] of Object.entries(expectedTokens)) {
        const summary = analytics.summarize(fixtureSnapshot, period);
        eq(summary.tokens, tokens, period);
        eq(summary.costState, 'partial', period);
        eq(summary.providers[0].provider, 'anthropic', period);
    }
    eq(analytics.summarize(fixtureSnapshot, '7d').unpricedRequests, 6);
    eq(analytics.summarize(fixtureSnapshot, '30d').unpricedRequests, 12);
    eq(analytics.summarize(fixtureSnapshot, 'all').unpricedRequests, 24);
});

test('summarize: all four cost states and aggregate precedence', () => {
    const row = (provider, model, tokens, cost, unpriced, requests = 1, pc = 0, nc = 0) =>
        ['24h', provider, model, requests, tokens, 0, 0, 0, cost, unpriced, pc, nc];
    const snapshot = {
        v: 1, now: 1000, first: null,
        rows: [
            row('p1', 'only-none', 10, 0, 0, 4),
            row('p2', 'partial', 10, 0.5, 2, 5),
            row('p3', 'priced', 10, 1, 0, 1),
            row('p4', 'empty', 0, 0, 0, 0),
            row('p5', 'mix-none', 10, 0, 0, 3),
            row('p5', 'mix-priced', 10, 1, 0, 2),
            row('p6', 'none-1', 10, 0, 0, 2),
            row('p6', 'none-2', 10, 0, 0, 3),
            row('p7', 'empty-1', 0, 0, 0, 0),
            ['7d', 'other-period', 'ignored', 1, 999, 0, 0, 0, 9, 0, 0, 0],
        ],
        hours: [], days: [], months: [],
    };
    const summary = analytics.summarize(snapshot, '24h');
    const byProvider = Object.fromEntries(summary.providers.map(p => [p.provider, p]));
    eq(byProvider.p1.costState, 'none');
    eq(byProvider.p1.unpricedRequests, 4);
    eq(byProvider.p2.costState, 'partial');
    eq(byProvider.p2.unpricedRequests, 2);
    eq(byProvider.p3.costState, 'priced');
    eq(byProvider.p4.costState, 'empty');
    eq(byProvider.p4.models[0].cacheRate, null);
    eq(byProvider.p5.costState, 'partial');
    eq(byProvider.p5.unpricedRequests, 3);
    eq(byProvider.p6.costState, 'none');
    eq(byProvider.p6.unpricedRequests, 5);
    eq(byProvider.p7.costState, 'empty');

    eq(summary.costState, 'partial');
    eq(summary.unpricedRequests, 14);
    eq(summary.tokens, 70);
    eq(summary.providers.some(p => p.provider === 'other-period'), false);

    const empty = analytics.summarize({v: 1, now: 0, first: null, rows: [], hours: [], days: [], months: []}, '24h');
    eq(empty.tokens, 0);
    eq(empty.costState, 'empty');
    eq(empty.cacheRate, null);
    eq(empty.savings, null);
    eq(empty.providers, []);
});

test('summarize: savings can be null or negative', () => {
    const snapshot = {
        v: 1, now: 0, first: null,
        rows: [['24h', 'p', 'm', 1, 10, 0, 0, 0, 1, 0, 5, 1]],
        hours: [], days: [], months: [],
    };
    const summary = analytics.summarize(snapshot, '24h');
    approx(summary.savings, -4, 1e-9);
    approx(summary.providers[0].savings, -4, 1e-9);

    const noSavings = analytics.summarize({
        ...snapshot,
        rows: [['24h', 'p', 'm', 1, 10, 0, 0, 0, 1, 0, 5, 0]],
    }, '24h');
    eq(noSavings.savings, null);
});

test('chartSeries: 24h/7d/30d fill gaps with zero', () => {
    const now = new Date(2026, 5, 15, 12, 0, 0).getTime();
    const hour = 3600000;
    const lastHour = Math.floor(now / hour) * hour;
    const today = localDateKey(new Date(now));
    const snapshot = {
        v: 1, now, first: null, rows: [],
        hours: [[lastHour - 2 * hour, 100], [lastHour, 50]],
        days: [['2026-06-13', 300], [today, 50]],
        months: [['2026-06', 50], ['2026-03', 300]],
    };
    const h = analytics.chartSeries(snapshot, '24h');
    eq(h.length, 24);
    eq(h[0].key, lastHour - 23 * hour);
    eq(h[21].tokens, 100);
    eq(h[22].tokens, 0);
    eq(h[23].tokens, 50);

    const d7 = analytics.chartSeries(snapshot, '7d');
    eq(d7.length, 7);
    eq(d7[0].key, '2026-06-09');
    eq(d7[6].key, today);
    eq(d7.find(entry => entry.key === '2026-06-13').tokens, 300);
    eq(d7.find(entry => entry.key === '2026-06-12').tokens, 0);
    eq(d7[6].tokens, 50);

    const d30 = analytics.chartSeries(snapshot, '30d');
    eq(d30.length, 30);
    eq(d30[29].key, today);
    eq(d30.find(entry => entry.key === '2026-06-13').tokens, 300);

    const all = analytics.chartSeries(snapshot, 'all');
    eq(all, [
        {key: '2026-03', tokens: 300},
        {key: '2026-04', tokens: 0},
        {key: '2026-05', tokens: 0},
        {key: '2026-06', tokens: 50},
    ]);
});

test('chartSeries: all caps at 12 months and handles empty data', () => {
    const now = new Date(2026, 5, 15, 12, 0, 0).getTime();
    const snapshot = {
        v: 1, now, first: null, rows: [],
        hours: [], days: [], months: [['2025-01', 100], ['2026-06', 50]],
    };
    const series = analytics.chartSeries(snapshot, 'all');
    eq(series.length, 12);
    eq(series[0].key, '2025-07');
    eq(series[11].key, '2026-06');
    eq(series[11].tokens, 50);
    eq(series[0].tokens, 0);

    const empty = {...snapshot, months: []};
    eq(analytics.chartSeries(empty, 'all'), []);
});

test('chartSeries: fixture hours and months', () => {
    const hours = analytics.chartSeries(fixtureSnapshot, '24h');
    eq(hours.length, 24);
    eq(hours[23].tokens, 1200);
    eq(hours[21].tokens, 5000);
    eq(hours[22].tokens, 0);
    const months = analytics.chartSeries(fixtureSnapshot, 'all');
    eq(months.map(m => m.key), ['2026-10', '2026-11', '2026-12']);
    eq(months.map(m => m.tokens), [4000, 0, 1200]);
});

// --- formatting -----------------------------------------------------------

test('formatTokens: compact units and rounding', () => {
    eq(format.formatTokens(0, true, 'en'), '0');
    eq(format.formatTokens(999, true, 'en'), '999');
    eq(format.formatTokens(1000, true, 'en'), '1K');
    eq(format.formatTokens(150000, true, 'en'), '150K');
    eq(format.formatTokens(2500000, true, 'en'), '2.5M');
    eq(format.formatTokens(1200000000, true, 'en'), '1.2B');
    eq(format.formatTokens(1000000000000, true, 'en'), '1T');
    eq(format.formatTokens(999950, true, 'en'), '1M');
    eq(format.formatTokens(999499, true, 'en'), '999K');
    eq(format.formatTokens(99950, true, 'en'), '100K');
    eq(format.formatTokens(1050, true, 'en'), '1.1K');
    eq(format.formatTokens(1234567, false, 'pt_BR'), '1.234.567');
    eq(format.formatTokens(1234567, false, 'en'), '1,234,567');
});

test('formatUsd, formatCost and formatPercent', () => {
    eq(format.formatUsd(61.7, 'pt_BR'), 'US$ 61,70');
    eq(format.formatUsd(61.7, 'en'), '$61.70');
    eq(format.formatUsd(0.005, 'pt_BR'), '< US$ 0,01');
    eq(format.formatUsd(0.005, 'en'), '< $0.01');
    eq(format.formatUsd(0, 'pt_BR'), 'US$ 0,00');
    ok(!format.formatUsd(1234.5, 'pt_BR').includes('\u00a0'));

    eq(format.formatCost({costState: 'none', cost: 5}, 'en'), '—');
    eq(format.formatCost({costState: 'empty', cost: 0}, 'en'), '—');
    eq(format.formatCost({costState: 'partial', cost: 0.65}, 'pt_BR'), '≥ US$ 0,65');
    eq(format.formatCost({costState: 'priced', cost: 7.28}, 'en'), '$7.28');

    eq(format.formatPercent(0.975, 'pt_BR'), '97,5%');
    eq(format.formatPercent(0.975, 'en'), '97.5%');
    eq(format.formatPercent(0.07, 'en'), '7%');
    eq(format.formatPercent(null, 'en'), '—');
});

// --- ompClient ------------------------------------------------------------

test('statsDbPath: uses XDG_DATA_HOME/omp when present and PI_CONFIG_DIR otherwise', () => {
    const savedXdg = GLib.getenv('XDG_DATA_HOME');
    const savedPi = GLib.getenv('PI_CONFIG_DIR');
    try {
        const withDir = makeDataDir('xdg-with');
        setEnv('XDG_DATA_HOME', withDir.base);
        eq(ompClient.statsDbPath(), withDir.dbPath);

        const withoutDir = GLib.build_filenamev([TMP_ROOT, 'xdg-without']);
        GLib.mkdir_with_parents(withoutDir, 0o700);
        setEnv('XDG_DATA_HOME', withoutDir);
        setEnv('PI_CONFIG_DIR', '');
        eq(ompClient.statsDbPath(), GLib.build_filenamev([GLib.get_home_dir(), '.omp', 'stats.db']));
        setEnv('PI_CONFIG_DIR', 'custom-omp');
        eq(ompClient.statsDbPath(), GLib.build_filenamev([GLib.get_home_dir(), 'custom-omp', 'stats.db']));
    } finally {
        setEnv('XDG_DATA_HOME', savedXdg);
        setEnv('PI_CONFIG_DIR', savedPi);
    }
});

test('ompClient: syncStats and readStats against fake-omp modes', async () => {
    const savedXdg = GLib.getenv('XDG_DATA_HOME');
    const data = makeDataDir('client-modes');
    setEnv('XDG_DATA_HOME', data.base);
    try {
        await withMode(null, async () => {
            await ompClient.syncStats(FAKE_OMP);
            const snapshot = await ompClient.readStats(FAKE_OMP, data.dbPath);
            eq(snapshot.v, 1);
            eq(snapshot.rows.length, fixtureSnapshot.rows.length);
        });
        await withMode('statsfail', async () => {
            eq(await rejectionCode(ompClient.syncStats(FAKE_OMP)), 'omp-failed');
            eq(await rejectionCode(ompClient.readStats(FAKE_OMP, data.dbPath)), 'omp-failed');
        });
        await withMode('statsunsupported', async () => {
            await ompClient.syncStats(FAKE_OMP);
            eq(await rejectionCode(ompClient.readStats(FAKE_OMP, data.dbPath)), 'stats-unsupported');
        });
        await withMode('statsempty', async () => {
            const snapshot = await ompClient.readStats(FAKE_OMP, data.dbPath);
            eq(snapshot.v, 1);
            eq(snapshot.rows, []);
            eq(snapshot.first, null);
        });
    } finally {
        setEnv('XDG_DATA_HOME', savedXdg);
    }
});

test('ompClient: cancelling kills the running process', async () => {
    await withMode('slow', async () => {
        const cancellable = new Gio.Cancellable();
        const started = Date.now();
        const promise = ompClient.syncStats(FAKE_OMP, cancellable)
            .then(() => 'resolved', error => error);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            cancellable.cancel();
            return GLib.SOURCE_REMOVE;
        });
        const result = await promise;
        ok(result !== 'resolved', 'syncStats must reject on cancellation');
        ok(Date.now() - started < 3000, 'cancellation must not wait for the fake sleep');
    });
});

// --- AnalyticsService -----------------------------------------------------

test('service: disabled has no snapshot, timer or process', async () => {
    const logPath = GLib.build_filenamev([TMP_ROOT, 'service-disabled.log']);
    removeFile(logPath);
    const savedLog = GLib.getenv('FAKE_OMP_LOG');
    const data = makeDataDir('service-disabled');
    const savedXdg = GLib.getenv('XDG_DATA_HOME');
    setEnv('XDG_DATA_HOME', data.base);
    setEnv('FAKE_OMP_LOG', logPath);
    const settings = new FakeSettings({'analytics-enabled': false});
    const service = new AnalyticsService({settings, onChange: () => {}});
    try {
        setMode(null);
        service.start();
        await sleep(100);
        const state = service.state;
        eq(state.enabled, false);
        eq(state.snapshot, null);
        eq(state.snapshotAt, 0);
        eq(state.error, null);
        eq(state.loading, false);
        eq(state.stale, false);
        eq(countLogLines(logPath), 0);
    } finally {
        service.stop();
        setEnv('FAKE_OMP_LOG', savedLog);
        setEnv('XDG_DATA_HOME', savedXdg);
    }
});

test('service: start refreshes, writes cache and refreshIfOlderThan respects age', async () => {
    removeFile(originalCachePath);
    const logPath = GLib.build_filenamev([TMP_ROOT, 'service-ok.log']);
    removeFile(logPath);
    const savedLog = GLib.getenv('FAKE_OMP_LOG');
    const savedXdg = GLib.getenv('XDG_DATA_HOME');
    const data = makeDataDir('service-ok');
    setEnv('XDG_DATA_HOME', data.base);
    setEnv('FAKE_OMP_LOG', logPath);
    const settings = new FakeSettings();
    const service = new AnalyticsService({settings, onChange: () => {}});
    try {
        await withMode(null, async () => {
            service.start();
            await waitFor(() => {
                const state = service.state;
                return !state.loading && state.snapshot !== null;
            });
            const state = service.state;
            eq(state.enabled, true);
            eq(state.error, null);
            eq(state.loading, false);
            eq(state.stale, false);
            ok(state.snapshotAt > 0);
            eq(state.snapshot.rows.length, fixtureSnapshot.rows.length);
            eq(countLogLines(logPath), 2);

            await waitFor(() => {
                if (!GLib.file_test(originalCachePath, GLib.FileTest.EXISTS))
                    return false;
                try {
                    JSON.parse(readText(originalCachePath));
                    return true;
                } catch {
                    return false;
                }
            });
            const cached = JSON.parse(readText(originalCachePath));
            eq(cached.version, 1);
            eq(typeof cached.at, 'number');
            eq(cached.snapshot.v, 1);
            ok(cached.snapshot.rows.length > 0);

            await service.refreshIfOlderThan(60000);
            await sleep(80);
            eq(countLogLines(logPath), 2, 'fresh snapshot must not spawn omp');

            await service.refresh();
            eq(countLogLines(logPath), 4, 'explicit refresh spawns sync and read');
        });
    } finally {
        service.stop();
        setEnv('FAKE_OMP_LOG', savedLog);
        setEnv('XDG_DATA_HOME', savedXdg);
    }
});

test('service: loads a cached snapshot and keeps it when reading fails', async () => {
    const savedXdg = GLib.getenv('XDG_DATA_HOME');
    const data = makeDataDir('service-cache');
    setEnv('XDG_DATA_HOME', data.base);
    const cachedSnapshot = {
        v: 1, now: 123, first: null,
        rows: [['24h', 'cached', 'model', 1, 10, 0, 0, 0, 1, 0, 0, 0]],
        hours: [], days: [], months: [],
    };
    writeText(originalCachePath, JSON.stringify({version: 1, at: 1000, snapshot: cachedSnapshot}));
    const settings = new FakeSettings();
    const service = new AnalyticsService({settings, onChange: () => {}});
    try {
        await withMode('statsunsupported', async () => {
            service.start();
            await waitFor(() => {
                const state = service.state;
                return !state.loading && state.error !== null && state.snapshot !== null;
            });
            const state = service.state;
            eq(state.snapshot.rows[0][1], 'cached');
            eq(state.snapshotAt, 1000);
            eq(state.error.code, 'stats-unsupported');
            eq(state.stale, true);
        });
    } finally {
        service.stop();
        setEnv('XDG_DATA_HOME', savedXdg);
    }
});

test('service: ignores invalid cache and reports stats-missing without a database', async () => {
    const savedXdg = GLib.getenv('XDG_DATA_HOME');
    const data = makeDataDir('service-missing', {withDb: false});
    setEnv('XDG_DATA_HOME', data.base);
    const badCaches = [
        '{not json',
        JSON.stringify({
            version: 1,
            at: 1,
            snapshot: {v: 1, now: 1, first: null, rows: [null], hours: [1], days: [], months: []},
        }),
    ];
    try {
        for (const bad of badCaches) {
            writeText(originalCachePath, bad);
            const settings = new FakeSettings();
            const service = new AnalyticsService({settings, onChange: () => {}});
            try {
                await withMode(null, async () => {
                    service.start();
                    await waitFor(() => {
                        const state = service.state;
                        return !state.loading && state.error !== null;
                    });
                    const state = service.state;
                    eq(state.snapshot, null);
                    eq(state.error.code, 'stats-missing');
                    eq(state.stale, false);
                });
            } finally {
                service.stop();
            }
        }
    } finally {
        setEnv('XDG_DATA_HOME', savedXdg);
    }
});

test('service: sync failure still reads the existing database and keeps the error', async () => {
    const savedXdg = GLib.getenv('XDG_DATA_HOME');
    const data = makeDataDir('service-syncfail');
    setEnv('XDG_DATA_HOME', data.base);
    removeFile(originalCachePath);
    const settings = new FakeSettings();
    const service = new AnalyticsService({settings, onChange: () => {}});
    try {
        await withMode('syncfail', async () => {
            service.start();
            await waitFor(() => {
                const state = service.state;
                return !state.loading && state.snapshot !== null;
            });
            const state = service.state;
            ok(state.snapshot.rows.length > 0);
            ok(state.error, 'sync error is kept');
            eq(state.error.code, 'omp-failed');
            eq(state.stale, true);
        });
    } finally {
        service.stop();
        setEnv('XDG_DATA_HOME', savedXdg);
    }
});

test('service: reacts to analytics-enabled, analytics-interval and omp-path', async () => {
    const savedXdg = GLib.getenv('XDG_DATA_HOME');
    const data = makeDataDir('service-settings');
    setEnv('XDG_DATA_HOME', data.base);
    removeFile(originalCachePath);
    const settings = new FakeSettings();
    const service = new AnalyticsService({settings, onChange: () => {}});
    try {
        await withMode(null, async () => {
            service.start();
            await waitFor(() => {
                const state = service.state;
                return !state.loading && state.snapshot !== null && state.error === null;
            });

            settings.values['analytics-enabled'] = false;
            settings.emit('analytics-enabled');
            let state = service.state;
            eq(state.enabled, false);
            eq(state.snapshot, null);
            eq(state.snapshotAt, 0);
            eq(state.error, null);
            eq(state.loading, false);
            eq(state.stale, false);

            settings.values['analytics-interval'] = 60;
            settings.emit('analytics-interval');

            settings.values['analytics-enabled'] = true;
            settings.emit('analytics-enabled');
            await waitFor(() => {
                const current = service.state;
                return !current.loading && current.snapshot !== null && current.error === null;
            });

            settings.values['omp-path'] = GLib.build_filenamev([TMP_ROOT, 'does-not-exist']);
            settings.emit('omp-path');
            await waitFor(() => {
                const current = service.state;
                return !current.loading && current.error !== null;
            });
            state = service.state;
            eq(state.error.code, 'not-found');
            ok(state.snapshot !== null, 'previous snapshot is kept');
            eq(state.stale, true);

            settings.values['omp-path'] = FAKE_OMP;
            settings.emit('omp-path');
            await waitFor(() => {
                const current = service.state;
                return !current.loading && current.error === null && current.snapshot !== null;
            });
        });
    } finally {
        service.stop();
        setEnv('XDG_DATA_HOME', savedXdg);
    }
});

test('service: stop cancels an in-flight refresh without recording an error', async () => {
    const savedXdg = GLib.getenv('XDG_DATA_HOME');
    const data = makeDataDir('service-stop');
    setEnv('XDG_DATA_HOME', data.base);
    removeFile(originalCachePath);
    const settings = new FakeSettings();
    const service = new AnalyticsService({settings, onChange: () => {}});
    try {
        setMode('slow');
        service.start();
        await waitFor(() => service.state.loading === true);
        const started = Date.now();
        service.stop();
        ok(Date.now() - started < 500, 'stop must be immediate');
        let state = service.state;
        eq(state.loading, false);
        eq(state.snapshot, null);
        eq(state.error, null);
        await sleep(150);
        state = service.state;
        eq(state.snapshot, null);
        eq(state.error, null);
    } finally {
        setMode(null);
        service.stop();
        setEnv('XDG_DATA_HOME', savedXdg);
    }
});

// --- runner ---------------------------------------------------------------

async function main() {
    try {
        for (const {name, fn} of tests) {
            total++;
            try {
                await fn();
                print(`ok - ${name}`);
            } catch (error) {
                failures++;
                printerr(`not ok - ${name}: ${error.message}`);
            }
        }
    } finally {
        restoreRealCache();
    }
    if (failures > 0) {
        printerr(`${failures} of ${total} tests failed`);
        imports.system.exit(1);
    }
    print(`${total} tests passed`);
}

await main();
