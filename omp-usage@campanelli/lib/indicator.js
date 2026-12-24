// Top-bar indicator and dropdown menu for OMP Usage.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {createTranslator, resolveLanguage, windowLabel} from './i18n.js';
import {
    accountLabel,
    activeCredits,
    canRedeem,
    expiryAlerts,
    formatAmount,
    formatDate,
    formatDuration,
    panelEntries,
    parseNotifiedState,
    pickCredit,
    providerName,
    severity,
    shortName,
    usageAlerts,
    usedFraction,
} from './model.js';
import * as ompClient from './ompClient.js';
import {providerIconFile} from './providerIcons.js';
import {Notifier} from './notifier.js';
import {ResetDialog} from './resetDialog.js';

const BAR_WIDTH = 376;
const EXPIRY_HIGHLIGHT_MS = 24 * 3600000;

function makeRow(styleClass) {
    return new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        style_class: styleClass,
        x_expand: true,
    });
}

function makeLabel(text, styleClass) {
    return new St.Label({text, style_class: styleClass, x_expand: true});
}

function makeWrapLabel(text, styleClass) {
    const label = new St.Label({text, style_class: `${styleClass} omp-wrap`, x_expand: true});
    label.clutter_text.line_wrap = true;
    label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

function parseTimeValue(value) {
    if (typeof value === 'number' && Number.isFinite(value))
        return value;
    if (typeof value === 'string') {
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

export const Indicator = GObject.registerClass(
class OmpUsageIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'OMP Usage', false);

        this._extension = extension;
        this._settings = extension.getSettings();
        this._destroyed = false;

        this._data = null;
        this._dataAt = 0;
        this._error = null;
        this._hadContent = false;

        this._fetching = false;
        this._pending = null;
        this._fetchCancellable = null;
        this._manualRefreshing = false;

        this._resetBusy = false;
        this._resetListCancellable = null;
        this._dialog = null;
        this._resetButtons = [];

        this._timerId = 0;
        this._clockId = 0;
        this._scrollRestoreId = 0;
        this._timeUpdaters = [];
        this._refreshButton = null;
        this._panelItems = [];

        this._updateTranslator();
        this._notifier = new Notifier(this._t('notifySource'));

        this._buildPanel();
        this._buildMenu();

        this._connectSettings();
        this._restartTimer();
        this._renderPanel();
        this._fetch();
    }

    _updateTranslator() {
        const language = this._settings.get_string('language');
        const systemLanguages = GLib.get_language_names();
        this._t = createTranslator(language, systemLanguages);
        this._lang = resolveLanguage(language, systemLanguages);
    }

    _buildPanel() {
        this._panelBox = new St.BoxLayout({
            style_class: 'omp-panel-box',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._icon = new St.Icon({
            icon_name: 'utilities-system-monitor-symbolic',
            style_class: 'system-status-icon',
        });
        this._panelBox.add_child(this._icon);
        this._panelLabels = new St.BoxLayout({
            style_class: 'omp-panel-labels',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._panelBox.add_child(this._panelLabels);
        this.add_child(this._panelBox);
    }

    _buildMenu() {
        this._menuItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: 'omp-menu-item',
        });
        this._scrollView = new St.ScrollView({
            style_class: 'omp-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            clip_to_allocation: true,
        });
        this._contentBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'omp-menu-content',
            x_expand: true,
        });
        this._scrollView.child = this._contentBox;
        this._menuItem.add_child(this._scrollView);
        this.menu.addMenuItem(this._menuItem);

        this.menu.connectObject('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._onMenuOpened();
            else
                this._onMenuClosed();
        }, this);
    }

    _connectSettings() {
        this._settings.connectObject('changed::refresh-interval', () => this._restartTimer(), this);
        this._settings.connectObject('changed::language', () => {
            this._updateTranslator();
            this._renderPanel();
            if (this.menu.isOpen)
                this._rebuildMenu();
        }, this);
        this._settings.connectObject('changed::omp-path', () => {
            this._fetch({force: true});
        }, this);
    }

    _restartTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._destroyed)
            return;
        const seconds = Math.max(30, Math.min(3600, this._settings.get_int('refresh-interval')));
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._fetch();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _isCancelled(error) {
        return error?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) ?? error?.code === 'cancelled';
    }

    _describeError(error) {
        const t = this._t;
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

    _shortError(error) {
        const t = this._t;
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

    // ---- fetching -------------------------------------------------------

    async _fetch({force = false, invalidateFirst = false} = {}) {
        if (this._destroyed)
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
                    if (this._isCancelled(e))
                        return;
                }
            }
            if (this._destroyed || cancellable.is_cancelled())
                return;

            const data = await ompClient.fetchUsage(ompPath, cancellable);
            if (this._destroyed || cancellable.is_cancelled())
                return;

            this._data = data;
            this._dataAt = Date.now();
            this._error = null;
            this._renderPanel();
            this._processAlerts(data);
            if (this.menu.isOpen)
                this._rebuildMenu();
        } catch (e) {
            if (this._destroyed || this._isCancelled(e))
                return;
            this._error = this._describeError(e);
            this._renderPanel();
            if (this.menu.isOpen)
                this._rebuildMenu();
        } finally {
            if (this._fetchCancellable === cancellable)
                this._fetchCancellable = null;
            this._fetching = false;
            if (!this._destroyed && this._pending) {
                const next = this._pending;
                this._pending = null;
                this._fetch(next);
            } else if (this._manualRefreshing && !this._destroyed) {
                this._manualRefreshing = false;
                this._updateRefreshButton();
                this._updateClock();
            }
        }
    }

    async _manualRefresh() {
        if (this._destroyed || this._manualRefreshing)
            return;
        this._manualRefreshing = true;
        this._updateRefreshButton();
        this._updateClock();
        await this._fetch({force: true, invalidateFirst: true});
    }

    _updateRefreshButton() {
        if (this._refreshButton)
            this._refreshButton.sensitive = !this._manualRefreshing;
    }

    // ---- panel ----------------------------------------------------------

    _renderPanel() {
        if (this._destroyed)
            return;

        const entries = [];
        if (!this._data) {
            this._icon.icon_name = this._error
                ? 'dialog-warning-symbolic'
                : 'utilities-system-monitor-symbolic';
            if (!this._error)
                entries.push({text: '…', iconFile: null, name: null, cls: null});
        } else {
            this._icon.icon_name = 'utilities-system-monitor-symbolic';
            for (const entry of panelEntries(this._data)) {
                const pct = entry.fraction === null ? '–' : `${Math.round(entry.fraction * 100)}%`;
                const cls = entry.severity === 'critical'
                    ? 'omp-critical'
                    : entry.severity === 'warning' ? 'omp-warning' : null;
                const iconFile = providerIconFile(entry.provider);
                entries.push({
                    text: iconFile ? pct : `${shortName(entry.provider)} ${pct}`,
                    iconFile,
                    name: `${providerName(entry.provider)} ${pct}`,
                    cls,
                });
            }
        }

        while (this._panelItems.length > entries.length)
            this._panelItems.pop().box.destroy();
        while (this._panelItems.length < entries.length) {
            const box = new St.BoxLayout({
                style_class: 'omp-panel-item',
                y_align: Clutter.ActorAlign.CENTER,
            });
            const icon = new St.Icon({
                style_class: 'omp-panel-provider-icon',
                y_align: Clutter.ActorAlign.CENTER,
            });
            const label = new St.Label({
                style_class: 'omp-panel-label',
                y_align: Clutter.ActorAlign.CENTER,
            });
            box.add_child(icon);
            box.add_child(label);
            this._panelLabels.add_child(box);
            this._panelItems.push({box, icon, label});
        }
        entries.forEach((entry, index) => {
            const {box, icon, label} = this._panelItems[index];
            label.text = entry.text;
            icon.gicon = entry.iconFile
                ? new Gio.FileIcon({
                    file: this._extension.dir.get_child('icons').get_child(entry.iconFile),
                })
                : new Gio.ThemedIcon({name: 'computer-chip-symbolic'});
            icon.fallback_icon_name = 'utilities-system-monitor-symbolic';
            icon.visible = entry.name !== null;
            box.remove_style_class_name('omp-warning');
            box.remove_style_class_name('omp-critical');
            if (entry.cls)
                box.add_style_class_name(entry.cls);
        });
        const names = entries.map(entry => entry.name).filter(name => name !== null);
        this._icon.visible = names.length === 0;
        this._panelLabels.visible = entries.length > 0;
        this.accessible_name = ['OMP Usage', ...names].join(', ');
    }

    // ---- menu -----------------------------------------------------------

    _onMenuOpened() {
        if (this._destroyed)
            return;
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const height = area?.height ?? 700;
        const maxHeight = Math.max(200, Math.floor(height * 0.7));
        this._scrollView.style = `max-height: ${maxHeight}px;`;

        if (this._clockId) {
            GLib.source_remove(this._clockId);
            this._clockId = 0;
        }
        this._clockId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._updateClock();
            return GLib.SOURCE_CONTINUE;
        });

        this._rebuildMenu();
        if (this._dataAt === 0 || Date.now() - this._dataAt > 30000)
            this._fetch();
    }

    _onMenuClosed() {
        if (this._clockId) {
            GLib.source_remove(this._clockId);
            this._clockId = 0;
        }
    }

    _closeMenu() {
        if (this.menu.isOpen)
            this.menu.close();
    }

    _scrollAdjustment() {
        try {
            return this._scrollView.get_vadjustment() ?? null;
        } catch {
            return null;
        }
    }

    _getScrollValue() {
        return this._scrollAdjustment()?.value ?? 0;
    }

    _updateClock() {
        const now = Date.now();
        for (const updater of this._timeUpdaters) {
            try {
                updater(now);
            } catch {
                // actor was destroyed during a rebuild
            }
        }
    }

    _rebuildMenu() {
        if (this._destroyed)
            return;

        const scrollBefore = this._hadContent ? this._getScrollValue() : 0;
        if (this._scrollRestoreId) {
            GLib.source_remove(this._scrollRestoreId);
            this._scrollRestoreId = 0;
        }
        this._timeUpdaters = [];
        this._resetButtons = [];
        this._refreshButton = null;
        this._contentBox.destroy_all_children();

        const t = this._t;
        const now = Date.now();

        this._contentBox.add_child(this._buildHeader());

        if (this._error)
            this._contentBox.add_child(makeWrapLabel(t('errorFetch', {message: this._error}), 'omp-error'));

        if (!this._data) {
            if (!this._error)
                this._contentBox.add_child(makeLabel(t('loading'), 'omp-dim'));
        } else {
            this._buildDataSections(now);
        }

        this._hadContent = true;
        this._updateRefreshButton();
        this._updateClock();

        if (scrollBefore > 0 && !this._destroyed) {
            this._scrollRestoreId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._scrollRestoreId = 0;
                if (this._destroyed)
                    return GLib.SOURCE_REMOVE;
                try {
                    const adj = this._scrollAdjustment();
                    if (adj) {
                        const max = Math.max(0, adj.upper - adj.page_size);
                        adj.value = Math.min(scrollBefore, max);
                    }
                } catch {
                    // ignore
                }
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _buildHeader() {
        const t = this._t;
        const row = makeRow('omp-header');
        row.add_child(makeLabel(t('title'), 'omp-title'));

        const updated = new St.Label({style_class: 'omp-dim'});
        updated.x_expand = false;
        row.add_child(updated);
        this._timeUpdaters.push(() => {
            if (this._manualRefreshing)
                updated.text = t('refreshing');
            else if (this._dataAt > 0)
                updated.text = t('updatedAgo', {age: formatDuration(Date.now() - this._dataAt)});
            else
                updated.text = t('neverUpdated');
        });

        const refresh = new St.Button({
            style_class: 'omp-icon-button',
            reactive: true,
            can_focus: true,
            accessible_name: t('refresh'),
            child: new St.Icon({icon_name: 'view-refresh-symbolic', icon_size: 16}),
        });
        refresh.connect('clicked', () => this._manualRefresh());
        row.add_child(refresh);
        this._refreshButton = refresh;

        const prefs = new St.Button({
            style_class: 'omp-icon-button',
            reactive: true,
            can_focus: true,
            accessible_name: t('preferences'),
            child: new St.Icon({icon_name: 'preferences-system-symbolic', icon_size: 16}),
        });
        prefs.connect('clicked', () => {
            this._closeMenu();
            this._extension.openPreferences();
        });
        row.add_child(prefs);

        return row;
    }

    _buildDataSections(now) {
        const t = this._t;
        const data = this._data;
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
            this._contentBox.add_child(providerBox);
        }

        const without = data.accountsWithoutUsage ?? [];
        const disabled = data.disabledCredentials ?? [];
        const rejected = data.orgPolicyRejectedAccounts ?? [];

        if (reports.length === 0 && without.length === 0 && disabled.length === 0 && rejected.length === 0) {
            this._contentBox.add_child(makeWrapLabel(t('noAccounts'), 'omp-empty'));
            return;
        }

        if (without.length > 0) {
            this._contentBox.add_child(makeLabel(t('withoutUsage'), 'omp-subhead'));
            for (const account of without) {
                let text = `${providerName(account.provider)} · ${accountLabel(account) ?? t('accountN', {n: account.credentialId ?? '?'})}`;
                if (account.usageAuthRejected !== undefined)
                    text += ` · ${t('usageAuthRejected', {reason: account.usageAuthRejected})}`;
                this._contentBox.add_child(makeWrapLabel(text, 'omp-dim'));
            }
        }

        if (disabled.length > 0) {
            this._contentBox.add_child(makeLabel(t('disabledCredentials'), 'omp-subhead'));
            for (const account of disabled) {
                const text = `${providerName(account.provider)} · ${accountLabel(account) ?? t('accountN', {n: account.credentialId ?? '?'})}`;
                this._contentBox.add_child(makeWrapLabel(text, 'omp-dim'));
            }
        }

        if (rejected.length > 0) {
            this._contentBox.add_child(makeLabel(t('orgPolicyRejected'), 'omp-subhead'));
            for (const account of rejected) {
                const text = `${providerName(account.provider)} · ${accountLabel(account) ?? t('accountN', {n: account.credentialId ?? '?'})}`;
                this._contentBox.add_child(makeWrapLabel(text, 'omp-dim'));
            }
        }
    }

    _capacityText(entry) {
        const t = this._t;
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
        const t = this._t;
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
        const t = this._t;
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
                        date: formatDate(resetsAt, nowMs, this._lang),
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

    _clearsText(ids) {
        const t = this._t;
        return ids.map(id => {
            const parts = String(id).split(':');
            const rest = parts.slice(1).join(':');
            if (rest === '5h')
                return t('window5h');
            if (rest === '7d')
                return t('window7d');
            if (rest === 'monthly')
                return t('windowMonthly');
            return rest || String(id);
        }).join(', ');
    }

    _buildResetSection(box, report, now) {
        const t = this._t;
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
                        date: formatDate(expiresAt, nowMs, this._lang),
                    });
                    if (remaining <= EXPIRY_HIGHLIGHT_MS)
                        creditBox.add_style_class_name('omp-expiring');
                    else
                        creditBox.remove_style_class_name('omp-expiring');
                });

                if (credit.clears?.length) {
                    creditBox.add_child(makeWrapLabel(
                        t('clears', {list: this._clearsText(credit.clears)}), 'omp-dim'));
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
            button.sensitive = !this._resetBusy;
            button.connect('clicked', () => this._onResetClicked(report));
            this._resetButtons.push(button);
            box.add_child(button);
        } else if (resetCredits?.reason) {
            box.add_child(makeWrapLabel(String(resetCredits.reason), 'omp-dim'));
        }
    }

    // ---- alerts ---------------------------------------------------------

    _notify(title, body, urgency = 'normal') {
        if (this._destroyed)
            return;
        if (!this._notifier)
            this._notifier = new Notifier(this._t('notifySource'));
        this._notifier.notify({title, body, urgency});
    }

    _processAlerts(data) {
        const now = Date.now();
        const previous = parseNotifiedState(this._settings.get_string('notified-state'));
        const state = {usage: previous.usage, expiry: previous.expiry};
        if (this._settings.get_boolean('notify-usage')) {
            const result = usageAlerts(data, state.usage);
            state.usage = result.state;
            for (const alert of result.alerts)
                this._notifyUsageAlert(alert, now);
        }
        if (this._settings.get_boolean('notify-reset-expiry')) {
            const result = expiryAlerts(data, state.expiry, now);
            state.expiry = result.state;
            for (const alert of result.alerts)
                this._notifyExpiryAlert(alert, now);
        }

        const serialized = JSON.stringify(state);
        if (serialized !== JSON.stringify(previous))
            this._settings.set_string('notified-state', serialized);
    }

    _alertWindowLabel(alert) {
        const t = this._t;
        if (alert.windowId === '5h')
            return t('window5h');
        if (alert.windowId === '7d')
            return t('window7d');
        if (alert.windowId === 'monthly')
            return t('windowMonthly');
        return alert.label;
    }

    _notifyUsageAlert(alert, now) {
        const t = this._t;
        const provider = providerName(alert.provider);
        const windowText = this._alertWindowLabel(alert);
        const used = Math.round(alert.fraction * 100);
        const account = alert.account ?? t('accountN', {n: alert.credentialId ?? ''});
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
                date: formatDate(alert.resetsAt, now, this._lang),
            });
        } else {
            body = t('notifyUsageBody', {account, window: windowText, used});
        }
        const urgency = exhausted || alert.fraction >= 0.95 ? 'high' : 'normal';
        this._notify(title, body, urgency);
    }

    _notifyExpiryAlert(alert, now) {
        const t = this._t;
        const account = alert.account ?? t('accountN', {n: alert.credentialId ?? ''});
        const title = t('notifyExpiryTitle', {
            provider: providerName(alert.provider),
            duration: formatDuration(alert.expiresAt - now),
        });
        const body = t('notifyExpiryBody', {
            account,
            title: alert.title ?? t('savedReset'),
            date: formatDate(alert.expiresAt, now, this._lang),
        });
        this._notify(title, body, 'normal');
    }

    // ---- spending a saved reset ----------------------------------------

    _setBusy(busy) {
        this._resetBusy = busy;
        for (const button of this._resetButtons) {
            try {
                button.sensitive = !busy;
            } catch {
                // actor already destroyed
            }
        }
    }

    _usageSummary(report, credit) {
        const t = this._t;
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

    async _onResetClicked(report) {
        if (this._destroyed || this._resetBusy)
            return;
        const t = this._t;
        const provider = report.provider;
        const credentialId = report.metadata?.credentialId;
        const ompPath = this._settings.get_string('omp-path');

        this._closeMenu();
        this._setBusy(true);

        const cancellable = new Gio.Cancellable();
        this._resetListCancellable = cancellable;
        let data;
        try {
            data = await ompClient.listResets(ompPath, provider, cancellable);
        } catch (e) {
            if (this._destroyed || this._isCancelled(e))
                return;
            this._notify(t('resetUnavailable'),
                t('listResetsFailed', {message: this._shortError(e)}), 'high');
            this._setBusy(false);
            return;
        } finally {
            if (this._resetListCancellable === cancellable)
                this._resetListCancellable = null;
        }
        if (this._destroyed)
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
        const accountText = account.email ?? account.orgName ?? account.accountId ?? t('accountN', {n: account.credentialId ?? ''});
        const creditTitle = credit.title ? `${credit.title} (${credit.id})` : credit.id;
        const lines = [
            t('dialogAccount', {account: accountText}),
            t('dialogCredit', {title: creditTitle}),
        ];
        const expiresAt = parseTimeValue(credit.expiresAt);
        if (expiresAt !== null) {
            const dateText = `${formatDate(expiresAt, now, this._lang)} (${formatDuration(expiresAt - now)})`;
            lines.push(t('dialogExpires', {date: dateText}));
        }
        if (credit.clears?.length)
            lines.push(t('dialogClears', {list: this._clearsText(credit.clears)}));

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
                this._spendReset(account, credit);
            },
            onCancel: () => {
                this._dialog = null;
                this._setBusy(false);
            },
        });
        this._dialog.open();
    }

    async _spendReset(account, credit) {
        const t = this._t;
        const ompPath = this._settings.get_string('omp-path');

        let result = null;
        try {
            result = await ompClient.redeem(ompPath, account.provider, account.credentialId, credit.id);
        } catch (e) {
            if (!this._destroyed)
                this._notify(t('resetNotConfirmed'), e?.message || t('resetNoMessage'), 'high');
            this._setBusy(false);
            return;
        }
        if (!this._destroyed) {
            if (result.ok)
                this._notify(t('resetSpent'), result.message || t('resetNoOutput'), 'normal');
            else
                this._notify(t('resetNotConfirmed'), result.message || t('resetNoMessage'), 'high');
        }

        try {
            await ompClient.invalidate(ompPath);
        } catch {
            // the next fetch reports any problem
        }
        if (this._destroyed)
            return;
        this._setBusy(false);
        this._fetch({force: true});
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._clockId) {
            GLib.source_remove(this._clockId);
            this._clockId = 0;
        }
        if (this._scrollRestoreId) {
            GLib.source_remove(this._scrollRestoreId);
            this._scrollRestoreId = 0;
        }
        if (this._fetchCancellable) {
            this._fetchCancellable.cancel();
            this._fetchCancellable = null;
        }
        if (this._resetListCancellable) {
            this._resetListCancellable.cancel();
            this._resetListCancellable = null;
        }
        if (this._dialog) {
            this._dialog.destroy();
            this._dialog = null;
        }
        if (this._notifier) {
            this._notifier.destroy();
            this._notifier = null;
        }

        this._resetButtons = [];
        this._timeUpdaters = [];
        this._refreshButton = null;
        this._settings.disconnectObject(this);
        this.menu.disconnectObject(this);

        super.destroy();
    }
});
