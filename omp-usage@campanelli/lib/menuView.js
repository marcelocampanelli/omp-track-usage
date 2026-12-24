// Popup menu shell: scroll view, header with clock and actions, and the
// current content view (only LimitsView in this wave).

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {formatDuration} from './model.js';
import {describeError} from './usageService.js';
import {LimitsView} from './limitsView.js';
import {
    captureFocusKey,
    makeLabel,
    makeRow,
    makeWrapLabel,
    restoreFocusKey,
    setFocusKey,
} from './widgets.js';

export class MenuView {
    constructor(ctx, {menu, onRefresh, onPreferences, onReset, isResetBusy}) {
        this._ctx = ctx;
        this._menu = menu;
        this._onRefresh = onRefresh;
        this._onPreferences = onPreferences;

        this._destroyed = false;
        this._state = null;
        this._hadContent = false;
        this._timeUpdaters = [];
        this._refreshButton = null;
        this._clockId = 0;
        this._scrollRestoreId = 0;

        this._limitsView = new LimitsView(ctx, {onReset, isResetBusy});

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

        const usage = state.usage ?? {};
        const t = this._ctx.t;
        const now = Date.now();

        const focusKey = captureFocusKey(this._contentBox);
        const scrollBefore = this._hadContent ? this._getScrollValue() : 0;
        if (this._scrollRestoreId) {
            GLib.source_remove(this._scrollRestoreId);
            this._scrollRestoreId = 0;
        }
        this._timeUpdaters = [];
        this._refreshButton = null;

        const limitsActor = this._limitsView.actor;
        if (limitsActor?.get_parent() === this._contentBox)
            this._contentBox.remove_child(limitsActor);
        this._contentBox.destroy_all_children();

        this._contentBox.add_child(this._buildHeader(usage));

        const errorText = usage.error ? describeError(usage.error, t) : null;
        if (errorText)
            this._contentBox.add_child(makeWrapLabel(t('errorFetch', {message: errorText}), 'omp-error'));

        if (!usage.data) {
            this._limitsView.render({usage, analytics: null, period: null});
            if (!errorText)
                this._contentBox.add_child(makeLabel(t('loading'), 'omp-dim'));
        } else {
            this._contentBox.add_child(limitsActor);
            this._limitsView.render(state);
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
        this.actor = null;
        this._timeUpdaters = [];
        this._refreshButton = null;
        this._state = null;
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

    _buildHeader(usage) {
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

        const refresh = new St.Button({
            style_class: 'omp-icon-button',
            reactive: true,
            can_focus: true,
            accessible_name: t('refresh'),
            child: new St.Icon({icon_name: 'view-refresh-symbolic', icon_size: 16}),
        });
        setFocusKey(refresh, 'header:refresh');
        refresh.sensitive = !usage.refreshing;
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
