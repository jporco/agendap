package br.com.pontocom.agenda;

import android.content.*;
import android.content.pm.PackageInstaller;

public class InstallResultReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    if (!(context.getPackageName() + ".INSTALL_RESULT").equals(intent.getAction()))
      return;
    int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
      Intent confirmation = intent.getParcelableExtra(Intent.EXTRA_INTENT);
      if (confirmation != null)
        context.startActivity(confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    } else if (status == PackageInstaller.STATUS_SUCCESS) {
      DispatchService.notice(
          context, 5, "Agenda atualizada", "Abra o aplicativo para retomar sua disponibilidade.");
    } else
      DispatchService.notice(context, 5, "Atualização não instalada",
          "A instalação foi cancelada ou não pôde ser concluída. Tente novamente pela agenda.");
  }
}
