import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {createTranslator} from './lib/i18n.js';
import * as model from './lib/model.js';

const LANGUAGE_VALUES = ['system', 'en', 'pt_BR'];
const LANGUAGE_KEYS = ['langSystem', 'langEnglish', 'langPortuguese'];
const POSITION_VALUES = ['left', 'center', 'right'];
const POSITION_KEYS = ['positionLeft', 'positionCenter', 'positionRight'];
const PERIOD_VALUES = ['24h', '7d', '30d', 'all'];
const PERIOD_KEYS = ['period24hLong', 'period7dLong', 'period30dLong', 'periodAllLong'];
const METRIC_STYLE_VALUES = ['icon', 'text'];
const METRIC_STYLE_KEYS = ['metricIcon', 'metricText'];

function cacheProviders() {
    try {
        const path = GLib.build_filenamev([
            GLib.get_user_cache_dir(), 'omp-usage@campanelli', 'analytics.json',
        ]);
        const [ok, bytes] = GLib.file_get_contents(path);
        if (!ok)
            return [];
        const data = JSON.parse(new TextDecoder().decode(bytes));
        const ids = new Set();
        const add = value => {
            const id = typeof value === 'string' ? value : value?.provider ?? value?.id;
            if (typeof id === 'string' && id)
                ids.add(id);
        };
        const snapshots = [data?.snapshot, data];
        for (const source of snapshots) {
            if (!source || typeof source !== 'object')
                continue;
            if (Array.isArray(source.rows)) {
                for (const row of source.rows) {
                    if (Array.isArray(row))
                        add(row[1]);
                    else if (row && typeof row === 'object')
                        add(row.provider);
                }
            }
            if (Array.isArray(source.providers)) {
                for (const provider of source.providers)
                    add(provider);
            }
        }
        return [...ids].sort((a, b) => a.localeCompare(b));
    } catch {
        return [];
    }
}

export default class OmpUsagePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(680, 560);
        window.search_enabled = true;

        const systemLanguages = GLib.get_language_names();
        let t = createTranslator(settings.get_string('language'), systemLanguages);
        const updateTranslator = () => {
            t = createTranslator(settings.get_string('language'), systemLanguages);
        };
        let updating = false;

        const pages = [];
        const groups = [];
        const rows = [];
        const combos = [];

        const addPage = titleKey => {
            const page = new Adw.PreferencesPage({title: t(titleKey)});
            window.add(page);
            pages.push({page, titleKey});
            return page;
        };

        const addGroup = (page, titleKey = null) => {
            const group = new Adw.PreferencesGroup();
            if (titleKey) {
                group.title = t(titleKey);
                groups.push({group, titleKey});
            }
            page.add(group);
            return group;
        };

        const addRow = (group, row, titleKey, subtitleKey = null) => {
            group.add(row);
            rows.push({row, titleKey, subtitleKey});
            return row;
        };

        const addSwitch = (group, key, titleKey, subtitleKey = null) => {
            const row = new Adw.SwitchRow({title: t(titleKey)});
            if (subtitleKey)
                row.subtitle = t(subtitleKey);
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            return addRow(group, row, titleKey, subtitleKey);
        };

        const addSpin = (group, key, titleKey, subtitleKey, {lower, upper, step, pageStep}) => {
            const row = new Adw.SpinRow({
                title: t(titleKey),
                adjustment: new Gtk.Adjustment({
                    lower,
                    upper,
                    step_increment: step,
                    page_increment: pageStep,
                    value: settings.get_int(key),
                }),
            });
            if (subtitleKey)
                row.subtitle = t(subtitleKey);
            row.connect('notify::value', () => {
                if (updating)
                    return;
                const value = Math.max(lower, Math.min(upper, Math.round(row.value)));
                if (settings.get_int(key) !== value)
                    settings.set_int(key, value);
            });
            return addRow(group, row, titleKey, subtitleKey);
        };

        const addCombo = (group, key, titleKey, subtitleKey, values, labelKeys, fallback) => {
            const row = new Adw.ComboRow({title: t(titleKey)});
            if (subtitleKey)
                row.subtitle = t(subtitleKey);
            const fill = () => {
                row.set_model(Gtk.StringList.new(labelKeys.map(k => t(k))));
            };
            fill();
            updating = true;
            row.selected = Math.max(0, values.indexOf(settings.get_string(key)));
            updating = false;
            row.connect('notify::selected', () => {
                if (updating)
                    return;
                const value = values[row.selected] ?? fallback;
                if (settings.get_string(key) !== value)
                    settings.set_string(key, value);
            });
            addRow(group, row, titleKey, subtitleKey);
            combos.push({row, fill, values, key});
            return row;
        };

        // Appearance page.
        const appearancePage = addPage('prefsPageAppearance');

        const panelGroup = addGroup(appearancePage, 'prefsGroupPanel');
        addCombo(panelGroup, 'panel-position', 'prefsPositionTitle', 'prefsPositionSubtitle',
            POSITION_VALUES, POSITION_KEYS, 'right');
        addSwitch(panelGroup, 'show-subscriptions', 'prefsShowSubscriptions');
        addSwitch(panelGroup, 'show-panel-tokens', 'prefsShowTokens');
        addSwitch(panelGroup, 'show-panel-cost', 'prefsShowCost');
        addCombo(panelGroup, 'panel-metric-style', 'prefsMetricStyle', null,
            METRIC_STYLE_VALUES, METRIC_STYLE_KEYS, 'icon');

        const popupGroup = addGroup(appearancePage, 'prefsGroupPopup');
        addSwitch(popupGroup, 'compact-numbers', 'prefsCompactNumbers');
        addSwitch(popupGroup, 'hide-account-ids', 'prefsHideIds', 'prefsHideIdsSubtitle');

        // Analytics page.
        const analyticsPage = addPage('prefsPageAnalytics');

        const analyticsGroup = addGroup(analyticsPage);
        addSwitch(analyticsGroup, 'analytics-enabled', 'prefsAnalyticsEnabled',
            'prefsAnalyticsEnabledSubtitle');
        addCombo(analyticsGroup, 'analytics-period', 'prefsDefaultPeriod', null,
            PERIOD_VALUES, PERIOD_KEYS, '7d');
        addSpin(analyticsGroup, 'analytics-interval', 'prefsAnalyticsInterval', null,
            {lower: 60, upper: 3600, step: 10, pageStep: 60});
        addSwitch(analyticsGroup, 'show-model-breakdown', 'prefsModelBreakdown');

        const providersGroup = addGroup(analyticsPage, 'prefsGroupProviders');
        const hidden = new Set(settings.get_strv('hidden-providers'));
        const providers = new Set([...cacheProviders(), ...hidden]);
        let updatingProviders = false;
        let providersEmptyLabel = null;
        if (providers.size === 0) {
            providersEmptyLabel = new Gtk.Label({
                label: t('prefsProvidersEmpty'),
                xalign: 0,
                wrap: true,
                style_class: 'omp-dim',
            });
            providersGroup.add(providersEmptyLabel);
        } else {
            for (const provider of [...providers].sort((a, b) => a.localeCompare(b))) {
                const row = new Adw.SwitchRow({
                    title: model.providerName(provider),
                    active: !hidden.has(provider),
                });
                row.connect('notify::active', () => {
                    if (updatingProviders)
                        return;
                    const next = new Set(settings.get_strv('hidden-providers'));
                    if (row.active)
                        next.delete(provider);
                    else
                        next.add(provider);
                    const value = [...next].sort((a, b) => a.localeCompare(b));
                    if (JSON.stringify(settings.get_strv('hidden-providers')) !== JSON.stringify(value))
                        settings.set_strv('hidden-providers', value);
                });
                providersGroup.add(row);
            }
        }

        // General page.
        const generalPage = addPage('prefsPageGeneral');

        const generalGroup = addGroup(generalPage);
        addSpin(generalGroup, 'refresh-interval', 'prefsIntervalTitle', 'prefsIntervalSubtitle',
            {lower: 30, upper: 3600, step: 10, pageStep: 60});
        addCombo(generalGroup, 'language', 'prefsLanguageTitle', 'prefsLanguageSubtitle',
            LANGUAGE_VALUES, LANGUAGE_KEYS, 'system');

        const pathRow = new Adw.EntryRow({
            title: t('prefsPathTitle'),
            text: settings.get_string('omp-path'),
            show_apply_button: true,
        });
        pathRow.set_tooltip_text(t('prefsPathTooltip'));
        pathRow.connect('apply', () => {
            const value = pathRow.text.trim();
            if (settings.get_string('omp-path') !== value)
                settings.set_string('omp-path', value);
        });
        addRow(generalGroup, pathRow, 'prefsPathTitle', null);

        const notificationsGroup = addGroup(generalPage, 'prefsGroupNotifications');
        addSwitch(notificationsGroup, 'notify-usage', 'prefsNotifyUsageTitle',
            'prefsNotifyUsageSubtitle');
        addSwitch(notificationsGroup, 'notify-reset-expiry', 'prefsNotifyExpiryTitle',
            'prefsNotifyExpirySubtitle');

        const applyLanguage = () => {
            updateTranslator();
            updating = true;
            updatingProviders = true;
            for (const {page, titleKey} of pages)
                page.title = t(titleKey);
            for (const {group, titleKey} of groups)
                group.title = t(titleKey);
            for (const {row, titleKey, subtitleKey} of rows) {
                row.set_title(t(titleKey));
                if (subtitleKey)
                    row.set_subtitle(t(subtitleKey));
            }
            pathRow.set_tooltip_text(t('prefsPathTooltip'));
            providersEmptyLabel?.set_label(t('prefsProvidersEmpty'));
            for (const {row, fill, values, key} of combos) {
                fill();
                row.selected = Math.max(0, values.indexOf(settings.get_string(key)));
            }
            updatingProviders = false;
            updating = false;
        };

        const languageHandler = settings.connect('changed::language', applyLanguage);
        window.connect('close-request', () => {
            settings.disconnect(languageHandler);
            return false;
        });
    }
}
