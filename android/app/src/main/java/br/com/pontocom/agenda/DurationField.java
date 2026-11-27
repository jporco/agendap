package br.com.pontocom.agenda;

import android.content.Context;
import android.text.*;
import android.view.Gravity;
import android.widget.*;
import java.io.IOException;
import java.util.Locale;

final class DurationField extends LinearLayout {
  static final int[] PRESETS = {10,30,60,120,180,240,300,360,420,480,540,600,660,720};
  final EditText input;
  private Runnable changed = () -> {};
  private int minutes = 60;
  private boolean setting;
  DurationField(Context context, int color, int muted, boolean dark) {
    super(context); setGravity(Gravity.CENTER_VERTICAL);
    input = new EditText(context); input.setTextColor(color); input.setHintTextColor(muted);
    input.setTextSize(16); input.setSingleLine(true); input.setHint("HH:MM"); input.setContentDescription("Duração prevista");
    input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
    addView(input, new LayoutParams(0, -2, 1));
    Button presets = new Button(context); presets.setText("▾"); presets.setContentDescription("Durações predefinidas");
    addView(presets, new LayoutParams((int)(52*getResources().getDisplayMetrics().density), -2));
    presets.setOnClickListener(view -> {
      String[] labels = new String[PRESETS.length]; for(int i=0;i<labels.length;i++)labels[i]=label(PRESETS[i]);
      ChoiceDialog.show(context, dark, "Duração prevista", null, labels, (dialog,index) -> setMinutes(PRESETS[index]), "Voltar", null);
    });
    input.setOnFocusChangeListener((view, focused) -> {
      if (focused && parse(input.getText().toString()) > 0) {
        setting = true; input.setText(String.format(Locale.US,"%02d:%02d",minutes/60,minutes%60)); input.selectAll(); setting = false;
      }
    });
    input.addTextChangedListener(new TextWatcher(){public void beforeTextChanged(CharSequence s,int a,int c,int f){}public void onTextChanged(CharSequence s,int a,int b,int c){if(setting)return;int value=parse(s.toString());if(value>0){minutes=value;input.setError(null);}changed.run();}public void afterTextChanged(Editable e){}});
    setMinutes(60);
  }
  static int parse(String value) {
    for(int n:PRESETS)if(label(n).equals(value.trim()))return n;
    if(!value.trim().matches("\\d{1,2}:\\d{2}"))return -1;
    String[] parts=value.trim().split(":");int h=Integer.parseInt(parts[0]),m=Integer.parseInt(parts[1]);
    int total=h*60+m;return m<60&&total>0&&total<=720?total:-1;
  }
  static String label(int minutes) {
    if(minutes==60)return "1 hora";
    if(minutes<60)return minutes+" minutos";
    if(minutes%60==0)return minutes/60+" horas";
    return String.format(Locale.US,"%02d:%02d",minutes/60,minutes%60);
  }
  void setMinutes(int value) { minutes=value; setting=true; input.setText(label(value)); setting=false; changed.run(); }
  int minutes() throws IOException {int result=parse(input.getText().toString());if(result<1){input.setError("Use HH:MM, entre 00:01 e 12:00.");throw new IOException("Informe uma duração válida entre 00:01 e 12:00.");}return result;}
  void onChange(Runnable listener) {changed=listener;}
}
