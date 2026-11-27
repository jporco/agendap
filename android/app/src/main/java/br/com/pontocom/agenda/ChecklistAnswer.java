package br.com.pontocom.agenda;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.view.View;
import android.widget.RadioButton;
import android.widget.RadioGroup;

/** Visible yes/no choices; keeps the existing encrypted draft's 0/1/2 format. */
final class ChecklistAnswer extends RadioGroup {
  private final int yes = View.generateViewId(), no = View.generateViewId();
  ChecklistAnswer(Context context, String question, Typeface font, int foreground, int outline, int accent) {
    super(context);
    setOrientation(HORIZONTAL);
    setContentDescription(question);
    for (int index = 0; index < 2; index++) {
      RadioButton choice = new RadioButton(context);
      choice.setId(index == 0 ? yes : no);
      choice.setText(index == 0 ? "Sim" : "Não");
      choice.setContentDescription(question + ": " + choice.getText());
      choice.setTypeface(font);
      choice.setTextColor(foreground);
      choice.setTextSize(17);
      choice.setMinHeight(dp(52));
      choice.setPadding(dp(12), dp(8), dp(12), dp(8));
      choice.setButtonTintList(new ColorStateList(new int[][]{new int[]{android.R.attr.state_checked},new int[]{}},new int[]{accent,outline}));
      StateListDrawable background = new StateListDrawable();
      background.addState(new int[]{android.R.attr.state_checked},border(accent));
      background.addState(new int[]{},border(outline));
      choice.setBackground(background);
      LayoutParams layout = new LayoutParams(0, -2, 1);
      if(index == 0)layout.rightMargin=dp(8);
      addView(choice,layout);
    }
  }
  private int dp(int value) {return Math.round(value*getResources().getDisplayMetrics().density);}
  private GradientDrawable border(int color) {
    GradientDrawable shape=new GradientDrawable();
    shape.setCornerRadius(dp(6));shape.setStroke(dp(1),color);
    shape.setColor(android.graphics.Color.TRANSPARENT);return shape;
  }
  int selection() {return getCheckedRadioButtonId()==yes ? 1 : getCheckedRadioButtonId()==no ? 2 : 0;}
  void selection(int position) {if(position==1)check(yes);else if(position==2)check(no);else clearCheck();}
  void onChange(Runnable callback) {setOnCheckedChangeListener((group,id)->callback.run());}
}
