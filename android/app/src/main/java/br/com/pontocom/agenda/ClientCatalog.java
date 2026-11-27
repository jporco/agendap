package br.com.pontocom.agenda;

import android.content.*;
import android.database.Cursor;
import android.database.sqlite.*;
import java.text.Normalizer;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.*;

/** Account-scoped encrypted catalog. Checkpoint commits together with each batch. */
final class ClientCatalog extends SQLiteOpenHelper {
  static final String UPDATE="br.com.pontocom.agenda.CLIENT_CATALOG_UPDATE";
  private static final ExecutorService worker=Executors.newSingleThreadExecutor();
  private static final AtomicBoolean running=new AtomicBoolean();
  private static final ChannelRetry retry=new ChannelRetry();
  final Vault vault;
  ClientCatalog(Context c){super(c.getApplicationContext(),"client-catalog.db",null,2);vault=new Vault(c);}
  public void onCreate(SQLiteDatabase db){db.execSQL("CREATE TABLE clients(scope TEXT,id INTEGER,body TEXT,PRIMARY KEY(scope,id))");db.execSQL("CREATE TABLE checkpoint(scope TEXT PRIMARY KEY,cursor TEXT,complete INTEGER NOT NULL DEFAULT 0)");}
  public void onUpgrade(SQLiteDatabase db,int a,int b){
    if(a<2){db.delete("clients",null,null);db.delete("checkpoint",null,null);}
  }
  static String fold(String value){return Normalizer.normalize(value,Normalizer.Form.NFD).replaceAll("\\p{M}","").toLowerCase(Locale.ROOT);}
  boolean ready(){try{if(!MobileUi.can(new JSONObject(vault.get("user")),"mobile_view_clients"))return false;}catch(Exception invalid){return false;}try(Cursor c=getReadableDatabase().rawQuery("SELECT complete FROM checkpoint WHERE scope=?",new String[]{NotificationRoutes.account(vault)})){return c.moveToFirst()&&c.getInt(0)==1;}}
  String cursor(){try(Cursor c=getReadableDatabase().rawQuery("SELECT cursor FROM checkpoint WHERE scope=?",new String[]{NotificationRoutes.account(vault)})){return c.moveToFirst()?c.getString(0):"";}}
  void apply(String scope,JSONObject data)throws Exception {
    boolean complete=ready();
    SQLiteDatabase db=getWritableDatabase();db.beginTransaction();try{
      JSONArray rows=data.getJSONArray("items");for(int i=0;i<rows.length();i++){
        JSONObject row=rows.getJSONObject(i);int id=row.getInt("id");
        if(row.optBoolean("deleted")){db.delete("clients","scope=? AND id=?",new String[]{scope,""+id});continue;}
        ContentValues v=new ContentValues();v.put("scope",scope);v.put("id",id);v.put("body",vault.encrypt(row.toString()));db.insertWithOnConflict("clients",null,v,SQLiteDatabase.CONFLICT_REPLACE);
      }
      ContentValues v=new ContentValues();v.put("scope",scope);v.put("cursor",data.getString("cursor"));v.put("complete",complete||!data.optBoolean("has_more")?1:0);db.insertWithOnConflict("checkpoint",null,v,SQLiteDatabase.CONFLICT_REPLACE);
      db.setTransactionSuccessful();
    }finally{db.endTransaction();}
  }
  JSONObject search(String query,int page)throws Exception {
    JSONArray result=new JSONArray();int total=0;String[] words=fold(query.trim()).split("\\s+");
    try(Cursor c=getReadableDatabase().rawQuery("SELECT body FROM clients WHERE scope=? ORDER BY id",new String[]{NotificationRoutes.account(vault)})){
      while(c.moveToNext()){
        JSONObject row=new JSONObject(vault.decrypt(c.getString(0)));JSONObject d=row.optJSONObject("data");
        StringBuilder addresses=new StringBuilder(row.optString("address"));
        JSONArray extras=row.optJSONArray("service_addresses");
        if(extras!=null)for(int i=0;i<extras.length();i++){JSONObject a=extras.optJSONObject(i);if(a!=null)addresses.append(' ').append(a.optString("address"));}
        String text=fold(row.optString("name")+" "+row.optString("code")+" "+(d==null?"":d.optString("document"))+" "+addresses);boolean matches=true;
        for(String word:words)if(!text.contains(word)){matches=false;break;}
        if(matches){if(total>=(page-1)*30&&result.length()<30)result.put(row);total++;}
      }
    }
    JSONObject user=new JSONObject(vault.get("user"));return new JSONObject().put("results",result).put("items",result).put("total",total).put("page",page).put("next_page",total>page*30?page+1:0).put("server_at",Gps.iso(System.currentTimeMillis())).put("capabilities",user.optJSONObject("capabilities"));
  }
  static JSONObject search(Context c,String query,int page)throws Exception {
    try(ClientCatalog db=new ClientCatalog(c)){
      if(!db.ready())throw new java.io.IOException("O catálogo ainda está sendo baixado. Conecte para concluir a primeira sincronização.");
      return db.search(query,page);
    }
  }
  static void request(Context context){Context c=context.getApplicationContext();String scope=NotificationRoutes.account(new Vault(c));if(!retry.ready(scope)||!running.compareAndSet(false,true))return;
    worker.execute(()->{try{sync(c);retry.success(scope);}catch(Exception ignored){retry.failed(scope);}finally{running.set(false);}});
  }
  static void changed(Context context){retry.reset(NotificationRoutes.account(new Vault(context)));request(context);}
  static void sync(Context c)throws Exception {
    Vault v=new Vault(c);String account=NotificationRoutes.account(v),token=v.get("token");
    if(token.isEmpty())return;
    try(ClientCatalog db=new ClientCatalog(c)){
      JSONObject user=new JSONObject(v.get("user"));
      if(!MobileUi.can(user,"mobile_view_clients")){
        db.getWritableDatabase().delete("clients","scope=?",new String[]{account});db.getWritableDatabase().delete("checkpoint","scope=?",new String[]{account});return;
      }
      Api api=new Api(v,v.get("server"),token);
      for(int batch=0;batch<5;batch++){
        JSONObject data;
        try{data=(JSONObject)api.request("GET","/api/mobile/client-catalog/?after="+android.net.Uri.encode(db.cursor()),null,3500,8000);}
        catch(Api.Failure denied){
          if(denied.status==403&&account.equals(NotificationRoutes.account(v))&&token.equals(v.get("token"))){
            db.getWritableDatabase().delete("clients","scope=?",new String[]{account});
            db.getWritableDatabase().delete("checkpoint","scope=?",new String[]{account});
            JSONObject current=new JSONObject(v.get("user"));JSONObject caps=current.optJSONObject("capabilities");
            if(caps!=null){caps.put("mobile_view_clients",false);v.put("user",current.toString());}
            c.sendBroadcast(new Intent(UPDATE).setPackage(c.getPackageName()));
          }
          throw denied;
        }
        if(!account.equals(NotificationRoutes.account(v))||!token.equals(v.get("token")))return;
        db.apply(account,data);
        if(data.getJSONArray("items").length()>0)c.sendBroadcast(new Intent(UPDATE).setPackage(c.getPackageName()));
        if(!data.optBoolean("has_more"))break;
      }
    }
  }
}
