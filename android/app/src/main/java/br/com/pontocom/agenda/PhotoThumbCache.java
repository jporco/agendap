package br.com.pontocom.agenda;

import android.content.Context;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

/** Disposable encrypted previews, separate from immutable outbox photo files. */
final class PhotoThumbCache {
  private static final Object LOCK=new Object();
  final Context context;final Vault vault;final String account;
  PhotoThumbCache(Context c,Vault v){context=c.getApplicationContext();vault=v;account=NotificationRoutes.account(v);}
  File file(String key)throws Exception{
    byte[] digest=MessageDigest.getInstance("SHA-256").digest((account+":"+key).getBytes(StandardCharsets.UTF_8));
    StringBuilder name=new StringBuilder();for(byte b:digest)name.append(String.format(Locale.ROOT,"%02x",b&255));
    File dir=new File(context.getCacheDir(),"appointment-thumbs");
    if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("Cache indisponível.");
    return new File(dir,name+".thumb");
  }
  byte[] read(File file)throws Exception{
    synchronized(LOCK){
      if(!file.isFile()||file.length()>512*1024)return null;
      try{
        byte[] encrypted=new AtomicFile(file).readFully();
        byte[] bytes=Base64.decode(vault.decrypt(new String(encrypted,StandardCharsets.UTF_8)),Base64.NO_WRAP);
        file.setLastModified(System.currentTimeMillis());return bytes;
      }catch(Exception e){new AtomicFile(file).delete();return null;}
    }
  }
  void write(File file,byte[] bytes)throws Exception{
    synchronized(LOCK){
      AtomicFile atomic=new AtomicFile(file);FileOutputStream output=null;
      try{output=atomic.startWrite();output.write(vault.encrypt(Base64.encodeToString(bytes,Base64.NO_WRAP)).getBytes(StandardCharsets.UTF_8));atomic.finishWrite(output);}
      catch(Exception e){if(output!=null)atomic.failWrite(output);throw e;}
      File[] files=file.getParentFile().listFiles((dir,name)->name.endsWith(".thumb"));
      if(files!=null&&files.length>64){Arrays.sort(files,(a,b)->Long.compare(a.lastModified(),b.lastModified()));for(int i=0;i<files.length-64;i++)new AtomicFile(files[i]).delete();}
    }
  }
  void promote(String operation,int remote)throws Exception{
    byte[] bytes=read(file("local-"+operation));if(bytes!=null)write(file("remote-"+remote),bytes);
  }
}
