package br.com.pontocom.agenda;

import android.app.*;
import android.content.Intent;
import android.graphics.Typeface;
import android.os.*;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Contact-only form; drafts survive connection loss and never enter the execution queue. */
public class ClientContactActivity extends Activity {
  final String[] keys = {"phone", "email", "contact", "address"};
  final String[] labels = {"Telefone", "E-mail para ordens de serviço", "Pessoa de contato", "Endereço principal"};
  final LinkedHashMap<String, EditText> fields = new LinkedHashMap<>();
  final ArrayList<ExtraRow> extras = new ArrayList<>();
  final ExecutorService worker = Executors.newSingleThreadExecutor();
  final Handler handler = new Handler(Looper.getMainLooper());
  Vault vault; Api api; JSONObject base; String account, token, draftKey; Typeface font;
  boolean dark, busy, loaded, finished, draftStored;
  LinearLayout root, body, extrasBox; TextView message; Button save, cancel; RefreshControl refresh; int id;
  final Runnable persist = () -> persistDraft();

  static final class ExtraRow {
    String id; EditText label; EditText address; LinearLayout box;
  }

  int dp(int n) { return MobileUi.dp(this, n); }

  @Override public void onCreate(Bundle state) {
    vault = new Vault(this); dark = vault.get("theme").equals("dark");
    setTheme(dark ? R.style.AppThemeDark : R.style.AppTheme); super.onCreate(state);
    JSONObject user = ManagementActivity.object(vault.get("user"));
    if (vault.get("token").isEmpty() || !MobileUi.can(user, "mobile_view_clients")
        || !MobileUi.can(user, "update_client_contacts")) { finish(); return; }
    account = NotificationRoutes.account(vault); token = vault.get("token");
    api = new Api(vault, vault.get("server"), token);
    font = Typeface.createFromAsset(getAssets(), "NotoSans-Regular.ttf");
    base = ManagementActivity.object(getIntent().getStringExtra("client"));
    id = base.optInt("id"); if (id <= 0) { finish(); return; }
    draftKey = "client-contact-draft-" + account + "-" + id;
    JSONObject draft = ManagementActivity.object(vault.get(draftKey));
    if (draft.optInt("id") == id && draft.optJSONObject("base") != null) base = draft.optJSONObject("base");
    build();
    JSONObject values = draft.optJSONObject("values");
    if (values != null) for (String key : keys) fields.get(key).setText(values.optString(key, base.optString(key)));
    JSONArray draftExtras = draft.optJSONArray("extra_addresses");
    if (draftExtras != null) replaceExtras(draftExtras);
    else replaceExtras(base.optJSONArray("extra_addresses"));
    loaded = true; loadCurrent(false);
  }

  TextView text(String value, int size, boolean bold) {
    TextView t = new TextView(this); t.setText(value); t.setTextSize(size);
    t.setTextColor(MobileUi.ink(dark)); t.setTypeface(font, bold ? Typeface.BOLD : Typeface.NORMAL);
    return t;
  }

  void build() {
    root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL);
    root.setPadding(dp(16), 0, dp(16), 0); root.setBackgroundColor(dark ? 0xff111d2c : 0xfff4f7fb);
    root.setOnApplyWindowInsetsListener((v, i) -> {
      v.setPadding(dp(16) + i.getSystemWindowInsetLeft(), i.getSystemWindowInsetTop(),
          dp(16) + i.getSystemWindowInsetRight(), i.getSystemWindowInsetBottom());
      return i;
    });
    setContentView(root);
    LinearLayout heading = new LinearLayout(this); heading.setGravity(Gravity.CENTER_VERTICAL);
    heading.addView(MobileUi.icon(this, dark, R.drawable.ic_back, "Voltar ao cliente", this::finish),
        new LinearLayout.LayoutParams(dp(48), dp(48)));
    heading.addView(text("Atualizar cliente", 21, true), new LinearLayout.LayoutParams(0, -2, 1));
    refresh = new RefreshControl(this, dark, "Conferir cadastro atual", "Consultando cadastro",
        () -> loadCurrent(true));
    heading.addView(refresh, new LinearLayout.LayoutParams(dp(48), dp(48)));
    root.addView(heading);
    TextView name = text(base.optString("name"), 15, true);
    name.setPadding(0, dp(6), 0, dp(10)); root.addView(name);
    ScrollView scroll = new ScrollView(this);
    body = new LinearLayout(this); body.setOrientation(LinearLayout.VERTICAL);
    scroll.addView(body); root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
    for (int n = 0; n < keys.length; n++) {
      final String key = keys[n];
      TextView label = text(labels[n], 12, true); label.setPadding(0, dp(12), 0, dp(6)); body.addView(label);
      EditText e = field(labels[n], key.equals("address"));
      e.setInputType(key.equals("email")
          ? InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
          : key.equals("phone") ? InputType.TYPE_CLASS_PHONE
          : InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
      e.setFilters(new InputFilter[]{new InputFilter.LengthFilter(key.equals("email") ? 254 : 500)});
      e.setText(base.optString(key));
      body.addView(e, new LinearLayout.LayoutParams(-1, -2));
      fields.put(key, e);
      e.addTextChangedListener(watch());
    }
    TextView extrasTitle = text("Endereços adicionais", 14, true);
    extrasTitle.setPadding(0, dp(18), 0, dp(4)); body.addView(extrasTitle);
    TextView extrasNote = text("Locais da agenda. O endereço principal da loja permanece separado.", 12, false);
    extrasNote.setTextColor(MobileUi.muted(dark)); extrasNote.setPadding(0, 0, 0, dp(8)); body.addView(extrasNote);
    extrasBox = new LinearLayout(this); extrasBox.setOrientation(LinearLayout.VERTICAL); body.addView(extrasBox);
    Button add = new Button(this); MobileUi.button(add, dark); add.setText("Adicionar endereço");
    add.setOnClickListener(v -> { if (extras.size() >= 20) return; addExtra("", "", ""); persistDraft(); });
    body.addView(add, new LinearLayout.LayoutParams(-1, dp(48)));
    message = text("", 13, false); message.setPadding(0, dp(12), 0, dp(8)); body.addView(message);
    TextView note = text("Os ajustes ficam na agenda e são preservados nas atualizações da loja. Atendimentos abertos com o mesmo endereço acompanham a alteração ao sincronizar.", 12, false);
    note.setTextColor(MobileUi.muted(dark)); note.setPadding(0, dp(10), 0, dp(10)); body.addView(note);
    LinearLayout actions = new LinearLayout(this); actions.setPadding(0, dp(8), 0, dp(8));
    cancel = new Button(this); MobileUi.button(cancel, dark); cancel.setText("Cancelar");
    cancel.setOnClickListener(v -> { finished = true; vault.put(draftKey, ""); finish(); });
    save = new Button(this); MobileUi.button(save, dark); save.setText("Salvar contatos");
    save.setOnClickListener(v -> save());
    LinearLayout.LayoutParams left = new LinearLayout.LayoutParams(0, dp(50), 1); left.rightMargin = dp(4);
    actions.addView(cancel, left);
    LinearLayout.LayoutParams right = new LinearLayout.LayoutParams(0, dp(50), 1); right.leftMargin = dp(4);
    actions.addView(save, right); root.addView(actions);
  }

  EditText field(String description, boolean multi) {
    EditText e = new EditText(this); e.setTextSize(15); e.setTypeface(font);
    e.setTextColor(MobileUi.ink(dark)); e.setHintTextColor(MobileUi.muted(dark));
    e.setContentDescription(description); e.setPadding(dp(12), dp(10), dp(12), dp(10));
    e.setMinHeight(dp(48)); e.setBackground(MobileUi.surface(this, dark, false));
    e.setSingleLine(!multi); return e;
  }

  TextWatcher watch() {
    return new TextWatcher() {
      public void beforeTextChanged(CharSequence s, int a, int c, int f) {}
      public void afterTextChanged(Editable e) {}
      public void onTextChanged(CharSequence s, int a, int b, int c) {
        if (loaded) { handler.removeCallbacks(persist); handler.postDelayed(persist, 500); }
      }
    };
  }

  void replaceExtras(JSONArray rows) {
    extrasBox.removeAllViews(); extras.clear();
    if (rows == null) return;
    for (int i = 0; i < rows.length(); i++) {
      JSONObject row = rows.optJSONObject(i);
      if (row == null) continue;
      if ("primary".equals(row.optString("id")) || "primary".equals(row.optString("source"))) continue;
      addExtra(row.optString("id"), row.optString("label"), row.optString("address"));
    }
  }

  void addExtra(String id, String label, String address) {
    ExtraRow row = new ExtraRow(); row.id = id == null ? "" : id;
    row.box = new LinearLayout(this); row.box.setOrientation(LinearLayout.VERTICAL);
    row.box.setPadding(0, dp(6), 0, dp(6));
    row.label = field("Rótulo do endereço", false);
    row.label.setHint("Rótulo"); row.label.setFilters(new InputFilter[]{new InputFilter.LengthFilter(80)});
    row.label.setText(label); row.label.addTextChangedListener(watch());
    row.address = field("Endereço adicional", true);
    row.address.setHint("Endereço completo"); row.address.setFilters(new InputFilter[]{new InputFilter.LengthFilter(500)});
    row.address.setText(address); row.address.addTextChangedListener(watch());
    Button remove = new Button(this); MobileUi.button(remove, dark); remove.setText("Remover");
    remove.setOnClickListener(v -> {
      extras.remove(row); extrasBox.removeView(row.box); persistDraft();
    });
    row.box.addView(row.label, new LinearLayout.LayoutParams(-1, -2));
    LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(-1, -2); gap.topMargin = dp(6);
    row.box.addView(row.address, gap);
    LinearLayout.LayoutParams removeSize = new LinearLayout.LayoutParams(-1, dp(44)); removeSize.topMargin = dp(6);
    row.box.addView(remove, removeSize);
    extras.add(row); extrasBox.addView(row.box, new LinearLayout.LayoutParams(-1, -2));
  }

  JSONObject values() {
    JSONObject result = new JSONObject();
    try { for (String key : keys) result.put(key, fields.get(key).getText().toString().trim()); }
    catch (JSONException ignored) {}
    return result;
  }

  JSONArray extrasValues() throws Exception {
    JSONArray out = new JSONArray();
    for (ExtraRow row : extras) {
      String address = row.address.getText().toString().trim();
      if (address.isEmpty()) continue;
      JSONObject item = new JSONObject()
          .put("label", row.label.getText().toString().trim())
          .put("address", address);
      if (row.id != null && !row.id.isEmpty()) item.put("id", row.id);
      out.put(item);
    }
    return out;
  }

  void persistDraft() {
    if (!loaded || finished || !account.equals(NotificationRoutes.account(vault))) return;
    try {
      vault.put(draftKey, new JSONObject().put("id", id).put("base", base)
          .put("values", values()).put("extra_addresses", extrasValues()).toString());
      draftStored = true;
    } catch (Exception e) {
      draftStored = false;
      message.setText("Não foi possível preservar o rascunho. Mantenha esta tela aberta.");
    }
  }

  interface Result { void done(JSONObject result); }

  void request(String method, JSONObject payload, Result result) {
    if (busy) return;
    busy = true; save.setEnabled(false); refresh.setEnabled(false);
    boolean saving = method.equals("PATCH");
    refresh.setBusy(!saving); cancel.setEnabled(!saving);
    if (saving) {
      for (EditText field : fields.values()) field.setEnabled(false);
      for (ExtraRow row : extras) { row.label.setEnabled(false); row.address.setEnabled(false); }
    }
    worker.execute(() -> {
      try {
        JSONObject reply = (JSONObject) api.request(method, "/api/clients/" + id + "/contact/", payload, 5000, 12000);
        runOnUiThread(() -> { if (!valid()) return; requestFinished(); result.done(reply); });
      } catch (Exception error) {
        runOnUiThread(() -> {
          if (!valid()) return; requestFinished();
          message.setText(error.getMessage() + (draftStored
              ? "\nRascunho mantido neste celular."
              : "\nMantenha esta tela aberta para preservar os dados."));
        });
      }
    });
  }

  private void requestFinished() {
    busy = false; save.setEnabled(true); refresh.setBusy(false); refresh.setEnabled(true); cancel.setEnabled(true);
    for (EditText field : fields.values()) field.setEnabled(true);
    for (ExtraRow row : extras) { row.label.setEnabled(true); row.address.setEnabled(true); }
  }

  boolean valid() {
    return !isDestroyed() && !isFinishing()
        && account.equals(NotificationRoutes.account(vault)) && token.equals(vault.get("token"));
  }

  void loadCurrent(boolean explicit) {
    if (busy) return;
    final JSONObject old = base;
    message.setText("Conferindo cadastro…");
    request("GET", null, current -> {
      try {
        JSONObject typed = values();
        JSONArray typedExtras = extrasValues();
        loaded = false;
        for (String key : keys)
          if (typed.optString(key).equals(old.optString(key)))
            fields.get(key).setText(current.optString(key));
        JSONArray currentExtras = current.optJSONArray("extra_addresses");
        if (typedExtras.length() == 0 || sameExtras(typedExtras, old.optJSONArray("extra_addresses")))
          replaceExtras(currentExtras);
        base = current; loaded = true;
        message.setText(explicit
            ? "Cadastro atual carregado. Seus ajustes foram preservados; confira e salve."
            : "");
        persistDraft();
      } catch (Exception error) { message.setText(error.getMessage()); }
    });
  }

  boolean sameExtras(JSONArray a, JSONArray b) throws Exception {
    return ServiceAddresses.extrasPayload(a).toString().equals(ServiceAddresses.extrasPayload(b).toString());
  }

  void save() {
    persistDraft();
    try {
      JSONObject typed = values(), changes = new JSONObject();
      for (String key : keys)
        if (!typed.optString(key).equals(base.optString(key))) changes.put(key, typed.optString(key));
      JSONArray extrasNow = extrasValues();
      JSONArray extrasBefore = ServiceAddresses.extrasPayload(base.optJSONArray("extra_addresses"));
      if (!extrasNow.toString().equals(extrasBefore.toString())) changes.put("extra_addresses", extrasNow);
      if (changes.length() == 0) {
        finished = true; vault.put(draftKey, "");
        setResult(RESULT_OK, new Intent().putExtra("client", base.toString())); finish(); return;
      }
      message.setText("Salvando contatos…");
      request("PATCH", new JSONObject().put("version", base.optInt("version")).put("changes", changes), result -> {
        ClientCatalog.changed(this);
        finished = true; vault.put(draftKey, ""); vault.put("management-" + account + "-clients", "");
        setResult(RESULT_OK, new Intent().putExtra("client", result.toString()));
        Toast.makeText(this, "Contatos atualizados.", Toast.LENGTH_SHORT).show();
        finish();
      });
    } catch (Exception error) { message.setText(error.getMessage()); }
  }

  @Override protected void onPause() { persistDraft(); super.onPause(); }
  @Override protected void onDestroy() {
    handler.removeCallbacksAndMessages(null); worker.shutdownNow(); super.onDestroy();
  }
}
