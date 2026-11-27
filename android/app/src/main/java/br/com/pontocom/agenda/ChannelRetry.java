package br.com.pontocom.agenda;

import android.os.SystemClock;
import java.util.concurrent.ConcurrentHashMap;

/** Independent, bounded network backoff; new local evidence is always accepted. */
final class ChannelRetry {
  private final ConcurrentHashMap<String,Long> next=new ConcurrentHashMap<>();
  private final ConcurrentHashMap<String,Integer> attempts=new ConcurrentHashMap<>();
  boolean ready(String account){Long at=next.get(account);return at==null||SystemClock.elapsedRealtime()>=at;}
  void reset(String account){next.remove(account);attempts.remove(account);}
  void success(String account){attempts.remove(account);next.put(account,SystemClock.elapsedRealtime()+15000);}
  void failed(String account){Integer previous=attempts.get(account);int count=Math.min(5,(previous==null?0:previous)+1);attempts.put(account,count);next.put(account,SystemClock.elapsedRealtime()+Math.min(300000,15000L*(1L<<count)));}
}
