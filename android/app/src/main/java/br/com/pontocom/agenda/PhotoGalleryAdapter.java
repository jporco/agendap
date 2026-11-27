package br.com.pontocom.agenda;

import android.content.Context;
import android.graphics.Typeface;
import android.text.TextUtils;
import android.view.*;
import android.widget.*;
import java.util.*;
import org.json.*;

/** One recycled scrolling list: stage headings and symmetric image / caption / state cells. */
final class PhotoGalleryAdapter extends BaseAdapter {
  interface Open {void accept(JSONObject item);}
  final Context context;final boolean dark;final Typeface font;final AppointmentPhotos photos;final Open open;
  final ArrayList<Object> data=new ArrayList<>();final int columns;JSONObject blocked=new JSONObject();
  PhotoGalleryAdapter(Context c,boolean dark,Typeface font,AppointmentPhotos photos,Open open){
    context=c;this.dark=dark;this.font=font;this.photos=photos;this.open=open;
    columns=c.getResources().getConfiguration().screenWidthDp<360||c.getResources().getConfiguration().fontScale>1.3f?2:3;
  }
  static String area(JSONObject item){String type=item.optString("category");return AppointmentPhotos.reference(item)?"reference":type.equals("before")||type.equals("during")||type.equals("after")?type:"other";}
  void update(JSONArray items,String selectedPhase){
    data.clear();try{blocked=new JSONObject(photos.vault.get("media_blocked"));}catch(Exception ignored){blocked=new JSONObject();}
    for(String phase:new String[]{"reference","before","during","after","other"}){
      ArrayList<JSONObject> group=new ArrayList<>();
      for(int i=0;i<items.length();i++){JSONObject item=items.optJSONObject(i);if(item!=null&&area(item).equals(phase)&&(selectedPhase.equals("all")||selectedPhase.equals(phase)))group.add(item);}
      if(group.isEmpty())continue;
      Collections.sort(group,(a,b)->{
        long at=NotificationRoutes.stamp(a.optString("captured_at",a.optString("uploaded_at")));
        long bt=NotificationRoutes.stamp(b.optString("captured_at",b.optString("uploaded_at")));
        return Long.compare(at,bt);
      });
      data.add(AppointmentPhotos.phase(group.get(0))+" · "+group.size());
      for(int i=0;i<group.size();i+=columns)data.add(new ArrayList<>(group.subList(i,Math.min(i+columns,group.size()))));
    }
    if(data.isEmpty())data.add("Nenhuma foto desta etapa no celular.");notifyDataSetChanged();
  }
  String state(JSONObject item){return !item.has("local_id")?"Recebida":blocked.has(item.optString("local_id"))?"Revisar envio":item.optBoolean("media_ready")?"Aguardando envio":"No celular";}
  @Override public int getCount(){return data.size();}
  @Override public Object getItem(int p){return data.get(p);}
  @Override public long getItemId(int p){return p;}
  @Override public int getViewTypeCount(){return 2;}
  @Override public int getItemViewType(int p){return data.get(p) instanceof String?0:1;}
  TextView label(int size,boolean bold){TextView t=new TextView(context);t.setTextSize(size);t.setTypeface(font,bold?Typeface.BOLD:Typeface.NORMAL);t.setTextColor(MobileUi.muted(dark));return t;}
  @Override public View getView(int p,View reused,ViewGroup parent){
    Object entry=data.get(p);
    if(entry instanceof String){TextView t=reused instanceof TextView?(TextView)reused:label(13,true);t.setText((String)entry);t.setPadding(0,MobileUi.dp(context,12),0,MobileUi.dp(context,6));return t;}
    LinearLayout row=reused instanceof LinearLayout?(LinearLayout)reused:new LinearLayout(context);row.setGravity(Gravity.TOP);
    if(row.getChildCount()==0)for(int i=0;i<columns;i++){
      LinearLayout cell=new LinearLayout(context);cell.setOrientation(LinearLayout.VERTICAL);
      ImageView image=new ImageView(context);image.setScaleType(ImageView.ScaleType.CENTER_CROP);image.setBackground(MobileUi.surface(context,dark,false));cell.addView(image,new LinearLayout.LayoutParams(-1,MobileUi.dp(context,96)));
      TextView name=label(12,false);name.setTextColor(MobileUi.ink(dark));name.setMinLines(2);name.setMaxLines(2);name.setEllipsize(TextUtils.TruncateAt.END);cell.addView(name,new LinearLayout.LayoutParams(-1,-2));
      TextView state=label(11,false);cell.addView(state,new LinearLayout.LayoutParams(-1,-2));
      LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(0,-2,1);size.setMargins(MobileUi.dp(context,3),MobileUi.dp(context,3),MobileUi.dp(context,3),MobileUi.dp(context,9));row.addView(cell,size);
    }
    ArrayList<?> values=(ArrayList<?>)entry;
    for(int i=0;i<columns;i++){
      LinearLayout cell=(LinearLayout)row.getChildAt(i);ImageView image=(ImageView)cell.getChildAt(0);
      if(i>=values.size()){cell.setVisibility(View.INVISIBLE);cell.setOnClickListener(null);image.setTag("");image.setImageDrawable(null);continue;}
      JSONObject item=(JSONObject)values.get(i);String caption=item.optString("name","Foto"),status=state(item);cell.setVisibility(View.VISIBLE);
      ((TextView)cell.getChildAt(1)).setText(caption);((TextView)cell.getChildAt(2)).setText(status);
      cell.setContentDescription(AppointmentPhotos.phase(item)+" · "+caption+" · "+status);cell.setOnClickListener(v->open.accept(item));
      image.setContentDescription("Abrir foto: "+AppointmentPhotos.phase(item)+" · "+caption);image.setOnClickListener(v->open.accept(item));photos.bind(image,item);
    }
    return row;
  }
}
