package br.com.pontocom.agenda;

import android.app.Activity;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import java.io.*;
import java.net.HttpURLConnection;
import java.security.MessageDigest;
import java.util.Arrays;
import org.json.JSONObject;

final class AppUpdates {
  static int installed(Context c) throws Exception {
    return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionCode;
  }
  static String installedName(Context c) {
    try {
      return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
    } catch (PackageManager.NameNotFoundException ignored) {
      return "indisponível";
    }
  }
  static File download(Context c, Api api, JSONObject meta) throws Exception {
    File temp = new File(c.getFilesDir(), "update.download"),
         target = new File(c.getFilesDir(), "update.apk");
    HttpURLConnection connection = api.open("/api/mobile/app-download/", "GET");
    try {
      if (connection.getResponseCode() != 200)
        throw new IOException(
            "Não foi possível baixar a atualização. Entre novamente e tente outra vez.");
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      long size = 0;
      try (InputStream in = connection.getInputStream();
          OutputStream out = new FileOutputStream(temp)) {
        byte[] buffer = new byte[32768];
        int n;
        while ((n = in.read(buffer)) != -1) {
          size += n;
          if (size > 50 * 1024 * 1024)
            throw new IOException("APK acima do limite de segurança.");
          out.write(buffer, 0, n);
          digest.update(buffer, 0, n);
        }
      }
      StringBuilder hash = new StringBuilder();
      for (byte b : digest.digest())
        hash.append(String.format(java.util.Locale.US, "%02x", b & 255));
      if (size != meta.getLong("size") || !hash.toString().equals(meta.getString("sha256")))
        throw new IOException("Download incompleto ou versão alterada. Verifique novamente.");
      PackageManager pm = c.getPackageManager();
      PackageInfo archive = pm.getPackageArchiveInfo(temp.getPath(), PackageManager.GET_SIGNATURES);
      PackageInfo own = pm.getPackageInfo(c.getPackageName(), PackageManager.GET_SIGNATURES);
      if (archive == null || !archive.packageName.equals(own.packageName)
          || archive.versionCode <= own.versionCode
          || archive.versionCode != meta.getInt("version_code")
          || !Arrays.equals(archive.signatures, own.signatures))
        throw new IOException(
            "A atualização não tem a assinatura ou versão esperada. Instalação bloqueada.");
      if (!temp.renameTo(target))
        throw new IOException("Não foi possível preparar o instalador.");
      return target;
    } finally {
      connection.disconnect();
      if (temp.exists())
        temp.delete();
    }
  }
  static void install(Activity activity) {
    if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
      activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                          Uri.parse("package:" + activity.getPackageName())),
          40);
      return;
    }
    // PackageInstaller sessions work on API 23 as well as modern Android and
    // never require exposing a readable file:// APK or bypassing confirmation.
    new Thread(() -> {
      android.content.pm.PackageInstaller installer =
          activity.getPackageManager().getPackageInstaller();
      int id = -1;
      try {
        android.content.pm.PackageInstaller.SessionParams params =
            new android.content.pm.PackageInstaller.SessionParams(
                android.content.pm.PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(activity.getPackageName());
        File apk = new File(activity.getFilesDir(), "update.apk");
        params.setSize(apk.length());
        id = installer.createSession(params);
        try (android.content.pm.PackageInstaller.Session session = installer.openSession(id)) {
          try (InputStream in = new FileInputStream(apk);
              OutputStream out = session.openWrite("base.apk", 0, apk.length())) {
            byte[] buffer = new byte[32768];
            int n;
            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            session.fsync(out);
          }
          Intent callback = new Intent(activity, InstallResultReceiver.class)
                                .setAction(activity.getPackageName() + ".INSTALL_RESULT");
          int flags = android.app.PendingIntent.FLAG_UPDATE_CURRENT;
          if (Build.VERSION.SDK_INT >= 31)
            flags |= android.app.PendingIntent.FLAG_MUTABLE;
          android.app.PendingIntent pending =
              android.app.PendingIntent.getBroadcast(activity, id, callback, flags);
          session.commit(pending.getIntentSender());
        }
      } catch (Exception e) {
        android.util.Log.w("Agenda", "Installer session failed", e);
        if (id >= 0)
          installer.abandonSession(id);
        activity.runOnUiThread(()
                                   -> new android.app.AlertDialog.Builder(activity)
                                       .setTitle("Atualização não iniciada")
                                       .setMessage("Não foi possível abrir o instalador. Confira a "
                                                   + "permissão de instalação e tente novamente.")
                                       .setPositiveButton("OK", null)
                                       .show());
      }
    }, "agenda-installer").start();
  }
}
