package br.com.pontocom.agenda;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Field-wise compare-and-swap, preserving text typed during network requests. */
final class SharedCompletion implements AutoCloseable {
  interface Form {
    JSONObject read(); void apply(JSONObject fields); void appointment(JSONObject job);
    void message(String text, boolean conflict); void ended(JSONObject job);
  }
  final Activity activity;final Api api;final Form form;final int job;
  final Handler handler=new Handler(Looper.getMainLooper());
  final ExecutorService worker=Executors.newSingleThreadExecutor();
  JSONObject base, remote;int version;volatile boolean closed,running,blocked;boolean applying;
  final Runnable poll=()->sync(null);
  SharedCompletion(Activity activity,Api api,int job,JSONObject base,int version,Form form) {
    this.activity=activity;this.api=api;this.job=job;this.base=copy(base);this.remote=copy(base);this.version=version;this.form=form;
    handler.postDelayed(poll,800);
  }
  static JSONObject copy(JSONObject value) {try{return new JSONObject(value.toString());}catch(Exception e){return new JSONObject();}}
  static boolean same(Object a,Object b) {
    if(a instanceof JSONObject&&b instanceof JSONObject){JSONObject x=(JSONObject)a,y=(JSONObject)b;if(x.length()!=y.length())return false;Iterator<String> keys=x.keys();while(keys.hasNext()){String key=keys.next();if(!y.has(key)||!same(x.opt(key),y.opt(key)))return false;}return true;}
    return Objects.equals(a,b);
  }
  static void mergeAnswers(JSONObject next,JSONObject nextBase,JSONObject live,JSONObject sent,JSONObject basis,JSONObject remote,boolean success,boolean conflict) throws JSONException {
    JSONObject answers=copy(live.optJSONObject("answers")==null?new JSONObject():live.optJSONObject("answers"));
    JSONObject old=copy(nextBase.optJSONObject("answers")==null?new JSONObject():nextBase.optJSONObject("answers"));
    JSONObject values=remote.optJSONObject("answers"),posted=sent.optJSONObject("answers"),original=basis.optJSONObject("answers");
    if(values==null)return;
    Iterator<String> questions=values.keys();
    while(questions.hasNext()) {
      String item=questions.next();int before=original==null?0:original.optInt(item),submitted=posted==null?0:posted.optInt(item);
      boolean dirty=submitted!=before;
      if(answers.optInt(item)==submitted&&!(conflict&&dirty)){answers.put(item,values.get(item));old.put(item,values.get(item));}
      else if(success&&dirty)old.put(item,values.get(item));
    }
    next.put("answers",answers);nextBase.put("answers",old);
  }
  void changed(){if(closed||applying)return;handler.removeCallbacks(poll);handler.postDelayed(poll,1200);}
  void sync(Runnable done) {
    if(closed)return;
    if(running){if(done!=null)form.message("Aguarde a confirmação do preenchimento em andamento e tente concluir novamente.",false);return;}
    if(blocked){if(done!=null)form.message("Confira o conflito antes de concluir.",true);return;}
    if(done==null&&!activity.hasWindowFocus()){handler.postDelayed(poll,4000);return;}
    handler.removeCallbacks(poll);running=true;
    JSONObject sent=copy(form.read()),basis=copy(base),changes=new JSONObject();
    try{Iterator<String> keys=sent.keys();while(keys.hasNext()){String key=keys.next();if(!same(sent.opt(key),basis.opt(key)))changes.put(key,sent.opt(key));}}catch(JSONException ignored){}
    worker.execute(()->{
      JSONObject answer=null;Exception failure=null;
      try {
        answer=(JSONObject)api.request(changes.length()==0?"GET":"PATCH","/api/appointments/"+job+"/joint-draft/"+(changes.length()==0?"?known_version="+version:""),changes.length()==0?null:new JSONObject().put("changes",changes).put("base",basis));
        if(answer.has("appointment"))OfflineStore.get(activity).saveRemote(answer.getJSONObject("appointment"));
      }catch(Exception error){failure=error;if(error instanceof Api.Failure)answer=((Api.Failure)error).data;}
      JSONObject result=answer;Exception error=failure;
      activity.runOnUiThread(()->{
        running=false;if(closed||activity.isFinishing()||activity.isDestroyed())return;
        if(result!=null&&result.has("appointment")) {
          JSONObject currentJob=result.optJSONObject("appointment");
          if(currentJob.optString("status").equals("completed")||currentJob.optString("status").equals("cancelled")){close();form.ended(currentJob);return;}
          form.appointment(currentJob);version=currentJob.optInt("version");
        }
        if(result!=null&&result.optJSONObject("fields")!=null) {
          remote=copy(result.optJSONObject("fields"));
          JSONObject live=copy(form.read()),next=copy(live),nextBase=copy(base);
          boolean conflict=error instanceof Api.Failure&&((Api.Failure)error).status==409;
          try {
            Iterator<String> keys=remote.keys();
            while(keys.hasNext()) {
              String key=keys.next();boolean dirty=changes.has(key);
              if(key.equals("answers")){mergeAnswers(next,nextBase,live,sent,basis,remote,error==null,conflict);continue;}
              if(same(live.opt(key),sent.opt(key))&&!(conflict&&dirty)) {next.put(key,remote.opt(key));nextBase.put(key,remote.opt(key));}
              else if(error==null&&dirty)nextBase.put(key,remote.opt(key));
            }
          }catch(JSONException ignored){}
          base=nextBase;applying=true;form.apply(next);applying=false;
          new Vault(activity).put(baseKey(new Vault(activity),job),base.toString());
          if(conflict){blocked=true;form.message(error.getMessage(),true);return;}
        }
        if(error!=null)form.message("Sem confirmação do servidor. Seu preenchimento continua salvo neste celular. "+error.getMessage(),false);
        else form.message("Preenchimento compartilhado salvo. Alterações de outros técnicos aparecem automaticamente.",false);
        if(done!=null&&error!=null&&OfflineSync.connectionError(error)){done.run();return;}
        if(done!=null&&error==null) {
          if(!same(form.read(),remote))form.message("Há alterações mais recentes. Confira o preenchimento e tente concluir novamente.",false);
          else done.run();
        }
        if(!closed)handler.postDelayed(poll,error==null?4000:8000);
      });
    });
  }
  static String baseKey(Vault vault,int job){return "joint_base_"+NotificationRoutes.account(vault)+"_"+job;}
  void useRemote() {if(!blocked)return;applying=true;form.apply(copy(remote));applying=false;base=copy(remote);blocked=false;new Vault(activity).put(baseKey(new Vault(activity),job),base.toString());form.message("Versão compartilhada carregada. Confira antes de concluir.",false);changed();}
  void keepLocal() {if(!blocked)return;base=copy(remote);blocked=false;new Vault(activity).put(baseKey(new Vault(activity),job),base.toString());changed();}
  public void close(){closed=true;handler.removeCallbacksAndMessages(null);worker.shutdownNow();}
}
