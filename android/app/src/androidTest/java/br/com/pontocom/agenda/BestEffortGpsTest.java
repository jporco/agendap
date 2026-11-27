package br.com.pontocom.agenda;

import android.content.*;
import android.os.Build;
import androidx.test.platform.app.InstrumentationRegistry;
import junit.framework.TestCase;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

/** Emulator-only queue/protocol tests. No live account, credentials or server. */
public class BestEffortGpsTest extends TestCase {
  public void testGpsNeverChangesVersionTailOrBlocksBusinessEdits() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();
    c.stopService(new Intent(c,DispatchService.class));
    Vault v=new Vault(c);String server=v.get("server"),user=v.get("user"),token=v.get("token");
    v.put("token","");v.put("server","http://127.0.0.1:8021");v.put("user","{\"id\":91829911}");
    OfflineStore store=OfflineStore.get(c);int id=91829911;List<String> operations=new ArrayList<>();
    try {
      JSONObject job=new JSONObject().put("id",id).put("version",1).put("status","working").put("offline_ticket","QA-only-local");
      store.saveRemote(job);long revision=store.viewRevision();
      JSONObject unchanged=store.enqueue(job,"location",new JSONObject(),null);
      operations.addAll(store.batch());
      assertEquals(1,unchanged.getInt("version"));assertFalse(unchanged.optBoolean("pending_sync"));
      assertEquals(revision,store.viewRevision());assertFalse(store.hasPendingOperations(id));
      assertTrue(store.operation(operations.get(0),false).isNull("previous_id"));
      store.enqueue(store.job(id),"photo",new JSONObject().put("category","before").put("source","camera"),new byte[]{1,2,3});
      List<String> all=store.batch();String photo=all.get(1);operations.add(photo);
      assertTrue(store.operation(photo,false).isNull("previous_id"));assertTrue(store.hasPendingOperations(id));
      store.enqueue(store.job(id),"location",new JSONObject(),null);all=store.batch();operations.add(all.get(2));
      store.enqueue(store.job(id),"collection",new JSONObject().put("id",1).put("collected",true),null);all=store.batch();operations.add(all.get(3));
      assertEquals(photo,store.operation(all.get(3),false).getString("previous_id"));
      assertTrue(new File(c.getFilesDir(),"offline-photos/"+photo).exists());
      JSONObject closed=new JSONObject(job.toString()).put("id",id+100).put("status","completed");
      store.saveRemote(closed);int pending=store.pending();
      store.enqueue(closed,"location",new JSONObject(),null);assertEquals(pending,store.pending());
    } finally {
      for(String op:operations)store.acknowledge(op);
      store.getWritableDatabase().delete("jobs","id=?",new String[]{""+id});
      store.getWritableDatabase().delete("jobs","id=?",new String[]{""+(id+100)});
      v.put("server",server);v.put("user",user);v.put("token",token);
    }
  }

  static final class FakeServer implements AutoCloseable {
    final ServerSocket socket=new ServerSocket(0,10,InetAddress.getByName("127.0.0.1"));
    final AtomicInteger replays=new AtomicInteger(); final List<String> kinds=Collections.synchronizedList(new ArrayList<>());
    volatile boolean open=true; volatile Throwable failure; final Thread thread;
    FakeServer() throws Exception {
      thread=new Thread(()->{while(open)try(Socket client=socket.accept()){
        client.setSoTimeout(5000);BufferedReader input=new BufferedReader(new InputStreamReader(client.getInputStream(),StandardCharsets.UTF_8));
        String line=input.readLine();int length=0;String header;
        while((header=input.readLine())!=null&&!header.isEmpty())if(header.toLowerCase(Locale.US).startsWith("content-length:"))length=Integer.parseInt(header.substring(15).trim());
        char[] body=new char[length];int read=0;while(read<length){int n=input.read(body,read,length-read);if(n<0)throw new EOFException();read+=n;}
        JSONObject data=length==0?new JSONObject():new JSONObject(new String(body)),response;int status=200;
        if(line.contains("/team-messages/"))response=new JSONObject().put("results",new JSONArray());
        else if(line.contains("/changes/"))response=new JSONObject().put("appointments",new JSONArray()).put("manifest",new JSONObject()).put("user",new JSONObject().put("id",91829912)).put("policy",new JSONObject()).put("epoch",1).put("deferred_media",true);
        else {replays.incrementAndGet();kinds.add(data.optString("kind"));status=409;response=new JSONObject().put("detail","QA conflict, must not loop");}
        byte[] bytes=response.toString().getBytes(StandardCharsets.UTF_8);
        OutputStream output=client.getOutputStream();output.write(("HTTP/1.1 "+status+" Result\r\nContent-Type: application/json\r\nContent-Length: "+bytes.length+"\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));output.write(bytes);output.flush();
      }catch(Exception e){if(open)failure=e;}});
      thread.start();
    }
    public void close() throws Exception {open=false;socket.close();thread.join(5000);}
  }

  public void testRejectedGpsDoesNotRetryForeverOrReport100Percent() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();c.stopService(new Intent(c,DispatchService.class));
    long until=android.os.SystemClock.uptimeMillis()+30000;
    while(OfflineSync.running&&android.os.SystemClock.uptimeMillis()<until)android.os.SystemClock.sleep(50);
    assertFalse("Previous emulator synchronization did not finish",OfflineSync.running);
    Vault v=new Vault(c);String[] keys={"server","user","token","sync_blocked","sync_error","media_blocked","sync_failures","sync_retry_at","status_unblock","offline-policy","offline-manifest","offline-cache-scope","server_online","offline-catalog-revision","sync_progress","sync_waiting"};
    String[] prior=new String[keys.length];for(int i=0;i<keys.length;i++)prior[i]=v.get(keys[i]);
    OfflineStore store=OfflineStore.get(c);List<String> operations=new ArrayList<>();int id=91829912;
    try(FakeServer fake=new FakeServer()) {
      v.put("server","http://127.0.0.1:"+fake.socket.getLocalPort());v.put("user","{\"id\":91829912}");v.put("token","QA-only-fake");v.put("sync_blocked","{}");v.put("sync_error","");v.put("media_blocked","{}");
      JSONObject job=new JSONObject().put("id",id).put("status","working").put("version",1).put("offline_ticket","QA-only-local");store.saveRemote(job);
      store.enqueue(job,"location",new JSONObject(),null);operations.addAll(store.batch());
      store.enqueue(store.job(id),"collection",new JSONObject().put("id",1).put("collected",true),null);operations.add(store.batch().get(1));
      OfflineSync.pull(c); // Surface a protocol-fixture error instead of swallowing it as offline.
      OfflineSync.synchronize(c,false);
      assertNull("Fake server failure",fake.failure);
      assertEquals("Sync failures="+v.get("sync_failures"),Arrays.asList("collection","location"),fake.kinds);
      assertEquals("0",v.get("sync_progress"));assertEquals(2,store.pending());assertFalse(v.get("sync_error").isEmpty());
      OfflineSync.synchronize(c,false);assertEquals(2,fake.replays.get());assertNull(fake.failure);
      // Harmless poll leaves the list intact instead of decrypting/rebuilding it on each broadcast.
      long revision=store.viewRevision();OfflineSync.synchronize(c,false);assertEquals(revision,store.viewRevision());
      assertEquals(2,store.pending());
    } finally {
      for(String op:operations)store.acknowledge(op);
      store.getWritableDatabase().delete("jobs","id=?",new String[]{""+id});
      for(int i=0;i<keys.length;i++)v.put(keys[i],prior[i]);
    }
  }
}
