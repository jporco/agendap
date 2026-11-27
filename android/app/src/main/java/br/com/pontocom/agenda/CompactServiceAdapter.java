package br.com.pontocom.agenda;

import android.content.Context;
import android.graphics.Typeface;
import android.view.*;
import android.widget.*;

/** Same labels and selected indexes; compact multiline rows in booking and service change. */
final class CompactServiceAdapter extends ArrayAdapter<String> {
  final boolean dark,listMode;final Typeface font;
  CompactServiceAdapter(Context context,boolean dark,Typeface font,String[] labels){this(context,dark,font,labels,false);}
  CompactServiceAdapter(Context context,boolean dark,Typeface font,String[] labels,boolean listMode){super(context,android.R.layout.simple_spinner_item,labels);this.dark=dark;this.font=font;this.listMode=listMode;}
  static final class Holder {TextView title,price;View divider;}
  View row(int position,View reused,boolean expanded){
    Context c=getContext();LinearLayout box;Holder h;
    if(reused instanceof LinearLayout&&reused.getTag() instanceof Holder){box=(LinearLayout)reused;h=(Holder)box.getTag();}
    else{
      box=new LinearLayout(c);box.setOrientation(LinearLayout.VERTICAL);h=new Holder();
      h.title=new TextView(c);h.title.setTypeface(font,Typeface.BOLD);h.title.setTextSize(14);h.title.setTextColor(MobileUi.ink(dark));box.addView(h.title,new LinearLayout.LayoutParams(-1,-2));
      h.price=new TextView(c);h.price.setTypeface(font);h.price.setTextSize(12);h.price.setTextColor(MobileUi.muted(dark));box.addView(h.price,new LinearLayout.LayoutParams(-1,-2));
      h.divider=new View(c);h.divider.setBackgroundColor(dark?0xff31445b:0xffd7e1ec);LinearLayout.LayoutParams line=new LinearLayout.LayoutParams(-1,MobileUi.dp(c,1));line.topMargin=MobileUi.dp(c,6);box.addView(h.divider,line);box.setTag(h);
    }
    String label=getItem(position);String[] lines=(label==null?"":label).split("\n",2);
    h.title.setText(lines[0]);h.price.setText(lines.length>1?lines[1]:"");h.price.setVisibility(lines.length>1?View.VISIBLE:View.GONE);
    h.divider.setVisibility(expanded&&position<getCount()-1?View.VISIBLE:View.GONE);
    box.setBackgroundColor(dark?0xff142131:0xfff3f6fa);box.setMinimumHeight(MobileUi.dp(c,48));
    box.setPadding(MobileUi.dp(c,12),MobileUi.dp(c,6),MobileUi.dp(c,12),MobileUi.dp(c,6));return box;
  }
  @Override public View getView(int p,View old,ViewGroup parent){return row(p,old,listMode);}
  @Override public View getDropDownView(int p,View old,ViewGroup parent){return row(p,old,true);}
}
