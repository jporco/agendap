package br.com.pontocom.agenda;

import java.util.List;
import junit.framework.TestCase;
import org.json.JSONArray;
import org.json.JSONObject;

public class ServiceAddressesTest extends TestCase {
  public void testOptionsPreferServiceAddressesAndDefaultRequiresChoice() throws Exception {
    JSONObject client = new JSONObject()
        .put("address", "Principal")
        .put("service_addresses", new JSONArray()
            .put(new JSONObject().put("id", "primary").put("label", "Principal").put("address", "Rua A, 1"))
            .put(new JSONObject().put("id", "extra").put("label", "Obra").put("address", "Rua B, 2")));
    List<ServiceAddresses.Option> rows = ServiceAddresses.options(client);
    assertEquals(2, rows.size());
    assertEquals("", ServiceAddresses.defaultAddress(client, ""));
    assertEquals("Rua B, 2", ServiceAddresses.defaultAddress(client, "Rua B, 2"));
  }

  public void testSingleAddressAutoSelected() throws Exception {
    JSONObject client = new JSONObject()
        .put("address", "Única")
        .put("extra_addresses", new JSONArray());
    assertEquals("Única", ServiceAddresses.defaultAddress(client, ""));
  }

  public void testPickerIndexOfMatchesAddress() throws Exception {
    JSONObject client = new JSONObject()
        .put("service_addresses", new JSONArray()
            .put(new JSONObject().put("id", "primary").put("label", "Principal")
                .put("address", "Av. Longa, 1000 - Centro"))
            .put(new JSONObject().put("id", "extra").put("label", "Obra")
                .put("address", "Rua Curta, 2")));
    List<ServiceAddresses.Option> rows = ServiceAddresses.options(client);
    assertEquals(0, ServiceAddressPicker.indexOf(rows, "Av. Longa, 1000 - Centro"));
    assertEquals(1, ServiceAddressPicker.indexOf(rows, "Rua Curta, 2"));
    assertEquals(-1, ServiceAddressPicker.indexOf(rows, ""));
    assertEquals(-1, ServiceAddressPicker.indexOf(rows, "outro"));
  }
}
