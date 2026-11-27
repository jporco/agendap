package br.com.pontocom.agenda;

import android.content.Intent;

import android.app.*;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.util.concurrent.*;
import org.json.*;

/** Online administration, independent of the technician's custody/checklist panel. */
final class FleetAdminPanel extends android.view.ContextThemeWrapper {
  interface Installer { void set(LinearLayout view); }
  final Activity host;
  final Installer install;
  final Runnable exit;
  final boolean embedded;
  boolean closed;
  boolean isFinishing(){return closed || host.isFinishing();}
  boolean isDestroyed(){return closed || host.isDestroyed();}
  void finish(){host.finish();}
  void runOnUiThread(Runnable action){host.runOnUiThread(action);}
  Vault vault;
  Api api;
  JSONObject user;
  boolean dark, busy, detail;
  Typeface font;
  LinearLayout root, page;
  TextView feedback;
  Dialog photoDialog;
  final ExecutorService worker = Executors.newSingleThreadExecutor();
  String account, token;
  boolean can(String permission) {
    return MobileUi.can(user, permission);
  }
  int dp(int n) {
    return MobileUi.dp(this, n);
  }
  FleetAdminPanel(Activity activity, boolean inline, Installer installer, Runnable onExit) {
    super(activity, activity.getTheme());
    host=activity; embedded=inline; install=installer; exit=onExit;
    vault=new Vault(this); dark=vault.get("theme").equals("dark");
    user = ManagementActivity.object(vault.get("user"));
    if (vault.get("token").isEmpty() || !MobileUi.fleetAdmin(user)) {
      finish();
      return;
    }
    font = Typeface.createFromAsset(getAssets(), "NotoSans-Regular.ttf");
    api = new Api(vault);
    account = NotificationRoutes.account(vault);
    token = vault.get("token");
    home();
  }
  void close() {
    closed=true;
    if (photoDialog != null)
      photoDialog.dismiss();
    worker.shutdownNow();
  }
  void onBackPressed() {
    if (busy)
      return;
    if (detail)
      home();
    else
      exit.run();
  }
  void base(String title, boolean inner) {
    detail = inner;
    root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setFocusableInTouchMode(true);
    root.setBackgroundColor(dark ? 0xff111d2c : 0xfff4f7fb);
    if (!embedded) root.setOnApplyWindowInsetsListener((v, insets) -> {
      v.setPadding(dp(16) + insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
          dp(16) + insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
      return insets;
    });
    root.setPadding(embedded ? 0 : dp(16), 0, embedded ? 0 : dp(16), 0);
    install.set(root);
    LinearLayout heading = new LinearLayout(this);
    heading.setGravity(Gravity.CENTER_VERTICAL);
    heading.addView(MobileUi.icon(this, dark, R.drawable.ic_back,
                        "Voltar da administração da frota", this::onBackPressed),
        new LinearLayout.LayoutParams(dp(48), dp(48)));
    TextView caption = new TextView(this);
    caption.setText(title);
    caption.setTextSize(21);
    caption.setTypeface(font, Typeface.BOLD);
    caption.setTextColor(MobileUi.ink(dark));
    caption.setPadding(dp(10), dp(8), 0, dp(8));
    heading.addView(caption, new LinearLayout.LayoutParams(0, -2, 1));
    if(!inner && MobileUi.management(user))
      heading.addView(ManagementNotifications.button(host,dark),new LinearLayout.LayoutParams(dp(48),dp(48)));
    heading.addView(MobileUi.icon(this,dark,R.drawable.ic_settings,"Opções",()->ChoiceDialog.show(this, dark, "Opções", "Versão instalada " + AppUpdates.installedName(this), new String[]{"Alterar minha foto"}, (dialog,index) -> startActivity(new Intent(this, ProfilePhotoActivity.class)), "Fechar", null)),new LinearLayout.LayoutParams(dp(48),dp(48)));
    if (!embedded) root.addView(heading);
    feedback = new TextView(this);
    feedback.setTextSize(13);
    feedback.setTypeface(font);
    feedback.setTextColor(MobileUi.muted(dark));
    feedback.setPadding(0, dp(6), 0, dp(6));
    feedback.setVisibility(View.GONE);
    final TextView message = feedback;
    feedback.addTextChangedListener(new android.text.TextWatcher() {
      public void beforeTextChanged(CharSequence s, int a, int c, int after) {}
      public void afterTextChanged(android.text.Editable e) {}
      public void onTextChanged(CharSequence s, int a, int before, int count) {
        message.setVisibility(s.length() == 0 ? View.GONE : View.VISIBLE);
      }
    });
    root.addView(feedback);
    ScrollView scroll = new ScrollView(this);
    page = new LinearLayout(this);
    page.setOrientation(LinearLayout.VERTICAL);
    page.setPadding(0, 0, 0, dp(16));
    if(embedded && inner){TextView contextTitle=new TextView(this);contextTitle.setText(title);contextTitle.setTextSize(18);contextTitle.setTypeface(font,Typeface.BOLD);contextTitle.setTextColor(MobileUi.ink(dark));contextTitle.setPadding(0,dp(8),0,dp(12));page.addView(contextTitle);}
    scroll.addView(page);
    root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
    root.requestFocus();
  }
  TextView text(String value, int size, boolean bold) {
    TextView t = new TextView(this);
    t.setText(value);
    t.setTextSize(size);
    t.setTypeface(font, bold ? Typeface.BOLD : Typeface.NORMAL);
    t.setTextColor(MobileUi.ink(dark));
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.bottomMargin = dp(8);
    page.addView(t, p);
    return t;
  }
  Button button(String value, Runnable action) {
    Button b = new Button(this);
    MobileUi.button(b, dark);
    b.setText(value);
    b.setContentDescription(value);
    b.setTextSize(14);
    b.setTypeface(font);
    b.setOnClickListener(v -> {
      if (!busy)
        action.run();
    });
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.bottomMargin = dp(8);
    page.addView(b, p);
    return b;
  }
  void divider() {
    View v = new View(this);
    v.setBackgroundColor(dark ? 0xff33465d : 0xffd3deec);
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, dp(1));
    p.setMargins(0, dp(8), 0, dp(12));
    page.addView(v, p);
  }
  void disable(View view, java.util.Map<View, Boolean> states) {
    states.put(view, view.isEnabled());
    view.setEnabled(false);
    if (view instanceof ViewGroup)
      for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++)
        disable(((ViewGroup) view).getChildAt(i), states);
  }
  interface Done {
    void accept(JSONObject data) throws Exception;
  }
  void request(String method, String path, JSONObject payload, Done done) {
    if (busy)
      return;
    java.util.Map<View, Boolean> states = new java.util.IdentityHashMap<>();
    busy = true;
    disable(page, states);
    feedback.setText("Consultando servidor…");
    worker.execute(() -> {
      try {
        JSONObject data = (JSONObject) api.request(method, path, payload, 5000, 15000);
        runOnUiThread(() -> {
          if (isFinishing() || isDestroyed())
            return;
          busy = false;
          if (!token.equals(vault.get("token"))
              || !account.equals(NotificationRoutes.account(vault))) {
            finish();
            return;
          }
          for (View view : states.keySet()) view.setEnabled(states.get(view));
          TextView previous = feedback;
          try {
            done.accept(data);
            if (!busy && previous == feedback)
              feedback.setText("Confirmado pelo servidor");
          } catch (Exception error) {
            feedback.setText(error.getMessage());
          }
        });
      } catch (Exception error) {
        runOnUiThread(() -> {
          if (isFinishing() || isDestroyed())
            return;
          busy = false;
          boolean uncertain = !method.equals("GET")
              && (!(error instanceof Api.Failure) || ((Api.Failure) error).status >= 500);
          if (!uncertain)
            for (View view : states.keySet()) view.setEnabled(states.get(view));
          feedback.setText(uncertain ? "Resposta não confirmada. Volte e consulte os registros "
                      + "antes de repetir a operação."
                                     : error.getMessage());
        });
      }
    });
  }
  static JSONObject json(Object... values) {
    JSONObject result = new JSONObject();
    try {
      for (int i = 0; i < values.length; i += 2) result.put((String) values[i], values[i + 1]);
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
    return result;
  }
  void home() {
    base("Administração da frota", false);
    request("GET", "/api/fleet/", null, this::overview);
  }
  void overview(JSONObject data) {
    page.removeAllViews();
    if (can("fleet_manage"))
      button(data.optBoolean("enabled") ? "Desabilitar operação da frota"
                                        : "Habilitar operação da frota",
          ()
              -> new AlertDialog.Builder(this)
                  .setTitle("Operação da frota")
                  .setMessage(data.optBoolean("enabled")
                          ? "Desabilitar a operação? O servidor exige a devolução dos veículos em "
                              + "uso."
                          : "Habilitar a operação integrada da frota?")
                  .setNegativeButton("Voltar", null)
                  .setPositiveButton("Confirmar",
                      (d, w)
                          -> request("POST", "/api/fleet/settings/",
                              json("enabled", !data.optBoolean("enabled")), result -> home()))
                  .show());
    if (can("fleet_vehicles"))
      button("Cadastrar veículo", () -> vehicleForm(new JSONObject()));
    if (can("fleet_reports"))
      button("Histórico da equipe", () -> records("history", 0));
    if (can("fleet_view_issues"))
      button("Avarias da frota", () -> records("issues", 0));
    if (can("fleet_maintenance"))
      button("Manutenções", () -> records("maintenance", 0));
    JSONArray cars = data.optJSONArray("vehicles");
    if (cars != null)
      for (int i = 0; i < cars.length(); i++) {
        JSONObject car = cars.optJSONObject(i);
        divider();
        text(car.optString("name") + " · " + car.optString("plate"), 17, true);
        JSONObject holder = car.optJSONObject("holder"), legacy = car.optJSONObject("legacy_use");
        text(!car.optBoolean("active")          ? "Inativo"
                : car.optBoolean("maintenance") ? "Em manutenção"
                : holder != null                ? "Com " + holder.optString("user_name")
                : legacy != null                ? "Em uso por " + legacy.optString("user_name")
                                                : "Disponível",
            14, false);
        if (!car.isNull("odometer"))
          text(car.optString("odometer") + " km", 13, false);
        if (car.optBoolean("maintenance_due"))
          text("Revisão por quilometragem pendente", 13, true);
        if (can("fleet_vehicles"))
          button("Editar " + car.optString("name"), () -> vehicleForm(car));
        if (can("fleet_maintenance"))
          button("Registrar manutenção · " + car.optString("name"), () -> maintenanceForm(car));
      }
  }
  EditText field(String label, String value, boolean number) {
    text(label, 13, true);
    EditText e = new EditText(this);
    e.setText(value);
    e.setTextSize(15);
    e.setTypeface(font);
    e.setSingleLine(true);
    e.setTextColor(MobileUi.ink(dark));
    e.setContentDescription(label);
    if (number)
      e.setInputType(InputType.TYPE_CLASS_NUMBER);
    e.setMinHeight(dp(48));
    e.setPadding(dp(10), dp(8), dp(10), dp(8));
    e.setBackground(MobileUi.surface(this, dark, false));
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.bottomMargin = dp(12);
    page.addView(e, p);
    return e;
  }
  CheckBox check(String title, boolean selected) {
    CheckBox b = new CheckBox(this);
    b.setText(title);
    b.setTextColor(MobileUi.ink(dark));
    b.setTypeface(font);
    b.setMinHeight(dp(48));
    b.setChecked(selected);
    page.addView(b);
    return b;
  }
  String value(EditText field) {
    return field.getText().toString().trim();
  }
  Object number(EditText field) {
    return value(field).isEmpty() ? JSONObject.NULL : Long.parseLong(value(field));
  }
  void vehicleForm(JSONObject car) {
    if (!can("fleet_vehicles"))
      return;
    boolean existing = car.optInt("id") > 0;
    base(existing ? "Editar veículo" : "Cadastrar veículo", true);
    EditText name = field("Nome do veículo", car.optString("name"), false);
    EditText plate = field("Placa", car.optString("plate"), false);
    EditText brand = field("Marca / modelo", car.optString("brand"), false);
    EditText year = field("Ano", car.isNull("year") ? "" : car.optString("year"), true);
    EditText odometer =
        field("Quilometragem", car.isNull("odometer") ? "" : car.optString("odometer"), true);
    odometer.setEnabled(!existing || can("fleet_manage"));
    EditText next = field("Próxima revisão (km)",
        car.isNull("next_maintenance_km") ? "" : car.optString("next_maintenance_km"), true);
    EditText notes = field("Observações", car.optString("notes"), false);
    notes.setSingleLine(false);
    CheckBox active =
        can("fleet_manage") ? check("Veículo ativo", car.optBoolean("active", true)) : null;
    CheckBox maintenance = can("fleet_manage")
        ? check("Indisponível para manutenção", car.optBoolean("maintenance"))
        : null;
    EditText reason = existing && can("fleet_manage")
        ? field("Motivo da correção do hodômetro", "", false)
        : null;
    button("Salvar veículo", () -> {
      try {
        JSONObject payload = json("name", value(name), "plate",
            value(plate).toUpperCase(java.util.Locale.ROOT), "brand", value(brand), "year",
            number(year), "next_maintenance_km", number(next), "notes", value(notes));
        if (!existing || can("fleet_manage"))
          payload.put("odometer", number(odometer));
        if (existing)
          payload.put("version", car.optInt("version"));
        if (active != null)
          payload.put("active", active.isChecked()).put("maintenance", maintenance.isChecked());
        if (reason != null && !value(reason).isEmpty())
          payload.put("reason", value(reason));
        request(existing ? "PATCH" : "POST",
            "/api/fleet/vehicles/" + (existing ? car.optInt("id") + "/" : ""), payload,
            result -> home());
      } catch (Exception error) {
        feedback.setText("Confira os campos numéricos.");
      }
    });
  }
  void maintenanceForm(JSONObject car) {
    if (!can("fleet_maintenance"))
      return;
    base("Registrar manutenção", true);
    text(car.optString("name") + " · " + car.optString("plate"), 16, true);
    String[] kinds = {"preventive", "corrective", "tires", "review", "other"};
    Spinner kind = new Spinner(this);
    kind.setContentDescription("Tipo de manutenção");
    kind.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item,
        new String[] {"Preventiva", "Corretiva", "Pneus", "Revisão", "Outra"}));
    page.addView(kind, new LinearLayout.LayoutParams(-1, dp(48)));
    final String[] selectedDay = {ManagementActivity.today()};
    Button day = button("Data: " + ManagementActivity.dateLabel(selectedDay[0]), () -> {});
    day.setContentDescription("Data da manutenção");
    day.setOnClickListener(v -> {
      if (busy)
        return;
      String[] p = selectedDay[0].split("-");
      new DatePickerDialog(this, (picker, year, month, date) -> {
        selectedDay[0] =
            String.format(java.util.Locale.US, "%04d-%02d-%02d", year, month + 1, date);
        day.setText("Data: " + ManagementActivity.dateLabel(selectedDay[0]));
      }, Integer.parseInt(p[0]), Integer.parseInt(p[1]) - 1, Integer.parseInt(p[2])).show();
    });
    EditText km =
        field("Quilometragem", car.isNull("odometer") ? "" : car.optString("odometer"), true);
    EditText description = field("Descrição da manutenção", "", false);
    description.setSingleLine(false);
    EditText workshop = field("Oficina", "", false);
    EditText cost = can("fleet_costs") ? field("Custo (R$)", "", false) : null;
    if (cost != null) {
      cost.setKeyListener(android.text.method.DigitsKeyListener.getInstance("0123456789.,"));
      cost.setRawInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
    }
    button("Registrar manutenção", () -> {
      try {
        JSONObject payload = json("vehicle", car.optInt("id"), "kind",
            kinds[kind.getSelectedItemPosition()], "day", selectedDay[0], "odometer", number(km),
            "description", value(description), "workshop", value(workshop));
        if (cost != null && !value(cost).isEmpty())
          payload.put("cost", value(cost).replace(',', '.'));
        request("POST", "/api/fleet/maintenance/", payload, result -> records("maintenance", 0));
      } catch (Exception error) {
        feedback.setText("Confira a quilometragem e o custo.");
      }
    });
  }
  static String stateLabel(String state) {
    switch (state) {
      case "pending":
        return "Pendente";
      case "analysis":
        return "Em análise";
      case "maintenance":
        return "Em manutenção";
      case "resolved":
        return "Resolvida";
      default:
        return state;
    }
  }
  void records(String area, int offset) {
    if (area.equals("history") && !can("fleet_reports"))
      return;
    if (area.equals("maintenance") && !can("fleet_maintenance"))
      return;
    if (area.equals("issues") && !can("fleet_view_issues"))
      return;
    base(area.equals("history")     ? "Histórico da equipe"
            : area.equals("issues") ? "Avarias"
                                    : "Manutenções",
        true);
    request("GET", "/api/fleet/" + area + "/?offset=" + offset, null, data -> {
      JSONArray rows = data.optJSONArray("results");
      if (rows == null || rows.length() == 0)
        text("Nenhum registro encontrado.", 14, false);
      else
        for (int i = 0; i < rows.length(); i++) {
          JSONObject row = rows.optJSONObject(i);
          LinearLayout container=page;
          if(area.equals("history")){LinearLayout section=new LinearLayout(this);section.setOrientation(LinearLayout.VERTICAL);section.setPadding(dp(14),dp(12),dp(14),dp(12));section.setBackground(MobileUi.surface(this,dark,false));LinearLayout.LayoutParams sectionSize=new LinearLayout.LayoutParams(-1,-2);sectionSize.topMargin=dp(12);container.addView(section,sectionSize);page=section;}else divider();
          text(row.optString("vehicle_name"), 16, true);
          if (area.equals("history")) {
            text(row.optString("user_name") + " · " + row.optString("plate"), 14, true);
            text("Retirada: " + NotificationRoutes.when(row.optString("started_at"))
                    + ("automatic_midnight".equals(row.optString("release_reason")) ? "\nLiberação automática: " : "\nDevolução: ")
                    + (row.isNull("ended_at") ? "Em uso"
                                              : NotificationRoutes.when(row.optString("ended_at")))
                    + "\nKM: " + (row.isNull("start_km")?"Não informada":row.optString("start_km")) + " → "
                    + (row.isNull("end_km") ? (row.isNull("ended_at")?"Em uso":"Não informada") : row.optString("end_km")),
                13, false);
            if (!row.optString("end_notes").trim().isEmpty())
              text(row.optString("end_notes"), 13, false);
            JSONArray inspections = row.optJSONArray("inspections");
            if (inspections != null && inspections.length() > 0)
              button("Ver inspeções (" + inspections.length() + ")", () -> inspections(row));
          } else {
            text(row.optString("description"), 14, false);
            if (area.equals("issues")) {
              text(stateLabel(row.optString("state")) + " · " + row.optString("actor"), 13, true);
              if (!row.optString("resolution").isEmpty())
                text(row.optString("resolution"), 13, false);
              if (can("fleet_view_issues") && !"resolved".equals(row.optString("state")) && can("fleet_resolve_issues"))
                button("Resolver avaria", () -> issueForm(row));
              if (can("fleet_view_issues") && can("fleet_edit_issues")) {
                button("Corrigir / reabrir", () -> issueCorrection(row));
                if (row.optInt("occurrence_count") > 0) button("Observações dos checklists", () -> issueNotes(row, 0));
              }
            } else {
              text(row.optString("day") + " · " + row.optString("odometer") + " km\n"
                      + row.optString("workshop"),
                  13, false);
              if (can("fleet_costs") && !row.isNull("cost"))
                text("Custo: "
                        + java.text.NumberFormat
                            .getCurrencyInstance(new java.util.Locale("pt", "BR"))
                            .format(new java.math.BigDecimal(row.optString("cost"))),
                    14, true);
            }
          }
          page=container;
        }
      if (offset > 0)
        button("Página anterior", () -> records(area, Math.max(0, offset - 50)));
      if (!data.isNull("next"))
        button("Próxima página", () -> records(area, data.optInt("next")));
    });
  }
  void inspections(JSONObject row) {
    if (!can("fleet_reports"))
      return;
    base("Inspeções do veículo", true);
    text(row.optString("vehicle_name") + " · " + row.optString("user_name"), 16, true);
    JSONArray entries = row.optJSONArray("inspections");
    if (entries == null)
      return;
    for (int j = 0; j < entries.length(); j++) {
      JSONObject inspection = entries.optJSONObject(j);
      LinearLayout container=page,section=new LinearLayout(this);section.setOrientation(LinearLayout.VERTICAL);section.setPadding(dp(14),dp(12),dp(14),dp(12));section.setBackground(MobileUi.surface(this,dark,false));
      LinearLayout.LayoutParams sectionSize=new LinearLayout.LayoutParams(-1,-2);sectionSize.topMargin=dp(12);container.addView(section,sectionSize);page=section;
      String kind=inspection.optString("kind");text(kind.equals("pickup")?"Retirada":kind.equals("return")?"Devolução":"Inspeção diária",15,true).setTextColor(MobileUi.blue(dark));
      text(inspection.optString("actor") + " · "
              + NotificationRoutes.when(inspection.optString("created_at")),
          14, true);
      String fuel = inspection.optString("fuel");
      for (int i = 0; i < FleetActivity.FUELS.length; i++)
        if (FleetActivity.FUELS[i].equals(fuel))
          fuel = FleetActivity.FUEL_LABEL[i];
      text((inspection.isNull("odometer")?"Quilometragem não informada":inspection.optString("odometer")+" km") + " · Combustível: " + fuel, 13, false);
      JSONObject answers = inspection.optJSONObject("answers");
      if (answers != null)
        for (String key : FleetActivity.checklistKeys(inspection))
          if (answers.has(key))
            text((answers.optBoolean(key)?"✓  ":"⚠  ")+FleetActivity.checklistItems(inspection).optString(key, key) + ": "
                    + (answers.optBoolean(key) ? "Normal" : "Problema"),
                13, false).setTextColor(answers.optBoolean(key)?MobileUi.muted(dark):(dark?0xfff0c574:0xff855207));
      if (!inspection.optString("notes").trim().isEmpty()){
        text("Observação",12,true).setTextColor(MobileUi.muted(dark));text(inspection.optString("notes").trim(), 14, false);
      }
      JSONArray photos = inspection.optJSONArray("photos");
      if (photos != null)
        for (int k = 0; k < photos.length(); k++) {
          JSONObject photo = photos.optJSONObject(k);
          String caption = "Foto " + (k + 1);
          for (int i = 0; i < FleetActivity.POS.length; i++)
            if (FleetActivity.POS[i].equals(photo.optString("position")))
              caption = i==5?"Foto complementar":FleetActivity.POS_LABEL[i];
          final String title = caption;
          button("Ver foto · " + title, () -> photo(photo.optString("url"), title));
        }
      page=container;
    }
  }
  void photo(String path, String title) {
    if (busy || !can("fleet_reports") || !path.matches("/api/fleet/photos/[a-fA-F0-9-]{36}/file/"))
      return;
    busy = true;
    feedback.setText("Carregando foto…");
    worker.execute(() -> {
      try {
        java.net.HttpURLConnection connection = api.open(path, "GET");
        byte[] bytes;
        try {
          connection.setConnectTimeout(5000);
          connection.setReadTimeout(15000);
          if (connection.getResponseCode() != 200)
            throw new java.io.IOException("Foto indisponível ou acesso negado.");
          try (java.io.InputStream in = connection.getInputStream();
              java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] block = new byte[8192];
            int n;
            while ((n = in.read(block)) != -1) {
              if (out.size() + n > 8 * 1024 * 1024)
                throw new java.io.IOException("Foto excede o limite de prévia.");
              out.write(block, 0, n);
            }
            bytes = out.toByteArray();
          }
        } finally {
          connection.disconnect();
        }
        android.graphics.BitmapFactory.Options options =
            new android.graphics.BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        options.inSampleSize = 1;
        while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 1280)
          options.inSampleSize *= 2;
        options.inJustDecodeBounds = false;
        android.graphics.Bitmap bitmap =
            android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (bitmap == null)
          throw new java.io.IOException("Foto inválida.");
        runOnUiThread(() -> {
          busy = false;
          if (isDestroyed() || isFinishing() || !token.equals(vault.get("token"))
              || !account.equals(NotificationRoutes.account(vault))) {
            bitmap.recycle();
            return;
          }
          if (photoDialog != null)
            photoDialog.dismiss();
          photoDialog=FleetPhotoViewer.show(host,bitmap,title,dark,font);
          feedback.setText("");
        });
      } catch (Exception error) {
        runOnUiThread(() -> {
          busy = false;
          if (!isFinishing() && !isDestroyed())
            feedback.setText(error.getMessage());
        });
      }
    });
  }
  void issueForm(JSONObject row) {
    if (!can("fleet_view_issues")||!can("fleet_resolve_issues"))
      return;
    base("Atualizar avaria", true);
    text(row.optString("vehicle_name"), 17, true);
    text(row.optString("description"), 14, false);
    EditText resolution = field("O que foi feito para resolver", "", false);
    resolution.setSingleLine(false);
    button("Resolver avaria", () -> request("PATCH", "/api/fleet/issues/" + row.optInt("id") + "/",
        json("version", row.optInt("version"), "state", "resolved", "resolution", value(resolution)),
        data -> records("issues", 0)));
  }

  void issueCorrection(JSONObject row) {
    if (!can("fleet_view_issues") || !can("fleet_edit_issues")) return;
    base("Corrigir / reabrir avaria", true);
    text(row.optString("vehicle_name"), 17, true);
    EditText description = field("Observação / descrição do problema", row.optString("description"), false);
    description.setSingleLine(false);
    boolean resolved = "resolved".equals(row.optString("state"));
    CheckBox reopen = resolved ? check("Reabrir problema", false) : null;
    EditText resolution = resolved ? field("Correção da resolução", row.optString("resolution"), false) : null;
    if (resolution != null) resolution.setSingleLine(false);
    if (reopen != null) reopen.setOnCheckedChangeListener((b, selected) -> resolution.setEnabled(!selected));
    EditText reason = field("Motivo da correção", "", false);
    reason.setSingleLine(false);
    button("Salvar correção", () -> {
      JSONObject payload = json("version", row.optInt("version"), "description", value(description), "reason", value(reason));
      if (resolved) {
        FleetActivity.put(payload, "state", reopen.isChecked() ? "pending" : "resolved");
        FleetActivity.put(payload, "resolution", reopen.isChecked() ? "" : value(resolution));
      }
      request("PATCH", "/api/fleet/issues/" + row.optInt("id") + "/", payload, data -> records("issues", 0));
    });
  }

  void issueNotes(JSONObject issue, int offset) {
    if (!can("fleet_view_issues") || !can("fleet_edit_issues")) return;
    base("Observações dos checklists", true);
    request("GET", "/api/fleet/issues/" + issue.optInt("id") + "/occurrences/?offset=" + offset, null, data -> {
      JSONArray rows = data.optJSONArray("results");
      if (rows != null) for (int i=0; i<rows.length(); i++) {
        JSONObject occurrence = rows.optJSONObject(i);
        divider();
        text(occurrence.optString("actor") + " · " + NotificationRoutes.when(occurrence.optString("reported_at")), 14, true);
        if (!occurrence.optString("notes").trim().isEmpty()) text(occurrence.optString("notes"), 14, false);
        JSONObject revision = occurrence.optJSONObject("notes_revision");
        if (revision != null) {
          text("Observação revisada: " + revision.optString("notes"), 14, false);
          text(revision.optString("actor") + " · " + NotificationRoutes.when(revision.optString("created_at")) + " · " + revision.optString("reason"), 12, false);
        }
        button("Corrigir observação", () -> {
          base("Revisar observação", true);
          EditText note = field("Observação revisada", revision == null ? occurrence.optString("notes") : revision.optString("notes"), false);
          note.setSingleLine(false);
          EditText reason = field("Motivo da revisão", "", false); reason.setSingleLine(false);
          button("Salvar revisão", () -> request("PATCH", "/api/fleet/issues/" + issue.optInt("id") + "/",
              json("version", issue.optInt("version"), "occurrence", occurrence.optInt("id"), "observation", value(note), "reason", value(reason)),
              saved -> records("issues", 0)));
        });
      }
      if (offset > 0) button("Relatos anteriores", () -> issueNotes(issue, Math.max(0, offset - 50)));
      if (!data.isNull("next")) button("Mais relatos", () -> issueNotes(issue, data.optInt("next")));
    });
  }
}
