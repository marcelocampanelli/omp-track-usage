import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {createTranslator} from './lib/i18n.js';

const LANGUAGE_VALUES = ['system', 'en', 'pt_BR'];
const POSITION_VALUES = ['left', 'center', 'right'];

export default class OmpUsagePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(680, 560);
        window.search_enabled = true;

        let t = createTranslator(settings.get_string('language'));
        const updateTranslator = () => {
            t = createTranslator(settings.get_string('language'));
        };
        let updating = false;

        const page = new Adw.PreferencesPage();
        window.add(page);

        const group = new Adw.PreferencesGroup();
        page.add(group);

        const rows = [];
        const addRow = (row, titleKey, subtitleKey = null) => {
            group.add(row);
            rows.push({row, titleKey, subtitleKey});
            return row;
        };

        // Refresh interval in seconds.
        const intervalRow = new Adw.SpinRow({
            title: t('prefsIntervalTitle'),
            subtitle: t('prefsIntervalSubtitle'),
            adjustment: new Gtk.Adjustment({
                lower: 30,
                upper: 3600,
                step_increment: 10,
                page_increment: 60,
                value: settings.get_int('refresh-interval'),
            }),
        });
        intervalRow.connect('notify::value', () => {
            if (updating)
                return;
            const value = Math.max(30, Math.min(3600, Math.round(intervalRow.value)));
            if (settings.get_int('refresh-interval') !== value)
                settings.set_int('refresh-interval', value);
        });
        addRow(intervalRow, 'prefsIntervalTitle', 'prefsIntervalSubtitle');

        // Language.
        const languageRow = new Adw.ComboRow({
            title: t('prefsLanguageTitle'),
            subtitle: t('prefsLanguageSubtitle'),
        });
        const fillLanguageModel = () => {
            languageRow.set_model(Gtk.StringList.new([
                t('langSystem'), t('langEnglish'), t('langPortuguese'),
            ]));
        };
        fillLanguageModel();
        updating = true;
        languageRow.selected = Math.max(0, LANGUAGE_VALUES.indexOf(settings.get_string('language')));
        updating = false;
        languageRow.connect('notify::selected', () => {
            if (updating)
                return;
            const value = LANGUAGE_VALUES[languageRow.selected] ?? 'system';
            if (settings.get_string('language') !== value)
                settings.set_string('language', value);
        });
        addRow(languageRow, 'prefsLanguageTitle', 'prefsLanguageSubtitle');

        // Top bar position.
        const positionRow = new Adw.ComboRow({
            title: t('prefsPositionTitle'),
            subtitle: t('prefsPositionSubtitle'),
        });
        const fillPositionModel = () => {
            positionRow.set_model(Gtk.StringList.new([
                t('positionLeft'), t('positionCenter'), t('positionRight'),
            ]));
        };
        fillPositionModel();
        updating = true;
        positionRow.selected = Math.max(0, POSITION_VALUES.indexOf(settings.get_string('panel-position')));
        updating = false;
        positionRow.connect('notify::selected', () => {
            if (updating)
                return;
            const value = POSITION_VALUES[positionRow.selected] ?? 'right';
            if (settings.get_string('panel-position') !== value)
                settings.set_string('panel-position', value);
        });
        addRow(positionRow, 'prefsPositionTitle', 'prefsPositionSubtitle');

        // Path to omp.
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
        addRow(pathRow, 'prefsPathTitle', null);

        // Notification toggles.
        const usageSwitch = new Adw.SwitchRow({
            title: t('prefsNotifyUsageTitle'),
            subtitle: t('prefsNotifyUsageSubtitle'),
            active: settings.get_boolean('notify-usage'),
        });
        usageSwitch.connect('notify::active', () => {
            if (settings.get_boolean('notify-usage') !== usageSwitch.active)
                settings.set_boolean('notify-usage', usageSwitch.active);
        });
        addRow(usageSwitch, 'prefsNotifyUsageTitle', 'prefsNotifyUsageSubtitle');

        const expirySwitch = new Adw.SwitchRow({
            title: t('prefsNotifyExpiryTitle'),
            subtitle: t('prefsNotifyExpirySubtitle'),
            active: settings.get_boolean('notify-reset-expiry'),
        });
        expirySwitch.connect('notify::active', () => {
            if (settings.get_boolean('notify-reset-expiry') !== expirySwitch.active)
                settings.set_boolean('notify-reset-expiry', expirySwitch.active);
        });
        addRow(expirySwitch, 'prefsNotifyExpiryTitle', 'prefsNotifyExpirySubtitle');

        const applyLanguage = () => {
            updateTranslator();
            updating = true;
            for (const {row, titleKey, subtitleKey} of rows) {
                row.set_title(t(titleKey));
                if (subtitleKey)
                    row.set_subtitle(t(subtitleKey));
            }
            pathRow.set_tooltip_text(t('prefsPathTooltip'));
            const selected = Math.max(0, LANGUAGE_VALUES.indexOf(settings.get_string('language')));
            fillLanguageModel();
            languageRow.selected = selected;
            const selectedPosition = Math.max(0, POSITION_VALUES.indexOf(settings.get_string('panel-position')));
            fillPositionModel();
            positionRow.selected = selectedPosition;
            updating = false;
        };

        const languageHandler = settings.connect('changed::language', applyLanguage);
        window.connect('close-request', () => {
            settings.disconnect(languageHandler);
            return false;
        });
    }
}
