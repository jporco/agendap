package br.com.pontocom.agenda;

import android.content.*;
import android.database.DatabaseErrorHandler;
import android.database.sqlite.SQLiteDatabase;
import android.graphics.*;
import android.net.Uri;
import android.view.*;
import android.widget.*;
import androidx.exifinterface.media.ExifInterface;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.lang.reflect.Constructor;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

/** Synthetic files and a private DB/prefs namespace only; no login, server, camera or Activity. */
public class AndroidPhotos136Test extends TestCase {
  Context context;File directory;String prefix;
  @Override protected void setUp()throws Exception{
    Context target=InstrumentationRegistry.getInstrumentation().getTargetContext();
    prefix="qa136-"+System.nanoTime();directory=new File(target.getCacheDir(),prefix);assertTrue(directory.mkdirs());
    context=new ContextWrapper(target){
      @Override public Context getApplicationContext(){return this;}
      @Override public File getFilesDir(){File d=new File(directory,"files");d.mkdirs();return d;}
      @Override public File getCacheDir(){File d=new File(directory,"cache");d.mkdirs();return d;}
      @Override public File getDatabasePath(String name){return new File(directory,name);}
      @Override public SQLiteDatabase openOrCreateDatabase(String name,int mode,SQLiteDatabase.CursorFactory factory){return SQLiteDatabase.openOrCreateDatabase(getDatabasePath(name),factory);}
      @Override public SQLiteDatabase openOrCreateDatabase(String name,int mode,SQLiteDatabase.CursorFactory factory,DatabaseErrorHandler error){return SQLiteDatabase.openOrCreateDatabase(getDatabasePath(name).getPath(),factory,error);}
      @Override public SharedPreferences getSharedPreferences(String name,int mode){return super.getSharedPreferences(prefix+"-"+name,mode);}
    };
  }
  @Override protected void tearDown(){context.getSharedPreferences("private-vault",0).edit().clear().commit();removeSynthetic(directory);}
  void removeSynthetic(File file){if(file.isDirectory()){File[] children=file.listFiles();if(children!=null)for(File child:children)removeSynthetic(child);}file.delete();}
  OfflineStore store()throws Exception{Constructor<OfflineStore> ctor=OfflineStore.class.getDeclaredConstructor(Context.class);ctor.setAccessible(true);return ctor.newInstance(context);}
  Vault account()throws Exception{Vault v=new Vault(context);v.put("server","http://127.0.0.1:8021");v.put("user",new JSONObject().put("id",136).toString());return v;}
  public void testDensePhotoIsBoundedAndInputRemainsOwned()throws Exception{
    Bitmap original=Bitmap.createBitmap(1600,1200,Bitmap.Config.ARGB_8888);Random random=new Random(136);int[] row=new int[1600];
    try{
      for(int y=0;y<1200;y++){for(int x=0;x<row.length;x++)row[x]=0xff000000|random.nextInt(0xffffff);original.setPixels(row,0,row.length,0,y,row.length,1);}
      int pixel=original.getPixel(1,1);PhotoPreparation.Prepared photo=PhotoPreparation.encode(original);
      assertFalse(original.isRecycled());assertEquals(pixel,original.getPixel(1,1));assertTrue(photo.image.length<=PhotoPreparation.TARGET_BYTES);
      BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(photo.image,0,photo.image.length,bounds);assertTrue(Math.max(bounds.outWidth,bounds.outHeight)<=1600);
      Bitmap thumb=PhotoPreparation.decode(photo.thumbnail,240);try{assertTrue(Math.max(thumb.getWidth(),thumb.getHeight())<=240);}finally{thumb.recycle();}
    }finally{original.recycle();}
  }
  public void testExifRotationBeforeEncoding()throws Exception{
    Bitmap original=Bitmap.createBitmap(320,160,Bitmap.Config.ARGB_8888);original.eraseColor(Color.BLUE);File file=new File(directory,"portrait.jpg");
    try(FileOutputStream out=new FileOutputStream(file)){original.compress(Bitmap.CompressFormat.JPEG,90,out);}finally{original.recycle();}
    ExifInterface exif=new ExifInterface(file.getPath());exif.setAttribute(ExifInterface.TAG_ORIENTATION,"6");exif.saveAttributes();
    PhotoPreparation.Prepared photo=PhotoPreparation.prepare(context,Uri.fromFile(file));Bitmap decoded=PhotoPreparation.decode(photo.image,1600);
    try{assertEquals(160,decoded.getWidth());assertEquals(320,decoded.getHeight());}finally{decoded.recycle();}
  }
  public void testLegacyQueueFingerprintAndBytesSurviveThumbnailsAndReopen()throws Exception{
    Vault v=account();OfflineStore store=store();Bitmap bitmap=Bitmap.createBitmap(300,200,Bitmap.Config.ARGB_8888);bitmap.eraseColor(Color.RED);byte[] original;
    try{original=PhotoPreparation.jpeg(bitmap,82);}finally{bitmap.recycle();}
    JSONObject job=new JSONObject().put("id",136).put("status","working").put("version",1).put("offline_ticket","synthetic-ticket-never-sent");
    String id;
    try{
      store.enqueue(job,"photo",new JSONObject().put("source","camera").put("category","before"),original);
      id=store.localPhotos(136).getJSONObject(0).getString("local_id");String before=store.operation(id,false).toString();
      PhotoThumbCache cache=new PhotoThumbCache(context,v);assertNotNull(cache.read(cache.file("local-"+id)));
      assertTrue(Arrays.equals(original,store.photoBytes(id)));assertEquals(before,store.operation(id,false).toString());
      store.mediaReady(id);assertFalse(store.declaration(id).getJSONObject("payload").has("image"));
      assertTrue(Arrays.equals(original,store.photoBytes(id)));
    }finally{store.close();}
    store=store();try{assertTrue(Arrays.equals(original,store.photoBytes(id)));assertEquals(1,store.pending());assertEquals(1,store.mediaBatch().size());}finally{store.close();}
  }
  public void testCorruptPreviewDoesNotTouchOriginalAndAccountsDiffer()throws Exception{
    Vault v=account();PhotoThumbCache first=new PhotoThumbCache(context,v);File path=first.file("local-synthetic");
    try(FileOutputStream out=new FileOutputStream(path)){out.write(new byte[]{1,2,3});}assertNull(first.read(path));
    first.write(path,new byte[]{4,5,6});assertTrue(Arrays.equals(new byte[]{4,5,6},first.read(path)));
    v.put("user",new JSONObject().put("id",137).toString());PhotoThumbCache second=new PhotoThumbCache(context,v);assertFalse(path.equals(second.file("local-synthetic")));assertNull(second.read(second.file("local-synthetic")));
  }
  public void testWithdrawalKeepsOriginalUntilOrderedReceipt()throws Exception{
    Vault v=account();v.put("user",new JSONObject().put("id",136).put("capabilities",new JSONObject().put("manage_own_attachments",true)).toString());
    OfflineStore store=store();Bitmap bitmap=Bitmap.createBitmap(120,80,Bitmap.Config.ARGB_8888);bitmap.eraseColor(Color.BLUE);byte[] bytes;
    try{bytes=PhotoPreparation.jpeg(bitmap,80);}finally{bitmap.recycle();}
    try{
      JSONObject job=new JSONObject().put("id",136).put("status","working").put("version",1).put("offline_ticket","synthetic-ticket-never-sent");
      job=store.enqueue(job,"photo",new JSONObject().put("source","camera").put("category","before"),bytes);
      JSONObject photo=store.localPhotos(136).getJSONObject(0);String id=photo.getString("local_id"),original=store.operation(id,false).toString();store.mediaReady(id);
      job=store.withdrawPhoto(job,photo);
      assertEquals(0,store.localPhotos(136).length());assertEquals(0,store.mediaBatch().size());assertEquals(0,job.getInt("photo_count"));
      assertEquals(original,store.operation(id,false).toString());assertTrue(Arrays.equals(bytes,store.photoBytes(id)));
      String removal=store.batch().get(0);JSONObject op=store.operation(removal,false);assertEquals("photo_remove",op.getString("kind"));assertEquals(id,op.getString("previous_id"));
      store.acknowledge(removal);assertNull(store.operation(id,false));assertEquals(0,store.pending());
    }finally{store.close();}
  }
  public void testCompactServiceWrapsAndKeepsSelectionIndexes()throws Exception{
    InstrumentationRegistry.getInstrumentation().runOnMainSync(()->{
      String longName="Manutenção preventiva de impressoras e equipamentos com descrição extensa";
      CompactServiceAdapter adapter=new CompactServiceAdapter(context,false,Typeface.DEFAULT,new String[]{longName+"\nR$ 50,00 · valor fixo","Hora técnica\nR$ 90,00 / hora"});
      LinearLayout expanded=(LinearLayout)adapter.getDropDownView(0,null,new LinearLayout(context));
      expanded.measure(View.MeasureSpec.makeMeasureSpec(MobileUi.dp(context,240),View.MeasureSpec.EXACTLY),View.MeasureSpec.makeMeasureSpec(0,View.MeasureSpec.UNSPECIFIED));expanded.layout(0,0,expanded.getMeasuredWidth(),expanded.getMeasuredHeight());
      assertEquals(longName,((TextView)expanded.getChildAt(0)).getText().toString());assertTrue(((TextView)expanded.getChildAt(0)).getLineCount()>1);assertEquals(View.VISIBLE,expanded.getChildAt(2).getVisibility());
      View reused=adapter.getView(1,expanded,new LinearLayout(context));assertSame(expanded,reused);assertEquals(View.GONE,expanded.getChildAt(2).getVisibility());assertEquals("Hora técnica",((TextView)expanded.getChildAt(0)).getText().toString());
    });
  }
}
