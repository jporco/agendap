package br.com.pontocom.agenda;

import android.content.Context;
import android.graphics.*;
import android.net.Uri;
import androidx.exifinterface.media.ExifInterface;
import java.io.*;

/** Preparation for NEW captures only. Never pass an already queued operation through this class. */
final class PhotoPreparation {
  static final int TARGET_BYTES = 400 * 1024;
  static final int MAX_BYTES = 1800000;
  static final int THUMB_EDGE = 240;
  static final class Prepared {
    final byte[] image, thumbnail;
    Prepared(byte[] image, byte[] thumbnail) { this.image=image; this.thumbnail=thumbnail; }
  }
  static Prepared prepare(Context context, Uri uri) throws Exception {
    BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
    try(InputStream in=context.getContentResolver().openInputStream(uri)){BitmapFactory.decodeStream(in,null,options);}
    if(options.outWidth<=0||options.outHeight<=0)throw new IOException("Imagem inválida.");
    options.inSampleSize=1;
    // Bound peak bitmap allocation even on API 23 / small heaps.
    while(Math.max(options.outWidth,options.outHeight)/options.inSampleSize>1600)options.inSampleSize*=2;
    options.inJustDecodeBounds=false;
    Bitmap bitmap;
    try(InputStream in=context.getContentResolver().openInputStream(uri)){bitmap=BitmapFactory.decodeStream(in,null,options);}
    if(bitmap==null)throw new IOException("Não foi possível abrir a foto.");
    try {
      int orientation=1;
      try(InputStream in=context.getContentResolver().openInputStream(uri)){
        orientation=new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION,1);
      }catch(IOException ignored){}
      Matrix matrix=new Matrix();
      switch(orientation){
        case 2:matrix.setScale(-1,1);break;
        case 3:matrix.setRotate(180);break;
        case 4:matrix.setScale(1,-1);break;
        case 5:matrix.setRotate(90);matrix.postScale(-1,1);break;
        case 6:matrix.setRotate(90);break;
        case 7:matrix.setRotate(-90);matrix.postScale(-1,1);break;
        case 8:matrix.setRotate(-90);break;
      }
      float scale=Math.min(1f,1600f/Math.max(bitmap.getWidth(),bitmap.getHeight()));
      matrix.postScale(scale,scale);
      Bitmap oriented=Bitmap.createBitmap(bitmap,0,0,bitmap.getWidth(),bitmap.getHeight(),matrix,true);
      if(oriented!=bitmap){bitmap.recycle();bitmap=oriented;}
      return encode(bitmap);
    }finally{bitmap.recycle();}
  }
  /** Caller retains ownership of the bitmap. */
  static Prepared encode(Bitmap input) throws IOException {
    Bitmap current=scaled(input,1600);
    try {
      byte[] bytes=null;
      for(int edge:new int[]{1600,1280,1024}){
        Bitmap smaller=scaled(current,edge);
        if(smaller!=current){if(current!=input)current.recycle();current=smaller;}
        for(int quality:new int[]{78,68}){
          bytes=jpeg(current,quality);
          if(bytes.length<=TARGET_BYTES)return new Prepared(bytes,thumbnail(current));
        }
      }
      if(bytes==null||bytes.length>MAX_BYTES)throw new IOException("Não foi possível preparar a foto. O original foi preservado.");
      return new Prepared(bytes,thumbnail(current));
    }finally{if(current!=input)current.recycle();}
  }
  static Bitmap scaled(Bitmap input,int edge){
    int longest=Math.max(input.getWidth(),input.getHeight());
    if(longest<=edge)return input;
    float ratio=(float)edge/longest;
    return Bitmap.createScaledBitmap(input,Math.max(1,Math.round(input.getWidth()*ratio)),Math.max(1,Math.round(input.getHeight()*ratio)),true);
  }
  static byte[] jpeg(Bitmap image,int quality)throws IOException{
    ByteArrayOutputStream bytes=new ByteArrayOutputStream();
    if(!image.compress(Bitmap.CompressFormat.JPEG,quality,bytes))throw new IOException("Falha ao preparar imagem.");
    return bytes.toByteArray();
  }
  static byte[] thumbnail(Bitmap bitmap)throws IOException{
    Bitmap small=scaled(bitmap,THUMB_EDGE);
    try{return jpeg(small,72);}finally{if(small!=bitmap)small.recycle();}
  }
  static byte[] thumbnail(byte[] bytes)throws IOException{
    Bitmap image=decode(bytes,THUMB_EDGE);
    try{return thumbnail(image);}finally{image.recycle();}
  }
  static Bitmap decode(byte[] bytes,int edge)throws IOException{
    BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
    BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
    if(options.outWidth<=0||options.outHeight<=0)throw new IOException("Imagem inválida.");
    options.inSampleSize=1;
    while(Math.max(options.outWidth,options.outHeight)/options.inSampleSize>edge)options.inSampleSize*=2;
    options.inJustDecodeBounds=false;
    Bitmap bitmap=BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
    if(bitmap==null)throw new IOException("Não foi possível abrir a foto.");
    return bitmap;
  }
}
