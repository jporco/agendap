package br.com.pontocom.agenda;
import android.app.Activity;
import android.os.Bundle;
/** Compatibility entry point; management embeds the same screen in its existing tab. */
public class FleetAdminActivity extends Activity {
  FleetAdminPanel panel;
  @Override public void onCreate(Bundle state){
    Vault vault=new Vault(this);setTheme(vault.get("theme").equals("dark")?R.style.AppThemeDark:R.style.AppTheme);
    super.onCreate(state);panel=new FleetAdminPanel(this,false,this::setContentView,this::finish);
  }
  @Override public void onBackPressed(){if(panel!=null)panel.onBackPressed();else super.onBackPressed();}
  @Override protected void onDestroy(){if(panel!=null)panel.close();super.onDestroy();}
}
