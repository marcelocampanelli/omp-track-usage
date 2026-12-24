// Desktop notifications for OMP Usage alerts and reset outcomes.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

export class Notifier {
    constructor(sourceTitle) {
        this._sourceTitle = sourceTitle;
        this._source = null;
    }

    _getSource() {
        if (this._source)
            return this._source;
        const source = new MessageTray.Source({
            title: this._sourceTitle,
            iconName: 'utilities-system-monitor-symbolic',
        });
        source.connect('destroy', () => {
            if (this._source === source)
                this._source = null;
        });
        Main.messageTray.add(source);
        this._source = source;
        return source;
    }

    notify({title, body, urgency = 'normal'}) {
        const source = this._getSource();
        const notification = new MessageTray.Notification({
            source,
            title,
            body: body ?? '',
            urgency: urgency === 'high' ? MessageTray.Urgency.HIGH : MessageTray.Urgency.NORMAL,
        });
        source.addNotification(notification);
    }

    destroy() {
        if (this._source) {
            this._source.destroy();
            this._source = null;
        }
    }
}
