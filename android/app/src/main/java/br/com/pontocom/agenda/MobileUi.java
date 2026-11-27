package br.com.pontocom.agenda;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.widget.Button;
import android.widget.ImageButton;
import android.widget.TextView;
import java.util.Calendar;
import org.json.*;

/** Small native controls shared by execution and supervision; no extra UI dependency. */
final class MobileUi {
  static final String FUTURE_DAY_BLOCK =
      "Este atendimento é para um dia seguinte e não pode ser iniciado agora.";
  static final String FUTURE_DAY_CONFIRM =
      "Este atendimento é para um dia seguinte. Deseja iniciar mesmo assim?";

  static boolean isFutureDay(JSONObject row) {
    long start = NotificationRoutes.stamp(row.optString("starts_at"));
    if (start <= 0) return false;
    Calendar planned = Calendar.getInstance(AgendaTime.zone(start));
    planned.setTimeInMillis(start);
    Calendar today = Calendar.getInstance(AgendaTime.zone());
    if (planned.get(Calendar.YEAR) != today.get(Calendar.YEAR)) {
      return planned.get(Calendar.YEAR) > today.get(Calendar.YEAR);
    }
    return planned.get(Calendar.DAY_OF_YEAR) > today.get(Calendar.DAY_OF_YEAR);
  }

  static int dp(Context c, int value) {
    return Math.round(value * c.getResources().getDisplayMetrics().density);
  }
  static int ink(boolean dark) {
    return Color.rgb(dark ? 225 : 32, dark ? 233 : 48, dark ? 245 : 73);
  }
  static int blue(boolean dark) {
    return dark ? Color.rgb(127, 184, 255) : Color.rgb(23, 96, 190);
  }
  static int muted(boolean dark) {
    return dark ? 0xffadbed2 : 0xff52657d;
  }
  static RippleDrawable ripple(boolean dark, Drawable content) {
    return new RippleDrawable(
        ColorStateList.valueOf(dark ? 0x406eaaff : 0x251769db), content, null);
  }
  static void button(Button b, boolean dark) {
    b.setStateListAnimator(null);
    b.setElevation(0);
    b.setAllCaps(false);
    b.setTextColor(ink(dark));
    b.setLetterSpacing(0);
    b.setMinWidth(0);
    b.setMinimumWidth(0);
    b.setMinHeight(dp(b.getContext(), 48));
    b.setPadding(dp(b.getContext(), 12), dp(b.getContext(), 8), dp(b.getContext(), 12),
        dp(b.getContext(), 8));
    b.setBackground(ripple(dark, surface(b.getContext(), dark, false)));
  }
  static void glyph(TextView view, int resource, int color, int size, boolean above) {
    Drawable icon = view.getContext().getDrawable(resource).mutate();
    icon.setTint(color);
    int side = dp(view.getContext(), size);
    icon.setBounds(0, 0, side, side);
    view.setCompoundDrawables(above ? null : icon, above ? icon : null, null, null);
    view.setCompoundDrawablePadding(dp(view.getContext(), above ? 3 : 8));
  }
  static void navigation(Button b, boolean dark, boolean selected, int resource) {
    button(b, dark);
    int color = selected ? blue(dark) : muted(dark);
    b.setTextColor(color);
    b.setTextSize(10);
    b.setPadding(0, dp(b.getContext(), 6), 0, dp(b.getContext(), 6));
    b.setGravity(Gravity.CENTER);
    glyph(b, resource, color, 21, true);
    b.setBackground(ripple(dark, selected ? surface(b.getContext(), dark, true) : null));
  }

  /** Presentation only. This never changes the server status or offline execution state. */
  static final class Status {
    final String label;
    final int color, fill;
    Status(String label, int light, int night, int lightFill, int nightFill, boolean dark) {
      this.label = label;
      color = dark ? night : light;
      fill = dark ? nightFill : lightFill;
    }
  }
  static Status status(String value, boolean dark) {
    switch (value) {
      case "late":
        return new Status("Atrasado", 0xffad293c, 0xffff9da5, 0xffffedf0, 0xff402832, dark);
      case "traveling":
        return new Status("Em deslocamento", 0xff855207, 0xfff0c574, 0xfffff5e4, 0xff393122, dark);
      case "working":
        return new Status("Em atendimento", 0xff086c75, 0xff75d6dc, 0xffe7f6f7, 0xff19373e, dark);
      case "paused":
        return new Status("Pausado", 0xff7040a3, 0xffc9a5f4, 0xfff4edfc, 0xff322940, dark);
      case "completed":
        return new Status("Concluído", 0xff276345, 0xff92d1a9, 0xffedf6ef, 0xff24372e, dark);
      case "available":
        return new Status("Disponível", 0xff276345, 0xff92d1a9, 0xffedf6ef, 0xff24372e, dark);
      case "cancelled":
        return new Status("Cancelado", 0xff665c64, 0xffc9bcc6, 0xfff2eff2, 0xff322e38, dark);
      case "reservation":
        return new Status("Reservado", 0xff7040a3, 0xffc9a5f4, 0xfff4edfc, 0xff322940, dark);
      case "absence":
        return new Status("Ausência", 0xff52657d, 0xffadbed2, 0xffedf1f6, 0xff293647, dark);
      default:
        return new Status("Agendado", 0xff175fba, 0xff91bcff, 0xffedf4ff, 0xff243650, dark);
    }
  }
  static Status job(JSONObject row, boolean dark, long now) {
    String state = row.optString("status");
    long start = NotificationRoutes.stamp(row.optString("starts_at"));
    return status(state.equals("scheduled") && start > 0 && start < now ? "late" : state, dark);
  }
  static void badge(TextView view, Status style) {
    view.setText(style.label);
    view.setTextColor(style.color);
    view.setTextSize(12);
    view.setPadding(dp(view.getContext(), 8), dp(view.getContext(), 3), dp(view.getContext(), 8),
        dp(view.getContext(), 3));
    GradientDrawable bg = new GradientDrawable();
    bg.setColor(style.fill);
    bg.setCornerRadius(dp(view.getContext(), 5));
    view.setBackground(bg);
  }
  static Drawable statusSurface(Context c, boolean dark, Status style) {
    GradientDrawable rail = new GradientDrawable();
    rail.setColor(style.color);
    rail.setCornerRadius(dp(c, 10));
    GradientDrawable body = surface(c, dark, false);
    body.setStroke(dp(c, 1), style.color);
    LayerDrawable layers = new LayerDrawable(new Drawable[] {rail, body});
    layers.setLayerInset(1, dp(c, 4), 0, 0, 0);
    return ripple(dark, layers);
  }
  static GradientDrawable surface(Context c, boolean dark, boolean selected) {
    GradientDrawable d = new GradientDrawable();
    d.setColor(selected ? (dark ? Color.rgb(32, 61, 95) : Color.rgb(231, 241, 255))
                        : (dark ? Color.rgb(27, 43, 62) : Color.WHITE));
    d.setCornerRadius(dp(c, 9));
    d.setStroke(dp(c, 1),
        selected ? blue(dark) : (dark ? Color.rgb(61, 80, 104) : Color.rgb(207, 219, 234)));
    return d;
  }
  static ImageButton icon(
      Context c, boolean dark, int resource, String description, Runnable action) {
    ImageButton button = new ImageButton(c);
    button.setImageResource(resource);
    button.setColorFilter(blue(dark));
    button.setContentDescription(description);
    button.setBackground(new RippleDrawable(
        ColorStateList.valueOf(dark ? 0x406eaaff : 0x251769db), surface(c, dark, false), null));
    int p = dp(c, 12);
    button.setPadding(p, p, p, p);
    button.setMinimumWidth(dp(c, 48));
    button.setMinimumHeight(dp(c, 48));
    button.setOnClickListener(v -> action.run());
    return button;
  }
  static ImageButton toolbarIcon(Context c, boolean dark, int resource, String description,
      boolean prominent, Runnable action) {
    ImageButton button = icon(c, dark, resource, description, action);
    GradientDrawable shape = new GradientDrawable();
    shape.setShape(GradientDrawable.OVAL);
    shape.setColor(prominent ? (dark ? 0xff203a5a : 0xffdeebff) : Color.TRANSPARENT);
    GradientDrawable mask = new GradientDrawable();
    mask.setShape(GradientDrawable.OVAL);
    mask.setColor(Color.WHITE);
    int inset = dp(c, 5);
    button.setBackground(new android.graphics.drawable.InsetDrawable(new RippleDrawable(
        ColorStateList.valueOf(dark ? 0x406eaaff : 0x251769db), shape, mask), inset));
    if (!prominent) button.setColorFilter(muted(dark));
    return button;
  }
  static boolean can(JSONObject user, String permission) {
    if(user.optBoolean("read_only") && !java.util.Arrays.asList("view_team","view_reports","view_legacy_orders","mobile_view_clients","fleet_view","fleet_reports","fleet_view_issues","schedule_extra_technicians").contains(permission))return false;
    JSONObject caps = user.optJSONObject("capabilities");
    return caps != null && caps.optBoolean(permission);
  }
  static boolean participationEnded(JSONObject job,JSONObject user){
    if(job.has("my_participation_ended_at"))return true;org.json.JSONArray people=job.optJSONArray("joint_participants");if(people!=null)for(int i=0;i<people.length();i++){JSONObject person=people.optJSONObject(i);if(person!=null&&person.optInt("user")==user.optInt("id"))return !person.isNull("ended_at")&&!person.optString("ended_at").isEmpty();}return false;
  }
  static JSONObject completionPhotos(JSONObject job){
    JSONObject result=ManagementActivity.object(job.optJSONObject("photo_counts")==null?"{}":job.optJSONObject("photo_counts").toString()),pending=job.optJSONObject("pending_photo_counts");
    if(pending!=null){java.util.Iterator<String> keys=pending.keys();while(keys.hasNext()){String key=keys.next();try{result.put(key,result.optInt(key)+pending.optInt(key));}catch(Exception ignored){}}}return result;
  }
  static boolean technician(JSONObject user) {
    return user.optBoolean("is_technician") || user.optBoolean("is_extra_technician");
  }
  static boolean management(JSONObject user) {
    return can(user, "view_team") || fleetAdmin(user);
  }
  static boolean fleetAdmin(JSONObject user) {
    return can(user, "fleet_view")
        && (can(user, "fleet_vehicles") || can(user, "fleet_maintenance")
            || can(user, "fleet_reports") || can(user, "fleet_costs") || can(user, "fleet_manage") || can(user,"fleet_view_issues") || can(user,"fleet_resolve_issues"));
  }
  static void dateControl(Button button, boolean dark) {
    button.setTextSize(13);
    button.setPadding(dp(button.getContext(), 3), 0, dp(button.getContext(), 3), 0);
    button.setBackground(new android.graphics.drawable.InsetDrawable(
        ripple(dark, surface(button.getContext(), dark, false)), 0, dp(button.getContext(), 2), 0,
        dp(button.getContext(), 2)));
  }
  static boolean assigned(JSONObject job, JSONObject user) {
    int id = user.optInt("id", -1);
    if (job.optInt("technician", -2) == id)
      return true;
    JSONArray partners = job.optJSONArray("partner_ids");
    if (partners != null)
      for (int i = 0; i < partners.length(); i++)
        if (partners.optInt(i, -2) == id)
          return true;
    return false;
  }
}
