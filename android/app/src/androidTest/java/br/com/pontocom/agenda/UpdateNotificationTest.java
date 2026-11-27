package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.os.Build;
import android.view.accessibility.AccessibilityNodeInfo;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import junit.framework.TestCase;
import org.json.*;

/** Run against the preceding debug version with a newer same-signer QA asset. */
public class UpdateNotificationTest extends TestCase {
  public void testInstalledUpgradePreservesPrivateData() throws Exception {
    Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    assertEquals(29,AppUpdates.installed(context));
    Vault vault=new Vault(context);
    assertEquals("keep-after-upgrade",vault.get("qa_update_preserved"));
    assertEquals("http://10.0.2.2:8021",vault.get("server"));
    assertFalse(vault.get("token").isEmpty());
    assertTrue(OfflineStore.get(context).noticeMessages().toString().contains(vault.get("qa_update_message")));
  }
  String text(AccessibilityNodeInfo node) {
    if(node==null)return "";StringBuilder value=new StringBuilder();
    if(node.getText()!=null)value.append(node.getText()).append('\n');
    for(int i=0;i<node.getChildCount();i++){AccessibilityNodeInfo child=node.getChild(i);value.append(text(child));if(child!=null)child.recycle();}return value.toString();
  }
  boolean click(AccessibilityNodeInfo node,String label) {
    if(node==null)return false;
    if(node.getText()!=null&&label.equalsIgnoreCase(node.getText().toString()))return node.performAction(AccessibilityNodeInfo.ACTION_CLICK);
    for(int i=0;i<node.getChildCount();i++){AccessibilityNodeInfo child=node.getChild(i);boolean found=click(child,label);if(child!=null)child.recycle();if(found)return true;}return false;
  }
  public void testNotificationPromptsThenDownloadsVerifiedApkAndOpensAndroidConfirmation() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    Instrumentation instrument=InstrumentationRegistry.getInstrumentation();Context context=instrument.getTargetContext();
    byte[] candidate;try(InputStream in=instrument.getContext().getAssets().open("candidate-update.apk")){candidate=in.readAllBytes();}
    MessageDigest digest=MessageDigest.getInstance("SHA-256");StringBuilder sha=new StringBuilder();for(byte part:digest.digest(candidate))sha.append(String.format(java.util.Locale.US,"%02x",part&255));
    JSONObject meta=new JSONObject().put("available",true).put("version_code",29).put("version_name","1.9.12").put("size",candidate.length).put("sha256",sha.toString());
    Vault vault=new Vault(context);String server=vault.get("server"),user=vault.get("user"),token=vault.get("token"),policy=vault.get("offline-policy");
    context.stopService(new Intent(context,DispatchService.class));
    String queued=OfflineStore.get(context).queueNotice(new JSONObject().put("id",91829131).put("offline_ticket","QA-update-preservation-only"),"QA: preservar aviso na atualização");
    vault.put("qa_update_message",queued);
    try(ServerSocket socket=new ServerSocket(0,10,InetAddress.getByName("127.0.0.1"))) {
      Thread endpoint=new Thread(()->{while(!socket.isClosed())try(Socket client=socket.accept()) {
        BufferedReader in=new BufferedReader(new InputStreamReader(client.getInputStream(),StandardCharsets.UTF_8));String request=in.readLine(),line;
        while((line=in.readLine())!=null&&!line.isEmpty()){}
        byte[] bytes=request.contains("app-download")?candidate:request.contains("app-version")?meta.toString().getBytes(StandardCharsets.UTF_8):"{}".getBytes(StandardCharsets.UTF_8);
        OutputStream out=client.getOutputStream();out.write(("HTTP/1.1 200 OK\r\nContent-Length: "+bytes.length+"\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));out.write(bytes);out.flush();
      }catch(Exception ignored){}});endpoint.start();
      vault.put("server","http://127.0.0.1:"+socket.getLocalPort());vault.put("user","{\"id\":91829131}");vault.put("token","QA-update-only");vault.put("offline-policy","{}");vault.put("qa_update_preserved","keep-after-upgrade");
      DispatchService.noticeAction(context,"qa-update",4,"Atualização disponível","Versão 1.9.12","update",0,"qa-update");
      android.service.notification.StatusBarNotification target=null;
      for(android.service.notification.StatusBarNotification row:context.getSystemService(NotificationManager.class).getActiveNotifications())if("qa-update".equals(row.getTag()))target=row;
      assertNotNull(target);target.getNotification().contentIntent.send();
      long end=System.currentTimeMillis()+15000;boolean prompt=false;
      while(System.currentTimeMillis()<end){AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();String visible=text(root);if(visible.contains("Atualizar para 1.9.12")){assertTrue(visible,visible.toLowerCase().contains("depois"));prompt=click(root,"Atualizar agora");}if(root!=null)root.recycle();if(prompt)break;Thread.sleep(100);}
      assertTrue("Update notification must open the now/later prompt",prompt);
      boolean confirmation=false;end=System.currentTimeMillis()+20000;
      while(System.currentTimeMillis()<end){AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();if(root!=null){String pkg=String.valueOf(root.getPackageName());if(pkg.contains("packageinstaller")){confirmation=true;root.recycle();break;}root.recycle();}Thread.sleep(100);}
      assertTrue("Verified APK must open Android confirmation",confirmation);
      assertTrue(new File(context.getFilesDir(),"update.apk").isFile());
      assertEquals(28,AppUpdates.installed(context));
      android.graphics.Bitmap image=instrument.getUiAutomation().takeScreenshot();try(FileOutputStream out=new FileOutputStream(new File(context.getFilesDir(),"dispatch-update-confirmation.png"))){image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);}image.recycle();
    } finally {
      context.stopService(new Intent(context,DispatchService.class));vault.put("server",server);vault.put("user",user);vault.put("token",token);vault.put("offline-policy",policy);
      context.getSystemService(NotificationManager.class).cancel("qa-update",4);
    }
  }
}
