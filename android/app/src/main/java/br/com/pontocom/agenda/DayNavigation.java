package br.com.pontocom.agenda;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;

/** Equal side slots keep the date at the geometric center, including when Hoje is hidden. */
final class DayNavigation extends LinearLayout {
  final Button previous, today, next;
  final DateButton date;
  private final boolean hideToday;

  DayNavigation(Context c, boolean dark, Typeface font, boolean hideToday, String suffix,
      Runnable back, Runnable pick, Runnable now, Runnable forward) {
    super(c);
    this.hideToday = hideToday;
    setGravity(Gravity.CENTER_VERTICAL);
    setLayoutParams(new LinearLayout.LayoutParams(-1, -2));
    previous = control("‹", "Dia anterior" + suffix, dark, font, back);
    addView(previous, slot(false));
    View balance = new View(c);
    balance.setVisibility(INVISIBLE);
    balance.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    addView(balance, slot(true));
    date = new DateButton(c);
    style(date, dark, font);
    date.setContentDescription("Selecionar data" + suffix);
    date.setOnClickListener(v -> pick.run());
    LayoutParams center = new LayoutParams(0, MobileUi.dp(c, 48), 1);
    center.leftMargin = MobileUi.dp(c, 4);
    addView(date, center);
    today = control("Hoje", "Hoje" + suffix, dark, font, now);
    today.setTextSize(12);
    today.setTextColor(MobileUi.blue(dark));
    addView(today, slot(true));
    next = control("›", "Próximo dia" + suffix, dark, font, forward);
    addView(next, slot(true));
  }

  private LayoutParams slot(boolean gap) {
    LayoutParams p = new LayoutParams(MobileUi.dp(getContext(), 48), MobileUi.dp(getContext(), 48));
    p.leftMargin = gap ? MobileUi.dp(getContext(), 4) : 0;
    return p;
  }

  private void style(Button b, boolean dark, Typeface font) {
    MobileUi.button(b, dark);
    MobileUi.dateControl(b, dark);
    b.setTypeface(font, Typeface.BOLD);
    b.setIncludeFontPadding(false);
    b.setGravity(Gravity.CENTER);
  }

  private Button control(String text, String description, boolean dark, Typeface font,
      Runnable action) {
    Button b = new Button(getContext());
    style(b, dark, font);
    b.setText(text);
    b.setContentDescription(description);
    b.setOnClickListener(v -> action.run());
    return b;
  }

  void setDay(String iso, boolean current) {
    date.setDay(iso);
    today.setVisibility(hideToday && current ? INVISIBLE : VISIBLE);
  }

  void styleForAgenda(boolean dark) {
    int controlHeight = Math.max(MobileUi.dp(getContext(), 48),
        date.getLineHeight() * 2 + MobileUi.dp(getContext(), 12));
    for (int i = 0; i < getChildCount(); i++) {
      View child = getChildAt(i);
      android.view.ViewGroup.LayoutParams size = child.getLayoutParams();
      size.height = controlHeight;
      child.setLayoutParams(size);
    }
    for (Button control : new Button[]{previous, date, today, next}) {
      GradientDrawable background = new GradientDrawable();
      background.setCornerRadius(MobileUi.dp(getContext(), 10));
      background.setColor(control == date || control == today
          ? (dark ? 0xff1b2939 : 0xffeaf0f7)
          : android.graphics.Color.TRANSPARENT);
      GradientDrawable mask = new GradientDrawable();
      mask.setCornerRadius(MobileUi.dp(getContext(), 10));
      mask.setColor(android.graphics.Color.WHITE);
      control.setBackground(new android.graphics.drawable.InsetDrawable(
          new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(
              dark ? 0x406eaaff : 0x251769db), background, mask),
          0, MobileUi.dp(getContext(), 5), 0, MobileUi.dp(getContext(), 5)));
    }
    previous.setTextSize(24);
    next.setTextSize(24);
    date.setTextColor(MobileUi.blue(dark));
  }

  /** Preserve the complete date at larger font sizes instead of clipping it or shrinking text. */
  static final class DateButton extends Button {
    private String full = "", compact = "";
    DateButton(Context c) {
      super(c);
      setMaxLines(2);
    }
    void setDay(String iso) {
      String[] p = iso.split("-");
      full = p[2] + "/" + p[1] + "/" + p[0];
      compact = p[2] + "/" + p[1] + "\n" + p[0];
      fit();
    }
    private void fit() {
      int width = getWidth() - getPaddingLeft() - getPaddingRight();
      String value = width > 0 && getPaint().measureText(full) > width ? compact : full;
      if (!value.contentEquals(getText())) setText(value);
    }
    @Override protected void onSizeChanged(int w, int h, int oldw, int oldh) {
      super.onSizeChanged(w, h, oldw, oldh);
      fit();
    }
  }
}
