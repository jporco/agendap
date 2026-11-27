"""Authenticated self-service credential change, without administrative grants."""
from django.contrib.auth import password_validation, update_session_auth_hash
from django.core.exceptions import ValidationError as PasswordError
from django.db import transaction
from django.middleware.csrf import get_token
from rest_framework import serializers
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from .models import User, MonitorAccess
from .monitor_auth import MonitorAuthentication, COOKIE, digest
from .services import audit

class PasswordThrottle(UserRateThrottle):
    scope='own_password'
    rate='5/min'

class PasswordForm(serializers.Serializer):
    new_password=serializers.CharField(min_length=8,max_length=128,trim_whitespace=False,write_only=True)
    confirmation=serializers.CharField(max_length=128,trim_whitespace=False,write_only=True)
    def validate(self,data):
        if data['new_password']!=data['confirmation']:
            raise serializers.ValidationError('As senhas não coincidem.')
        try:password_validation.validate_password(data['new_password'],self.context['user'])
        except PasswordError as e:raise serializers.ValidationError({'new_password':e.messages})
        return data

@api_view(['POST'])
@authentication_classes([SessionAuthentication,MonitorAuthentication])
@permission_classes([IsAuthenticated])
@throttle_classes([PasswordThrottle])
@transaction.atomic
def change(request):
    user=User.objects.select_for_update().get(pk=request.user.pk)
    if not user.is_active or user.deleted_at or user.password!=request.user.password:
        return Response({'detail':'A sessão mudou. Entre novamente antes de alterar a senha.'},status=409)
    form=PasswordForm(data=request.data,context={'user':user});form.is_valid(raise_exception=True)
    user.set_password(form.validated_data['new_password']);user.save(update_fields=['password'])
    # Keep this browser authenticated. Other sessions retain the old credential hash.
    if str(request.session.get('_auth_user_id',''))==str(user.pk):
        update_session_auth_hash(request._request,user)
    raw=request.COOKIES.get(COOKIE,'')
    if raw:
        MonitorAccess.objects.filter(user=user,token_hash=digest(raw)).update(session_auth_hash=user.get_session_auth_hash())
    audit(user,'change_own_password',user)
    return Response({'ok':True,'csrf':get_token(request._request)})
