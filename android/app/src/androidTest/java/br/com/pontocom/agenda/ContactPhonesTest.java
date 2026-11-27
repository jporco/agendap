package br.com.pontocom.agenda;

import junit.framework.TestCase;
import java.util.List;

public class ContactPhonesTest extends TestCase {
  public void testStoreFieldSeparatesLandlineAndMobile() {
    List<ContactPhones.Number> phones=ContactPhones.parse("53 3242-4663 ::Celular:(53)984543456::");
    assertEquals(2,phones.size());
    assertEquals("+555332424663",phones.get(0).dial);
    assertEquals("555332424663",phones.get(0).whatsapp);
    assertEquals("+5553984543456",phones.get(1).dial);
    assertEquals("5553984543456",phones.get(1).whatsapp);
    assertTrue(phones.get(0).label.startsWith("Fixo"));
    assertTrue(phones.get(1).label.startsWith("Celular"));
  }
  public void testSeparatorsAndInternationalNumbers() {
    for(String separator:new String[]{" / ","; ","\n"," | ",", ","  "," ::Celular: "}) {
      assertEquals(separator,2,ContactPhones.parse("(53) 3242-4663"+separator+"(53) 98454-3456").size());
    }
    List<ContactPhones.Number> phones=ContactPhones.parse("+351 912 345 678 ; +55 (53) 98454-3456");
    assertEquals(2,phones.size());assertEquals("351912345678",phones.get(0).whatsapp);
  }
  public void testEmptyAndInvalidAreNotActions() {
    for(String value:new String[]{""," ","null","nenhum","Telefone não informado","-","(53) 00000-0000","123","0000000000"})assertEquals(value,0,ContactPhones.parse(value).size());
    assertEquals(0,ContactPhones.parse(null).size());
  }
  public void testDuplicatesDoNotRepeat() {
    List<ContactPhones.Number> phones=ContactPhones.parse("(53) 98454-3456 / +55 53 98454-3456 / 53984543456");
    assertEquals(1,phones.size());
  }
  public void testMissingDddNeverGuessed() {
    List<ContactPhones.Number> phones=ContactPhones.parse("3242-4663 / Celular: 98454-3456");
    assertEquals(2,phones.size());
    assertEquals("32424663",phones.get(0).dial);assertEquals("",phones.get(0).whatsapp);
    assertEquals("984543456",phones.get(1).dial);assertEquals("",phones.get(1).whatsapp);
  }
  public void testExtensionIsNotConcatenatedToPhone() {
    List<ContactPhones.Number> phones=ContactPhones.parse("(53) 3242-4663 ramal 12");
    assertEquals(1,phones.size());assertEquals("+555332424663",phones.get(0).dial);assertEquals("555332424663",phones.get(0).whatsapp);assertTrue(phones.get(0).label.contains("12"));
  }
}
