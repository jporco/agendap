package br.com.pontocom.agenda;

import android.content.*;
import android.database.Cursor;
import android.database.sqlite.*;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.json.*;

/** Durable encrypted outbox. Never deletes unsent work, including across logout/restart. */
final class OfflineStore extends SQLiteOpenHelper {
  private static OfflineStore instance;
  static synchronized OfflineStore get(Context c) {
    if (instance == null)
      instance = new OfflineStore(c.getApplicationContext());
    return instance;
  }
  private final Context context;
  private final Vault vault;
  private volatile long viewRevision;
  private long jobsCacheRevision = -1;
  private String jobsCacheScope = "", jobsCache = "[]";
  long viewRevision() { return viewRevision; }
  private OfflineStore(Context c) {
    super(c, "offline-v1.db", null, 3);
    context = c;
    vault = new Vault(c);
  }
  public void onConfigure(SQLiteDatabase db) {
    db.execSQL("PRAGMA synchronous=FULL");
  }
  public void onCreate(SQLiteDatabase db) {
    db.execSQL("CREATE TABLE jobs (scope TEXT NOT NULL, id INTEGER NOT NULL, body TEXT NOT NULL, "
               + "tail TEXT, PRIMARY KEY(scope,id))");
    db.execSQL("CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, "
               + "id TEXT NOT NULL UNIQUE, job INTEGER NOT NULL, body TEXT NOT NULL, photo TEXT, media_ready INTEGER NOT NULL DEFAULT 0, media_body TEXT)");
    db.execSQL("CREATE INDEX pending_scope ON outbox(scope,seq)");
    createSignals(db);
  }
  public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
    if (oldVersion < 2) {
      db.execSQL("ALTER TABLE outbox ADD COLUMN media_ready INTEGER NOT NULL DEFAULT 0");
      db.execSQL("ALTER TABLE outbox ADD COLUMN media_body TEXT");
    }
    if (oldVersion < 3) createSignals(db);
  }
  private void createSignals(SQLiteDatabase db) {
    db.execSQL("CREATE TABLE signals (scope TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(scope,kind,id))");
  }
  private String scope() throws Exception {
    String account = vault.get("user");
    if (account.isEmpty())
      return "";
    JSONObject user = new JSONObject(account);
    String value = Api.normalize(vault.get("server")) + "|" + user.getInt("id");
    byte[] hash =
        MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
    StringBuilder out = new StringBuilder();
    for (byte b : hash) {
      out.append(Character.forDigit((b & 255) >>> 4, 16));
      out.append(Character.forDigit(b & 15, 16));
    }
    return out.toString();
  }
  synchronized int pending() throws Exception {
    try (Cursor c = getReadableDatabase().rawQuery(
             "SELECT count(*) FROM outbox WHERE scope=?", new String[] {scope()})) {
      c.moveToFirst();
      return c.getInt(0);
    }
  }
  synchronized boolean hasPending(int id) throws Exception {
    try (Cursor c =
             getReadableDatabase().rawQuery("SELECT 1 FROM outbox WHERE scope=? AND job=? LIMIT 1",
                 new String[] {scope(), "" + id})) {
      return c.moveToFirst();
    }
  }
  synchronized boolean hasPendingOperations(int id) throws Exception {
    try (Cursor c = getReadableDatabase().rawQuery(
        "SELECT body FROM outbox WHERE scope=? AND job=? AND media_ready=0", new String[]{scope(), ""+id})) {
      while(c.moveToNext())
        if(!"location".equals(new JSONObject(vault.decrypt(c.getString(0))).optString("kind")))return true;
      return false;
    }
  }
  /**
   * After a local completion the job status is already "completed" while the
   * completion transition is still in the outbox. Never archive that queue —
   * only leftover GPS after a confirmed close may be cleared here.
   */
  synchronized int archiveClosedPending() throws Exception {
    LinkedHashMap<Integer, String> closed = new LinkedHashMap<>();
    String account = scope();
    try (Cursor c = getReadableDatabase().rawQuery(
        "SELECT id, body FROM outbox WHERE scope=? ORDER BY seq", new String[]{account})) {
      while (c.moveToNext()) {
        String opId = c.getString(0);
        JSONObject op = new JSONObject(vault.decrypt(c.getString(1)));
        int job = op.optInt("appointment");
        if (closed.containsKey(job)) continue;
        JSONObject local = job(job);
        String status = local == null ? "" : local.optString("status");
        if (!"completed".equals(status) && !"cancelled".equals(status)) continue;
        // Business outbox still pending (completion/photo/etc): must sync, not archive.
        if (hasPendingOperations(job)) continue;
        closed.put(job, opId);
      }
    }
    for (Map.Entry<Integer, String> row : closed.entrySet())
      archiveJoint(row.getValue(), row.getKey(),
          "Atendimento já encerrado. Telemetria local liberada automaticamente.");
    return closed.size();
  }
  synchronized JSONObject job(int id) throws Exception {
    try (Cursor c = getReadableDatabase().rawQuery(
             "SELECT body FROM jobs WHERE scope=? AND id=?", new String[] {scope(), "" + id})) {
      return c.moveToFirst() ? new JSONObject(vault.decrypt(c.getString(0))) : null;
    }
  }
  synchronized JSONObject resolvedJob(int id) throws Exception {JSONObject row=job(vault.soloTarget(id));return row==null?job(id):row;}
  synchronized JSONObject beginSolo(JSONObject input) throws Exception {
    int id=input.getInt("id");JSONObject original=job(id);if(original==null){saveRemote(input);original=job(id);}
    if(original.optBoolean("solo_pending"))return original;
    if(!original.optString("execution_mode","legacy").equals("legacy")||!original.optString("status").equals("scheduled")||original.optInt("solo_offline_protocol")<1)
      throw new IOException("Atualize este atendimento uma vez online antes de iniciar sozinho sem conexão.");
    JSONObject owner=new JSONObject(vault.get("user"));boolean lead=original.optInt("technician")==owner.getInt("id"),assigned=lead;
    JSONArray partners=original.optJSONArray("partner_ids");if(partners!=null)for(int i=0;i<partners.length();i++)assigned|=partners.optInt(i)==owner.getInt("id");
    if(!assigned||partners==null||partners.length()==0)throw new IOException("Você não faz parte desta equipe.");
    SQLiteDatabase db=getWritableDatabase();db.beginTransaction();
    try {
      JSONObject row=enqueue(original,"execution_solo",new JSONObject().put("confirm_independent_orders",true),null);
      row.put("execution_mode","solo").put("solo_pending",true).put("technician",owner.getInt("id")).put("technician_name",owner.optString("name",owner.optString("username"))).put("partner_ids",new JSONArray()).put("partners",new JSONArray());
      if(!lead){row.put("vehicle",JSONObject.NULL).put("vehicle_name","").put("vehicle_notes","");JSONArray charges=row.optJSONArray("charges");if(charges!=null)for(int i=0;i<charges.length();i++)charges.getJSONObject(i).put("collected",false);}
      ContentValues body=new ContentValues();body.put("body",vault.encrypt(row.toString()));db.update("jobs",body,"scope=? AND id=?",new String[]{scope(),String.valueOf(id)});
      db.setTransactionSuccessful();viewRevision++;return row;
    }finally{db.endTransaction();}
  }
  synchronized JSONObject beginJoint(JSONObject input) throws Exception {
    int id=input.getInt("id");JSONObject original=job(id);if(original==null){saveRemote(input);original=job(id);}
    if(original.optBoolean("joint_pending"))return original;
    if(!original.optString("status").equals("scheduled")||original.optInt("joint_offline_protocol")<1||original.optString("offline_ticket").isEmpty())throw new IOException("Atualize este atendimento online uma vez antes de iniciar em conjunto sem conexão.");
    JSONObject user=new JSONObject(vault.get("user"));boolean assigned=original.optInt("technician")==user.optInt("id");JSONArray partners=original.optJSONArray("partner_ids");if(partners!=null)for(int i=0;i<partners.length();i++)assigned|=partners.optInt(i)==user.optInt("id");
    if(!assigned||partners==null||partners.length()==0)throw new IOException("Você não faz parte desta equipe.");
    SQLiteDatabase db=getWritableDatabase();db.beginTransaction();
    try {
      JSONObject row=enqueue(original,"execution_joint",new JSONObject(),null);row.put("execution_mode","joint").put("joint_pending",true);
      if(row.optJSONArray("joint_participants")==null||row.optJSONArray("joint_participants").length()==0){
        JSONArray people=new JSONArray().put(new JSONObject().put("user",original.optInt("technician")).put("name",original.optString("technician_name")).put("ended_at",JSONObject.NULL));JSONArray names=original.optJSONArray("partner_names");
        for(int i=0;i<partners.length();i++)people.put(new JSONObject().put("user",partners.getInt(i)).put("name",names==null?"Técnico #"+partners.getInt(i):names.optString(i)).put("ended_at",JSONObject.NULL));row.put("joint_participants",people);
      }
      ContentValues body=new ContentValues();body.put("body",vault.encrypt(row.toString()));db.update("jobs",body,"scope=? AND id=?",new String[]{scope(),String.valueOf(id)});db.setTransactionSuccessful();viewRevision++;return row;
    }finally{db.endTransaction();}
  }
  synchronized void rebaseJoint(String choice,JSONObject result) throws Exception {
    int id=result.getInt("id");JSONObject local=job(id);if(local==null)throw new IOException("Registro local indisponível.");SQLiteDatabase db=getWritableDatabase();db.beginTransaction();
    try {
      try(Cursor c=db.rawQuery("SELECT id,body FROM outbox WHERE scope=? AND job=?",new String[]{scope(),String.valueOf(id)})){
        while(c.moveToNext()){String opId=c.getString(0);if(choice.equals(opId))continue;JSONObject op=new JSONObject(vault.decrypt(c.getString(1)));op.put("ticket",result.getString("joint_replay_ticket"));if(choice.equals(op.optString("previous_id")))op.put("previous_id",JSONObject.NULL);ContentValues values=new ContentValues();values.put("body",vault.encrypt(op.toString()));db.update("outbox",values,"scope=? AND id=?",new String[]{scope(),opId});}
      }
      local.put("offline_ticket",result.getString("joint_replay_ticket")).put("execution_group",result.opt("execution_group"));local.remove("joint_pending");
      ContentValues values=new ContentValues();values.put("body",vault.encrypt(local.toString()));db.update("jobs",values,"scope=? AND id=?",new String[]{scope(),String.valueOf(id)});db.delete("outbox","scope=? AND id=?",new String[]{scope(),choice});db.setTransactionSuccessful();viewRevision++;
    }finally{db.endTransaction();}
  }
  synchronized void archiveJoint(String operation,int job,String reason) throws Exception {
    archivePending(new JSONObject().put("id","joint-"+operation).put("operation",operation).put("appointment",job).put("scope","job"));
    vault.put("joint_reconciliation_"+job,reason);vault.put("joint_draft_archive_"+job+"_"+operation,vault.draft(job));vault.draft(job,"");
  }
  synchronized void rebaseSolo(String choice,JSONObject result) throws Exception {
    JSONObject command=operation(choice,false);if(command==null)return;
    int source=command.getInt("appointment"),target=result.getInt("id");String account=scope();
    if(!result.optString("execution_mode").equals("solo")||result.optInt("technician")!=new JSONObject(vault.get("user")).getInt("id")||result.optString("solo_replay_ticket").isEmpty())throw new IOException("Resposta inválida da escolha individual. Os registros foram preservados.");
    JSONObject local=job(source);if(local==null||!local.optBoolean("solo_pending"))throw new IOException("Rascunho individual não encontrado.");
    if(source!=target&&hasPending(target))throw new IOException("A O.S. individual já tem registros locais. Preserve as duas filas para revisão.");
    JSONObject map=result.optJSONObject("solo_charge_map");if(map==null)map=new JSONObject();
    vault.soloCharges(source,map);vault.rebaseSoloDraft(source,target); // Both copies survive an interrupted SQL transaction.
    SQLiteDatabase db=getWritableDatabase();db.beginTransaction();
    try {
      try(Cursor c=db.rawQuery("SELECT id,body,media_ready FROM outbox WHERE scope=? AND job=? ORDER BY seq",new String[]{account,String.valueOf(source)})) {
        while(c.moveToNext()) {
          String id=c.getString(0);if(id.equals(choice))continue;if(c.getInt(2)!=0)throw new IOException("Há mídia já declarada. Preserve a fila para revisão.");
          JSONObject op=new JSONObject(vault.decrypt(c.getString(1)));op.put("appointment",target).put("ticket",result.getString("solo_replay_ticket"));
          if(choice.equals(op.optString("previous_id")))op.put("previous_id",JSONObject.NULL);
          JSONObject payload=op.getJSONObject("payload");if(op.optString("kind").equals("collection")){String old=String.valueOf(payload.getInt("id"));if(!map.has(old))throw new IOException("Um valor extra mudou. Preserve a fila para revisão.");payload.put("id",map.getInt(old));}
          ContentValues values=new ContentValues();values.put("job",target);values.put("body",vault.encrypt(op.toString()));values.putNull("media_body");db.update("outbox",values,"scope=? AND id=?",new String[]{account,id});
        }
      }
      try(Cursor c=db.rawQuery("SELECT id,body FROM signals WHERE scope=? AND kind='notice' AND sent<=0",new String[]{account})) {
        while(c.moveToNext()) {
          JSONObject notice=new JSONObject(vault.decrypt(c.getString(1)));if(notice.optInt("appointment")!=source)continue;
          notice.put("appointment",target).put("ticket",result.getString("solo_replay_ticket"));ContentValues values=new ContentValues();values.put("body",vault.encrypt(notice.toString()));values.put("sent",0);
          db.update("signals",values,"scope=? AND kind='notice' AND id=?",new String[]{account,c.getString(0)});
        }
      }
      local.put("id",target).put("offline_ticket",result.getString("solo_replay_ticket")).put("execution_mode",result.optString("execution_mode","solo"));local.remove("solo_pending");
      for(String key:new String[]{"identifier","number","report_number","technician","technician_name","partner_ids","partners","vehicle","vehicle_name","vehicle_notes"})if(result.has(key))local.put(key,result.get(key));
      JSONArray charges=local.optJSONArray("charges");if(charges!=null)for(int i=0;i<charges.length();i++){JSONObject charge=charges.getJSONObject(i);String old=String.valueOf(charge.optInt("id"));if(map.has(old))charge.put("id",map.getInt(old));}
      ContentValues body=new ContentValues();body.put("id",target);body.put("body",vault.encrypt(local.toString()));
      try(Cursor c=db.rawQuery("SELECT tail FROM jobs WHERE scope=? AND id=?",new String[]{account,String.valueOf(source)})){if(c.moveToFirst())body.put("tail",c.getString(0));}
      db.delete("jobs","scope=? AND id IN (?,?)",new String[]{account,String.valueOf(source),String.valueOf(target)});
      body.put("scope",account);db.insertOrThrow("jobs",null,body);
      db.delete("outbox","scope=? AND id=?",new String[]{account,choice});db.setTransactionSuccessful();viewRevision++;
    }finally{db.endTransaction();}
  }
  synchronized void forgetClean(int id) throws Exception {
    if(hasPendingOperations(id))return;
    getWritableDatabase().delete("jobs","scope=? AND id=?",new String[]{scope(),String.valueOf(id)});
    viewRevision++;
  }
  synchronized JSONArray jobs() throws Exception {
    String account = scope();
    if (jobsCacheRevision == viewRevision && jobsCacheScope.equals(account)) return new JSONArray(jobsCache);
    List<JSONObject> rows = new ArrayList<>();
    try (Cursor c = getReadableDatabase().rawQuery(
             "SELECT body FROM jobs WHERE scope=? ORDER BY id", new String[] {scope()})) {
      while (c.moveToNext()) rows.add(new JSONObject(vault.decrypt(c.getString(0))));
    }
    Collections.sort(rows, (a, b) -> {
      int date = a.optString("starts_at").compareTo(b.optString("starts_at"));
      return date != 0 ? date : Integer.compare(a.optInt("id"), b.optInt("id"));
    });
    jobsCache = new JSONArray(rows).toString(); jobsCacheScope = account; jobsCacheRevision = viewRevision;
    return new JSONArray(jobsCache);
  }
  synchronized void merge(JSONObject snapshot) throws Exception {
    SQLiteDatabase db = getWritableDatabase();
    String account = scope();
    db.beginTransaction();
    try {
      db.execSQL(
          "DELETE FROM jobs WHERE scope=? AND id NOT IN (SELECT job FROM outbox WHERE scope=?)",
          new Object[] {account, account});
      JSONArray rows = snapshot.getJSONArray("appointments");
      for (int i = 0; i < rows.length(); i++) {
        JSONObject row = rows.getJSONObject(i);
        int id = row.getInt("id");
        if (hasPending(id))
          continue;
        ContentValues v = new ContentValues();
        v.put("scope", account);
        v.put("id", id);
        v.put("body", vault.encrypt(row.toString()));
        db.insertOrThrow("jobs", null, v);
      }
      db.setTransactionSuccessful();
    } finally {
      db.endTransaction();
    }
    vault.put("offline-policy", snapshot.getJSONObject("policy").toString());
    vault.put("offline-cache-scope", account);
    vault.put("user", snapshot.getJSONObject("user").toString());
    viewRevision++;
  }
  synchronized JSONObject saveRemote(JSONObject row) throws Exception {
    if (scope().isEmpty())
      throw new IOException("Entre na conta do técnico.");
    if (hasPendingOperations(row.getInt("id")))
      return job(row.getInt("id"));
    boolean initial = job(row.getInt("id")) == null;
    ContentValues v = new ContentValues();
    v.put("scope", scope());
    v.put("id", row.getInt("id"));
    v.put("body", vault.encrypt(row.toString()));
    SQLiteDatabase db = getWritableDatabase();db.beginTransaction();
    try {
      db.insertWithOnConflict("jobs", null, v, SQLiteDatabase.CONFLICT_REPLACE);
      recordDelivery(row, initial);db.setTransactionSuccessful();
    } finally {db.endTransaction();}
    viewRevision++;
    return row;
  }
  private void recordDelivery(JSONObject row, boolean initial) throws Exception {
    if (row.optString("offline_ticket").isEmpty()) return;
    putSignal("delivery", String.valueOf(row.getInt("id")), new JSONObject()
        .put("appointment", row.getInt("id")).put("ticket", row.getString("offline_ticket"))
        .put("received_at", Gps.iso(System.currentTimeMillis())).put("initial_download", initial));
  }
  synchronized void recordNotifications(JSONArray notices, long featureStarted) throws Exception {
    SQLiteDatabase db=getWritableDatabase();db.beginTransaction();
    try {
      for(int i=0;i<notices.length();i++) {
        JSONObject notice=notices.getJSONObject(i);int id=notice.optInt("appointment_id");
        if(id<=0||notice.optBoolean("management")||notice.optString("kind").equals("dispatch_reply"))continue;
        putSignal("delivery",String.valueOf(id),new JSONObject().put("appointment",id).put("notification_id",notice.getInt("id"))
          .put("received_at",Gps.iso(System.currentTimeMillis()))
          .put("initial_download",job(id)==null&&NotificationRoutes.stamp(notice.optString("created_at"))>=featureStarted));
      }
      db.setTransactionSuccessful();
    } finally {db.endTransaction();}
  }
  synchronized String queueNotice(JSONObject job, String message) throws Exception {
    JSONObject current=resolvedJob(job.getInt("id"));if(current!=null)job=current;
    if (message.trim().isEmpty() || message.trim().length() > 1000 || job.optString("offline_ticket").isEmpty())
      throw new IOException("Escreva uma mensagem de até 1.000 caracteres e atualize a agenda.");
    String id = UUID.randomUUID().toString();
    putSignal("notice", id, new JSONObject().put("id", id).put("appointment", job.getInt("id"))
        .put("ticket", job.getString("offline_ticket")).put("message", message.trim())
        .put("context",new JSONObject().put("identifier",job.optString("identifier")).put("client_name",job.optString("client_name")).put("starts_at",job.optString("starts_at")))
        .put("created_at", Gps.iso(System.currentTimeMillis())));
    return id;
  }
  private void putSignal(String kind, String id, JSONObject body) throws Exception {
    ContentValues values = new ContentValues();
    values.put("scope", scope()); values.put("kind", kind); values.put("id", id);
    values.put("body", vault.encrypt(body.toString()));
    getWritableDatabase().insertWithOnConflict("signals", null, values, SQLiteDatabase.CONFLICT_IGNORE);
  }
  synchronized JSONArray pendingSignals(String kind) throws Exception {
    JSONArray result = new JSONArray();
    try (Cursor cursor = getReadableDatabase().rawQuery("SELECT body FROM signals WHERE scope=? AND kind=? AND sent=0 ORDER BY rowid LIMIT 100", new String[]{scope(), kind})) {
      while (cursor.moveToNext()) result.put(new JSONObject(vault.decrypt(cursor.getString(0))));
    }
    return result;
  }
  synchronized void signalSent(String kind, String id) throws Exception {
    ContentValues values = new ContentValues(); values.put("sent", 1);
    getWritableDatabase().update("signals", values, "scope=? AND kind=? AND id=?", new String[]{scope(), kind, id});
  }
  synchronized void signalFailed(String kind, String id) throws Exception {
    ContentValues values = new ContentValues(); values.put("sent", -1);
    getWritableDatabase().update("signals", values, "scope=? AND kind=? AND id=?", new String[]{scope(),kind,id});
  }
  synchronized JSONArray noticeMessages() throws Exception {
    JSONArray result=new JSONArray();
    try(Cursor cursor=getReadableDatabase().rawQuery("SELECT body,sent FROM signals WHERE scope=? AND kind='notice' ORDER BY rowid DESC LIMIT 100",new String[]{scope()})) {
      while(cursor.moveToNext())result.put(new JSONObject(vault.decrypt(cursor.getString(0))).put("local_status",cursor.getInt(1)));
    }
    return result;
  }
  synchronized void retryNotices() throws Exception {
    ContentValues values=new ContentValues();values.put("sent",0);
    getWritableDatabase().update("signals",values,"scope=? AND kind='notice' AND sent=-1",new String[]{scope()});
  }
  synchronized JSONArray deviceStatus() throws Exception {
    JSONObject gps = new JSONObject();
    JSONObject files = new JSONObject();
    try (Cursor c = getReadableDatabase().rawQuery(
             "SELECT job, body, media_ready FROM outbox WHERE scope=?", new String[] {scope()})) {
      while (c.moveToNext()) {
        String key = String.valueOf(c.getInt(0));
        if (c.getInt(2) == 1) {
          files.put(key, true);
          continue;
        }
        try {
          String kind = new JSONObject(vault.decrypt(c.getString(1))).optString("kind");
          if ("location".equals(kind)) gps.put(key, true);
          if ("photo".equals(kind)) files.put(key, true);
        } catch (Exception ignored) {}
      }
    }
    JSONArray rows = new JSONArray();
    JSONArray jobs = jobs();
    for (int i = 0; i < jobs.length(); i++) {
      JSONObject job = jobs.getJSONObject(i);
      String key = String.valueOf(job.getInt("id"));
      String status = job.optString("status");
      boolean pending = job.optBoolean("pending_sync") || hasPending(job.getInt("id"));
      if (!pending && !gps.has(key) && !files.has(key)
          && !"traveling".equals(status) && !"working".equals(status)
          && !"paused".equals(status) && !"completed".equals(status))
        continue;
      rows.put(new JSONObject()
                   .put("id", job.getInt("id"))
                   .put("status", status)
                   .put("pending", pending)
                   .put("gps", gps.has(key))
                   .put("attachment", files.has(key)));
    }
    return rows;
  }
  synchronized JSONObject manifest() throws Exception {
    // Refresh metadata once after upgrading; never clear pending work or photos.
    return "2".equals(vault.get("offline-hours-cache-" + scope())) && scope().equals(vault.get("offline-cache-scope")) && !vault.get("offline-manifest").isEmpty()
        ? new JSONObject(vault.get("offline-manifest")) : new JSONObject();
  }
  synchronized void mergeChanges(JSONObject snapshot) throws Exception {
    SQLiteDatabase db = getWritableDatabase();
    String account = scope();
    JSONObject manifest = snapshot.getJSONObject("manifest");
    JSONArray rows = snapshot.getJSONArray("appointments");
    boolean changed=rows.length()>0||!vault.get("offline-policy").equals(snapshot.getJSONObject("policy").toString())||!account.equals(vault.get("offline-cache-scope"));
    db.beginTransaction();
    try {
      String epoch = String.valueOf(snapshot.getInt("epoch"));
      String prior = vault.get("offline-epoch-" + account);
      if (prior.isEmpty() && account.equals(vault.get("offline-cache-scope"))) prior="1";
      JSONArray purged=snapshot.optJSONArray("purged_ids");
      if (purged != null) {
        // Only IDs explicitly purged by the administrator, not new legitimate work.
        String archive = account + "-archive-" + prior + "-" + System.currentTimeMillis();
        for(int i=0;i<purged.length();i++){
          int id=purged.getInt(i);
          if(job(id)!=null)changed=true;
          db.execSQL("UPDATE jobs SET scope=? WHERE scope=? AND id=?", new Object[]{archive, account,id});
          db.execSQL("UPDATE outbox SET scope=? WHERE scope=? AND job=?", new Object[]{archive, account,id});
        }
        if(!prior.isEmpty()&&!prior.equals(epoch))vault.clearCaches();
      }
      for (int i = 0; i < rows.length(); i++) {
        JSONObject remote = rows.getJSONObject(i);
        int id = remote.getInt("id");
        recordDelivery(remote, job(id) == null);
        String remoteStatus = remote.optString("status");
        boolean serverClosed = "completed".equals(remoteStatus) || "cancelled".equals(remoteStatus);
        if (serverClosed && hasPendingOperations(id)) {
          // Server already closed: keep encrypted archive, clear active outbox, adopt remote.
          // Never replay local open/working over a completed/cancelled server job.
          String archive = account + "-sync-archive-closed-" + id;
          try (Cursor existing = db.rawQuery("SELECT 1 FROM jobs WHERE scope=? AND id=?", new String[]{archive, "" + id})) {
            if (!existing.moveToFirst())
              db.execSQL("INSERT INTO jobs(scope,id,body,tail) SELECT ?,id,body,tail FROM jobs WHERE scope=? AND id=?",
                  new Object[]{archive, account, id});
          }
          db.execSQL("UPDATE outbox SET scope=? WHERE scope=? AND job=?", new Object[]{archive, account, id});
          db.execSQL("UPDATE jobs SET tail=NULL WHERE scope=? AND id=?", new Object[]{account, id});
          changed = true;
        } else if (hasPendingOperations(id)) {
          // Keep local execution state (incl. optimistic completed) until outbox acks.
          JSONObject local = job(id);
          for (String key : new String[]{"description", "priority", "client_name", "client_address", "client_phone", "client_email", "client_code", "client_business_hours_enabled", "client_business_hours", "client_business_on_call_days", "client_business_hours_note", "vehicle_name", "vehicle_notes"})
            if (remote.has(key)) local.put(key, remote.get(key));
          remote = local;
        } else {
          // No unconfirmed business writes: this server snapshot is the new
          // baseline. An old acknowledged tail must not cross an undo/restart.
          db.execSQL("UPDATE jobs SET tail=NULL WHERE scope=? AND id=?", new Object[]{account,id});
        }
        ContentValues values = new ContentValues();
        values.put("scope", account); values.put("id", id); values.put("body", vault.encrypt(remote.toString()));
        // REPLACE would clear tail and break ordered operation chains.
        if (db.update("jobs", values, "scope=? AND id=?", new String[]{account, ""+id}) == 0) db.insertOrThrow("jobs", null, values);
      }
      try (Cursor c = db.rawQuery("SELECT id FROM jobs WHERE scope=?", new String[]{account})) {
        while (c.moveToNext()) {
          int id = c.getInt(0);
          if (!manifest.has(""+id) && !hasPending(id)) {db.delete("jobs", "scope=? AND id=?", new String[]{account, ""+id});changed=true;}
        }
      }
      db.setTransactionSuccessful();
    } finally { db.endTransaction(); }
    vault.put("offline-epoch-" + account, String.valueOf(snapshot.getInt("epoch")));
    vault.put("offline-manifest", manifest.toString());
    vault.put("offline-policy", snapshot.getJSONObject("policy").toString());
    vault.put("offline-cache-scope", account);
    vault.put("offline-hours-cache-" + account, "2");
    vault.put("user", snapshot.getJSONObject("user").toString());
    if(changed)viewRevision++;
  }
  synchronized JSONArray pendingInventory() throws Exception {
    JSONArray rows = new JSONArray();
    int bytes = 0;
    try (Cursor c = getReadableDatabase().rawQuery(
        "SELECT body FROM outbox WHERE scope=? ORDER BY seq LIMIT 1000", new String[]{scope()})) {
      while (c.moveToNext()) {
        JSONObject op = new JSONObject(vault.decrypt(c.getString(0)));
        JSONObject body = op.getJSONObject("payload");
        body.put("has_signed_receipt", !body.optString("signature").isEmpty());
        body.remove("signature"); body.remove("image");
        int size = op.toString().getBytes(StandardCharsets.UTF_8).length;
        if (bytes + size > 512000) break; // Diagnostics must not block the lightweight writer.
        bytes += size;
        rows.put(op);
      }
    }
    return rows;
  }
  synchronized boolean archivePending(JSONObject decision) throws Exception {
    SQLiteDatabase db = getWritableDatabase();
    String account = scope(), archive = account + "-sync-archive-" + decision.getString("id");
    int job = decision.getInt("appointment");
    try (Cursor c = db.rawQuery("SELECT 1 FROM jobs WHERE scope=? AND id=?", new String[]{archive, ""+job})) {
      if (c.moveToFirst()) return true; // Lost acknowledgement: retain and retry the same archive.
    }
    try (Cursor c = db.rawQuery("SELECT 1 FROM outbox WHERE scope=? AND id=?", new String[]{archive, decision.getString("operation")})) {
      if (c.moveToFirst()) return true;
    }
    try (Cursor c = db.rawQuery("SELECT 1 FROM outbox WHERE scope=? AND id=?", new String[]{account, decision.getString("operation")})) {
      if (!c.moveToFirst()) return false; // A different device must not clear its own work.
    }
    db.beginTransaction();
    try {
      db.execSQL("INSERT INTO jobs(scope,id,body,tail) SELECT ?,id,body,tail FROM jobs WHERE scope=? AND id=?",
          new Object[]{archive, account, job});
      if (decision.optString("scope","job").equals("photo"))
        db.execSQL("UPDATE outbox SET scope=? WHERE scope=? AND id=?", new Object[]{archive, account, decision.getString("operation")});
      else {
        db.execSQL("UPDATE outbox SET scope=? WHERE scope=? AND job=?", new Object[]{archive, account, job});
        db.execSQL("UPDATE jobs SET tail=NULL WHERE scope=? AND id=?", new Object[]{account, job});
      }
      db.setTransactionSuccessful();
    } finally { db.endTransaction(); }
    // Bodies and every photo remain encrypted. No file is removed or acknowledged as uploaded.
    viewRevision++;
    return true;
  }
  static boolean canAddPhoto(JSONObject job) {
    String state = job.optString("status");
    return !state.equals("completed") && !state.equals("cancelled")
        && (state.equals("working") || (!job.isNull("work_started_at")
            && !job.optString("work_started_at").isEmpty()));
  }
  synchronized JSONObject enqueue(JSONObject input, String kind, JSONObject payload, byte[] photo)
      throws Exception {
    return enqueue(input,kind,payload,photo,null);
  }
  synchronized JSONObject enqueue(JSONObject input, String kind, JSONObject payload, byte[] photo, byte[] thumbnail)
      throws Exception {
    if (scope().isEmpty())
      throw new IOException("Entre na conta do técnico.");
    int source = input.getInt("id"),id=vault.soloTarget(source);
    JSONObject row = job(id);
    if(source!=id&&row==null)throw new IOException("Aguarde a confirmação da O.S. individual. Seu preenchimento foi preservado.");
    if (row == null) {
      saveRemote(input);
      row = job(id);
    }
    // Optional telemetry must not crowd out real work or race with completion.
    if(kind.equals("location")&&(!DispatchService.isActive(row.optString("status"))||row.optString("offline_ticket").isEmpty()||pending()>=500))return row;
    if (row.optString("offline_ticket").isEmpty())
      throw new IOException(
          "Atualize este atendimento uma vez online antes de trabalhar sem conexão.");
    if (row.optString("status").equals("completed") || row.optString("status").equals("cancelled"))
      throw new IOException("Atendimento já encerrado.");
    if (kind.equals("photo") && !canAddPhoto(row))
      throw new IOException("Inicie o atendimento antes de adicionar fotos.");
    if (kind.equals("transition")) {
      String from = row.optString("status"), to = payload.optString("status");
      boolean valid = from.equals("scheduled") && (to.equals("traveling") || to.equals("working"))
          || from.equals("traveling") && (to.equals("working") || to.equals("paused"))
          || from.equals("working") && (to.equals("paused") || to.equals("completed"))
          || from.equals("paused") && to.equals(row.optString("paused_from"));
      if (!valid)
        throw new IOException("Atualize este atendimento antes de registrar outra etapa.");
      if (from.equals("scheduled") && (to.equals("traveling") || to.equals("working"))
          && MobileUi.isFutureDay(row)
          && policy().optBoolean("block_future_day_starts", true))
        throw new IOException(MobileUi.FUTURE_DAY_BLOCK);
      if (!from.equals("paused") && (to.equals("working") || to.equals("traveling"))) {
        JSONObject permissions = new JSONObject(vault.get("user")).optJSONObject("capabilities");
        String permission = to.equals("traveling") ? "multiple_traveling" : "multiple_working";
        boolean multiple = permissions != null && permissions.optBoolean(permission, true);
        JSONArray all = jobs();
        for (int i = 0; i < all.length(); i++) {
          JSONObject other = all.getJSONObject(i);
          String phase = other.optString("status").equals("paused") ? other.optString("paused_from") : other.optString("status");
          if (!multiple && other.getInt("id") != id && phase.equals(to)&&!MobileUi.participationEnded(other,new JSONObject(vault.get("user"))))
            throw new IOException(to.equals("traveling") ? "Sua permissão não permite outro deslocamento em andamento." : "Sua permissão não permite outro atendimento iniciado.");
        }
      }
    }
    if (pending() >= 10000)
      throw new IOException(
          "Sincronize os registros pendentes antes de continuar. Nenhum dado foi apagado.");
    JSONObject body = new JSONObject(payload.toString());
    if(source!=id&&kind.equals("collection"))body.put("id",vault.soloCharge(source,body.getInt("id")));
    if (kind.equals("transition") && "completed".equals(body.optString("status")) && localPhotos(id).length() > 0)
      body.put("attachments_pending", true);
    String uuid = UUID.randomUUID().toString(), fileName = "";
    if (photo != null) {
      if (photo.length > 1800000)
        throw new IOException("Foto muito grande. Tire outra com menor resolução.");
      body.put("sha256", hash(photo)).put("size", photo.length);
      File dir = new File(context.getFilesDir(), "offline-photos");
      if (!dir.exists() && !dir.mkdirs())
        throw new IOException("Sem espaço para guardar a foto.");
      if (dir.getUsableSpace() < photo.length * 4L + 8 * 1024 * 1024)
        throw new IOException("Pouco espaço no celular. Libere espaço antes de fotografar.");
      fileName = uuid;
      AtomicFile file = new AtomicFile(new File(dir, fileName));
      FileOutputStream out = file.startWrite();
      try {
        out.write(vault.encrypt(Base64.encodeToString(photo, Base64.NO_WRAP))
                .getBytes(StandardCharsets.UTF_8));
        file.finishWrite(out);
      } catch (Exception e) {
        file.failWrite(out);
        throw e;
      }
    }
    SQLiteDatabase db = getWritableDatabase();
    db.beginTransaction();
    boolean committed = false;
    try {
      String account = scope(), tail = null;
      try (Cursor c = db.rawQuery(
               "SELECT tail FROM jobs WHERE scope=? AND id=?", new String[] {account, "" + id})) {
        if (c.moveToFirst())
          tail = c.getString(0);
      }
      JSONObject op = new JSONObject()
                          .put("id", uuid)
                          .put("appointment", id)
                          .put("ticket", row.getString("offline_ticket"))
                          .put("previous_id", kind.equals("location") || tail == null ? JSONObject.NULL : tail)
                          .put("kind", kind)
                          .put("occurred_at", Gps.iso(System.currentTimeMillis()))
                          .put("payload", body);
      ContentValues v = new ContentValues();
      v.put("scope", account);
      v.put("id", uuid);
      v.put("job", id);
      v.put("body", vault.encrypt(op.toString()));
      v.put("photo", fileName);
      db.insertOrThrow("outbox", null, v);
      if (kind.equals("transition")) {
        if(body.has("vehicle")){
          row.put("vehicle",body.opt("vehicle")).put("vehicle_name","");
          if(!body.isNull("vehicle")){JSONArray cars=FleetActivity.object(vault.get(FleetActivity.cacheKey(vault))).optJSONArray("vehicles");if(cars!=null)for(int i=0;i<cars.length();i++){JSONObject car=cars.optJSONObject(i);if(car!=null&&car.optInt("id")==body.optInt("vehicle"))row.put("vehicle_name",car.optString("name")+" · "+car.optString("plate"));}}
        }
        String status = body.getString("status");
        if (status.equals("paused"))
          row.put("paused_from", row.optString("status"));
        row.put("status", status);
        if (status.equals("working") && row.isNull("work_started_at"))
          row.put("work_started_at", op.getString("occurred_at"));
        if (status.equals("traveling") && row.isNull("travel_started_at"))
          row.put("travel_started_at", op.getString("occurred_at"));
        if (status.equals("completed")) {
          row.put("completed_at", op.getString("occurred_at"));
          row.put("resolution", body.optString("resolution"));
        }
      } else if (kind.equals("photo")) {
        row.put("attachment_count", row.optInt("attachment_count") + 1);
        if(!body.optString("category").equals("reference"))row.put("photo_count", row.optInt("photo_count") + 1);
        JSONObject counts=row.optJSONObject("photo_counts");if(counts==null)counts=new JSONObject();String category=body.optString("category");counts.put(category,counts.optInt(category)+1);row.put("photo_counts",counts);
      } else if(kind.equals("participation_end")) {
        row.put("my_participation_ended_at",op.getString("occurred_at"));
        JSONArray members=row.optJSONArray("joint_participants");int user=new JSONObject(vault.get("user")).optInt("id");if(members!=null)for(int i=0;i<members.length();i++)if(members.getJSONObject(i).optInt("user")==user)members.getJSONObject(i).put("ended_at",op.getString("occurred_at")).put("note",body.optString("note"));
      } else if(kind.equals("photo_remove")) {
        row.put("attachment_count",Math.max(0,row.optInt("attachment_count")-1));
        if(!body.optString("category").equals("reference"))row.put("photo_count",Math.max(0,row.optInt("photo_count")-1));
        JSONObject counts=row.optJSONObject("photo_counts");if(counts!=null){String category=body.optString("category");counts.put(category,Math.max(0,counts.optInt(category)-1));}
      } else if (kind.equals("collection")) {
        JSONArray charges = row.optJSONArray("charges");
        if (charges != null)
          for (int i = 0; i < charges.length(); i++)
            if (charges.getJSONObject(i).optInt("id") == body.optInt("id"))
              charges.getJSONObject(i).put("collected", body.optBoolean("collected"))
                  .put("not_received_at", body.optBoolean("not_received") ? op.getString("occurred_at") : JSONObject.NULL);
      }
      if(!kind.equals("location")) {
        row.put("pending_sync", true);
        row.put("version", row.optInt("version") + 1);
        ContentValues change = new ContentValues();
        change.put("body", vault.encrypt(row.toString()));
        change.put("tail", uuid);
        db.update("jobs", change, "scope=? AND id=?", new String[] {account, "" + id});
      }
      db.setTransactionSuccessful();
      committed = true;
    } finally {
      db.endTransaction();
      if (!committed && !fileName.isEmpty())
        new AtomicFile(new File(context.getFilesDir(), "offline-photos/" + fileName)).delete();
    }
    if(!kind.equals("location"))viewRevision++;
    if ("transition".equals(kind) && "completed".equals(body.optString("status")))
      row.put("completion_operation", uuid);
    if(photo!=null){
      // A preview is disposable; failure here must never roll back a durable capture.
      try{PhotoThumbCache cache=new PhotoThumbCache(context,vault);cache.write(cache.file("local-"+uuid),thumbnail==null?PhotoPreparation.thumbnail(photo):thumbnail);}catch(Exception ignored){}
    }
    return row;
  }
  synchronized List<String> batch() throws Exception {
    List<String> ids = new ArrayList<>();
    try (Cursor c = getReadableDatabase().rawQuery(
             "SELECT id FROM outbox WHERE scope=? AND media_ready=0 ORDER BY seq", new String[] {scope()})) {
      while (c.moveToNext()) ids.add(c.getString(0));
    }
    return ids;
  }
  private static String hash(byte[] raw) throws Exception {
    byte[] digest=MessageDigest.getInstance("SHA-256").digest(raw);
    StringBuilder text=new StringBuilder();
    for(byte b:digest)text.append(String.format(Locale.US,"%02x",b&255));
    return text.toString();
  }
  synchronized JSONObject declaration(String id) throws Exception {
    try(Cursor c=getReadableDatabase().rawQuery("SELECT media_body FROM outbox WHERE scope=? AND id=?",new String[]{scope(),id})) {
      if(c.moveToFirst()&&!c.isNull(0))return new JSONObject(vault.decrypt(c.getString(0)));
    }
    JSONObject op=operation(id,false);
    if(op==null)return null;
    JSONObject body=op.getJSONObject("payload");
    if(!body.has("sha256")) {
      byte[] raw=photoBytes(id);
      body.put("sha256",hash(raw)).put("size",raw.length);
    }
    body.remove("image");
    ContentValues values=new ContentValues();values.put("media_body",vault.encrypt(op.toString()));
    getWritableDatabase().update("outbox",values,"scope=? AND id=?",new String[]{scope(),id});
    return op;
  }
  synchronized byte[] photoBytes(String id) throws Exception {
    // Do not insert a full Base64 image into JSON just to decode it immediately again.
    try(Cursor row=getReadableDatabase().rawQuery("SELECT photo FROM outbox WHERE scope=? AND id=?",new String[]{scope(),id})){
      if(!row.moveToFirst()||row.isNull(0)||row.getString(0).isEmpty())throw new IOException("Foto local indisponível; preserve os dados do aplicativo.");
      String encrypted=new String(new AtomicFile(new File(context.getFilesDir(),"offline-photos/"+row.getString(0))).readFully(),StandardCharsets.UTF_8);
      return Base64.decode(vault.decrypt(encrypted),Base64.NO_WRAP);
    }
  }
  synchronized void mediaReady(String id) throws Exception {
    ContentValues values=new ContentValues();values.put("media_ready",1);
    getWritableDatabase().update("outbox",values,"scope=? AND id=?",new String[]{scope(),id});
  }
  synchronized List<String> mediaBatch() throws Exception {
    List<String> ids=new ArrayList<>();
    Set<String> withdrawn=withdrawnPhotos();
    try(Cursor c=getReadableDatabase().rawQuery("SELECT id FROM outbox WHERE scope=? AND media_ready=1 ORDER BY seq",new String[]{scope()})){
      while(c.moveToNext())if(!withdrawn.contains(c.getString(0)))ids.add(c.getString(0));
    }
    return ids;
  }
  synchronized JSONObject operation(String id) throws Exception {
    return operation(id, true);
  }
  synchronized JSONObject operation(String id, boolean includePhoto) throws Exception {
    try (Cursor c = getReadableDatabase().rawQuery(
             "SELECT body,photo FROM outbox WHERE scope=? AND id=?", new String[] {scope(), id})) {
      if (!c.moveToFirst())
        return null;
      JSONObject op = new JSONObject(vault.decrypt(c.getString(0)));
      String file = c.getString(1);
      if (includePhoto && file != null && !file.isEmpty())
        op.getJSONObject("payload").put("image",
            vault.decrypt(
                new String(new AtomicFile(new File(context.getFilesDir(), "offline-photos/" + file))
                               .readFully(),
                    StandardCharsets.UTF_8)));
      return op;
    }
  }
  synchronized void acknowledge(String id) throws Exception {
    JSONObject operation=operation(id,false);
    if(operation!=null&&operation.optString("kind").equals("photo_remove"))acknowledge(operation.getJSONObject("payload").getString("photo"));
    String file = "";
    try (Cursor c = getReadableDatabase().rawQuery(
             "SELECT photo FROM outbox WHERE scope=? AND id=?", new String[] {scope(), id})) {
      if (c.moveToFirst())
        file = c.getString(0);
    }
    getWritableDatabase().delete("outbox", "scope=? AND id=?", new String[] {scope(), id});
    if (file != null && !file.isEmpty())
      new AtomicFile(new File(context.getFilesDir(), "offline-photos/" + file)).delete();
  }
  synchronized JSONArray localPhotos(int job) throws Exception {
    JSONArray photos = new JSONArray();
    Set<String> withdrawn=withdrawnPhotos();
    try (Cursor c = getReadableDatabase().rawQuery(
             "SELECT id,body,media_ready FROM outbox WHERE scope=? AND job=? ORDER BY seq",
             new String[] {scope(), "" + job})) {
      while (c.moveToNext()) {
        JSONObject op = new JSONObject(vault.decrypt(c.getString(1)));
        if (!op.getString("kind").equals("photo")||withdrawn.contains(c.getString(0)))
          continue;
        JSONObject p = op.getJSONObject("payload");
        p.put("local_id", c.getString(0));
        p.put("captured_at",op.optString("occurred_at"));
        p.put("pending",true).put("media_ready",c.getInt(2)==1);
        p.put("can_remove",true);
        p.put("name",
            p.optString("description").isEmpty() ? "Foto guardada no celular"
                                                 : p.optString("description"));
        p.put("content_type", "image/jpeg");
        photos.put(p);
      }
    }
    return photos;
  }
  synchronized Set<String> withdrawnPhotos() throws Exception {
    Set<String> ids=new HashSet<>();
    try(Cursor c=getReadableDatabase().rawQuery("SELECT body FROM outbox WHERE scope=?",new String[]{scope()})){
      while(c.moveToNext()){JSONObject op=new JSONObject(vault.decrypt(c.getString(0)));if(op.optString("kind").equals("photo_remove"))ids.add(op.getJSONObject("payload").getString("photo"));}
    }
    return ids;
  }
  synchronized JSONObject withdrawPhoto(JSONObject job,JSONObject photo) throws Exception {
    JSONObject permissions=new JSONObject(vault.get("user")).optJSONObject("capabilities");
    if(permissions==null||!(permissions.optBoolean("manage_own_attachments")||permissions.optBoolean("remove_attachments")))throw new IOException("Sem permissão para retirar fotos.");
    String id=photo.getString("local_id");JSONObject original=operation(id,false);
    if(original==null||original.optInt("appointment")!=job.optInt("id")||!original.optString("kind").equals("photo"))throw new IOException("A foto mudou. Atualize a galeria.");
    if(withdrawnPhotos().contains(id))return job;
    return enqueue(job,"photo_remove",new JSONObject().put("photo",id).put("category",original.getJSONObject("payload").optString("category")),null);
  }
  synchronized JSONObject policy() throws Exception {
    return scope().equals(vault.get("offline-cache-scope"))
            && !vault.get("offline-policy").isEmpty()
        ? new JSONObject(vault.get("offline-policy"))
        : new JSONObject();
  }
  synchronized String revision() throws Exception {
    return scope().equals(vault.get("offline-cache-scope")) ? vault.get("offline-revision") : "";
  }
  synchronized void rebase(int jobId, String ticket) throws Exception {
    SQLiteDatabase db = getWritableDatabase();
    String account = scope();
    db.beginTransaction();
    try {
      boolean first = true;
      try (Cursor c = db.rawQuery("SELECT id,body FROM outbox WHERE scope=? AND job=? ORDER BY seq",
               new String[] {account, "" + jobId})) {
        while (c.moveToNext()) {
          JSONObject op = new JSONObject(vault.decrypt(c.getString(1)));
          op.put("ticket", ticket);
          if (first) {
            op.put("previous_id", JSONObject.NULL);
            first = false;
          }
          ContentValues values = new ContentValues();
          values.put("body", vault.encrypt(op.toString()));
          db.update("outbox", values, "scope=? AND id=?", new String[] {account, c.getString(0)});
        }
      }
      JSONObject job = job(jobId);
      if (job != null) {
        job.put("offline_ticket", ticket);
        ContentValues values = new ContentValues();
        values.put("body", vault.encrypt(job.toString()));
        db.update("jobs", values, "scope=? AND id=?", new String[] {account, "" + jobId});
      }
      db.setTransactionSuccessful();
    } finally {
      db.endTransaction();
    }
    viewRevision++;
  }
}
