import copy
import gzip
import io
import json
import tempfile
from datetime import datetime,timedelta,timezone
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from django.test import SimpleTestCase,TestCase,override_settings
from rest_framework.test import APIClient
from rest_framework.response import Response
from . import monitor_weather as weather
from .models import User
from .monitor_auth import issue,COOKIE

NOW=datetime(2026,10,29,15,tzinfo=timezone.utc)
LOCATION=weather.DEFAULT_LOCATION

def sample():
    rows=[]
    for i in range(-1,218):
        if i>60 and i%6:continue
        at=NOW+timedelta(hours=i)
        period='next_1_hours' if i<=60 else 'next_6_hours'
        rows.append({'time':at.isoformat(),'data':{'instant':{'details':{'air_temperature':12+(i%24)/2,'relative_humidity':65,'wind_speed':2}},period:{'summary':{'symbol_code':'rain' if i%17==0 else 'partlycloudy_day'},'details':{'precipitation_amount':1 if i%17==0 else 0}}}})
    return {'properties':{'meta':{'updated_at':NOW.isoformat()},'timeseries':rows}}

def cached(raw=None):return {'raw':raw or sample(),'location':LOCATION,'fetched_at':NOW.isoformat(),'next_fetch':NOW.timestamp()+3600,'last_modified':'Thu, 29 Oct 2026 12:00:00 GMT','failed':False}

class WeatherProjectionTests(SimpleTestCase):
    def test_default_cache_uses_existing_writable_private_media_directory(self):
        with tempfile.TemporaryDirectory() as folder,override_settings(MEDIA_ROOT=folder),patch.object(weather,'fetch',return_value=cached()),patch.object(weather.timezone,'now',return_value=NOW):
            self.assertTrue(weather.forecast()['available'])
            path=Path(folder)/'.monitor-weather-cache'/'forecast.json'
            self.assertTrue(path.is_file());self.assertEqual(path.stat().st_mode&0o777,0o600)
    def test_seven_complete_local_days_temperature_zero_and_no_fabricated_rain_probability(self):
        raw=sample();raw['properties']['timeseries'][1]['data']['instant']['details']['air_temperature']=0
        result=weather.project(raw,LOCATION,NOW.isoformat(),now=NOW)
        self.assertEqual(result['current']['temperature'],0)
        self.assertEqual(len(result['days']),7);self.assertEqual(result['days'][0]['date'],'2026-10-30');self.assertEqual(result['days'][-1]['date'],'2026-11-05')
        for day in result['days']:self.assertLessEqual(day['minimum'],day['maximum']);self.assertNotIn('rain_probability',day)
        self.assertTrue(any(d['rain'] for d in result['days']))
    def test_missing_rain_is_unknown_and_old_data_is_not_current(self):
        raw=sample()
        for row in raw['properties']['timeseries']:row['data']={'instant':row['data']['instant']}
        result=weather.project(raw,LOCATION,NOW.isoformat(),now=NOW)
        self.assertTrue(all(day['rain'] is None for day in result['days']))
        with self.assertRaises(ValueError):weather.project(raw,LOCATION,NOW.isoformat(),now=NOW+timedelta(days=20))
    def test_local_day_boundary_is_brasilia_and_symbols_handle_night_storm_and_snow(self):
        raw=sample();result=weather.project(raw,LOCATION,NOW.isoformat(),now=datetime(2026,10,30,1,tzinfo=timezone.utc));self.assertEqual(result['days'][0]['date'],'2026-10-30')
        self.assertEqual(weather.kind('heavyrainandthunder_night'),'storm');self.assertEqual(weather.kind('lightsnowshowers_night'),'snow');self.assertEqual(weather.kind('fair_night'),'partly_cloudy')
    def test_invalid_values_never_become_zero(self):
        self.assertIsNone(weather.number(True));self.assertIsNone(weather.number(float('nan')));self.assertIsNone(weather.number('22'))
        raw=sample()
        for row in raw['properties']['timeseries']:row['data']['instant']['details']['air_temperature']=float('nan')
        with self.assertRaises(ValueError):weather.project(raw,LOCATION,NOW.isoformat(),now=NOW)
    def test_upstream_gzip_identification_conditional_headers_and_expiration(self):
        raw=sample();body=gzip.compress(json.dumps(raw).encode());headers=Message();headers['Content-Encoding']='gzip';headers['Expires']='Thu, 29 Oct 2026 17:00:00 GMT'
        class Reply(io.BytesIO):pass
        reply=Reply(body);reply.headers=headers
        with patch.object(weather,'urlopen',return_value=reply) as opened:
            result=weather.fetch(LOCATION,cached(),NOW)
        request=opened.call_args.args[0];self.assertIn('agenda.cominformatica.com',request.get_header('User-agent'));self.assertIn('lat=-31.3314',request.full_url);self.assertEqual(request.get_header('If-modified-since'),cached()['last_modified']);self.assertEqual(opened.call_args.kwargs['timeout'],5);self.assertGreater(result['next_fetch'],NOW.timestamp()+7100)
    def test_not_modified_retains_body_and_last_modified(self):
        prior=cached();headers=Message();headers['Expires']='Thu, 29 Oct 2026 16:00:00 GMT'
        with patch.object(weather,'urlopen',side_effect=HTTPError(weather.SOURCE,304,'Not Modified',headers,None)):
            result=weather.fetch(LOCATION,prior,NOW)
        self.assertEqual(result['raw'],prior['raw']);self.assertEqual(result['last_modified'],prior['last_modified'])

class WeatherCacheTests(SimpleTestCase):
    def setUp(self):
        self.folder=tempfile.TemporaryDirectory();self.addCleanup(self.folder.cleanup)
        self.settings=override_settings(MONITOR_WEATHER_CACHE_DIR=self.folder.name,MONITOR_WEATHER_LOCATION=LOCATION);self.settings.enable();self.addCleanup(self.settings.disable)
        self.clock=patch.object(weather.timezone,'now',return_value=NOW);self.clock.start();self.addCleanup(self.clock.stop)
        self.path=Path(self.folder.name)/'forecast.json'
    def test_shared_cache_reuses_upstream_and_recovers_corrupt_json(self):
        self.path.write_text('invalid json')
        with patch.object(weather,'fetch',return_value=cached()) as fetch:
            self.assertTrue(weather.forecast()['available']);self.assertTrue(weather.forecast()['available']);self.assertEqual(fetch.call_count,1)
        self.assertEqual(self.path.stat().st_mode&0o777,0o600)
    def test_failure_is_bounded_and_does_not_repeat_on_every_monitor_poll(self):
        with patch.object(weather,'fetch',side_effect=TimeoutError) as fetch:
            self.assertFalse(weather.forecast()['available']);self.assertFalse(weather.forecast()['available']);self.assertEqual(fetch.call_count,1)
    def test_failed_refresh_preserves_recent_data_but_old_current_temperature_is_hidden(self):
        prior=cached();prior.update(next_fetch=0,fetched_at=(NOW-timedelta(hours=1)).isoformat());weather.write(self.path,prior)
        with patch.object(weather,'fetch',side_effect=TimeoutError):
            result=weather.forecast();self.assertTrue(result['available']);self.assertTrue(result['stale'])
        saved=weather.read(self.path);saved['fetched_at']=(NOW-timedelta(hours=4)).isoformat();weather.write(self.path,saved);self.assertFalse(weather.forecast()['available'])
    def test_retry_after_is_respected_and_busy_cache_does_not_fetch_twice(self):
        headers=Message();headers['Retry-After']='3600'
        with patch.object(weather,'fetch',side_effect=HTTPError(weather.SOURCE,429,'Busy',headers,None)):
            self.assertFalse(weather.forecast()['available'])
        self.assertGreater(weather.read(self.path)['next_fetch'],NOW.timestamp()+3600)
        prior=cached();prior['next_fetch']=0;weather.write(self.path,prior)
        with (Path(self.folder.name)/'refresh.lock').open('a') as lock:
            weather.fcntl.flock(lock,weather.fcntl.LOCK_EX)
            with patch.object(weather,'fetch') as fetch:self.assertTrue(weather.forecast()['available']);fetch.assert_not_called()
    def test_location_changes_do_not_reuse_another_city(self):
        weather.write(self.path,cached())
        changed={**LOCATION,'name':'Cidade QA','latitude':1.0}
        with override_settings(MONITOR_WEATHER_LOCATION=changed),patch.object(weather,'fetch',side_effect=TimeoutError):self.assertFalse(weather.forecast()['available'])

class WeatherAccessTests(TestCase):
    def test_authenticated_get_only_and_monitor_cookie(self):
        api=APIClient(enforce_csrf_checks=True);user=User.objects.create_user(username='weather-qa',password='QA-only-weather-332!',role='viewer')
        with patch.object(weather,'forecast',return_value={'available':False,'city':'QA'}) as data:
            self.assertIn(api.get('/api/monitor/weather/').status_code,(401,403));data.assert_not_called()
            response=issue(Response({}),user);api.cookies[COOKIE]=response.cookies[COOKIE].value
            self.assertEqual(api.get('/api/monitor/weather/',HTTP_X_AGENDA_MONITOR='1').status_code,200)
            self.assertEqual(api.post('/api/monitor/weather/',{},HTTP_X_AGENDA_MONITOR='1').status_code,403)
            api.force_authenticate(user);self.assertEqual(api.post('/api/monitor/weather/',{}).status_code,405)
