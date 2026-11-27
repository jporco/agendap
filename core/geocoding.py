"""Best-effort server reverse geocoding, cached and rate-limited by the single outbox worker."""
import json
import logging
from datetime import timedelta
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from django.conf import settings
from django.utils import timezone
from .models import GeocodeCache, Location

logger = logging.getLogger(__name__)

def reverse(latitude, longitude):
    if not settings.GEOCODER_URL:
        return ""
    request = Request(settings.GEOCODER_URL + "?" + urlencode({"lat":latitude,"lon":longitude,"limit":1}), headers={"User-Agent":"AgendaPontoCom/1.8 (https://agenda.cominformatica.com)","Accept":"application/json"})
    with urlopen(request, timeout=8) as response:
        data = json.loads(response.read(200000))
    features = data.get("features", [])
    if not features:
        return ""
    p = features[0].get("properties", {})
    street = p.get("street") or (p.get("name", "") if p.get("type") == "street" else "")
    # A POI name alone is not an address. Never fabricate a house number.
    parts = [" ".join(v for v in [street, p.get("housenumber", "")] if v)]
    parts += [p.get("district", ""),p.get("city", ""),p.get("state", ""),p.get("postcode", "")]
    return ", ".join(dict.fromkeys(v for v in parts if v))[:500]

def resolve_one():
    now = timezone.now()
    GeocodeCache.objects.filter(updated_at__lt=now-timedelta(days=3)).delete()
    # Resolve the newest point first, then fill history. Maximum one external request/30s.
    for row in Location.objects.filter(address="",captured_at__gte=now-timedelta(days=3)).order_by("-captured_at")[:500]:
        lat,lon=round(row.latitude,4),round(row.longitude,4)
        key=f"{lat:.4f},{lon:.4f}"
        cache,created=GeocodeCache.objects.get_or_create(key=key)
        if not created and not cache.address and cache.retry_at > now:
            continue
        if not cache.address:
            try:
                cache.address=reverse(lat,lon)
            except Exception as error:
                logger.warning("Reverse geocoder unavailable: %s",type(error).__name__)
            cache.attempts += 1
            cache.retry_at=now+timedelta(seconds=min(43200,300*2**min(cache.attempts-1,7)))
            cache.save()
        if cache.address:
            Location.objects.filter(address="",latitude__gte=lat-0.00005,latitude__lt=lat+0.00005,longitude__gte=lon-0.00005,longitude__lt=lon+0.00005).update(address=cache.address)
        return bool(cache.address)
    return False
