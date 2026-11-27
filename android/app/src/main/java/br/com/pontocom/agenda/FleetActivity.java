package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/**
 * Native fleet panel. Evidence is durable offline; server custody is reconciled separately.
 */
public class FleetActivity extends Activity {
  Vault vault;
  Api api;
  JSONObject user, state = new JSONObject(), form;
  LinearLayout page;
  final ExecutorService executor = Executors.newSingleThreadExecutor();
  boolean busy, dark;
  Dialog photoDialog;
  boolean photoLoading;
  boolean listening;
  final BroadcastReceiver updates=new BroadcastReceiver(){public void onReceive(Context c,Intent intent){
    if(!historyVisible&&!busy&&!isFinishing()){state=object(vault.get(cacheKey(vault)));if(form==null)draw();else if(refreshDraftRules())drawForm();}
  }};
  Typeface font;
  String draftKey = "", position = "";
  boolean continuationOpened,historyVisible,historyDetail;
  JSONObject historyPage;
  TextView message;
  private RefreshControl refreshControl;
  static final String[] KEYS = {
      "oil", "water", "tires", "spare", "tools", "lights", "horn", "brakes", "panel"};
  static final String[] LABELS = {"Óleo", "Água do radiador", "Pneus", "Estepe",
      "Macaco e chave de roda", "Faróis e lanternas", "Buzina", "Freios", "Luzes do painel"};
  static JSONObject legacyItems() {
    JSONObject items = new JSONObject();
    for (int i=0; i<KEYS.length; i++) put(items, KEYS[i], LABELS[i]);
    return items;
  }
  static JSONObject checklistItems(JSONObject draft) {
    JSONObject items = draft.optJSONObject("items");
    return items != null ? items : legacyItems();
  }
  static List<String> checklistKeys(JSONObject draft) {
    List<String> keys = new ArrayList<>();
    Iterator<String> iterator = checklistItems(draft).keys();
    while (iterator.hasNext()) keys.add(iterator.next());
    return keys;
  }
  static final String[] POS = {"front", "rear", "left", "right", "panel", "note"};
  static final String[] POS_LABEL = {"Frente", "Traseira", "Lado esquerdo", "Lado direito",
      "Painel / hodômetro", "Observação (opcional)"};
  static final String[] FUELS = {"full", "three_quarters", "half", "quarter", "reserve"};
  static final String[] FUEL_LABEL = {"Cheio", "3/4", "1/2", "1/4", "Reserva"};
  static String scope(Vault v) {
    try {
      byte[] hash = java.security.MessageDigest.getInstance("SHA-256").digest(
          (v.get("server") + "|" + v.get("username")).getBytes("UTF-8"));
      StringBuilder s = new StringBuilder();
      for (byte b : hash) s.append(String.format("%02x", b & 255));
      return s.toString();
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }
  static String cacheKey(Vault v) {
    return "fleet-cache-" + scope(v);
  }
  static JSONObject object(String s) {
    try {
      return new JSONObject(s);
    } catch (Exception e) {
      return new JSONObject();
    }
  }
  boolean can(String key) {
    return user.optJSONObject("capabilities") != null
        && user.optJSONObject("capabilities").optBoolean(key);
  }
  int dp(int n) {
    return Math.round(n * getResources().getDisplayMetrics().density);
  }
  int color() {
    return dark ? Color.rgb(225, 233, 245) : Color.rgb(32, 48, 73);
  }
  static void put(JSONObject obj, String key, Object value) {
    try {
      obj.put(key, value);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }
  void persist() {
    if (form != null && !draftKey.isEmpty())
      vault.put(draftKey, form.toString());
  }
  @Override
  public void onCreate(Bundle saved) {
    vault = new Vault(this);
    dark = vault.get("theme").equals("dark");
    setTheme(dark ? R.style.AppThemeDark : R.style.AppTheme);
    super.onCreate(saved);
    font = Typeface.createFromAsset(getAssets(), "NotoSans-Regular.ttf");
    api = new Api(vault);
    user = object(vault.get("user"));
    if (vault.get("token").isEmpty() || !can("fleet_view")) {
      finish();
      return;
    }
    state = object(vault.get(cacheKey(vault)));
    draftKey = vault.get("fleet-open-" + scope(vault));
    form = draftKey.isEmpty() ? null : object(vault.get(draftKey));
    if (form != null && form.has("vehicle")) {
      drawForm();
      if (!form.has("camera_file")) refresh();
    }
    else {
      form = null;
      draw();openContinuation();
      refresh();
    }
  }
  @Override
  protected void onResume(){
    super.onResume();
    if(!listening){
      if(Build.VERSION.SDK_INT>=33)registerReceiver(updates,new IntentFilter(DispatchService.UPDATE),Context.RECEIVER_NOT_EXPORTED);
      else registerLegacyReceiver();
      listening=true;
    }
    FleetOffline.request(this);
  }
  @android.annotation.SuppressLint("UnspecifiedRegisterReceiverFlag")
  void registerLegacyReceiver(){registerReceiver(updates,new IntentFilter(DispatchService.UPDATE),getPackageName()+".INTERNAL",null);}
  @Override
  protected void onPause() {
    persist();
    if(listening){unregisterReceiver(updates);listening=false;}
    super.onPause();
  }
  @Override
  protected void onDestroy() {
    if(photoDialog!=null)photoDialog.dismiss();
    executor.shutdownNow();
    super.onDestroy();
  }
  @Override
  public void onBackPressed() {
    if (busy)
      return;
    if(historyVisible){if(historyDetail)renderHistory(historyPage);else draw();return;}
    if (form != null) {
      persist();
      form = null;
      vault.put("fleet-open-" + scope(vault), "");
      draw();
    } else
      super.onBackPressed();
  }
  void base(String title) {
    base(title, form == null ? "Atualizar frota" : null, this::refresh);
  }
  private void base(String title, String refreshLabel, Runnable reload) {
    ScrollView scroll = new ScrollView(this);
    scroll.setFillViewport(true);
    page = new LinearLayout(this);
    page.setOrientation(LinearLayout.VERTICAL);
    page.setPadding(dp(16), dp(8), dp(16), dp(24));
    scroll.setBackgroundColor(dark ? 0xff111d2c : 0xfff4f7fb);
    scroll.setOnApplyWindowInsetsListener((v, insets) -> {
      v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
          insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
      return insets;
    });
    scroll.addView(page);
    setContentView(scroll);
    LinearLayout heading = new LinearLayout(this);
    heading.setGravity(Gravity.CENTER_VERTICAL);
    heading.addView(
        MobileUi.icon(this, dark, R.drawable.ic_back, "Voltar da frota", this::onBackPressed),
        new LinearLayout.LayoutParams(dp(48), dp(48)));
    TextView caption = new TextView(this);
    caption.setText(title);
    caption.setTextSize(22);
    caption.setTextColor(color());
    caption.setTypeface(font, Typeface.BOLD);
    caption.setPadding(dp(10), dp(8), 0, dp(8));
    heading.addView(caption, new LinearLayout.LayoutParams(0, -2, 1));
    refreshControl = null;
    if (refreshLabel != null) {
      refreshControl = new RefreshControl(this, dark, refreshLabel, "Consultando registros da frota", reload);
      heading.addView(refreshControl, new LinearLayout.LayoutParams(dp(48), dp(48)));
    }
    page.addView(heading);
    message = text("", 13, false);
    message.setTextColor(dark ? 0xfff0c574 : 0xff855207);
    final TextView feedback = message;
    feedback.setVisibility(View.GONE);
    feedback.addTextChangedListener(new TextWatcher() {
      public void beforeTextChanged(CharSequence s, int a, int c, int after) {}
      public void afterTextChanged(Editable e) {}
      public void onTextChanged(CharSequence s, int start, int before, int count) {
        feedback.setVisibility(s.length() == 0 ? View.GONE : View.VISIBLE);
      }
    });
  }
  TextView text(String value, int size, boolean bold) {
    TextView t = new TextView(this);
    t.setText(value);
    t.setTextSize(size);
    t.setTextColor(color());
    t.setTypeface(font, bold ? Typeface.BOLD : Typeface.NORMAL);
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.bottomMargin = dp(6);
    page.addView(t, p);
    return t;
  }
  Button button(String value, Runnable action) {
    Button b = new Button(this);
    b.setText(value);
    b.setAllCaps(false);
    b.setTypeface(font);
    b.setTextSize(15);
    b.setTextColor(color());
    MobileUi.button(b, dark);
    b.setOnClickListener(v -> {
      if (!busy)
        action.run();
    });
    LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(-1, -2);
    layout.setMargins(0, dp(4), 0, dp(4));
    page.addView(b, layout);
    return b;
  }
  void separator() {
    View line = new View(this);
    line.setBackgroundColor(dark ? Color.rgb(43, 57, 77) : Color.rgb(207, 217, 229));
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, dp(1));
    p.setMargins(0, dp(12), 0, dp(12));
    page.addView(line, p);
  }
  interface Task {
    Object call() throws Exception;
  }
  interface Done {
    void result(Object value) throws Exception;
  }
  void run(Task task, Done done) {
    run(task, done, false);
  }
  private void run(Task task, Done done, boolean refreshing) {
    if (busy)
      return;
    busy = true;
    enableTree(page, false);
    if (refreshing && refreshControl != null) refreshControl.setBusy(true);
    if (message != null)
      message.setText("Consultando servidor…");
    executor.execute(() -> {
      try {
        Object result = task.call();
        runOnUiThread(() -> {
          busy = false;
          if (isFinishing() || isDestroyed())
            return;
          enableTree(page, true);
          if (refreshing && refreshControl != null) refreshControl.setBusy(false);
          try {
            done.result(result);
          } catch (Exception e) {
            fail(e);
          }
        });
      } catch (Exception e) {
        runOnUiThread(() -> {
          busy = false;
          if (!isFinishing() && !isDestroyed()) {
            if (refreshing && refreshControl != null) {
              enableTree(page, true);
              refreshControl.setBusy(false);
              message.setText(OfflineSync.connectionError(e)
                  ? "Sem conexão · registros salvos continuam disponíveis." : e.getMessage());
            } else fail(e);
          }
        });
      }
    });
  }
  void fail(Exception e) {
    if (form != null)
      drawForm();
    else
      enableTree(page, true);
    if (message != null)
      message.setText(e.getMessage()
          + ("\nSem confirmação, a posse não foi alterada nesta tela. Rascunhos e fotos permanecem "
              + "salvos."));
  }
  void enableTree(View view, boolean value) {
    view.setEnabled(value);
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++) enableTree(group.getChildAt(i), value);
    }
  }
  void refresh() {
    run(() -> api.request("GET", "/api/fleet/", null, 4000, 10000), value -> {
      state = (JSONObject) value;
      vault.put(cacheKey(vault), state.toString());
      if(form!=null)drawForm();else {draw();openContinuation();}
    }, true);
  }
  void openPhoto(String path,String label){
    if(photoLoading||!path.matches("fleet-[A-Za-z0-9-]+\\.jpg"))return;
    photoLoading=true;executor.execute(()->{
      try{Bitmap bitmap=FleetPhotoViewer.decode(new File(getFilesDir(),path));runOnUiThread(()->{photoLoading=false;if(isFinishing()||isDestroyed()){bitmap.recycle();return;}if(photoDialog!=null)photoDialog.dismiss();photoDialog=FleetPhotoViewer.show(this,bitmap,label,dark,font);});}
      catch(Exception error){runOnUiThread(()->{photoLoading=false;if(!isFinishing()&&!isDestroyed())new AlertDialog.Builder(this).setMessage("Não foi possível abrir a foto. O arquivo e o checklist foram preservados.").setPositiveButton("OK",null).show();});}
    });
  }
  void draw() {
    historyVisible=false;historyDetail=false;
    state=FleetOffline.projected(this,state);
    base("Frota");
    text(user.optString("name"), 13, false).setTextColor(MobileUi.muted(dark));
    if (!state.has("vehicles")) {
      text("Conecte para consultar os carros. Os atendimentos continuam disponíveis na agenda.", 14,
          false);
      return;
    }
    if (!state.optBoolean("enabled")) {
      text("Operação da frota ainda não habilitada.", 14, false);
      return;
    }
    JSONObject own = state.optJSONObject("own");
    if (own != null) {
      text("Com você: " + own.optString("vehicle_name") + " · " + own.optString("plate"), 17, true);
      if (own.optBoolean("check_required"))
        text("Inspeção de hoje pendente", 14, true);
      if(getIntent().getBooleanExtra("execution",false)&&!own.optBoolean("check_required"))button("Usar este veículo e continuar atendimento",this::continueExecution);
    }
    text(state.optInt("offline_pending")>0 ? "Registros no celular: "+state.optInt("offline_pending")+". Envio e conciliação automáticos ao reconectar. Posse provisória ainda não confirmada no servidor." : "Última consulta armazenada. Atualize para confirmar a disponibilidade.", 12, false);
    FleetOffline.request(this);
    JSONArray cars = state.optJSONArray("vehicles");
    if (cars != null)
      for (int i = 0; i < cars.length(); i++) {
        JSONObject car = cars.optJSONObject(i);
        if (car == null)
          continue;
        separator();
        TextView carTitle = text(car.optString("name") + " · " + car.optString("plate"), 17, true);
        MobileUi.glyph(carTitle, R.drawable.ic_car, MobileUi.blue(dark), 24, false);
        text(car.isNull("odometer") ? "Quilometragem não informada"
                                    : car.optString("odometer") + " km",
            14, false);
        JSONObject holder = car.optJSONObject("holder");
        JSONObject legacy = car.optJSONObject("legacy_use");
        MobileUi.Status carStyle = MobileUi.status(car.optBoolean("maintenance") ? "paused"
                : holder == null && legacy == null                               ? "available"
                                                                                 : "working",
            dark);
        TextView carState = text("", 12, true);
        MobileUi.badge(carState, carStyle);
        carState.setText(holder == null ? car.optBoolean("maintenance") ? "Em manutenção"
                    : legacy != null ? "Em atendimento com " + legacy.optString("user_name")
                                     : "Disponível"
                                        : "Com " + holder.optString("user_name"));
        carState.setLayoutParams(new LinearLayout.LayoutParams(-2, -2));
        if (legacy != null)
          text("O.S. #" + legacy.optString("identifier")
                  + " · uso anterior preservado até seu encerramento.",
              13, false);
        if (!car.optString("notes").isEmpty())
          text(car.optString("notes"), 13, false);
        if (car.optBoolean("maintenance_due"))
          text("Quilometragem da revisão atingida", 14, true);
        if (can("fleet_use")) {
          if (holder != null && holder.optInt("user") == user.optInt("id")) {
            if (own != null && own.optBoolean("check_required"))
              button("Inspeção de hoje", () -> openForm(car, "daily"));
            button("Devolver veículo", () -> openForm(car, "return"));
          } else if (holder == null && own == null && car.optString("state").equals("available"))
            button("Retirar " + car.optString("name"), () -> openForm(car, "pickup"));
          else if (holder != null && holder.optInt("user") != user.optInt("id"))
            button("Solicitar entrega / troca",
                ()
                    -> new AlertDialog.Builder(this)
                        .setTitle("Solicitar " + car.optString("name"))
                        .setMessage("O responsável receberá seu pedido. Ele devolve o carro; você "
                            + "faz a própria retirada. Se as regras de troca ou de passar o carro "
                            + "estiverem ligadas, a inspeção com foto e quilometragem será pedida na sua retirada.")
                        .setNegativeButton("Voltar", null)
                        .setPositiveButton("Solicitar",
                            (d, w)
                                -> run(()
                                           -> api.request("POST", "/api/fleet/requests/",
                                               json("vehicle", car.optInt("id"))),
                                    value -> refresh()))
                        .show());
          if(holder!=null&&holder.optInt("user")!=user.optInt("id")||holder==null&&own!=null||car.optBoolean("maintenance"))
            button("Registrar uso já iniciado neste veículo",()->new AlertDialog.Builder(this)
                .setTitle("Registrar o uso observado")
                .setMessage("O registro ficará guardado mesmo sem conexão. Se a situação do servidor for diferente, ambas as informações serão preservadas e conciliadas automaticamente, sem apagar o uso de outro técnico.")
                .setNegativeButton("Voltar",null).setPositiveButton("Continuar",(dialog,which)->{
                  try{JSONObject copy=new JSONObject(car.toString());copy.put("check_required",FleetRules.required(state,copy));openForm(copy,"pickup");}catch(Exception error){fail(error);}
                }).show());
        }
      }
    JSONArray requests = state.optJSONArray("requests");
    if (requests != null && requests.length() > 0) {
      separator();
      text("Solicitações", 19, true);
      for (int i = 0; i < requests.length(); i++) {
        JSONObject row = requests.optJSONObject(i);
        text(row.optString("vehicle_name") + " · " + row.optString("requester_name")
                + " solicitou a " + row.optString("holder_name") + " · "
                + requestState(row.optString("state")),
            14, false);
        if (row.optInt("holder") == user.optInt("id") && row.optString("state").equals("pending"))
          button("Confirmar ciência", () -> requestAction(row, "acknowledge"));
        button("Cancelar solicitação", () -> requestAction(row, "cancel"));
      }
    }
    separator();
    button("Meu histórico de veículos", this::history);
    if (can("fleet_use"))
      button("Relatar avaria", this::issue);
  }
  void openContinuation(){
    if (continuationOpened || form != null) return;
    int returnVehicle = getIntent().getIntExtra("return_vehicle", 0);
    boolean returning = returnVehicle > 0;
    if (!returning && !getIntent().getBooleanExtra("execution", false)) return;
    int id = returning ? returnVehicle : getIntent().getIntExtra("vehicle", 0);
    JSONArray cars = state.optJSONArray("vehicles");
    if (cars == null) return;
    JSONObject own = state.optJSONObject("own");
    if (returning && (!state.optBoolean("enabled") || !can("fleet_use")
        || own == null || own.optInt("vehicle") != id)) return;
    for(int i=0;i<cars.length();i++){
      JSONObject car=cars.optJSONObject(i);if(car==null||car.optInt("id")!=id)continue;
      continuationOpened=true;
      if (returning) openForm(car, "return");
      else if(own!=null&&own.optInt("vehicle")==id){if(FleetRules.required(state,car))openForm(car,"daily");else continueExecution();}
      else if(own==null)openForm(car,"pickup");
      else text("Devolva o veículo atual antes de retirar o escolhido. Seu atendimento continua preservado.",14,true);
      return;
    }
  }
  void continueExecution(){
    state=FleetOffline.projected(this,object(vault.get(cacheKey(vault))));JSONObject own=state.optJSONObject("own");
    if(own==null||own.optBoolean("check_required"))return;
    setResult(RESULT_OK,new Intent().putExtra("vehicle",own.optInt("vehicle")));finish();
  }
  JSONObject json(Object... values) {
    JSONObject obj = new JSONObject();
    for (int i = 0; i < values.length; i += 2) put(obj, String.valueOf(values[i]), values[i + 1]);
    return obj;
  }
  String requestState(String value) {
    switch (value) {
      case "pending":
        return "Aguardando responsável";
      case "acknowledged":
        return "Responsável ciente";
      case "ready":
        return "Liberado para retirada";
      default:
        return value;
    }
  }
  String dateTime(String value) {
    if (value.isEmpty())
      return "—";
    try {
      java.text.SimpleDateFormat input =
          new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
      String zone = value.endsWith("Z") ? "UTC" : "GMT" + value.substring(value.length() - 6);
      input.setTimeZone(TimeZone.getTimeZone(zone));
      java.text.SimpleDateFormat output =
          new java.text.SimpleDateFormat("dd/MM/yyyy HH:mm", new Locale("pt", "BR"));
      output.setTimeZone(AgendaTime.zone());
      return output.format(input.parse(value));
    } catch (Exception e) {
      return value;
    }
  }
  void requestAction(JSONObject row, String action) {
    run(()
            -> api.request("PATCH", "/api/fleet/requests/" + row.optInt("id") + "/",
                json("version", row.optInt("version"), "action", action)),
        value -> refresh());
  }
  void history() {history(0);}
  void history(int inspectionId) {
    String key="fleet-my-history-"+scope(vault)+"-recent-10";
    run(()->{try{
      JSONObject result=(JSONObject)api.request("GET","/api/fleet/history/?user="+user.optInt("id")+"&offset=0&recent=10",null,4000,10000);
      result.put("results",RecentHistory.newest(result.optJSONArray("results"),"started_at"));result.put("next",JSONObject.NULL);
      vault.put(key,result.toString());return result;
    }catch(Exception error){
      if(!OfflineSync.connectionError(error)||vault.get(key).isEmpty())throw error;
      JSONObject cached=object(vault.get(key));put(cached,"cached",true);return cached;
    }},value -> {
      historyPage = (JSONObject)value;
      JSONArray rows = historyPage.optJSONArray("results");
      if (inspectionId > 0 && rows != null) {
        for (int i = 0; i < rows.length(); i++) {
          JSONObject row = rows.optJSONObject(i);
          if (row != null && row.optInt("id") == inspectionId) {
            historyInspection(row);
            return;
          }
        }
      }
      renderHistory(historyPage);
    }, true);
  }
  String km(JSONObject row,String key){return !row.has(key)||row.isNull(key)?"Não registrada":java.text.NumberFormat.getIntegerInstance(new Locale("pt","BR")).format(row.optLong(key))+" km";}
  void historyFact(String title,String value){text(title,12,true).setTextColor(MobileUi.muted(dark));text(value,14,false);}
  void historyPair(String leftTitle,String leftValue,String rightTitle,String rightValue){
    LinearLayout parent=page,row=new LinearLayout(this);row.setOrientation(LinearLayout.HORIZONTAL);LinearLayout.LayoutParams rowSize=new LinearLayout.LayoutParams(-1,-2);rowSize.topMargin=dp(8);parent.addView(row,rowSize);
    for(int n=0;n<2;n++){LinearLayout column=new LinearLayout(this);column.setOrientation(LinearLayout.VERTICAL);LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(0,-2,1);if(n==1)size.leftMargin=dp(12);row.addView(column,size);page=column;historyFact(n==0?leftTitle:rightTitle,n==0?leftValue:rightValue);}page=parent;
  }
  void renderHistory(JSONObject data) {
    historyPage=data;historyVisible=true;historyDetail=false;
    base("Meu histórico de veículos", "Atualizar histórico de veículos", this::history);
    button("‹  Voltar à frota",this::draw);
    if(data.optBoolean("cached"))text("Consulta armazenada · sem conexão no momento",12,false).setTextColor(MobileUi.muted(dark));
    text("Até 10 usos mais recentes",12,false);
    JSONArray rows=RecentHistory.newest(data.optJSONArray("results"),"started_at");if(rows.length()==0)text("Nenhum uso registrado.",15,false);
    if(rows!=null)for(int i=0;i<rows.length();i++){
      JSONObject row=rows.optJSONObject(i);if(row==null)continue;
      LinearLayout parent=page,card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);card.setPadding(dp(14),dp(12),dp(14),dp(12));card.setBackground(MobileUi.surface(this,dark,false));LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(-1,-2);size.topMargin=dp(10);parent.addView(card,size);page=card;
      text(row.optString("vehicle_name")+" · "+row.optString("plate"),17,true);
      boolean automatic="automatic_midnight".equals(row.optString("release_reason"));
      TextView status=text(row.isNull("ended_at")?"Em uso":automatic?"Liberado pelo sistema":"Devolvido",12,true);status.setTextColor(row.isNull("ended_at")?MobileUi.blue(dark):(dark?0xff7ed5b6:0xff226849));
      historyPair("Retirada",dateTime(row.optString("started_at")),automatic?"Liberação automática":"Devolução",row.isNull("ended_at")?"Ainda com o responsável":dateTime(row.optString("ended_at")));
      historyPair("Anterior → retirada",km(row,"previous_km")+" → "+km(row,"start_km"),"Retirada → devolução",km(row,"start_km")+" → "+(row.isNull("ended_at")?"Em uso":km(row,"end_km")));
      if(!row.optString("end_notes").trim().isEmpty())historyFact(automatic?"Encerramento pelo sistema":"Observação da devolução",row.optString("end_notes"));
      JSONArray inspections=row.optJSONArray("inspections");if(inspections!=null&&inspections.length()>0)button("Ver inspeções e fotos ("+inspections.length()+")",()->historyInspection(row));
      page=parent;
    }

  }
  void historyInspection(JSONObject row){
    historyVisible=true;historyDetail=true;
    base(row.optString("vehicle_name")+" · "+row.optString("plate"),
        "Atualizar inspeções do veículo", () -> history(row.optInt("id")));
    button("‹  Voltar ao meu histórico",()->renderHistory(historyPage));
    if (historyPage != null && historyPage.optBoolean("cached")) text("Consulta armazenada · sem conexão no momento",12,false)
        .setTextColor(MobileUi.muted(dark));
    JSONArray inspections=row.optJSONArray("inspections");if(inspections==null)return;
    for(int n=0;n<inspections.length();n++){
      JSONObject inspection=inspections.optJSONObject(n);if(inspection==null)continue;if(n>0)separator();String kind=inspection.optString("kind");
      text(kind.equals("pickup")?"Retirada":kind.equals("return")?"Devolução":"Inspeção do dia",18,true);text(dateTime(inspection.optString("created_at"))+" · "+inspection.optString("actor"),12,false).setTextColor(MobileUi.muted(dark));
      historyFact("Leitura anterior → registrada",km(inspection,"previous_odometer")+" → "+km(inspection,"odometer"));String fuel=inspection.optString("fuel");for(int i=0;i<FUELS.length;i++)if(FUELS[i].equals(fuel))fuel=FUEL_LABEL[i];historyFact("Combustível",fuel);
      JSONObject answers=inspection.optJSONObject("answers");if(answers!=null)for(String key:checklistKeys(inspection)){if(!answers.has(key))continue;boolean ok=answers.optBoolean(key);TextView answer=text((ok?"✓  ":"⚠  ")+checklistItems(inspection).optString(key,key)+" · "+(ok?"Normal":"Problema"),14,false);answer.setTextColor(ok?MobileUi.muted(dark):(dark?0xfff0c574:0xff855207));}
      if(!inspection.optString("notes").trim().isEmpty())historyFact("Observação",inspection.optString("notes"));
      JSONArray photos=inspection.optJSONArray("photos");if(photos!=null)for(int i=0;i<photos.length();i++){JSONObject photo=photos.optJSONObject(i);if(photo==null)continue;String label="Foto complementar";for(int k=0;k<5;k++)if(POS[k].equals(photo.optString("position")))label=POS_LABEL[k];final String title=label;button("Ver foto · "+title,()->historyPhoto(photo.optString("url"),title));}
    }
  }
  void historyPhoto(String path,String label){
    if(!path.matches("/api/fleet/photos/[a-fA-F0-9-]{36}/file/"))return;
    run(()->FleetPhotoViewer.download(api,path),value->{if(photoDialog!=null)photoDialog.dismiss();photoDialog=FleetPhotoViewer.show(this,(Bitmap)value,label,dark,font);});
  }
  void issue() {
    JSONArray cars = state.optJSONArray("vehicles");
    if (cars == null || cars.length() == 0)
      return;
    String[] names = new String[cars.length()];
    for (int i = 0; i < cars.length(); i++) names[i] = cars.optJSONObject(i).optString("name");
    ChoiceDialog.show(this, dark, "Veículo com avaria", null, names,
            (d, index) -> {
              EditText input = new EditText(this);
              input.setHint("Descreva o problema (mínimo 5 caracteres)");
              input.setMinLines(3);
              new AlertDialog.Builder(this)
                  .setTitle(names[index])
                  .setView(input)
                  .setNegativeButton("Voltar", null)
                  .setPositiveButton("Enviar",
                      (dialog, w)
                          -> run(()
                                     -> api.request("POST", "/api/fleet/issues/",
                                         json("vehicle", cars.optJSONObject(index).optInt("id"),
                                             "description", input.getText().toString())),
                              value -> {
                                new AlertDialog.Builder(this)
                                    .setMessage("Avaria registrada para a administração.")
                                    .setPositiveButton("OK", null)
                                    .show();
                                refresh();
                              }))
                  .show();
            }, "Voltar", null);
  }
  void openForm(JSONObject car, String action) {
    draftKey = "fleet-draft-" + scope(vault) + "-" + car.optInt("id") + "-" + action;
    form = object(vault.get(draftKey));
    if (!form.has("request_id"))
      form = json("request_id", UUID.randomUUID().toString(), "vehicle", car.optInt("id"), "action",
          action, "odometer", "", "answers",
          new JSONObject(), "files", new JSONObject(), "uploads", new JSONObject(), "fuel", "",
          "notes", "");
    if (!form.has("submitted")) {
      if (!form.has("observed")) {
        JSONObject observed=new JSONObject();JSONObject own=state.optJSONObject("own");
        put(observed,"vehicle",car);
        if(own!=null){if(own.has("pickup_request"))put(observed,"pickup_request",own.optString("pickup_request"));else put(observed,"custody",own.optInt("id"));}
        put(form,"observed",observed);
      }
      if(!form.has("authorization")&&!state.optString("offline_authorization").isEmpty())put(form,"authorization",state.optString("offline_authorization"));
      if (!form.has("items")) {
        put(form, "items", state.optJSONObject("items") == null ? legacyItems() : state.optJSONObject("items"));
        if (!state.optString("checklist_ticket").isEmpty()) put(form, "checklist_ticket", state.optString("checklist_ticket"));
      }
      FleetKnownIssues.apply(form, car);
      put(form, "version", car.optInt("version"));
      put(form, "required",
          action.equals("daily") || (action.equals("pickup") && FleetRules.required(state,car)));
    }
    if(!form.has("submitted")&&form.optBoolean("required")&&!form.optBoolean("odometer_entry"))put(form,"odometer", "");
    put(form,"last_odometer",car.isNull("odometer")?"":car.optString("odometer"));
      put(form,"last_check_at",car.optString("last_check_at", ""));
    put(form, "car_name", car.optString("name") + " · " + car.optString("plate"));
    vault.put("fleet-open-" + scope(vault), draftKey);
    persist();
    drawForm();
  }
  EditText field(String label, String key, int input) {
    text(label, 13, true);
    EditText v = new EditText(this);
    v.setTextColor(color());
    v.setSingleLine(!key.equals("notes"));
    v.setInputType(input);
    v.setTypeface(font);
    v.setTextSize(15);
    v.setMinHeight(dp(48));
    v.setPadding(dp(12), dp(8), dp(12), dp(8));
    v.setBackground(MobileUi.surface(this, dark, false));
    v.setContentDescription(label);
    v.setText(form.optString(key));
    v.setEnabled(!form.has("submitted"));
    LinearLayout.LayoutParams fieldSize = new LinearLayout.LayoutParams(-1, -2);
    fieldSize.bottomMargin = dp(10);
    page.addView(v, fieldSize);
    v.addTextChangedListener(new TextWatcher() {
      public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
      public void onTextChanged(CharSequence s, int start, int before, int count) {
        put(form, key, s.toString());
        if(key.equals("odometer"))put(form,"odometer_entry",true);
        persist();
      }
      public void afterTextChanged(Editable e) {}
    });
    return v;
  }
  boolean refreshDraftRules() {
    if(form==null||form.has("submitted"))return false;
    JSONObject projected=FleetOffline.projected(this,state);JSONArray cars=projected.optJSONArray("vehicles");
    if(cars==null)return false;
    for(int i=0;i<cars.length();i++){
      JSONObject car=cars.optJSONObject(i);if(car==null||car.optInt("id")!=form.optInt("vehicle"))continue;
      String action=form.optString("action");boolean needed=action.equals("daily")||action.equals("pickup")&&FleetRules.required(projected,car),changed=needed!=form.optBoolean("required");
      if(changed&&!needed&&form.optJSONObject("answers")!=null&&form.optJSONObject("answers").length()>0)put(form,"optional_check",true);
      String previousIssues = String.valueOf(form.optJSONArray("open_issues"));
      FleetKnownIssues.apply(form, car);
      changed = changed || !previousIssues.equals(String.valueOf(form.optJSONArray("open_issues")));
      put(form,"required",needed);if(needed&&!form.optBoolean("odometer_entry"))put(form,"odometer","");
      put(form,"last_odometer",car.isNull("odometer")?"":car.optString("odometer"));
      put(form,"last_check_at",car.optString("last_check_at", ""));
      if(!projected.optString("offline_authorization").isEmpty())put(form,"authorization",projected.optString("offline_authorization"));
      persist();return changed;
    }
    return false;
  }
  void drawForm() {
    refreshDraftRules();
    final JSONObject activeDraft = form;
    String action = form.optString("action");
    base(action.equals("return")     ? "Devolver veículo"
            : action.equals("daily") ? "Inspeção de hoje"
                                     : "Retirar veículo");
    text(form.optString("car_name"), 17, true);
    if (form.has("submitted"))
      text("Confirmação pendente. Tente novamente sem alterar os dados; não haverá duplicação.", 14,
          true);
    EditText km=field("Quilometragem"+(form.optBoolean("required")?" (obrigatória)":" (opcional)"), "odometer", android.text.InputType.TYPE_CLASS_NUMBER);
    km.setHint(form.optString("last_odometer").isEmpty()?"Leitura atual do painel":"Último registro: "+form.optString("last_odometer")+" km");
    text("Combustível (obrigatório)", 13, true);
    FuelPicker fuel =
        new FuelPicker(this, dark, font, form.optString("fuel"), !form.has("submitted"), value -> {
          if (form != activeDraft || form.has("submitted"))
            return;
          put(form, "fuel", value);
          persist();
        });
    page.addView(fuel, new LinearLayout.LayoutParams(-1, -2));
    boolean check = form.optBoolean("required") || form.optBoolean("optional_check");
    if (!form.optBoolean("required")) {
      String checked=form.optString("last_check_at");
      if(!checked.isEmpty()&&!checked.equals("null"))text("Último checklist do veículo: "+dateTime(checked)+". Pelas regras atuais, esta retirada não exige uma nova inspeção.",12,false).setTextColor(MobileUi.muted(dark));
      CheckBox optional = new CheckBox(this);
      optional.setText("Registrar novo checklist e fotos (opcional)");
      optional.setTextColor(color());
      optional.setChecked(check);
      optional.setEnabled(!form.has("submitted"));
      optional.setOnCheckedChangeListener((b, value) -> {
        put(form, "optional_check", value);
        persist();
        drawForm();
      });
      page.addView(optional);
    } else
      text("Checklist obrigatório · primeiro uso do dia, troca de responsável ou passar o carro. Preencha quilometragem, combustível, situação e fotos.", 13, false);
    if (check) {
      separator();
      text("Situação do veículo", 19, true);
      button("Tudo normal", () -> {
        if (form.has("submitted"))
          return;
        JSONObject a = new JSONObject();
        for (String key : checklistKeys(form)) put(a, key, !FleetKnownIssues.hasItem(form, key));
        put(form, "answers", a);
        persist();
        drawForm();
      });
      JSONObject answers = form.optJSONObject("answers");
      if (answers == null) {
        answers = new JSONObject();
        put(form, "answers", answers);
      }
      for (final String key : checklistKeys(form)) {
        text(checklistItems(form).optString(key, key), 14, true);
        RadioGroup group = new RadioGroup(this);
        group.setOrientation(LinearLayout.HORIZONTAL);
        RadioButton ok = new RadioButton(this), problem = new RadioButton(this);
        ok.setText("Normal");
        problem.setText("Problema");
        ok.setTypeface(font);
        problem.setTypeface(font);
        ok.setTextColor(color());
        problem.setTextColor(color());
        ok.setId(View.generateViewId());
        problem.setId(View.generateViewId());
        for (RadioButton option : new RadioButton[] {ok, problem}) {
          option.setTextSize(13);
          option.setMinHeight(dp(48));
          option.setButtonTintList(android.content.res.ColorStateList.valueOf(MobileUi.blue(dark)));
          android.graphics.drawable.StateListDrawable background =
              new android.graphics.drawable.StateListDrawable();
          background.addState(
              new int[] {android.R.attr.state_checked}, MobileUi.surface(this, dark, true));
          background.addState(new int[] {}, MobileUi.surface(this, dark, false));
          option.setBackground(MobileUi.ripple(dark, background));
          RadioGroup.LayoutParams size = new RadioGroup.LayoutParams(0, -2, 1);
          if (option == problem)
            size.leftMargin = dp(8);
          group.addView(option, size);
        }
        if (answers.has(key))
          group.check(answers.optBoolean(key) ? ok.getId() : problem.getId());
        ok.setEnabled(!form.has("submitted"));
        problem.setEnabled(!form.has("submitted"));
        group.setOnCheckedChangeListener((g, id) -> {
          put(form.optJSONObject("answers"), key, id == ok.getId());
          persist();
        });
        page.addView(group);
      }
      separator();
      text("Fotos do veículo", 19, true);
      JSONObject files = form.optJSONObject("files");
      for (int i = 0; i < POS.length; i++) {
        final String pos = POS[i];
        String path = files.optString(pos);
        if (!path.isEmpty() && new File(getFilesDir(), path).isFile()) {
          BitmapFactory.Options options = new BitmapFactory.Options();
          options.inSampleSize = 8;
          Bitmap bitmap =
              BitmapFactory.decodeFile(new File(getFilesDir(), path).toString(), options);
          ImageView image = new ImageView(this);
          image.setImageBitmap(bitmap);
          image.setScaleType(ImageView.ScaleType.CENTER_CROP);
          final String photoPath=path,photoLabel=POS_LABEL[i];
          image.setContentDescription("Ampliar foto: "+photoLabel);
          image.setOnClickListener(v->openPhoto(photoPath,photoLabel));
          page.addView(image, new LinearLayout.LayoutParams(-1, dp(120)));
        }
        button(
            (path.isEmpty() ? "Fotografar " : "Refazer foto: ") + POS_LABEL[i], () -> capture(pos));
      }
    }
    JSONArray knownIssues = form.optJSONArray("open_issues");
    if (knownIssues != null && knownIssues.length() > 0) {
      separator();
      text("Problemas em acompanhamento", 17, true);
      for (int i = 0; i < knownIssues.length(); i++) {
        JSONObject issue = knownIssues.optJSONObject(i);
        if (issue != null) text("• " + issue.optString("description"), 14, false);
      }
      text("Continuam abertos até a resolução. Não é necessário redigitar o relato.", 12, false);
    }
    field("Observação complementar (opcional)", "notes",
        android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE);
    text("Registro e fotos ficam guardados neste aparelho, mesmo sem internet. "
            + "Envio e conciliação automáticos ao reconectar. GPS não bloqueia o registro.",
        12, false);
    Button confirm = button(form.has("submitted") ? "Confirmar novamente"
            : action.equals("return")             ? "Registrar devolução"
            : action.equals("daily")              ? "Salvar inspeção"
                                                  : "Registrar retirada",
        this::submit);
    GradientDrawable primary = new GradientDrawable();
    primary.setColor(Color.rgb(235, 117, 23));
    primary.setCornerRadius(dp(8));
    confirm.setBackground(primary);
    confirm.setTextColor(Color.WHITE);
    button("Voltar e manter rascunho", this::onBackPressed);
  }
  void capture(String pos) {
    if (form.has("submitted"))
      return;
    try {
      position = pos;
      put(form, "camera_position", pos);
      String path = "fleet-" + form.optString("request_id") + "-" + pos + "-" + java.util.UUID.randomUUID() + ".jpg";
      put(form, "camera_file", path);
      persist();
      Uri uri = Uri.parse("content://" + getPackageName() + ".photo/" + path);
      Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
      intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
      intent.addFlags(
          Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
      intent.setClipData(ClipData.newRawUri("Foto do checklist", uri));
      startActivityForResult(intent, 51);
    } catch (Exception e) {
      fail(e);
    }
  }
  @Override
  protected void onActivityResult(int request, int result, Intent data) {
    super.onActivityResult(request, result, data);
    if (request != 51 || form == null) return;
    final JSONObject draft = form;
    final String path = draft.optString("camera_file");
    final String capturedPosition = draft.optString("camera_position");
    if (!path.matches("fleet-[A-Za-z0-9-]+\\.jpg") || capturedPosition.isEmpty()) {
      fail(new IOException("Não foi possível localizar a foto do checklist."));
      return;
    }
    final File file = new File(getFilesDir(), path);
    if (result != RESULT_OK) {
      file.delete();
      draft.remove("camera_file");
      draft.remove("camera_position");
      persist();
      return;
    }
    final Bitmap thumbnail = data != null && data.getExtras() != null
        && data.getExtras().get("data") instanceof Bitmap
        ? (Bitmap) data.getExtras().get("data") : null;
    run(() -> {
      if (file.length() == 0 && thumbnail == null)
        throw new IOException("A câmera não entregou a foto. Tire outra foto para esta posição.");
      byte[] prepared = file.length() == 0
          ? PhotoPreparation.encode(thumbnail).image
          : PhotoPreparation.prepare(this, Uri.fromFile(file)).image;
      File temp = File.createTempFile("fleet-photo-", ".tmp", getFilesDir());
      try {
        try (FileOutputStream out = new FileOutputStream(temp)) {
          out.write(prepared);
        }
        if (!temp.renameTo(file)) throw new IOException("Não foi possível salvar a foto.");
      } finally {
        temp.delete();
      }
      return path;
    }, value -> {
      if (form != draft) return;
      put(draft.optJSONObject("files"), capturedPosition, value);
      draft.optJSONObject("uploads").remove(capturedPosition);
      draft.remove("camera_file");
      draft.remove("camera_position");
      persist();
      drawForm();
    });
  }
  byte[] bytes(File file) throws Exception {
    try (FileInputStream in = new FileInputStream(file);
        ByteArrayOutputStream out = new ByteArrayOutputStream()) {
      byte[] buffer = new byte[8192];
      int n;
      while ((n = in.read(buffer)) != -1) {
        out.write(buffer, 0, n);
        if (out.size() > 10 * 1024 * 1024)
          throw new IOException("Foto muito grande.");
      }
      return out.toByteArray();
    }
  }
  void submit() {
    if(form==null)return;
    if(form.has("submitted")){legacySubmit();return;}
    if(refreshDraftRules()){drawForm();return;}
    final JSONObject draft=form;
    run(()->FleetOffline.enqueue(this,draft),value->{
      vault.put(draftKey,"");vault.put("fleet-open-"+scope(vault),"");form=null;
      state=object(vault.get(cacheKey(vault)));draw();
      if(getIntent().getBooleanExtra("execution",false)&&!draft.optString("action").equals("return")){continueExecution();if(isFinishing())return;}
      text("Registro guardado neste celular. O envio e a conciliação ocorrerão automaticamente.",14,true);
      FleetOffline.request(this);
    });
  }
  void legacySubmit() {
    if (form == null)
      return;
    final JSONObject draft = form;
    run(
        ()
            -> {
          if (!draft.has("submitted")) {
            if (draft.optString("fuel").isEmpty())
              throw new IOException("Selecione o combustível.");
            Object km=FleetRules.odometer(draft);
            JSONObject payload = json("request_id", draft.optString("request_id"), "vehicle",
                draft.optInt("vehicle"), "version", draft.optInt("version"), "action",
                draft.optString("action"), "odometer", km, "fuel", draft.optString("fuel"), "notes",
                draft.optString("notes"));
            if (draft.optBoolean("required") || draft.optBoolean("optional_check")) {
              JSONObject answers = draft.optJSONObject("answers"),
                         files = draft.optJSONObject("files"),
                         uploads = draft.optJSONObject("uploads");
              for (String key : checklistKeys(draft))
                if (!answers.has(key))
                  throw new IOException("Responda todos os itens do checklist.");
              for (int i = 0; i < 5; i++)
                if (files.optString(POS[i]).isEmpty())
                  throw new IOException("Fotografe os quatro lados e o painel.");
              JSONArray photos = new JSONArray();
              for (String pos : POS)
                if (!files.optString(pos).isEmpty()) {
                  String id = uploads.optString(pos);
                  if (id.isEmpty()) {
                    JSONObject uploaded = (JSONObject) api.uploadFleet(draft.optInt("vehicle"), pos,
                        bytes(new File(getFilesDir(), files.optString(pos))));
                    id = uploaded.getString("id");
                    put(uploads, pos, id);
                    persist();
                  }
                  photos.put(id);
                }
              JSONObject selectedAnswers = new JSONObject();
              for (String key : checklistKeys(draft)) put(selectedAnswers, key, answers.getBoolean(key));
              put(payload, "answers", selectedAnswers);
              if (!draft.optString("checklist_ticket").isEmpty()) put(payload, "checklist_ticket", draft.optString("checklist_ticket"));
              put(payload, "photos", photos);
            }
            put(draft, "submitted", payload);
            persist();
          }
          try {
            return api.request("POST", "/api/fleet/operate/", draft.getJSONObject("submitted"));
          } catch (Api.Failure error) {
            if (error.status == 400 || error.status == 403 || error.status == 409) {
              draft.remove("submitted");
              persist();
            }
            throw error;
          }
        },
        value -> {
          JSONObject files = draft.optJSONObject("files");
          if (files != null) {
            Iterator<String> keys = files.keys();
            while (keys.hasNext()) {
              String file = files.optString(keys.next());
              if (file.matches("fleet-[A-Za-z0-9-]+\\.jpg"))
                new File(getFilesDir(), file).delete();
            }
          }
          vault.put(draftKey, "");
          vault.put("fleet-open-" + scope(vault), "");
          form = null;
          refresh();
        });
  }
}
