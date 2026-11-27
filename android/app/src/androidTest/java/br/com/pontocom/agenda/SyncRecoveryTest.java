package br.com.pontocom.agenda;

import android.content.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.lang.reflect.*;
import java.util.concurrent.atomic.AtomicBoolean;
import junit.framework.TestCase;

/** Run Pause, fault test, Restore in separate processes; Android 15 replays boot on unstop. */
public class SyncRecoveryTest extends TestCase {
  public void testPauseAutomaticRecoveryForControlledTest() {
    assertTrue(android.os.Build.HARDWARE.contains("ranchu")||android.os.Build.HARDWARE.contains("goldfish"));Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();
    c.getPackageManager().setComponentEnabledSetting(new ComponentName(c,BootReceiver.class),android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED,android.content.pm.PackageManager.DONT_KILL_APP);
    c.stopService(new Intent(c,DispatchService.class));((android.app.job.JobScheduler)c.getSystemService(Context.JOB_SCHEDULER_SERVICE)).cancel(170);
  }
  public void testRestoreAutomaticRecoveryAfterControlledTest() {
    assertTrue(android.os.Build.HARDWARE.contains("ranchu")||android.os.Build.HARDWARE.contains("goldfish"));Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();
    c.getPackageManager().setComponentEnabledSetting(new ComponentName(c,BootReceiver.class),android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,android.content.pm.PackageManager.DONT_KILL_APP);
    RecoveryJob.schedule(c);
  }
  public void testInitialStorageFailureAlwaysReleasesSyncWriter() throws Exception {
    assertTrue(android.os.Build.HARDWARE.contains("ranchu")||android.os.Build.HARDWARE.contains("goldfish"));
    Context base=InstrumentationRegistry.getInstrumentation().getTargetContext();Vault vault=new Vault(base);
    String token=vault.get("token");String running=vault.get("sync_running");vault.put("sync_running","false");vault.put("token","QA-only-initial-write-failure");
    AtomicBoolean failed=new AtomicBoolean();
    Context fault=new ContextWrapper(base){public SharedPreferences getSharedPreferences(String name,int mode){
      SharedPreferences original=super.getSharedPreferences(name,mode);
      return (SharedPreferences)Proxy.newProxyInstance(SharedPreferences.class.getClassLoader(),new Class[]{SharedPreferences.class},(proxy,method,args)->{
        if(!method.getName().equals("edit"))return method.invoke(original,args);
        SharedPreferences.Editor editor=original.edit();AtomicBoolean marker=new AtomicBoolean();
        return Proxy.newProxyInstance(SharedPreferences.Editor.class.getClassLoader(),new Class[]{SharedPreferences.Editor.class},(p,m,a)->{
          if(m.getName().equals("putString")&&a[0].equals("sync_running"))marker.set(true);
          if(m.getName().equals("commit")&&marker.get()&&failed.compareAndSet(false,true))return false;
          Object result=m.invoke(editor,a);return result==editor?p:result;
        });
      });
    }};
    try {
      try{OfflineSync.synchronize(fault,false);}catch(IllegalStateException expected){}
      assertTrue("Fault injection did not run",failed.get());assertFalse("Initial failure left synchronization stuck",OfflineSync.running);
      Field field=OfflineSync.class.getDeclaredField("writer");field.setAccessible(true);assertFalse("Writer lease not released",((AtomicBoolean)field.get(null)).get());
    }finally{vault.put("token",token);vault.put("sync_running",running);}
  }
}
