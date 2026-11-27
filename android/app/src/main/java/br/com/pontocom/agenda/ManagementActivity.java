package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.os.*;
import android.text.*;
import android.view.*;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import java.text.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Read-only supervision. Its snapshots never enter OfflineStore or acquire execution tickets. */
public class ManagementActivity extends Activity {
  Vault vault;
  Api api;
  JSONObject user;
  boolean dark;
  Typeface font;
  String section = "agenda", date = today(), query = "";
  int technician, pageNumber = 1, nextPage;
  volatile int generation;
  volatile boolean loading;
  boolean details, clientsOnly;
  LinearLayout root, filters, tabs;
  TextView state;
  RefreshControl sync;
  Button dateButton;
  DayNavigation dayNavigation;
  AlertDialog businessHoursDialog;
  FleetAdminPanel fleetPanel;
  JSONObject selectedClient;
  TeamAvatars avatars;
  ListView list;
  final ArrayList<JSONObject> rows = new ArrayList<>();
  final ExecutorService worker = Executors.newFixedThreadPool(2);
  final Handler handler = new Handler(Looper.getMainLooper());
  final LinkedHashMap<String, JSONObject> memory =
      new LinkedHashMap<String, JSONObject>(12, .75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, JSONObject> entry) {
          return size() > 12;
        }
      };
  Runnable searchTask;
  RowAdapter adapter;
  String account;
  static JSONObject object(String value) {
    try {
      return new JSONObject(value);
    } catch (Exception ignored) {
      return new JSONObject();
    }
  }
  static String today() {
    SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
    f.setTimeZone(AgendaTime.zone());
    return f.format(new Date());
  }
  static String day(String iso) {
    if (iso.length() >= 16)
      return iso.substring(0, 10);
    long at = NotificationRoutes.stamp(iso);
    SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
    f.setTimeZone(AgendaTime.zone());
    return f.format(new Date(at));
  }
  static String dateLabel(String day) {
    String[] p = day.split("-");
    return p.length == 3 ? p[2] + "/" + p[1] + "/" + p[0] : day;
  }
  static String hour(String iso) {
    if (iso.length() >= 16)
      return iso.substring(11, 16);
    String value = NotificationRoutes.when(iso);
    return value.length() > 6 ? value.substring(6) : value;
  }
  static String when(String iso) {
    return iso.length() >= 16 ? dateLabel(iso.substring(0, 10)) + " " + hour(iso) : "";
  }
  static String status(String value) {
    switch (value) {
      case "scheduled":
        return "Agendado";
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
      case "available":
        return "Disponível";
      default:
        return value;
    }
  }
  boolean can(String permission) {
    return MobileUi.can(user, permission);
  }
  int dp(int value) {
    return MobileUi.dp(this, value);
  }
  int ink() {
    return MobileUi.ink(dark);
  }
  boolean current(int request, String token) {
    return request == generation && !isFinishing() && !isDestroyed()
        && token.equals(vault.get("token")) && account.equals(NotificationRoutes.account(vault));
  }
  @Override
  public void onCreate(Bundle saved) {
    vault = new Vault(this);
    dark = vault.get("theme").equals("dark");
    setTheme(dark ? R.style.AppThemeDark : R.style.AppTheme);
    super.onCreate(saved);
    user = object(vault.get("user"));
    account = NotificationRoutes.account(vault);
    api = new Api(vault);
    font = Typeface.createFromAsset(getAssets(), "NotoSans-Regular.ttf");
    clientsOnly = getIntent().getBooleanExtra("clients_only", false);
    if (vault.get("token").isEmpty()
        || !(clientsOnly ? can("mobile_view_clients") : MobileUi.management(user))) {
      finish();
      return;
    }
    avatars = new TeamAvatars(this, api);
    section = clientsOnly ? "clients" : !can("view_team") ? "fleet" : "agenda";
    if (!clientsOnly && getIntent().getStringExtra("section") != null && MobileUi.fleetAdmin(user)) section = "fleet";
    if (saved != null) {
      section = saved.getString("section", section);
      date = saved.getString("date", date);
      query = saved.getString("query", "");
      technician = saved.getInt("technician");
    }
    if (section.equals("services")) section = can("view_team") ? "agenda" : "fleet";
    if (clientsOnly)
      section = "clients";
    else if (section.equals("clients"))
      section = "agenda";
    build();
    load(false);
    int id = getIntent().getIntExtra("appointment", 0);
    if (id > 0 && !clientsOnly && can("view_team"))
      openJob(id);
  }
  @Override
  protected void onSaveInstanceState(Bundle state) {
    state.putString("section", section);
    state.putString("date", date);
    state.putString("query", query);
    state.putInt("technician", technician);
    super.onSaveInstanceState(state);
  }
  @Override
  protected void onDestroy() {
    generation++;
    if (businessHoursDialog != null) businessHoursDialog.dismiss();
    handler.removeCallbacksAndMessages(null);
    if (fleetPanel != null) fleetPanel.close();
    if (avatars != null) avatars.close();
    worker.shutdownNow();
    super.onDestroy();
  }
  TextView label(String text, int size, boolean bold) {
    TextView t = new TextView(this);
    t.setText(text);
    t.setTextSize(size);
    t.setTextColor(ink());
    t.setTypeface(font, bold ? Typeface.BOLD : Typeface.NORMAL);
    return t;
  }
  Button button(String text, String description, Runnable action) {
    Button b = new Button(this);
    b.setStateListAnimator(null);
    b.setElevation(0);
    b.setText(text);
    b.setAllCaps(false);
    b.setTextSize(13);
    b.setSingleLine(true);
    b.setEllipsize(TextUtils.TruncateAt.END);
    b.setLetterSpacing(0);
    b.setTypeface(font);
    b.setTextColor(ink());
    b.setContentDescription(description);
    b.setMinWidth(0);
    b.setMinimumWidth(0);
    b.setMinHeight(dp(48));
    b.setPadding(dp(4), 0, dp(4), 0);
    b.setBackground(MobileUi.ripple(dark, MobileUi.surface(this, dark, false)));
    b.setOnClickListener(v -> action.run());
    return b;
  }
  void build() {
    if (fleetPanel != null) {fleetPanel.close(); fleetPanel=null;}
    details = false;
    generation++;
    pageNumber = 1;
    nextPage = 0;
    rows.clear();
    root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setFocusableInTouchMode(true);
    root.setBackgroundColor(dark ? 0xff111d2c : 0xfff4f7fb);
    root.setPadding(dp(12), 0, dp(12), 0);
    root.setOnApplyWindowInsetsListener((v, insets) -> {
      v.setPadding(dp(12) + insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
          dp(12) + insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
      return insets;
    });
    setContentView(root);
    LinearLayout heading = new LinearLayout(this);
    heading.setGravity(Gravity.CENTER_VERTICAL);
    ImageButton back =
        MobileUi.icon(this, dark, R.drawable.ic_back, "Voltar aos meus atendimentos", this::onBackPressed);
    heading.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
    LinearLayout titles = new LinearLayout(this);
    titles.setOrientation(LinearLayout.VERTICAL);
    titles.setPadding(dp(10), dp(8), dp(6), dp(8));
    titles.addView(label(clientsOnly ? "Clientes" : "Gerência", 22, true));
    titles.addView(label(user.optString("name", vault.get("username")), 12, false));
    heading.addView(titles, new LinearLayout.LayoutParams(0, -2, 1));
    if(!clientsOnly && MobileUi.management(user))
      heading.addView(ManagementNotifications.button(this,dark),new LinearLayout.LayoutParams(dp(48),dp(48)));
    heading.addView(MobileUi.icon(this,dark,R.drawable.ic_settings,"Opções",()->ChoiceDialog.show(this, dark, "Opções", "Versão instalada " + AppUpdates.installedName(this), new String[]{"Alterar minha foto"}, (dialog,index) -> startActivity(new Intent(this, ProfilePhotoActivity.class)), "Fechar", null)),new LinearLayout.LayoutParams(dp(48),dp(48)));
    root.addView(heading);
    if(!clientsOnly && !MobileUi.technician(user)) {
      LinearLayout consult=new LinearLayout(this);consult.setGravity(Gravity.END);
      consult.addView(MobileUi.icon(this,dark,R.drawable.ic_services,"Consultar serviços e valores",()->startActivity(new Intent(this,PriceCatalogActivity.class))),new LinearLayout.LayoutParams(dp(48),dp(48)));
      if(can("mobile_view_clients"))consult.addView(MobileUi.icon(this,dark,R.drawable.ic_contact,"Consultar clientes",()->startActivity(new Intent(this,ManagementActivity.class).putExtra("clients_only",true))),new LinearLayout.LayoutParams(dp(48),dp(48)));
      root.addView(consult);
    }
    LinearLayout connection = new LinearLayout(this);
    connection.setGravity(Gravity.CENTER_VERTICAL);
    sync = new RefreshControl(this, dark, clientsOnly ? "Atualizar clientes" : "Atualizar consulta de gerência",
        clientsOnly ? "Consultando clientes" : "Consultando gerência", () -> {
      pageNumber = 1;
      load(false, true);
    });
    connection.addView(sync, new LinearLayout.LayoutParams(dp(48), dp(48)));
    state = label("Consultando…", 12, false);
    state.setPadding(dp(9), 0, 0, 0);
    connection.addView(state, new LinearLayout.LayoutParams(0, -2, 1));
    root.addView(connection);
    filters = new LinearLayout(this);
    filters.setOrientation(LinearLayout.VERTICAL);
    root.addView(filters);
    if (section.equals("agenda")) {
      dayNavigation = new DayNavigation(this, dark, font, false, " da equipe",
          () -> changeDay(-1), this::pickDate, () -> {
        date = today();
        pageNumber = 1;
        dayNavigation.setDay(date, true);
        load(false);
      }, () -> changeDay(1));
      dayNavigation.today.setContentDescription("Hoje na agenda da equipe");
      dayNavigation.setDay(date, date.equals(today()));
      dateButton = dayNavigation.date;
      filters.addView(dayNavigation);
    }
    EditText search = new EditText(this);
    search.setSingleLine(true);
    search.setTextSize(14);
    search.setTypeface(font);
    search.setTextColor(ink());
    search.setHintTextColor(dark ? 0xffadbed2 : 0xff5e7086);
    search.setHint(section.equals("agenda") ? "Cliente ou número da O.S."
            : section.equals("clients")     ? "Buscar cliente por nome ou código"
            : section.equals("team")        ? "Buscar técnico"
                                            : "Buscar serviço");
    search.setContentDescription("Pesquisar na gerência");
    search.setText(query);
    search.setFilters(new InputFilter[] {new InputFilter.LengthFilter(120)});
    search.setMinHeight(dp(48));
    search.setPadding(dp(12), dp(8), dp(12), dp(8));
    search.setBackground(MobileUi.surface(this, dark, false));
    LinearLayout.LayoutParams searchSize = new LinearLayout.LayoutParams(-1, -2);
    searchSize.setMargins(0, dp(6), 0, dp(4));
    filters.addView(search, searchSize);
    search.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH);
    search.setOnEditorActionListener((v, id, event) -> {
      ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE))
          .hideSoftInputFromWindow(search.getWindowToken(), 0);
      if (searchTask != null)
        handler.removeCallbacks(searchTask);
      pageNumber = 1;
      load(false);
      return true;
    });
    search.addTextChangedListener(new TextWatcher() {
      public void beforeTextChanged(CharSequence s, int a, int c, int after) {}
      public void afterTextChanged(Editable e) {}
      public void onTextChanged(CharSequence s, int start, int before, int count) {
        query = s.toString();
        if (searchTask != null)
          handler.removeCallbacks(searchTask);
        searchTask = () -> {
          pageNumber = 1;
          load(false);
        };
        handler.postDelayed(searchTask, 350);
      }
    });
    list = new ListView(this);
    list.setDivider(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
    list.setDividerHeight(dp(8));
    list.setSelector(android.R.color.transparent);
    list.setClipToPadding(false);
    list.setPadding(0, dp(6), 0, dp(8));
    adapter = new RowAdapter();
    list.setAdapter(adapter);
    root.addView(list, new LinearLayout.LayoutParams(-1, 0, 1));
    list.setOnItemClickListener((parent, view, pos, id) -> {
      JSONObject row = rows.get(pos);
      String kind = row.optString("kind");
      if (kind.equals("more")) {
        pageNumber = nextPage;
        load(true);
      } else if (section.equals("agenda") && kind.equals("job"))
        openJob(row.optInt("id"));
      else if (section.equals("clients"))
        clientDetail(row);
      else if (section.equals("team"))
        teamDetail(row);
    });
    tabs = new LinearLayout(this);
    tabs.setGravity(Gravity.CENTER_VERTICAL);
    tabs.setPadding(0, dp(4), 0, dp(4));
    root.addView(tabs, new LinearLayout.LayoutParams(-1, dp(64)));
    if (!clientsOnly && can("view_team")) {
      tab("agenda", "Agenda");
      tab("team", "Em campo");
    }
    if (!clientsOnly && MobileUi.fleetAdmin(user)) tab("fleet", "Admin. frota");
    if (clientsOnly)
      tabs.setVisibility(View.GONE);
    if (section.equals("fleet") && !clientsOnly && MobileUi.fleetAdmin(user)) {
      filters.setVisibility(View.GONE); connection.setVisibility(View.GONE);
      int position = root.indexOfChild(list); root.removeView(list);
      android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
      root.addView(frame, position, new LinearLayout.LayoutParams(-1,0,1));
      fleetPanel = new FleetAdminPanel(this, true, view -> {frame.removeAllViews(); frame.addView(view, new android.widget.FrameLayout.LayoutParams(-1,-1));}, this::finish);
    }
    root.requestFocus();
  }
  void tab(String key, String label) {
    Button b = button(label, label + " na gerência", () -> {
      if (searchTask != null)
        handler.removeCallbacks(searchTask);
      section = key;
      query = "";
      build();
      load(false);
    });
    if (key.equals("team"))
      b.setText("Equipe");
    int icon = key.equals("agenda") ? R.drawable.ic_calendar
        : key.equals("team")        ? R.drawable.ic_team
        : key.equals("fleet")       ? R.drawable.ic_car
        : key.equals("services")    ? R.drawable.ic_services
                                    : R.drawable.ic_clients;
    MobileUi.navigation(b, dark, key.equals(section), icon);
    tabs.addView(b, new LinearLayout.LayoutParams(0, -1, 1));
  }
  void changeDay(int delta) {
    Calendar c = Calendar.getInstance(AgendaTime.zone());
    String[] parts = date.split("-");
    c.set(Integer.parseInt(parts[0]), Integer.parseInt(parts[1]) - 1, Integer.parseInt(parts[2]));
    c.add(Calendar.DAY_OF_MONTH, delta);
    date = String.format(Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR),
        c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    dayNavigation.setDay(date, date.equals(today()));
    pageNumber = 1;
    load(false);
  }
  void pickDate() {
    String[] p = date.split("-");
    new DatePickerDialog(this, (v, y, m, d) -> {
      date = String.format(Locale.US, "%04d-%02d-%02d", y, m + 1, d);
      dayNavigation.setDay(date, date.equals(today()));
      pageNumber = 1;
      load(false);
    }, Integer.parseInt(p[0]), Integer.parseInt(p[1]) - 1, Integer.parseInt(p[2])).show();
  }
  private boolean catalogReceiverRegistered;
  private final BroadcastReceiver catalogUpdates=new BroadcastReceiver(){public void onReceive(Context c,Intent intent){
    user=object(vault.get("user"));if(!can("mobile_view_clients")&&section.equals("clients")){finish();return;}
    if(section.equals("clients")&&!details&&!loading)load(false,true);
  }};
  @Override protected void onResume(){super.onResume();
    if(!catalogReceiverRegistered){if(Build.VERSION.SDK_INT>=33)registerReceiver(catalogUpdates,new IntentFilter(ClientCatalog.UPDATE),Context.RECEIVER_NOT_EXPORTED);
      else registerReceiver(catalogUpdates,new IntentFilter(ClientCatalog.UPDATE),getPackageName()+".INTERNAL",null);catalogReceiverRegistered=true;}
  }
  @Override protected void onPause(){if(catalogReceiverRegistered){unregisterReceiver(catalogUpdates);catalogReceiverRegistered=false;}super.onPause();}
  String cacheKey() {
    return section + "|" + date + "|" + technician + "|" + query + "|" + pageNumber;
  }
  void load(boolean append) {
    load(append, false);
  }
  private void load(boolean append, boolean keepVisible) {
    if (section.equals("fleet")) return;
    final int request = ++generation;
    final String token = vault.get("token"), key = cacheKey(), area = section;
    final String path = "/api/mobile/management/?section=" + area + "&date=" + date
        + "&page=" + pageNumber + "&q=" + Uri.encode(query)
        + (technician > 0 && area.equals("agenda") ? "&technician=" + technician : "");
    loading = true;
    sync.setBusy(true);
    state.setText("Consultando servidor…");
    if (!append && !keepVisible) {
      rows.clear();
      adapter.notifyDataSetChanged();
    }
    worker.execute(() -> {
      if (!current(request, token)) return;
      if(area.equals("clients")) {
        ClientCatalog.request(this);
        try(ClientCatalog catalog=new ClientCatalog(this)) {
          if(catalog.ready()) {
            JSONObject data=catalog.search(query,pageNumber);
            runOnUiThread(()->{if(current(request,token)&&!details){loading=false;sync.setBusy(false);render(data,append,!"true".equals(vault.get("server_online")));}});
            return;
          }
        } catch(Exception error) {runOnUiThread(()->{if(current(request,token)){loading=false;sync.setBusy(false);state.setText(error.getMessage());}});return;}
      }
      JSONObject cached;
      synchronized (memory) {
        cached = memory.get(key);
      }
      if (cached == null) {
        JSONObject stored = object(vault.get("management-" + account + "-" + area));
        if (key.equals(stored.optString("key"))
            && System.currentTimeMillis() - stored.optLong("saved") < 86400000L)
          cached = stored.optJSONObject("data");
      }
      if (cached != null && !append && !keepVisible) {
        final JSONObject old = cached;
        runOnUiThread(() -> {
          if (current(request, token) && !details)
            render(old, false, true);
        });
      }
      try {
        JSONObject data = (JSONObject) api.request("GET", path, null, 5000, 12000);
        if (!current(request, token))
          return;
        synchronized (memory) {
          memory.put(key, data);
        }
        vault.put("management-" + account + "-" + area,
            new JSONObject()
                .put("key", key)
                .put("saved", System.currentTimeMillis())
                .put("data", data)
                .toString());
        runOnUiThread(() -> {
          if (current(request, token) && !details) {
            JSONObject caps = data.optJSONObject("capabilities");
            if (caps != null) {
              try {
                user.put("capabilities", caps);
                vault.put("user", user.toString());
              } catch (Exception ignored) {
              }
            }
            render(data, append, false);
            loading = false;
            sync.setBusy(false);
          }
        });
      } catch (Exception error) {
        runOnUiThread(() -> {
          if (current(request, token)) {
            loading = false;
            sync.setBusy(false);
            if (error instanceof Api.Failure
                && (((Api.Failure) error).status == 401 || ((Api.Failure) error).status == 403)) {
              vault.put("management-" + account + "-" + area, "");
              synchronized (memory) {
                memory.clear();
              }
              rows.clear();
              adapter.notifyDataSetChanged();
              state.setText("Acesso indisponível. Volte e confira suas permissões.");
            } else if (error instanceof Api.Failure) {
              state.setText(error.getMessage());
            } else
              state.setText(rows.isEmpty()
                      ? "Sem conexão · tente atualizar. Nenhum registro foi alterado."
                      : "Sem conexão · consulta anterior, não é situação em tempo real.");
          }
        });
      }
    });
  }
  void render(JSONObject data, boolean append, boolean cached) {
    if (!append)
      rows.clear();
    else if (!rows.isEmpty() && rows.get(rows.size() - 1).optString("kind").equals("more"))
      rows.remove(rows.size() - 1);
    JSONArray items = data.optJSONArray("items");
    if (items != null)
      for (int i = 0; i < items.length(); i++) {
        JSONObject row = object(items.optJSONObject(i).toString());
        if (section.equals("agenda"))
          put(row, "kind", "job");
        rows.add(row);
      }
    JSONArray blocks = data.optJSONArray("blocks");
    if (blocks != null)
      for (int i = 0; i < blocks.length(); i++) rows.add(blocks.optJSONObject(i));
    if (section.equals("agenda"))
      // Server order is chronological; reservations are interleaved, not hidden behind jobs.
      Collections.sort(
          rows, (a, b) -> a.optString("starts_at").compareTo(b.optString("starts_at")));
    if (!append && section.equals("agenda")) {
      JSONArray technicians = data.optJSONArray("technicians");
      if (technicians != null) {
        View old = filters.findViewWithTag("technicians");
        if (old != null)
          filters.removeView(old);
        Spinner picker = new Spinner(this);
        picker.setTag("technicians");
        picker.setContentDescription("Filtrar técnico da equipe");
        ArrayList<String> names = new ArrayList<>();
        names.add("Todos os técnicos");
        int selected = 0;
        for (int i = 0; i < technicians.length(); i++) {
          names.add(technicians.optJSONObject(i).optString("name"));
          if (technicians.optJSONObject(i).optInt("id") == technician)
            selected = i + 1;
        }
        picker.setAdapter(
            new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, names));
        picker.setSelection(selected);
        filters.addView(picker, new LinearLayout.LayoutParams(-1, dp(48)));
        picker.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
          public void onNothingSelected(AdapterView<?> p) {}
          public void onItemSelected(AdapterView<?> p, View v, int pos, long id) {
            int chosen = pos == 0 ? 0 : technicians.optJSONObject(pos - 1).optInt("id");
            if (chosen != technician) {
              technician = chosen;
              pageNumber = 1;
              load(false);
            }
          }
        });
      }
    }
    nextPage = data.optInt("next_page");
    if (nextPage > 0) {
      JSONObject more = new JSONObject();
      put(more, "kind", "more");
      rows.add(more);
    }
    state.setText((cached ? "Consulta anterior · " : "Atualizado · ")
        + hour(data.optString("server_at")) + " · " + data.optInt("total") + " registro(s)"
        + (data.optBoolean("blocks_more") ? " · há outras reservas/ausências; filtre por técnico"
                                          : ""));
    if (rows.isEmpty())
      state.append(" · nenhum resultado");
    adapter.notifyDataSetChanged();
  }
  void put(JSONObject row, String key, Object value) {
    try {
      row.put(key, value);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }
  void openJob(int id) {
    final int request = ++generation;
    final String token = vault.get("token");
    loading = true;
    sync.setBusy(true);
    state.setText("Consultando atendimento…");
    worker.execute(() -> {
      try {
        JSONObject job = (JSONObject) api.request(
            "GET", "/api/mobile/management/appointments/" + id + "/", null, 5000, 12000);
        runOnUiThread(() -> {
          if (current(request, token)) {
            loading = false;
            date = day(job.optString("starts_at"));
            section = "agenda";
            jobDetail(job);
          }
        });
      } catch (Exception error) {
        runOnUiThread(() -> {
          if (current(request, token)) {
            loading = false;
            sync.setBusy(false);
            state.setText("Não foi possível consultar o atendimento. Confira conexão e permissão.");
          }
        });
      }
    });
  }
  LinearLayout detailPage(String title) {
    details = true;
    generation++;
    handler.removeCallbacksAndMessages(null);
    root.removeAllViews();
    root.addView(button("‹ Voltar à "
                         + (section.equals("clients") ? "lista de clientes" : "agenda da equipe"),
                     "Voltar à consulta",
                     () -> {
                       build();
                       load(false);
                     }),
        new LinearLayout.LayoutParams(-1, dp(48)));
    ScrollView scroll = new ScrollView(this);
    LinearLayout body = new LinearLayout(this);
    body.setOrientation(LinearLayout.VERTICAL);
    body.setPadding(dp(4), dp(14), dp(4), dp(18));
    scroll.addView(body);
    root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
    line(body, title, 22, true);
    return body;
  }
  void line(LinearLayout body, String text, int size, boolean bold) {
    if (text == null || text.isEmpty())
      return;
    TextView t = label(text, size, bold);
    t.setTextIsSelectable(true);
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.bottomMargin = dp(12);
    body.addView(t, p);
  }
  void contact(LinearLayout body, JSONObject row) {
    if (row.has("service_addresses") || row.has("extra_addresses"))
      ClientUi.addresses(this, body, row, row.optString("phone"), row.optString("email"),
          dark, font, this::external);
    else
      ClientUi.contacts(this, body, row.optString("address", row.optString("client_address")),
          row.optString("phone", row.optString("client_phone")),
          row.optString("email", row.optString("client_email")), dark, font, this::external);
  }
  void showBusinessHours(JSONObject hours) {
    if (businessHoursDialog != null) businessHoursDialog.dismiss();
    businessHoursDialog = ClientUi.hoursDialog(this, hours, dark, font);
    businessHoursDialog.setOnDismissListener(v -> businessHoursDialog = null);
  }
  void external(Intent intent) {
    try {
      startActivity(intent);
    } catch (ActivityNotFoundException e) {
      Toast.makeText(this, "Nenhum aplicativo disponível para esta ação.", Toast.LENGTH_LONG)
          .show();
    }
  }
  void clientDetail(JSONObject client) {
    selectedClient=client;
    LinearLayout body = detailPage(client.optString("name"));
    LinearLayout contacts = DetailUi.section(body, "CONTATO E LOCAL", dark, font);
    if (!client.optString("code").isEmpty())
      DetailUi.text(contacts, "Código: " + client.optString("code"), 12, false, dark, font);
    contact(contacts, client);
    if (!client.optString("contact").isEmpty()) DetailUi.text(contacts, "Contato: " + client.optString("contact"), 14, false, dark, font);
    if (can("mobile_view_clients") && can("update_client_contacts")) body.addView(button("Atualizar dados do cliente", "Atualizar contato do cliente", () -> startActivityForResult(new Intent(this, ClientContactActivity.class).putExtra("client",client.toString()), 83)));
    LinearLayout hours = DetailUi.section(body, "HORÁRIOS DE FUNCIONAMENTO", dark, font);
    if (client.optBoolean("business_hours_enabled"))
      ClientUi.hours(hours, BusinessHours.forClient(client, ""), dark, font);
    else
      DetailUi.text(hours, "Horários não informados.", 14, false, dark, font);
  }
  void jobDetail(JSONObject job) {
    LinearLayout body = detailPage("Atendimento #" + job.optString("identifier"));
    TextView badge = label("", 12, true);
    MobileUi.badge(badge, MobileUi.job(job, dark, System.currentTimeMillis()));
    body.addView(badge, new LinearLayout.LayoutParams(-2, -2));
    LinearLayout agenda = DetailUi.section(body, "AGENDA", dark, font);
    TextView time = DetailUi.text(agenda, when(job.optString("starts_at")) + " – "
        + hour(job.optString("ends_at")), 18, true, dark, font);
    time.setTextColor(dark ? 0xffffb768 : 0xff974905);
    LinearLayout execution = DetailUi.section(body, "EXECUÇÃO", dark, font);
    DetailUi.text(execution, "Técnico: " + job.optString("technician_name") + partners(job),
        14, false, dark, font);
    DetailUi.text(execution, "Veículo: " + (job.optString("vehicle").isEmpty()
        ? "Sem veículo" : job.optString("vehicle")), 14, false, dark, font);
    LinearLayout client = DetailUi.section(body, "CLIENTE E LOCAL", dark, font);
    ClientUi.title(this, client, job.optString("client_name"),
        job.optBoolean("business_hours_enabled"), BusinessHours.forClient(job, ""),
        19, dark, font, this::showBusinessHours);
    contact(client, job);
    LinearLayout request = DetailUi.section(body, "O QUE DEVE SER FEITO", dark, font);
    DetailUi.request(DetailUi.text(request, job.optString("description"), 16, false, dark, font), dark);
    LinearLayout service = DetailUi.section(body, "SERVIÇO", dark, font);
    DetailUi.text(service, job.optString("service_name"), 16, false, dark, font);
    if (!job.optString("resolution").isEmpty()) {
      LinearLayout resolution = DetailUi.section(body, "SERVIÇO REALIZADO", dark, font);
      DetailUi.text(resolution, job.optString("resolution"), 14, false, dark, font);
    }
  }
  void teamDetail(JSONObject member) {
    LinearLayout body = detailPage(member.optString("name"));
    line(body, member.optString("role_label"), 15, false);
  }
  @Override protected void onActivityResult(int request,int result,Intent data) {
    super.onActivityResult(request,result,data);
    if(request==83 && result==RESULT_OK) {
      memory.clear();vault.put("management-"+account+"-clients", "");
      JSONObject updated=data==null?null:object(data.getStringExtra("client"));
      if(selectedClient!=null && updated!=null){try{for(String key:new String[]{"phone","email","contact","address","version","extra_addresses","service_addresses"})if(updated.has(key))selectedClient.put(key,updated.get(key));}catch(JSONException ignored){}clientDetail(selectedClient);}
      else {build();load(false);}
    }
  }
  String partners(JSONObject row) {
    JSONArray p = row.optJSONArray("partners");
    StringBuilder names = new StringBuilder();
    if (p != null)
      for (int i = 0; i < p.length(); i++)
        names.append(" · ").append(p.optJSONObject(i).optString("name"));
    return names.toString();
  }
  @Override
  public void onBackPressed() {
    if (fleetPanel != null && fleetPanel.detail) {fleetPanel.onBackPressed(); return;}
    if (details) {
      build();
      load(false);
    } else
      super.onBackPressed();
  }
  View teamRow(JSONObject row) {
    LinearLayout box=new LinearLayout(this);box.setGravity(Gravity.CENTER_VERTICAL);box.setPadding(dp(14),dp(12),dp(14),dp(12));box.setBackground(MobileUi.surface(this,dark,false));
    android.widget.FrameLayout photo=new android.widget.FrameLayout(this);
    TextView initials=label(row.optString("name").isEmpty()?"?":row.optString("name").substring(0,1),18,true);initials.setGravity(Gravity.CENTER);initials.setBackground(MobileUi.surface(this,dark,true));photo.addView(initials,new android.widget.FrameLayout.LayoutParams(-1,-1));
    ImageView image=new ImageView(this);image.setScaleType(ImageView.ScaleType.CENTER_CROP);image.setContentDescription("Foto de "+row.optString("name"));photo.addView(image,new android.widget.FrameLayout.LayoutParams(-1,-1));
    box.addView(photo,new LinearLayout.LayoutParams(dp(44),dp(44)));
    LinearLayout names=new LinearLayout(this);names.setOrientation(LinearLayout.VERTICAL);names.setPadding(dp(12),0,0,0);names.addView(label(row.optString("name"),15,true));names.addView(label(row.optString("role_label"),12,false));box.addView(names,new LinearLayout.LayoutParams(0,-2,1));
    avatars.bind(image,row);return box;
  }
  final class RowAdapter extends BaseAdapter {
    final class Holder {
      final LinearLayout box;
      final TextView title, sub, meta, badge;
      int accent;
      Holder() {
        box = new LinearLayout(ManagementActivity.this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(16), dp(12), dp(12), dp(12));
        box.setMinimumHeight(dp(72));
        title = label("", 13, true);
        sub = label("", 15, true);
        meta = label("", 12, false);
        badge = label("", 12, true);
        title.setTextColor(MobileUi.muted(dark));
        meta.setTextColor(MobileUi.muted(dark));
        sub.setPadding(0, dp(5), 0, 0);
        meta.setPadding(0, dp(5), 0, 0);
        box.addView(title);
        box.addView(sub);
        box.addView(meta);
        LinearLayout.LayoutParams chip = new LinearLayout.LayoutParams(-2, -2);
        chip.topMargin = dp(8);
        box.addView(badge, chip);
        box.setTag(this);
      }
    }
    public int getCount() {
      return rows.size();
    }
    public Object getItem(int p) {
      return rows.get(p);
    }
    public long getItemId(int p) {
      return p;
    }
    public View getView(int pos, View reused, android.view.ViewGroup parent) {
      if (section.equals("team") && !rows.get(pos).optString("kind").equals("more")) return teamRow(rows.get(pos));
      Holder h = reused != null && reused.getTag() instanceof RowAdapter.Holder
          ? (Holder) reused.getTag()
          : new Holder();
      JSONObject row = rows.get(pos);
      String title, sub, meta, kind = row.optString("kind");
      MobileUi.Status style = null;
      if (kind.equals("more")) {
        title = "Carregar mais";
        sub = "Próxima página";
        meta = "";
      } else if (section.equals("agenda")) {
        style = kind.equals("job") ? MobileUi.job(row, dark, System.currentTimeMillis())
                                   : MobileUi.status(kind, dark);
        title = hour(row.optString("starts_at")) + " – " + hour(row.optString("ends_at")) + " · "
            + (kind.equals("job")                ? "#" + row.optString("identifier")
                    : kind.equals("reservation") ? "Reservado"
                                                 : "Ausência");
        sub = kind.equals("job") ? row.optString("client_name") : row.optString("note");
        meta = row.optString("technician_name") + partners(row)
            + (kind.equals("job") ? "\n" + row.optString("service_name")
                        + (!row.optString("execution_mode").equals("legacy") ? " · "
                                    + (row.optString("execution_mode").equals("joint")
                                            ? "Em conjunto"
                                            : "Individual")
                                                                             : "")
                                  : "");
      } else if (section.equals("services")) {
        title = row.optString("name");
        sub = "R$ " + row.optString("price").replace('.', ',')
            + (row.optString("billing_mode").equals("hourly") ? " / hora" : " · valor fixo");
        meta = row.optString("category");
      } else if (section.equals("clients")) {
        title = row.optString("name");
        sub = row.optString("address");
        meta = "Cód. " + row.optString("code") + " · " + row.optString("phone") + "\n"
            + (row.optBoolean("business_hours_enabled")
                    ? BusinessHours.status(
                          BusinessHours.forClient(row, ""), System.currentTimeMillis())
                    : "Horários não informados");
      } else {
        style = MobileUi.status(row.optString("status"), dark);
        title = row.optString("name");
        sub = status(row.optString("status"))
            + (row.optString("client").isEmpty() ? "" : " · " + row.optString("client"));
        JSONObject presence = row.optJSONObject("presence");
        meta = presence != null && presence.optBoolean("online")
            ? "Comunicação recente com o servidor"
            : "Sem comunicação recente";
        JSONObject next = row.optJSONObject("next");
        if (next != null)
          meta +=
              "\nPróximo · " + hour(next.optString("starts_at")) + " · " + next.optString("client");
      }
      h.title.setText(title);
      h.title.setTextSize(section.equals("agenda") ? 13 : 15);
      h.title.setTextColor(section.equals("agenda") ? MobileUi.muted(dark) : MobileUi.blue(dark));
      h.sub.setText(sub);
      h.sub.setTextSize(section.equals("agenda") ? 15 : 14);
      h.sub.setTypeface(font, section.equals("agenda") ? Typeface.BOLD : Typeface.NORMAL);
      if (section.equals("clients")) {
        ServiceAddressPicker.readable(h.sub, 2);
      } else {
        h.sub.setMaxLines(Integer.MAX_VALUE);
        h.sub.setSingleLine(false);
        h.sub.setEllipsize(null);
      }
      h.sub.setVisibility(sub.isEmpty() ? View.GONE : View.VISIBLE);
      h.meta.setText(meta);
      h.meta.setVisibility(meta.isEmpty() ? View.GONE : View.VISIBLE);
      h.badge.setVisibility(style == null ? View.GONE : View.VISIBLE);
      if (style != null)
        MobileUi.badge(h.badge, style);
      int accent = style == null ? 0 : style.color;
      if (h.box.getBackground() == null || h.accent != accent) {
        h.box.setBackground(style == null
                ? MobileUi.ripple(dark, MobileUi.surface(ManagementActivity.this, dark, false))
                : MobileUi.statusSurface(ManagementActivity.this, dark, style));
        h.accent = accent;
      }
      return h.box;
    }
  }
}
