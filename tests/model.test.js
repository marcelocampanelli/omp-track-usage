// Pure model tests: run with `gjs -m tests/model.test.js`.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as model from '../omp-usage@campanelli/lib/model.js';
import * as i18n from '../omp-usage@campanelli/lib/i18n.js';
import * as providerIcons from '../omp-usage@campanelli/lib/providerIcons.js';

let failures = 0;
let total = 0;

function test(name, fn) {
    total++;
    try {
        fn();
        print(`ok - ${name}`);
    } catch (e) {
        failures++;
        printerr(`not ok - ${name}: ${e.message}`);
    }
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

function approx(actual, expected, epsilon = 1e-9) {
    if (typeof actual !== 'number' || Math.abs(actual - expected) > epsilon)
        throw new Error(`expected ~${expected}, got ${actual}`);
}

function fixture(name) {
    const here = GLib.filename_from_uri(import.meta.url)[0];
    const dir = GLib.path_get_dirname(here);
    const path = GLib.build_filenamev([dir, 'fixtures', name]);
    const [success, bytes] = GLib.file_get_contents(path);
    if (!success)
        throw new Error(`cannot read ${path}`);
    return JSON.parse(new TextDecoder().decode(bytes));
}

const usage = fixture('usage.json');

test('panel entries: 5h percentage per provider from fixture', () => {
    const entries = model.panelEntries(usage);
    eq(entries.map(e => e.provider), ['anthropic', 'openai-codex', 'opencode-go']);
    eq(entries.map(e => e.fraction), [0.04, 0.04, 0.01]);
    eq(entries.map(e => e.severity), ['ok', 'ok', 'ok']);
});

test('panel entries: selects 5h shared limit, highest across accounts', () => {
    const data = {
        reports: [
            {
                provider: 'anthropic',
                limits: [
                    {id: 'model', scope: {shared: false, modelId: 'opus'}, amount: {usedFraction: 0.9}},
                    {id: 'a:5h', scope: {shared: true, windowId: '5h'}, amount: {usedFraction: 0.10}},
                ],
            },
            {
                provider: 'anthropic',
                limits: [
                    {id: 'a:5h', scope: {shared: true, windowId: '5h'}, amount: {usedFraction: 0.35}},
                ],
            },
        ],
    };
    const entries = model.panelEntries(data);
    eq(entries.length, 1);
    approx(entries[0].fraction, 0.35);
});

test('panel entries: no 5h window falls back to shortest duration', () => {
    const data = {
        reports: [
            {
                provider: 'opencode-go',
                limits: [
                    {id: 'weekly', scope: {shared: true, windowId: '7d'}, window: {durationMs: 604800000}, amount: {usedFraction: 0.20}},
                    {id: 'monthly', scope: {shared: true, windowId: 'monthly'}, amount: {usedFraction: 0.50}},
                ],
            },
        ],
    };
    const entries = model.panelEntries(data);
    approx(entries[0].fraction, 0.20);
});

test('panel entries: provider with no limits is skipped', () => {
    eq(model.panelEntries({reports: [{provider: 'x', limits: []}]}), []);
});

test('usedFraction fallbacks and null', () => {
    approx(model.usedFraction({usedFraction: 0.4}), 0.4);
    approx(model.usedFraction({used: 30, limit: 100, unit: 'tokens'}), 0.3);
    approx(model.usedFraction({unit: 'percent', used: 25}), 0.25);
    approx(model.usedFraction({remainingFraction: 0.7}), 0.3);
    eq(model.usedFraction({unit: 'tokens', used: 5}), null);
    eq(model.usedFraction({}), null);
    eq(model.usedFraction(undefined), null);
    eq(model.usedFraction({usedFraction: 1.5}), 1);
});

test('severity thresholds and statuses', () => {
    eq(model.severity({amount: {usedFraction: 0.79}}), 'ok');
    eq(model.severity({amount: {usedFraction: 0.80}}), 'warning');
    eq(model.severity({amount: {usedFraction: 0.95}}), 'critical');
    eq(model.severity({amount: {usedFraction: 0.1}, status: 'exhausted'}), 'critical');
    eq(model.severity({amount: {usedFraction: 0.1}, status: 'warning'}), 'warning');
    eq(model.severity({amount: {}}), 'unknown');
});

test('formatDuration: two largest units, zero second unit omitted', () => {
    eq(model.formatDuration(5 * 86400000 + 23 * 3600000), '5d23h');
    eq(model.formatDuration(4 * 3600000 + 41 * 60000), '4h41m');
    eq(model.formatDuration(5 * 60000 + 22 * 1000), '5m22s');
    eq(model.formatDuration(24 * 86400000), '24d');
    eq(model.formatDuration(0), '0s');
    eq(model.formatDuration(-5), '0s');
    eq(model.formatDuration(undefined), '0s');
});

test('formatAmount', () => {
    eq(model.formatAmount({used: 5, limit: 10, unit: 'tokens'}), '5 / 10 tokens');
    eq(model.formatAmount({used: 5, unit: 'tokens'}), '5 tokens');
    eq(model.formatAmount({used: 1.5, limit: 3, unit: 'usd'}), '$1.5 / $3');
    eq(model.formatAmount({used: 50, limit: 100, unit: 'percent'}), '');
    eq(model.formatAmount({used: 50, unit: 'unknown'}), '');
    eq(model.formatAmount(undefined), '');
});

test('formatDate: today shows time only, within week weekday, else day/month', () => {
    const now = new Date(2026, 11, 24, 17, 0).getTime(); // Thu 24 Dec 2026 17:00 local
    const sameDay = new Date(2026, 11, 24, 21, 36).getTime();
    eq(model.formatDate(sameDay, now, 'en'), '21:36');
    eq(model.formatDate(sameDay, now, 'pt_BR'), '21:36');
    const twoDays = new Date(2026, 11, 26, 4, 53).getTime(); // Sat
    eq(model.formatDate(twoDays, now, 'en'), 'Sat 04:53');
    eq(model.formatDate(twoDays, now, 'pt_BR'), 'sáb 04:53');
    const later = new Date(2027, 0, 5, 9, 5).getTime();
    eq(model.formatDate(later, now, 'en'), '05/01 09:05');
});

test('usage alerts: 79→81→82→96→10→81 yields 80, 95, 80', () => {
    const fractions = [0.79, 0.81, 0.82, 0.96, 0.10, 0.81];
    let state = {};
    const emitted = [];
    for (const fraction of fractions) {
        const data = {
            reports: [{
                provider: 'anthropic',
                metadata: {credentialId: 1, email: 'user@example.com'},
                limits: [{
                    id: 'anthropic:5h',
                    label: 'Claude 5 Hour',
                    scope: {windowId: '5h', shared: true},
                    window: {resetsAt: 2000},
                    amount: {usedFraction: fraction},
                    status: 'ok',
                }],
            }],
        };
        const result = model.usageAlerts(data, state);
        state = result.state;
        for (const alert of result.alerts)
            emitted.push(alert.level);
    }
    eq(emitted, [80, 95, 80]);
});

test('usage alerts: keys survive a report missing from a later response', () => {
    const report = fraction => ({
        reports: [{
            provider: 'anthropic',
            metadata: {credentialId: 1},
            limits: [{id: 'anthropic:5h', scope: {windowId: '5h'}, amount: {usedFraction: fraction}}],
        }],
    });
    const first = model.usageAlerts(report(0.96), {});
    eq(first.alerts.length, 1);
    const missing = model.usageAlerts({reports: []}, first.state);
    eq(missing.alerts.length, 0);
    ok(missing.state['anthropic|1|anthropic:5h'] === 95, 'state key kept');
    const again = model.usageAlerts(report(0.96), missing.state);
    eq(again.alerts.length, 0, 'still 95, no duplicate alert');
});

test('expiry alerts: 12h alerts once, 32h does not, passed expiry drops state', () => {
    const now = 1000000000000;
    const make = msFromNow => ({
        reports: [{
            provider: 'anthropic',
            metadata: {credentialId: 1, email: 'user@example.com'},
            resetCredits: {
                credits: [
                    {id: 'c1', title: 'Reset', status: 'available', expiresAt: new Date(now + msFromNow).toISOString()},
                ],
            },
        }],
    });

    const twelveHours = 12 * 3600000;
    const first = model.expiryAlerts(make(twelveHours), {}, now);
    eq(first.alerts.length, 1);
    eq(first.alerts[0].creditId, 'c1');
    const second = model.expiryAlerts(make(twelveHours), first.state, now + 1000);
    eq(second.alerts.length, 0, 'second call does not re-alert');

    const thirtyTwoHours = 32 * 3600000;
    const far = model.expiryAlerts(make(thirtyTwoHours), {}, now);
    eq(far.alerts.length, 0);
    eq(far.state, {});

    // Once the expiry timestamp has passed, the state entry is dropped.
    const afterExpiry = model.expiryAlerts(make(twelveHours), first.state, now + twelveHours + 1);
    eq(afterExpiry.alerts.length, 0);
    eq(afterExpiry.state, {});
    // An already-past expiry is never alerted.
    const alreadyPast = model.expiryAlerts(make(-1000), {}, now);
    eq(alreadyPast.alerts.length, 0);
    eq(alreadyPast.state, {});
});

test('pickCredit: Anthropic requires nextCreditId, Codex picks soonest expiry', () => {
    const anthropic = {
        provider: 'anthropic',
        redeemableCount: 1,
        credits: [{id: 'c1', usable: true, status: 'available', expiresAt: '2030-01-01T00:00:00Z'}],
    };
    eq(model.pickCredit(anthropic), null);

    const anthropicOffered = {
        provider: 'anthropic',
        redeemableCount: 1,
        nextCreditId: 'c2',
        credits: [
            {id: 'c1', usable: true, status: 'available', expiresAt: '2030-01-01T00:00:00Z'},
            {id: 'c2', usable: true, status: 'available', expiresAt: '2030-02-01T00:00:00Z'},
        ],
    };
    eq(model.pickCredit(anthropicOffered)?.id, 'c2');

    const codex = {
        provider: 'openai-codex',
        redeemableCount: 1,
        credits: [
            {id: 'late', usable: true, status: 'available', expiresAt: '2030-03-01T00:00:00Z'},
            {id: 'soon', usable: true, status: 'available', expiresAt: '2030-02-01T00:00:00Z'},
        ],
    };
    eq(model.pickCredit(codex)?.id, 'soon');

    eq(model.pickCredit({...codex, redeemableCount: 0}), null);
    eq(model.pickCredit({...codex, error: 'boom'}), null);
    eq(model.pickCredit(null), null);
    eq(model.pickCredit({...codex, credits: [{id: 'x', usable: false}]}), null);
});

test('activeCredits and canRedeem', () => {
    const now = Date.parse('2026-12-24T16:00:00Z');
    const anthropic = usage.reports[0];
    eq(model.activeCredits(anthropic, now).map(c => c.id), ['full-reset-test']);
    eq(model.canRedeem(anthropic), true);

    const report = {
        metadata: {credentialId: 1},
        resetCredits: {
            availableCount: 2,
            redeemableCount: 1,
            credits: [
                {id: 'redeemed', status: 'redeemed', expiresAt: '2026-12-25T00:00:00Z'},
                {id: 'expired', status: 'expired', expiresAt: '2026-12-25T00:00:00Z'},
                {id: 'past', status: 'available', expiresAt: '2026-12-24T15:00:00Z'},
                {id: 'zero', status: 'available', remainingCount: 0, expiresAt: '2026-12-25T00:00:00Z'},
                {id: 'live', status: 'available', remainingCount: 1, expiresAt: '2026-12-25T00:00:00Z'},
            ],
        },
    };
    eq(model.activeCredits(report, now).map(c => c.id), ['live']);
    eq(model.canRedeem(report), true);
    eq(model.canRedeem({...report, resetCredits: {...report.resetCredits, redeemableCount: 0}}), false);
    eq(model.canRedeem({resetCredits: {redeemableCount: 1}, metadata: {}}), false);
});

test('i18n: en and pt_BR have identical keys', () => {
    const dicts = i18n.dicts();
    const enKeys = Object.keys(dicts.en).sort();
    const ptKeys = Object.keys(dicts.pt_BR).sort();
    eq(ptKeys, enKeys);
    ok(enKeys.length > 50, 'dictionary populated');
});

test('i18n: language selection and interpolation', () => {
    const pt = i18n.createTranslator('pt_BR');
    eq(pt('usedLeft', {used: 4, left: 96}), '4% usado · 96% restante');
    const en = i18n.createTranslator('en');
    eq(en('usedLeft', {used: 4, left: 96}), '4% used · 96% left');
    eq(i18n.createTranslator('system', ['pt_BR.UTF-8'])('usedLeft', {used: 4, left: 96}),
        '4% usado · 96% restante');
    eq(i18n.createTranslator('system', ['en_US.UTF-8'])('usedLeft', {used: 4, left: 96}),
        '4% used · 96% left');
    eq(en('missingKey'), 'missingKey');
});

test('i18n: windowLabel localizes generic windows, keeps per-model labels', () => {
    const t = i18n.createTranslator('pt_BR');
    eq(i18n.windowLabel(t, {window: {id: '5h'}, scope: {windowId: '5h', shared: true}}), 'Janela atual (5h)');
    eq(i18n.windowLabel(t, {window: {id: '7d'}, scope: {windowId: '7d', shared: true}}), 'Semanal');
    eq(i18n.windowLabel(t, {window: {id: 'monthly'}, scope: {windowId: 'monthly', shared: true}}), 'Mensal');
    eq(i18n.windowLabel(t, {label: 'Claude Opus', scope: {windowId: '7d', shared: true, modelId: 'opus'}}), 'Claude Opus');
});

test('provider and account labels', () => {
    eq(model.providerName('openai-codex'), 'OpenAI Codex');
    eq(model.providerName('custom'), 'custom');
    eq(model.shortName('opencode-go'), 'Go');
    eq(model.accountLabel({email: 'a@b.c', accountId: 'x'}), 'a@b.c');
    eq(model.accountLabel({}), null);
});

test('accountName: identifier order and hidden fallback', () => {
    const fallback = 'Account 7';
    eq(model.accountName({email: 'a@b.c', accountId: 'x', projectId: 'p'}, {fallback}), 'a@b.c');
    eq(model.accountName({accountId: 'x', projectId: 'p'}, {fallback}), 'x');
    eq(model.accountName({projectId: 'p'}, {fallback}), 'p');
    eq(model.accountName({}, {fallback}), fallback);
    eq(model.accountName(null, {fallback}), fallback);
    eq(model.accountName({email: 'a@b.c', accountId: 'x'}, {hidden: true, fallback}), fallback);
    eq(model.accountName({email: 'a@b.c'}, {hidden: true, fallback}), fallback);
    eq(model.accountName({email: 'a@b.c'}), 'a@b.c');
    eq(model.accountName({}), null);
});

test('parseNotifiedState tolerates invalid JSON', () => {
    eq(model.parseNotifiedState('not json'), {usage: {}, expiry: {}});
    eq(model.parseNotifiedState('{"usage":{"a":80}}'), {usage: {a: 80}, expiry: {}});
});

function iconsDir() {
    const here = GLib.filename_from_uri(import.meta.url)[0];
    return GLib.build_filenamev([GLib.path_get_dirname(here), '..', 'omp-usage@campanelli', 'icons']);
}

function iconFiles() {
    const enumerator = Gio.File.new_for_path(iconsDir()).enumerate_children(
        'standard::name', Gio.FileQueryInfoFlags.NONE, null);
    const names = [];
    let info;
    while ((info = enumerator.next_file(null)) !== null)
        names.push(info.get_name());
    enumerator.close(null);
    return names.filter(name => name.endsWith('-symbolic.svg') && !name.startsWith('metric-')).sort();
}

test('provider icons: every provider maps to an existing unique icon file', () => {
    const files = new Set(iconFiles());
    const used = new Set();
    for (const id of Object.keys(providerIcons.PROVIDER_ICONS)) {
        const file = providerIcons.providerIconFile(id);
        ok(files.has(file), `missing icon file for ${id}: ${file}`);
        used.add(file);
    }
    eq([...used].sort(), [...files].sort());
});

test('provider icons: SVGs recolor as symbolic icons', () => {
    const dir = iconsDir();
    for (const name of iconFiles()) {
        const [read, bytes] = GLib.file_get_contents(GLib.build_filenamev([dir, name]));
        ok(read, `cannot read ${name}`);
        const svg = new TextDecoder().decode(bytes);
        ok(!/stroke=|fill="none"|<mask|<style/.test(svg), `${name} uses unsupported SVG features`);
    }
});

test('provider icons: aliases and unknown providers', () => {
    eq(providerIcons.providerIconFile('opencode-go'), 'opencode-symbolic.svg');
    eq(providerIcons.providerIconFile('llama.cpp'), 'llama-cpp-symbolic.svg');
    eq(providerIcons.providerIconFile('kimi-code-global'), 'kimi-code-symbolic.svg');
    eq(providerIcons.providerIconFile('custom'), null);
    eq(providerIcons.providerIconFile('constructor'), null);
});

if (failures > 0) {
    printerr(`${failures}/${total} tests failed`);
    imports.system.exit(1);
}
print(`${total} tests passed`);
