package br.com.pontocom.agenda;

import android.content.Context;
import android.graphics.*;
import android.net.Uri;
import java.io.*;
import java.net.HttpURLConnection;
import org.json.JSONObject;

/** Bounded self-portrait conversion; originals and location metadata are never uploaded. */
final class ProfilePhotos {
  static final int MAX_BYTES=1024*1024;
  static byte[] prepare(Context context,Uri uri) throws Exception {
    Bitmap original = decode(context, uri);
    try {
      float side = Math.min(original.getWidth(), original.getHeight());
      return square(original, (original.getWidth()-side)/2, (original.getHeight()-side)/2, side);
    } finally { original.recycle(); }
  }

  static Bitmap decode(Context context, Uri uri) throws Exception {
    BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
    try(InputStream input=context.getContentResolver().openInputStream(uri)){BitmapFactory.decodeStream(input,null,options);}
    if(options.outWidth<=0||options.outHeight<=0||(long)options.outWidth*options.outHeight>100000000L
        ||!("image/jpeg".equals(options.outMimeType)||"image/png".equals(options.outMimeType)||"image/webp".equals(options.outMimeType)))
      throw new IOException("Escolha uma foto JPEG, PNG ou WebP válida.");
    options.inSampleSize=1;while(Math.max(options.outWidth,options.outHeight)/options.inSampleSize>1536)options.inSampleSize*=2;
    options.inJustDecodeBounds=false;options.inPreferredConfig=Bitmap.Config.ARGB_8888;
    Bitmap image;
    try(InputStream input=context.getContentResolver().openInputStream(uri)){image=BitmapFactory.decodeStream(input,null,options);}
    if(image==null)throw new IOException("Não foi possível abrir a foto.");
    Bitmap oriented=null;
    try {
      int orientation=1;
      try(InputStream input=context.getContentResolver().openInputStream(uri)){orientation=new androidx.exifinterface.media.ExifInterface(input).getAttributeInt(androidx.exifinterface.media.ExifInterface.TAG_ORIENTATION,1);}
      catch(IOException ignored){}
      Matrix m=new Matrix();
      switch(orientation){case 2:m.setScale(-1,1);break;case 3:m.setRotate(180);break;case 4:m.setScale(1,-1);break;case 5:m.setRotate(90);m.postScale(-1,1);break;case 6:m.setRotate(90);break;case 7:m.setRotate(-90);m.postScale(-1,1);break;case 8:m.setRotate(-90);break;}
      oriented=Bitmap.createBitmap(image,0,0,image.getWidth(),image.getHeight(),m,true);
      return oriented;
    } finally { if(oriented!=image)image.recycle(); }
  }

  static byte[] square(Bitmap original, float x, float y, float side) throws IOException {
    Bitmap crop = Bitmap.createBitmap(512, 512, Bitmap.Config.ARGB_8888);
    try {
      Canvas canvas = new Canvas(crop);
      canvas.drawColor(Color.WHITE);
      float scale = 512f / side;
      canvas.scale(scale, scale);
      canvas.drawBitmap(original, -x, -y, new Paint(Paint.FILTER_BITMAP_FLAG));
      ByteArrayOutputStream output = new ByteArrayOutputStream();
      if (!crop.compress(Bitmap.CompressFormat.JPEG, 88, output) || output.size() > MAX_BYTES)
        throw new IOException("Não foi possível gerar o recorte da foto.");
      return output.toByteArray();
    } finally { crop.recycle(); }
  }
  static byte[] download(Api api,JSONObject user) throws Exception {
    String path=user.optString("avatar_thumb_url");
    if(path.isEmpty()||path.equals("null"))return null;
    if(!path.startsWith("/api/users/"+user.getInt("id")+"/avatar/?"))throw new IOException("Endereço da foto inválido.");
    HttpURLConnection c=api.open(path,"GET");
    try {
      if(c.getResponseCode()!=200||c.getContentType()==null||!c.getContentType().startsWith("image/"))throw new IOException("Não foi possível carregar a foto atual.");
      try(InputStream input=c.getInputStream();ByteArrayOutputStream output=new ByteArrayOutputStream()){
        byte[] chunk=new byte[4096];int read;
        while((read=input.read(chunk))!=-1){output.write(chunk,0,read);if(output.size()>MAX_BYTES)throw new IOException("Foto maior que 1 MB.");}
        return output.toByteArray();
      }
    }finally{c.disconnect();}
  }
}
