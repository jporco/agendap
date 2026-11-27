package br.com.pontocom.agenda;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.*;
import android.os.*;
import java.text.SimpleDateFormat;
import java.util.*;
import org.json.JSONObject;

final class Gps {
  interface Result {
    void done(JSONObject location);
  }
  static String iso(long time) {
    SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
    f.setTimeZone(TimeZone.getTimeZone("UTC"));
    return f.format(new Date(time));
  }
  static boolean allowed(Context c) {
    return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
        == PackageManager.PERMISSION_GRANTED
        || c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
        == PackageManager.PERMISSION_GRANTED;
  }
  static void capture(Context context, Result result) {
    capture(context, result, 20000);
  }
  static void capture(Context context, Result result, int timeoutMs) {
    if (!allowed(context)) {
      result.done(null);
      return;
    }
    LocationManager manager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
    Handler handler = new Handler(Looper.getMainLooper());
    class Capture implements LocationListener {
      boolean finished = false;
      Location best;
      void finish() {
        if (finished)
          return;
        finished = true;
        manager.removeUpdates(this);
        result.done(json(best));
      }
      @Override
      public void onLocationChanged(Location location) {
        if (System.currentTimeMillis() - location.getTime() > 90000)
          return;
        if (best == null || location.getAccuracy() < best.getAccuracy())
          best = location;
        if (location.getAccuracy() <= 50)
          finish();
      }
      @Override
      public void onProviderEnabled(String p) {}
      @Override
      public void onProviderDisabled(String p) {}
      @Override
      public void onStatusChanged(String p, int s, Bundle b) {}
    }
    Capture listener = new Capture();
    // This bounded listener does not continuously keep the GPS chip awake.
    for (String provider :
        new String[] {LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER})
      try {
        if (manager.isProviderEnabled(provider))
          manager.requestLocationUpdates(provider, 1000, 0, listener, Looper.getMainLooper());
      } catch (SecurityException | IllegalArgumentException ignored) {
      }
    handler.postDelayed(() -> {
      manager.removeUpdates(listener);
      // Give a fresh provider sample, never substitute an old cached location.
      listener.finish();
    }, timeoutMs);
  }
  static JSONObject json(Location l) {
    if (l == null)
      return null;
    try {
      return new JSONObject()
          .put("latitude", l.getLatitude())
          .put("longitude", l.getLongitude())
          .put("accuracy", l.getAccuracy())
          .put("captured_at", iso(l.getTime()));
    } catch (Exception e) {
      return null;
    }
  }
}
