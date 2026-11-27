package br.com.pontocom.agenda;

import android.content.Context;
import android.graphics.*;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.StateListDrawable;
import android.widget.*;

/** Native radio semantics and scalable tank artwork; no default fuel is invented. */
final class FuelPicker extends RadioGroup {
  private final boolean compact;
  interface Changed {
    void select(String value);
  }
  FuelPicker(Context context, boolean dark, Typeface font, String selected, boolean enabled,
      Changed changed) {
    super(context);
    Paint caption = new Paint();
    caption.setTypeface(font);
    caption.setTextSize(11 * getResources().getDisplayMetrics().scaledDensity);
    float widest = 0;
    for (String label : FleetActivity.FUEL_LABEL)
      widest = Math.max(widest, caption.measureText(label));
    compact = 5 * (widest + MobileUi.dp(context, 8)) + MobileUi.dp(context, 20)
        <= MobileUi.dp(context, getResources().getConfiguration().screenWidthDp - 36);
    setOrientation(HORIZONTAL);
    setContentDescription("Nível de combustível");
    String[] values = FleetActivity.FUELS, labels = FleetActivity.FUEL_LABEL;
    for (int i = 0; i < values.length; i++) {
      final String value = values[i];
      RadioButton option = new RadioButton(context);
      option.setId(android.view.View.generateViewId());
      option.setTag(value);
      option.setButtonDrawable((Drawable) null);
      option.setText(labels[i]);
      option.setTextSize(11);
      option.setTypeface(font);
      option.setTextColor(MobileUi.ink(dark));
      option.setGravity(android.view.Gravity.CENTER);
      option.setMinWidth(0);
      option.setMinHeight(MobileUi.dp(context, 78));
      int padding = MobileUi.dp(context, 4);
      option.setPadding(padding, padding, padding, padding);
      StateListDrawable bg = new StateListDrawable();
      bg.addState(new int[] {android.R.attr.state_checked}, MobileUi.surface(context, dark, true));
      bg.addState(new int[] {}, MobileUi.surface(context, dark, false));
      option.setBackground(bg);
      Tank icon = new Tank(i, dark);
      int w = MobileUi.dp(context, 34), h = MobileUi.dp(context, 38);
      icon.setBounds(0, 0, w, h);
      option.setCompoundDrawables(null, icon, null, null);
      option.setCompoundDrawablePadding(MobileUi.dp(context, 4));
      option.setEnabled(enabled);
      option.setAlpha(enabled ? 1 : .55f);
      LayoutParams p = new LayoutParams(0, MobileUi.dp(context, 80), 1);
      if (compact && i > 0)
        p.leftMargin = MobileUi.dp(context, 5);
      addView(option, p);
      option.setChecked(value.equals(selected));
    }
    setOnCheckedChangeListener((group, id) -> {
      RadioButton option = findViewById(id);
      if (option != null && option.isEnabled())
        changed.select((String) option.getTag());
    });
  }
  // A small-screen 3+2 grid retains native RadioGroup semantics and avoids five tall rows.
  @Override
  protected void onMeasure(int widthSpec, int heightSpec) {
    if (compact) {
      super.onMeasure(widthSpec, heightSpec);
      return;
    }
    int width = MeasureSpec.getSize(widthSpec), gap = MobileUi.dp(getContext(), 6);
    int cell = (width - gap * 2) / 3, height = MobileUi.dp(getContext(), 80);
    for (int i = 0; i < getChildCount(); i++)
      getChildAt(i).measure(MeasureSpec.makeMeasureSpec(cell, MeasureSpec.EXACTLY),
          MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY));
    setMeasuredDimension(width, resolveSize(height * 2 + gap, heightSpec));
  }
  @Override
  protected void onLayout(boolean changed, int l, int t, int r, int b) {
    if (compact) {
      super.onLayout(changed, l, t, r, b);
      return;
    }
    int gap = MobileUi.dp(getContext(), 6), cell = (r - l - gap * 2) / 3;
    int height = MobileUi.dp(getContext(), 80);
    for (int i = 0; i < getChildCount(); i++) {
      int x = (i % 3) * (cell + gap) + (i >= 3 ? (cell + gap) / 2 : 0);
      int y = i / 3 * (height + gap);
      getChildAt(i).layout(x, y, x + cell, y + height);
    }
  }
  static final class Tank extends Drawable {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF body = new RectF(8, 12, 40, 51), liquid = new RectF();
    private final Path clip = new Path(), hose = new Path();
    private final float level;
    private final int color;
    Tank(int index, boolean dark) {
      level = new float[] {1, .75f, .5f, .25f, .08f}[index];
      color = index == 4 ? (dark ? 0xffff8992 : 0xffca3c4b)
          : index == 3   ? (dark ? 0xffefc46e : 0xffaa690b)
                         : (dark ? 0xff72d7ba : 0xff238267);
      clip.addRoundRect(body, 6, 6, Path.Direction.CW);
      hose.moveTo(40, 20);
      hose.lineTo(44, 20);
      hose.quadTo(47, 20, 47, 23);
      hose.lineTo(47, 37);
      hose.quadTo(47, 42, 42, 40);
      hose.lineTo(42, 31);
    }
    @Override
    public void draw(Canvas c) {
      c.save();
      c.translate(getBounds().left, getBounds().top);
      c.scale(getBounds().width() / 52f, getBounds().height() / 56f);
      paint.setColor(color);
      paint.setStyle(Paint.Style.FILL);
      paint.setAlpha(28);
      c.drawRoundRect(body, 6, 6, paint);
      int save = c.save();
      c.clipPath(clip);
      paint.setAlpha(175);
      liquid.set(8, 51 - 39 * level, 40, 51);
      c.drawRect(liquid, paint);
      c.restoreToCount(save);
      paint.setAlpha(255);
      c.drawRoundRect(19, 5, 30, 11, 2, 2, paint);
      paint.setStyle(Paint.Style.STROKE);
      paint.setStrokeWidth(1.8f);
      paint.setStrokeCap(Paint.Cap.ROUND);
      c.drawRoundRect(body, 6, 6, paint);
      c.drawPath(hose, paint);
      c.drawLine(15, 22, 19, 22, paint);
      c.drawLine(15, 31, 19, 31, paint);
      c.drawLine(15, 41, 19, 41, paint);
      c.restore();
    }
    @Override
    public void setAlpha(int alpha) {}
    @Override
    public void setColorFilter(ColorFilter filter) {
      paint.setColorFilter(filter);
    }
    @Override
    public int getOpacity() {
      return PixelFormat.TRANSLUCENT;
    }
  }
}
