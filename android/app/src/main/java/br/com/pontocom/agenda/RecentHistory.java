package br.com.pontocom.agenda;

import java.util.*;
import org.json.*;

/** Presentation-only limit for the owner's completed appointments / vehicle custody list. */
final class RecentHistory {
  static final int LIMIT=10;
  static JSONArray newest(JSONArray source,String timestamp){
    List<JSONObject> rows=new ArrayList<>();
    if(source!=null)for(int i=0;i<source.length();i++){JSONObject row=source.optJSONObject(i);if(row!=null)rows.add(row);}
    Collections.sort(rows,(a,b)->{
      int time=Long.compare(NotificationRoutes.stamp(b.optString(timestamp)),NotificationRoutes.stamp(a.optString(timestamp)));
      return time!=0?time:Long.compare(b.optLong("id"),a.optLong("id"));
    });
    JSONArray result=new JSONArray();for(int i=0;i<Math.min(LIMIT,rows.size());i++)result.put(rows.get(i));return result;
  }
}
