package br.com.pontocom.agenda;

import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import org.json.*;

/** Real touch, ordering, offline persistence and the distinction between the two catalogues. */
public class Favorites116Test extends ContactsCatalog115Test {
  @Override protected void setUp() throws Exception {
    super.setUp();
    vault.put(PricePreferences.storage(NotificationRoutes.account(vault)), "");
    JSONArray mine=(JSONArray)api.request("GET","/api/price-catalog/favorites/",null);
    for(int i=0;i<mine.length();i++){
      JSONObject row=mine.getJSONObject(i);
      if(row.optString("source").equals("general")&&row.optBoolean("pinned"))
        api.request("PUT","/api/price-catalog/favorites/",new JSONObject().put("source","general").put("id",row.getInt("item_id")).put("favorite",false));
    }
    vault.put(PricePreferences.savedStorage(NotificationRoutes.account(vault),"general"), "");
    vault.put("price-catalog-"+NotificationRoutes.account(vault)+"-general", "");
  }
  void tap(View view) throws Exception {
    waitFor(()->view.isShown()&&view.getWidth()>0&&view.hasWindowFocus());
    final int[] point=new int[2];main(()->view.getLocationOnScreen(point));
    long down=SystemClock.uptimeMillis();float x=point[0]+view.getWidth()/2f,y=point[1]+view.getHeight()/2f;
    MotionEvent press=MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,y,0),release=MotionEvent.obtain(down,down+80,MotionEvent.ACTION_UP,x,y,0);
    instrument.sendPointerSync(press);instrument.sendPointerSync(release);press.recycle();release.recycle();instrument.waitForIdleSync();
  }
  JSONObject row(PriceCatalogActivity activity,String name){for(JSONObject row:activity.rows)if(row.optString("name").equals(name))return row;return null;}
  void search(PriceCatalogActivity activity,String value) throws Exception {
    main(()->((EditText)find(root(activity),"Pesquisar serviços e valores")).setText(value));
    Thread.sleep(350);waitFor(()->!activity.loading&&activity.rows.size()>0);
  }
  void visible(PriceCatalogActivity activity,String name) throws Exception {
    main(()->{for(int i=0;i<activity.rows.size();i++)if(activity.rows.get(i).optString("name").equals(name)){activity.list.setSelection(i);break;}});
    waitFor(()->find(root(activity),"Favoritar "+name)!=null||find(root(activity),"Retirar favorito de "+name)!=null);
  }
  public void testTouchFavoriteImmediatelyMovesToTopAndShowsSelectionEvenOffline() throws Exception {
    PriceCatalogActivity activity=catalogue();String name="Catálogo QA115 item 005";visible(activity,name);
    main(()->activity.api=new Api(vault,"http://127.0.0.1:8021",vault.get("token")));
    tap(find(root(activity),"Favoritar "+name));
    assertEquals(name,activity.rows.get(0).optString("name"));assertTrue(activity.rows.get(0).optBoolean("favorite"));
    waitFor(()->find(root(activity),"Retirar favorito de "+name)!=null);
    ImageButton selected=(ImageButton)find(root(activity),"Retirar favorito de "+name);assertNull("The common blue filter must not hide selected gold tint",selected.getColorFilter());
    waitFor(()->!activity.loading);assertEquals(name,activity.rows.get(0).optString("name"));
    assertTrue(PricePreferences.get(vault,NotificationRoutes.account(vault),"general",activity.rows.get(0).optInt("id")).optBoolean("favorite"));
    screenshot(activity,"qa116-offline-favorite-"+sdk+".png");
    main(()->{activity.api=api;activity.load(false);});waitFor(()->!activity.loading);
    assertEquals(name,activity.rows.get(0).optString("name"));main(activity::finish);
    PriceCatalogActivity reopened=catalogue();assertEquals(name,reopened.rows.get(0).optString("name"));
  }
  public void testSearchUsesNormalAlphabeticOrderAndClearingSearchRestoresFavoritesFirst() throws Exception {
    PriceCatalogActivity activity=catalogue();search(activity,"QA115 item");String name="Catálogo QA115 item 005";visible(activity,name);
    tap(find(root(activity),"Favoritar "+name));waitFor(()->!activity.loading);
    assertEquals("Catálogo QA115 item 000",activity.rows.get(0).optString("name"));assertTrue(row(activity,name).optBoolean("favorite"));
    search(activity,"");assertEquals(name,activity.rows.get(0).optString("name"));
    search(activity,"QA115 item");assertEquals("Catálogo QA115 item 000",activity.rows.get(0).optString("name"));
    screenshot(activity,"qa116-search-normal-"+sdk+".png");
  }
  public void testAgendaServicesHaveNoFavoriteOrNoteActionsIncludingReusedRows() throws Exception {
    PriceCatalogActivity activity=catalogue();main(()->activity.agenda.performClick());waitFor(()->!activity.loading&&activity.rows.size()>0);
    for(int i=0;i<activity.list.getChildCount();i++){
      View view=activity.list.getChildAt(i);if(!(view.getTag() instanceof PriceCatalogActivity.CatalogAdapter.Holder))continue;
      PriceCatalogActivity.CatalogAdapter.Holder holder=(PriceCatalogActivity.CatalogAdapter.Holder)view.getTag();
      assertEquals(View.GONE,holder.star.getVisibility());assertEquals(View.GONE,holder.note.getVisibility());assertEquals(View.GONE,holder.personal.getVisibility());
    }
    main(()->activity.list.performItemClick(activity.list.getChildAt(0),0,activity.rows.get(0).optInt("id")));assertNull(activity.noteDialog);
    screenshot(activity,"qa116-agenda-consultation-"+sdk+".png");
    main(()->activity.general.performClick());waitFor(()->!activity.loading&&activity.rows.size()>0);assertNotNull(find(root(activity),"Favoritar "+activity.rows.get(0).optString("name")));
  }
  public void testOldAgendaPendingPreferenceDoesNotPreventGeneralFavoritesFromSyncing() throws Exception {
    JSONObject item=item();String account=NotificationRoutes.account(vault);
    PricePreferences.change(vault,account,"agenda",1,new JSONObject().put("favorite",true).put("note","Nota antiga preservada").put("note_version",0));
    PricePreferences.change(vault,account,"general",item.getInt("id"),new JSONObject().put("favorite",true));
    PricePreferences.flush(api,account,vault.get("token"));assertTrue(item().optBoolean("favorite"));
    assertFalse(PricePreferences.hasPendingGeneral(vault,account));assertEquals("Nota antiga preservada",PricePreferences.get(vault,account,"agenda",1).optString("note"));
  }
  View more(View view){if(view instanceof Button&&((Button)view).getText().toString().equals("Carregar mais"))return view;if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++){View result=more(((ViewGroup)view).getChildAt(i));if(result!=null)return result;}return null;}
  public void testFavoriteOnSecondPageAppearsAtTopOfFirstPage() throws Exception {
    PriceCatalogActivity activity=catalogue();main(()->activity.list.setSelection(activity.rows.size()-1));
    waitFor(()->more(root(activity))!=null);tap(more(root(activity)));waitFor(()->!activity.loading&&row(activity,"Catálogo QA115 item 040")!=null);
    String name="Catálogo QA115 item 040";visible(activity,name);tap(find(root(activity),"Favoritar "+name));
    assertEquals(name,activity.rows.get(0).optString("name"));waitFor(()->!activity.loading);
    assertEquals(name,activity.rows.get(0).optString("name"));assertTrue(activity.rows.get(0).optBoolean("favorite"));
  }
}
