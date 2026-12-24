// Settings schema and preference contract tests: run with `gjs -m tests/settings.test.js`.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as i18n from '../omp-usage@campanelli/lib/i18n.js';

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

const here = GLib.filename_from_uri(import.meta.url)[0];
const repoDir = GLib.build_filenamev([GLib.path_get_dirname(here), '..']);
const sourceSchemaDir = GLib.build_filenamev([repoDir, 'omp-usage@campanelli', 'schemas']);
const sourceSchema = GLib.build_filenamev([
    sourceSchemaDir, 'org.gnome.shell.extensions.omp-usage.gschema.xml',
]);

const tmp = GLib.dir_make_tmp('omp-usage-settings-XXXXXX');
if (!tmp)
    throw new Error('cannot create temporary directory');

let settings = null;
let schema = null;

try {
    const schemaTmp = GLib.build_filenamev([tmp, 'schema']);
    GLib.mkdir_with_parents(schemaTmp, 0o700);
    const [readOk, schemaBytes] = GLib.file_get_contents(sourceSchema);
    if (!readOk)
        throw new Error(`cannot read ${sourceSchema}`);
    GLib.file_set_contents(GLib.build_filenamev([schemaTmp, 'schema.gschema.xml']), schemaBytes);

    const [spawnOk, stdout, stderr, status] = GLib.spawn_command_line_sync(
        `glib-compile-schemas --strict "${schemaTmp}"`);
    if (!spawnOk || status !== 0) {
        throw new Error(`glib-compile-schemas failed: ${new TextDecoder().decode(stdout)}${new TextDecoder().decode(stderr)}`);
    }

    const configDir = GLib.build_filenamev([tmp, 'config']);
    const keyfileDir = GLib.build_filenamev([configDir, 'glib-2.0', 'settings']);
    GLib.mkdir_with_parents(keyfileDir, 0o700);
    const keyfilePath = GLib.build_filenamev([keyfileDir, 'keyfile']);
    const keyfile = [
        '[org/gnome/shell/extensions/omp-usage]',
        'refresh-interval=120',
        "omp-path='/opt/bin/omp'",
        "language='pt_BR'",
        "panel-position='center'",
        'notify-usage=false',
        'notify-reset-expiry=false',
        'notified-state=\'{"usage":{"a":80}}\'',
        '',
    ].join('\n');
    GLib.file_set_contents(keyfilePath, keyfile);

    GLib.setenv('XDG_CONFIG_HOME', configDir, true);
    GLib.setenv('GSETTINGS_BACKEND', 'keyfile', true);

    const source = Gio.SettingsSchemaSource.new_from_directory(
        schemaTmp, Gio.SettingsSchemaSource.get_default(), false);
    schema = source.lookup('org.gnome.shell.extensions.omp-usage', true);
    ok(schema, 'schema compiles and is found');
    settings = new Gio.Settings({settings_schema: schema});
} catch (e) {
    printerr(`setup failed: ${e.message}`);
    GLib.spawn_command_line_sync(`rm -rf "${tmp}"`);
    imports.system.exit(1);
}

try {
    test('schema keeps the seven existing keys and adds eleven new keys', () => {
        eq(schema.list_keys().sort(), [
            'analytics-enabled',
            'analytics-interval',
            'analytics-period',
            'compact-numbers',
            'hidden-providers',
            'hide-account-ids',
            'language',
            'notified-state',
            'notify-reset-expiry',
            'notify-usage',
            'omp-path',
            'panel-metric-style',
            'panel-position',
            'refresh-interval',
            'show-model-breakdown',
            'show-panel-cost',
            'show-panel-tokens',
            'show-subscriptions',
        ]);
    });

    test('keyfile values for the seven existing keys are read unchanged', () => {
        eq(settings.get_int('refresh-interval'), 120);
        eq(settings.get_string('omp-path'), '/opt/bin/omp');
        eq(settings.get_string('language'), 'pt_BR');
        eq(settings.get_string('panel-position'), 'center');
        eq(settings.get_boolean('notify-usage'), false);
        eq(settings.get_boolean('notify-reset-expiry'), false);
        eq(settings.get_string('notified-state'), '{"usage":{"a":80}}');
    });

    test('new keys use the documented defaults', () => {
        eq(settings.get_boolean('show-subscriptions'), true);
        eq(settings.get_boolean('show-panel-tokens'), false);
        eq(settings.get_boolean('show-panel-cost'), false);
        eq(settings.get_string('panel-metric-style'), 'icon');
        eq(settings.get_boolean('compact-numbers'), true);
        eq(settings.get_boolean('hide-account-ids'), false);
        eq(settings.get_boolean('analytics-enabled'), true);
        eq(settings.get_string('analytics-period'), '7d');
        eq(settings.get_int('analytics-interval'), 300);
        eq(settings.get_boolean('show-model-breakdown'), true);
        eq(settings.get_strv('hidden-providers'), []);
    });

    test('new keys accept the documented values', () => {
        settings.set_string('panel-metric-style', 'text');
        eq(settings.get_string('panel-metric-style'), 'text');
        settings.set_string('panel-metric-style', 'icon');

        settings.set_string('analytics-period', '24h');
        settings.set_string('analytics-period', '30d');
        settings.set_string('analytics-period', 'all');
        eq(settings.get_string('analytics-period'), 'all');
        settings.set_string('analytics-period', '7d');

        settings.set_int('analytics-interval', 60);
        eq(settings.get_int('analytics-interval'), 60);
        settings.set_int('analytics-interval', 3600);
        eq(settings.get_int('analytics-interval'), 3600);
        settings.set_int('analytics-interval', 300);

        settings.set_strv('hidden-providers', ['anthropic', 'opencode-go']);
        eq(settings.get_strv('hidden-providers'), ['anthropic', 'opencode-go']);
        settings.set_strv('hidden-providers', []);
    });

    test('i18n: new preference, analytics and overview keys exist in en and pt_BR', () => {
        const keys = [
            'tabOverview', 'tabLimits', 'tabAnalytics',
            'period24h', 'period7d', 'period30d', 'periodAll',
            'period24hLong', 'period7dLong', 'period30dLong', 'periodAllLong',
            'sinceDate', 'tokens', 'costEstimate', 'costNotBilled',
            'cacheRate', 'cacheSavings', 'requests',
            'inputTokens', 'outputTokens', 'cacheRead', 'cacheWrite',
            'byProvider', 'byModel', 'otherModels', 'noPrice', 'unpricedNote',
            'hiddenProviders', 'chartLabel', 'analyticsEmpty', 'analyticsStale',
            'errorStats', 'errorStatsUnsupported', 'errorStatsMissing',
            'showDetails', 'hideDetails', 'savedResetSummary',
            'panelTokens', 'panelCost',
            'prefsPageAppearance', 'prefsPageAnalytics', 'prefsPageGeneral',
            'prefsGroupPanel', 'prefsGroupPopup', 'prefsGroupProviders',
            'prefsGroupNotifications',
            'prefsShowSubscriptions', 'prefsShowTokens', 'prefsShowCost',
            'prefsMetricStyle', 'metricIcon', 'metricText',
            'prefsCompactNumbers', 'prefsHideIds', 'prefsHideIdsSubtitle',
            'prefsAnalyticsEnabled', 'prefsAnalyticsEnabledSubtitle',
            'prefsDefaultPeriod', 'prefsAnalyticsInterval',
            'prefsModelBreakdown', 'prefsProvidersEmpty',
        ];
        const dicts = i18n.dicts();
        for (const lang of ['en', 'pt_BR']) {
            for (const key of keys)
                ok(typeof dicts[lang][key] === 'string' && dicts[lang][key].length > 0,
                    `${lang} missing key ${key}`);
        }
        eq(Object.keys(dicts.en).sort(), Object.keys(dicts.pt_BR).sort(),
            'en and pt_BR keys must match');
        eq(dicts.pt_BR.tabAnalytics, 'Análise');
        eq(dicts.pt_BR.periodAll, 'Tudo');
        eq(dicts.pt_BR.costEstimate, 'Estimativa equivalente em API');
        eq(dicts.en.prefsProvidersEmpty,
            'Providers appear after the first statistics update.');
    });
} finally {
    GLib.spawn_command_line_sync(`rm -rf "${tmp}"`);
}

if (failures > 0) {
    printerr(`${failures}/${total} tests failed`);
    imports.system.exit(1);
}
print(`${total} tests passed`);
