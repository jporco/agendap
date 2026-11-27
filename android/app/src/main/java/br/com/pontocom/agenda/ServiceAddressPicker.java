package br.com.pontocom.agenda;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewTreeObserver;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.List;

/** Readable multi-address picker: 2-line preview, finger scroll when needed, full-text dialog. */
final class ServiceAddressPicker {
  interface Listener {
    void onPicked(ServiceAddresses.Option option);
  }

  static int indexOf(List<ServiceAddresses.Option> options, String address) {
    if (options == null || address == null) return -1;
    String wanted = address.trim();
    for (int i = 0; i < options.size(); i++)
      if (options.get(i).address.equals(wanted)) return i;
    return -1;
  }

  static void readable(TextView t, int maxLines) {
    t.setSingleLine(false);
    t.setMaxLines(Math.max(1, maxLines));
    t.setEllipsize(TextUtils.TruncateAt.END);
    t.setHorizontallyScrolling(false);
  }

  static void bindReadableAddress(TextView t) {
    readable(t, 2);
  }

  /** Hosts address text: wraps to 2 lines; enables side-swipe when content is still wider. */
  static HorizontalScrollView scrollableHost(Activity a, TextView value) {
    HorizontalScrollView scroller = new HorizontalScrollView(a);
    scroller.setHorizontalScrollBarEnabled(true);
    scroller.setFillViewport(true);
    scroller.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
    scroller.addView(value, new HorizontalScrollView.LayoutParams(-1, -2));
    scroller.getViewTreeObserver().addOnGlobalLayoutListener(new ViewTreeObserver.OnGlobalLayoutListener() {
      public void onGlobalLayout() {
        int width = scroller.getWidth();
        if (width <= 0) return;
        scroller.getViewTreeObserver().removeOnGlobalLayoutListener(this);
        CharSequence text = value.getText();
        if (text == null || text.length() == 0) return;
        float needed = value.getPaint().measureText(text.toString());
        // Wider than two wrapped lines at the viewport → allow finger scroll on one long strip.
        if (needed > width * 1.85f) {
          value.setSingleLine(true);
          value.setMaxLines(1);
          value.setEllipsize(null);
          value.setHorizontallyScrolling(true);
          HorizontalScrollView.LayoutParams wide =
              new HorizontalScrollView.LayoutParams(-2, -2);
          value.setLayoutParams(wide);
          value.setMinWidth(width);
          scroller.setFillViewport(false);
        }
      }
    });
    return scroller;
  }

  static void attach(Activity a, LinearLayout parent, List<ServiceAddresses.Option> options,
      String current, boolean dark, Typeface font, Listener listener) {
    if (options == null || options.isEmpty()) return;
    final int[] selected = {indexOf(options, current)};
    ServiceAddresses.Option shown = selected[0] >= 0 ? options.get(selected[0]) : null;

    TextView label = DetailUi.text(parent, "Endereço do atendimento", 12, true, dark, font);
    label.setPadding(0, MobileUi.dp(a, 8), 0, MobileUi.dp(a, 6));

    LinearLayout surface = new LinearLayout(a);
    surface.setOrientation(LinearLayout.VERTICAL);
    surface.setPadding(
        MobileUi.dp(a, 12), MobileUi.dp(a, 10), MobileUi.dp(a, 12), MobileUi.dp(a, 10));
    surface.setBackground(MobileUi.ripple(dark, MobileUi.surface(a, dark, false)));
    surface.setMinimumHeight(MobileUi.dp(a, 52));
    surface.setContentDescription("Selecionar endereço do atendimento");
    parent.addView(surface, new LinearLayout.LayoutParams(-1, -2));

    LinearLayout row = new LinearLayout(a);
    row.setOrientation(LinearLayout.HORIZONTAL);
    row.setGravity(Gravity.CENTER_VERTICAL);
    surface.addView(row, new LinearLayout.LayoutParams(-1, -2));

    TextView value = new TextView(a);
    value.setTypeface(font);
    value.setTextSize(14);
    value.setTextColor(shown == null ? MobileUi.muted(dark) : MobileUi.ink(dark));
    value.setText(shown == null ? "Toque para escolher o endereço" : shown.line());
    readable(value, 2);
    HorizontalScrollView scroller = scrollableHost(a, value);
    row.addView(scroller, new LinearLayout.LayoutParams(0, -2, 1));

    TextView chevron = new TextView(a);
    chevron.setText("▾");
    chevron.setTextSize(16);
    chevron.setTypeface(font);
    chevron.setTextColor(MobileUi.muted(dark));
    chevron.setPadding(MobileUi.dp(a, 8), 0, 0, 0);
    row.addView(chevron, new LinearLayout.LayoutParams(-2, -2));

    Runnable open = () -> showDialog(a, options, selected[0], dark, font, picked -> {
      selected[0] = indexOf(options, picked.address);
      value.setText(picked.line());
      value.setTextColor(MobileUi.ink(dark));
      readable(value, 2);
      value.setLayoutParams(new HorizontalScrollView.LayoutParams(-1, -2));
      scroller.setFillViewport(true);
      listener.onPicked(picked);
    });
    surface.setOnClickListener(v -> open.run());
    scroller.setOnClickListener(v -> open.run());
    value.setOnClickListener(v -> open.run());

    if (shown == null)
      DetailUi.text(parent, "Selecione o endereço antes de agendar.", 13, false, dark, font);
  }

  static void showDialog(Activity a, List<ServiceAddresses.Option> options, int selected,
      boolean dark, Typeface font, Listener listener) {
    ScrollView scroll = new ScrollView(a);
    LinearLayout choices = new LinearLayout(a);
    choices.setOrientation(LinearLayout.VERTICAL);
    int inset = MobileUi.dp(a, 16);
    int gap = MobileUi.dp(a, 8);
    choices.setPadding(inset, gap, inset, gap);
    scroll.addView(choices);

    LinearLayout header = new LinearLayout(a);
    header.setOrientation(LinearLayout.VERTICAL);
    TextView heading = new TextView(a);
    heading.setText("Endereço do atendimento");
    heading.setTypeface(font, Typeface.BOLD);
    heading.setTextSize(18);
    heading.setTextColor(MobileUi.ink(dark));
    heading.setPadding(inset, inset, inset, inset / 2);
    header.addView(heading);
    TextView note = new TextView(a);
    note.setText("Toque na opção completa para selecionar.");
    note.setTextColor(MobileUi.muted(dark));
    note.setTextSize(13);
    note.setTypeface(font);
    note.setPadding(inset, 0, inset, gap);
    header.addView(note);

    AlertDialog dialog = new AlertDialog.Builder(a)
        .setCustomTitle(header)
        .setView(scroll)
        .setNegativeButton("Cancelar", null)
        .create();

    for (int i = 0; i < options.size(); i++) {
      ServiceAddresses.Option option = options.get(i);
      boolean current = i == selected;
      LinearLayout card = new LinearLayout(a);
      card.setOrientation(LinearLayout.VERTICAL);
      card.setPadding(MobileUi.dp(a, 12), MobileUi.dp(a, 10), MobileUi.dp(a, 12), MobileUi.dp(a, 10));
      card.setBackground(MobileUi.ripple(dark, MobileUi.surface(a, dark, current)));
      card.setMinimumHeight(MobileUi.dp(a, 56));

      TextView title = new TextView(a);
      title.setText(option.label);
      title.setTypeface(font, Typeface.BOLD);
      title.setTextSize(14);
      title.setTextColor(current ? MobileUi.blue(dark) : MobileUi.ink(dark));
      card.addView(title);

      TextView body = new TextView(a);
      body.setText(option.address);
      body.setTypeface(font);
      body.setTextSize(14);
      body.setTextColor(MobileUi.ink(dark));
      body.setSingleLine(false);
      body.setMaxLines(8);
      body.setPadding(0, MobileUi.dp(a, 4), 0, 0);
      card.addView(body);

      LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
      if (i > 0) params.topMargin = gap;
      choices.addView(card, params);
      card.setOnClickListener(v -> {
        dialog.dismiss();
        listener.onPicked(option);
      });
    }

    dialog.show();
    GradientDrawable surface = new GradientDrawable();
    surface.setColor(dark ? 0xff162335 : 0xfff4f7fb);
    surface.setCornerRadius(MobileUi.dp(a, 16));
    surface.setStroke(MobileUi.dp(a, 1), dark ? 0xff35475f : 0xffb5c5d8);
    dialog.getWindow().setBackgroundDrawable(surface);
    dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTypeface(font);
    dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(MobileUi.blue(dark));
  }
}
