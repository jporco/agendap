package br.com.pontocom.agenda;

import android.app.*;
import android.graphics.*;
import android.view.*;
import android.widget.*;
import java.io.*;

/** Full-screen local preview. Original file and checklist remain untouched. */
final class FleetPhotoViewer {
  static Bitmap decode(File file) throws IOException {
    BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;BitmapFactory.decodeFile(file.toString(),options);
    if(options.outWidth<=0||options.outHeight<=0)throw new IOException("Não foi possível abrir a foto.");
    options.inSampleSize=1;while(Math.max(options.outWidth,options.outHeight)/options.inSampleSize>2048)options.inSampleSize*=2;
    options.inJustDecodeBounds=false;Bitmap bitmap=BitmapFactory.decodeFile(file.toString(),options);
    if(bitmap==null)throw new IOException("Não foi possível abrir a foto.");return bitmap;
  }
  static Bitmap download(Api api,String path)throws Exception {
    if(!path.matches("/api/fleet/photos/[a-fA-F0-9-]{36}/file/"))throw new IOException("Foto indisponível.");
    java.net.HttpURLConnection connection=api.open(path,"GET");byte[] bytes;
    try{connection.setConnectTimeout(5000);connection.setReadTimeout(15000);if(connection.getResponseCode()!=200)throw new IOException("Foto indisponível ou acesso negado.");
      try(InputStream input=connection.getInputStream();ByteArrayOutputStream output=new ByteArrayOutputStream()){byte[] block=new byte[8192];int count;while((count=input.read(block))!=-1){if(output.size()+count>8*1024*1024)throw new IOException("Foto excede o limite de prévia.");output.write(block,0,count);}bytes=output.toByteArray();}
    }finally{connection.disconnect();}
    BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);if(options.outWidth<=0||options.outHeight<=0)throw new IOException("Foto inválida.");options.inSampleSize=1;while(Math.max(options.outWidth,options.outHeight)/options.inSampleSize>1600)options.inSampleSize*=2;options.inJustDecodeBounds=false;Bitmap bitmap=BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);if(bitmap==null)throw new IOException("Foto inválida.");return bitmap;
  }
  static Dialog show(Activity activity,Bitmap bitmap,String label,boolean dark,Typeface font){
    Dialog dialog=new Dialog(activity,dark?R.style.AppThemeDark:R.style.AppTheme);dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
    LinearLayout box=new LinearLayout(activity);box.setOrientation(LinearLayout.VERTICAL);box.setBackgroundColor(dark?0xff111d2c:0xfff4f7fb);
    box.setOnApplyWindowInsetsListener((v,insets)->{v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets;});
    LinearLayout heading=new LinearLayout(activity);heading.setGravity(Gravity.CENTER_VERTICAL);
    heading.addView(MobileUi.icon(activity,dark,R.drawable.ic_back,"Fechar foto ampliada",dialog::dismiss),new LinearLayout.LayoutParams(MobileUi.dp(activity,48),MobileUi.dp(activity,48)));
    TextView title=new TextView(activity);title.setText(label);title.setTextColor(MobileUi.ink(dark));title.setTypeface(font);title.setTextSize(16);heading.addView(title,new LinearLayout.LayoutParams(0,-2,1));box.addView(heading);
    ZoomImageView image=new ZoomImageView(activity);image.setImageBitmap(bitmap);image.setContentDescription("Foto da frota ampliável: "+label);box.addView(image,new LinearLayout.LayoutParams(-1,0,1));
    TextView hint=new TextView(activity);hint.setText("Dois dedos para ampliar · toque duplo para ajustar");hint.setTextColor(MobileUi.muted(dark));hint.setTextSize(12);hint.setTypeface(font);hint.setGravity(Gravity.CENTER);hint.setPadding(12,12,12,12);box.addView(hint);
    dialog.setContentView(box);dialog.setOnDismissListener(d->{image.setImageDrawable(null);bitmap.recycle();});dialog.show();dialog.getWindow().setLayout(-1,-1);box.requestApplyInsets();return dialog;
  }
}
