package br.com.pontocom.agenda;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Typeface;
import android.net.Uri;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import java.util.List;
import org.json.JSONObject;

/** One contact and opening-hours presentation for appointments and the customer directory. */
final class ClientUi {
  interface Launcher { void open(Intent intent); }
  interface HoursAction { void show(JSONObject hours); }

  static int hoursColor(String state, boolean dark) {
    return state.equals("Aberto") ? (dark ? 0xff72d6b6 : 0xff13704f)
        : (state.equals("Em plantão") || state.equals("Plantão disponível"))
        ? (dark ? 0xffffc470 : 0xff8f5a00) : (dark ? 0xffff9690 : 0xffb3261e);
  }
  static ImageButton clock(Activity a, JSONObject input, boolean dark, HoursAction action) {
    JSONObject hours = input == null ? new JSONObject() : input;
    ImageButton clock = new ImageButton(a);
    clock.setImageResource(R.drawable.ic_clock);
    clock.setBackground(MobileUi.ripple(dark, null));
    int p = MobileUi.dp(a, 10);
    clock.setPadding(p, p, p, p);
    Runnable update = new Runnable() {
      public void run() {
        String state = BusinessHours.status(hours, System.currentTimeMillis());
        clock.setColorFilter(hoursColor(state, dark));
        clock.setContentDescription("Horários do cliente: " + state);
        clock.postDelayed(this, 60000);
      }
    };
    clock.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
      public void onViewAttachedToWindow(View v) { update.run(); }
      public void onViewDetachedFromWindow(View v) { clock.removeCallbacks(update); }
    });
    String state = BusinessHours.status(hours, System.currentTimeMillis());
    clock.setColorFilter(hoursColor(state, dark));
    clock.setContentDescription("Horários do cliente: " + state);
    clock.setOnClickListener(v -> action.show(hours));
    return clock;
  }
  static LinearLayout title(Activity a, LinearLayout parent, String name, boolean enabled,
      JSONObject hours, int size, boolean dark, Typeface font, HoursAction action) {
    LinearLayout row = new LinearLayout(a);
    row.setGravity(Gravity.CENTER_VERTICAL);
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.bottomMargin = MobileUi.dp(a, 8);
    parent.addView(row, p);
    if (enabled) row.addView(clock(a, hours, dark, action),
        new LinearLayout.LayoutParams(MobileUi.dp(a, 48), MobileUi.dp(a, 48)));
    TextView nameView = new TextView(a);
    nameView.setText(name);
    nameView.setTextSize(size);
    nameView.setTextColor(MobileUi.ink(dark));
    nameView.setTypeface(font, Typeface.BOLD);
    row.addView(nameView, new LinearLayout.LayoutParams(0, -2, 1));
    return row;
  }
  static Intent phoneIntent(ContactPhones.Number number, boolean whatsapp) {
    if (whatsapp) {
      if (number.whatsapp.isEmpty()) throw new IllegalArgumentException("Telefone sem DDD para WhatsApp.");
      return new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + number.whatsapp));
    }
    return new Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number.dial, null));
  }
  static TextView link(LinearLayout parent, String value, boolean dark, Typeface font) {
    TextView t = DetailUi.text(parent, value, 15, false, dark, font);
    t.setTextColor(dark ? 0xffafcfff : 0xff155fc6);
    t.setMinHeight(MobileUi.dp(parent.getContext(), 48));
    t.setGravity(Gravity.CENTER_VERTICAL);
    return t;
  }
  static void mapLink(Activity a, LinearLayout parent, String label, String address,
      boolean dark, Typeface font, Launcher launch) {
    if (address == null || address.trim().isEmpty()) return;
    String text = label == null || label.isEmpty() ? "⌖  " + address : "⌖  " + label + ": " + address;
    TextView t = new TextView(a);
    t.setText(text);
    t.setTextSize(15);
    t.setTextColor(dark ? 0xffafcfff : 0xff155fc6);
    t.setTypeface(font);
    t.setMinHeight(MobileUi.dp(a, 48));
    t.setGravity(Gravity.CENTER_VERTICAL);
    ServiceAddressPicker.bindReadableAddress(t);
    HorizontalScrollView scroller = ServiceAddressPicker.scrollableHost(a, t);
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.bottomMargin = MobileUi.dp(a, 4);
    parent.addView(scroller, p);
    View.OnClickListener open = v -> new AlertDialog.Builder(a).setTitle("Abrir endereço no mapa?")
        .setMessage(address).setNegativeButton("Cancelar", null)
        .setPositiveButton("Abrir mapa", (d, w) -> launch.open(new Intent(Intent.ACTION_VIEW,
            Uri.parse("geo:0,0?q=" + Uri.encode(address))))).show();
    t.setOnClickListener(open);
    scroller.setOnClickListener(open);
  }
  static void addresses(Activity a, LinearLayout parent, JSONObject client, String phone,
      String email, boolean dark, Typeface font, Launcher launch) {
    java.util.List<ServiceAddresses.Option> rows = ServiceAddresses.options(client);
    if (rows.isEmpty()) {
      String fallback = client == null ? "" : client.optString("address");
      if (fallback.isEmpty() && client != null) {
        JSONObject data = client.optJSONObject("data");
        if (data != null) fallback = data.optString("address");
      }
      if (fallback.isEmpty() && client != null) fallback = client.optString("client_address");
      mapLink(a, parent, "", fallback, dark, font, launch);
    } else if (rows.size() == 1) {
      mapLink(a, parent, "", rows.get(0).address, dark, font, launch);
    } else {
      TextView title = DetailUi.text(parent, "Endereços", 12, true, dark, font);
      title.setPadding(0, 0, 0, MobileUi.dp(a, 4));
      for (ServiceAddresses.Option row : rows) {
        mapLink(a, parent, row.label, row.address, dark, font, launch);
      }
    }
    contacts(a, parent, "", phone, email, dark, font, launch);
  }
  static void contacts(Activity a, LinearLayout parent, String address, String phone,
      String email, boolean dark, Typeface font, Launcher launch) {
    if (!address.isEmpty()) {
      mapLink(a, parent, "", address, dark, font, launch);
    }
    List<ContactPhones.Number> phones = ContactPhones.parse(phone);
    for (int i = 0; i < phones.size(); i++) {
      if (i > 0) divider(parent, dark);
      ContactPhones.Number number = phones.get(i);
      TextView t = link(parent, "☎  " + number.label, dark, font);
      t.setOnClickListener(v -> ChoiceDialog.show(a, dark, number.label, null, number.whatsapp.isEmpty() ? new String[] {"Ligar"}
              : new String[] {"Ligar", "Abrir WhatsApp"},
              (d, index) -> launch.open(phoneIntent(number, index == 1)), "Cancelar", null));
    }
    if (!email.isEmpty()) {
      TextView t = link(parent, "✉  " + email, dark, font);
      t.setOnClickListener(v -> new AlertDialog.Builder(a).setTitle("Enviar e-mail?")
          .setMessage(email).setNegativeButton("Cancelar", null)
          .setPositiveButton("Abrir e-mail", (d, w) -> launch.open(new Intent(Intent.ACTION_SENDTO,
              Uri.parse("mailto:" + Uri.encode(email))))).show());
    }
  }
  static void divider(LinearLayout parent, boolean dark) {
    View line = new View(parent.getContext());
    line.setBackgroundColor(dark ? 0xff334558 : 0xffdae2ec);
    parent.addView(line, new LinearLayout.LayoutParams(-1, MobileUi.dp(parent.getContext(), 1)));
  }
  static void hours(LinearLayout parent, JSONObject hours, boolean dark, Typeface font) {
    android.content.Context c = parent.getContext();
    String state = BusinessHours.status(hours, System.currentTimeMillis());
    TextView current = DetailUi.text(parent, state + " agora · Horário de Brasília", 13, true, dark, font);
    current.setTextColor(hoursColor(state, dark));
    current.setPadding(0, 0, 0, MobileUi.dp(c, 8));
    for (int day = 0; day < 7; day++) {
      divider(parent, dark);
      LinearLayout row = new LinearLayout(c);
      row.setGravity(Gravity.CENTER_VERTICAL);
      row.setPadding(0, MobileUi.dp(c, 8), 0, MobileUi.dp(c, 8));
      parent.addView(row, new LinearLayout.LayoutParams(-1, -2));
      TextView label = new TextView(c);
      label.setText(BusinessHours.DAYS[day].replace("-feira", ""));
      label.setTextColor(MobileUi.muted(dark));
      label.setTextSize(13);
      label.setTypeface(font);
      row.addView(label, new LinearLayout.LayoutParams(MobileUi.dp(c, 85), -2));
      TextView times = new TextView(c);
      times.setText(BusinessHours.periods(hours, day));
      times.setTextColor(MobileUi.ink(dark));
      times.setTextSize(13);
      times.setTypeface(font);
      row.addView(times, new LinearLayout.LayoutParams(0, -2, 1));
    }
    if (!hours.optString("note").trim().isEmpty()) {
      divider(parent, dark);
      TextView note = DetailUi.text(parent, hours.optString("note"), 13, false, dark, font);
      note.setPadding(0, MobileUi.dp(c, 10), 0, MobileUi.dp(c, 4));
    }
  }
  static AlertDialog hoursDialog(Activity a, JSONObject hours, boolean dark, Typeface font) {
    LinearLayout content = new LinearLayout(a);
    content.setOrientation(LinearLayout.VERTICAL);
    content.setPadding(MobileUi.dp(a, 20), MobileUi.dp(a, 8), MobileUi.dp(a, 20), MobileUi.dp(a, 8));
    hours(content, hours, dark, font);
    ScrollView scroll = new ScrollView(a);
    scroll.addView(content);
    AlertDialog dialog = new AlertDialog.Builder(a).setTitle("Funcionamento do cliente")
        .setView(scroll).setPositiveButton("Fechar", null).create();
    dialog.show();
    dialog.getWindow().setLayout(Math.min(a.getResources().getDisplayMetrics().widthPixels
        - MobileUi.dp(a, 32), MobileUi.dp(a, 380)), WindowManager.LayoutParams.WRAP_CONTENT);
    return dialog;
  }
}
