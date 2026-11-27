package br.com.pontocom.agenda;

import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The established appointment sections, shared with read-only supervision. */
final class DetailUi {
  static TextView text(LinearLayout parent, String value, int size, boolean bold,
      boolean dark, Typeface font) {
    TextView t = new TextView(parent.getContext());
    t.setText(value);
    t.setTextSize(size);
    t.setTextColor(MobileUi.ink(dark));
    t.setTypeface(font, bold ? Typeface.BOLD : Typeface.NORMAL);
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.bottomMargin = MobileUi.dp(parent.getContext(), 4);
    parent.addView(t, p);
    return t;
  }
  static LinearLayout section(LinearLayout parent, String label, boolean dark, Typeface font) {
    android.content.Context c = parent.getContext();
    LinearLayout card = new LinearLayout(c);
    card.setOrientation(LinearLayout.VERTICAL);
    GradientDrawable surface = new GradientDrawable();
    surface.setColor(dark ? 0xff203044 : 0xffffffff);
    surface.setStroke(MobileUi.dp(c, 1), dark ? 0xff5a7694 : 0xffb4c6d8);
    surface.setCornerRadius(MobileUi.dp(c, 8));
    card.setBackground(surface);
    card.setPadding(MobileUi.dp(c, 10), MobileUi.dp(c, 6), MobileUi.dp(c, 10), MobileUi.dp(c, 8));
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.topMargin = MobileUi.dp(c, 10);
    parent.addView(card, p);
    TextView heading = text(card, label, 11, true, dark, font);
    heading.setTextColor(dark ? 0xff89b9f3 : 0xff2663a6);
    heading.setPadding(0, 0, 0, MobileUi.dp(c, 2));
    return card;
  }
  static void request(TextView text, boolean dark) {
    android.content.Context c = text.getContext();
    GradientDrawable surface = new GradientDrawable();
    surface.setColor(dark ? 0xff16293b : 0xfff4f8fd);
    surface.setStroke(MobileUi.dp(c, 1), dark ? 0xff314f69 : 0xffcedef0);
    surface.setCornerRadius(MobileUi.dp(c, 8));
    text.setPadding(MobileUi.dp(c, 12), MobileUi.dp(c, 10), MobileUi.dp(c, 12), MobileUi.dp(c, 10));
    text.setBackground(surface);
  }
}
