package br.com.pontocom.agenda;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.provider.Settings;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.text.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

public class MainActivity extends Activity {
  private AlertDialog errorDialog;
  private AlertDialog customerPicker;
  private AlertDialog noticeDialog;
  private SharedCompletion sharedCompletion;
  private JSONObject sharedStartBase;
  private ProgressDialog progressDialog;
  Dialog signatureDialog;
  Dialog photoDialog;
  AlertDialog businessHoursDialog;
  private Vault vault;
  private Api api;
  private TextView syncStatus;
  private TextView identityVehicle;
  private RefreshControl syncButton, messageRefresh;
  private boolean messageUpdating;
  private boolean syncIssue;
  private AlertDialog syncQuestion;
  private AlertDialog completionDialog;
  private AlertDialog vehicleAuthorizationDialog;
  private int vehicleAuthorizationJob;
  private String vehicleAuthorizationState = "";
  private LinearLayout vehicleAuthorizationList;
  private String vehicleAuthorizationRevision = "";
  private String completionOperation = "";
  private String completionMessage = "";
  private String lastSyncError="";
  private TextView instructionText;
  private String warnedInstruction="";
  private boolean openingJob;
  private boolean loadingIdentityVehicle;
  private String renderedDay = "";
  private volatile boolean checkingSelectedDay;
  private volatile String selectedDayResult = "";
  private volatile boolean selectedDayUnavailable;
  private int instructionRequest;
  private boolean refreshingInstructions;
  private long renderedRevision=-1;
  private Boolean observedOnline;
  private boolean onlineNoticeShown;
  private Typeface font;
  private final ExecutorService network = Executors.newSingleThreadExecutor();
  private final ExecutorService dayLoader = Executors.newFixedThreadPool(2);
  private final ExecutorService listLoader = Executors.newSingleThreadExecutor();
  private boolean statusLoading, statusDirty;
  private LinearLayout dayBody;
  private Button dayDateButton, dayTodayButton;
  private DayNavigation dayNavigation;
  private volatile int dayRequest;
  private LinearLayout page;
  private LinearLayout sectionBox;
  private TextView banner;
  private boolean dark, busy, listVisible, finishVisible, detailVisible;
  boolean messageScreen;
  TextView messageBadge;
  String messageSelection, messageRevision;
  boolean messageComposing;
  String messageComposeParent;
  int messageListLimit=50,messageThreadLimit=30;
  Vault messageVault(){return vault;}
  JSONObject messageUser(){return user;}
  void messageControl(View view){page.addView(view);}
  ScrollView messageScroll(){return page!=null&&page.getParent() instanceof ScrollView?(ScrollView)page.getParent():null;}
  void messageToolbar(Runnable create,Runnable back){
    LinearLayout row=new LinearLayout(this);row.setGravity(Gravity.CENTER_VERTICAL);
    row.addView(MobileUi.icon(this,dark,R.drawable.ic_back,"Voltar",back),new LinearLayout.LayoutParams(dp(48),dp(48)));
    Button compose=new Button(this);compose.setText("Novo aviso / pedido");compose.setTextSize(14);compose.setTypeface(font);MobileUi.button(compose,dark);compose.setOnClickListener(v->create.run());
    LinearLayout.LayoutParams middle=new LinearLayout.LayoutParams(0,dp(48),1);middle.setMargins(dp(8),0,dp(8),0);row.addView(compose,middle);
    messageRefresh = new RefreshControl(this, dark, "Atualizar avisos", "Consultando avisos",
        this::refreshMessages);
    messageRefresh.setBusy(messageUpdating);
    row.addView(messageRefresh,new LinearLayout.LayoutParams(dp(48),dp(48)));
    page.addView(row,new LinearLayout.LayoutParams(-1,-2));
  }
  private void refreshMessages() {
    if (messageUpdating) return;
    messageUpdating = true;
    messageRefresh.setBusy(true);
    TeamMessages.forceRequest(this, success -> {
      messageUpdating = false;
      if (isDestroyed() || isFinishing() || !messageScreen || messageRefresh == null) return;
      messageRefresh.setBusy(false);
      if (success) TeamMessages.refresh(this);
      else Toast.makeText(this, "Avisos salvos disponíveis. Falha ao consultar o servidor.",
          Toast.LENGTH_SHORT).show();
    });
  }
  private String listDate = dayKey(System.currentTimeMillis());
  private JSONArray history = new JSONArray();
  private boolean historyOpen;
  private boolean pendingOpen;
  private JSONObject selected, user = new JSONObject(), policy = new JSONObject();
  private String photoCategory = "before";
  private int photoAppointment;
  private File photo;
  int photoJobId; AppointmentPhotos photoData;
  boolean photoHubVisible,photoHubFromFinish;
  String photoPhase="before";
  JSONArray photoItems=new JSONArray();
  PhotoGalleryAdapter photoRows;
  TextView photoSummary;
  private int foregroundRequests;
  private final Handler draftHandler = new Handler(Looper.getMainLooper());
  private Runnable persistDraft;
  private void flushDraft() {
    if (persistDraft != null) {
      draftHandler.removeCallbacks(persistDraft);
      persistDraft.run();
    }
  }
  @Override
  protected void onResume() {
    super.onResume();
    if(!busy&&photoHubVisible&&selected!=null&&photoData!=null&&photoData.closed)photoHub(selected,photoHubFromFinish);
  }
  @Override
  protected void onPause() {
    if(photoData!=null)photoData.close();
    flushDraft();
    super.onPause();
  }
  private final BroadcastReceiver updates = new BroadcastReceiver() {
    @Override
    public void onReceive(Context c, Intent i) {
      JSONObject latestUser=object(vault.get("user"));
      boolean permissionsChanged=!latestUser.optString("capabilities").equals(user.optString("capabilities"));
      user=latestUser;
      refreshMessageBadge();
      if(listVisible)refreshIdentityVehicle();
      if (listVisible && !busy) {
        try { if(permissionsChanged){listVisible=false;showList(false);}else if(renderedRevision!=OfflineStore.get(c).viewRevision()) showList(false); }
        catch(Exception ignored){}
      }
      updateSyncStatus();
      refreshVehicleAuthorizations();
      if (completionDialog != null && completionDialog.isShowing()
          && OfflineSync.completionReceived(completionOperation)) {
        completionDialog.setTitle("Atendimento concluído");
        completionDialog.setMessage(completionMessage);
      }
      if(messageScreen&&!busy)TeamMessages.refresh(MainActivity.this);
      boolean online="true".equals(vault.get("server_online"));
      if(!onlineNoticeShown&&Boolean.FALSE.equals(observedOnline)&&online){
        onlineNoticeShown=true;
        Toast.makeText(MainActivity.this,"Servidor online · sincronização automática",Toast.LENGTH_SHORT).show();
      }
      observedOnline=online;
      if(!busy&&!finishVisible && selected != null && detailVisible) refreshInstructions();
    }
  };
  interface Task {
    Object run() throws Exception;
  }
  interface Done {
    void run(Object value) throws Exception;
  }
  interface ClientSelected {void accept(JSONObject client);}
  interface FormState {JSONObject get();}
  int dp(int n) {
    return (int) (n * getResources().getDisplayMetrics().density + 0.5f);
  }
  int textColor() {
    return Color.parseColor(dark ? "#EDF3FB" : "#172B45");
  }
  int muted() {
    return Color.parseColor(dark ? "#ADBCD0" : "#536982");
  }
  int background() {
    return Color.parseColor(dark ? "#111D2C" : "#F4F7FB");
  }
  JSONObject object(String raw) {
    try {
      return new JSONObject(raw);
    } catch (Exception e) {
      return new JSONObject();
    }
  }
  JSONObject json(Object... kv) {
    JSONObject o = new JSONObject();
    try {
      for (int i = 0; i < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]);
    } catch (Exception ignored) {
    }
    return o;
  }
  @Override
  public void onCreate(Bundle state) {
    vault = new Vault(this);
    dark = "dark".equals(vault.get("theme"));
    setTheme(dark ? R.style.AppThemeDark : R.style.AppTheme);
    super.onCreate(state);
    if (state != null) listDate = state.getString("listDate", listDate);
    font = Typeface.createFromAsset(getAssets(), "NotoSans-Regular.ttf");
    api = new Api(vault);
    user = object(vault.get("user"));
    if (Build.VERSION.SDK_INT >= 33)
      registerReceiver(
          updates, new IntentFilter(DispatchService.UPDATE), Context.RECEIVER_NOT_EXPORTED);
    else
      registerLegacyReceiver();
    if (vault.get("token").isEmpty())
      login();
    else {
      showList(true);
      startDuty();
      if(getIntent().getStringExtra("notice_kind")==null)openHome();else handleNoticeIntent();
    }
  }
  void openHome(){
    if(MobileUi.technician(user))showList(false);
    else if(MobileUi.management(user))startActivity(new Intent(this,ManagementActivity.class));
    else {stopService(new Intent(this,DispatchService.class));vault.clearSession();login();alert("Sua conta não tem permissão para acessar o aplicativo. Solicite acesso como técnico ou à gerência.");}
  }
  @Override
  protected void onSaveInstanceState(Bundle state) {
    state.putString("listDate", listDate);
    super.onSaveInstanceState(state);
  }
  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);setIntent(intent);if(intent.getStringExtra("notice_kind")==null)openHome();else handleNoticeIntent();
  }
  void handleNoticeIntent() {
    if(isFinishing()||isDestroyed()||vault.get("token").isEmpty())return;
    Intent intent=getIntent();String kind=intent.getStringExtra("notice_kind");
    if(kind==null)return;
    if(busy){draftHandler.postDelayed(this::handleNoticeIntent,250);return;}
    intent.removeExtra("notice_kind");
    if(!NotificationRoutes.account(vault).equals(intent.getStringExtra("notice_account"))) {
      Toast.makeText(this,"Este aviso pertence a outra conta ou servidor.",Toast.LENGTH_LONG).show();return;
    }
    if(kind.equals("update")){checkUpdate();return;}
    if(kind.equals("team_message")){TeamMessages.open(this,intent.getStringExtra("notice_key"));return;}
    if(kind.equals("fleet")){if(can("fleet_view"))startActivityForResult(new Intent(this,FleetActivity.class),61);return;}
    if(kind.equals("management_fleet")){if(MobileUi.fleetAdmin(user))startActivity(new Intent(this,ManagementActivity.class).putExtra("section","fleet"));return;}
    if(kind.equals("management")){if(can("view_team"))startActivity(new Intent(this,ManagementActivity.class).putExtra("appointment",intent.getIntExtra("notice_job",0)));return;}
    int id=intent.getIntExtra("notice_job",0);
    if(kind.equals("reply")) {
      if(noticeDialog!=null)noticeDialog.dismiss();
      noticeDialog=new AlertDialog.Builder(this).setTitle("Resposta ao seu aviso").setMessage(intent.getStringExtra("notice_message")).setPositiveButton("OK!",null).setNeutralButton("Ver avisos",(d,w)->TeamMessages.open(this,null)).show();return;
    }
    if(id<=0){openHome();return;}
    final boolean late=kind.equals("late");
    final boolean jobAction = kind.startsWith(JobNotification.PREFIX);
    if (jobAction && !ManagementNotifications.allEnabled(vault)) { openHome(); return; }
    run(() -> {
      OfflineStore store = OfflineStore.get(this);
      JSONObject local = store.resolvedJob(id);
      if (local != null) return local;
      JSONObject remote = (JSONObject) api.request("GET", "/api/appointments/" + id + "/", null);
      return MobileUi.assigned(remote, user) ? store.saveRemote(remote) : remote;
    }, value -> {
      JSONObject job = (JSONObject) value;
      if (!jobAction) { noticeJob(job, late); return; }
      user = object(vault.get("user"));
      if (!MobileUi.assigned(job, user)) {
        alert("Este atendimento não está atribuído à sua conta.");
        return;
      }
      JSONObject rules = object(vault.get("offline-policy"));
      if (rules.length() > 0) policy = rules;
      detail(job);
      JobNotification.Action action;
      try { action = JobNotification.Action.valueOf(kind.substring(JobNotification.PREFIX.length())); }
      catch (IllegalArgumentException invalid) { return; }
      if (!policy.optBoolean("available", true) || !JobNotification.actions(job, user,
          policy.optBoolean("fleet_enabled"), !policy.optBoolean("block_future_day_starts", true)).contains(action)) {
        alert("Este atalho não está disponível na etapa atual. Confira as ações do atendimento.");
        return;
      }
      switch (action) {
        case TRAVEL: beginExecution("traveling"); break;
        case START:
          if ("scheduled".equals(job.optString("status"))) beginExecution("working");
          else transition("working", json());
          break;
        case PAUSE: transition("paused", json()); break;
        case RESUME: transition(job.optString("paused_from"), json()); break;
        case FINISH: finishForm(); break;
        case RETURN:
          if (policy.optBoolean("fleet_enabled") && can("fleet_view") && can("fleet_use"))
            startActivityForResult(new Intent(this, FleetActivity.class)
                .putExtra("return_vehicle", job.optInt("vehicle")), 61);
          else releaseVehicle(job);
          break;
        case PICKUP:
        case FLEET: startActivityForResult(new Intent(this, FleetActivity.class), 61); break;
      }
    });
  }
  void noticeJob(JSONObject job, boolean late) {
    if (!MobileUi.assigned(job, user)) {
      if (can("view_team")) startActivity(new Intent(this, ManagementActivity.class).putExtra("appointment", job.optInt("id")));
      else alert("Este atendimento não está atribuído à sua conta.");
      return;
    }
    detail(job);
    if (late) lateDialog(job);
  }

  void myNotices() { TeamMessages.open(this,null); }
  void legacyNotices() {
    run(() -> {
      JSONArray local=OfflineStore.get(this).noticeMessages();String key="own_notices_"+NotificationRoutes.account(vault);
      JSONArray remote;
      try{remote=(JSONArray)api.request("GET","/api/mobile/dispatch-notices/",null);vault.put(key,remote.toString());}
      catch(Exception offline){try{remote=new JSONArray(vault.get(key));}catch(Exception ignored){remote=new JSONArray();}}
      return json("local",local,"remote",remote);
    },value->{
      JSONObject data=(JSONObject)value;screen("Meus avisos","Mensagens para a administração e respostas recebidas");
      button("Voltar à agenda",()->showList(false));
      JSONArray remote=data.getJSONArray("remote"),local=data.getJSONArray("local");Set<String> known=new HashSet<>();
      for(int i=0;i<remote.length();i++){
        JSONObject row=remote.getJSONObject(i);known.add(row.optString("id"));JSONObject context=row.optJSONObject("context");
        text(row.optString("message"),16,true);text((context==null?"":context.optString("client_name")+" · "+date(context.optString("starts_at")))+"\nEnviado: "+date(row.optString("device_created_at")),13,false);
        String state=row.optString("state");text(state.equals("pending")?"Recebido pela administração · aguardando resposta":(state.equals("accepted")?"Aceito por ":"Contato solicitado por ")+row.optString("handled_by")+" · "+date(row.optString("handled_at")),13,true);
      }
      boolean failed=false;
      for(int i=0;i<local.length();i++){
        JSONObject row=local.getJSONObject(i);if(known.contains(row.optString("id")))continue;
        text(row.optString("message"),16,true);text(date(row.optString("created_at")),13,false);
        int state=row.optInt("local_status");failed|=state<0;
        text(state<0?"Não enviado: "+vault.get("dispatch_send_error")+"\nConfira data/hora e acesso antes de tentar novamente.":state==0?"Guardado no celular · aguardando envio":"Enviado ao servidor",13,false);
      }
      if(remote.length()+local.length()==0)text("Nenhum aviso enviado.",15,false);
      if(failed)button("Tentar enviar avisos novamente",()->run(()->{OfflineStore.get(this).retryNotices();return null;},v->{DispatchChannels.request(this);banner.setText("Nova tentativa solicitada. Os avisos permanecem guardados.");}));
    });
  }
  void lateDialog(JSONObject job) {
    if(noticeDialog!=null)noticeDialog.dismiss();
    if(!job.optString("status").equals("scheduled")||stamp(job.optString("starts_at"))>System.currentTimeMillis()) {
      new AlertDialog.Builder(this).setTitle("Atendimento atualizado").setMessage("Este atendimento não está mais aguardando início em atraso. Confira o estado atual.").setPositiveButton("OK!",null).show();return;
    }
    LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);box.setPadding(dp(20),dp(10),dp(20),dp(12));
    TextView message=new TextView(this);message.setText(job.optString("client_name")+"\nAgendado: "+date(job.optString("starts_at")));message.setTextColor(textColor());message.setTextSize(16);box.addView(message);
    AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Atendimento em atraso").setView(box).create();
    for(String label:new String[]{"OK!","Iniciar deslocamento","Iniciar atendimento","Enviar aviso"}) {
      if(!label.equals("OK!")&&(!can("execute_appointments")||!assigned(job)))continue;
      Button button=new Button(this);button.setAllCaps(false);button.setText(label);button.setTypeface(font);button.setTextColor(textColor());box.addView(button);
      button.setOnClickListener(v->{dialog.dismiss();if(label.equals("Iniciar deslocamento"))beginExecution("traveling");else if(label.equals("Iniciar atendimento"))beginExecution("working");else if(label.equals("Enviar aviso"))sendNoticeForm(job);});
    }
    noticeDialog=dialog;dialog.show();
  }
  void sendNoticeForm(JSONObject job) {
    String key="dispatch_draft_"+NotificationRoutes.account(vault)+"_"+job.optInt("id");
    EditText input=dialogInput(vault.get(key),"Ex.: vou me atrasar",1000);
    input.setContentDescription("Mensagem para a administração");
    input.addTextChangedListener(new android.text.TextWatcher(){public void beforeTextChanged(CharSequence s,int a,int c,int f){}public void onTextChanged(CharSequence s,int a,int b,int c){vault.put(key,s.toString());}public void afterTextChanged(android.text.Editable e){}});
    AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Enviar aviso · "+job.optString("client_name")).setView(input).setNegativeButton("Voltar",null).setPositiveButton("Enviar aviso",null).create();
    dialog.setOnShowListener(d->dialog.getButton(-1).setOnClickListener(v->{if(busy)return;String message=input.getText().toString();
      run(()->OfflineStore.get(this).queueNotice(job,message),value->{vault.put(key,"");dialog.dismiss();banner.setText("Aviso guardado. A conversa está no menu Avisos e será enviada automaticamente.");DispatchChannels.request(this);TeamMessages.forceRequest(this);});
    }));dialog.show();
  }
  @android.annotation.SuppressLint("UnspecifiedRegisterReceiverFlag")
  private void registerLegacyReceiver() {
    // API 23-32: signature permission protects the receiver; flags exist on 33+.
    registerReceiver(
        updates, new IntentFilter(DispatchService.UPDATE), getPackageName() + ".INTERNAL", null);
  }
  @Override
  protected void onDestroy() {
    if (photoDialog != null) photoDialog.dismiss();
    if (businessHoursDialog != null) businessHoursDialog.dismiss();
    if (syncQuestion != null) syncQuestion.dismiss();
    if (vehicleAuthorizationDialog != null) vehicleAuthorizationDialog.dismiss();
    draftHandler.removeCallbacksAndMessages(null);
    unregisterReceiver(updates);
    if (errorDialog != null) errorDialog.dismiss();
    if (customerPicker != null) customerPicker.dismiss();
    if (noticeDialog != null) noticeDialog.dismiss();
    if (sharedCompletion != null) sharedCompletion.close();
    hideProgress();
    if(signatureDialog!=null)signatureDialog.dismiss();
    if(completionDialog!=null)completionDialog.dismiss();
    network.shutdownNow();
    dayLoader.shutdownNow();
    listLoader.shutdownNow();
    super.onDestroy();
  }
  LinearLayout host() {
    return sectionBox != null ? sectionBox : page;
  }
  void screen(String title, String subtitle) {
    screen(title, subtitle, false);
  }
  private void screen(String title, String subtitle, boolean agenda) {
    messageScreen=false;
    messageComposing=false;
    messageBadge=null;
    syncButton=null;messageRefresh=null;syncStatus=null;syncIssue=false;identityVehicle=null;checkingSelectedDay=false;
    instructionRequest++;
    dayRequest++;
    dayBody=null;dayDateButton=null;dayTodayButton=null;dayNavigation=null;
    sectionBox = null;
    flushDraft();
    if(sharedCompletion!=null){sharedCompletion.close();sharedCompletion=null;}
    persistDraft = null;
    listVisible = false;
    finishVisible = false;
    detailVisible = false;instructionText=null;photoHubVisible=false;
    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setBackgroundColor(background());
    root.setOnApplyWindowInsetsListener((v, insets) -> {
      v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
          insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
      return insets;
    });
    ScrollView scroll = new ScrollView(this);
    scroll.setFillViewport(true);
    page = new LinearLayout(this);
    page.setOrientation(LinearLayout.VERTICAL);
    page.setPadding(dp(16), dp(8), dp(16), dp(24));
    scroll.addView(page);
    root.addView(scroll, new LinearLayout.LayoutParams(-1, -1));
    setContentView(root);
    if (agenda) {
      agendaHeader(title);
    } else {
      TextView brand = text("PONTO COM · AGENDA", 12, true);
      brand.setTextColor(Color.rgb(233, 117, 23));
      if (!vault.get("token").isEmpty()) {
        page.removeView(brand);
        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.addView(brand, new LinearLayout.LayoutParams(0, -2, 1));
        ImageButton gear = MobileUi.icon(this,dark,R.drawable.ic_settings,"Opções",()->{if(!busy)options();});
        header.addView(gear, new LinearLayout.LayoutParams(dp(48), dp(48)));
        page.addView(header);
      }
      text(title, 24, true);
    }
    if (!subtitle.isEmpty())
      text(subtitle, 14, false).setTextColor(muted());
    banner = text("", 14, false);
    banner.setTextColor(Color.rgb(190, 71, 35));
    banner.setVisibility(View.GONE);
    banner.addTextChangedListener(new android.text.TextWatcher() {
      public void beforeTextChanged(CharSequence s,int start,int count,int after){}
      public void onTextChanged(CharSequence s,int start,int before,int count){banner.setVisibility(s.length()==0?View.GONE:View.VISIBLE);}
      public void afterTextChanged(android.text.Editable s){}
    });
  }
  TextView text(String value, int size, boolean bold) {
    TextView v = new TextView(this);
    v.setText(value);
    v.setTextSize(size);
    v.setTextColor(textColor());
    v.setTypeface(font, bold ? Typeface.BOLD : Typeface.NORMAL);
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.bottomMargin = dp(sectionBox != null ? 4 : 10);
    host().addView(v, p);
    return v;
  }
  Button button(String label, Runnable action) {
    Button b = new Button(this);
    b.setText(label);
    b.setAllCaps(false);
    b.setTextSize(15);
    b.setTypeface(font);
    b.setTextColor(textColor());
    MobileUi.button(b,dark);
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.topMargin = dp(4);
    p.bottomMargin = dp(5);
    host().addView(b, p);
    b.setOnClickListener(v -> {
      if (!busy)
        action.run();
    });
    return b;
  }
  void primary(Button b) {
    GradientDrawable shape = new GradientDrawable();
    shape.setColor(Color.rgb(235, 117, 23));
    shape.setCornerRadius(dp(9));
    b.setBackground(shape);
    b.setTextColor(Color.WHITE);
  }
  EditText field(String label, String value, int type) {
    text(label, 13, true);
    EditText e = new EditText(this);
    e.setContentDescription(label);
    e.setTextColor(textColor());
    e.setHintTextColor(muted());
    e.setTextSize(16);
    e.setInputType(type);
    e.setText(value);
    e.setPadding(dp(12), dp(10), dp(12), dp(10));
    GradientDrawable shape = new GradientDrawable();
    shape.setColor(dark ? Color.rgb(25, 39, 56) : Color.WHITE);
    shape.setCornerRadius(dp(8));
    shape.setStroke(dp(1), muted());
    e.setBackground(shape);
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.bottomMargin = dp(15);
    page.addView(e, p);
    return e;
  }
  EditText passwordField(String label, String value) {
    EditText input=field(label,value,InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
    input.setSaveEnabled(false);
    input.setPadding(dp(12),dp(10),dp(56),dp(10));
    int index=page.indexOfChild(input);
    ViewGroup.LayoutParams outer=input.getLayoutParams();
    page.removeView(input);
    android.widget.FrameLayout row=new android.widget.FrameLayout(this);
    row.addView(input,new android.widget.FrameLayout.LayoutParams(-1,-2));
    ImageButton toggle=new ImageButton(this);
    toggle.setImageResource(R.drawable.ic_eye);
    toggle.setColorFilter(textColor());
    toggle.setBackgroundColor(Color.TRANSPARENT);
    toggle.setContentDescription("Mostrar senha");
    toggle.setOnClickListener(v->{
      boolean visible=input.getTransformationMethod() instanceof android.text.method.PasswordTransformationMethod;
      int start=input.getSelectionStart(),end=input.getSelectionEnd();
      input.setTransformationMethod(visible?android.text.method.HideReturnsTransformationMethod.getInstance():android.text.method.PasswordTransformationMethod.getInstance());
      if(start>=0&&end>=0)input.setSelection(start,end);
      toggle.setImageResource(visible?R.drawable.ic_eye_off:R.drawable.ic_eye);
      toggle.setContentDescription(visible?"Ocultar senha":"Mostrar senha");
    });
    row.addView(toggle,new android.widget.FrameLayout.LayoutParams(dp(48),dp(48),Gravity.RIGHT|Gravity.CENTER_VERTICAL));
    page.addView(row,index,outer);
    return input;
  }
  Spinner choices(String label, String[] labels) {
    text(label, 13, true);
    Spinner s = new Spinner(this);
    ArrayAdapter<String> adapter =
        new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, labels) {
          @Override
          public View getDropDownView(int p, View old, android.view.ViewGroup parent) {
            TextView v = (TextView) super.getDropDownView(p, old, parent);
            v.setTextColor(textColor());
            v.setTypeface(font);
            v.setBackgroundColor(background());
            v.setPadding(dp(14), dp(14), dp(14), dp(14));
            return v;
          }
          @Override
          public View getView(int p, View old, android.view.ViewGroup parent) {
            TextView v = (TextView) super.getView(p, old, parent);
            v.setTextColor(textColor());
            v.setTextSize(16);
            v.setPadding(dp(4), dp(12), dp(4), dp(12));
            return v;
          }
        };
    adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
    s.setAdapter(adapter);
    page.addView(s, new LinearLayout.LayoutParams(-1, dp(52)));
    return s;
  }
  void run(Task task, Done done) {
    busy = true;
    showProgress("Aguarde…");
    network.execute(() -> {
      try {
        Object value = task.run();
        runOnUiThread(() -> {
          busy = false;
          hideProgress();
          if (isFinishing() || isDestroyed())
            return;
          banner.setText("");
          try {
            done.run(value);
          } catch (Exception e) {
            error(e);
          }
        });
      } catch (Exception e) {
        runOnUiThread(() -> {
          busy = false;
          hideProgress();
          if (!isFinishing() && !isDestroyed())
            error(e);
        });
      }
    });
  }
  void error(Exception e) {
    if (e instanceof Api.Failure && ((Api.Failure)e).status < 500) vault.put("server_online","true");
    if (OfflineSync.connectionError(e) || e instanceof java.net.SocketException) {
      vault.put("server_online","false"); updateSyncStatus(); return;
    }
    if (e instanceof Api.Failure && ((Api.Failure) e).status == 401) {
      draftHandler.removeCallbacksAndMessages(null);
      persistDraft = null;
      stopService(new Intent(this, DispatchService.class));
      vault.clearSession();
      login();
    }
    if (e instanceof java.net.SocketException || e instanceof java.net.SocketTimeoutException
        || e instanceof java.net.UnknownHostException || e instanceof javax.net.ssl.SSLException)
      vault.put("server_online","false");
    String message = e.getMessage();
    alert(message == null ? "Não foi possível concluir. Confira conexão e VPN." : message);
  }
  void alert(String message) {
    if (isFinishing() || isDestroyed()) return;
    hideProgress();
    banner.setText(message);
    if (errorDialog != null) errorDialog.dismiss();
    errorDialog = new AlertDialog.Builder(this).setTitle("Confira os dados")
        .setMessage(message).setPositiveButton("OK", null).create();
    errorDialog.show();
  }
  @SuppressWarnings("deprecation")
  void showProgress(String message) {
    if (isFinishing() || isDestroyed()) return;
    if (progressDialog == null) {
      progressDialog = new ProgressDialog(this);
      progressDialog.setIndeterminate(true);
      progressDialog.setCancelable(false);
    }
    progressDialog.setMessage(message);
    if (!progressDialog.isShowing()) progressDialog.show();
  }
  void hideProgress() { if (progressDialog != null) {progressDialog.dismiss();progressDialog=null;} }
  static String clientLabel(JSONObject client) {
    JSONObject data = client.optJSONObject("data");
    if (data == null) data = client;
    String code = client.optString("code").replaceAll("\\s+", " ").trim();
    String name = data.optString("name").replaceAll("\\s+", " ").trim();
    String address = data.optString("address").replaceAll("\\s+", " ").trim();
    return (code.isEmpty() ? "" : code + " · ") + name + "\n"
        + (address.isEmpty() ? "Endereço não informado" : address);
  }
  boolean can(String permission) {
    return MobileUi.can(user,permission);
  }
  void login() {
    screen("Entrar na agenda", ".Com Informática\nFaz parte da sua vida!");
    button("⚙  Servidor e chave de acesso", this::configuration);
    boolean savedUsername = !"false".equals(vault.get("remember_username"));
    EditText username = field("Usuário", savedUsername ? vault.get("username") : "", InputType.TYPE_CLASS_TEXT);
    EditText password = passwordField("Senha", "");
    password.setSaveEnabled(false);
    CheckBox remember = new CheckBox(this);
    remember.setText("Lembrar usuário neste celular");
    remember.setChecked(savedUsername);
    remember.setTextColor(textColor());
    page.addView(remember);
    primary(button("Entrar", () -> {
      if (vault.get("server").isEmpty() || vault.get("api_key").isEmpty()) {
        alert("Configure o servidor e a chave na engrenagem.");
        return;
      }
      JSONObject credentials = json("username", username.getText().toString().trim(), "password",
          password.getText().toString(), "api_key", vault.get("api_key"));
      final String loginName = credentials.optString("username");
      final boolean rememberName = remember.isChecked();
      run(() -> api.request("POST", "/api/mobile/login/", credentials), value -> {
        JSONObject data = (JSONObject) value;
        vault.clearSession();
        vault.put("token", data.getString("token"));
        vault.put("remember_username", String.valueOf(rememberName));
        vault.put("username", loginName);
        user = data.getJSONObject("user");
        vault.put("user", user.toString());
        vault.put("offline-revision","");vault.put("sync_error","");vault.put("sync_prompted","false");vault.put("sync_requested","false");vault.put("sync_waiting",String.valueOf(OfflineStore.get(this).pending()>0));vault.put("server_online","true");
        policy = data.getJSONObject("policy");
        password.setText("");
        showList(true);
        startDuty();
        if(getIntent().getStringExtra("notice_kind")==null)openHome();else handleNoticeIntent();
      });
    }));
    button(dark ? "☀  Tema claro" : "☾  Tema escuro", () -> {
      dark = !dark;
      vault.put("theme", dark ? "dark" : "light");
      recreate();
    });
  }
  void configuration() {
    screen("Conexão com a empresa",
        "A chave é definida em Configurações → Aplicativo Android no sistema web.");
    EditText code = field("Código de conexão", "", InputType.TYPE_CLASS_TEXT);
    code.setSingleLine(true);
    code.setTransformationMethod(android.text.method.PasswordTransformationMethod.getInstance());
    code.setSaveEnabled(false);
    EditText server = field("Endereço do servidor", vault.get("server"),
        InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
    server.setHint(vault.fleetLocal ? "http://127.0.0.1:8018 (túnel USB)" : "http://10.1.1.6:8019 ou https://agenda.empresa.com");
    EditText key = passwordField("Chave do aplicativo", vault.get("api_key"));
    key.setSaveEnabled(false);
    button("Importar código", () -> {
      try {
        JSONObject imported = ConnectionCode.decode(code.getText().toString());
        server.setText(imported.getString("server"));
        key.setText(imported.getString("key"));
        code.setText("");
        banner.setText("Código importado. Confira o endereço e salve a conexão.");
      } catch (Exception invalid) { error(invalid); }
    });
    text("HTTP somente em IP privado/VPN. Para DDNS na internet, configure HTTPS. A senha e a "
            + "chave não devem trafegar em Wi-Fi não confiável.",
        14, false);
    primary(button("Salvar conexão", () -> {
      try {
        String address = Api.normalize(server.getText().toString());
        String accessKey = key.getText().toString().trim();
        if (accessKey.length() < 32 || accessKey.length() > 1024)
          throw new IOException("A chave precisa ter entre 32 e 1024 caracteres.");
        if (address.equals(vault.get("server")) && accessKey.equals(vault.get("api_key"))) {
          if (vault.get("token").isEmpty()) login(); else openHome();
          return;
        }
        run(() -> {
          stopService(new Intent(this, DispatchService.class));
          vault.clearSession();
          vault.put("server", address);
          vault.put("api_key", accessKey);
          return null;
        }, ignored -> login());
      } catch (Exception e) {
        error(e);
      }
    }));
    button("Voltar", () -> { if (vault.get("token").isEmpty()) login(); else openHome(); });
  }
  void permissions() {
    ArrayList<String> permissions = new ArrayList<>();
    if (!Gps.allowed(this)) {
      permissions.add(Manifest.permission.ACCESS_FINE_LOCATION);
      permissions.add(Manifest.permission.ACCESS_COARSE_LOCATION);
    }
    if (Build.VERSION.SDK_INT >= 33
        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED)
      permissions.add(Manifest.permission.POST_NOTIFICATIONS);
    if (!permissions.isEmpty())
      requestPermissions(permissions.toArray(new String[0]), 21);
  }
  void startDuty() {
    permissions();
    Intent intent = new Intent(this, DispatchService.class);
    if (Build.VERSION.SDK_INT >= 26)
      startForegroundService(intent);
    else
      startService(intent);
    vault.put("onDuty", "true");
    showList(false);
  }
  @Override
  public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
    super.onRequestPermissionsResult(request, permissions, results);
    if (request == 21 && "true".equals(vault.get("onDuty"))) {
      Intent intent = new Intent(this, DispatchService.class);
      if (Build.VERSION.SDK_INT >= 26)
        startForegroundService(intent);
      else
        startService(intent);
    }
  }
  String dayKey(long timestamp) {
    SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
    format.setTimeZone(AgendaTime.zone());
    return format.format(new Date(timestamp));
  }
  long stamp(String value) {
    try {
      return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", Locale.US).parse(value.replaceFirst("\\.[0-9]+","").replace("Z","+0000").replaceFirst("([+-][0-9]{2}):([0-9]{2})$","$1$2")).getTime();
    } catch(Exception e) { return 0; }
  }
  String displayDay(String value) {
    String[] parts = value.split("-");
    return parts.length == 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : value;
  }
  private TextView agendaLabel(String value, int size, boolean bold) {
    TextView label = new TextView(this);
    label.setText(value);
    label.setTextSize(size);
    label.setTextColor(bold ? textColor() : muted());
    label.setTypeface(font, bold ? Typeface.BOLD : Typeface.NORMAL);
    label.setIncludeFontPadding(false);
    label.setMaxLines(1);
    label.setEllipsize(android.text.TextUtils.TruncateAt.END);
    return label;
  }
  private void agendaHeader(String title) {
    LinearLayout header = new LinearLayout(this);
    header.setGravity(Gravity.CENTER_VERTICAL);
    header.setMinimumHeight(dp(54));
    LinearLayout heading = new LinearLayout(this);
    heading.setOrientation(LinearLayout.VERTICAL);
    TextView name = agendaLabel(title, 20, true);
    name.setMaxLines(2);
    if (Build.VERSION.SDK_INT >= 28) name.setAccessibilityHeading(true);
    heading.addView(name);
    syncStatus = syncLabel();
    LinearLayout.LayoutParams caption = new LinearLayout.LayoutParams(-1,-2);
    caption.topMargin = dp(3);
    heading.addView(syncStatus, caption);
    LinearLayout.LayoutParams headingSize = new LinearLayout.LayoutParams(0,-2,1);
    headingSize.rightMargin = dp(4);
    header.addView(heading, headingSize);

    syncButton = new RefreshControl(this, dark, "Sincronizar agenda", "Atualizando agenda",
        () -> {
          if (busy || OfflineSync.running || checkingSelectedDay) return;
          if (syncIssue) { showSyncIssue(); return; }
          syncButton.setBusy(true);
          syncStatus.setText("Consultando…");
          refresh();
        });
    header.addView(syncButton, new LinearLayout.LayoutParams(dp(48),dp(48)));
    agendaShortcut(header, R.drawable.ic_settings, "Opções", this::options);
    page.addView(header);
  }
  private void agendaShortcut(LinearLayout row, int icon, String label, Runnable action) {
    ImageButton button = MobileUi.toolbarIcon(this, dark, icon, label, false,
        () -> { if (!busy) action.run(); });
    row.addView(button, new LinearLayout.LayoutParams(dp(48),dp(48)));
  }
  private Button agendaAction(String label, int icon, boolean primary, Runnable action) {
    Button button = new Button(this);
    MobileUi.button(button, dark);
    button.setText(label);
    button.setTextSize(13);
    button.setTypeface(font, Typeface.BOLD);
    button.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
    int color = primary ? MobileUi.blue(dark) : textColor();
    button.setTextColor(color);
    MobileUi.glyph(button, icon, color, 18, false);
    GradientDrawable shape = new GradientDrawable();
    shape.setCornerRadius(dp(10));
    shape.setColor(primary ? (dark ? 0xff203a5a : 0xffdeebff) : (dark ? 0xff1b2939 : 0xffeaf0f7));
    button.setBackground(MobileUi.ripple(dark, shape));
    button.setOnClickListener(v -> { if (!busy) action.run(); });
    return button;
  }
  void showList(boolean refresh) {
    if(listVisible&&dayBody!=null){loadSelectedDay(refresh);return;}
    screen("Meus atendimentos", "", true);
    listVisible = true;
    LinearLayout identity = new LinearLayout(this);
    identity.setGravity(Gravity.CENTER_VERTICAL);
    LinearLayout identityText = new LinearLayout(this);
    identityText.setOrientation(LinearLayout.VERTICAL);
    TextView account = agendaLabel(user.optString("name", vault.get("username")), 13, true);
    account.setMaxLines(2);
    identityText.addView(account);
    identityVehicle = agendaLabel("", 12, false);
    identityVehicle.setVisibility(View.GONE);
    identityText.addView(identityVehicle);
    LinearLayout shortcuts = new LinearLayout(this);
    shortcuts.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
    if(can("fleet_view")) {
      agendaShortcut(shortcuts, R.drawable.ic_car, "Abrir painel da frota",
          () -> startActivityForResult(new Intent(this,FleetActivity.class),61));
    }
    if(MobileUi.management(user)) {
      agendaShortcut(shortcuts, R.drawable.ic_management, "Abrir gerência",
          () -> startActivity(new Intent(this,ManagementActivity.class)));
    }
    agendaShortcut(shortcuts, R.drawable.ic_services, "Consultar serviços e valores",
        () -> startActivity(new Intent(this,PriceCatalogActivity.class)));
    if(can("mobile_view_clients")) {
      agendaShortcut(shortcuts, R.drawable.ic_contact, "Consultar clientes",
          () -> startActivity(new Intent(this,ManagementActivity.class).putExtra("clients_only",true)));
    }
    int textWidth = getResources().getConfiguration().screenWidthDp - 32 - 48 * shortcuts.getChildCount();
    if (textWidth < 84 * Math.max(1f, getResources().getConfiguration().fontScale)) {
      identity.setOrientation(LinearLayout.VERTICAL);
      identity.addView(identityText, new LinearLayout.LayoutParams(-1,-2));
      identity.addView(shortcuts, new LinearLayout.LayoutParams(-1,dp(48)));
    } else {
      identity.addView(identityText, new LinearLayout.LayoutParams(0,-2,1));
      identity.addView(shortcuts, new LinearLayout.LayoutParams(-2,dp(48)));
    }
    page.addView(identity);
    refreshIdentityVehicle();
    updateSyncStatus();
    if (!policy.optBoolean("available",true)) text("Operação indisponível pela administração.",14,true);
    LinearLayout actions=new LinearLayout(this);
    LinearLayout.LayoutParams actionsSize=new LinearLayout.LayoutParams(-1,-2);
    actionsSize.setMargins(0,dp(4),0,dp(4));
    if (can("create_appointments") && policy.optBoolean("available",true)) {
      Button create=agendaAction("Agendar", R.drawable.ic_calendar, true, this::newAppointment);
      create.setContentDescription("Agendar atendimento");
      actions.addView(create,new LinearLayout.LayoutParams(0,-1,1));
    }
    if (can("execute_appointments")||can("send_team_messages")||can("receive_dispatch_notices")) {
      Button notices=agendaAction("Avisos", R.drawable.ic_notice, false, this::myNotices);
      notices.setContentDescription("Meus avisos à administração");
      FrameLayout container=new FrameLayout(this);container.addView(notices,new FrameLayout.LayoutParams(-1,-1));
      messageBadge=new TextView(this);messageBadge.setTextColor(Color.WHITE);messageBadge.setTextSize(11);messageBadge.setTypeface(font,Typeface.BOLD);messageBadge.setGravity(Gravity.CENTER);messageBadge.setMinWidth(dp(20));messageBadge.setPadding(dp(4),0,dp(4),0);
      GradientDrawable badgeShape=new GradientDrawable();badgeShape.setColor(0xffdc3545);badgeShape.setCornerRadius(dp(12));messageBadge.setBackground(badgeShape);
      FrameLayout.LayoutParams badgeSize=new FrameLayout.LayoutParams(-2,dp(20),Gravity.TOP|Gravity.RIGHT);badgeSize.setMargins(0,dp(2),dp(5),0);container.addView(messageBadge,badgeSize);
      LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(0,-1,1);
      if (actions.getChildCount() > 0) size.leftMargin=dp(8);
      actions.addView(container,size);refreshMessageBadge();
    }
    if (actions.getChildCount() > 0) {
      actions.setMinimumHeight(dp(48));
      page.addView(actions, actionsSize);
    }
    vehicleRequestCards(object(vault.get("cache")).optJSONArray("vehicle_requests"));
    vehicleAuthorizationList = new LinearLayout(this);
    vehicleAuthorizationList.setOrientation(LinearLayout.VERTICAL);
    page.addView(vehicleAuthorizationList);
    vehicleAuthorizationRevision = "";
    refreshVehicleAuthorizations();
    dayNavigation=new DayNavigation(this,dark,font,true,"",()->changeListDay(-1), () -> {
      Calendar d=Calendar.getInstance(AgendaTime.zone());
      String[] parts = listDate.split("-");
      d.set(Integer.parseInt(parts[0]), Integer.parseInt(parts[1])-1, Integer.parseInt(parts[2]));
      new DatePickerDialog(this,(p,y,m,day)->{ listDate=String.format(Locale.US,"%04d-%02d-%02d",y,m+1,day); resetDay(); },d.get(Calendar.YEAR),d.get(Calendar.MONTH),d.get(Calendar.DAY_OF_MONTH)).show();
    },()->{listDate=dayKey(System.currentTimeMillis());resetDay();},()->changeListDay(1));
    dayNavigation.styleForAgenda(dark);
    dayDateButton=dayNavigation.date;dayTodayButton=dayNavigation.today;
    page.addView(dayNavigation);
    dayBody=new LinearLayout(this);dayBody.setOrientation(LinearLayout.VERTICAL);page.addView(dayBody);
    loadSelectedDay(refresh);
  }
  void loadSelectedDay(boolean refresh) {
    checkingSelectedDay = false;
    final int request=++dayRequest;final String requestedDay=listDate;
    dayNavigation.setDay(requestedDay,requestedDay.equals(dayKey(System.currentTimeMillis())));
    if (!requestedDay.equals(renderedDay) || dayBody.getChildCount() == 0) {
      dayBody.removeAllViews();page=dayBody;sectionBox=null;
      text("Carregando os registros já salvos…",14,false).setTextColor(muted());
    }
    final boolean localWindow=inCacheWindow();
    listLoader.execute(()->{
      if(request!=dayRequest)return;
      try {
        OfflineStore store=OfflineStore.get(this);
        long revision=store.viewRevision();
        JSONArray localJobs=store.jobs();JSONObject localRules=store.policy();
        JSONObject cache=object(vault.get("cache-"+requestedDay));
        if(cache.length()==0&&requestedDay.equals(dayKey(System.currentTimeMillis())))cache=object(vault.get("cache"));
        if(localWindow&&localRules.length()>0){cache.put("appointments",localJobs);cache.put("pending_appointments",localJobs);}
        if(localRules.length()>0)cache.put("policy",localRules);
        String reservations=localWindow?vault.get("reservations"):"";
        if(localWindow)cache.put("reservations",reservations.isEmpty()?new JSONArray():new JSONArray(reservations));
        final JSONObject ready=cache;
        runOnUiThread(()->{
          if(isFinishing()||isDestroyed()||!listVisible||dayBody==null||request!=dayRequest)return;
          renderedRevision=revision;
          renderedDay=requestedDay;
          if(ready.optJSONObject("policy")!=null)policy=ready.optJSONObject("policy");
          renderSelectedDay(ready);
          if(refresh){if(!localWindow)refreshLegacy();else if(localJobs.length()==0)OfflineSync.request(this);}
        });
      }catch(Exception failure){runOnUiThread(()->{if(listVisible&&dayBody!=null&&request==dayRequest){dayBody.removeAllViews();page=dayBody;text("Não foi possível ler este dia. Os dados locais foram preservados.",14,false);}});}
    });
  }
  void renderSelectedDay(JSONObject cache) {
    dayBody.removeAllViews();page=dayBody;sectionBox=null;
    JSONArray jobs = cache.optJSONArray("appointments");
    int shown=0;
    if(jobs!=null) for(int i=0;i<jobs.length();i++) {
      JSONObject job=jobs.optJSONObject(i);
      if(!job.optString("status").equals("completed") && !job.optString("status").equals("cancelled") && dayKey(stamp(job.optString("starts_at"))).equals(listDate)){jobButton(job);shown++;}
    }
    JSONArray pendingBookings = BookingOutbox.forDay(this, listDate);
    for (int i = 0; i < pendingBookings.length(); i++) {
      jobButton(pendingBookings.optJSONObject(i));
      shown++;
    }
    if(shown==0)text("Sem atendimentos abertos neste dia.",16,false);
    paintReservations(cache.optJSONArray("reservations"));
    Button historyButton = agendaAction(historyOpen ? "Ocultar concluídos e cancelados" : "Concluídos e cancelados",
        R.drawable.ic_clock, false, () -> {
      if(historyOpen){historyOpen=false;showList(false);return;}
      if(!inCacheWindow()){run(()->api.request("GET","/api/mobile/sync/?strict=1&history=1&history_limit=10&date="+listDate,null),v->{history=RecentHistory.newest(((JSONObject)v).getJSONArray("appointments"),"starts_at");historyOpen=true;showList(false);});return;}
      try{history=new JSONArray();JSONArray all=OfflineStore.get(this).jobs();for(int i=0;i<all.length();i++){JSONObject item=all.getJSONObject(i);if(dayKey(stamp(item.optString("starts_at"))).equals(listDate)&&(item.optString("status").equals("completed")||item.optString("status").equals("cancelled")))history.put(item);}history=RecentHistory.newest(history,"starts_at");historyOpen=true;showList(false);}catch(Exception e){error(e);}
    });
    LinearLayout.LayoutParams historySize = new LinearLayout.LayoutParams(-1,-2);
    historySize.topMargin = dp(6);
    dayBody.addView(historyButton, historySize);
    if(historyOpen){text("Até 10 encerrados mais recentes deste dia",12,false);if(history.length()==0)text("Sem atendimentos encerrados neste dia.",14,false);for(int i=0;i<history.length();i++)jobButton(history.optJSONObject(i));}
    JSONArray candidates=cache.optJSONArray("pending_appointments");
    if(candidates==null)candidates=jobs;
    final JSONArray pending=new JSONArray();
    if(candidates!=null)for(int i=0;i<candidates.length();i++) {
      JSONObject job=candidates.optJSONObject(i);
      String state=job.optString("status"),day=dayKey(stamp(job.optString("starts_at")));
      if(!state.equals("completed")&&!state.equals("cancelled")&&!day.equals(listDate)&&day.compareTo(dayKey(System.currentTimeMillis()))<0)pending.put(job);
    }
    if(pending.length()>0) {
      sectionTitle("FORA DO DIA SELECIONADO");
      button("Pendências de dias anteriores ("+pending.length()+") "+(pendingOpen?"▴":"▾"),()->{pendingOpen=!pendingOpen;showList(false);});
      if(pendingOpen)for(int i=0;i<pending.length();i++)jobButton(pending.optJSONObject(i));
    }
  }
  void resetDay(){
    selectedDayResult = "";
    selectedDayUnavailable = false;
    historyOpen=false;pendingOpen=false;history=new JSONArray();showList(true);
    updateSyncStatus();
  }
  int paintReservations(JSONArray rows) {
    if(rows==null)return 0;
    Calendar day = Calendar.getInstance(AgendaTime.zone());
    String[] parts = listDate.split("-");
    day.set(Integer.parseInt(parts[0]), Integer.parseInt(parts[1]) - 1, Integer.parseInt(parts[2]), 0, 0, 0);
    day.set(Calendar.MILLISECOND, 0);
    long from = day.getTimeInMillis();
    day.add(Calendar.DAY_OF_MONTH, 1);
    long until = day.getTimeInMillis();
    int count = 0;
    for (int i = 0; i < rows.length(); i++) {
      JSONObject row = rows.optJSONObject(i);
      if (row != null && SlotOccupancy.covers(stamp(row.optString("starts_at")), stamp(row.optString("ends_at")), from, until)) {
        reservationRow(row);
        count++;
      }
    }
    return count;
  }
  void reservationRow(JSONObject row) {
    LinearLayout card = new LinearLayout(this);
    card.setOrientation(LinearLayout.VERTICAL);
    card.setPadding(dp(10), dp(6), dp(10), dp(6));
    GradientDrawable shape = new GradientDrawable();
    shape.setColor(dark ? Color.rgb(23, 34, 48) : Color.rgb(244, 247, 252));
    shape.setStroke(dp(1), Color.rgb(195, 147, 57));
    shape.setCornerRadius(dp(4));
    card.setBackground(shape);
    LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(-1, -2);
    size.topMargin = dp(6);
    size.bottomMargin = dp(4);
    page.addView(card, size);
    LinearLayout previous = page;
    page = card;
    text(hour(row.optString("starts_at")) + " – " + hour(row.optString("ends_at")) + " · Reserva · horário não está livre", 13, true);
    if (!row.optString("note").isEmpty()) text(row.optString("note"), 13, false);
    text("Reservado por " + row.optString("creator_name"), 12, false);
    page = previous;
  }
  void changeListDay(int offset){
    Calendar day=Calendar.getInstance(AgendaTime.zone());
    String[] parts=listDate.split("-");day.set(Integer.parseInt(parts[0]),Integer.parseInt(parts[1])-1,Integer.parseInt(parts[2]),12,0,0);day.add(Calendar.DAY_OF_MONTH,offset);listDate=dayKey(day.getTimeInMillis());resetDay();
  }
  int hoursColor(String state) {
    return ClientUi.hoursColor(state,dark);
  }
  ImageButton hoursButton(JSONObject input) {
    return ClientUi.clock(this,input,dark,this::showBusinessHours);
  }
  LinearLayout clientTitle(String name,boolean enabled,JSONObject hours,int size) {
    return ClientUi.title(this,host(),name,enabled,hours,size,dark,font,this::showBusinessHours);
  }
  void showBusinessHours(JSONObject hours) {
    if(businessHoursDialog!=null)businessHoursDialog.dismiss();
    businessHoursDialog=ClientUi.hoursDialog(this,hours,dark,font);
    businessHoursDialog.setOnDismissListener(v -> businessHoursDialog=null);
  }
  void jobButton(JSONObject job) {
    LinearLayout parent=page;
    LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);
    LinearLayout.LayoutParams cardSize=new LinearLayout.LayoutParams(-1,-2);
    cardSize.topMargin=dp(6);
    cardSize.bottomMargin=dp(4);
    parent.addView(card,cardSize);page=card;
    String state=job.optString("status");
    boolean late=state.equals("scheduled")&&stamp(job.optString("starts_at"))<System.currentTimeMillis();
    boolean pending=false;JSONArray charges=job.optJSONArray("charges");
    if(charges!=null)for(int i=0;i<charges.length();i++)if(!charges.optJSONObject(i).optBoolean("collected"))pending=true;
    boolean offlineBooking = job.optBoolean("pending_booking");
    String day = displayDay(dayKey(stamp(job.optString("starts_at"))));
    String hours = hour(job.optString("starts_at")) + " – " + hour(job.optString("ends_at"));
    String name = job.optString("client_name");
    String address = job.optString("client_address");
    if (address.isEmpty()) address = "Endereço não informado";
    String bookingState = offlineBooking
        ? ("conflict".equals(job.optString("offline_booking_state"))
            ? " · Conflito ao sincronizar"
            : " · Aguardando envio")
        : "";
    String label = day + "\n" + hours + "\n" + name + "\n" + address + "\n"
        + status(state) + (late ? " · Atrasado" : "") + (pending ? " · Cobrança pendente" : "")
        + bookingState;
    MobileUi.Status visual=MobileUi.job(job,dark,System.currentTimeMillis());
    card.setBackground(MobileUi.statusSurface(this,dark,visual));
    card.setPadding(dp(14),dp(10),dp(10),dp(10));
    card.setOnClickListener(v -> {
      if (busy) return;
      if (offlineBooking) {
        pendingBookingDetail(job);
        return;
      }
      openJob(job.optInt("id"));
    });
    card.setFocusable(true);
    card.setContentDescription((offlineBooking ? "Agendamento pendente\n" : "Abrir atendimento #" + AppointmentIdentity.of(job) + "\n") + label);
    TextView time = agendaLabel(
        (day.equals(displayDay(listDate)) ? "" : day + " · ") + hours + " · #" + AppointmentIdentity.of(job),
        13, true);
    time.setMaxLines(2);
    time.setTextColor(MobileUi.blue(dark));
    card.addView(time);
    LinearLayout contact = new LinearLayout(this);
    contact.setGravity(Gravity.CENTER_VERTICAL);
    LinearLayout customer = new LinearLayout(this);
    customer.setOrientation(LinearLayout.VERTICAL);
    TextView customerName = agendaLabel(name, 16, true);
    customerName.setMaxLines(3);
    customer.addView(customerName);
    TextView customerAddress = agendaLabel(address, 13, false);
    customerAddress.setMaxLines(2);
    LinearLayout.LayoutParams addressSize = new LinearLayout.LayoutParams(-1,-2);
    addressSize.topMargin = dp(3);
    customer.addView(customerAddress, addressSize);
    contact.addView(customer, new LinearLayout.LayoutParams(0,-2,1));
    if (job.optBoolean("client_business_hours_enabled")) {
      contact.addView(hoursButton(BusinessHours.forClient(job,"client_")),
          new LinearLayout.LayoutParams(dp(48),dp(48)));
    }
    LinearLayout.LayoutParams contactSize = new LinearLayout.LayoutParams(-1,-2);
    contactSize.setMargins(0,dp(6),0,dp(7));
    card.addView(contact, contactSize);
    TextView chip=text("",12,true);MobileUi.badge(chip,visual);
    chip.setLayoutParams(new LinearLayout.LayoutParams(-2,-2));
    if(pending)text("Cobrança pendente",12,true).setTextColor(muted());
    if(job.optInt("pending_attachment_count")>0)text(job.optInt("pending_attachment_count")+" foto(s) aguardando envio",12,false).setTextColor(Color.rgb(233,158,64));
    if(HeldCompletion.pending(this)==job.optInt("id"))text("Conclusão aguardando localização",12,false).setTextColor(Color.rgb(233,158,64));
    page=parent;
  }
  void showAttachments(JSONObject job) {showAttachments(job,"execution");}
  void showAttachments(JSONObject job,String filter) {
    run(() -> {
      JSONArray items=OfflineStore.get(this).localPhotos(job.optInt("id"));
      if("true".equals(vault.get("server_online"))){try{JSONArray remote=(JSONArray)api.request("GET","/api/appointments/"+job.optInt("id")+"/attachments/",null);for(int i=0;i<remote.length();i++)items.put(remote.getJSONObject(i));}catch(IOException e){if(items.length()==0)throw e;}}
      JSONArray filtered=new JSONArray();String[] order={"reference","before","during","after","document"};
      for(String category:order)for(int i=0;i<items.length();i++){JSONObject item=items.getJSONObject(i);String kind=item.optString("category");boolean reference=kind.equals("reference")||kind.equals("document");if(category.equals(kind)&&(filter.equals("reference")?reference:!reference))filtered.put(item);}
      return filtered;
    }, value -> {
      JSONArray items = (JSONArray) value;
      if (items.length() == 0) { alert("Nenhuma foto disponível neste celular. Anexos já enviados precisam de conexão para abrir."); return; }
      String[] labels = new String[items.length()];
      for (int i=0; i<items.length(); i++) {
        JSONObject item = items.getJSONObject(i);
        String category = item.optString("category");
        labels[i] = "📎  " + item.optString("name") + "\n" + (category.equals("before") ? "Antes" : category.equals("after") ? "Depois" : category.equals("during")?"Durante":"Agendamento / referência");
      }
      ChoiceDialog.show(this, dark, filter.equals("reference") ? "Fotos anexadas ao agendamento" : "Fotos da execução", null, labels, (dialog, index) -> previewAttachment(items.optJSONObject(index)), "Fechar", null);
    });
  }
  void previewAttachment(JSONObject item) {
    if (!item.optString("content_type").startsWith("image/")) {
      alert("Documento: " + item.optString("name") + "\nA visualização de documentos PDF está disponível na agenda web.");
      return;
    }
    run(() -> {
      byte[] bytes=item.has("local_id")?OfflineStore.get(this).photoBytes(item.getString("local_id")):api.downloadPhoto(item.optInt("id"));
      return PhotoPreparation.decode(bytes,1600);
    }, value -> {
      showPhoto(item, (Bitmap)value);
    });
  }

  Dialog showPhoto(JSONObject item, Bitmap bitmap) {
    if(photoDialog!=null)photoDialog.dismiss();
    Dialog dialog=new Dialog(this,dark?R.style.AppThemeDark:R.style.AppTheme);
    dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
    LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);box.setBackgroundColor(background());
    box.setOnApplyWindowInsetsListener((v,insets)->{
      v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
      return insets;
    });
    TextView title=new TextView(this);title.setText(item.optString("name"));title.setTextColor(textColor());title.setTypeface(font);title.setTextSize(16);title.setMaxLines(2);title.setPadding(dp(16),dp(8),dp(16),dp(4));box.addView(title);
    TextView hint=new TextView(this);hint.setText("Use dois dedos para ampliar · toque duplo para ajustar");hint.setTextColor(muted());hint.setTypeface(font);hint.setTextSize(12);hint.setPadding(dp(16),0,dp(16),dp(4));box.addView(hint);
    ZoomImageView image=new ZoomImageView(this);image.setImageBitmap(bitmap);image.setContentDescription("Imagem ampliável: "+item.optString("name"));
    box.addView(image,new LinearLayout.LayoutParams(-1,0,1));
    LinearLayout actions=new LinearLayout(this);box.addView(actions);
    for(String label:new String[]{"Fechar","Girar","Descrição","Remover"}) {
      if(label.equals("Descrição")&&(!item.optBoolean("can_edit")||user.optBoolean("read_only")))continue;
      if(label.equals("Remover")&&(!item.optBoolean("can_remove")||user.optBoolean("read_only")||item.has("local_id")&&(!(can("manage_own_attachments")||can("remove_attachments"))||selected.optString("status").equals("completed")||selected.optString("status").equals("cancelled"))))continue;
      Button action=new Button(this);action.setText(label);action.setAllCaps(false);action.setTextColor(textColor());action.setTypeface(font);action.setTextSize(14);action.setMinHeight(dp(48));action.setPadding(dp(4),0,dp(4),0);actions.addView(action,new LinearLayout.LayoutParams(0,-2,1));
      action.setOnClickListener(v->{if(label.equals("Girar")){image.rotateClockwise();return;}dialog.dismiss();if(label.equals("Descrição"))editPhotoDescription(item);else if(label.equals("Remover"))removePhoto(item);});
    }
    dialog.setContentView(box);dialog.setOnDismissListener(d->{photoDialog=null;image.setImageDrawable(null);bitmap.recycle();});
    photoDialog=dialog;dialog.show();dialog.getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,WindowManager.LayoutParams.FLAG_FULLSCREEN);dialog.getWindow().setLayout(-1,-1);
    box.requestApplyInsets();
    return dialog;
  }

  EditText dialogInput(String value, String hint, int limit) {
    EditText input = new EditText(this);
    input.setText(value);
    input.setHint(hint);
    input.setTextSize(16);
    input.setTextColor(textColor());
    input.setHintTextColor(muted());
    input.setTypeface(font);
    input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
    input.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(limit)});
    input.setPadding(dp(20),dp(12),dp(20),dp(12));
    return input;
  }
  void editPhotoDescription(JSONObject item) {
    EditText input = dialogInput(item.optString("description"), "Descrição (opcional)", 500);
    new AlertDialog.Builder(this).setTitle("Descrição da foto").setView(input)
      .setNegativeButton("Cancelar",null).setPositiveButton("Salvar",(d,w) -> run(
        () -> api.request("PATCH",item.optString("url"),json("version",item.optInt("version"),"description",input.getText().toString())),
        value -> { alert("Descrição atualizada."); })).show();
  }
  void removePhoto(JSONObject item) {
    if(item.has("local_id")){
      new AlertDialog.Builder(this).setTitle("Retirar esta foto?").setMessage("Ela deixará de contar no atendimento. Tire outra se precisar substituir a evidência.")
        .setNegativeButton("Cancelar",null).setPositiveButton("Retirar",(d,w)->run(()->OfflineStore.get(this).withdrawPhoto(selected,item),value->{selected=(JSONObject)value;OfflineSync.request(this);photoHub(selected,photoHubFromFinish);})).show();
      return;
    }
    new AlertDialog.Builder(this).setTitle("Remover foto?")
      .setMessage(item.optString("name") + "\nVocê poderá enviar outra foto. A remoção fica registrada no histórico e esta foto não conta mais para finalizar o atendimento.")
      .setNegativeButton("Cancelar",null).setPositiveButton("Remover",(d,w) -> run(
        () -> api.request("DELETE",item.optString("url"),json("version",item.optInt("version"))),
        value -> openJob(selected.optInt("id")))).show();
  }

  void options() {
    ChoiceDialog.show(this, dark, "Opções", "Versão instalada " + AppUpdates.installedName(this), new String[]{"Alterar minha foto","Verificar atualização","Trocar tema","Permissões e bateria","Sair da conta"},(d,index)->{
      if(index==0)startActivityForResult(new Intent(this,ProfilePhotoActivity.class),73);
      if(index==1)checkUpdate();
      if(index==2){dark=!dark;vault.put("theme",dark?"dark":"light");recreate();}
      if(index==3)startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));
      if(index==4)new AlertDialog.Builder(this).setMessage("Encerrar a sessão?").setNegativeButton("Voltar",null).setPositiveButton("Sair",(dialog,w)->run(()->api.request("POST","/api/mobile/logout/",json()),v->{stopService(new Intent(this,DispatchService.class));vault.clearSession();login();})).show();
    }, "Fechar", null);
  }
  void refresh() {
    if(!inCacheWindow()){refreshLegacy();return;}
    retrySync();
  }
  private void retrySync() {
    listLoader.execute(() -> {
      try { OfflineSync.retry(this); }
      catch (Exception failure) {
        runOnUiThread(() -> {
          if (!isDestroyed() && !isFinishing()) {
            updateSyncStatus();
            error(failure);
          }
        });
      }
    });
  }
  void refreshMessageBadge(){
    if(messageBadge==null||vault==null)return;int count=TeamMessages.unreadCount(vault);
    messageBadge.setText(count>99?"99+":String.valueOf(count));messageBadge.setContentDescription(count+" avisos não lidos");messageBadge.setVisibility(count>0?View.VISIBLE:View.GONE);
  }
  void refreshIdentityVehicle(){
    if (identityVehicle == null || loadingIdentityVehicle) return;
    TextView target = identityVehicle;
    if (!can("fleet_view")) { target.setVisibility(View.GONE); return; }
    loadingIdentityVehicle = true;
    listLoader.execute(() -> {
      JSONObject own = null;
      try {
        JSONObject cached = object(vault.get(FleetActivity.cacheKey(vault)));
        own = FleetOffline.projected(this, cached).optJSONObject("own");
      } catch (Exception ignored) {}
      final JSONObject vehicle = own;
      runOnUiThread(() -> {
        loadingIdentityVehicle = false;
        if (isDestroyed() || isFinishing()) return;
        if (identityVehicle != target) { refreshIdentityVehicle(); return; }
        target.setVisibility(vehicle == null ? View.GONE : View.VISIBLE);
        if (vehicle == null) return;
        String label = vehicle.optString("vehicle_name", "Veículo atual");
        String plate = vehicle.optString("plate");
        String caption = label + (plate.isEmpty() ? "" : " · " + plate)
            + (vehicle.optBoolean("provisional") ? " · offline" : "");
        if (!caption.contentEquals(target.getText())) target.setText(caption);
        target.setContentDescription("Veículo atual: " + caption);
      });
    });
  }

  private TextView syncLabel() {
    TextView label = agendaLabel("", 12, false);
    label.setOnClickListener(v -> showSyncIssue());
    label.setClickable(false);
    return label;
  }
  private void showSyncIssue() {
    String workError = vault.get("sync_error");
    String issue = workError.isEmpty() ? vault.get("media_error") : workError;
    if (issue.isEmpty()) { updateSyncStatus(); return; }
    AlertDialog.Builder notice = new AlertDialog.Builder(this).setTitle("Registro pendente")
        .setMessage(issue + "\n\nSe a pendência continuar, abra o sino de notificações na Agenda web e selecione o atendimento.")
        .setPositiveButton("Tentar novamente", (dialog, which) -> retrySync())
        .setNegativeButton("Fechar", null);
    if (!workError.isEmpty()) notice.setNeutralButton("Conferir diferenças", (dialog, which) -> reviewPending());
    notice.show();
  }

  void updateSyncStatus(){
    if (syncStatus == null || isFinishing() || isDestroyed()) return;
    if (statusLoading) { statusDirty = true; return; }
    statusLoading = true;
    final TextView target = syncStatus;
    final boolean agenda = listVisible;
    listLoader.execute(() -> {
      String message = "Verifique o armazenamento";
      boolean issue = false;
      boolean offline = false;
      boolean attention = true;
      boolean active = OfflineSync.running || checkingSelectedDay;
      try {
        int pending = OfflineStore.get(this).pending();
        boolean online = "true".equals(vault.get("server_online"));
        issue = !vault.get("sync_error").isEmpty() || !vault.get("media_error").isEmpty();
        offline = !online;
        attention = offline || issue || pending > 0;
        long last = stampMillis(vault.get("sync_last_success"));
        if (agenda && checkingSelectedDay) message = "Consultando dia…";
        else if (OfflineSync.running && !OfflineSync.phase.isEmpty()) message = OfflineSync.phase;
        else if (!online) message = pending > 0 ? "Sem conexão · " + pending + " na fila" : "Sem conexão";
        else if (issue) message = "Revisar sincronização";
        else if (OfflineSync.uploadingPhotos()) message = "Enviando fotos…";
        else if (pending > 0) message = pending + " na fila";
        else if (agenda && !selectedDayResult.isEmpty()) message = selectedDayResult;
        else message = last > 0 ? "Atualizada às " + syncTime(last) : "Servidor conectado";
      } catch (Exception ignored) {}
      final String shown = message;
      final boolean canReview = issue;
      final boolean showDetail = attention;
      final boolean warning = offline || issue || agenda && selectedDayUnavailable;
      runOnUiThread(() -> {
        statusLoading = false;
        if (!isFinishing() && !isDestroyed() && syncStatus == target) {
          target.setClickable(canReview && !listVisible);
          target.setMinHeight(canReview && !listVisible ? dp(48) : 0);
          target.setVisibility(listVisible || showDetail ? View.VISIBLE : View.GONE);
          target.setTextColor(warning ? (dark ? 0xfff3bd80 : 0xff805019) : active ? MobileUi.blue(dark) : muted());
          if (!shown.contentEquals(target.getText())) target.setText(shown);
          if (syncButton != null) {
            syncIssue = canReview;
            syncButton.setWarning(canReview);
            syncButton.setBusy(OfflineSync.running || checkingSelectedDay);
          }
        }
        if (statusDirty) { statusDirty = false; updateSyncStatus(); }
      });
    });
  }
  private String syncTime(long timestamp) {
    return new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date(timestamp));
  }

  private long stampMillis(String value) {
    try { return Long.parseLong(value); }
    catch (NumberFormatException invalid) { return 0; }
  }
  boolean inCacheWindow(){String first=dayKey(System.currentTimeMillis()-86400000L),last=dayKey(System.currentTimeMillis()+86400000L);return listDate.compareTo(first)>=0&&listDate.compareTo(last)<=0;}
  void maybeAskSync(){
    // Connectivity recovery is automatic; navigation never asks permission to synchronize.
  }
  void askSync(){
    OfflineSync.request(this);
  }
  void reviewPending(){
    if(OfflineSync.running)return;
    run(() -> {
      OfflineStore store = OfflineStore.get(this);
      JSONObject conflicts = object(vault.get("sync_blocked"));
      Set<String> blocked = new HashSet<>();
      for (Iterator<String> keys = conflicts.keys(); keys.hasNext();) {
        String key = keys.next();
        blocked.add(OfflineSync.blockedOperation(key, conflicts.optString(key)));
      }
      for (String id : store.batch()) {
        if (!blocked.contains(id)) continue;
        JSONObject op = store.operation(id, false);
        if (op == null) continue;
        JSONObject current = (JSONObject) api.request("POST", "/api/mobile/offline-review/", op);
        return json("operation", op, "current", current);
      }
      throw new IOException("Esta pendência não está mais na fila. Toque em Tentar novamente para atualizar o aviso.");
    }, value -> {
      JSONObject data=(JSONObject)value,op=data.getJSONObject("operation"),current=data.getJSONObject("current");
      new AlertDialog.Builder(this).setTitle("Conferir alteração do atendimento #"+AppointmentIdentity.of(current))
        .setMessage(current.optString("client")+"\n\nSolicitação do cliente atual no servidor:\n"+current.optString("description")+"\n\nAs etapas, fotos e horários guardados no celular serão mantidos. Confirme somente se esta solicitação corresponde ao serviço realizado.")
        .setNegativeButton("Manter pendente",null).setPositiveButton("Confirmar e sincronizar",(d,w)->run(()->{JSONObject confirm=new JSONObject(op.toString()).put("confirm",true);JSONObject answer=(JSONObject)api.request("POST","/api/mobile/offline-review/",confirm);OfflineStore.get(this).rebase(op.getInt("appointment"),answer.getString("ticket"));OfflineSync.retry(this);return null;},result->updateSyncStatus())).show();
    });
  }
  void refreshLegacy() {
    final String requestedDay = listDate;
    final String token = vault.get("token"); final int request = ++dayRequest;
    checkingSelectedDay = true;
    selectedDayUnavailable = false;
    selectedDayResult = "";
    updateSyncStatus();
    dayLoader.execute(() -> {
      if (request != dayRequest || !token.equals(vault.get("token"))) return;
      try {
        JSONObject data = (JSONObject)api.request("GET", "/api/mobile/sync/?strict=1&date=" + requestedDay, null);
        if (!token.equals(vault.get("token"))) return;
        vault.put("cache-"+requestedDay,data.toString());
        runOnUiThread(() -> {
          if(isFinishing()||isDestroyed()||request!=dayRequest||!requestedDay.equals(listDate)||!listVisible)return;
          checkingSelectedDay = false;
          selectedDayResult = "Dia atualizado às " + syncTime(System.currentTimeMillis());
          updateSyncStatus();
          showList(false);
        });
      } catch(Exception error) {runOnUiThread(() -> {
        if(!isFinishing()&&!isDestroyed()&&request==dayRequest&&requestedDay.equals(listDate)&&listVisible) {
          checkingSelectedDay = false;
          selectedDayUnavailable = true;
          selectedDayResult = "Dia indisponível offline";
          updateSyncStatus();
        }
      });}
    });
  }
  void checkUpdate() {
    if(getPackageName().endsWith(".fleetlocal")){alert("Versão de testes local: atualizações de produção não são instaladas neste aplicativo.");return;}
    run(() -> api.request("GET", "/api/mobile/app-version/", null), value -> {
      JSONObject info = (JSONObject) value;
      vault.put("release", info.toString());
      if (!info.optBoolean("available")
          || info.optInt("version_code") <= AppUpdates.installed(this)) {
        banner.setText("O aplicativo já está na versão mais recente publicada.");
        return;
      }
      new AlertDialog.Builder(this)
          .setTitle("Atualizar para " + info.optString("version_name"))
          .setMessage("O APK será baixado do servidor e sua assinatura será verificada. O Android "
              + "pedirá confirmação para instalar, mantendo seus dados.")
          .setPositiveButton("Atualizar agora",
              (d, w)
                  -> run(
                      () -> AppUpdates.download(this, api, info), file -> AppUpdates.install(this)))
          .setNegativeButton("Depois", null)
          .show();
    });
  }
  String date(String value) {
    try {
      String normalized = value.replaceFirst("\\.[0-9]+", "")
                              .replace("Z", "+0000")
                              .replaceFirst("([+-][0-9]{2}):([0-9]{2})$", "$1$2");
      SimpleDateFormat in = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", Locale.US);
      Date d = in.parse(normalized);
      SimpleDateFormat out = new SimpleDateFormat("dd/MM · HH:mm", new Locale("pt", "BR"));
      out.setTimeZone(AgendaTime.zone());
      return out.format(d);
    } catch (Exception e) {
      return value;
    }
  }
  String hour(String value) {
    String d = date(value);
    return d.contains("·") ? d.split("·")[1].trim() : d;
  }
  static String status(String s) {
    switch (s) {
      case "scheduled":
        return "Agendado";
      case "execution_solo": return "Execução individual definida";
      case "execution_joint": return "Execução em conjunto definida";
      case "participation_end": return "Participação encerrada";
      case "joint_reconciled": return "Sincronização conjunta conciliada";
      case "joint_draft": return "Preenchimento compartilhado atualizado";
      case "rescheduled":
        return "Reagendado";
      case "updated":
        return "Alterado";
      case "charge":
        return "Cobrança";
      case "service_changed":
        return "Tipo de serviço alterado";
      case "corrected": return "Ordem de Serviço corrigida";
      case "start_reverted": return "Início desfeito";
      case "traveling":
        return "Em deslocamento";
      case "working":
        return "Em atendimento";
      case "paused":
        return "Pausado";
      case "completed":
        return "Concluído";
      case "cancelled":
        return "Cancelado";
      case "vehicle_release":
        return "Entrega de veículo";
      case "vehicle":
        return "Veículo selecionado";
      default:
        return s;
    }
  }
  void openJob(int id) {
    if (openingJob) return;
    openingJob = true;
    int screen = instructionRequest;
    listLoader.execute(() -> {
      try {
        JSONObject local = OfflineStore.get(this).resolvedJob(id);
        runOnUiThread(() -> {
          openingJob = false;
          if (screen != instructionRequest || isDestroyed() || isFinishing()) return;
          if (local != null) { detail(local); refreshInstructions(); }
          else run(() -> OfflineStore.get(this).saveRemote(
              (JSONObject) api.request("GET", "/api/appointments/" + id + "/", null)),
              value -> { if (screen == instructionRequest) detail((JSONObject)value); });
        });
      } catch (Exception failure) {
        runOnUiThread(() -> {
          openingJob = false;
          if (screen == instructionRequest && !isDestroyed() && !isFinishing()) error(failure);
        });
      }
    });
  }
  void detail(JSONObject job) {
    selected = job;
    screen("Atendimento #" + AppointmentIdentity.of(job), status(job.optString("status")));
    detailVisible = true;
    if(job.optBoolean("pending_sync"))text("Guardado neste celular · aguardando confirmação do servidor",13,true).setTextColor(Color.rgb(233,158,64));
    if(job.optBoolean("solo_pending"))text("Execução individual offline · O.S. independente será confirmada ao sincronizar",13,true).setTextColor(Color.rgb(233,158,64));
    if(HeldCompletion.pending(this)==job.optInt("id"))text("Conclusão aguardando localização do celular",13,true).setTextColor(Color.rgb(233,158,64));
    if(job.optInt("pending_attachment_count")>0)text("Dados sincronizados · "+job.optInt("pending_attachment_count")+" foto(s) aguardando envio em segundo plano",13,false).setTextColor(Color.rgb(233,158,64));
    syncStatus = syncLabel();
    syncStatus.setMaxLines(2);
    syncStatus.setGravity(Gravity.CENTER_VERTICAL);
    syncStatus.setVisibility(View.GONE);
    host().addView(syncStatus);
    updateSyncStatus();
    button("‹  Meus atendimentos", () -> showList(true));
    openSection("AGENDA");
    TextView appointmentTime = text(date(job.optString("starts_at")) + " – " + hour(job.optString("ends_at")), 18, true);
    appointmentTime.setTextColor(dark ? Color.rgb(255,183,104) : Color.rgb(151,73,5));
    String state = job.optString("status");
    boolean closed = state.equals("completed") || state.equals("cancelled");
    openSection("EXECUÇÃO");
    text("Técnico: " + job.optString("technician_name"),14,false);
    text("Veículo: " + (job.isNull("vehicle") ? "Sem veículo" : job.optString("vehicle_name")), 14, false);
    if(!job.optString("vehicle_notes").trim().isEmpty())text(job.optString("vehicle_notes"),13,true).setTextColor(dark?Color.rgb(255,183,104):Color.rgb(151,73,5));
    if (can("execute_appointments") && !job.isNull("vehicle") && !state.equals("completed") && !state.equals("cancelled"))
      button("Liberar / entregar veículo", () -> releaseVehicle(job));
    if (state.equals("scheduled") && (can("edit_appointments") || can("reschedule_appointments")))
      button("Alterar atendimento", this::editAppointment);
    if((!closed&&!state.equals("scheduled")&&can("edit_appointments")) || (state.equals("completed")&&can("edit_completed_appointments")))
      button(closed?"Corrigir atendimento concluído":"Editar instruções do atendimento",()->correctAppointment(false));
    if(!closed&&!state.equals("scheduled")&&can("undo_start"))button("Desfazer início",()->correctAppointment(true));
    if (!closed && can("cancel_appointments"))
      button("Cancelar atendimento", () -> {
        if(!onlineEditReady(job))return;
        EditText reason = new EditText(this);
        reason.setHint("Motivo do cancelamento (mínimo 5 caracteres)");
        new AlertDialog.Builder(this)
            .setTitle("Cancelar atendimento")
            .setView(reason)
            .setNegativeButton("Voltar", null)
            .setPositiveButton("Confirmar",
                (d, w)
                    -> run(
                        ()
                            -> api.request("DELETE", "/api/appointments/" + job.optInt("id") + "/",
                                json("version", job.optInt("version"), "reason",
                                    reason.getText().toString())),
                        v -> showList(true)))
            .show();
      });
    if (!closed && can("execute_appointments") && (canExecute(job) || (state.equals("scheduled") && assigned(job) && job.optJSONArray("partner_ids") != null && job.optJSONArray("partner_ids").length()>0))) {
      button("Enviar aviso à administração", () -> sendNoticeForm(job));
      if(job.optString("execution_mode").equals("joint"))text("Em conjunto · a equipe compartilha fotos e uma única conclusão",14,true);
      if(job.optString("execution_mode").equals("solo"))text("Individual · assinatura e conclusão independentes",14,true);
      if (state.equals("scheduled")) {
        primary(button("Iniciar deslocamento", () -> beginExecution("traveling")));
        button("Iniciar atendimento sem deslocamento", () -> beginExecution("working"));
      }
      if (state.equals("traveling"))
        primary(button("Cheguei · iniciar atendimento", () -> transition("working", json())));
      if (state.equals("working")) text("Atendimento iniciado",15,true);
      if (state.equals("paused"))
        primary(button("Retomar " + status(job.optString("paused_from")),
            () -> transition(job.optString("paused_from"), json())));
      if (state.equals("traveling") || state.equals("working"))
        button("Pausar atendimento", () -> transition("paused", json()));
    }
    Button photos=button("Fotos do atendimento",()->photoHub(job,false));MobileUi.glyph(photos,android.R.drawable.ic_menu_gallery,MobileUi.blue(dark),20,false);
    openSection("CLIENTE E LOCAL");
    clientTitle(job.optString("client_name"),job.optBoolean("client_business_hours_enabled"),BusinessHours.forClient(job,"client_"),19);
    text("Código: " + job.optString("client_code", "—"), 12, false).setTextColor(muted());
    contactDetails(job);
    requestedWork(job);
    openSection("SERVIÇO");
    text(job.optString("service_name"), 16, true);
    text("R$ " + job.optString("price") + (job.optJSONObject("billing") != null && job.optJSONObject("billing").optBoolean("estimated") ? " · Valor previsto" : ""), 15, true)
      .setTextColor(dark ? Color.rgb(114,214,182) : Color.rgb(20,112,84));
    if(state.equals("completed")){
      if(job.optBoolean("pending_sync")||job.optInt("pending_attachment_count")>0)text("Ordem de Serviço completa disponível após envio dos registros e fotos",13,false).setTextColor(muted());
      else button("Compartilhar ordem de serviço do cliente",()->shareReport(job));
    }
    if (!closed && can("change_service") && (job.optInt("technician") == user.optInt("id") || can("edit_appointments")))
      button("Alterar tipo de serviço", () -> changeService(job));
    if(!closed&&OfflineStore.canAddPhoto(job)&&canExecute(job)) {
      openSection("REGISTRO DO ATENDIMENTO");

      primary(button("Finalizar atendimento",this::finishForm));
      if(job.optString("execution_mode").equals("joint")&&!participationEnded(job)&&!lastActive(job))button("Encerrar minha participação",()->leaveJoint(job));
    }
    if(participationEnded(job))text(allDeparted(job)?"Todas as participações foram encerradas. Conclua o registro da equipe para finalizar a O.S.":"Sua participação foi encerrada. Os demais integrantes continuam o atendimento.",14,true);
    if (closed) {
      openSection("SERVIÇO REALIZADO");
      text(job.optString("resolution"), 16, false);
    }
    openSection("VALORES E COBRANÇAS");
    showCharges(job);
    JSONArray events = job.optJSONArray("events");
    if (events != null) {
      openSection("HISTÓRICO");
      for (int i = 0; i < events.length(); i++) {
        JSONObject e = events.optJSONObject(i);
        text(historyLine(job, e), 13, false).setTextColor(muted());
      }
    }
    sectionBox = null;
  }
  static String historyText(String when, String action, String who, String note) {
    String line = when + " · " + action;
    if (who != null && !who.trim().isEmpty()) line += " · " + who.trim();
    if (note != null && !note.trim().isEmpty()) line += "\n" + note.trim();
    return line;
  }
  String historyLine(JSONObject job, JSONObject event) {
    String kind = event.optString("kind");
    String who = event.optString("actor_name").trim();
    if (who.isEmpty() && "scheduled".equals(kind)) who = job.optString("creator_name").trim();
    return historyText(date(event.optString("at")), status(kind), who, event.optString("note"));
  }
  void openSection(String label) {
    sectionBox = DetailUi.section(page,label,dark,font);
  }
  void sectionTitle(String label) {
    TextView heading = text(label, 12, true);
    heading.setTextColor(dark ? Color.rgb(137,185,243) : Color.rgb(38,99,166));
    heading.setPadding(0,dp(8),0,dp(2));
    ((LinearLayout.LayoutParams)heading.getLayoutParams()).bottomMargin=dp(5);
  }
  void launchContact(Intent intent) {
    try { startActivity(intent); }
    catch(ActivityNotFoundException e){alert("Nenhum aplicativo disponível para abrir esta informação.");}
  }
  static Intent phoneIntent(ContactPhones.Number number,boolean whatsapp) {
    return ClientUi.phoneIntent(number,whatsapp);
  }
  void contactDetails(JSONObject job) {
    ClientUi.contacts(this,host(),job.optString("client_address"),job.optString("client_phone"),job.optString("client_email"),dark,font,this::launchContact);
  }
  void shareReport(JSONObject job){
    String identifier=AppointmentIdentity.of(job);
    String filename="report-"+identifier+".pdf";
    run(()->api.downloadReport(job.optInt("id"),new File(getFilesDir(),filename)),value->{
      Uri uri=Uri.parse("content://"+getPackageName()+".photo/"+filename);
      Intent share=new Intent(Intent.ACTION_SEND);share.setType("application/pdf");share.putExtra(Intent.EXTRA_STREAM,uri);share.putExtra(Intent.EXTRA_SUBJECT,"Ordem de Serviço #"+identifier);share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);share.setClipData(ClipData.newRawUri("Ordem de Serviço",uri));
      launchContact(Intent.createChooser(share,"Enviar ordem de serviço ao cliente"));
    });
  }
  void requestedWork(JSONObject job) {
    openSection("O QUE DEVE SER FEITO");
    TextView request = text(job.optString("description"), 16, false);
    instructionText=request;
    DetailUi.request(request,dark);
    final LinearLayout strip=new LinearLayout(this);strip.setOrientation(LinearLayout.HORIZONTAL);
    android.widget.HorizontalScrollView scroller=new android.widget.HorizontalScrollView(this);scroller.setHorizontalScrollBarEnabled(false);scroller.addView(strip);host().addView(scroller,new LinearLayout.LayoutParams(-1,-2));
    photos().load(job.optInt("id"),(rows,cached)->{if(!detailVisible||selected==null||selected.optInt("id")!=job.optInt("id"))return;strip.removeAllViews();int count=0;for(int i=0;i<rows.length();i++)if(AppointmentPhotos.reference(rows.optJSONObject(i))){final JSONObject image=rows.optJSONObject(i);count++;if(count>6)continue;ImageView view=new ImageView(this);view.setScaleType(ImageView.ScaleType.CENTER_CROP);view.setBackground(MobileUi.surface(this,dark,false));view.setContentDescription("Abrir foto de referência: "+image.optString("name"));LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(dp(88),dp(76));size.setMargins(0,dp(8),dp(8),dp(4));strip.addView(view,size);photos().bind(view,image);view.setOnClickListener(v->previewAttachment(image));}if(count>6){Button more=new Button(this);MobileUi.button(more,dark);more.setText("Ver todas ("+count+")");more.setOnClickListener(v->{photoHub(job,false);photoPhase="all";drawPhotoHub();});strip.addView(more,new LinearLayout.LayoutParams(dp(110),dp(76)));}});

  }
  void refreshInstructions(){
    if (refreshingInstructions || selected == null) return;
    refreshingInstructions = true;
    int screen = instructionRequest;
    int id = selected.optInt("id");
    listLoader.execute(() -> {
      JSONObject current = null;
      String warning = "";
      try {
        current = OfflineStore.get(this).resolvedJob(id);
        if (current != null && !OfflineSync.running) {
          String expected = object(vault.get("instruction_revisions")).optString(""+id);
          if (!expected.isEmpty()) {
            byte[] hash = java.security.MessageDigest.getInstance("SHA-256").digest(
                current.optString("description").getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder actual = new StringBuilder();
            for (byte b : hash) {
              actual.append(Character.forDigit((b & 255) >>> 4, 16));
              actual.append(Character.forDigit(b & 15, 16));
            }
            if (!expected.contentEquals(actual)) warning = expected;
          }
        }
      } catch (Exception ignored) {}
      final JSONObject updated = current;
      final String expected = warning;
      runOnUiThread(() -> {
        refreshingInstructions = false;
        if (screen != instructionRequest || isDestroyed() || isFinishing() || !detailVisible || updated == null) return;
        if (updated.optInt("id") != id ||
            (!updated.optBoolean("pending_sync") && (selected.optBoolean("pending_sync") ||
            (selected.optString("execution_mode").equals("joint") && updated.optInt("version") != selected.optInt("version"))))) {
          detail(updated);
          return;
        }
        selected = updated;
        String description = updated.optString("description");
        if (instructionText != null && !description.contentEquals(instructionText.getText()))
          instructionText.setText(description);
        if (!expected.isEmpty() && !expected.equals(warnedInstruction)) {
          warnedInstruction = expected;
          new AlertDialog.Builder(this).setTitle("Tarefa atualizada")
              .setMessage("Há novas instruções no servidor que ainda não chegaram ao celular.")
              .setPositiveButton("Sincronizar", (dialog, which) -> OfflineSync.request(this))
              .setNegativeButton("Depois", null).show();
        }
      });
    });
  }
  void changeService(JSONObject job) {
    if(!onlineEditReady(job))return;
    run(() -> api.request("GET","/api/services/",null), value -> {
      JSONArray all = (JSONArray)value;
      List<JSONObject> services = new ArrayList<>();
      List<String> labels = new ArrayList<>();
      for(int i=0;i<all.length();i++) {
        JSONObject service = all.optJSONObject(i);
        if (!service.optBoolean("active") || service.optInt("id")==job.optInt("service")) continue;
        services.add(service);
        labels.add(BookingPrice.serviceName(service) + "\n" + BookingPrice.label(service));
      }
      if(services.isEmpty()) { alert("Nenhum outro serviço ativo disponível."); return; }
      new AlertDialog.Builder(this).setTitle("Alterar tipo de serviço")
        .setAdapter(new CompactServiceAdapter(this,dark,font,labels.toArray(new String[0]),true),(dialog,index) -> {
          JSONObject target = services.get(index);
          new AlertDialog.Builder(this).setTitle("Confirmar troca de serviço")
            .setMessage(job.optString("service_name") + " → " + BookingPrice.serviceName(target)
              + "\n" + BookingPrice.label(target)+(BookingPrice.quota(target,job.optInt("client"))?"\nCliente vinculado a esta cota.":target.optString("billing_mode").equals("quantity")?"\nCliente sem vínculo: valor fixo R$ "+target.optString("price"):"")
              + "\nO valor será recalculado. Horários, fotos, valores extras e descontos autorizados são preservados. Descontos incompatíveis com a nova tarifa impedem a troca.")
            .setNegativeButton("Cancelar",null).setPositiveButton("Confirmar",(d,w) -> {
              JSONObject position=HeldCompletion.recent(this,System.currentTimeMillis());
                JSONObject body=json("version",job.optInt("version"),"service",target.optInt("id"));
                try {if(position!=null)body.put("location",position);}catch(Exception error){error(error);return;}
                run(() -> api.request("POST","/api/appointments/" + job.optInt("id") + "/change_service/",body), updated -> detail((JSONObject)updated));
            }).show();
        }).setNegativeButton("Cancelar",null).show();
    });
  }
  boolean assigned(JSONObject job) {
    if(job.optInt("technician")==user.optInt("id"))return true;
    JSONArray partners=job.optJSONArray("partner_ids");
    if(partners!=null)for(int i=0;i<partners.length();i++)if(partners.optInt(i)==user.optInt("id"))return true;
    return false;
  }
  boolean canExecute(JSONObject job) {if(!can("execute_appointments")||(participationEnded(job)&&!allDeparted(job)))return false;return job.optInt("technician")==user.optInt("id")||(job.optString("execution_mode").equals("joint")&&assigned(job));}
  boolean participationEnded(JSONObject job){return MobileUi.participationEnded(job,user);}

  boolean allDeparted(JSONObject job){JSONArray people=job.optJSONArray("joint_participants");if(people==null||people.length()==0)return false;for(int i=0;i<people.length();i++)if(people.optJSONObject(i).isNull("ended_at"))return false;return true;}
  boolean lastActive(JSONObject job){JSONArray people=job.optJSONArray("joint_participants");int active=0;if(people!=null)for(int i=0;i<people.length();i++)if(people.optJSONObject(i).isNull("ended_at"))active++;return active<=1;}
  void leaveJoint(JSONObject job){EditText note=new EditText(this);note.setHint("Informe o motivo da saída");AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Encerrar minha participação").setMessage("Somente sua participação será encerrada. Os demais continuam na mesma O.S., sem nova cobrança.").setView(note).setNegativeButton("Voltar",null).setPositiveButton("Encerrar",null).create();dialog.setOnShowListener(v->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(w->{String reason=note.getText().toString().trim();if(reason.length()<5){note.setError("Descreva a saída (mínimo 5 caracteres).");return;}dialog.dismiss();run(()->OfflineSync.submit(this,job,"participation_end",json("note",reason),null),result->detail((JSONObject)result));}));dialog.show();}
  AppointmentPhotos photos(){if(photoData==null||photoData.closed||!photoData.account.equals(NotificationRoutes.account(vault))||!photoData.token.equals(vault.get("token"))){if(photoData!=null)photoData.close();photoData=new AppointmentPhotos(this,vault);}return photoData;}
  void photoBack(){vault.put("return_photos","");if(photoHubFromFinish)finishForm();else detail(selected);}
  void photoHub(JSONObject job,boolean fromFinish){
    photoHub(job, fromFinish, null);
  }
  void photoHub(JSONObject job,boolean fromFinish,String requestedPhase){
    if(photoJobId!=job.optInt("id")){photoItems=new JSONArray();photoJobId=job.optInt("id");photoPhase="before";}
    if (requestedPhase != null) photoPhase = requestedPhase;
    selected=job;photoHubFromFinish=fromFinish;screen("Fotos do atendimento", "");photoHubVisible=true;
    drawPhotoHub();photos().load(job.optInt("id"),(items,cached)->{if(!photoHubVisible||selected.optInt("id")!=job.optInt("id"))return;photoItems=items;updatePhotoRows();if(cached&&!"true".equals(vault.get("server_online")))banner.setText("Fotos salvas no celular · imagens completas já enviadas podem precisar de conexão.");});
  }
  void drawPhotoHub(){
    LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setPadding(dp(12),0,dp(12),0);root.setBackgroundColor(background());root.setOnApplyWindowInsetsListener((v,i)->{v.setPadding(dp(12)+i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),dp(12)+i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;});setContentView(root);
    LinearLayout heading=new LinearLayout(this);heading.setGravity(Gravity.CENTER_VERTICAL);heading.addView(MobileUi.icon(this,dark,R.drawable.ic_back,"Voltar das fotos",this::photoBack),new LinearLayout.LayoutParams(dp(48),dp(48)));TextView title=new TextView(this);title.setText("Fotos · #"+AppointmentIdentity.of(selected));title.setTypeface(font,Typeface.BOLD);title.setTextSize(20);title.setTextColor(textColor());title.setPadding(dp(8),dp(10),0,dp(10));heading.addView(title,new LinearLayout.LayoutParams(0,-2,1));root.addView(heading);
    LinearLayout navigation=new LinearLayout(this);String[] phases={"before","during","after","all"},labels={"Início","Durante","Depois","Todas"};
    for(int n=0;n<phases.length;n++){final String phase=phases[n];Button button=new Button(this);button.setText(labels[n]);button.setTextSize(12);button.setContentDescription("Fotos: "+labels[n]);MobileUi.navigation(button,dark,photoPhase.equals(phase),phase.equals("all")?android.R.drawable.ic_menu_gallery:android.R.drawable.ic_menu_camera);button.setOnClickListener(v->{photoPhase=phase;drawPhotoHub();});navigation.addView(button,new LinearLayout.LayoutParams(0,dp(60),1));}root.addView(navigation);
    photoSummary=new TextView(this);photoSummary.setTypeface(font);photoSummary.setTextSize(13);photoSummary.setTextColor(muted());photoSummary.setPadding(dp(2),dp(10),dp(2),dp(8));root.addView(photoSummary);
    boolean canAdd = OfflineStore.canAddPhoto(selected) && can("add_attachments") && canExecute(selected);
    if (!photoPhase.equals("all") && canAdd) {
      Button action=new Button(this);MobileUi.button(action,dark);String phase=photoPhase;String word=phase.equals("before")?"do início":phase.equals("after")?"depois":"durante";action.setText("Adicionar foto "+word);action.setContentDescription("Adicionar foto: "+phase);MobileUi.glyph(action,android.R.drawable.ic_menu_camera,MobileUi.blue(dark),20,false);action.setOnClickListener(v->{photoCategory=phase;photoAppointment=selected.optInt("id");photoSource();});root.addView(action,new LinearLayout.LayoutParams(-1,dp(48)));
    }
    banner=new TextView(this);banner.setTextSize(12);banner.setTypeface(font);banner.setTextColor(muted());root.addView(banner);
    JSONObject retained=object(vault.get("pending_photo"));if(canAdd && retained.optInt("appointment")==selected.optInt("id")&&retained.optString("file").matches("photo-[0-9]+\\.jpg")&&new File(getFilesDir(),retained.optString("file")).exists()){
      Button pending=new Button(this);MobileUi.button(pending,dark);pending.setText("Reenviar foto pendente");pending.setOnClickListener(v->{photo=new File(getFilesDir(),retained.optString("file"));photoAppointment=selected.optInt("id");photoCategory=retained.optString("category","before");reviewPhoto(Uri.fromFile(photo),true);});root.addView(pending,new LinearLayout.LayoutParams(-1,dp(48)));
    }
    ListView gallery=new ListView(this);gallery.setDivider(null);gallery.setCacheColorHint(0);photoRows=new PhotoGalleryAdapter(this,dark,font,photos(),this::previewAttachment);gallery.setAdapter(photoRows);root.addView(gallery,new LinearLayout.LayoutParams(-1,0,1));
    updatePhotoRows();root.requestFocus();
  }
  void updatePhotoRows(){if(!photoHubVisible||photoRows==null)return;photoRows.update(photoItems,photoPhase);int count=0;for(int i=0;i<photoItems.length();i++)if(photoPhase.equals("all")||photoItems.optJSONObject(i).optString("category").equals(photoPhase))count++;
    JSONObject rules=selected.optJSONObject("completion_requirements");boolean required=rules!=null&&rules.optBoolean("require_"+photoPhase+"_photo");String text=photoPhase.equals("all")?"Todas as fotos, organizadas por etapa":(required?"Foto obrigatória":"Foto opcional")+" · "+count+" registrada(s)";
    if (photoPhase.equals("all")) text += " · " + count;
    String status = selected.optString("status");
    if (status.equals("completed") || status.equals("cancelled")) {
      text += "\nFotos disponíveis para consulta.";
    } else if (!OfflineStore.canAddPhoto(selected) && can("add_attachments") && canExecute(selected)) {
      text += "\nInicie o atendimento antes de adicionar foto.";
    }
    photoSummary.setText(text);
  }
  void photoAction(JSONObject job,String category){if(!OfflineStore.canAddPhoto(job)||!can("add_attachments")||!canExecute(job))return;String label=category.equals("before")?"antes":category.equals("after")?"depois":"durante";JSONObject rules=job.optJSONObject("completion_requirements");boolean required=rules!=null&&rules.optBoolean("require_"+category+"_photo");JSONObject counts=MobileUi.completionPhotos(job);int count=counts==null?0:counts.optInt(category);button("Foto "+label+" · "+(required?"obrigatória":"opcional")+" ("+count+")",()->{photoCategory=category;photoAppointment=job.optInt("id");photoSource();});}
  void beginExecution(String target) {
    JSONObject job=selected;
    if(job.optString("status").equals("scheduled")&&MobileUi.isFutureDay(job)){
      if(policy.optBoolean("block_future_day_starts",true)){alert(MobileUi.FUTURE_DAY_BLOCK);return;}
      new AlertDialog.Builder(this).setTitle("Dia seguinte").setMessage(MobileUi.FUTURE_DAY_CONFIRM)
        .setNegativeButton("Voltar",null)
        .setPositiveButton("Iniciar",(d,w)->beginExecutionConfirmed(target)).show();
      return;
    }
    beginExecutionConfirmed(target);
  }
  void beginExecutionConfirmed(String target) {
    JSONObject job=selected;JSONArray partners=job.optJSONArray("partner_ids");
    if(!job.optString("execution_mode","legacy").equals("legacy")||partners==null||partners.length()==0){chooseVehicle(target);return;}
    if(!"true".equals(vault.get("server_online"))){executionOptions(job,target,null);return;}
    run(()->{try{return api.request("GET","/api/appointments/"+job.optInt("id")+"/execution-options/",null,2500,3500);}catch(Exception error){if(OfflineSync.connectionError(error)){vault.put("server_online","false");return null;}throw error;}},value->executionOptions(job,target,(JSONObject)value));
  }
  void executionOptions(JSONObject cached,String target,JSONObject options) {
    JSONObject job=options==null?cached:options.optJSONObject("appointment");if(job==null)job=cached;
    if(options!=null&&!job.optString("execution_mode","legacy").equals("legacy")){selected=job;try{OfflineStore.get(this).saveRemote(job);}catch(Exception e){error(e);return;}detail(job);if(job.optString("status").equals("scheduled"))chooseVehicle(target);return;}
    final JSONObject chosen=job;boolean online=options!=null,canJoint=online?options.optBoolean("joint_available"):chosen.optInt("joint_offline_protocol")>=1;
    String reason=online?options.optString("reason"):"Sem conexão: o registro ficará neste celular e será conciliado com a equipe ao sincronizar.";
    AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Como iniciar este atendimento?")
      .setMessage("Sozinho: uma O.S. independente por técnico, com tarifa e valores extras previstos, sem duplicar recebimentos. Assinatura e conclusão individuais.\n\nEm conjunto: anexos, preenchimento e conclusão compartilhados.\n\n"+reason)
      .setNegativeButton("Voltar",null)
      .setNeutralButton("Iniciar sozinho",(d,which)->{if(online)chooseExecution(chosen,"solo",target);else startOfflineSolo(chosen,target);})
      .setPositiveButton("Iniciar em conjunto",(d,which)->{if(online)chooseExecution(chosen,"joint",target);else startOfflineJoint(chosen,target);}).show();
    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(canJoint);
  }
  void startOfflineJoint(JSONObject job,String target) {
    run(()->OfflineStore.get(this).beginJoint(job),value->{selected=(JSONObject)value;detail(selected);chooseVehicle(target);});
  }
  void startOfflineSolo(JSONObject job,String target) {
    run(()->OfflineStore.get(this).beginSolo(job),value->{selected=(JSONObject)value;vault.put("server_online","false");detail(selected);chooseVehicle(target);});
  }
  void chooseExecution(JSONObject job,String mode,String target) {
    run(()->{
      OfflineStore store=OfflineStore.get(this);
      if(store.hasPendingOperations(job.optInt("id")))throw new IOException("Sincronize os registros pendentes deste atendimento antes de definir a execução.");
      String key="execution_choice_"+NotificationRoutes.account(vault)+"_"+job.optInt("id")+"_"+mode;
      String id=vault.get(key);if(id.isEmpty()){id=UUID.randomUUID().toString();vault.put(key,id);}
      JSONObject result;
      try{result=(JSONObject)api.request("POST","/api/appointments/"+job.optInt("id")+"/execution-mode/",json("request_id",id,"mode",mode,"version",job.optInt("version"),"confirm_independent_orders",true));}
      catch(Exception error){if(OfflineSync.connectionError(error)){vault.put("server_online","false");return mode.equals("joint")?store.beginJoint(job):store.beginSolo(job);}throw error;}
      store.saveRemote(result);if(result.optInt("id")!=job.optInt("id"))store.forgetClean(job.optInt("id"));
      OfflineSync.request(this);return result;
    },value->{selected=(JSONObject)value;detail(selected);if(selected.optString("status").equals("scheduled"))chooseVehicle(target);});
  }
  interface AuthorizedVehicle { void choose(JSONObject evidence); }

  JSONObject localVehicleDistance(JSONObject job) {
    JSONObject point=job.optJSONObject("service_coordinates"),base=policy.optJSONObject("dispatch_base");
    JSONObject result=json("distance",JSONObject.NULL,"offline",true);
    if(point!=null&&base!=null&&!point.isNull("latitude")&&!point.isNull("longitude")&&!base.isNull("latitude")&&!base.isNull("longitude")){
      float[] meters=new float[1];
      android.location.Location.distanceBetween(base.optDouble("latitude"),base.optDouble("longitude"),point.optDouble("latitude"),point.optDouble("longitude"),meters);
      try{result.put("distance",Math.round(meters[0]));result.put("limit",base.optInt("limit"));}catch(JSONException ignored){}
    }
    return result;
  }

  void checkVehicleDistance(JSONObject job, int vehicle, String target, AuthorizedVehicle proceed, Runnable withoutCar) {
    String path = "/api/dispatch/appointments/" + job.optInt("id") + "/vehicle/";
    boolean online = "true".equals(vault.get("server_online"));
    if (!online) {
      if (policy.optBoolean("vehicle_distance_policy")) requestDistanceVehicle(job, vehicle, target, localVehicleDistance(job), withoutCar);
      else proceed.choose(json());
      return;
    }
    run(() -> {
      try { return api.request("GET", path + "?vehicle=" + vehicle, null, 2500, 3500); }
      catch (Exception e) {
        if (!OfflineSync.connectionError(e)) throw e;
        vault.put("server_online", "false");
        return null;
      }
    }, response -> {
      if (response == null) {
        if (policy.optBoolean("vehicle_distance_policy")) requestDistanceVehicle(job, vehicle, target, localVehicleDistance(job), withoutCar);
        else proceed.choose(json());
        return;
      }
      JSONObject result = (JSONObject) response;
      if (result.optBoolean("can_use")) proceed.choose(json());
      else if ("pending".equals(result.optString("state"))) {
        VehicleAuthorization.remember(this, job, vehicle, target, result);
        showVehicleAuthorization(VehicleAuthorization.get(vault, job.optInt("id")));
      } else requestDistanceVehicle(job, vehicle, target, result, withoutCar);
    });
  }

  void waitOrStartWithoutCar(JSONObject job, String target) {
    if (selected == null || selected.optInt("id") != job.optInt("id")) return;
    if (!"scheduled".equals(selected.optString("status"))) {
      alert("A etapa deste atendimento já mudou. Abra o atendimento para conferir.");
      return;
    }
    transition(target, json("vehicle", JSONObject.NULL));
  }

  void requestDistanceVehicle(JSONObject job, int vehicle, String target, JSONObject result, Runnable withoutCar) {
    EditText reason = distanceReason("Por que precisa usar o carro?");
    LinearLayout box = distanceBox(reason);
    String message = result.isNull("distance")
        ? "A distância ainda não foi confirmada. Solicite autorização da gerência."
        : "O endereço fica a " + result.optInt("distance") + " m da empresa. Até "
            + result.optInt("limit") + " m é necessária autorização da gerência.";
    if ("denied".equals(result.optString("state")))
      message += "\n\nMotivo da negativa: " + result.optString("reason");
    if(result.optBoolean("offline")){
      message="Sem acesso ao servidor. "+(result.isNull("distance")?"":"Distância salva: "+result.optInt("distance")+" m da empresa. ")+"O pedido ficará salvo neste celular.";
      if(policy.optBoolean("allow_vehicle_start_without_wait",true))
        message+=" Para usar o carro sem aguardar, será necessário justificar o uso e informar a falta de conexão.";
      else message+=" Sem autorização prévia, inicie sem carro ou aguarde a conexão para a decisão da gerência.";
    }
    AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Autorização de carro")
        .setMessage(message).setView(box).setNegativeButton("Voltar", null)
        .setNeutralButton("Sem carro", (d, w) -> withoutCar.run())
        .setPositiveButton("Solicitar carro", null).create();
    dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
      String explanation = reason.getText().toString().trim();
      if (explanation.isEmpty()) { reason.setError("Informe o motivo."); return; }
      dialog.dismiss();
      run(() -> {
        VehicleAuthorization.queue(this, job, vehicle, target, explanation);
        try { if ("true".equals(vault.get("server_online"))) VehicleAuthorization.flush(this); }
        catch (Exception error) { if (!OfflineSync.connectionError(error)) throw error; vault.put("server_online", "false"); }
        return VehicleAuthorization.get(vault, job.optInt("id"));
      }, value -> { refreshVehicleAuthorizations(); showVehicleAuthorization((JSONObject)value); OfflineSync.request(this); });
    }));
    dialog.show();
  }

  void refreshVehicleAuthorizations() {
    if (vault == null || user == null) return;
    if (listVisible && vehicleAuthorizationList != null) {
      JSONArray rows = VehicleAuthorization.all(vault);
      String revision = rows.toString();
      if (!revision.equals(vehicleAuthorizationRevision)) {
        vehicleAuthorizationRevision = revision;
        vehicleAuthorizationList.removeAllViews();
        if (can("execute_appointments")) for (int i=0; i<rows.length(); i++) {
          JSONObject row = rows.optJSONObject(i);
          Button button = new Button(this);
          MobileUi.button(button, dark); button.setTypeface(font); button.setTextSize(13);
          String state = row.optString("state");
          String title = state.equals("approved") ? "Carro autorizado" : state.equals("denied") ? "Carro não autorizado"
              : state.equals("queued") ? "Solicitação salva · aguardando conexão" : state.equals("error") ? "Conferir solicitação" : "Aguardando autorização";
          button.setText(title + " · " + row.optString("client") + "\nConferir solicitação ou decidir como seguir");
          button.setOnClickListener(v -> showVehicleAuthorization(row));
          LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(-1, -2); size.bottomMargin = dp(6);
          vehicleAuthorizationList.addView(button, size);
        }
      }
    }
    if (vehicleAuthorizationDialog != null && vehicleAuthorizationDialog.isShowing() && !busy) {
      JSONObject row = VehicleAuthorization.get(vault, vehicleAuthorizationJob);
      if (row == null) { vehicleAuthorizationDialog.dismiss(); return; }
      if (!row.toString().equals(vehicleAuthorizationState)) {
        vehicleAuthorizationDialog.dismiss(); showVehicleAuthorization(row);
      }
    }
  }

  void showVehicleAuthorization(JSONObject row) {
    if (row == null || !can("execute_appointments")) return;
    String state = row.optString("state"); boolean approved = state.equals("approved");
    String title = approved ? "Carro autorizado" : state.equals("denied") ? "Carro não autorizado" : state.equals("error") ? "Conferir solicitação" : "Aguarde autorização";
    String note = row.optString("client") + (row.optString("vehicle_name").isEmpty() ? "" : " · " + row.optString("vehicle_name"));
    note += state.equals("queued") ? "\nPedido salvo no celular. Será enviado ao voltar a conexão."
        : approved ? "\nA gerência autorizou. Você pode iniciar com o carro."
        : state.equals("denied") || state.equals("error") ? "\n" + row.optString("reason") : "\nSolicitação enviada. Aguarde a decisão da gerência.";
    note += "\nVocê pode fechar e continuar usando o aplicativo.";
    vehicleAuthorizationJob = row.optInt("appointment"); vehicleAuthorizationState = row.toString();
    boolean mayUse = policy.optBoolean("fleet_enabled") ? can("fleet_use") && can("fleet_view")
        : can("select_vehicles") && policy.optBoolean("allow_vehicle_selection",true);
    boolean allowWithoutWait = row.has("allow_start_without_wait")
        ? row.optBoolean("allow_start_without_wait", true)
        : policy.optBoolean("allow_vehicle_start_without_wait", true);
    String[] labels = !mayUse ? new String[]{"Ir sem carro"} : approved ? new String[]{"Usar carro e iniciar", "Ir sem carro"}
        : allowWithoutWait ? new String[]{"Conferir solicitação", "Justificar e usar carro", "Ir sem carro"}
        : new String[]{"Conferir solicitação", "Ir sem carro"};
    vehicleAuthorizationDialog = ChoiceDialog.show(this, dark, title, note,
        labels,
        (dialog,index) -> {
          if (!mayUse) { continueVehicleAuthorization(row,null); return; }
          if (approved) { continueVehicleAuthorization(row,index==0?json():null); return; }
          if (index == 0) checkSavedVehicleAuthorization(row);
          else if (allowWithoutWait && index == 1) {
            if (!"true".equals(vault.get("server_online")))
              explainOfflineVehicle(evidence -> continueVehicleAuthorization(row, evidence), () -> continueVehicleAuthorization(row, null));
            else justifyVehicleAuthorization(row);
          } else continueVehicleAuthorization(row, null);
        }, "Aguardar e fechar", null);
    AlertDialog shown = vehicleAuthorizationDialog;
    shown.setOnDismissListener(dialog -> { if(vehicleAuthorizationDialog == shown) vehicleAuthorizationDialog = null; });
  }

  void checkSavedVehicleAuthorization(JSONObject row) {
    run(() -> {
      JSONObject job = OfflineStore.get(this).resolvedJob(row.optInt("appointment"));
      if (job == null || !job.optString("status").equals("scheduled")) { VehicleAuthorization.finished(this,row.optInt("appointment")); return null; }
      if (!"true".equals(vault.get("server_online"))) return row;
      try {
        if (row.optString("state").equals("queued")) VehicleAuthorization.flush(this);
        JSONObject result=(JSONObject)api.request("GET", "/api/dispatch/appointments/"+row.optInt("appointment")+"/vehicle/?vehicle="+row.optInt("vehicle"),null,2500,3500);
        if (result.optBoolean("can_use")) result.put("state","approved");
        if (result.optString("state").isEmpty()) result.put("state","error").put("reason","A solicitação não está mais vigente. Abra o atendimento e selecione o carro novamente.");
        VehicleAuthorization.remember(this,job,row.optInt("vehicle"),row.optString("target","working"),result);
        return VehicleAuthorization.get(vault,job.optInt("id"));
      } catch(Exception error) { if (!OfflineSync.connectionError(error)) throw error; vault.put("server_online","false"); return row; }
    }, value -> { refreshVehicleAuthorizations(); if(value!=null)showVehicleAuthorization((JSONObject)value); });
  }

  void justifyVehicleAuthorization(JSONObject row) {
    EditText reason = dialogInput("", "Por que precisa usar o carro sem aguardar?", 1000);
    AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Justificar uso do carro")
        .setMessage("A gerência será informada do uso e da justificativa. Isso não registra uma autorização.")
        .setView(reason).setNegativeButton("Voltar", null).setPositiveButton("Usar com justificativa",null).create();
    dialog.setOnShowListener(d -> dialog.getButton(-1).setOnClickListener(v -> {
      String text=reason.getText().toString().trim(); if(text.isEmpty()){reason.setError("Informe a justificativa.");return;}
      dialog.dismiss(); continueVehicleAuthorization(row,json("vehicle_distance_override",json("reason",text)));
    })); dialog.show();
  }

  void continueVehicleAuthorization(JSONObject row, JSONObject evidence) {
    run(() -> OfflineStore.get(this).resolvedJob(row.optInt("appointment")), value -> {
      JSONObject job=(JSONObject)value;
      if(job==null || !canExecute(job) || !job.optString("status").equals("scheduled")) {
        alert("O atendimento mudou. Abra-o para conferir a etapa atual.");return;
      }
      selected=job; String target=row.optString("target","working");
      if(evidence==null){waitOrStartWithoutCar(job,target);return;}
      if(policy.optBoolean("fleet_enabled")) {
        run(() -> {
          JSONObject state=FleetActivity.object(vault.get(FleetActivity.cacheKey(vault)));
          if("true".equals(vault.get("server_online")))try{state=(JSONObject)api.request("GET","/api/fleet/",null,2500,3500);vault.put(FleetActivity.cacheKey(vault),state.toString());}
            catch(Exception error){if(!OfflineSync.connectionError(error))throw error;vault.put("server_online","false");}
          return FleetOffline.projected(this,state);
        }, state -> {
          JSONArray cars=((JSONObject)state).optJSONArray("vehicles");JSONObject car=null;
          if(cars!=null)for(int i=0;i<cars.length();i++)if(cars.getJSONObject(i).optInt("id")==row.optInt("vehicle"))car=cars.getJSONObject(i);
          if(car==null){alert("Confira a disponibilidade do carro na Frota.");return;}
          performFleetExecution(job,target,(JSONObject)state,car,evidence);
        });
      } else transition(target,vehicleEvidence(evidence,row.optInt("vehicle")));
    });
  }

  EditText distanceReason(String hint) {
    EditText field = new EditText(this);
    field.setHint(hint);
    field.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(1000)});
    field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
    return field;
  }

  LinearLayout distanceBox(EditText... fields) {
    LinearLayout box = new LinearLayout(this);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setPadding(dp(20), dp(8), dp(20), 0);
    for (EditText field : fields) box.addView(field, new LinearLayout.LayoutParams(-1, -2));
    return box;
  }

  void explainOfflineVehicle(AuthorizedVehicle proceed, Runnable withoutCar) {
    EditText connection = distanceReason("Motivo de estar sem conexão");
    EditText reason = distanceReason("Motivo para usar o carro");
    AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Uso de carro sem internet")
        .setMessage("O registro será guardado no celular e enviado para a gerência ao voltar a conexão.")
        .setView(distanceBox(connection, reason)).setNegativeButton("Voltar", null)
        .setNeutralButton("Sem carro", (d, w) -> withoutCar.run())
        .setPositiveButton("Continuar", null).create();
    dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
      String offline = connection.getText().toString().trim();
      String need = reason.getText().toString().trim();
      if (offline.isEmpty()) { connection.setError("Informe o motivo."); return; }
      if (need.isEmpty()) { reason.setError("Informe o motivo."); return; }
      dialog.dismiss();
      proceed.choose(json("vehicle_distance_offline", json("offline_reason", offline, "reason", need)));
    }));
    dialog.show();
  }

  JSONObject vehicleEvidence(JSONObject evidence, int vehicle) {
    try { return evidence.put("vehicle", vehicle); }
    catch (JSONException e) { throw new IllegalStateException(e); }
  }

  void chooseVehicle(String target) {
    if(policy.optBoolean("fleet_enabled")){
      if(!can("fleet_use")||!can("fleet_view")){transition(target,json("vehicle",JSONObject.NULL));return;}
      if("true".equals(vault.get("server_online")))run(()->{try{JSONObject current=(JSONObject)api.request("GET","/api/fleet/",null,2500,3500);vault.put(FleetActivity.cacheKey(vault),current.toString());return current;}catch(Exception e){if(!OfflineSync.connectionError(e))throw e;return FleetActivity.object(vault.get(FleetActivity.cacheKey(vault)));}},v->chooseFleetVehicle(target,(JSONObject)v));
      else chooseFleetVehicle(target,FleetActivity.object(vault.get(FleetActivity.cacheKey(vault))));
      return;
    }
    if (!can("select_vehicles") || !policy.optBoolean("allow_vehicle_selection", true)) {
      transition(target, json()); return;
    }
    final JSONObject job = selected;
    int id = job.optInt("id");
    if (!"true".equals(vault.get("server_online"))) {
      showVehicleChoices(target, job, offlineVehicleChoices());
      return;
    }
    run(() -> {
      try { return api.request("GET", "/api/mobile/appointments/" + id + "/vehicles/?details=1", null, 2500, 3500); }
      catch (Exception e) {
        if (!OfflineSync.connectionError(e)) throw e;
        vault.put("server_online", "false");
        return offlineVehicleChoices();
      }
    }, values -> showVehicleChoices(target, job, (JSONArray) values));
  }

  JSONArray offlineVehicleChoices() {
    try {
      JSONArray rows = new JSONArray(vault.get("offline-vehicles-" + NotificationRoutes.account(vault)));
      for (int i = 0; i < rows.length(); i++) rows.getJSONObject(i).put("available", true).put("offline", true);
      return rows;
    } catch (JSONException e) { return new JSONArray(); }
  }

  void showVehicleChoices(String target, JSONObject job, JSONArray vehicles) {
      String[] names = new String[vehicles.length() + 1];
      names[0] = "Sem veículo da empresa";
      for (int i = 0; i < vehicles.length(); i++) {
        JSONObject vehicle = vehicles.optJSONObject(i);
        names[i + 1] = vehicle.optString("name") + " · " + vehicle.optString("plate")
          + (vehicle.optBoolean("offline") ? " · A conferir" : vehicle.optBoolean("available") ? " · Disponível" : " · " + (vehicle.optBoolean("in_use") ? "Em uso por " : "Reservado por ") + vehicle.optString("busy_by"))
          + (vehicle.optString("notes").trim().isEmpty()?"":"\n"+vehicle.optString("notes").trim());
      }
      ChoiceDialog.show(this, dark, "Selecionar veículo", null, names, (dialog, index) -> {
          if (index == 0) { waitOrStartWithoutCar(job, target); return; }
          JSONObject vehicle = vehicles.optJSONObject(index - 1);
          int id = vehicle.optInt("id");
          if (vehicle.optBoolean("available")) checkVehicleDistance(job, id, target,
              evidence -> transition(target, vehicleEvidence(evidence, id)), () -> waitOrStartWithoutCar(job, target));
          else if (vehicle.optBoolean("can_request")) requestVehicle(job, vehicle);
          else alert("Veículo indisponível. Atualize a lista ou selecione outro carro.");
        }, "Voltar", null);
  }
  void chooseFleetVehicle(String target,JSONObject cached){
    JSONObject state=FleetOffline.projected(this,cached),own=state.optJSONObject("own");JSONArray cars=state.optJSONArray("vehicles");
    java.util.ArrayList<JSONObject> choices=new java.util.ArrayList<>();java.util.ArrayList<String> labels=new java.util.ArrayList<>();labels.add("Não vou usar carro da empresa");
    if(cars!=null)for(int i=0;i<cars.length();i++){JSONObject car=cars.optJSONObject(i);if(car==null||!car.optBoolean("active")||car.optBoolean("maintenance"))continue;choices.add(car);JSONObject holder=car.optJSONObject("holder");labels.add(car.optString("name")+" · "+car.optString("plate")+(holder==null?" · Disponível":holder.optInt("user")==user.optInt("id")?" · Com você":" · Com "+holder.optString("user_name")));}
    JSONObject job = selected;
    ChoiceDialog.show(this, dark, "Vai usar um carro neste atendimento?", null, labels.toArray(new String[0]),(d,index)->{
      if(index==0){waitOrStartWithoutCar(job, target);return;}
      JSONObject car = choices.get(index - 1);
      int id = car.optInt("id");
      checkVehicleDistance(job, id, target, evidence -> performFleetExecution(job,target,state,car,evidence), () -> waitOrStartWithoutCar(job, target));
    }, "Voltar", null);
  }

  void performFleetExecution(JSONObject job, String target, JSONObject state, JSONObject car, JSONObject evidence) {
    JSONObject own=state.optJSONObject("own"); int id=car.optInt("id");
    if(!car.optBoolean("active") || car.optBoolean("maintenance")){alert("Este carro não está disponível. Confira a Frota.");return;}

        if (own != null && own.optInt("vehicle") == id && !FleetRules.required(state, car)) {
          transition(target, vehicleEvidence(evidence, id));
          return;
        }
        JSONObject holder = car.optJSONObject("holder");
        if (holder != null && holder.optInt("user") != user.optInt("id")) {
          AlertDialog.Builder warning = new AlertDialog.Builder(this).setTitle("Veículo com outro responsável")
              .setMessage(car.optString("name") + " · " + car.optString("plate")
                  + "\nÚltimo responsável informado: " + holder.optString("user_name")
                  + ".\n\nSe o carro já foi entregue a você, registre o uso observado.")
              .setNegativeButton("Voltar", null).setPositiveButton("Já estou com este carro",
                  (dialog, which) -> openFleetExecution(target, id, evidence));
          if ("true".equals(vault.get("server_online")))
            warning.setNeutralButton("Solicitar entrega", (dialog, which) -> run(
                () -> api.request("POST", "/api/fleet/requests/", json("vehicle", id)),
                result -> alert("Solicitação enviada ao responsável.")));
          warning.show();
        } else openFleetExecution(target, id, evidence);

  }

  void openFleetExecution(String target, int vehicle, JSONObject evidence) {
    vault.put("fleet-execution-" + NotificationRoutes.account(vault),
        json("job", selected.optInt("id"), "snapshot", selected, "target", target, "evidence", evidence).toString());
    startActivityForResult(new Intent(this, FleetActivity.class).putExtra("execution", true).putExtra("vehicle", vehicle), 62);
  }
  void requestVehicle(JSONObject job, JSONObject vehicle) {
    new AlertDialog.Builder(this).setTitle("Solicitar entrega do carro")
      .setMessage(vehicle.optString("name") + " · " + vehicle.optString("plate") + "\nCom " + vehicle.optString("busy_by")
        + "\nNecessário para " + job.optString("client_name") + "\n" + date(job.optString("starts_at"))
        + "\nO responsável será avisado. Esta solicitação não inicia o deslocamento e não reserva o carro.")
      .setNegativeButton("Voltar", null).setPositiveButton("Solicitar", (d,w) -> run(
        () -> api.request("POST", "/api/mobile/appointments/" + job.optInt("id") + "/vehicle-request/",
          json("vehicle", vehicle.optInt("id"), "version", job.optInt("version"))), v -> {
            showList(true); alert("Solicitação enviada. Aguarde a liberação ou escolha outro veículo disponível.");
          })).show();
  }
  void vehicleRequestCards(JSONArray requests) {
    if (requests == null || requests.length() == 0) return;
    text("Entrega de veículos",18,true);
    for (int i=0;i<requests.length();i++) {
      JSONObject request=requests.optJSONObject(i);
      boolean received=request.optBoolean("received");
      String state=request.optString("status");
      String label=(received ? request.optString("requester_name")+" precisa do carro" : "Sua solicitação de carro")
        +"\n"+request.optString("vehicle_name")+"\n"+request.optString("client_name")
        +"\n"+date(request.optString("needed_at"))
        +"\n"+(state.equals("ready") ? "Liberado · confira disponibilidade" : state.equals("acknowledged") ? "Responsável ciente" : "Aguardando entrega");
      Button card=button(label,()->vehicleRequestActions(request));
      card.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);card.setPadding(dp(14),dp(12),dp(14),dp(12));
      GradientDrawable requestSurface=MobileUi.surface(this,dark,false);
      requestSurface.setStroke(dp(3), Color.parseColor(received ? (dark?"#D3ABFF":"#8457B5") : (dark?"#FFC17B":"#B36A10")));
      card.setBackground(MobileUi.ripple(dark,requestSurface));
    }
  }
  void vehicleRequestActions(JSONObject request) {
    if (request.optBoolean("received")) {
      String[] actions=request.optString("status").equals("ready") ? new String[]{"Ver atendimento"} : new String[]{"Confirmar ciência","Liberar / entregar veículo","Ver meu atendimento"};
      ChoiceDialog.show(this, dark, "Entrega de " + request.optString("vehicle_name"), null, actions,(d,index)->{
          if (index==0 && actions.length>1) run(()->api.request("POST","/api/mobile/vehicle-requests/"+request.optInt("id")+"/",json("action","acknowledge")),v->showList(true));
          else if(index==1 && actions.length>1) run(()->api.request("GET","/api/appointments/"+request.optInt("holder_appointment")+"/",null),v->releaseVehicle((JSONObject)v));
          else openJob(request.optInt("holder_appointment"));
        }, "Voltar", null);
    } else ChoiceDialog.show(this, dark, "Solicitação de veículo", null, new String[]{"Abrir meu atendimento","Cancelar solicitação"},(d,index)->{
        if(index==0)openJob(request.optInt("appointment"));
        else new AlertDialog.Builder(this).setMessage("Cancelar esta solicitação de carro?").setNegativeButton("Voltar",null).setPositiveButton("Cancelar solicitação",(dialog,w)->run(()->api.request("POST","/api/mobile/vehicle-requests/"+request.optInt("id")+"/",json("action","cancel")),v->showList(true))).show();
      }, "Voltar", null);
  }
  void releaseVehicle(JSONObject job) {
    if(!onlineEditReady(job))return;
    new AlertDialog.Builder(this).setTitle("Liberar / entregar veículo")
      .setMessage("Confirme somente depois de deixar o carro disponível para o próximo técnico. O atendimento continuará na etapa atual e o uso do carro será preservado no histórico.")
      .setNegativeButton("Voltar",null).setPositiveButton("Confirmar entrega",(d,w)->{
        if(job.optString("execution_mode").equals("joint")) {
          JSONObject body=json("version",job.optInt("version"));
          JSONObject location=HeldCompletion.recent(this,System.currentTimeMillis());
          try{if(location!=null)body.put("location",location);}catch(Exception e){error(e);return;}
          run(()->api.request("POST","/api/mobile/appointments/"+job.optInt("id")+"/vehicle-release/",body),v->showList(true));
          return;
        }
        busy=true;showProgress("Registrando localização da entrega…");
        Gps.capture(this,location->{busy=false;
          if(location==null && policy.optBoolean("require_location",true)){alert("Aguarde a localização para registrar a entrega.");return;}
          JSONObject body=json("version",job.optInt("version"));
          try{if(location!=null)body.put("location",location);}catch(Exception error){error(error);return;}
          run(()->api.request("POST","/api/mobile/appointments/"+job.optInt("id")+"/vehicle-release/",body),v->showList(true));
        });
      }).show();
  }
  void sendTransition(String target, JSONObject body, JSONObject job, JSONObject location) {
    try {
      body.put("status", target);
      body.put("version", job.getInt("version"));
      if (location != null)
        body.put("location", location);
    } catch (Exception e) {
      error(e);
      return;
    }
    run(() -> {
      JSONObject saved;
      if(job.optString("execution_mode").equals("joint")) {
        body.put("joint_from_state",job.optString("status"));
        if(target.equals("completed"))body.put("joint_base",object(vault.get(SharedCompletion.baseKey(vault,job.optInt("id")))));
      }
      saved=OfflineSync.submit(this,job,"transition",body,null);
      if (job.optString("status").equals("scheduled")) VehicleAuthorization.finished(this,job.optInt("id"));
      if (target.equals("completed")) HeldCompletion.clear(this);
      return saved;
    }, v -> {
      if (target.equals("completed")) {
        draftHandler.removeCallbacksAndMessages(null);
        persistDraft = null;
        vault.draft(job.optInt("id"), "");
      }
      JSONObject result = (JSONObject) v;
      if (!target.equals("completed")) {
        detail(result);
        return;
      }
      selected = result;
      String operation = result.optString("completion_operation");
      boolean pending = result.optBoolean("pending_sync") && !OfflineSync.completionReceived(operation);
      completionOperation = operation;
      completionMessage = "Atendimento #" + AppointmentIdentity.of(result) + " concluído.";
      completionDialog = new AlertDialog.Builder(this)
          .setTitle(pending ? "Conclusão salva no celular" : "Atendimento concluído")
          .setMessage(pending ? "O registro foi guardado. O servidor vai confirmar a conclusão pela sincronização."
              : completionMessage)
          .setCancelable(false)
          .setPositiveButton("OK", (dialog, which) -> {
            boolean confirmed = !pending || OfflineSync.completionReceived(operation);
            showList(true);
            if (confirmed && result.optString("delivery_choice", body.optString("report_delivery")).equals("whatsapp"))
              shareReport(result);
          }).create();
      completionDialog.setOnDismissListener(dialog -> {
        completionDialog = null;
        completionOperation = "";
      });
      completionDialog.show();
    });
  }
  void transition(String target, JSONObject body) {
    final JSONObject job = selected;
    new AlertDialog.Builder(this)
        .setTitle(status(target))
        .setMessage(
            job.optString("execution_mode").equals("joint") ? "Confirmar esta etapa para a equipe? O registro ficará guardado neste celular e será conciliado automaticamente com o servidor." : "Confirmar esta etapa? O horário e a localização serão guardados no celular e enviados ao sincronizar.")
        .setNegativeButton("Voltar", null)
        .setPositiveButton("Confirmar",
            (d, w) -> {
              JSONObject recent = HeldCompletion.recent(this, System.currentTimeMillis());
              sendTransition(target, body, job, recent);
              if (recent != null) return;
              Gps.capture(this, location -> {
                if (location == null) return;
                HeldCompletion.remember(this, location);
                network.execute(() -> {
                  try { OfflineSync.submit(MainActivity.this, job, "location", location, null); }
                  catch (Exception ignored) {}
                });
              }, 120000);
            })
        .show();
  }
  void finishForm() {
    if(!selected.optString("execution_mode").equals("joint")){renderFinishForm();return;}
    final int id=selected.optInt("id");
    run(()->{try{return api.request("GET","/api/appointments/"+id+"/joint-draft/",null,2500,3500);}catch(Exception e){if(OfflineSync.connectionError(e))return null;throw e;}},value->{
      if(value==null){sharedStartBase=object(vault.get(SharedCompletion.baseKey(vault,id)));renderFinishForm();return;}
      flushDraft();persistDraft=null;
      if(sharedCompletion!=null){sharedCompletion.close();sharedCompletion=null;}
      JSONObject data=(JSONObject)value;selected=data.getJSONObject("appointment");
      JSONObject remote=data.getJSONObject("fields"),local=object(vault.draft(id)),oldBase=object(vault.get(SharedCompletion.baseKey(vault,id)));
      JSONObject initial=SharedCompletion.copy(remote),base=SharedCompletion.copy(remote);
      Iterator<String> keys=remote.keys();while(keys.hasNext()){String key=keys.next();if(local.has(key)&&oldBase.has(key)&&!SharedCompletion.same(local.opt(key),oldBase.opt(key))){initial.put(key,local.opt(key));base.put(key,oldBase.opt(key));}}
      vault.draft(id,initial.toString());sharedStartBase=base;
      renderFinishForm();
    });
  }
  void renderFinishForm() {
    final int draftId=selected.optInt("id");
    JSONObject draft=object(vault.draft(draftId));
    JSONObject requirements = selected.optJSONObject("completion_requirements");
    if (requirements == null)
      requirements = new JSONObject();
    final JSONObject rules = requirements;
    screen("Concluir atendimento",
        "Atendimento #" + AppointmentIdentity.of(selected) + " · " + selected.optString("client_name"));
    finishVisible=true;
    button("‹  Voltar ao atendimento", () -> detail(selected));
    final TextView sharedStatus=selected.optString("execution_mode").equals("joint")?text("Preenchimento em conjunto · alterações são compartilhadas online.",13,false):null;
    final LinearLayout conflicts=new LinearLayout(this);conflicts.setOrientation(LinearLayout.VERTICAL);conflicts.setVisibility(View.GONE);
    if(sharedStatus!=null)page.addView(conflicts);
    Button photos=button("Fotos do atendimento",()->{flushDraft();photoHub(selected,true);});MobileUi.glyph(photos,android.R.drawable.ic_menu_gallery,MobileUi.blue(dark),20,false);
    text("Fotos mínimas: " + rules.optInt("minimum_photos", 1)
            + ". Envie as evidências antes de concluir.",
        14, false);
    EditText resolution = field(
        "Serviço realizado", draft.optString("resolution"), InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
    resolution.setMinLines(3);
    EditText notes = field("Observações internas (não enviadas ao cliente)", draft.optString("internal_notes"),
        InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
    EditText recipient = field("Nome de quem recebeu o serviço", draft.optString("recipient_name"),
        InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
    final boolean documentRequired = rules.optBoolean("require_recipient_document", true);
    Spinner documentType = choices(documentRequired ? "Documento do recebedor *" : "Documento do recebedor (opcional)", new String[] {"CPF", "RG", "CNPJ"});
    documentType.setSelection(draft.optInt("document_index",0));
    EditText document = field(documentRequired ? "Número do documento *" : "Número do documento (opcional)", draft.optString("recipient_document"), InputType.TYPE_CLASS_TEXT);
    JSONArray checks = rules.optJSONArray("checklist");
    Map<String, ChecklistAnswer> answers = new LinkedHashMap<>();
    if (checks != null && checks.length() > 0) {
      int checklistStart=page.getChildCount();
      text("Checklist de conclusão",18,true);
      text("Responda cada pergunta. Itens obrigatórios precisam de Sim.",14,false).setTextColor(muted());
      for (int i = 0; i < checks.length(); i++) {
        JSONObject check = checks.optJSONObject(i);
        String question=check.optString("label");
        text((i+1)+". "+question,16,true);
        text(check.optBoolean("required") ? "Obrigatório" : "Opcional",13,false).setTextColor(muted());
        ChecklistAnswer answer=new ChecklistAnswer(this,question,font,textColor(),muted(),Color.rgb(242,140,40));
        LinearLayout.LayoutParams spacing=new LinearLayout.LayoutParams(-1,-2);
        spacing.topMargin=dp(4);spacing.bottomMargin=dp(12);
        page.addView(answer,spacing);
        answers.put(check.optString("id"),answer);
      }
      LinearLayout checklistArea=new LinearLayout(this);
      checklistArea.setOrientation(LinearLayout.VERTICAL);
      checklistArea.setPadding(dp(14),dp(14),dp(14),dp(14));
      checklistArea.setContentDescription("Área do checklist de conclusão");
      GradientDrawable checklistBorder=new GradientDrawable();
      checklistBorder.setColor(Color.TRANSPARENT);
      checklistBorder.setCornerRadius(dp(8));
      checklistBorder.setStroke(dp(1),dark ? Color.rgb(79,104,133) : Color.rgb(152,170,192));
      checklistArea.setBackground(checklistBorder);
      while(page.getChildCount()>checklistStart) {
        View child=page.getChildAt(checklistStart);
        page.removeView(child);checklistArea.addView(child);
      }
      LinearLayout.LayoutParams checklistSpacing=new LinearLayout.LayoutParams(-1,-2);
      checklistSpacing.topMargin=dp(12);checklistSpacing.bottomMargin=dp(16);
      page.addView(checklistArea,checklistSpacing);
    }
    text(rules.optBoolean("require_signature", true) ? "Assinatura do recebedor *"
                                                     : "Assinatura do recebedor (opcional)",
        15, true);
    final String[] draftSignature = {draft.optString("signature")};
    final TextView[] signatureState={null};
    button("⛶  Assinar em tela cheia", () -> fullSignature(draftSignature[0], encoded -> {draftSignature[0]=encoded;signatureState[0].setText(encoded.isEmpty()?"Assinatura não coletada":"✓ Assinatura já coletada");flushDraft();}));
    signatureState[0]=text(draftSignature[0].isEmpty()?"Assinatura não coletada":"✓ Assinatura já coletada",12,false);
    signatureState[0].setTextColor(muted());
    final Spinner delivery=selected.optString("delivery_mode").equals("ask")?choices("Ordem de Serviço do cliente",new String[]{"Selecione","E-mail do cliente","WhatsApp / compartilhar","Não enviar"}):null;
    if(selected.optString("delivery_mode").equals("email"))text("Envio automático da ordem de serviço do cliente por e-mail.",13,false);
    final LinearLayout emailArea=new LinearLayout(this);emailArea.setOrientation(LinearLayout.VERTICAL);page.addView(emailArea,new LinearLayout.LayoutParams(-1,-2));
    LinearLayout emailParent=page;page=emailArea;
    final EditText reportEmail=field("E-mail de destino da O.S.",draft.optString("report_email",selected.optString("client_email")),InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
    final Spinner emailScope=choices("Aplicar este endereço",new String[]{"Somente nesta O.S.","Atualizar permanentemente no cliente"});
    emailScope.setSelection(draft.optInt("email_scope_index",0));
    reportEmail.setEnabled(can("update_client_contacts"));emailScope.setEnabled(can("update_client_contacts"));
    text("O endereço temporário não altera o cadastro. Toda alteração fica registrada para conferência no web.",12,false).setTextColor(muted());
    page=emailParent;
    final int[] contactVersion={draft.optInt("client_contact_version",selected.optInt("client_contact_version"))};
    Runnable showEmail=()->emailArea.setVisibility((delivery==null?selected.optString("delivery_mode").equals("email"):delivery.getSelectedItemPosition()==1)?View.VISIBLE:View.GONE);
    showEmail.run();
    if(selected.optString("delivery_mode").equals("none"))text("Ordem de Serviço do cliente: envio desativado no cadastro.",13,false);
    text("O envio da ordem de serviço interna segue a configuração da empresa, independentemente da escolha acima.",12,false).setTextColor(muted());
    if(selected.optString("delivery_mode").equals("whatsapp"))text("Após concluir, confirme o destinatário e o envio do PDF no WhatsApp.",13,false);
    if(delivery!=null)delivery.setSelection(draft.optInt("delivery_index",0));
    JSONObject priorAnswers=draft.optJSONObject("answers");
    for(Map.Entry<String,ChecklistAnswer> e:answers.entrySet())if(priorAnswers!=null)e.getValue().selection(priorAnswers.optInt(e.getKey()));
    FormState formState=()->{JSONObject a=json();for(Map.Entry<String,ChecklistAnswer> e:answers.entrySet())try{a.put(e.getKey(),e.getValue().selection());}catch(Exception ignored){}return json("resolution",resolution.getText().toString(),"internal_notes",notes.getText().toString(),"recipient_name",recipient.getText().toString(),"recipient_document",document.getText().toString().trim(),"document_index",documentType.getSelectedItemPosition(),"signature",draftSignature[0],"answers",a,"delivery_index",delivery==null?0:delivery.getSelectedItemPosition(),"report_email",reportEmail.getText().toString().trim(),"email_scope_index",emailScope.getSelectedItemPosition(),"client_contact_version",contactVersion[0]);};
    Runnable saveDraft=()->{vault.draft(draftId,formState.get().toString());if(sharedCompletion!=null)sharedCompletion.changed();};
    persistDraft = saveDraft;
    for(EditText input:new EditText[]{resolution,notes,recipient,document,reportEmail})input.addTextChangedListener(new android.text.TextWatcher(){public void beforeTextChanged(CharSequence c,int a,int count,int after){}public void onTextChanged(CharSequence c,int start,int before,int count){draftHandler.removeCallbacks(saveDraft);draftHandler.postDelayed(saveDraft,350);}public void afterTextChanged(android.text.Editable e){}});
    android.widget.AdapterView.OnItemSelectedListener changed=new android.widget.AdapterView.OnItemSelectedListener(){public void onItemSelected(android.widget.AdapterView<?> p,View v,int pos,long id){saveDraft.run();}public void onNothingSelected(android.widget.AdapterView<?> p){}};
    documentType.setOnItemSelectedListener(changed);for(ChecklistAnswer answer:answers.values())answer.onChange(saveDraft);
    emailScope.setOnItemSelectedListener(changed);
    if(delivery!=null)delivery.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener(){public void onItemSelected(android.widget.AdapterView<?> p,View v,int pos,long id){showEmail.run();saveDraft.run();}public void onNothingSelected(android.widget.AdapterView<?> p){}});
    if(sharedStatus!=null) {
      sharedCompletion=new SharedCompletion(this,api,draftId,sharedStartBase,selected.optInt("version"),new SharedCompletion.Form(){
        public JSONObject read(){return formState.get();}
        public void apply(JSONObject fields){
          EditText[] inputs={resolution,notes,recipient,document};String[] keys={"resolution","internal_notes","recipient_name","recipient_document"};
          for(int i=0;i<inputs.length;i++)if(!inputs[i].getText().toString().equals(fields.optString(keys[i])))inputs[i].setText(fields.optString(keys[i]));
          if(documentType.getSelectedItemPosition()!=fields.optInt("document_index"))documentType.setSelection(fields.optInt("document_index"));
          if(delivery!=null&&delivery.getSelectedItemPosition()!=fields.optInt("delivery_index"))delivery.setSelection(fields.optInt("delivery_index"));
          if(fields.has("report_email")&&!reportEmail.getText().toString().equals(fields.optString("report_email")))reportEmail.setText(fields.optString("report_email"));
          if(fields.has("email_scope_index")&&emailScope.getSelectedItemPosition()!=fields.optInt("email_scope_index"))emailScope.setSelection(fields.optInt("email_scope_index"));
          if(fields.has("client_contact_version"))contactVersion[0]=fields.optInt("client_contact_version");
          showEmail.run();
          JSONObject values=fields.optJSONObject("answers");for(Map.Entry<String,ChecklistAnswer> answer:answers.entrySet()){int n=values==null?0:values.optInt(answer.getKey());if(answer.getValue().selection()!=n)answer.getValue().selection(n);}
          draftSignature[0]=fields.optString("signature");signatureState[0].setText(draftSignature[0].isEmpty()?"Assinatura não coletada":"✓ Assinatura já coletada");saveDraft.run();
        }
        public void appointment(JSONObject job){selected=job;}
        public void message(String message,boolean conflict){sharedStatus.setText(message);conflicts.setVisibility(conflict?View.VISIBLE:View.GONE);}
        public void ended(JSONObject job){saveDraft.run();persistDraft=null;detail(job);alert("Este atendimento foi encerrado por outro técnico. Seu rascunho local foi preservado para conferência.");}
      });
      for(String label:new String[]{"Ver preenchimento compartilhado","Confirmar uso do meu preenchimento"}) {
        Button action=new Button(this);action.setText(label);action.setAllCaps(false);conflicts.addView(action);
        action.setOnClickListener(v->new AlertDialog.Builder(this).setTitle("Resolver alteração simultânea")
          .setMessage(label.startsWith("Ver")?"Carregar a versão compartilhada? Uma cópia do seu rascunho local será preservada.":"Enviar os seus campos alterados no lugar da versão compartilhada exibida no último conflito? Novas alterações simultâneas continuam protegidas.")
          .setNegativeButton("Voltar",null).setPositiveButton("Confirmar",(d,w)->{vault.put("joint_conflict_backup_"+SharedCompletion.baseKey(vault,draftId),formState.get().toString());if(sharedCompletion!=null){if(label.startsWith("Ver"))sharedCompletion.useRemote();else sharedCompletion.keepLocal();}}).show());
      }
    }
    Runnable complete=() -> {
      saveDraft.run();
      LinkedHashMap<String, Runnable> missing = new LinkedHashMap<>();
      if (checks != null) for (int index = 0; index < checks.length(); index++) {
        JSONObject check = checks.optJSONObject(index);
        ChecklistAnswer answer = answers.get(check.optString("id"));
        if (answer.selection() == 0 || check.optBoolean("required") && answer.selection() != 1) {
          String question = check.optString("label");
          missing.put(question, () -> new AlertDialog.Builder(this).setTitle(question)
              .setSingleChoiceItems(new String[]{"Sim", "Não"}, answer.selection() - 1, (dialog, choice) -> {
                answer.selection(choice + 1);
                saveDraft.run();
                dialog.dismiss();
              }).setNegativeButton("Voltar", null).show());
        }
      }
      JSONObject photoCounts = MobileUi.completionPhotos(selected);
      int registeredPhotos = 0;
      for (String category : new String[]{"before", "during", "after", "document"})
        registeredPhotos += photoCounts.optInt(category);
      boolean missingSpecificPhoto = false;
      for (String category : new String[]{"before", "after"}) {
        if (rules.optBoolean("require_" + category + "_photo") && photoCounts.optInt(category) == 0) {
          missingSpecificPhoto = true;
          String photoStep = category;
          missing.put("Adicionar foto " + (category.equals("before") ? "antes do atendimento" : "depois do atendimento"),
              () -> photoHub(selected, true, photoStep));
        }
      }
      if (!missingSpecificPhoto && Math.max(selected.optInt("photo_count"), registeredPhotos) < rules.optInt("minimum_photos", 0))
        missing.put("Completar fotos obrigatórias", () -> photoHub(selected, true));
      JSONArray pendingCharges = selected.optJSONArray("charges");
      if (pendingCharges != null) for (int index = 0; index < pendingCharges.length(); index++) {
        JSONObject charge = pendingCharges.optJSONObject(index);
        if (!charge.optBoolean("collected") && charge.isNull("not_received_at"))
          missing.put(charge.optString("label") + " · R$ " + charge.optString("amount"),
              () -> answerFinishCollection(charge));
      }
      if (resolution.getText().toString().trim().length() < 5 || resolution.length() > 20000)
        missing.put("Serviço realizado", () -> editFinishText("Serviço realizado", resolution, saveDraft));
      if (notes.length() > 20000)
        missing.put("Observações internas", () -> editFinishText("Observações internas", notes, saveDraft));
      if (recipient.getText().toString().trim().length() < 2 || recipient.length() > 150)
        missing.put("Nome do recebedor", () -> editFinishText("Nome do recebedor", recipient, saveDraft));
      String documentValue = document.getText().toString().trim();
      if (!Documents.validForCompletion(documentType.getSelectedItem().toString(), documentValue, documentRequired))
        missing.put("Documento do recebedor", () -> editFinishDocument(documentType, document, saveDraft));
      if (rules.optBoolean("require_signature", true) && draftSignature[0].isEmpty())
        missing.put("Assinatura", () -> fullSignature(draftSignature[0], encoded -> {
          draftSignature[0] = encoded;
          signatureState[0].setText(encoded.isEmpty() ? "Assinatura não coletada" : "✓ Assinatura já coletada");
          saveDraft.run();
        }));
      if (delivery != null && delivery.getSelectedItemPosition() == 0)
        missing.put("Envio da ordem de serviço", () -> delivery.performClick());
      String deliveryChoice = delivery == null ? selected.optString("delivery_mode", "none")
          : new String[]{"none", "email", "whatsapp", "none"}[delivery.getSelectedItemPosition()];
      if (deliveryChoice.equals("email") && !android.util.Patterns.EMAIL_ADDRESS.matcher(reportEmail.getText().toString().trim()).matches())
        missing.put("E-mail da ordem de serviço", () -> {
          if (reportEmail.isEnabled()) editFinishText("E-mail da ordem de serviço", reportEmail, saveDraft);
          else alert("Peça à gerência para corrigir o e-mail no cadastro deste cliente.");
        });
      if (!missing.isEmpty()) {
        ArrayList<Runnable> actions = new ArrayList<>(missing.values());
        ChoiceDialog.show(this, dark, "Falta preencher antes de concluir", null, missing.keySet().toArray(new String[0]), (dialog, index) -> actions.get(index).run(), "Cancelar", (dialog, which) -> detail(selected));
        return;
      }
      try {
        JSONObject checkAnswers = new JSONObject();
        for (Map.Entry<String, ChecklistAnswer> entry : answers.entrySet())
          checkAnswers.put(entry.getKey(), entry.getValue().selection() == 1);
        String sign = draftSignature[0];
        transition("completed",
            json("resolution", resolution.getText().toString(), "internal_notes",
                notes.getText().toString(), "recipient_name", recipient.getText().toString(),
                "document_type", documentValue.isEmpty() ? "" : documentType.getSelectedItem().toString(), "recipient_document",
                documentValue, "signature", sign, "checklist_answers",
                checkAnswers,"report_delivery",deliveryChoice,"report_email",deliveryChoice.equals("email")?reportEmail.getText().toString().trim():JSONObject.NULL,"report_email_scope",emailScope.getSelectedItemPosition()==1?"permanent":"once","client_contact_version",contactVersion[0]));
      } catch (Exception e) {
        error(e);
      }
    };
    primary(button("Confirmar conclusão",()->{if(sharedCompletion!=null)sharedCompletion.sync(complete);else complete.run();}));
  }
  void editFinishText(String label, EditText destination, Runnable saveDraft) {
    EditText input = new EditText(this);
    input.setInputType(destination.getInputType());
    input.setText(destination.getText());
    input.setSelection(input.length());
    LinearLayout box = new LinearLayout(this);
    box.setPadding(dp(20), dp(8), dp(20), 0);
    box.addView(input, new LinearLayout.LayoutParams(-1, -2));
    AlertDialog dialog = new AlertDialog.Builder(this).setTitle(label).setView(box)
        .setNegativeButton("Voltar", null).setPositiveButton("Salvar", (d, which) -> {
          destination.setText(input.getText().toString());
          saveDraft.run();
        }).create();
    input.requestFocus();
    if (dialog.getWindow() != null)
      dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
    dialog.show();
  }

  void editFinishDocument(Spinner originalType, EditText originalNumber, Runnable saveDraft) {
    Spinner type = new Spinner(this);
    type.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, new String[]{"CPF", "RG", "CNPJ"}));
    type.setSelection(originalType.getSelectedItemPosition());
    EditText number = new EditText(this);
    number.setHint("Número do documento");
    number.setInputType(InputType.TYPE_CLASS_TEXT);
    number.setText(originalNumber.getText());
    LinearLayout box = distanceBox();
    box.addView(type, new LinearLayout.LayoutParams(-1, -2));
    box.addView(number, new LinearLayout.LayoutParams(-1, -2));
    new AlertDialog.Builder(this).setTitle("Documento do recebedor").setView(box)
        .setNegativeButton("Voltar", null).setPositiveButton("Salvar", (d, which) -> {
          originalType.setSelection(type.getSelectedItemPosition());
          originalNumber.setText(number.getText().toString());
          saveDraft.run();
        }).show();
  }

  void answerFinishCollection(JSONObject charge) {
    if (!can("confirm_collection")) {
      alert("Peça a um usuário com permissão de cobrança para registrar o recebimento.");
      return;
    }
    JSONObject job = selected;
    new AlertDialog.Builder(this)
        .setTitle("Recebeu R$ " + charge.optString("amount") + "?")
        .setMessage(charge.optString("label"))
        .setNegativeButton("Voltar", null)
        .setNeutralButton("Não recebi", (d, w) -> saveFinishCollection(job, charge, false))
        .setPositiveButton("Recebi", (d, w) -> saveFinishCollection(job, charge, true)).show();
  }

  void saveFinishCollection(JSONObject job, JSONObject charge, boolean collected) {
    JSONObject payload = collected ? json("id", charge.optInt("id"), "collected", true)
        : json("id", charge.optInt("id"), "collected", false, "not_received", true);
    run(() -> OfflineSync.submit(this, job, "collection", payload, null), saved -> {
      selected = (JSONObject) saved;
      updateSyncStatus();
    });
  }

  void photoSource() {
    if (selected == null || !can("add_attachments") || !canExecute(selected)) return;
    if (!OfflineStore.canAddPhoto(selected)) {
      alert("Inicie o atendimento antes de adicionar foto.");
      return;
    }
    vault.put("return_finish",String.valueOf(finishVisible||photoHubVisible&&photoHubFromFinish));
    vault.put("return_photos",String.valueOf(photoHubVisible));
    if (!can("gallery_photos")) { startCamera(); return; }
    ChoiceDialog.show(this, dark, "Adicionar foto", null, new String[] {"Tirar foto com a câmera", "Escolher fotos da galeria"},
            (d, which) -> {
              if (which == 0) {
                startCamera();
              } else {
                vault.put("pending_photo",json("appointment",photoAppointment,"category",photoCategory,"source","gallery").toString());
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                                  .setType("image/*")
                                  .addCategory(Intent.CATEGORY_OPENABLE)
                                  .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                  startActivityForResult(pick, 32);
                } catch (ActivityNotFoundException e) {
                  alert("Nenhuma galeria disponível para escolher fotos.");
                }
              }
            }, "Voltar", null);
  }
  void startCamera() {
    try {
      photo = new File(getFilesDir(), "photo-" + System.currentTimeMillis() + ".jpg");
      Uri uri = Uri.parse("content://"+getPackageName()+".photo/" + photo.getName());
      Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, uri)
        .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
      intent.setClipData(ClipData.newRawUri("foto", uri));
      vault.put("pending_photo",json("file",photo.getName(),"appointment",photoAppointment,"category",photoCategory,"source","camera").toString());
      startActivityForResult(intent,31);
    } catch(Exception error) {
      error(new IOException(can("gallery_photos") ? "Câmera indisponível. Você pode escolher uma imagem do celular." : "Câmera indisponível. Verifique o aplicativo de câmera; importação da galeria não está liberada para seu usuário."));
    }
  }
  Bitmap photoBitmap(Uri uri, int maxDimension) throws Exception {
    BitmapFactory.Options options=new BitmapFactory.Options();
    options.inJustDecodeBounds=true;
    try(InputStream input=getContentResolver().openInputStream(uri)) {BitmapFactory.decodeStream(input,null,options);}
    if(options.outWidth<=0 || options.outHeight<=0)throw new IOException("Imagem inválida.");
    options.inSampleSize=1;
    while(Math.max(options.outWidth,options.outHeight)/options.inSampleSize>maxDimension)options.inSampleSize*=2;
    options.inJustDecodeBounds=false;
    Bitmap bitmap;
    try(InputStream input=getContentResolver().openInputStream(uri)){bitmap=BitmapFactory.decodeStream(input,null,options);}
    if(bitmap==null)throw new IOException("Não foi possível abrir a foto.");
    int orientation=1;
    try(InputStream input=getContentResolver().openInputStream(uri)) {
      orientation=new androidx.exifinterface.media.ExifInterface(input).getAttributeInt(androidx.exifinterface.media.ExifInterface.TAG_ORIENTATION,1);
    }catch(IOException ignored){}
    Matrix transform=new Matrix();
    switch(orientation) {
      case 2: transform.setScale(-1,1); break;
      case 3: transform.setRotate(180); break;
      case 4: transform.setScale(1,-1); break;
      case 5: transform.setRotate(90); transform.postScale(-1,1); break;
      case 6: transform.setRotate(90); break;
      case 7: transform.setRotate(-90); transform.postScale(-1,1); break;
      case 8: transform.setRotate(-90); break;
    }
    Bitmap rotated=Bitmap.createBitmap(bitmap,0,0,bitmap.getWidth(),bitmap.getHeight(),transform,true);
    if(rotated!=bitmap)bitmap.recycle();
    return rotated;
  }
  void discardCapturedPhoto(File captured) {
    if(captured!=null && captured.getParentFile().equals(getFilesDir()) && captured.getName().matches("photo-[0-9]+\\.jpg"))captured.delete();
    if(photo==captured)photo=null;
    vault.put("pending_photo","");
    vault.put("return_finish","");
  }
  void reviewPhoto(Uri uri, boolean camera) {
    final File captured=camera?photo:null;
    run(() -> photoBitmap(uri,1000), value -> {
      Bitmap bitmap=(Bitmap)value;
      ImageView image=new ImageView(this);
      image.setImageBitmap(bitmap);image.setScaleType(ImageView.ScaleType.FIT_CENTER);
      image.setContentDescription("Prévia da foto antes do envio");
      image.setLayoutParams(new android.view.ViewGroup.LayoutParams(-1, Math.min(dp(300),getResources().getDisplayMetrics().heightPixels/2)));
      AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Conferir foto · " + (photoCategory.equals("before")?"Início":photoCategory.equals("during")?"Durante":"Depois"))
        .setView(image).setPositiveButton("Manter",(d,w)->uploadPhoto(uri))
        .setNeutralButton(camera?"Tirar outra":"Escolher outra",(d,w)->{
          // Preserve the conclusion return marker when retaking.
          String returning=vault.get("return_finish");discardCapturedPhoto(captured);vault.put("return_finish",returning);
          if(camera)startCamera();else photoSource();
        }).setNegativeButton("Cancelar",(d,w)->discardCapturedPhoto(captured)).create();
      dialog.setOnCancelListener(d->discardCapturedPhoto(captured));
      dialog.setOnDismissListener(d->{image.setImageDrawable(null);bitmap.recycle();});
      dialog.show();
    });
  }
  @Override
  protected void onActivityResult(int request, int result, Intent data) {
    super.onActivityResult(request, result, data);
    if(request==62){
      String key="fleet-execution-"+NotificationRoutes.account(vault);JSONObject pending=object(vault.get(key));vault.put(key,"");
      try{JSONObject job=OfflineStore.get(this).job(pending.optInt("job"));if(job==null)job=pending.optJSONObject("snapshot");if(job==null){showList(false);return;}selected=job;detail(job);if(result==RESULT_OK&&data!=null&&job.optString("status").equals("scheduled"))transition(pending.optString("target"),vehicleEvidence(pending.optJSONObject("evidence") == null ? json() : pending.optJSONObject("evidence"),data.getIntExtra("vehicle",0)));}
      catch(Exception e){error(e);}return;
    }
    if(request==73){user=object(vault.get("user"));return;}
    if(request==61){listVisible=false;showList(false);return;}
    if (request == 40) {
      if (Build.VERSION.SDK_INT >= 26 && getPackageManager().canRequestPackageInstalls())
        AppUpdates.install(this);
      else
        alert(
            "Instalação não autorizada. Permita atualizações para este app e tente novamente.");
      return;
    }
    if (result != RESULT_OK) {
      if(request==31) {
        JSONObject pending=object(vault.get("pending_photo"));
        String name=pending.optString("file");
        if(name.matches("photo-[0-9]+\\.jpg"))discardCapturedPhoto(new File(getFilesDir(),name));
      }
      return;
    }
    if (request == 31) {
      JSONObject pending = object(vault.get("pending_photo"));
      photo = new File(getFilesDir(), pending.optString("file"));
      photoAppointment = pending.optInt("appointment");
      photoCategory = pending.optString("category", "before");
      reviewPhoto(Uri.fromFile(photo),true);
    }
    if (request == 32 && data != null) {
      if(!can("gallery_photos")){alert("Importação da galeria não está liberada para seu usuário.");return;}
      JSONObject pending=object(vault.get("pending_photo"));
      photoAppointment=pending.optInt("appointment",photoAppointment);photoCategory=pending.optString("category",photoCategory);
      photo=null;
      java.util.LinkedHashSet<Uri> images = new java.util.LinkedHashSet<>();
      ClipData clips = data.getClipData();
      if (clips != null) {
        for (int i = 0; i < clips.getItemCount(); i++) {
          Uri uri = clips.getItemAt(i).getUri();
          if (uri != null) images.add(uri);
        }
      }
      if (data.getData() != null) images.add(data.getData());
      if (images.isEmpty()) {
        alert("A galeria não retornou nenhuma foto.");
        return;
      }
      if (images.size() == 1) reviewPhoto(images.iterator().next(), false);
      else enqueueGalleryPhotos(images, photoAppointment, photoCategory);

    }
  }
  void enqueueGalleryPhotos(java.util.Set<Uri> images, int appointment, String category) {
    final JSONObject fallback = selected;
    final boolean fromFinish = "true".equals(vault.get("return_finish"));
    final boolean fromHub = "true".equals(vault.get("return_photos"));
    run(() -> {
      OfflineStore store = OfflineStore.get(this);
      JSONObject job = store.job(appointment);
      if (job == null && fallback != null && fallback.optInt("id") == appointment) job = fallback;
      if (job == null) throw new IOException("Atendimento não encontrado.");
      int saved = 0;
      for (Uri image : images) {
        try {
          PhotoPreparation.Prepared prepared = PhotoPreparation.prepare(this, image);
          JSONObject latest = store.job(appointment);
          job = OfflineSync.submitPhoto(this, latest == null ? job : latest,
              json("category", category, "description", "", "source", "gallery"), prepared);
          saved++;
        } catch (Exception ignored) {
          // A photo that could not be read must not discard the others in the batch.
        }
      }
      return json("job", job, "saved", saved);
    }, result -> {
      JSONObject batch = (JSONObject) result;
      selected = batch.getJSONObject("job");
      vault.put("pending_photo", "");
      vault.put("return_finish", "");
      if (fromHub) photoHub(selected, fromFinish);
      else if (fromFinish) finishForm();
      else detail(selected);
      int saved = batch.getInt("saved");
      banner.setText(saved + " de " + images.size() + " fotos guardadas para sincronizar."
          + (saved == images.size() ? "" : " Selecione novamente as fotos que faltaram."));
    });
  }

  void uploadPhoto(Uri uri) {
    if (uri == null)
      return;
    JSONObject pending = object(vault.get("pending_photo"));
    EditText input = dialogInput(pending.optString("description"), "Descrição da foto (opcional)", 500);
    new AlertDialog.Builder(this).setTitle("Enviar foto").setView(input)
      .setNegativeButton("Cancelar",null).setPositiveButton("Enviar",(d,w) -> {
        try { pending.put("description",input.getText().toString()); vault.put("pending_photo",pending.toString()); }
        catch(Exception error){error(error);return;}
        sendPhoto(uri,input.getText().toString());
      }).show();
  }
  void sendPhoto(Uri uri, String description) {
    final int id = photoAppointment;
    final String category = photoCategory;
    final String source=object(vault.get("pending_photo")).optString("source","camera");
    run(
        ()
            -> {
          PhotoPreparation.Prepared prepared=PhotoPreparation.prepare(this,uri);
          JSONObject local=OfflineStore.get(this).job(id);if(local==null)local=selected;
          return OfflineSync.submitPhoto(this,local,json("category",category,"description",description,"source",source),prepared);
        },
        v -> {
          if (photo != null && photo.exists())
            photo.delete();
          vault.put("pending_photo", "");
          if(v instanceof JSONObject){selected=(JSONObject)v;if("true".equals(vault.get("return_photos")))photoHub(selected,"true".equals(vault.get("return_finish")));else if("true".equals(vault.get("return_finish")))finishForm();else detail(selected);}
          vault.put("return_finish","");
          banner.setText(selected.optBoolean("pending_sync")?"Foto guardada no celular; aguardando sincronização.":"Foto enviada e confirmada pelo servidor.");
        });
  }
  void editAppointment() {
    if(!onlineEditReady(selected))return;
    JSONObject job = selected;
    screen("Alterar atendimento #" + AppointmentIdentity.of(job),
        "Alterações dependem das permissões liberadas pelo gerente.");
    button("‹  Voltar", () -> detail(job));
    EditText description = can("edit_appointments")
        ? field("Solicitação do cliente", job.optString("description"),
              InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE)
        : null;
    Calendar chosen = Calendar.getInstance(AgendaTime.zone());
    final boolean[] rescheduled = {false};
    if (can("reschedule_appointments"))
      button("Escolher nova data e horário",
          ()
              -> new DatePickerDialog(this,
                  (picker, y, m, d)
                      -> {
                    chosen.set(y, m, d);
                    new TimePickerDialog(this, (time, h, minute) -> {
                      chosen.set(Calendar.HOUR_OF_DAY, h);
                      chosen.set(Calendar.MINUTE, minute);
                      chosen.set(Calendar.SECOND, 0);
                      chosen.set(Calendar.MILLISECOND, 0);
                      rescheduled[0] = true;
                      banner.setText("Novo início: " + date(Gps.iso(chosen.getTimeInMillis())));
                    }, 9, 0, true).show();
                  },
                  chosen.get(Calendar.YEAR), chosen.get(Calendar.MONTH),
                  chosen.get(Calendar.DAY_OF_MONTH))
                  .show());
    EditText duration = can("reschedule_appointments")
        ? field("Duração após reagendar (minutos)", "60", InputType.TYPE_CLASS_NUMBER)
        : null;
    primary(button("Salvar alterações", () -> {
      try {
        JSONObject body = json("version", job.optInt("version"));
        if (description != null)
          body.put("description", description.getText().toString());
        if (rescheduled[0]) {
          body.put("starts_at", Gps.iso(chosen.getTimeInMillis()));
          body.put("ends_at",
              Gps.iso(chosen.getTimeInMillis()
                  + Integer.parseInt(duration.getText().toString()) * 60000L));
        }
        run(()
                -> api.request("PATCH", "/api/appointments/" + job.optInt("id") + "/", body),
            v -> detail((JSONObject) v));
      } catch (Exception e) {
        error(e);
      }
    }));
  }
  void correctAppointment(boolean undo) {
    if(selected!=null&&selected.optBoolean("pending_sync")&&!onlineEditReady(selected))return;
    JSONObject job=selected;boolean closed=job.optString("status").equals("completed");
    screen((undo?"Desfazer início":"Corrigir atendimento")+" #"+AppointmentIdentity.of(job),undo?"Volta a Agendado. O início incorreto é preservado no histórico.":closed?"Corrige o texto com revisão, sem alterar horários, valores, assinatura ou reenviar ordens de serviço.":"O técnico receberá uma notificação das novas instruções.");
    button("‹  Voltar",()->detail(job));
    EditText description=undo?null:field("O que deve ser feito",job.optString("description"),InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE);
    EditText resolution=undo||!closed?null:field("Serviço realizado",job.optString("resolution"),InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE);
    EditText notes=undo?null:field("Observações internas",job.optString("internal_notes"),InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE);
    EditText reason=field("Motivo da alteração","",InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE);
    primary(button(undo?"Confirmar retorno a agendado":"Salvar correção",()->{
      if(reason.getText().toString().trim().length()<5){alert("Informe o motivo da alteração (mínimo 5 caracteres).");return;}
      JSONObject body=json("version",job.optInt("version"),"reason",reason.getText().toString());
      if(!undo){try{body.put("description",description.getText().toString());body.put("internal_notes",notes.getText().toString());if(resolution!=null)body.put("resolution",resolution.getText().toString());}catch(Exception error){error(error);return;}}
      Runnable save=()->run(()->api.request("POST","/api/appointments/"+job.optInt("id")+"/"+(undo?"undo_start":"correct")+"/",body),v->{if(undo){vault.draft(job.optInt("id"),"");persistDraft=null;}detail((JSONObject)v);});
      JSONObject location=HeldCompletion.recent(this,System.currentTimeMillis());
      try{if(undo&&location!=null)body.put("location",location);}catch(Exception error){error(error);return;}
      save.run();
    }));
  }
  interface SignatureAccepted {void accept(String encoded);}
  Dialog fullSignature(SignatureView original) {return fullSignature(original.encode(),original::replace);}
  Dialog fullSignature(String existing, SignatureAccepted accepted) {
    int orientation=getRequestedOrientation();
    Dialog dialog=new Dialog(this, dark ? R.style.AppThemeDark : R.style.AppTheme);
    dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
    dialog.setCanceledOnTouchOutside(false);
    LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);box.setPadding(dp(12),dp(8),dp(12),dp(8));box.setBackgroundColor(background());
    LinearLayout tools=new LinearLayout(this);tools.setGravity(Gravity.CENTER_VERTICAL);
    TextView title=new TextView(this);title.setText("Assinatura do recebedor");title.setTextColor(textColor());title.setTypeface(font);title.setTextSize(18);tools.addView(title,new LinearLayout.LayoutParams(0,-2,1));
    SignatureView pad=new SignatureView(this);pad.restore(existing);
    for(String label:new String[]{"Cancelar","Limpar","Aceitar"}){
      Button action=new Button(this);action.setText(label);action.setAllCaps(false);action.setTextColor(textColor());action.setTypeface(font);action.setMinHeight(dp(48));tools.addView(action,new LinearLayout.LayoutParams(-2,-2));
      action.setOnClickListener(v->{if(label.equals("Cancelar"))dialog.dismiss();else if(label.equals("Limpar"))pad.clear();else {accepted.accept(pad.encode());dialog.dismiss();}});
    }
    box.addView(tools);box.addView(pad,new LinearLayout.LayoutParams(-1,0,1));dialog.setContentView(box);
    dialog.setOnDismissListener(d->{signatureDialog=null;setRequestedOrientation(orientation);});
    signatureDialog=dialog;
    dialog.show();dialog.getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,WindowManager.LayoutParams.FLAG_FULLSCREEN);dialog.getWindow().setLayout(-1,-1);
    setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
    return dialog;
  }
  AlertDialog customerDialog(String title,String[] rows,DialogInterface.OnClickListener selected) {
    View focus=getCurrentFocus();
    if(focus!=null) {
      getSystemService(android.view.inputmethod.InputMethodManager.class).hideSoftInputFromWindow(focus.getWindowToken(),0);
      focus.clearFocus();
    }
    BaseAdapter adapter=new BaseAdapter() {
      public int getCount(){return rows.length;}
      public String getItem(int position){return rows[position];}
      public long getItemId(int position){return position;}
      public View getView(int position,View recycled,ViewGroup parent) {
        LinearLayout row;
        if(recycled instanceof LinearLayout)row=(LinearLayout)recycled;
        else {
          row=new LinearLayout(MainActivity.this);row.setOrientation(LinearLayout.VERTICAL);
          row.setPadding(dp(20),dp(14),dp(20),dp(14));row.setMinimumHeight(dp(80));
          TextView name=new TextView(MainActivity.this);name.setTypeface(font,Typeface.BOLD);name.setTextSize(15);name.setTextColor(textColor());name.setLineSpacing(dp(2),1);
          TextView address=new TextView(MainActivity.this);address.setTypeface(font);address.setTextSize(14);address.setTextColor(muted());address.setLineSpacing(dp(2),1);
          row.addView(name,new LinearLayout.LayoutParams(-1,-2));
          LinearLayout.LayoutParams addressLayout=new LinearLayout.LayoutParams(-1,-2);addressLayout.topMargin=dp(6);row.addView(address,addressLayout);
        }
        String[] parts=getItem(position).split("\n",2);
        ((TextView)row.getChildAt(0)).setText(parts[0]);
        ((TextView)row.getChildAt(1)).setText(parts.length>1?parts[1]:"Endereço não informado");
        return row;
      }
    };
    AlertDialog.Builder builder=new AlertDialog.Builder(this).setTitle(title).setNegativeButton("Fechar",null);
    if(rows.length==0)builder.setMessage("Nenhum cliente encontrado.");else builder.setAdapter(adapter,selected);
    AlertDialog dialog=builder.create();
    customerPicker=dialog;
    dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
    dialog.show();
    if(rows.length>0) {
      ListView list=dialog.getListView();list.setBackgroundColor(background());
      list.setDivider(new android.graphics.drawable.ColorDrawable(dark ? Color.rgb(101,128,158):Color.rgb(167,184,203)));list.setDividerHeight(dp(2));
    }
    return dialog;
  }
  void pendingBookingDetail(JSONObject job) {
    screen("Agendamento pendente", "Ainda não confirmado no servidor.");
    button("‹  Meus atendimentos", () -> showList(false));
    text(job.optString("client_name"), 18, true);
    text(job.optString("client_address"), 14, false);
    text(hour(job.optString("starts_at")) + " – " + hour(job.optString("ends_at")), 15, true);
    text(job.optString("description"), 14, false);
    if ("conflict".equals(job.optString("offline_booking_state"))) {
      text(job.optString("offline_booking_error", "Conflito de horário. Escolha outro horário na web ou agende novamente."), 14, true);
      primary(button("Descartar este rascunho", () -> {
        try {
          BookingOutbox.remove(vault, job.optString("booking_request_id"));
          showList(false);
        } catch (Exception e) { error(e); }
      }));
    } else {
      text("Será enviado automaticamente ao reconectar.", 13, false);
      button("Tentar enviar agora", () -> {
        BookingOutbox.request(this);
        OfflineSync.request(this);
        showList(true);
      });
    }
  }
  void newAppointment() {
    try{String cached=vault.get("offline-services");if(!cached.isEmpty()){appointmentForm(new JSONArray(cached));return;}}catch(Exception ignored){}
    if (!"true".equals(vault.get("server_online"))) {
      alert("Catálogo de serviços ainda não baixado. Conecte uma vez para sincronizar serviços e clientes.");
      return;
    }
    run(() -> api.request("GET", "/api/services/", null), v -> {
      try { vault.put("offline-services", ((JSONArray) v).toString()); } catch (Exception ignored) {}
      appointmentForm((JSONArray) v);
    });
  }
  void appointmentForm(JSONArray services) throws Exception {
      screen(
          "Novo atendimento", "O valor vem do serviço cadastrado. Sem criação local de clientes.");
      button("‹  Meus atendimentos", () -> showList(false));
      final int[] clientId = {0};
      final JSONObject[] selectedClient = {null};
      final String[] serviceAddress = {""};
      final Runnable[] checkBookings = {() -> {}};
      final Runnable[] renderAddress = {() -> {}};
      LinearLayout form=page;
      LinearLayout searchArea=new LinearLayout(this);searchArea.setOrientation(LinearLayout.VERTICAL);form.addView(searchArea);page=searchArea;
      TextView picked=new TextView(this);picked.setTextSize(16);picked.setTextColor(textColor());picked.setTypeface(font);
      LinearLayout contactArea=new LinearLayout(this);contactArea.setOrientation(LinearLayout.VERTICAL);
      LinearLayout hoursArea=new LinearLayout(this);
      LinearLayout addressArea=new LinearLayout(this);addressArea.setOrientation(LinearLayout.VERTICAL);
      ClientSelected contacts=c->{
        selectedClient[0]=c;
        JSONObject data=c.optJSONObject("data");if(data==null)data=c;
        hoursArea.removeAllViews();
        if(c.optBoolean("business_hours_enabled"))hoursArea.addView(hoursButton(BusinessHours.forClient(c,"")),new LinearLayout.LayoutParams(dp(48),dp(48)));
        contactArea.removeAllViews();
        LinearLayout parent=page;page=contactArea;
        contactDetails(json("client_phone",data.optString("phone"),"client_email",data.optString("email")));
        page=parent;
        serviceAddress[0]=ServiceAddresses.defaultAddress(c,"");
        renderAddress[0].run();
      };
      renderAddress[0]=()->{
        addressArea.removeAllViews();
        java.util.List<ServiceAddresses.Option> options=ServiceAddresses.options(selectedClient[0]);
        if(options.isEmpty()){
          DetailUi.text(addressArea,"Endereço não informado neste cadastro.",13,false,dark,font);
          serviceAddress[0]="";
          return;
        }
        if(options.size()==1){
          serviceAddress[0]=options.get(0).address;
          ClientUi.mapLink(this,addressArea,"",options.get(0).address,dark,font,this::launchContact);
          return;
        }
        if(ServiceAddressPicker.indexOf(options,serviceAddress[0])<0)serviceAddress[0]="";
        ServiceAddressPicker.attach(this,addressArea,options,serviceAddress[0],dark,font,
            option->{serviceAddress[0]=option.address;});
      };
      final Button[] change={null};
      Runnable selected=()->{searchArea.setVisibility(View.GONE);picked.setVisibility(View.VISIBLE);change[0].setVisibility(View.VISIBLE);checkBookings[0].run();};
      EditText query = field("Pesquisar cliente na agenda", "", InputType.TYPE_CLASS_TEXT);
      button("Buscar cliente",
          ()
              -> run(()
                         -> {
                           ClientCatalog.request(this);
                           try(ClientCatalog catalog=new ClientCatalog(this)) {if(catalog.ready())return catalog.search(query.getText().toString(),1);}
                           return api.request("POST","/api/clients/search/",json("q",query.getText().toString(),"page",1));
                         },
                  value -> {
                    JSONArray rows = ((JSONObject) value).getJSONArray("results");
                    String[] names = new String[rows.length()];
                    for (int i = 0; i < rows.length(); i++) {
                      JSONObject c = rows.getJSONObject(i);
                      names[i] = clientLabel(c);
                    }
                    customerDialog("Selecionar cliente", names,
                            (d, index) -> {
                              clientId[0] = rows.optJSONObject(index).optInt("id");
                              picked.setText(names[index].split("\n",2)[0]);contacts.accept(rows.optJSONObject(index));selected.run();
                            });
                  }));
      button("Buscar na API da loja",
          ()
              -> run(()
                         -> api.request("POST", "/api/store-clients/search/",
                             json("q", query.getText().toString(), "page", 1)),
                  value -> {
                    JSONArray rows = ((JSONObject) value).getJSONArray("results");
                    String[] results = new String[rows.length()];
                    for (int i = 0; i < rows.length(); i++) {
                      JSONObject c = rows.getJSONObject(i);
                      results[i] = clientLabel(c);
                    }
                    customerDialog("Selecionar e importar da loja", results,
                            (d, index)
                                -> new AlertDialog.Builder(this)
                                    .setMessage("Importar " + results[index] + " para a agenda?")
                                    .setNegativeButton("Voltar", null)
                                    .setPositiveButton("Importar",
                                        (confirm, w)
                                            -> run(()
                                                       -> api.request("POST",
                                                           "/api/store-clients/import/",
                                                           json("external_id",
                                                               rows.optJSONObject(index).optString(
                                                                   "external_id"))),
                                                imported -> {
                                                  JSONObject c = (JSONObject) imported;
                                                  clientId[0] = c.getInt("id");
                                                  picked.setText(clientLabel(c).split("\n",2)[0]);contacts.accept(c);selected.run();
                                                }))
                                    .show());
                  }));
      page=form;
      LinearLayout chosen=new LinearLayout(this);chosen.setGravity(Gravity.CENTER_VERTICAL);form.addView(chosen);
      chosen.addView(hoursArea);
      chosen.addView(picked,new LinearLayout.LayoutParams(0,-2,1));picked.setVisibility(View.GONE);
      change[0]=new Button(this);change[0].setText("⌕");change[0].setTextSize(28);change[0].setTextColor(textColor());change[0].setContentDescription("Alterar cliente");chosen.addView(change[0],new LinearLayout.LayoutParams(dp(52),dp(52)));change[0].setVisibility(View.GONE);
      form.addView(contactArea);
      form.addView(addressArea);
      change[0].setOnClickListener(vv->{searchArea.setVisibility(View.VISIBLE);picked.setVisibility(View.GONE);change[0].setVisibility(View.GONE);hoursArea.removeAllViews();contactArea.removeAllViews();addressArea.removeAllViews();clientId[0]=0;selectedClient[0]=null;serviceAddress[0]="";checkBookings[0].run();query.requestFocus();});
      String[] names = new String[services.length()];
      for (int i = 0; i < services.length(); i++) {
        JSONObject s = services.getJSONObject(i);
        names[i] = BookingPrice.serviceName(s) + "\n" + BookingPrice.label(s);
      }
      Spinner service = choices("Tipo de serviço", names);
      service.setLayoutParams(new LinearLayout.LayoutParams(-1,-2));
      service.setAdapter(new CompactServiceAdapter(this,dark,font,names));
      Calendar day = Calendar.getInstance(AgendaTime.zone());
      String[] parts=listDate.split("-");day.set(Integer.parseInt(parts[0]),Integer.parseInt(parts[1])-1,Integer.parseInt(parts[2]));
      day.set(Calendar.HOUR_OF_DAY,9);day.set(Calendar.MINUTE,0);
      day.set(Calendar.SECOND, 0);
      day.set(Calendar.MILLISECOND, 0);
      Button chooseDay = button(
          "Data: " + new SimpleDateFormat("dd/MM/yyyy", Locale.US).format(day.getTime()), () -> {});
      chooseDay.setOnClickListener(b -> new DatePickerDialog(this, (picker, y, m, d) -> {
        day.set(y, m, d);
        chooseDay.setText("Data: " + d + "/" + (m + 1) + "/" + y);
        checkBookings[0].run();
      }, day.get(Calendar.YEAR), day.get(Calendar.MONTH), day.get(Calendar.DAY_OF_MONTH)).show());
      LinearLayout warning = new LinearLayout(this);
      warning.setOrientation(LinearLayout.VERTICAL);
      form.addView(warning, new LinearLayout.LayoutParams(-1, -2));
      checkBookings[0] = () -> {
        warning.removeAllViews();
        int client = clientId[0];
        if (client == 0 || !"true".equals(vault.get("server_online"))) return;
        String date = bookingDay(day);
        listLoader.execute(() -> {
          try {
            JSONObject appointments = (JSONObject) api.request("GET",
                "/api/client-day-bookings/?client=" + client + "&date=" + date, null, 2500, 3500);
            runOnUiThread(() -> {
              if (!warning.isAttachedToWindow() || clientId[0] != client || !bookingDay(day).equals(date)) return;
              if (appointments.optInt("total") == 0) return;
              DetailUi.text(warning, "Este cliente já tem atendimento aberto neste dia.", 14, true, dark, font);
              JSONArray rows = appointments.optJSONArray("rows");
              if (rows == null) return;
              for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.optJSONObject(i);
                Button existing = new Button(this);
                MobileUi.button(existing, dark);
                String label = hour(row.optString("starts_at")) + " · " + row.optString("technician");
                existing.setText(label);
                existing.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle(label)
                    .setMessage(row.optString("description") + "\n\nAgendado por " + row.optString("creator"))
                    .setNegativeButton("Voltar ao agendamento", null)
                    .setPositiveButton("Abrir atendimento", (d, w) -> openJob(row.optInt("id"))).show());
                warning.addView(existing);
              }
            });
          } catch (Exception ignored) {}
        });
      };
      Button chooseTime = button("Horário: "
              + String.format(
                  Locale.US, "%02d:%02d", day.get(Calendar.HOUR_OF_DAY), day.get(Calendar.MINUTE)),
          () -> {});
      text("Duração prevista",14,true);
      DurationField duration = new DurationField(this,textColor(),muted(),dark); page.addView(duration);
      chooseTime.setOnClickListener(b -> chooseSchedule(day,chooseTime,duration.input));
      Spinner discountType = can("apply_discounts") ? choices("Desconto no serviço",new String[]{"Sem desconto","Valor em reais","Porcentagem"}) : null;
      EditText discountValue = can("apply_discounts") ? field("Desconto (R$ ou %)","0",InputType.TYPE_CLASS_NUMBER|InputType.TYPE_NUMBER_FLAG_DECIMAL) : null;
      TextView total = text("",18,true); total.setContentDescription("Valor total previsto");
      Runnable preview = () -> {
        try { JSONObject selectedService=services.getJSONObject(Math.max(0,service.getSelectedItemPosition()));
          int planned=DurationField.parse(duration.input.getText().toString());if(planned<1)throw new IOException("Duração inválida");
          if(BookingPrice.quota(selectedService,clientId[0])){total.setText(BookingPrice.label(selectedService)+"\nA cobrança considera os atendimentos concluídos no período.");return;}
          total.setText("Valor total: "+BookingPrice.money(BookingPrice.total(selectedService,planned,discountType==null?0:discountType.getSelectedItemPosition(),discountValue==null?"0":discountValue.getText().toString(),policy.optString("discount_limit","100")))+(selectedService.optString("billing_mode").equals("hourly")?"\nEstimativa; o valor final depende do tempo executado.":""));
        } catch(Exception invalid){total.setText("Valor total: confira duração e desconto.");}
      };
      AdapterView.OnItemSelectedListener recalculate=new AdapterView.OnItemSelectedListener(){public void onItemSelected(AdapterView<?> p,View v,int pos,long id){preview.run();}public void onNothingSelected(AdapterView<?> p){}};
      service.setOnItemSelectedListener(recalculate);if(discountType!=null)discountType.setOnItemSelectedListener(recalculate);
      if(discountValue!=null)discountValue.addTextChangedListener(new android.text.TextWatcher(){public void beforeTextChanged(CharSequence s,int a,int c,int f){}public void onTextChanged(CharSequence s,int a,int b,int c){preview.run();}public void afterTextChanged(android.text.Editable e){}});
      duration.onChange(preview);preview.run();
      EditText description = field("O que deve ser feito", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
      primary(button("Agendar para mim", () -> {
        try {
          if (clientId[0] == 0 || service.getSelectedItemPosition() < 0)
            throw new IOException("Selecione cliente e serviço.");
          java.util.List<ServiceAddresses.Option> options = ServiceAddresses.options(selectedClient[0]);
          if (options.size() > 1 && serviceAddress[0].trim().isEmpty())
            throw new IOException("Selecione o endereço do atendimento.");
          if (options.size() == 1) serviceAddress[0] = options.get(0).address;
          int minutes = duration.minutes();
          JSONObject body = json("client", clientId[0], "service",
              services.getJSONObject(service.getSelectedItemPosition()).getInt("id"), "technician",
              user.getInt("id"), "starts_at", Gps.iso(day.getTimeInMillis()), "ends_at",
              Gps.iso(day.getTimeInMillis() + minutes * 60000L), "description",
              description.getText().toString());
          if (!serviceAddress[0].isEmpty()) body.put("service_address", serviceAddress[0]);
          if(discountType!=null)body.put("discount_type",new String[]{"none","amount","percent"}[discountType.getSelectedItemPosition()]).put("discount_value",discountType.getSelectedItemPosition()==0 ? "0" : discountValue.getText().toString().replace(',','.'));
          JSONObject client = selectedClient[0] == null ? new JSONObject() : selectedClient[0];
          JSONObject data = client.optJSONObject("data");
          if (data == null) data = client;
          JSONObject bookingPreview = json(
              "client_name", client.optString("name", data.optString("name")),
              "client_address", serviceAddress[0],
              "client_phone", data.optString("phone"),
              "client_email", data.optString("email"),
              "client_code", client.optString("code"),
              "service_name", BookingPrice.serviceName(services.getJSONObject(service.getSelectedItemPosition())),
              "starts_at", body.getString("starts_at"),
              "ends_at", body.getString("ends_at"),
              "description", description.getText().toString(),
              "technician_name", user.optString("name", user.optString("username")),
              "identifier", "pendente");
          saveBooking(body, bookingPreview, clientId[0] + ":" + bookingDay(day), false);
        } catch (Exception e) {
          error(e);
        }
      }));
  }
  String bookingDay(Calendar day) {
    return String.format(Locale.US, "%04d-%02d-%02d", day.get(Calendar.YEAR),
        day.get(Calendar.MONTH) + 1, day.get(Calendar.DAY_OF_MONTH));
  }

  void saveBooking(JSONObject body, JSONObject preview, String key, boolean confirmed) {
    boolean online = "true".equals(vault.get("server_online"));
    if (!online) {
      try {
        String requestId = body.optString("request_id");
        if (requestId.isEmpty()) {
          requestId = UUID.randomUUID().toString();
          body.put("request_id", requestId);
        }
        if (!policy.optBoolean("allow_overlaps")) {
          JSONArray local = OfflineStore.get(this).jobs();
          long start = stamp(body.optString("starts_at"));
          long end = stamp(body.optString("ends_at"));
          for (int i = 0; i < local.length(); i++) {
            JSONObject job = local.optJSONObject(i);
            if (job == null || job.optInt("technician") != body.optInt("technician")) continue;
            String state = job.optString("status");
            if (state.equals("cancelled") || state.equals("completed")) continue;
            if (SlotOccupancy.covers(stamp(job.optString("starts_at")), stamp(job.optString("ends_at")), start, end - 1))
              throw new IOException("Horário já ocupado neste aparelho. Escolha outro horário.");
          }
          JSONArray queued = BookingOutbox.forDay(this, bookingDayKey(body.optString("starts_at")));
          for (int i = 0; i < queued.length(); i++) {
            JSONObject job = queued.optJSONObject(i);
            if (job == null) continue;
            if (SlotOccupancy.covers(stamp(job.optString("starts_at")), stamp(job.optString("ends_at")), start, end - 1))
              throw new IOException("Já existe um agendamento pendente neste horário.");
          }
        }
        BookingOutbox.enqueue(this, body, preview);
        new AlertDialog.Builder(this)
            .setTitle("Agendamento guardado offline")
            .setMessage("Será enviado ao reconectar. Se alguém marcar o mesmo horário na web, o celular avisa o conflito sem apagar o rascunho.")
            .setPositiveButton("OK", (d, w) -> showList(true))
            .show();
      } catch (Exception e) { error(e); }
      return;
    }
    Map<String, String> headers = new HashMap<>();
    headers.put("X-Agenda-Check-Client-Day", "1");
    if (confirmed) headers.put("X-Agenda-Confirm-Client-Day", key);
    run(() -> {
      try { return api.request("POST", "/api/appointments/", body, 12000, 25000, headers); }
      catch (Api.Failure error) {
        if (error.data != null && error.data.optString("code").equals("client_day_booking")) return null;
        throw error;
      }
    }, result -> {
      if (result != null) detail((JSONObject) result);
      else new AlertDialog.Builder(this).setTitle("Já existe atendimento para o cliente")
          .setMessage("Este cliente tem um atendimento aberto no dia escolhido. Deseja agendar mesmo assim?")
          .setNegativeButton("Voltar", null)
          .setPositiveButton("Marcar mesmo assim", (dialog, which) -> saveBooking(body, preview, key, true)).show();
    });
  }
  String bookingDayKey(String iso) {
    return BookingOutbox.dayOf(iso);
  }

  void showCharges(JSONObject job) {
    JSONObject bill=job.optJSONObject("billing");
    if(bill!=null)text("Serviço: R$ "+bill.optString("subtotal")+" · desconto R$ "+bill.optString("discount")+" · total R$ "+bill.optString("total")+(bill.optBoolean("estimated") ? " (estimado)" : "")+(bill.optString("mode").equals("hourly") ? "\nTarifa R$ "+bill.optString("rate")+"/hora · "+bill.optInt("billable_minutes")+" min faturados" : ""),16,true);
    JSONArray charges=job.optJSONArray("charges");
    boolean closed=job.optString("status").equals("completed")||job.optString("status").equals("cancelled");
    if(charges!=null&&charges.length()>0)text("Valores adicionais",18,true);
    if(charges!=null)for(int i=0;i<charges.length();i++){
      JSONObject charge=charges.optJSONObject(i);text(charge.optString("label")+" · R$ "+charge.optString("amount")+(charge.optBoolean("collected")?" · Recebido":charge.isNull("not_received_at")?" · A cobrar":" · Não recebido"),16,true);
      if(!closed&&!charge.optBoolean("collected")&&can("confirm_collection"))button("Confirmar recebimento de R$ "+charge.optString("amount"),()->new AlertDialog.Builder(this).setMessage("Este valor foi recebido do cliente?").setNegativeButton("Voltar",null).setPositiveButton("Recebido",(d,w)->run(()->OfflineSync.submit(this,job,"collection",json("id",charge.optInt("id"),"collected",true),null),v->detail((JSONObject)v))).show());
      if(!closed&&!charge.optBoolean("collected")&&can("edit_charges"))button("Editar valor",()->chargeForm(job,charge));
    }
    if(!closed&&can("apply_discounts"))button("Aplicar desconto no serviço",()->discountForm(job));
    if(!closed&&can("add_charges"))button("Adicionar valor personalizado a cobrar",()->chargeForm(job,null));
  }
  void discountForm(JSONObject job){
    if(!onlineEditReady(job))return;
    LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);box.setPadding(dp(20),0,dp(20),0);
    Spinner type=new Spinner(this);ArrayAdapter<String> adapter=new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"Sem desconto","Valor em reais","Porcentagem"});type.setAdapter(adapter);type.setSelection(job.optString("discount_type").equals("percent") ? 2 : job.optString("discount_type").equals("amount") ? 1 : 0);box.addView(type);
    EditText value=new EditText(this);value.setHint("Desconto R$ ou %");value.setInputType(InputType.TYPE_CLASS_NUMBER|InputType.TYPE_NUMBER_FLAG_DECIMAL);value.setText(job.optString("discount_value","0"));box.addView(value);
    AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Desconto no serviço").setView(box).setNegativeButton("Cancelar",null).setPositiveButton("Aplicar",null).create();dialog.show();
    dialog.getButton(-1).setOnClickListener(v->run(()->api.request("POST","/api/appointments/"+job.optInt("id")+"/discount/",json("version",job.optInt("version"),"discount_type",new String[]{"none","amount","percent"}[type.getSelectedItemPosition()],"discount_value",type.getSelectedItemPosition()==0 ? "0" : value.getText().toString().replace(',','.'))),result->{dialog.dismiss();detail((JSONObject)result);}));
  }
  void chargeForm(JSONObject job,JSONObject charge){
    if(!onlineEditReady(job))return;
    LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);box.setPadding(dp(20),0,dp(20),0);
    EditText label=new EditText(this);label.setHint("Descrição da cobrança");label.setText(charge==null?"":charge.optString("label"));box.addView(label);
    EditText value=new EditText(this);value.setHint("Valor R$");value.setInputType(InputType.TYPE_CLASS_NUMBER|InputType.TYPE_NUMBER_FLAG_DECIMAL);value.setText(charge==null?"":charge.optString("amount"));box.addView(value);
    final String requestId=UUID.randomUUID().toString();
    AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Valor adicional").setView(box).setNegativeButton("Voltar",null).setPositiveButton("Salvar",null).create();
    dialog.setOnShowListener(d->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
      try{String amount=value.getText().toString().replace(",",".");if(label.length()==0||new java.math.BigDecimal(amount).signum()<=0)throw new IOException("Informe a descrição e um valor positivo.");
        JSONObject body=json("version",job.optInt("version"),"label",label.getText().toString(),"amount",amount,"request_id",requestId);if(charge!=null)body.put("id",charge.optInt("id"));
        run(()->api.request("POST","/api/appointments/"+job.optInt("id")+"/charges/",body),result->{dialog.dismiss();detail((JSONObject)result);});
      }catch(Exception e){alert("Descrição e valor positivo são obrigatórios.");}
    }));dialog.show();
  }
  void chooseSchedule(Calendar day,Button target,EditText duration){
    String key=dayKey(day.getTimeInMillis());
    if (!"true".equals(vault.get("server_online"))) {
      try {
        JSONArray jobs = OfflineStore.get(this).jobs();
        String stored = vault.get("reservations");
        JSONArray reservations = stored.isEmpty() ? new JSONArray() : new JSONArray(stored);
        JSONArray pending = BookingOutbox.forDay(this, key);
        for (int i = 0; i < pending.length(); i++) jobs.put(pending.getJSONObject(i));
        showScheduleOffers(key, day, target, jobs, reservations);
      } catch (Exception e) { error(e); }
      return;
    }
    run(() -> api.request("GET", "/api/mobile/sync/?date=" + key, null), v -> {
      try {
        JSONObject payload = (JSONObject) v;
        JSONObject fresh = payload.optJSONObject("policy");
        if (fresh != null) policy = fresh;
        JSONArray jobs = payload.getJSONArray("appointments");
        JSONArray reservations = payload.optJSONArray("reservations");
        if (reservations == null) reservations = new JSONArray();
        showScheduleOffers(key, day, target, jobs, reservations);
      } catch (Exception e) { error(e); }
    });
  }
  void showScheduleOffers(String key, Calendar day, Button target, JSONArray jobs, JSONArray reservations) {
    List<ScheduleHours.Offer> offers = ScheduleHours.offers(key, policy.optJSONObject("agenda_hours"), jobs, reservations);
    String[] labels = new String[offers.size()];
    for (int i = 0; i < offers.size(); i++) labels[i] = offers.get(i).label;
    ChoiceDialog.show(this, dark, "Horários de " + key, null, labels, (d, index) -> {
      ScheduleHours.Offer row = offers.get(index);
      if (row.hour < 0) {
        new TimePickerDialog(this, (p, h, m) -> {
          day.set(Calendar.HOUR_OF_DAY, h);
          day.set(Calendar.MINUTE, m);
          target.setText(String.format(Locale.US, "Horário: %02d:%02d", h, m));
        }, day.get(Calendar.HOUR_OF_DAY), day.get(Calendar.MINUTE), true).show();
        return;
      }
      if (row.held) { alert("Horário reservado. Escolha outro ou personalize o horário liberado."); return; }
      if (row.occupied && !policy.optBoolean("allow_overlaps")) {
        alert("Horário ocupado. Escolha outro ou personalize o horário liberado.");
        return;
      }
      day.set(Calendar.HOUR_OF_DAY, row.hour);
      day.set(Calendar.MINUTE, 0);
      target.setText(String.format(Locale.US, "Horário: %02d:00", row.hour));
    }, "Voltar", null);
  }
  boolean onlineEditReady(JSONObject job){
    try{if(OfflineStore.get(this).hasPendingOperations(job.optInt("id"))){alert("Sincronize os registros deste atendimento antes de alterar cadastro, valores ou veículo. As etapas e fotos continuam disponíveis offline.");return false;}}catch(Exception e){error(e);return false;}
    if(!"true".equals(vault.get("server_online"))){alert("Esta alteração exige conexão para conferir os dados atuais do servidor. As etapas e fotos podem ser registradas offline.");return false;}return true;
  }
  @Override
  public void onBackPressed() {
    if (busy)
      return;
    if(photoHubVisible){photoBack();return;}
    if(messageComposing){TeamMessages.open(this,messageComposeParent);return;}
    if(messageScreen&&messageSelection!=null){TeamMessages.open(this,null);return;}
    if (!vault.get("token").isEmpty() && !listVisible) {
      showList(false);
      return;
    }
    super.onBackPressed();
  }
}
