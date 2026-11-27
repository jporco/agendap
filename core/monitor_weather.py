"""Small authenticated weather projection; one shared, conditional upstream cache."""
import fcntl
import gzip
import io
import json
import logging
import math
import os
import random
import tempfile
from datetime import datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from django.conf import settings
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

log = logging.getLogger(__name__)
ZONE = ZoneInfo('America/Sao_Paulo')
DEFAULT_LOCATION = {'name': 'Bagé, RS', 'latitude': -31.3314, 'longitude': -54.1069}
SOURCE = 'https://api.met.no/weatherapi/locationforecast/2.0/compact'
KINDS = {'unknown':'Condição indisponível','clear':'Céu limpo','partly_cloudy':'Parcialmente nublado','cloudy':'Nublado','rain':'Chuva','storm':'Trovoadas','snow':'Neve','sleet':'Chuva e neve','fog':'Neblina'}
PRIORITY = ['unknown','clear','partly_cloudy','cloudy','fog','rain','sleet','snow','storm']


def number(value, low=-100, high=100):
    return float(value) if type(value) in (int,float) and math.isfinite(value) and low <= value <= high else None


def instant(value):
    if not isinstance(value,str):raise ValueError('Invalid forecast time')
    result=datetime.fromisoformat(value.replace('Z','+00:00'))
    if result.tzinfo is None:raise ValueError('Forecast time requires timezone')
    return result


def kind(code):
    if not isinstance(code,str):return 'unknown'
    if 'thunder' in code:return 'storm'
    if 'sleet' in code:return 'sleet'
    if 'snow' in code:return 'snow'
    if 'rain' in code:return 'rain'
    if 'fog' in code:return 'fog'
    if 'partlycloudy' in code or 'fair' in code:return 'partly_cloudy'
    if 'cloudy' in code:return 'cloudy'
    if 'clearsky' in code:return 'clear'
    return 'unknown'


def period(data):
    for hours in (1,6,12):
        value=data.get(f'next_{hours}_hours')
        if isinstance(value,dict):return hours,value
    return 0,{}


def project(raw, location, fetched_at, stale=False, now=None):
    now=now or timezone.now()
    rows=raw['properties']['timeseries']
    if not isinstance(rows,list) or not 1<=len(rows)<=1000:raise ValueError('Invalid forecast size')
    points=[]
    for row in rows:
        at=instant(row['time']);data=row['data'];details=data['instant']['details'];temp=number(details.get('air_temperature'),-90,65)
        if temp is not None:points.append((at,data,temp))
    if not points:raise ValueError('Missing temperature')
    points.sort(key=lambda row:row[0])
    at,data,temp=min(points,key=lambda row:abs((row[0]-now).total_seconds()))
    if abs((at-now).total_seconds())>3*3600:raise ValueError('No current forecast')
    _,current_period=period(data);code=current_period.get('summary',{}).get('symbol_code','');condition=kind(code)
    details=data['instant']['details']
    current={'temperature':temp,'kind':condition,'description':KINDS[condition],'night':code.endswith('_night'),'at':at.isoformat(),'humidity':number(details.get('relative_humidity'),0,100),'wind_kmh':round(number(details.get('wind_speed'),0,150)*3.6,1) if number(details.get('wind_speed'),0,150) is not None else None}
    first=now.astimezone(ZONE).date()+timedelta(days=1)
    days={first+timedelta(days=i):{'temperatures':[],'kinds':[],'rain':None} for i in range(7)}
    for at,data,temp in points:
        day=at.astimezone(ZONE).date()
        if day in days:days[day]['temperatures'].append(temp)
        hours,window=period(data)
        if not hours:continue
        condition=kind(window.get('summary',{}).get('symbol_code',''))
        amount=number(window.get('details',{}).get('precipitation_amount'),0,2000)
        rainy=condition in ('rain','storm','snow','sleet') or amount is not None and amount>=0.1
        known=amount is not None or condition!='unknown'
        end=at+timedelta(hours=hours)
        for date,entry in days.items():
            start=datetime.combine(date,datetime.min.time(),tzinfo=ZONE);finish=start+timedelta(days=1)
            if at<finish and end>start:
                entry['kinds'].append(condition)
                if known:entry['rain']=bool(entry['rain'] or rainy)
                # Use explicit extrema only when the entire source interval is in this local day.
                if at>=start and end<=finish:
                    for name in ('air_temperature_min','air_temperature_max'):
                        bound=number(window.get('details',{}).get(name),-90,65)
                        if bound is not None:entry['temperatures'].append(bound)
    forecast=[]
    for date,entry in days.items():
        temps=entry['temperatures'];condition=max(entry['kinds'],key=PRIORITY.index,default='unknown')
        forecast.append({'date':date.isoformat(),'minimum':min(temps) if temps else None,'maximum':max(temps) if temps else None,'kind':condition,'description':KINDS[condition],'rain':entry['rain']})
    return {'available':True,'city':location['name'],'timezone':str(ZONE),'current':current,'days':forecast,'fetched_at':fetched_at,'model_updated_at':raw['properties'].get('meta',{}).get('updated_at'),'stale':stale,'source':{'name':'MET Norway','url':'https://api.met.no/','license':'https://creativecommons.org/licenses/by/4.0/','adapted':True}}


def header_time(value, default):
    try:return parsedate_to_datetime(value).timestamp()
    except (ValueError,TypeError,AttributeError,OverflowError):return default


def fetch(location, previous, now):
    headers={'User-Agent':'AgendaPontoCom/1.0 https://agenda.cominformatica.com','Accept':'application/json','Accept-Encoding':'gzip'}
    if previous.get('last_modified'):headers['If-Modified-Since']=previous['last_modified']
    url=SOURCE+'?'+urlencode({'lat':f"{location['latitude']:.4f}",'lon':f"{location['longitude']:.4f}"})
    try:
        with urlopen(Request(url,headers=headers),timeout=5) as response:
            body=response.read(500001)
            if len(body)>500000:raise ValueError('Weather payload too large')
            if response.headers.get('Content-Encoding')=='gzip':
                with gzip.GzipFile(fileobj=io.BytesIO(body)) as zipped:body=zipped.read(1000001)
                if len(body)>1000000:raise ValueError('Weather payload too large')
            raw=json.loads(body);meta=response.headers
    except HTTPError as error:
        if error.code!=304 or not previous.get('raw'):raise
        raw=previous['raw'];meta=error.headers
    # Validate before replacing a good cached forecast.
    fetched=now.isoformat();project(raw,location,fetched,now=now)
    return {'raw':raw,'location':location,'fetched_at':fetched,'last_modified':meta.get('Last-Modified') or previous.get('last_modified',''),'next_fetch':max(now.timestamp()+600,header_time(meta.get('Expires'),now.timestamp()+1800))+random.randint(15,90),'failed':False}


def read(path):
    try:
        value=json.loads(path.read_text())
        return value if isinstance(value,dict) else {}
    except (OSError,ValueError):return {}


def write(path,value):
    temporary=None
    try:
        with tempfile.NamedTemporaryFile(mode='w',dir=path.parent,encoding='utf-8',delete=False) as output:
            temporary=output.name;json.dump(value,output,ensure_ascii=False);output.flush();os.fsync(output.fileno())
        os.replace(temporary,path)
    finally:
        if temporary and os.path.exists(temporary):os.unlink(temporary)


def forecast():
    location=getattr(settings,'MONITOR_WEATHER_LOCATION',DEFAULT_LOCATION)
    if not isinstance(location,dict) or not isinstance(location.get('name'),str) or number(location.get('latitude'),-90,90) is None or number(location.get('longitude'),-180,180) is None:
        return {'available':False,'city':'Localização indisponível'}
    folder=Path(getattr(settings,'MONITOR_WEATHER_CACHE_DIR',Path(settings.MEDIA_ROOT)/'.monitor-weather-cache'))
    now=timezone.now();cached={};unavailable={'available':False,'city':location['name']}
    try:
        folder.mkdir(mode=0o700,parents=True,exist_ok=True);path=folder/'forecast.json';cached=read(path)
        if cached.get('location')!=location:cached={}
        if cached.get('next_fetch',0)<=now.timestamp():
            with (folder/'refresh.lock').open('a') as lock:
                try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                except BlockingIOError:
                    if not cached.get('raw'):return unavailable
                else:
                    latest=read(path)
                    if latest.get('location')==location and latest.get('next_fetch',0)>now.timestamp():cached=latest
                    else:
                        try:cached=fetch(location,cached,now)
                        except Exception as error:
                            wait=now.timestamp()+900
                            if isinstance(error,HTTPError):
                                retry=error.headers.get('Retry-After') if error.headers else None
                                wait=max(wait,now.timestamp()+int(retry) if retry and retry.isdigit() else header_time(retry,wait))
                            cached={**cached,'location':location,'failed':True,'next_fetch':wait+random.randint(15,90)}
                            log.warning('Monitor weather unavailable: %s',type(error).__name__)
                        write(path,cached)
        if not cached.get('raw') or now-instant(cached['fetched_at'])>timedelta(hours=3):return unavailable
        return project(cached['raw'],location,cached['fetched_at'],stale=cached.get('failed',False),now=now)
    except Exception as error:
        log.warning('Monitor weather cache unavailable: %s',type(error).__name__)
        return unavailable


@api_view(['GET'])
def weather(request):
    return Response(forecast())
