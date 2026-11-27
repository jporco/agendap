package br.com.pontocom.agenda;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import org.json.*;

final class Api {
  static class Failure extends IOException {
    final int status;
    JSONObject data;
    Failure(int status, String message) {
      super(message);
      this.status = status;
    }
  }
  final Vault vault;
  private String boundServer, boundToken;
  Api(Vault v) {
    vault = v;
  }
  Api(Vault v,String server,String token){vault=v;boundServer=server;boundToken=token;}
  static String normalize(String input) throws Exception {
    String s = input.trim();
    if (!s.contains("://"))
      s = (privateHost(s.split(":")[0]) ? "http://" : "https://") + s;
    URI uri = new URI(s);
    if (uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null
        || uri.getFragment() != null || !(uri.getPath().isEmpty() || uri.getPath().equals("/")))
      throw new IOException("Informe somente o endereço do servidor, sem caminho ou credenciais.");
    if (!"https".equals(uri.getScheme())
        && !("http".equals(uri.getScheme()) && privateHost(uri.getHost())))
      throw new IOException("Fora de IP privado/VPN, use HTTPS com certificado válido.");
    return s.replaceAll("/+$", "");
  }
  static boolean privateHost(String host) {
    if (host.equals("localhost") || host.equals("::1") || host.equals("[::1]"))
      return true;
    try {
      String[] p = host.split("\\.");
      if (p.length != 4)
        return false;
      int[] v = new int[4];
      for (int i = 0; i < 4; i++) {
        v[i] = Integer.parseInt(p[i]);
        if (v[i] < 0 || v[i] > 255)
          return false;
      }
      return v[0] == 10 || v[0] == 127 || (v[0] == 192 && v[1] == 168)
          || (v[0] == 172 && v[1] >= 16 && v[1] <= 31)
          || (v[0] == 100 && v[1] >= 64 && v[1] <= 127);
    } catch (Exception e) {
      return false;
    }
  }
  HttpURLConnection open(String path, String method) throws Exception {
    String base = normalize(boundServer==null?vault.get("server"):boundServer);
    if(vault.fleetLocal){int port=new URI(base).getPort();if(port!=8018&&port!=8021)throw new IOException("Este APK é exclusivo para testes locais nas portas 8018 ou 8021; não conecte ao servidor de produção.");}
    if (!path.startsWith("/api/"))
      throw new IOException("Rota inválida.");
    HttpURLConnection c = (HttpURLConnection) new URL(base + path).openConnection();
    c.setInstanceFollowRedirects(false);
    c.setConnectTimeout(12000);
    c.setReadTimeout(25000);
    c.setRequestMethod(method);
    c.setRequestProperty("Accept", "application/json");
    if (path.startsWith("/api/mobile/offline-replay/")) c.setRequestProperty("X-Offline-Protocol", "4");
    String token = boundToken==null?vault.get("token"):boundToken;
    if (!token.isEmpty())
      c.setRequestProperty("Authorization", "Bearer " + token);
    return c;
  }
  Object request(String method, String path, JSONObject data) throws Exception {
    return request(method,path,data,12000,25000);
  }
  Object uploadFleet(int vehicle, String position, byte[] bytes) throws Exception {
    return uploadFleet(vehicle,position,bytes,"","");
  }
  Object uploadFleet(int vehicle, String position, byte[] bytes,String record,String photo) throws Exception {
    String boundary="Fleet"+java.util.UUID.randomUUID();
    String path="/api/fleet/photos/";
    if(!record.isEmpty())path+="?offline_record="+record+"&photo_id="+photo;
    HttpURLConnection c=open(path,"POST");
    try {
      c.setDoOutput(true); c.setRequestProperty("Content-Type","multipart/form-data; boundary="+boundary);
      byte[] head=("--"+boundary+"\r\nContent-Disposition: form-data; name=\"vehicle\"\r\n\r\n"+vehicle+"\r\n--"+boundary+"\r\nContent-Disposition: form-data; name=\"position\"\r\n\r\n"+position+"\r\n--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\"fleet.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n").getBytes(StandardCharsets.UTF_8);
      byte[] tail=("\r\n--"+boundary+"--\r\n").getBytes(StandardCharsets.UTF_8);
      c.setFixedLengthStreamingMode(head.length+bytes.length+tail.length);
      try(OutputStream out=c.getOutputStream()){out.write(head);out.write(bytes);out.write(tail);}
      return result(c);
    } finally {c.disconnect();}
  }
  Object request(String method, String path, JSONObject data,int connectMs,int readMs) throws Exception {
    return request(method, path, data, connectMs, readMs, java.util.Collections.emptyMap());
  }
  Object request(String method, String path, JSONObject data, int connectMs, int readMs,
      java.util.Map<String, String> headers) throws Exception {
    HttpURLConnection c = open(path, method);
    for (java.util.Map.Entry<String, String> header : headers.entrySet())
      c.setRequestProperty(header.getKey(), header.getValue());
    c.setConnectTimeout(connectMs);c.setReadTimeout(readMs);
    try {
      if (data != null) {
        byte[] bytes = data.toString().getBytes(StandardCharsets.UTF_8);
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        c.setFixedLengthStreamingMode(bytes.length);
        try (OutputStream out = c.getOutputStream()) {
          out.write(bytes);
        }
      }
      return result(c);
    } finally {
      c.disconnect();
    }
  }
  Object upload(int appointment, String category, byte[] bytes) throws Exception {
    return upload(appointment, category, "", bytes);
  }
  Object upload(int appointment, String category, String description, byte[] bytes) throws Exception {
    return upload(appointment, category, description, "camera", bytes);
  }
  Object upload(int appointment, String category, String description, String source, byte[] bytes) throws Exception {
    String boundary = "Agenda" + java.util.UUID.randomUUID();
    HttpURLConnection c = open("/api/appointments/" + appointment + "/attachments/", "POST");
    try {
      c.setDoOutput(true);
      c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
      byte[] head =
          ("--" + boundary + "\r\nContent-Disposition: form-data; name=\"category\"\r\n\r\n"
              + category + "\r\n--" + boundary + "\r\nContent-Disposition: form-data; name=\"description\"\r\n\r\n"
              + description + "\r\n--" + boundary + "\r\nContent-Disposition: form-data; name=\"source\"\r\n\r\n" + source + "\r\n--" + boundary
              + ("\r\nContent-Disposition: form-data; name=\"file\"; "
                  + "filename=\"foto.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n"))
              .getBytes(StandardCharsets.UTF_8);
      byte[] tail = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);
      c.setFixedLengthStreamingMode(head.length + bytes.length + tail.length);
      try (OutputStream out = c.getOutputStream()) {
        out.write(head);
        out.write(bytes);
        out.write(tail);
      }
      return result(c);
    } finally {
      c.disconnect();
    }
  }
  byte[] downloadPhoto(int id) throws Exception {return downloadPhoto(id,false);}
  byte[] downloadPhoto(int id,boolean thumbnail) throws Exception {
    HttpURLConnection c = open("/api/attachments/" + id + "/file/"+(thumbnail?"?thumbnail=1":""), "GET");
    if(thumbnail){c.setConnectTimeout(4000);c.setReadTimeout(8000);}
    try {
      if (c.getResponseCode() != 200) {
        result(c);
        throw new IOException("Não foi possível baixar a foto.");
      }
      String type = c.getContentType();
      if (type == null || !type.startsWith("image/"))
        throw new IOException("O anexo não é uma imagem.");
      try (InputStream stream = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
        byte[] buffer = new byte[8192];
        int length;
        while ((length = stream.read(buffer)) != -1) {
          out.write(buffer, 0, length);
          if (out.size() > (thumbnail?256*1024:10*1024*1024)) throw new IOException("Imagem muito grande.");
        }
        return out.toByteArray();
      }
    } finally { c.disconnect(); }
  }
  Object uploadDeferred(String id, byte[] bytes) throws Exception {
    String boundary="Agenda"+java.util.UUID.randomUUID();
    HttpURLConnection c=open("/api/mobile/attachment-upload/"+id+"/","POST");
    try {
      // Only the photo channel gets a longer response window on slow mobile links.
      c.setReadTimeout(60000);
      c.setDoOutput(true);
      c.setRequestProperty("Content-Type","multipart/form-data; boundary="+boundary);
      byte[] head=("--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\"foto.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n").getBytes(StandardCharsets.UTF_8);
      byte[] tail=("\r\n--"+boundary+"--\r\n").getBytes(StandardCharsets.UTF_8);
      c.setFixedLengthStreamingMode(head.length+bytes.length+tail.length);
      try(OutputStream out=c.getOutputStream()){
        out.write(head);
        for(int offset=0;offset<bytes.length;offset+=16384){
          if(Thread.currentThread().isInterrupted())throw new InterruptedIOException("Envio interrompido; foto preservada.");
          out.write(bytes,offset,Math.min(16384,bytes.length-offset));
        }
        out.write(tail);
      }
      Object value=result(c);
      if(!(value instanceof JSONObject)||!id.equals(((JSONObject)value).optString("id"))||!((JSONObject)value).optBoolean("received"))
        throw new IOException("Recebimento da foto não confirmado; envio será repetido com a mesma identificação.");
      return value;
    } finally {c.disconnect();}
  }
  File downloadReport(int id,File target) throws Exception {
    HttpURLConnection c=open("/api/appointments/"+id+"/share-report/","GET");
    try{
      if(c.getResponseCode()!=200){result(c);throw new IOException("Não foi possível baixar a ordem de serviço.");}
      if(c.getContentType()==null||!c.getContentType().startsWith("application/pdf"))throw new IOException("Formato de ordem de serviço inválido.");
      try(InputStream input=c.getInputStream();OutputStream output=new FileOutputStream(target)){
        byte[] buffer=new byte[8192];int read;long count=0;
        while((read=input.read(buffer))!=-1){count+=read;if(count>36*1024*1024)throw new IOException("Ordem de Serviço muito grande para compartilhar no celular.");output.write(buffer,0,read);}
      }
      return target;
    }catch(Exception e){target.delete();throw e;}finally{c.disconnect();}
  }
  static String validationMessage(Object data) {
    if (data instanceof JSONObject) {
      JSONObject object = (JSONObject) data;
      if (object.has("detail")) return validationMessage(object.opt("detail"));
      StringBuilder lines = new StringBuilder();
      java.util.Iterator<String> keys = object.keys();
      while (keys.hasNext()) {
        String message = validationMessage(object.opt(keys.next()));
        if (!message.isEmpty()) {
          if (lines.length() > 0) lines.append("\n");
          lines.append(message);
        }
      }
      return lines.toString();
    }
    if (data instanceof JSONArray) {
      StringBuilder lines = new StringBuilder();
      JSONArray array = (JSONArray) data;
      for (int i = 0; i < array.length(); i++) {
        if (i > 0) lines.append("\n");
        lines.append(validationMessage(array.opt(i)));
      }
      return lines.toString();
    }
    return data == null || data == JSONObject.NULL ? "" : String.valueOf(data);
  }
  private Object result(HttpURLConnection c) throws Exception {
    int code = c.getResponseCode();
    InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    if (in != null)
      try (InputStream stream = in) {
        byte[] b = new byte[8192];
        int n;
        while ((n = stream.read(b)) != -1) {
          out.write(b, 0, n);
          if (out.size() > 6 * 1024 * 1024)
            throw new IOException("Resposta muito grande.");
        }
      }
    String body = out.toString("UTF-8");
    Object data;
    try {
      data = body.isEmpty() ? new JSONObject() : new JSONTokener(body).nextValue();
    } catch (Exception e) {
      data = null;
    }
    if (code < 200 || code >= 300) {
      String msg = "Servidor respondeu " + code + ". Confira endereço e conexão.";
      String validation = validationMessage(data);
      if (!validation.isEmpty()) msg = validation;
      Failure failure=new Failure(code,msg);failure.data=data instanceof JSONObject?(JSONObject)data:null;throw failure;
    }
    if (!(data instanceof JSONObject) && !(data instanceof JSONArray))
      throw new IOException("Resposta inválida. Confira o endereço da agenda.");
    return data;
  }
}
