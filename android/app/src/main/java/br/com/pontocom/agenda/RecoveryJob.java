package br.com.pontocom.agenda;

import android.app.job.*;
import android.content.*;
import java.util.concurrent.*;

/** OS-scheduled connectivity recovery after process death/reboot; no background GPS startup. */
public class RecoveryJob extends JobService {
  private Future<?> task;
  private final ExecutorService worker = Executors.newSingleThreadExecutor();
  static void schedule(Context c) {
    JobScheduler scheduler = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    scheduler.schedule(new JobInfo.Builder(170, new ComponentName(c, RecoveryJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .setPeriodic(15 * 60 * 1000L)
            .build());
  }
  public boolean onStartJob(JobParameters params) {
    task = worker.submit(() -> {
      Vault v = new Vault(this);
      try {
        if (v.get("token").isEmpty())
          return;
        OfflineSync.synchronize(this,false);
        OfflineSync.uploadMedia(this);
      } catch (Exception ignored) {
        v.put("server_online", "false");
        v.put("sync_waiting", "true");
      } finally {
        jobFinished(params, false);
      }
    });
    return true;
  }
  public boolean onStopJob(JobParameters params) {
    if (task != null)
      task.cancel(true);
    return true;
  }
  public void onDestroy() {
    worker.shutdownNow();
    super.onDestroy();
  }
}
