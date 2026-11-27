"""Private, size-limited profile images; only normalized derivatives are stored."""
import base64
import binascii
import io
import uuid
import warnings

from django.core.files.base import ContentFile
from django.db import transaction
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from PIL import Image, ImageOps, UnidentifiedImageError
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework.exceptions import ValidationError

from .models import User

MAX_BYTES = 1024 * 1024


def avatar_data(user):
    if not user.avatar_revision or not user.avatar:
        return {"avatar_url": None, "avatar_thumb_url": None, "avatar_revision": None}
    url = f"/api/users/{user.pk}/avatar/?v={user.avatar_revision}"
    return {"avatar_url": url, "avatar_thumb_url": url + "&size=thumb", "avatar_revision": str(user.avatar_revision)}


def prepare(value):
    if len(value) > (MAX_BYTES * 4 // 3) + 100 or not value.startswith(("data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,")):
        raise ValidationError("Envie uma foto JPEG, PNG ou WebP de até 1 MB.")
    try:
        raw = base64.b64decode(value.split(",", 1)[1], validate=True)
        if not raw or len(raw) > MAX_BYTES:
            raise ValidationError("A foto deve ter no máximo 1 MB.")
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as original:
                if original.format not in {"JPEG", "PNG", "WEBP"} or original.width * original.height > 16000000:
                    raise ValidationError("Formato ou dimensões da foto inválidos.")
                original.load()
                image = ImageOps.exif_transpose(original).convert("RGB")
                image = ImageOps.fit(image, (512, 512), method=Image.Resampling.LANCZOS)
                out = io.BytesIO(); image.save(out, "JPEG", quality=85, optimize=True)
                thumb = ImageOps.fit(image, (96, 96), method=Image.Resampling.LANCZOS)
                small = io.BytesIO(); thumb.save(small, "JPEG", quality=80, optimize=True)
                return out.getvalue(), small.getvalue()
    except (ValueError, binascii.Error, UnidentifiedImageError, OSError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ValidationError("Não foi possível ler a foto. Envie JPEG, PNG ou WebP de até 1 MB.")


def save_photo(user, prepared=None, remove=False):
    if prepared is None and not remove:
        return
    old = [(field.storage, field.name) for field in (user.avatar, user.avatar_thumb) if field.name]
    new = []
    try:
        if remove:
            user.avatar = ""; user.avatar_thumb = ""; user.avatar_revision = None
        else:
            token = uuid.uuid4()
            user.avatar.save(f"{token}.jpg", ContentFile(prepared[0]), save=False)
            new.append((user.avatar.storage, user.avatar.name))
            user.avatar_thumb.save(f"{token}-thumb.jpg", ContentFile(prepared[1]), save=False)
            new.append((user.avatar_thumb.storage, user.avatar_thumb.name))
            user.avatar_revision = token
        user.save(update_fields=["avatar", "avatar_thumb", "avatar_revision"])
    except Exception:
        for storage, name in new: storage.delete(name)
        raise
    transaction.on_commit(lambda: [storage.delete(name) for storage, name in old])


@api_view(["GET"])
def image_file(request, pk):
    user = get_object_or_404(User, pk=pk, deleted_at__isnull=True)
    if not user.avatar_revision or request.query_params.get("v") != str(user.avatar_revision):
        raise Http404()
    image = user.avatar_thumb if request.query_params.get("size") == "thumb" else user.avatar
    if not image or not image.storage.exists(image.name): raise Http404()
    response = FileResponse(image.open("rb"), content_type="image/jpeg")
    response["Cache-Control"] = "private, max-age=86400"
    response["X-Content-Type-Options"] = "nosniff"
    return response


@api_view(["GET", "PATCH"])
def own_photo(request):
    from .serializers import UserSerializer
    if request.method=="GET":return Response(UserSerializer(User.objects.get(pk=request.user.pk)).data)
    if not isinstance(request.data,dict) or not request.data or set(request.data)-{"avatar_upload","avatar_remove","avatar_expected"}:
        raise ValidationError("Esta opção permite alterar somente a própria foto.")
    if "avatar_upload" not in request.data and request.data.get("avatar_remove") is not True:
        raise ValidationError("Selecione ou remova uma foto.")
    with transaction.atomic():
        user=User.objects.select_for_update().get(pk=request.user.pk)
        before=str(user.avatar_revision) if user.avatar_revision else None
        form=UserSerializer(user,data=request.data,partial=True);form.is_valid(raise_exception=True);form.save()
        from .services import audit
        audit(user,"profile_photo",user,{"before_revision":before,"after_revision":str(user.avatar_revision) if user.avatar_revision else None})
        return Response(UserSerializer(user).data)
