package br.com.pontocom.agenda;

import android.app.AlertDialog;
import android.content.Context;
import android.content.DialogInterface;
import android.graphics.Typeface;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

final class ChoiceDialog {
  static AlertDialog show(Context context, boolean dark, String title, String note,
      String[] labels, DialogInterface.OnClickListener action, String cancel,
      DialogInterface.OnClickListener onCancel) {
    ScrollView scroll = new ScrollView(context);
    LinearLayout choices = new LinearLayout(context);
    choices.setOrientation(LinearLayout.VERTICAL);
    int inset = MobileUi.dp(context, 20);
    int gap = MobileUi.dp(context, 6);
    choices.setPadding(inset, gap, inset, gap);
    scroll.addView(choices);
    LinearLayout header = new LinearLayout(context);
    header.setOrientation(LinearLayout.VERTICAL);
    Typeface font = Typeface.createFromAsset(context.getAssets(), "NotoSans-Regular.ttf");
    TextView heading = new TextView(context);
    heading.setText(title);
    heading.setTypeface(font, Typeface.BOLD);
    heading.setTextSize(18);
    heading.setTextColor(MobileUi.ink(dark));
    heading.setPadding(inset, inset, inset, inset / 2);
    header.addView(heading);
    if (note != null) {
      TextView caption = new TextView(context);
      caption.setText(note);
      caption.setTextColor(MobileUi.muted(dark));
      caption.setTextSize(13);
      caption.setTypeface(Typeface.createFromAsset(context.getAssets(), "NotoSans-Regular.ttf"));
      caption.setPadding(inset, 0, inset, gap);
      header.addView(caption);
    }

    AlertDialog dialog = new AlertDialog.Builder(context).setCustomTitle(header)
        .setView(scroll).setNegativeButton(cancel, onCancel).create();
    for (int i = 0; i < labels.length; i++) {
      int index = i;
      Button button = new Button(context);
      MobileUi.button(button, dark);
      button.setText(labels[i]);
      button.setTextSize(14);
      button.setTypeface(font, Typeface.NORMAL);
      button.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
      button.setOnClickListener(view -> {
        dialog.dismiss();
        action.onClick(dialog, index);
      });
      LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
      if (i > 0) params.topMargin = gap;
      choices.addView(button, params);
    }
    dialog.show();
    android.graphics.drawable.GradientDrawable surface = new android.graphics.drawable.GradientDrawable();
    surface.setColor(dark ? 0xff162335 : 0xfff4f7fb);
    surface.setCornerRadius(MobileUi.dp(context, 16));
    surface.setStroke(MobileUi.dp(context, 1), dark ? 0xff35475f : 0xffb5c5d8);
    dialog.getWindow().setBackgroundDrawable(surface);
    dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTypeface(font);
    dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(MobileUi.blue(dark));
    return dialog;
  }
}
