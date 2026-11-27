package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;
import java.util.concurrent.*;
import org.json.*;

public class DispatchService extends Service {
  static final int DUTY_ID = 1;
  private static final String REFRESH_NOTIFICATION = "br.com.pontocom.agenda.REFRESH_NOTIFICATION";
  static final String UPDATE = "br.com.pontocom.agenda.UPDATE";
  private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
  private final Handler main = new Handler(Looper.getMainLooper());
  private Vault vault;
  private Api api;
  private boolean running;
  private long lastGps, lastUpdateCheck;
  private String ongoingKey = "";
  private volatile Notification currentOngoing;
  private final BroadcastReceiver notificationRefresh = new BroadcastReceiver() {
    @Override public void onReceive(Context context, Intent intent) {
      if (!worker.isShutdown()) worker.execute(() -> updateOngoing(false, true));
    }
  };

  static void refreshNotification(Context context) {
    context.sendBroadcast(new Intent(REFRESH_NOTIFICATION).setPackage(context.getPackageName()));
  }
  private android.net.ConnectivityManager connectivity;
  private android.net.ConnectivityManager.NetworkCallback connection;
  static void channels(Context c) {
    if (Build.VERSION.SDK_INT >= 26) {
      NotificationManager m = c.getSystemService(NotificationManager.class);
      m.createNotificationChannel(new NotificationChannel(
          "duty", "Disponibilidade do técnico", NotificationManager.IMPORTANCE_LOW));
      m.createNotificationChannel(new NotificationChannel(
          "jobs", "Novos atendimentos e alterações", NotificationManager.IMPORTANCE_HIGH));
      m.createNotificationChannel(new NotificationChannel(
          "management", "Notificações de gerência", NotificationManager.IMPORTANCE_DEFAULT));
    }
  }
  static PendingIntent open(Context c) {
    return PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class),
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }
  static Notification.Builder builder(Context c, String channel) {
    return Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, channel)
                                       : new Notification.Builder(c);
  }
  static void notice(Context c, int id, String title, String message) {
    noticeAction(c, null, id, title, message, "list", 0, String.valueOf(id));
  }
  static void noticeAction(Context c, String tag, int id, String title, String message, String kind, int job, String key) {
    noticeOnChannel(c,"jobs",tag,id,title,message,kind,job,key);
  }
  static void noticeOnChannel(Context c,String channel,String tag,int id,String title,String message,String kind,int job,String key){
    Vault vault = new Vault(c);
    synchronized (ManagementNotifications.class) {
      if (!ManagementNotifications.allEnabled(vault)) return;
      channels(c);
      Notification.Builder notification = builder(c, channel)
          .setSmallIcon(R.drawable.ic_agenda)
          .setContentTitle(title)
          .setContentText(message)
          .setStyle(new Notification.BigTextStyle().bigText(message))
          .setContentIntent(NotificationRoutes.open(c, kind, job, message, key))
          .setCategory(Notification.CATEGORY_EVENT)
          .setColor(0xff2971cc)
          .setAutoCancel(true)
          .setVisibility(Notification.VISIBILITY_PRIVATE);
      if (job > 0 && ("job".equals(kind) || "late".equals(kind))) {
        try {
          JSONObject policy = TeamMessages.object(vault.get("offline-policy"));
          if (policy.optBoolean("available", true))
            JobNotification.addActions(c, notification, OfflineStore.get(c).resolvedJob(job),
                TeamMessages.object(vault.get("user")), policy, key);
        } catch (Exception ignored) { }
      }
      try { c.getSystemService(NotificationManager.class).notify(tag, id, notification.build()); }
      catch (SecurityException ignored) { }
    }
  }

  private Notification ongoing(JSONObject job, JSONObject user, JSONObject policy, String message, boolean enabled) {
    String title = "Agenda em segundo plano";
    if (!enabled) message = "Sincronização em segundo plano";
    else if (job != null) title = JobNotification.status(job);
    String details = job != null && enabled ? job.optString("client_name") + " · #" + AppointmentIdentity.of(job) : "";
    Notification.Builder notification = builder(this, "duty")
        .setSmallIcon(R.drawable.ic_agenda)
        .setContentTitle(title)
        .setContentText(details.isEmpty() ? message : details)
        .setStyle(new Notification.BigTextStyle().bigText(details.isEmpty() ? message : details + "\n" + message))
        .setContentIntent(job == null || !enabled ? open(this)
            : NotificationRoutes.open(this, "job", job.optInt("id"), "", "duty-" + job.optInt("id")))
        .setColor(0xff2971cc)
        .setCategory(Notification.CATEGORY_SERVICE)
        .setOnlyAlertOnce(true)
        .setShowWhen(false)
        .setOngoing(true)
        .setVisibility(Notification.VISIBILITY_PRIVATE);
    if (enabled && policy.optBoolean("available", true))
      JobNotification.addActions(this, notification, job, user, policy, "duty");
    return notification.build();
  }

  private void updateOngoing(boolean offline, boolean force) {
    String account = NotificationRoutes.account(vault);
    if (vault.get("token").isEmpty()) return;
    JSONObject policy = TeamMessages.object(vault.get("offline-policy"));
    JSONObject user = TeamMessages.object(vault.get("user"));
    boolean enabled = ManagementNotifications.allEnabled(vault);
    JSONObject job = null;
    if (enabled) {
      try { job = JobNotification.active(OfflineStore.get(this).jobs(), user); }
      catch (Exception ignored) { }
    }
    offline = offline || "false".equals(vault.get("server_online"));
    String message = !policy.optBoolean("available", true) ? "Indisponível pela administração"
        : offline ? "Sem conexão com o servidor · registros salvos no celular"
        : job != null ? "Sincronização em segundo plano"
        : "Aguardando atendimento · localização pausada";
    String key = account + "|" + enabled + "|" + message;
    if (job != null) key += "|" + job.optInt("id") + "|" + job.optString("status")
        + "|" + job.optString("client_name") + "|" + JobNotification.actions(job, user, policy.optBoolean("fleet_enabled"), false);
    if ((!force && key.equals(ongoingKey)) || !account.equals(NotificationRoutes.account(vault))) return;
    synchronized (ManagementNotifications.class) {
      if (enabled != ManagementNotifications.allEnabled(vault)) return;
      currentOngoing = ongoing(job, user, policy, message, enabled);
      getSystemService(NotificationManager.class).notify(DUTY_ID, currentOngoing);
      ongoingKey = key;
    }
  }
  @Override
  public void onCreate() {
    super.onCreate();
    vault = new Vault(this);
    api = new Api(vault);
    String deliveryKey="delivery_started_"+NotificationRoutes.account(vault);
    if(vault.get(deliveryKey).isEmpty())vault.put(deliveryKey,""+System.currentTimeMillis());
    channels(this);
    IntentFilter filter = new IntentFilter(REFRESH_NOTIFICATION);
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(notificationRefresh, filter, Context.RECEIVER_NOT_EXPORTED);
    else registerReceiver(notificationRefresh, filter);
    connectivity=(android.net.ConnectivityManager)getSystemService(CONNECTIVITY_SERVICE);
    connection=new android.net.ConnectivityManager.NetworkCallback(){
      @Override public void onAvailable(android.net.Network network){
        if(vault.get("token").isEmpty())return;
        vault.put("sync_retry_at","0");OfflineSync.request(DispatchService.this);
      }
    };
    connectivity.registerNetworkCallback(new android.net.NetworkRequest.Builder().addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),connection);
    NotificationManager notifications = getSystemService(NotificationManager.class);
    for (android.service.notification.StatusBarNotification notice : notifications.getActiveNotifications())
      if (notice.getId() >= 100) notifications.cancel(notice.getId());
  }
  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    if (vault.get("token").isEmpty()) {
      stopSelf();
      return START_NOT_STICKY;
    }
    int type = 0;
    if (Build.VERSION.SDK_INT >= 34)
      type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE;
    if (Build.VERSION.SDK_INT >= 29 && Gps.allowed(this))
      type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
    Notification shown = currentOngoing;
    if (shown == null) shown = ongoing(null, new JSONObject(), new JSONObject(),
        "Consultando a agenda", ManagementNotifications.allEnabled(vault));
    if (Build.VERSION.SDK_INT >= 29) startForeground(DUTY_ID, shown, type);
    else startForeground(DUTY_ID, shown);
    vault.put("onDuty", "true");
    if (!running) {
      running = true;
      worker.execute(() -> {
        updateOngoing(false, true);
        sync();
      });
    }
    if(intent!=null&&"SYNC".equals(intent.getAction()))worker.execute(()->OfflineSync.synchronize(this));
    RecoveryJob.schedule(this);
    return START_STICKY;
  }
  void sync() {
    int interval = 30;
    String requestedToken=vault.get("token");
    if (!OfflineSync.due(vault)) {
      captureLocalGps();
      if (!worker.isShutdown()) worker.schedule(this::sync, 15, TimeUnit.SECONDS);
      return;
    }
    try {
      String cursor = vault.get("cursor");
      if (cursor.isEmpty())
        cursor = "0";
      JSONObject data = (JSONObject) api.request("GET", "/api/mobile/sync/?compact=1&channel=service&since=" + cursor + ManagementNotifications.query(vault), null);
      if(!requestedToken.equals(vault.get("token"))){rescheduleSessionChange();return;}
      JSONArray notices = data.getJSONArray("notifications");
      vault.put("user",data.getJSONObject("user").toString());ManagementNotifications.reconcile(this);
      vault.put("cursor", String.valueOf(data.getLong("cursor")));
      vault.put("cache", data.toString());
      ClientCatalog.request(this);
      VehicleAuthorization.merge(this, data.optJSONArray("vehicle_authorizations"));
      String deliveryKey="delivery_started_"+NotificationRoutes.account(vault);
      long featureStarted;try{featureStarted=Long.parseLong(vault.get(deliveryKey));}catch(Exception ignored){featureStarted=System.currentTimeMillis();}
      OfflineStore.get(this).recordNotifications(notices,featureStarted);
      java.text.SimpleDateFormat day=new java.text.SimpleDateFormat("yyyy-MM-dd",java.util.Locale.US);day.setTimeZone(AgendaTime.zone());
      vault.put("cache-"+day.format(new java.util.Date()),data.toString());
      vault.put("server_online","true");
      JSONObject revisions = data.optJSONObject("instruction_revisions");
      String instructions = revisions == null ? "{}" : revisions.toString();
      boolean instructionsChanged = !instructions.equals(vault.get("instruction_revisions"));
      vault.put("instruction_revisions", instructions);
      long lastSnapshot;
      try { lastSnapshot = Long.parseLong(vault.get("sync_last_success")); }
      catch (NumberFormatException invalid) { lastSnapshot = 0; }
      // Keep the notification cadence. A periodic manifest also catches edits
      // that produce no notice, while local writes and reconnects still sync immediately.
      if (notices.length() > 0 || instructionsChanged
          || OfflineStore.get(this).pending() > 0
          || VehicleAuthorization.all(vault).length() > 0
          || System.currentTimeMillis() - lastSnapshot >= 45000) {
        OfflineSync.synchronize(this);
      }
      if (!requestedToken.equals(vault.get("token"))) { rescheduleSessionChange(); return; }
      deliverNotifications(this, vault, notices);
      if (System.currentTimeMillis() - lastUpdateCheck > 3600000) {
        try {
          JSONObject release = (JSONObject) api.request("GET", "/api/mobile/app-version/", null);
          vault.put("release", release.toString());
          int version = release.optInt("version_code");
          if (ManagementNotifications.allEnabled(vault) && version > AppUpdates.installed(this)
              && !String.valueOf(version).equals(vault.get("notified_version"))) {
            noticeAction(this,null,4,"Atualização disponível", "Versão "+release.optString("version_name")+" pronta. Toque para atualizar agora ou depois.", "update",0,"update");
            vault.put("notified_version", String.valueOf(version));
          }
          lastUpdateCheck = System.currentTimeMillis();
        } catch (Exception ignored) {
        }
      }
      JSONObject policy = data.getJSONObject("policy");
      interval = Math.max(15, policy.optInt("poll_seconds", 30));
      if (data.optBoolean("has_more_notifications")) interval = 2;
      checkLate(this, vault, OfflineStore.get(this).jobs());
      DispatchChannels.request(this);
      updateOngoing(false, false);
      sendBroadcast(new Intent(UPDATE).setPackage(getPackageName()));
    } catch (Api.Failure e) {
      if(!requestedToken.equals(vault.get("token"))){rescheduleSessionChange();return;}
      vault.put("server_online","false");
      vault.put("sync_waiting","true");
      if (e.status == 401) {
        vault.put("token","");
        notice(this, 2, "Acesso encerrado", "Entre novamente na agenda.");
        main.post(this::stopSelf);
        return;
      }
      updateOngoing(true, false);
      vault.put("sync_retry_at", ""+(System.currentTimeMillis()+60000));
    } catch (Exception e) {
      if(!requestedToken.equals(vault.get("token"))){rescheduleSessionChange();return;}
      vault.put("server_online","false");
      vault.put("sync_waiting","true");
      updateOngoing(true, false);
      vault.put("sync_retry_at", ""+(System.currentTimeMillis()+60000));
    }
    captureLocalGps();
    OfflineSync.broadcast(this);
    if (!worker.isShutdown())
      worker.schedule(this::sync, interval, TimeUnit.SECONDS);
  }
  private void rescheduleSessionChange(){
    if(!worker.isShutdown())worker.schedule(this::sync,1,TimeUnit.SECONDS);
  }
  static void deliverNotifications(Context c,Vault vault,JSONArray notices) throws Exception {
    JSONObject latest=null,generalJob=null,generalFleet=null;boolean fleetNotice=false;
    for(int i=0;i<notices.length();i++){
      JSONObject row=notices.getJSONObject(i),context=row.optJSONObject("context");String kind=row.optString("kind");
      if(context!=null&&context.optInt("actor_id")>0&&context.optInt("actor_id")==TeamMessages.object(vault.get("user")).optInt("id")&&(kind.equals("traveling")||kind.equals("working")||kind.equals("paused")||kind.equals("completed")))continue;
      if(row.optBoolean("management")){if(kind.equals("fleet"))generalFleet=row;else generalJob=row;continue;}
      String message=NotificationRoutes.description(row);if(message.startsWith("Entrega de carro")||message.startsWith("Carro liberado"))fleetNotice=true;
      if(kind.startsWith("vehicle_distance_"))noticeAction(c,"distance-"+row.optInt("id"),8,
          "Autorização de carro",message,"job",row.optInt("appointment_id"),"distance-"+row.optInt("id"));
      else if(kind.equals("fleet"))noticeAction(c,"fleet-"+row.optInt("id"),8,"Frota",message,"fleet",0,"fleet-"+row.optInt("id"));
      else if(kind.equals("dispatch_reply"))noticeAction(c,"reply-"+row.optInt("id"),6,"Resposta ao seu aviso",message,"reply",row.optInt("appointment_id"),"reply-"+row.optInt("id"));
      else if(!kind.equals("team_message"))latest=row;
    }
    if (latest != null) {
      String title = fleetNotice ? "Entrega de veículo" : NotificationRoutes.title(latest);
      noticeAction(c, null, 3, title, NotificationRoutes.description(latest), "job", latest.optInt("appointment_id"), "agenda");
    }
    if(ManagementNotifications.enabled(vault)){
      if(generalJob!=null&&MobileUi.can(TeamMessages.object(vault.get("user")),"view_team"))noticeOnChannel(c,"management","management_jobs",9030,"Agenda da equipe",NotificationRoutes.description(generalJob),"management",generalJob.optInt("appointment_id"),"management");
      if(generalFleet!=null&&MobileUi.fleetAdmin(TeamMessages.object(vault.get("user"))))noticeOnChannel(c,"management","management_fleet",9031,"Gerência da frota",NotificationRoutes.description(generalFleet),"management_fleet",0,"management-fleet");
    }
  }
  static void checkLate(Context context, Vault vault, JSONArray jobs) throws Exception {
    long now=System.currentTimeMillis();
    java.text.SimpleDateFormat day=new java.text.SimpleDateFormat("yyyy-MM-dd",java.util.Locale.US);day.setTimeZone(AgendaTime.zone());
    String today=day.format(new java.util.Date(now)),account=NotificationRoutes.account(vault);
    for(int i=0;i<jobs.length();i++) {
      JSONObject job=jobs.getJSONObject(i);String starts=job.optString("starts_at");long at=NotificationRoutes.stamp(starts);
      if(!job.optString("status").equals("scheduled")||at<=0||at>now||!today.equals(day.format(new java.util.Date(at))))continue;
      String key="late_"+account+"_"+job.optInt("id")+"_"+starts;
      if(vault.get(key).equals("1"))continue;
      noticeAction(context,"late-"+job.optInt("id"),7,"Atendimento em atraso",job.optString("client_name")+" · "+NotificationRoutes.when(starts)+"\nToque para iniciar ou enviar um aviso.","late",job.optInt("id"),"late-"+job.optInt("id"));
      vault.put(key,"1");
    }
  }
  private void captureLocalGps(){
    try{
      JSONObject policy=new JSONObject(vault.get("offline-policy"));if(!policy.optBoolean("available",true))return;
      long interval=Math.max(30,policy.optInt("gps_interval_seconds",120))*1000L;
      if(System.currentTimeMillis()-lastGps<interval)return;
      JSONArray jobs=OfflineStore.get(this).jobs();for(int i=0;i<jobs.length();i++){
        JSONObject job=jobs.getJSONObject(i);if(!isActive(job.optString("status"))||MobileUi.participationEnded(job,TeamMessages.object(vault.get("user"))))continue;
        lastGps=System.currentTimeMillis();main.post(()->Gps.capture(this,location->{if(location!=null&&!worker.isShutdown())worker.execute(()->{
          try{
            HeldCompletion.remember(this, location);
            try { OfflineSync.submit(this,job,"location",location,null); }
            catch(Exception locationError){vault.put("gps_warning","Não foi possível guardar a localização: "+locationError.getMessage());}
            HeldCompletion.flush(this, location);
          }catch(Exception e){vault.put("sync_error","Não foi possível enviar a conclusão: "+e.getMessage());}
        });}));break;
      }
    }catch(Exception ignored){}
  }
  static boolean isActive(String s) {
    return s.equals("traveling") || s.equals("working") || s.equals("paused");
  }
  @Override
  public void onDestroy() {
    running = false;
    if(connectivity!=null&&connection!=null)connectivity.unregisterNetworkCallback(connection);
    unregisterReceiver(notificationRefresh);
    worker.shutdownNow();
    super.onDestroy();
  }
  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
