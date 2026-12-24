// Modal confirmation for spending a saved reset.

import Clutter from "gi://Clutter";
import GObject from "gi://GObject";
import St from "gi://St";
import * as Dialog from "resource:///org/gnome/shell/ui/dialog.js";
import * as ModalDialog from "resource:///org/gnome/shell/ui/modalDialog.js";
import Pango from "gi://Pango";

export const ResetDialog = GObject.registerClass(
  class ResetDialog extends ModalDialog.ModalDialog {
    _init({
      title,
      description,
      warn,
      confirmLabel,
      cancelLabel,
      onConfirm,
      onCancel,
    }) {
      super._init({ styleClass: "omp-dialog", destroyOnClose: true });

      this._onConfirm = onConfirm ?? null;
      this._onCancel = onCancel ?? null;
      this._confirmed = false;
      this._resolved = false;

      const content = new Dialog.MessageDialogContent({ title, description });
      this.contentLayout.add_child(content);

      if (warn) {
        const warnLabel = new St.Label({
          text: warn,
          style_class: "omp-dialog-warning",
          x_expand: true,
        });
        warnLabel.clutter_text.line_wrap = true;
        warnLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        warnLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this.contentLayout.add_child(warnLabel);
      }

      this.setButtons([
        {
          label: cancelLabel,
          action: () => this.close(),
          key: Clutter.KEY_Escape,
          default: true,
        },
        {
          label: confirmLabel,
          action: () => {
            if (this._confirmed) return;
            this._confirmed = true;
            this.close();
          },
        },
      ]);

      this.connect("closed", () => {
        if (this._resolved) return;
        this._resolved = true;
        if (this._confirmed) this._onConfirm?.();
        else this._onCancel?.();
      });
      this.connect("destroy", () => {
        this._onConfirm = null;
        this._onCancel = null;
      });
    }
  },
);
