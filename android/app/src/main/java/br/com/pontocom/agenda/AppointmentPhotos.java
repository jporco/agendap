package br.com.pontocom.agenda;

import android.app.Activity;
import android.graphics.*;
import android.util.*;
import android.widget.ImageView;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Private, bounded thumbnail cache. Full images are downloaded only when opened. */
final class AppointmentPhotos {
  interface Ready {void accept(JSONArray rows,boolean cached);}
  final Activity host;final Vault vault;final Api api;final String account,token;
  final ExecutorService worker=Executors.newFixedThreadPool(2);
  final ExecutorService localWorker=Executors.newSingleThreadExecutor();
  final ExecutorService metadataWorker=Executors.newSingleThreadExecutor();
  final PhotoThumbCache disk;
  final LruCache<String,Bitmap> thumbs=new LruCache<String,Bitmap>(4*1024*1024){protected int sizeOf(String k,Bitmap b){return b.getByteCount();}};
  volatile boolean closed;
  AppointmentPhotos(Activity activity,Vault storage){host=activity;vault=storage;account=NotificationRoutes.account(vault);token=vault.get("token");api=new Api(vault,vault.get("server"),token);disk=new PhotoThumbCache(activity,storage);}
  boolean valid(){return !closed&&!host.isDestroyed()&&!host.isFinishing()&&account.equals(NotificationRoutes.account(vault))&&token.equals(vault.get("token"));}
  String metadata(int job){return "appointment-photo-list-"+account+"-"+job;}
  static boolean reference(JSONObject row){return row.optString("category").equals("reference")||row.optString("category").equals("document");}
  static String phase(JSONObject row){String p=row.optString("category");return p.equals("reference")||p.equals("document")?"Agendamento / referência":p.equals("before")?"Início do atendimento":p.equals("after")?"Depois do atendimento":"Durante o atendimento";}
  void load(int job,Ready ready){
    if(closed)return;
    metadataWorker.execute(()->{
      JSONArray remote;try{remote=new JSONArray(vault.get(metadata(job)));}catch(Exception e){remote=new JSONArray();}
      try{deliver(join(remote,job),true,ready);}catch(Exception ignored){}
      if(!"true".equals(vault.get("server_online")))return;
      try{remote=(JSONArray)api.request("GET","/api/appointments/"+job+"/attachments/",null,4000,8000);if(!valid())return;vault.put(metadata(job),remote.toString());deliver(join(remote,job),false,ready);}catch(Exception ignored){}
    });
  }
  JSONArray join(JSONArray remote,int job)throws Exception {
    JSONArray result=new JSONArray();HashSet<String> seen=new HashSet<>();
    Set<String> withdrawn=OfflineStore.get(host).withdrawnPhotos();
    JSONArray local=OfflineStore.get(host).localPhotos(job);
    for(JSONArray source:new JSONArray[]{remote,local})for(int i=0;i<source.length();i++){
      JSONObject row=new JSONObject(source.getJSONObject(i).toString());row.remove("image");
      if(!row.optString("content_type").startsWith("image/"))continue;
      String media=row.has("local_id")?row.optString("local_id"):row.optString("media_id","");
      if(withdrawn.contains(media))continue;
      String key=!media.isEmpty()&&!media.equals("null")?"media:"+media:"remote:"+row.optInt("id");if(seen.add(key))result.put(row);
    }
    return result;
  }
  void deliver(JSONArray rows,boolean cached,Ready ready){host.runOnUiThread(()->{if(valid())ready.accept(rows,cached);});}
  String key(JSONObject item){return (item.has("local_id")?"local-"+item.optString("local_id"):"remote-"+item.optInt("id"));}
  File cached(String key)throws Exception {return disk.file(key);}
  byte[] read(File file)throws Exception {return disk.read(file);}
  void write(File file,byte[] bytes)throws Exception {disk.write(file,bytes);}
  void bind(ImageView view,JSONObject item){
    if(closed)return;final String key=key(item);view.setTag(key);view.setImageDrawable(null);Bitmap hit=thumbs.get(key);if(hit!=null){view.setImageBitmap(hit);return;}
    ExecutorService executor=item.has("local_id")?localWorker:worker;
    try{executor.execute(()->{Bitmap image=null;try{
      File cache=cached(key);byte[] bytes=read(cache);if(bytes==null){
        if(item.has("local_id"))bytes=OfflineStore.get(host).photoBytes(item.getString("local_id"));
        else if("true".equals(vault.get("server_online")))bytes=api.downloadPhoto(item.optInt("id"),true);
        if(bytes!=null){image=PhotoPreparation.decode(bytes,240);try{write(cache,PhotoPreparation.thumbnail(image));}catch(Exception ignored){}}
      }else image=PhotoPreparation.decode(bytes,240);
    }catch(Exception ignored){}
      final Bitmap result=image;host.runOnUiThread(()->{if(!valid()){if(result!=null)result.recycle();return;}if(result!=null){thumbs.put(key,result);if(key.equals(view.getTag()))view.setImageBitmap(result);}});
    });}catch(RejectedExecutionException ignored){}
  }
  void close(){closed=true;worker.shutdownNow();localWorker.shutdownNow();metadataWorker.shutdownNow();thumbs.evictAll();}
}
