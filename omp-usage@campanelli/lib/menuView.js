// Popup menu shell: scroll view, header with clock and actions, persistent
// segment/period controls and the active content view.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {PERIODS} from './analytics.js';
import {AnalyticsView} from './analyticsView.js';
import {LimitsView} from './limitsView.js';
import {formatDuration} from './model.js';
import {OverviewView} from './overviewView.js';
import {describeError} from './usageService.js';
import {
    captureFocusKey,
    makeLabel,
    makeRow,
    makeWrapLabel,
    restoreFocusKey,
    setFocusKey,
} from './widgets.js';

const TABS = ['overview', 'limits', 'analytics'];
const TAB_LABEL_KEYS = {
    overview: 'tabOverview',
    limits: 'tabLimits',
    analytics: 'tabAnalytics',
};
const PERIOD_LABEL_KEYS = {
    '24h': 'period24h',
    '7d': 'period7d',
    '30d': 'period30d',
    'all': 'periodAll',
};

export class MenuView {
    constructor(ctx, {menu, onRefresh, onPreferences, onReset, isResetBusy, onPeriod}) {
        this._ctx = ctx;
        this._menu = menu;
        this._onRefresh = onRefresh;
        this._onPreferences = onPreferences;
        this._onPeriod = onPeriod ?? null;

        this._destroyed = false;
        this._state = null;
        this._activeTab = null;
        this._period = null;
        this._pendingFocusKey = null;
        this._hadContent = false;
        this._timeUpdaters = [];
        this._refreshButton = null;
        this._clockId = 0;
        this._scrollRestoreId = 0;

        this._limitsView = new LimitsView(ctx, {onReset, isResetBusy});
        this._overviewView = new OverviewView(ctx);
        this._analyticsView = new AnalyticsView(ctx);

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

        this._headerHost = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this._tabsBox = makeRow('omp-tabs');
        this._periodsBox = makeRow('omp-periods');
        this._contentHost = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this._contentHost.set_style('spacing: 10px;');

        this._tabButtons = new Map();
        for (const tab of TABS) {
            const label = ctx.t(TAB_LABEL_KEYS[tab]);
            const button = new St.Button({
                label,
                toggle_mode: true,
                style_class: 'omp-tab',
                can_focus: true,
                reactive: true,
                accessible_name: label,
            });
            setFocusKey(button, `tab:${tab}`);
            button.connect('clicked', () => this._selectTab(tab));
            button.connect('key-press-event', (actor, event) =>
                this._onNavKey(event, TABS, tab, id => this._selectTab(id)));
            this._tabsBox.add_child(button);
            this._tabButtons.set(tab, button);
        }

        this._periodButtons = new Map();
        for (const period of PERIODS) {
            const label = ctx.t(PERIOD_LABEL_KEYS[period]);
            const button = new St.Button({
                label,
                toggle_mode: true,
                style_class: 'omp-period',
                can_focus: true,
                reactive: true,
                accessible_name: label,
            });
            setFocusKey(button, `period:${period}`);
            button.connect('clicked', () => this._selectPeriod(period));
            button.connect('key-press-event', (actor, event) =>
                this._onNavKey(event, PERIODS, period, id => this._selectPeriod(id)));
            this._periodsBox.add_child(button);
            this._periodButtons.set(period, button);
        }

        this._contentBox.add_child(this._headerHost);
        this._contentBox.add_child(this._tabsBox);
        this._contentBox.add_child(this._periodsBox);
        this._contentBox.add_child(this._contentHost);

        this._scrollView.child = this._contentBox;
        this._menuItem.add_child(this._scrollView);
        this._menu.addMenuItem(this._menuItem);
        this.actor = this._menuItem;

        this._menuSignalId = this._menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._onMenuOpened();
            else
                this._onMenuClosed();
        });
    }

    render(state = {}) {
        if (this._destroyed)
            return;
        this._state = state;

        const t = this._ctx.t;
        const usage = state.usage ?? {};
        const analytics = state.analytics ?? {};
        const analyticsEnabled = analytics.enabled !== false;
        const now = Date.now();

        if (this._activeTab === null)
            this._activeTab = 'overview';
        let active = TABS.includes(this._activeTab) ? this._activeTab : 'overview';
        if (!analyticsEnabled)
            active = 'limits';

        let period = PERIODS.includes(state.period) ? state.period : null;
        if (!period)
            period = PERIODS.includes(this._period) ? this._period : '7d';
        this._period = period;
        const viewState = {...state, period};

        const focusKey = this._pendingFocusKey ?? captureFocusKey(this._contentBox);
        this._pendingFocusKey = null;
        const scrollBefore = this._hadContent ? this._getScrollValue() : 0;
        if (this._scrollRestoreId) {
            GLib.source_remove(this._scrollRestoreId);
            this._scrollRestoreId = 0;
        }
        this._timeUpdaters = [];
        this._refreshButton = null;

        for (const view of [this._limitsView, this._overviewView, this._analyticsView]) {
            const actor = view?.actor;
            if (actor && actor.get_parent() === this._contentHost)
                this._contentHost.remove_child(actor);
        }
        this._contentHost.destroy_all_children();
        this._headerHost.destroy_all_children();

        this._headerHost.add_child(this._buildHeader(usage, analytics));
        this._updateChrome(t, analyticsEnabled, active, period);

        if (active === 'limits') {
            const errorText = usage.error ? describeError(usage.error, t) : null;
            if (errorText)
                this._contentHost.add_child(makeWrapLabel(
                    t('errorFetch', {message: errorText}), 'omp-error'));
            if (!usage.data) {
                this._limitsView.render(viewState);
                if (!errorText)
                    this._contentHost.add_child(makeLabel(t('loading'), 'omp-dim'));
            } else {
                this._limitsView.render(viewState);
                this._contentHost.add_child(this._limitsView.actor);
            }
        } else {
            const view = active === 'overview' ? this._overviewView : this._analyticsView;
            this._contentHost.add_child(view.actor);
            view.render(viewState);
        }

        this._hadContent = true;
        this.tick(now);
        restoreFocusKey(this._contentBox, focusKey);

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

    tick(nowMs) {
        for (const updater of this._timeUpdaters) {
            try {
                updater(nowMs);
            } catch {
                // actor was destroyed during a rebuild
            }
        }
        this._limitsView?.tick(nowMs);
        this._overviewView?.tick(nowMs);
        this._analyticsView?.tick(nowMs);
    }

    setResetBusy(busy) {
        this._limitsView?.setResetBusy(busy);
    }

    closeMenu() {
        if (this._menu?.isOpen)
            this._menu.close();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        if (this._clockId) {
            GLib.source_remove(this._clockId);
            this._clockId = 0;
        }
        if (this._scrollRestoreId) {
            GLib.source_remove(this._scrollRestoreId);
            this._scrollRestoreId = 0;
        }
        if (this._menuSignalId) {
            this._menu?.disconnect(this._menuSignalId);
            this._menuSignalId = 0;
        }
        this._limitsView?.destroy();
        this._limitsView = null;
        this._overviewView?.destroy();
        this._overviewView = null;
        this._analyticsView?.destroy();
        this._analyticsView = null;
        this._tabButtons?.clear();
        this._periodButtons?.clear();
        this.actor = null;
        this._timeUpdaters = [];
        this._refreshButton = null;
        this._state = null;
    }

    _selectTab(tab) {
        if (this._destroyed)
            return;
        this._activeTab = tab;
        this._pendingFocusKey = `tab:${tab}`;
        this._rerender();
    }

    _selectPeriod(period) {
        if (this._destroyed)
            return;
        this._period = period;
        this._pendingFocusKey = `period:${period}`;
        if (this._onPeriod)
            this._onPeriod(period);
        else
            this._rerender();
    }

    _rerender() {
        this.render(this._state ?? {});
    }

    _onNavKey(event, items, current, select) {
        let symbol;
        try {
            symbol = event.get_key_symbol();
        } catch {
            return Clutter.EVENT_PROPAGATE;
        }
        const forward = symbol === Clutter.KEY_Right || symbol === Clutter.KEY_Down;
        const backward = symbol === Clutter.KEY_Left || symbol === Clutter.KEY_Up;
        if (!forward && !backward)
            return Clutter.EVENT_PROPAGATE;
        const index = items.indexOf(current);
        const step = forward ? 1 : items.length - 1;
        const next = items[(index + step) % items.length];
        select(next);
        return Clutter.EVENT_STOP;
    }

    _updateChrome(t, analyticsEnabled, active, period) {
        this._tabsBox.visible = analyticsEnabled;
        for (const [tab, button] of this._tabButtons) {
            const label = t(TAB_LABEL_KEYS[tab]);
            button.label = label;
            button.accessible_name = label;
            button.checked = tab === active;
        }

        this._periodsBox.visible = analyticsEnabled && active !== 'limits';
        for (const [periodId, button] of this._periodButtons) {
            const label = t(PERIOD_LABEL_KEYS[periodId]);
            button.label = label;
            button.accessible_name = label;
            button.checked = periodId === period;
        }
    }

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
            this.tick(Date.now());
            return GLib.SOURCE_CONTINUE;
        });

        this.render(this._state ?? {});
    }

    _onMenuClosed() {
        if (this._clockId) {
            GLib.source_remove(this._clockId);
            this._clockId = 0;
        }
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

    _buildHeader(usage, analytics) {
        const t = this._ctx.t;
        const row = makeRow('omp-header');
        row.add_child(makeLabel(t('title'), 'omp-title'));

        const updated = new St.Label({style_class: 'omp-dim'});
        updated.x_expand = false;
        row.add_child(updated);
        this._timeUpdaters.push(() => {
            if (usage.refreshing)
                updated.text = t('refreshing');
            else if (usage.dataAt > 0)
                updated.text = t('updatedAgo', {age: formatDuration(Date.now() - usage.dataAt)});
            else
                updated.text = t('neverUpdated');
        });

        const analyticsBusy = analytics?.enabled !== false && !!analytics?.loading;
        const busy = !!usage.refreshing || analyticsBusy;
        const refresh = new St.Button({
            style_class: 'omp-icon-button',
            reactive: true,
            can_focus: true,
            accessible_name: t('refresh'),
            child: new St.Icon({icon_name: 'view-refresh-symbolic', icon_size: 16}),
        });
        setFocusKey(refresh, 'header:refresh');
        refresh.sensitive = !busy;
        refresh.connect('clicked', () => this._onRefresh());
        row.add_child(refresh);
        this._refreshButton = refresh;

        const prefs = new St.Button({
            style_class: 'omp-icon-button',
            reactive: true,
            can_focus: true,
            accessible_name: t('preferences'),
            child: new St.Icon({icon_name: 'preferences-system-symbolic', icon_size: 16}),
        });
        setFocusKey(prefs, 'header:preferences');
        prefs.connect('clicked', () => {
            this.closeMenu();
            this._onPreferences();
        });
        row.add_child(prefs);

        return row;
    }
}
