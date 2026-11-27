"""Optional arcade: bounded, deterministic replay; never accepts a client score."""
import secrets
import uuid
from django.core import signing
from django.db.models import Max
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from .models import ArcadeResult

SHAPES = [[[1,1,1,1]], [[1,1],[1,1]], [[0,1,0],[1,1,1]], [[0,1,1],[1,1,0]], [[1,1,0],[0,1,1]], [[1,0,0],[1,1,1]], [[0,0,1],[1,1,1]]]
SALT = 'agenda.arcade.v1'

class Game:
    def __init__(self, seed):
        self.seed=seed; self.board=[[0]*10 for _ in range(20)]
        self.score=0; self.lines=0; self.pieces=0; self.over=False
        self.next=self.random(); self.spawn()
    def random(self):
        self.seed=(self.seed*1664525+1013904223)&0xffffffff
        return self.seed%7
    def spawn(self):
        self.kind=self.next; self.next=self.random(); self.piece=[r[:] for r in SHAPES[self.kind]]
        self.x=3; self.y=0; self.over=not self.fits(self.x,self.y,self.piece)
    def fits(self,x,y,p):
        return all(not v or (0<=x+i<10 and 0<=y+j<20 and not self.board[y+j][x+i]) for j,r in enumerate(p) for i,v in enumerate(r))
    def lock(self):
        for j,r in enumerate(self.piece):
            for i,v in enumerate(r):
                if v:self.board[self.y+j][self.x+i]=self.kind+1
        keep=[r for r in self.board if 0 in r]; n=20-len(keep)
        self.score += [0,100,300,500,800][n]*(1+self.lines//10)
        self.lines+=n; self.board=[[0]*10 for _ in range(n)]+keep
        self.pieces+=1; self.spawn()
    def act(self,a):
        if self.over:raise ValueError('Ações após o fim da partida.')
        if a in 'LR':
            x=self.x+(-1 if a=='L' else 1)
            if self.fits(x,self.y,self.piece):self.x=x
        elif a=='T':
            p=[list(r) for r in zip(*self.piece[::-1])]
            for k in [0,-1,1,-2,2]:
                if self.fits(self.x+k,self.y,p):self.x+=k;self.piece=p;break
        elif a=='H':
            while self.fits(self.x,self.y+1,self.piece):self.y+=1
            self.lock()
        elif a=='D':
            if self.fits(self.x,self.y+1,self.piece):self.y+=1
            else:self.lock()
        else:raise ValueError('Movimento inválido.')

class ArcadeThrottle(UserRateThrottle):
    scope='arcade'
    rate='12/min'

class Finish(serializers.Serializer):
    ticket=serializers.CharField(max_length=600)
    actions=serializers.RegexField(r'^[LRTDH]*$',max_length=10000,allow_blank=True,trim_whitespace=False)

@api_view(['GET'])
def scores(request):
    rows=ArcadeResult.objects
    leaders=list(rows.values('user_id','user__first_name','user__last_name','user__username').annotate(score=Max('score')).order_by('-score','user_id')[:20])
    def name(r):return (' '.join([r.pop('user__first_name'),r.pop('user__last_name')])).strip() or r['user__username']
    for r in leaders:r['name']=name(r);r.pop('user__username')
    history=[]
    for r in rows.select_related('user').order_by('-finished_at')[:20]:
        history.append({
            'name': r.user.get_full_name() or r.user.username,
            'score': r.score,
            'lines': r.lines,
            'level': 1 + r.lines // 10,
            'at': r.finished_at,
        })
    response=Response({'leaders':leaders,'history':history})
    response['Cache-Control']='private, no-store'
    return response

@api_view(['POST'])
@throttle_classes([ArcadeThrottle])
def start(request):
    seed=secrets.randbits(32)
    ticket=signing.dumps({'id':str(uuid.uuid4()),'user':request.user.pk,'seed':seed},salt=SALT)
    return Response({'ticket':ticket,'seed':seed})

@api_view(['POST'])
@throttle_classes([ArcadeThrottle])
def finish(request):
    form=Finish(data=request.data);form.is_valid(raise_exception=True)
    try: payload=signing.loads(form.validated_data['ticket'],salt=SALT,max_age=86400)
    except signing.BadSignature:raise ValidationError('Partida expirada ou inválida.')
    if payload['user']!=request.user.pk:raise ValidationError('Esta partida pertence a outro usuário.')
    previous=ArcadeResult.objects.filter(pk=payload['id']).first()
    if previous:return Response({'score':previous.score,'lines':previous.lines})
    game=Game(payload['seed'])
    try:
        for a in form.validated_data['actions']:game.act(a)
    except ValueError as exc:raise ValidationError(str(exc))
    row,_=ArcadeResult.objects.get_or_create(pk=payload['id'],defaults={'user':request.user,'score':game.score,'lines':game.lines,'pieces':game.pieces,'finished_at':timezone.now()})
    return Response({'score':row.score,'lines':row.lines})
