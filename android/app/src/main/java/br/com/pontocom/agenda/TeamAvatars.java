package br.com.pontocom.agenda;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.LruCache;
import android.widget.ImageView;
import java.util.HashSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Small revision-keyed thumbnails, two downloads at most, scoped to this account/screen. */
final class TeamAvatars {
  final Activity host;
  final Api api;
  final ExecutorService worker=Executors.newFixedThreadPool(2);
  final LruCache<String,Bitmap> images=new LruCache<>(32);
  final HashSet<String> pending=new HashSet<>();
  final String account, token;
  volatile boolean closed;
  TeamAvatars(Activity activity,Api client){host=activity;api=client;account=NotificationRoutes.account(api.vault);token=api.vault.get("token");}
  void bind(ImageView view,JSONObject user){
    String key=user.optString("avatar_thumb_url");view.setTag(key);view.setImageDrawable(null);
    if(key.isEmpty()||key.equals("null"))return;
    Bitmap ready=images.get(key);if(ready!=null){view.setImageBitmap(ready);return;}
    synchronized(pending){if(!pending.add(key))return;}
    worker.execute(()->{
      Bitmap bitmap=null;
      try{byte[] data=ProfilePhotos.download(api,user);if(data!=null){BitmapFactory.Options o=new BitmapFactory.Options();o.inSampleSize=1;bitmap=BitmapFactory.decodeByteArray(data,0,data.length,o);}}
      catch(Exception ignored){}
      final Bitmap result=bitmap;
      host.runOnUiThread(()->{
        synchronized(pending){pending.remove(key);}
        if(closed||host.isDestroyed()||!account.equals(NotificationRoutes.account(api.vault))||!token.equals(api.vault.get("token")))return;
        if(result!=null){images.put(key,result);if(key.equals(view.getTag()))view.setImageBitmap(result);}
      });
    });
  }
  void close(){closed=true;worker.shutdownNow();images.evictAll();}
}
