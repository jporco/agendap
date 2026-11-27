package br.com.pontocom.agenda;

import android.content.*;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Durable local writes and one nonblocking network writer. No connectivity dialogs. */
final class OfflineSync {
  private static final String UNREADABLE_PHOTO = "Foto local indisponível. Preserve os dados do aplicativo e solicite revisão.";
  /** Cap per cycle keeps weak phones responsive; leftover queue schedules another pass. */
  private static final int SYNC_OP_CAP = 20;
  private static final int MEDIA_OP_CAP = 4;
  static volatile boolean running;
  static volatile String phase = "";
  private static final Set<String> completionReceipts = new LinkedHashSet<>();
  static synchronized boolean completionReceived(String operation) {
    return completionReceipts.contains(operation);
  }
  private static synchronized void rememberCompletion(String operation) {
    completionReceipts.add(operation);
    if (completionReceipts.size() > 32) completionReceipts.remove(completionReceipts.iterator().next());
  }
  static boolean uploadingPhotos() { return mediaWriter.get(); }

  private static void phase(Context context, String label) {
    phase = label;
    broadcast(context);
  }
  private static final java.util.concurrent.atomic.AtomicBoolean writer = new java.util.concurrent.atomic.AtomicBoolean();
  private static final ExecutorService background = Executors.newSingleThreadExecutor();
  private static final ExecutorService mediaBackground = Executors.newSingleThreadExecutor();
  private static final java.util.concurrent.atomic.AtomicBoolean mediaWriter = new java.util.concurrent.atomic.AtomicBoolean();
  private static final java.util.concurrent.atomic.AtomicBoolean mediaScheduled = new java.util.concurrent.atomic.AtomicBoolean();
  private static final java.util.concurrent.atomic.AtomicBoolean scheduled = new java.util.concurrent.atomic.AtomicBoolean();
  private static final java.util.concurrent.atomic.AtomicBoolean requestedAgain = new java.util.concurrent.atomic.AtomicBoolean();
  static void broadcast(Context c) {
    c.sendBroadcast(new Intent(DispatchService.UPDATE).setPackage(c.getPackageName()));
  }
  static void request(Context c) {
    Context app = c.getApplicationContext();
    if (!scheduled.compareAndSet(false, true)) {requestedAgain.set(true);return;}
    background.execute(() -> {try{synchronize(app);}finally{scheduled.set(false);if(!writer.get()&&requestedAgain.getAndSet(false))request(app);}});
  }
  static void retry(Context c) {
    Vault v=new Vault(c);v.put("sync_blocked", "{}");v.put("media_blocked","{}");v.put("media_retry_at","0");request(c);
  }
  static void networkAvailable(Context c){
    Vault v=new Vault(c);v.put("sync_retry_at","0");v.put("media_retry_at","0");request(c);
  }
  static JSONObject submit(Context c, JSONObject job, String kind, JSONObject body, byte[] photo) throws Exception {
    JSONObject local = OfflineStore.get(c).enqueue(job, kind, body, photo);
    if ("transition".equals(kind)) DispatchService.refreshNotification(c);
    broadcast(c);
    if ("true".equals(new Vault(c).get("server_online"))) request(c);
    return local;
  }
  static JSONObject submitPhoto(Context c,JSONObject job,JSONObject body,PhotoPreparation.Prepared photo)throws Exception{
    JSONObject local=OfflineStore.get(c).enqueue(job,"photo",body,photo.image,photo.thumbnail);
    broadcast(c);
    if("true".equals(new Vault(c).get("server_online")))request(c);
    return local;
  }
  static void pull(Context c) throws Exception {
    Vault v = new Vault(c);
    OfflineStore store = OfflineStore.get(c);
    String token=v.get("token");
    JSONObject request = new JSONObject().put("known", store.manifest()).put("catalog_revision",v.get("offline-catalog-revision")).put("device_status", store.deviceStatus());
    if (store.pending() > 0
        || !v.get("sync_blocked").isEmpty() && !v.get("sync_blocked").equals("{}")
        || !v.get("media_blocked").isEmpty() && !v.get("media_blocked").equals("{}"))
      request.put("pending_operations", store.pendingInventory());
    JSONObject blockedMedia;
    try { blockedMedia = new JSONObject(v.get("media_blocked")); }
    catch (JSONException invalid) { blockedMedia = new JSONObject(); }
    JSONArray unreadable = new JSONArray();
    for (String id : blockedMedia.length() == 0 ? Collections.<String>emptyList() : store.mediaBatch()) {
      if (UNREADABLE_PHOTO.equals(blockedMedia.optString(id))) unreadable.put(id);
      if (unreadable.length() == 100) break;
    }
    if (unreadable.length() > 0) request.put("unreadable_media", unreadable);
    JSONObject data = (JSONObject) new Api(v).request("POST", "/api/mobile/changes/", request);
    if(!token.equals(v.get("token"))) throw new IOException("Sessão alterada.");
    JSONArray decisions = data.optJSONArray("sync_resolutions");
    if (decisions != null) for (int i=0; i<decisions.length(); i++) {
      JSONObject decision = decisions.getJSONObject(i);
      boolean archive = decision.optString("action").equals("archive");
      if (archive && !store.archivePending(decision)) continue;
      JSONObject blocked; try {blocked=new JSONObject(v.get("sync_blocked"));}catch(Exception ignored){blocked=new JSONObject();}
      blocked.remove(""+decision.getInt("appointment"));v.put("sync_blocked",blocked.toString());
      blocked.remove("operation:"+decision.getString("operation"));v.put("sync_blocked",blocked.toString());
      JSONObject media; try {media=new JSONObject(v.get("media_blocked"));}catch(Exception ignored){media=new JSONObject();}
      media.remove(decision.getString("operation"));v.put("media_blocked",media.toString());
      v.put("media_retry_at","0");
      if (archive) new Api(v).request("POST", "/api/mobile/sync-resolution-ack/", new JSONObject()
          .put("id",decision.getString("id")).put("operation",decision.getString("operation")).put("archived",true));
    }
    store.mergeChanges(data);
    ClientCatalog.request(c);
    VehicleAuthorization.merge(c, data.optJSONArray("vehicle_authorizations"));
    DispatchChannels.request(c);
    if (data.has("reservations")) v.put("reservations", data.getJSONArray("reservations").toString());
    if(data.has("vehicles"))v.put("offline-vehicles-"+NotificationRoutes.account(v),data.getJSONArray("vehicles").toString());
    if(data.has("services"))v.put("offline-services",data.getJSONArray("services").toString());
    v.put("offline-catalog-revision", data.optString("catalog_revision"));
    v.put("deferred_media",String.valueOf(data.optBoolean("deferred_media")));
    v.put("server_online", "true");
    v.put("sync_last_success", String.valueOf(System.currentTimeMillis()));
  }
  static boolean connectionError(Exception e) {
    return e instanceof java.net.SocketTimeoutException || e instanceof java.net.SocketException
        || e instanceof java.io.EOFException
        || e instanceof java.net.UnknownHostException || e instanceof javax.net.ssl.SSLException
        || e instanceof java.net.NoRouteToHostException
        || e instanceof Api.Failure && (((Api.Failure)e).status >= 500 || ((Api.Failure)e).status == 408 || ((Api.Failure)e).status == 429);
  }
  static void synchronize(Context c) {
    synchronize(c,true);
  }
  static void synchronize(Context c, boolean scheduleMedia) {
    Vault v = new Vault(c); OfflineStore store = OfflineStore.get(c);
    String token = v.get("token");
    if (token.isEmpty()) return;
    if (!writer.compareAndSet(false, true)) {requestedAgain.set(true);return;}
    running = true;
    try {
      v.put("sync_running", "true");
      phase(c, "Consultando agenda…");
      VehicleAuthorization.flush(c);
      BookingOutbox.flush(c);
      if (!"1".equals(v.get("status_unblock"))) {
        v.put("sync_blocked", "{}");
        v.put("status_unblock", "1");
      }
      pull(c);
      // Do NOT archive before push — local "completed" is optimistic until replay ack.
      List<String> ids = store.batch();
      if (!ids.isEmpty()) phase(c, "Enviando registros…");
      List<String> ordered = new ArrayList<>();
      List<String> choices = new ArrayList<>();
      List<String> gps = new ArrayList<>();
      for (String id : ids) {
        JSONObject peeked = store.operation(id, false);
        if(peeked != null && ("execution_solo".equals(peeked.optString("kind"))||"execution_joint".equals(peeked.optString("kind")))) choices.add(id);
        else if(peeked != null && "location".equals(peeked.optString("kind"))) gps.add(id);
        else ordered.add(id);
      }
      // Preserve business sequence: photo declarations and collections precede closure.
      // Bytes remain on the independent media worker; optional GPS stays last.
      ordered.addAll(gps);
      ordered.addAll(0,choices);
      Set<Integer> blocked = new HashSet<>(); int done = 0; int attempted = 0;
      boolean moreWork = false;
      String problem = v.get("sync_error");
      JSONObject conflicts;
      try { conflicts = new JSONObject(v.get("sync_blocked")); }
      catch (Exception ignored) { conflicts = new JSONObject(); }
      JSONObject manifest=store.manifest();
      for (String id : ordered) {
        if (!token.equals(v.get("token"))) throw new IOException("Sessão alterada.");
        JSONObject op = store.operation(id, false);
        boolean choiceOp=op!=null&&("execution_solo".equals(op.optString("kind"))||"execution_joint".equals(op.optString("kind")));
        boolean statusOp = op != null && ("transition".equals(op.optString("kind"))||"photo_remove".equals(op.optString("kind"))||choiceOp);
        String signature = op==null?"":manifest.optString(""+op.optInt("appointment"))+"|"+id;
        if(op!=null&&!op.isNull("previous_id"))signature+="|"+(store.operation(op.optString("previous_id"),false)==null?"released":"waiting");
        String conflictKey=statusOp?""+op.optInt("appointment"):"operation:"+id;
        if (op == null || blocked.contains(op.getInt("appointment"))) continue;
        // Unchanged 403/409: do not storm; other jobs keep syncing.
        if (conflicts.has(conflictKey) && signature.equals(conflicts.optString(conflictKey))) {
          if (statusOp) blocked.add(op.getInt("appointment"));
          continue;
        }
        if (attempted >= SYNC_OP_CAP) { moreWork = true; break; }
        attempted++;
        try {
          if(choiceOp) {
            JSONObject body=new JSONObject().put("request_id",id).put("mode",op.optString("kind").equals("execution_joint")?"joint":"solo").put("offline_ticket",op.getString("ticket")).put("occurred_at",op.getString("occurred_at")).put("confirm_independent_orders",true);
            JSONObject result=(JSONObject)new Api(v).request("POST","/api/appointments/"+op.getInt("appointment")+"/execution-mode/",body);
            if(!token.equals(v.get("token")))throw new IOException("Sessão alterada.");
            if(result.optBoolean("archive_local"))store.archiveJoint(id,op.getInt("appointment"),"A execução confirmada pela equipe prevaleceu; os registros anteriores foram preservados neste aparelho.");
            else if(result.optString("execution_mode").equals("joint"))store.rebaseJoint(id,result);else store.rebaseSolo(id,result);
            conflicts.remove(conflictKey);done++;continue;
          }
          boolean deferred=op.optString("kind").equals("photo")&&"true".equals(v.get("deferred_media"));
          JSONObject result=(JSONObject)new Api(v).request("POST", "/api/mobile/offline-replay/",deferred?store.declaration(id):store.operation(id));
          if(!token.equals(v.get("token")))throw new IOException("Sessão alterada.");
          if(result.optBoolean("archive_local"))store.archiveJoint(id,op.getInt("appointment"),result.optString("reason"));
          else if(deferred&&!result.optBoolean("media_received")) store.mediaReady(id);
          else {
            store.acknowledge(id);
            if ("transition".equals(op.optString("kind"))
                && "completed".equals(op.getJSONObject("payload").optString("status"))) rememberCompletion(id);
          }
          conflicts.remove(conflictKey);
          done++;
        } catch (Api.Failure e) {
          if (e.status == 401 || connectionError(e)) throw e;
          if (autoArchiveStale(store, id, op, e)) {
            conflicts.remove(conflictKey);
            done++;
            continue;
          }
          if (statusOp) blocked.add(op.getInt("appointment"));
          conflicts.put(conflictKey,signature);
          problem = "Atendimento #" + AppointmentIdentity.of(store.job(op.getInt("appointment"))) + ": " + e.getMessage();
        }
      }
      v.put("sync_blocked",conflicts.toString());
      if (done > 0) { phase(c, "Confirmando registros…"); pull(c); }
      // Only leftover GPS after a confirmed close may be cleared now.
      int swept = store.archiveClosedPending();
      done += swept;
      if (swept > 0 && conflicts.length() == 0) {
        phase(c, "Confirmando registros…");
        pull(c);
      }
      v.put("sync_error", conflicts.length()==0?"":problem); v.put("sync_waiting", String.valueOf(store.pending() > 0));
      v.put("sync_failures", "0"); v.put("sync_retry_at", "0");
      if (moreWork) requestedAgain.set(true);
    } catch (Exception e) {
      if (!token.equals(v.get("token"))) return;
      boolean auth = e instanceof Api.Failure && ((Api.Failure)e).status == 401;
      v.put("server_online", "false"); v.put("sync_waiting", "true");
      if (auth) v.put("token", "");
      int failures; try { failures = Integer.parseInt(v.get("sync_failures")); } catch (Exception ignored) { failures = 0; }
      failures = Math.min(6, failures + 1);
      long delay = Math.min(300000L, 15000L * (1L << (failures - 1)));
      v.put("sync_failures", ""+failures);
      v.put("sync_retry_at", ""+(System.currentTimeMillis()+delay+new Random().nextInt(3000)));
    } finally {
      phase = ""; running = false; writer.set(false); v.put("sync_requested", "false"); v.put("sync_running", "false"); broadcast(c);
      // Already declared photos are independent of a failed /changes pull or business conflict.
      if(scheduleMedia&&token.equals(v.get("token"))&&!token.isEmpty())requestMedia(c);
      if(!scheduled.get()&&requestedAgain.getAndSet(false))request(c);
    }
  }
  static String blockedOperation(String key, String signature) {
    if (key.startsWith("operation:")) return key.substring("operation:".length());
    String[] parts = signature.split("\\|");
    return parts.length > 1 ? parts[1] : "";
  }

  /**
   * Archive only when the server already closed the job, or the ticket clearly
   * belongs to another account. Never drop a pending completion on generic 403 —
   * that reopened jobs after a local close (1.10.42 regression).
   */
  static boolean autoArchiveStale(OfflineStore store, String id, JSONObject op, Api.Failure e) {
    if (op == null || (e.status != 403 && e.status != 409)) return false;
    String message = e.getMessage() == null ? "" : e.getMessage().toLowerCase(Locale.ROOT);
    boolean closed = message.contains("já foi encerrado") || message.contains("ja foi encerrado")
        || message.contains("arquivado automaticamente")
        || message.contains("encerrado no servidor");
    boolean foreign = message.contains("não pertence") || message.contains("nao pertence")
        || message.contains("responsável pelo atendimento mudou")
        || message.contains("responsavel pelo atendimento mudou");
    if (!closed && !foreign) return false;
    try {
      // Never discard an unsent completion/transition just because of a transient 403.
      if (!closed && "transition".equals(op.optString("kind"))
          && "completed".equals(op.optJSONObject("payload") == null ? ""
              : op.optJSONObject("payload").optString("status")))
        return false;
      int job = op.getInt("appointment");
      store.archiveJoint(id, job,
          closed ? "Atendimento já encerrado no servidor."
                 : "Operação local não se aplica mais a este atendimento.");
      return true;
    } catch (Exception ignored) {
      return false;
    }
  }

  static void requestMedia(Context c) {
    Context app=c.getApplicationContext();
    if(!mediaScheduled.compareAndSet(false,true))return;
    mediaBackground.execute(()->{
      boolean more=false;
      try{more=uploadMediaCycle(app);}finally{mediaScheduled.set(false);if(more)requestMedia(app);}
    });
  }
  static void uploadMedia(Context c) {
    uploadMediaCycle(c);
  }
  private static boolean uploadMediaCycle(Context c) {
    Vault v=new Vault(c);OfflineStore store=OfflineStore.get(c);String token=v.get("token");
    if(!mediaWriter.compareAndSet(false,true))return false;
    try {
      long retry;try{retry=Long.parseLong(v.get("media_retry_at"));}catch(Exception ignored){retry=0;}
      if(token.isEmpty()||System.currentTimeMillis()<retry)return false;
      JSONObject blocked;try{blocked=new JSONObject(v.get("media_blocked"));}catch(Exception ignored){blocked=new JSONObject();}
      Set<String> activeMedia = new HashSet<>(store.mediaBatch());
      for (Iterator<String> keys=blocked.keys();keys.hasNext();) {String key=keys.next();if(!activeMedia.contains(key))keys.remove();}
      int sent=0;
      for(String id:store.mediaBatch()) {
        if(!token.equals(v.get("token")))return false;
        if(blocked.has(id))continue;
        byte[] bytes;
        try{bytes=store.photoBytes(id);}
        catch(Exception localFailure){
          // One unreadable local file must not starve every later photo in the account.
          blocked.put(id, UNREADABLE_PHOTO);
          v.put("media_blocked",blocked.toString());v.put("media_error",blocked.getString(id));continue;
        }
        try {
          JSONObject receipt=(JSONObject)new Api(v,v.get("server"),token).uploadDeferred(id,bytes);
          if(!token.equals(v.get("token")))return false;
          // Optional additive server field. Never infer association from name/size/hash.
          if(receipt.optInt("attachment_id")>0)try{new PhotoThumbCache(c,v).promote(id,receipt.getInt("attachment_id"));}catch(Exception ignored){}
          store.acknowledge(id);sent++;
          v.put("media_retry_at","0");v.put("media_failures","0");
        } catch(Api.Failure e) {
          if(e.status==401||connectionError(e))throw e;
          blocked.put(id,e.getMessage());v.put("media_blocked",blocked.toString());v.put("media_error",e.getMessage());
        }
        // Keep each media cycle bounded; lightweight synchronization has its own writer.
        if(sent>=MEDIA_OP_CAP)break;
      }
      v.put("media_blocked",blocked.toString());
      if(blocked.length()==0)v.put("media_error","");
      if(sent>0)request(c);
      v.put("sync_waiting",String.valueOf(store.pending()>0));
      // Continue on the media executor even if the following lightweight pull fails.
      if(sent>0)for(String id:store.mediaBatch())if(!blocked.has(id))return true;
      return false;
    } catch(Exception e) {
      if(!token.equals(v.get("token")))return false;
      if(e instanceof Api.Failure&&((Api.Failure)e).status==401)v.put("token","");
      int failures;try{failures=Integer.parseInt(v.get("media_failures"));}catch(Exception ignored){failures=0;}
      failures=Math.min(6,failures+1);v.put("media_failures",""+failures);
      v.put("media_retry_at",""+(System.currentTimeMillis()+Math.min(300000L,15000L*(1L<<(failures-1)))+new Random().nextInt(3000)));
      // A slow/failed photo must not mark the lightweight API offline or block its writer.
      return false;
    } finally {mediaWriter.set(false);broadcast(c);}
  }
  static boolean due(Vault v) {
    try { return System.currentTimeMillis() >= Long.parseLong(v.get("sync_retry_at")); }
    catch (Exception ignored) { return true; }
  }
}
