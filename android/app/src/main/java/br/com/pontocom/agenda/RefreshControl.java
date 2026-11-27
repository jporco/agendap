package br.com.pontocom.agenda;

import android.content.Context;
import android.content.res.ColorStateList;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ProgressBar;

/** A 48 dp refresh action whose indicator occupies the same space as the idle icon. */
final class RefreshControl extends FrameLayout {
  private final ImageButton button;
  private final ProgressBar indicator;
  private final boolean dark;
  private final String idle, working;
  private boolean busy, warning;

  RefreshControl(Context context, boolean dark, String idle, String working, Runnable action) {
    super(context);
    this.dark = dark;
    this.idle = idle;
    this.working = working;
    int size = MobileUi.dp(context, 48);
    setMinimumWidth(size);
    setMinimumHeight(size);
    button = MobileUi.toolbarIcon(context, dark, R.drawable.ic_sync, idle, true, action);
    addView(button, new LayoutParams(-1, -1));
    indicator = new ProgressBar(context, null, android.R.attr.progressBarStyleSmall);
    indicator.setIndeterminateTintList(ColorStateList.valueOf(MobileUi.blue(dark)));
    indicator.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    indicator.setVisibility(View.GONE);
    int iconSize = MobileUi.dp(context, 22);
    addView(indicator, new LayoutParams(iconSize, iconSize, Gravity.CENTER));
    update();
  }

  void setBusy(boolean busy) {
    this.busy = busy;
    update();
  }

  @Override public void setEnabled(boolean enabled) {
    super.setEnabled(enabled);
    if (button != null) button.setEnabled(enabled && !busy);
  }

  void setWarning(boolean warning) {
    if (this.warning == warning) return;
    this.warning = warning;
    button.setImageResource(warning ? R.drawable.ic_sync_warning : R.drawable.ic_sync);
    button.setColorFilter(warning ? (dark ? 0xfff3bd80 : 0xff805019) : MobileUi.blue(dark));
    update();
  }

  private void update() {
    boolean animated = busy && (Build.VERSION.SDK_INT < 26
        || android.animation.ValueAnimator.areAnimatorsEnabled());
    indicator.setVisibility(animated ? View.VISIBLE : View.GONE);
    button.setImageAlpha(animated ? 0 : 255);
    button.setEnabled(isEnabled() && !busy);
    String label = busy ? working : warning ? "Revisar sincronização" : idle;
    if (!label.contentEquals(button.getContentDescription())) button.setContentDescription(label);
    if (Build.VERSION.SDK_INT >= 26) button.setTooltipText(label);
  }
}
