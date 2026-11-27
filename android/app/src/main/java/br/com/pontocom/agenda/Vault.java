package br.com.pontocom.agenda;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Credentials and cached appointment data never go into plain preferences/backups. */
final class Vault {
  final boolean fleetLocal;
  private static final Object draftLock = new Object();
  private final SharedPreferences prefs;
  private final SecretKey key;
  Vault(Context context) {
    fleetLocal=context.getPackageName().endsWith(".fleetlocal");
    prefs = context.getSharedPreferences("private-vault", Context.MODE_PRIVATE);
    try {
      KeyStore store = KeyStore.getInstance("AndroidKeyStore");
      store.load(null);
      if (!store.containsAlias("agenda-v1")) {
        KeyGenerator generator =
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec
                .Builder("agenda-v1", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        generator.generateKey();
      }
      key = (SecretKey) store.getKey("agenda-v1", null);
    } catch (Exception e) {
      throw new IllegalStateException("Não foi possível abrir o armazenamento seguro.", e);
    }
  }
  synchronized void put(String name, String value) {
    if (value.equals(get(name))) return;
    try {
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
      c.init(Cipher.ENCRYPT_MODE, key);
      String data = Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":"
          + Base64.encodeToString(
              c.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
      if (!prefs.edit().putString(name, data).commit()) throw new java.io.IOException("Armazenamento cheio");
    } catch (Exception e) {
      throw new IllegalStateException("Falha ao salvar dados protegidos.", e);
    }
  }
  String get(String name) {
    String data = prefs.getString(name, "");
    if (data.isEmpty())
      return "";
    try {
      String[] parts = data.split(":");
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
      c.init(Cipher.DECRYPT_MODE, key,
          new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
      return new String(c.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    } catch (Exception e) {
      return "";
    }
  }
  void clearSession() {
    // Preserve unfinished text/signature separately for the same server and account.
    SharedPreferences.Editor drafts=prefs.edit();String account=draftAccount();
    for(String name:prefs.getAll().keySet())if(name.matches("draft-[0-9]+"))drafts.putString("work-draft-"+account+"-"+name.substring(6),prefs.getString(name,""));
    if(!drafts.commit())throw new IllegalStateException("Falha ao preservar o rascunho.");
    for (String field : new String[] {"token", "cache", "user", "cursor", "onDuty"})
      prefs.edit().remove(field).commit();
    SharedPreferences.Editor edit=prefs.edit();
    for(String name:prefs.getAll().keySet())if(name.startsWith("cache-")||name.startsWith("draft-")||name.equals("pending_photo")||name.equals("return_finish")||name.equals("server_online"))edit.remove(name);
    if ("false".equals(get("remember_username"))) edit.remove("username");
    edit.commit();
    put("offline-services","");put("offline-catalog-revision","");put("sync_blocked","{}");
  }
  void clearCaches(){
    SharedPreferences.Editor edit=prefs.edit();
    for(String name:prefs.getAll().keySet())if(name.equals("cache")||name.startsWith("cache-"))edit.remove(name);
    if(!edit.commit())throw new IllegalStateException("Falha ao atualizar o cache.");
  }
  private String draftAccount(){
    try{String owner=get("server")+"|"+new org.json.JSONObject(get("user")).getInt("id");return Base64.encodeToString(java.security.MessageDigest.getInstance("SHA-256").digest(owner.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP|Base64.URL_SAFE);}
    catch(Exception e){return "unassigned";}
  }
  int soloTarget(int id){synchronized(draftLock){try{return Integer.parseInt(get("solo-alias-"+draftAccount()+"-"+id));}catch(Exception ignored){return id;}}}
  String draft(int id){synchronized(draftLock){int target=soloTarget(id);String saved=get("work-draft-"+draftAccount()+"-"+target);if(saved.isEmpty())saved=get("work-draft-"+draftAccount()+"-"+id);return saved.isEmpty()?get("draft-"+id):saved;}}
  void draft(int id,String value){synchronized(draftLock){put("work-draft-"+draftAccount()+"-"+soloTarget(id),value);if(!prefs.edit().remove("draft-"+id).commit())throw new IllegalStateException("Falha ao preservar o rascunho.");}}
  void rebaseSoloDraft(int source,int target){synchronized(draftLock){if(source==target)return;String value=draft(source);if(!value.isEmpty())put("work-draft-"+draftAccount()+"-"+target,value);put("solo-alias-"+draftAccount()+"-"+source,String.valueOf(target));}}
  void soloCharges(int source,org.json.JSONObject map){put("solo-charges-"+draftAccount()+"-"+source,map.toString());}
  int soloCharge(int source,int id){try{return new org.json.JSONObject(get("solo-charges-"+draftAccount()+"-"+source)).optInt(String.valueOf(id),id);}catch(Exception ignored){return id;}}
  synchronized String encrypt(String value) throws Exception {
    Cipher c=Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE,key);
    return Base64.encodeToString(c.getIV(),Base64.NO_WRAP)+":"+Base64.encodeToString(c.doFinal(value.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
  }
  synchronized String decrypt(String value) throws Exception {
    String[] parts=value.split(":",2); Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,Base64.decode(parts[0],Base64.NO_WRAP)));
    return new String(c.doFinal(Base64.decode(parts[1],Base64.NO_WRAP)),StandardCharsets.UTF_8);
  }
}
