package br.com.pontocom.agenda;

import java.util.*;
import org.json.*;

/** Account/server-scoped encrypted personal preferences; no upstream credentials or edits. */
final class PricePreferences {
  static final Object lock=new Object();
  static String storage(String account){return "price-preferences-pending-"+account;}
  static String key(String source,int id){return source+":"+id;}
  static JSONObject pending(Vault vault,String account){return ManagementActivity.object(vault.get(storage(account)));}
  static JSONObject get(Vault vault,String account,String source,int id){synchronized(lock){JSONObject row=pending(vault,account).optJSONObject(key(source,id));return row==null?new JSONObject():ManagementActivity.object(row.toString());}}
  static void change(Vault vault,String account,String source,int id,JSONObject changes){
    synchronized(lock){try{JSONObject all=pending(vault,account),row=all.optJSONObject(key(source,id));if(row==null)row=new JSONObject();Iterator<String> keys=changes.keys();while(keys.hasNext()){String field=keys.next();row.put(field,changes.get(field));}all.put(key(source,id),row);vault.put(storage(account),all.toString());}catch(JSONException e){throw new IllegalStateException(e);}}
  }
  static String savedStorage(String account,String source){return "price-personal-items-"+account+"-"+source;}
  static void remember(Vault vault,String account,String source,JSONObject item){
    synchronized(lock){try{JSONObject saved=ManagementActivity.object(vault.get(savedStorage(account,source))),copy=ManagementActivity.object(item.toString());String id=String.valueOf(item.optInt("id"));
      if(!copy.optBoolean("favorite")&&copy.optString("note").isEmpty())saved.remove(id);else {copy.put("cached_at",System.currentTimeMillis());saved.put(id,copy);}
      while(saved.length()>200){String oldest=null;long at=Long.MAX_VALUE;Iterator<String> keys=saved.keys();while(keys.hasNext()){String k=keys.next();long when=saved.optJSONObject(k).optLong("cached_at");if(when<at){oldest=k;at=when;}}if(oldest==null)break;saved.remove(oldest);}
      vault.put(savedStorage(account,source),saved.toString());
    }catch(JSONException error){throw new IllegalStateException(error);}}
  }
  static JSONArray saved(Vault vault,String account,String source){synchronized(lock){JSONObject all=ManagementActivity.object(vault.get(savedStorage(account,source)));JSONArray result=new JSONArray();Iterator<String> keys=all.keys();while(keys.hasNext()){JSONObject row=apply(vault,account,source,all.optJSONObject(keys.next()));if(row.optBoolean("favorite"))result.put(row);}return result;}}
  static boolean hasPendingGeneral(Vault vault,String account){synchronized(lock){Iterator<String> keys=pending(vault,account).keys();while(keys.hasNext())if(keys.next().startsWith("general:"))return true;return false;}}
  static JSONObject apply(Vault vault,String account,String source,JSONObject original){
    JSONObject row=ManagementActivity.object(original.toString()),patch=get(vault,account,source,original.optInt("id"));
    try{if(patch.has("favorite"))row.put("favorite",patch.optBoolean("favorite"));if(patch.has("note"))row.put("note",patch.optString("note"));row.put("note_conflict",patch.optBoolean("conflict"));}catch(JSONException ignored){}return row;
  }
  static synchronized void flush(Api api,String account,String token) throws Exception {
    JSONObject copy; synchronized(lock){copy=pending(api.vault,account);}
    Iterator<String> keys=copy.keys();int count=0;
    while(keys.hasNext()&&count++<40){
      if(!account.equals(NotificationRoutes.account(api.vault))||!token.equals(api.vault.get("token")))return;
      String key=keys.next();String[] parts=key.split(":");if(parts.length!=2||!parts[0].equals("general"))continue;JSONObject original=copy.getJSONObject(key),body=new JSONObject().put("source",parts[0]).put("id",Integer.parseInt(parts[1]));
      if(original.has("favorite"))body.put("favorite",original.getBoolean("favorite"));
      if(original.has("note")&&!original.optBoolean("conflict"))body.put("note",original.getString("note")).put("note_version",original.optInt("note_version"));
      if(body.length()==2)continue;
      try{
        JSONObject result=(JSONObject)api.request("PUT","/api/price-catalog/favorites/",body,5000,8000);
        synchronized(lock){
          JSONObject all=pending(api.vault,account),current=all.optJSONObject(key);if(current==null)continue;
          for(String field:new String[]{"favorite","note"})if(body.has(field)&&current.has(field)&&body.get(field).equals(current.get(field)))current.remove(field);
          if(!current.has("note")){current.remove("note_version");current.remove("conflict");current.remove("server_note");current.remove("server_note_version");}
          else if(body.has("note")&&current.optInt("note_version")==body.optInt("note_version"))current.put("note_version",result.optInt("note_version"));
          if(current.length()==0)all.remove(key);else all.put(key,current);api.vault.put(storage(account),all.toString());
          JSONObject saved=ManagementActivity.object(api.vault.get(savedStorage(account,parts[0]))),stored=saved.optJSONObject(parts[1]);
          if(stored!=null){stored.put("favorite",result.optBoolean("favorite")).put("note",result.optString("note")).put("note_version",result.optInt("note_version"));remember(api.vault,account,parts[0],apply(api.vault,account,parts[0],stored));}
        }
      }catch(Api.Failure error){
        if(error.status!=409)throw error;
        JSONObject server=error.data==null?null:error.data.optJSONObject("current");
        if(server!=null)change(api.vault,account,parts[0],Integer.parseInt(parts[1]),new JSONObject().put("conflict",true).put("server_note",server.optString("note")).put("server_note_version",server.optInt("note_version")));
      }
    }
  }
}
