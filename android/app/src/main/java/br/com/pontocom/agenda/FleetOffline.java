package br.com.pontocom.agenda;

import android.content.Context;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.*;

/** Encrypted offline facts. Evidence is removed only after server reconciliation. */
final class FleetOffline {
  private static final ExecutorService worker=Executors.newSingleThreadExecutor();
  private static final AtomicBoolean running=new AtomicBoolean();
  private static final ChannelRetry retry=new ChannelRetry();
  static String key(Vault v){return "fleet-outbox-"+NotificationRoutes.account(v);}
  static synchronized JSONArray queue(Vault v) throws Exception {
    String data=v.get(key(v));return data.isEmpty()?new JSONArray():new JSONArray(data);
  }
  static synchronized void save(Vault v, JSONArray queue){v.put(key(v),queue.toString());}
  static synchronized JSONObject enqueue(Context c, JSONObject draft) throws Exception {
    Vault v=new Vault(c); JSONArray queue=queue(v);
    if(queue.length()>=100)throw new IOException("Armazenamento da frota cheio; conecte para enviar os registros anteriores. Nada foi apagado.");
    String id=draft.getString("request_id");
    for(int i=0;i<queue.length();i++)if(queue.getJSONObject(i).getString("id").equals(id))return queue.getJSONObject(i);
    if(draft.optString("fuel").isEmpty())throw new IOException("Selecione o combustível.");
    Object km=FleetRules.odometer(draft);
    JSONObject body=new JSONObject().put("request_id",id).put("vehicle",draft.getInt("vehicle"))
        .put("version",draft.getInt("version")).put("action",draft.getString("action"))
        .put("odometer",km).put("fuel",draft.getString("fuel")).put("notes",draft.optString("notes"));
    boolean check=draft.optBoolean("required")||draft.optBoolean("optional_check");
    JSONObject files=new JSONObject(),uploads=new JSONObject();
    if(check){
      JSONObject answers=new JSONObject(), raw=draft.optJSONObject("answers");
      for(String item:FleetActivity.checklistKeys(draft)){
        if(raw==null||!(raw.opt(item) instanceof Boolean))throw new IOException("Responda todos os itens do checklist.");
        answers.put(item,raw.getBoolean(item));
      }
      body.put("answers",answers);
      if(!draft.optString("checklist_ticket").isEmpty())body.put("checklist_ticket",draft.getString("checklist_ticket"));
      JSONObject original=draft.optJSONObject("files");
      for(int i=0;i<FleetActivity.POS.length;i++){
        String position=FleetActivity.POS[i],file=original==null?"":original.optString(position);
        if(file.isEmpty()&&i<5)throw new IOException("Fotografe os quatro lados e o painel.");
        if(!file.isEmpty()){
          if(!file.matches("fleet-[A-Za-z0-9-]+\\.jpg")||!new File(c.getFilesDir(),file).isFile())throw new IOException("Foto indisponível. O preenchimento foi preservado.");
          files.put(position,file);
          if(draft.optJSONObject("uploads")!=null&&!draft.getJSONObject("uploads").optString(position).isEmpty())uploads.put(position,draft.getJSONObject("uploads").getString(position));
        }
      }
    }
    JSONObject record=new JSONObject().put("id",id).put("occurred_at",Gps.iso(System.currentTimeMillis()))
        .put("operation",body).put("observed",draft.optJSONObject("observed")==null?new JSONObject():draft.getJSONObject("observed"))
        .put("items",FleetActivity.checklistItems(draft));
    record.put("actor",new JSONObject(v.get("user")).getInt("id"));
    if(!draft.optString("authorization").isEmpty())record.put("authorization",draft.optString("authorization"));
    JSONObject entry=new JSONObject().put("id",id).put("record",record).put("files",files).put("uploads",uploads)
        .put("car_name",draft.optString("car_name")).put("state","queued").put("account",NotificationRoutes.account(v));
    queue.put(entry);save(v,queue);retry.reset(NotificationRoutes.account(v));return entry;
  }
  static synchronized void update(Vault v, JSONObject entry) throws Exception {
    String key="fleet-outbox-"+entry.getString("account"),stored=v.get(key);JSONArray all=stored.isEmpty()?new JSONArray():new JSONArray(stored);for(int i=0;i<all.length();i++)if(all.getJSONObject(i).getString("id").equals(entry.getString("id")))all.put(i,entry);v.put(key,all.toString());
  }
  static synchronized void received(Context c,Vault v,JSONObject entry,JSONObject result,String cacheKey) throws Exception {
    String outbox="fleet-outbox-"+entry.getString("account"),stored=v.get(outbox);JSONArray all=stored.isEmpty()?new JSONArray():new JSONArray(stored),remaining=new JSONArray();
    for(int i=0;i<all.length();i++)if(!all.getJSONObject(i).getString("id").equals(entry.getString("id")))remaining.put(all.get(i));
    String historyKey="fleet-offline-history-"+entry.getString("account");
    JSONArray history;try{history=new JSONArray(v.get(historyKey));}catch(Exception ignored){history=new JSONArray();}
    JSONObject record=new JSONObject(result.toString());record.remove("fleet");
    history.put(record);JSONArray bounded=new JSONArray();for(int i=Math.max(0,history.length()-100);i<history.length();i++)bounded.put(history.get(i));
    JSONObject canonical=result.optJSONObject("fleet");
    if(canonical!=null)v.put(cacheKey,canonical.toString());
    v.put(historyKey,bounded.toString());v.put(outbox,remaining.toString());
    JSONObject files=entry.getJSONObject("files");for(Iterator<String> keys=files.keys();keys.hasNext();){String file=files.optString(keys.next());if(file.matches("fleet-[A-Za-z0-9-]+\\.jpg"))new File(c.getFilesDir(),file).delete();}
  }
  static JSONObject projected(Context c,JSONObject source) {
    try {
      Vault v=new Vault(c);JSONObject state=new JSONObject(source.toString());JSONArray all=queue(v);
      for(int n=0;n<all.length();n++){
        JSONObject entry=all.getJSONObject(n),record=entry.getJSONObject("record"),body=record.getJSONObject("operation");
        JSONArray cars=state.optJSONArray("vehicles");if(cars==null)continue;
        for(int i=0;i<cars.length();i++){
          JSONObject car=cars.getJSONObject(i);if(car.optInt("id")!=body.optInt("vehicle"))continue;
          String action=body.optString("action");car.put("provisional",true);if(!body.isNull("odometer"))car.put("odometer",body.get("odometer"));
          if(body.has("answers")){long checked=Math.max(NotificationRoutes.stamp(record.optString("occurred_at")),NotificationRoutes.stamp(car.optString("other_holder_at")));car.put("check_required",false).put("last_check_day",FleetRules.day(NotificationRoutes.stamp(record.optString("occurred_at")))).put("user_check_at",Gps.iso(checked));}
          if(action.equals("pickup")){
            JSONObject user=new JSONObject(v.get("user"));JSONObject own=new JSONObject().put("vehicle",car.getInt("id")).put("vehicle_name",car.optString("name"))
                .put("plate",car.optString("plate")).put("user",user.getInt("id")).put("user_name",user.optString("name",user.optString("username")))
                .put("pickup_request",entry.getString("id")).put("provisional",true).put("check_required",false);
            state.put("own",own);car.put("holder",new JSONObject(own.toString())).put("state","in_use")
                .put("last_holder",user.getInt("id")).put("responsible_changed",false);
          }else if(action.equals("return")){JSONObject own=state.optJSONObject("own");if(own!=null&&own.optInt("vehicle")==car.optInt("id"))state.put("own",JSONObject.NULL);car.put("holder",JSONObject.NULL).put("state","available");}
          else {JSONObject own=state.optJSONObject("own");if(own!=null)own.put("check_required",false);}
        }
      }
      FleetRules.update(state);state.put("offline_pending",all.length());return state;
    }catch(Exception ignored){return source;}
  }
  static void request(Context context){
    Context c=context.getApplicationContext();if(!running.compareAndSet(false,true))return;
    worker.execute(()->{try{flush(c);}finally{running.set(false);}});
  }
  static void flush(Context c){
    Vault v=new Vault(c);String server=v.get("server"),token=v.get("token"),scope=NotificationRoutes.account(v),cacheKey=FleetActivity.cacheKey(v);
    if(token.isEmpty()||!retry.ready(scope))return;
    try {
      JSONArray all=queue(v);Api api=new Api(v,server,token);boolean canonicalReceived=false;
      for(int i=0;i<all.length();i++){
        if(!token.equals(v.get("token"))||!scope.equals(NotificationRoutes.account(v)))return;
        JSONObject entry=all.getJSONObject(i),record=entry.getJSONObject("record");
        api.request("POST","/api/fleet/offline/",record);
        JSONObject files=entry.getJSONObject("files"),uploads=entry.getJSONObject("uploads");JSONArray ids=new JSONArray();
        for(Iterator<String> keys=files.keys();keys.hasNext();){
          String position=keys.next(),id=uploads.optString(position);
          if(id.isEmpty()){
            File file=new File(c.getFilesDir(),files.getString(position));byte[] bytes;
            try(FileInputStream in=new FileInputStream(file);ByteArrayOutputStream out=new ByteArrayOutputStream()){
              byte[] buffer=new byte[8192];int count;while((count=in.read(buffer))!=-1){out.write(buffer,0,count);if(out.size()>10*1024*1024)throw new IOException("Foto muito grande.");}bytes=out.toByteArray();
            }
            String photo=UUID.nameUUIDFromBytes((entry.getString("id")+":"+position).getBytes("UTF-8")).toString();
            JSONObject result=(JSONObject)api.uploadFleet(record.getJSONObject("operation").getInt("vehicle"),position,bytes,entry.getString("id"),photo);
            if(!token.equals(v.get("token"))||!scope.equals(NotificationRoutes.account(v)))return;
            id=result.getString("id");uploads.put(position,id);update(v,entry);
          }
          ids.put(id);
        }
        JSONObject result=(JSONObject)api.request("POST","/api/fleet/offline/"+entry.getString("id")+"/reconcile/",new JSONObject().put("photos",ids));
        if(!token.equals(v.get("token"))||!scope.equals(NotificationRoutes.account(v)))return;
        received(c,v,entry,result,cacheKey);canonicalReceived=result.optJSONObject("fleet")!=null;OfflineSync.broadcast(c);
      }
      JSONObject user=new JSONObject(v.get("user")),caps=user.optJSONObject("capabilities");
      if(caps!=null&&caps.optBoolean("fleet_view")&&!(all.length()>0&&canonicalReceived)){
        JSONObject current=(JSONObject)api.request("GET","/api/fleet/",null);
        if(token.equals(v.get("token"))&&scope.equals(NotificationRoutes.account(v))){
          JSONObject before=FleetActivity.object(v.get(cacheKey)),after=new JSONObject(current.toString());
          for(String field:new String[]{"checklist_ticket","offline_authorization"}){before.remove(field);after.remove(field);}
          boolean changed=!before.toString().equals(after.toString());
          v.put(cacheKey,current.toString());if(changed||all.length()>0)OfflineSync.broadcast(c);
        }
      }
      v.put("fleet-offline-error-"+scope,"");
      retry.success(scope);
    }catch(Exception error){retry.failed(scope);if(token.equals(v.get("token")))v.put("fleet-offline-error-"+scope,"Registros e fotos guardados; nova tentativa automática ao comunicar com o servidor. "+error.getMessage());}
  }
}
