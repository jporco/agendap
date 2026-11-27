package br.com.pontocom.agenda;
import android.content.*;
public class BootReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context c, Intent i) {
    if (!Intent.ACTION_BOOT_COMPLETED.equals(i.getAction())
        && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(i.getAction()))
      return;
    RecoveryJob.schedule(c);
    if (!new Vault(c).get("token").isEmpty())
      DispatchService.notice(c, 3, "Retomar disponibilidade",
          "Abra a agenda para retomar os avisos após reiniciar ou atualizar.");
  }
}
