from django.test import TestCase
from django.core import signing
from rest_framework.test import APIClient
from .models import User, ArcadeResult
from .arcade import Game, SALT

class ArcadeTests(TestCase):
    def setUp(self):
        self.user=User.objects.create_user(username='arcade-qa',password='test-only')
        self.api=APIClient();self.api.force_authenticate(self.user)
    def test_auth_and_readonly(self):
        other=APIClient()
        self.assertIn(other.get('/api/arcade/scores/').status_code,[401,403])
        self.user.read_only=True;self.user.save()
        self.assertEqual(self.api.post('/api/arcade/start/',{},format='json').status_code,403)
        self.assertEqual(self.api.get('/api/arcade/scores/').status_code,200)
    def test_score_replay_retry_and_ownership(self):
        run=self.api.post('/api/arcade/start/',{},format='json').json()
        payload={'ticket':run['ticket'],'actions':'LLLLH','score':99999999}
        expected=Game(run['seed'])
        for a in payload['actions']:expected.act(a)
        first=self.api.post('/api/arcade/finish/',payload,format='json')
        self.assertEqual(first.status_code,200);self.assertEqual(first.json()['score'],expected.score)
        self.assertEqual(self.api.post('/api/arcade/finish/',payload,format='json').json(),first.json())
        self.assertEqual(ArcadeResult.objects.count(),1)
        self.api.force_authenticate(User.objects.create_user(username='other'))
        self.assertEqual(self.api.post('/api/arcade/finish/',payload,format='json').status_code,400)
        self.assertEqual(self.api.get('/api/arcade/scores/').json()['history'][0]['name'],'arcade-qa')
    def test_bad_signature_actions_size_and_expiry(self):
        run=self.api.post('/api/arcade/start/',{},format='json').json()
        for ticket,actions in [(run['ticket']+'x','H'),(run['ticket'],'X'),(run['ticket'],'D'*10001)]:
            self.assertEqual(self.api.post('/api/arcade/finish/',{'ticket':ticket,'actions':actions},format='json').status_code,400)
        from unittest.mock import patch
        with patch('django.core.signing.time.time',return_value=20000000000):
            self.assertEqual(self.api.post('/api/arcade/finish/',{'ticket':run['ticket'],'actions':'H'},format='json').status_code,400)
        self.assertFalse(ArcadeResult.objects.exists())
    def test_line_clear_and_level(self):
        g=Game(3);g.board[-1]=[1]*6+[0]*4;g.piece=[[1,1,1,1]];g.x=6;g.y=0;g.lines=10
        g.act('H');self.assertEqual(g.score,200);self.assertEqual(g.lines,11);self.assertEqual(len(g.board),20)
    def test_rotation_walls_and_gameover(self):
        g=Game(4)
        for a in 'L'*8+'T'*4+'R'*14:g.act(a)
        self.assertTrue(g.fits(g.x,g.y,g.piece))
        while not g.over:g.act('H')
        with self.assertRaises(ValueError):g.act('H')
    def test_top_score_per_user_and_bounded_history(self):
        ArcadeResult.objects.bulk_create([ArcadeResult(user=self.user,score=i,lines=i) for i in range(25)])
        data=self.api.get('/api/arcade/scores/').json()
        self.assertEqual(len(data['history']),20);self.assertEqual(len(data['leaders']),1);self.assertEqual(data['leaders'][0]['score'],24)
        levels = {row['lines']: row['level'] for row in data['history']}
        self.assertEqual({lines: levels[lines] for lines in (9, 10, 19, 20)}, {9: 1, 10: 2, 19: 2, 20: 3})
    def test_csrf_enforced(self):
        client=APIClient(enforce_csrf_checks=True);client.force_login(self.user)
        self.assertEqual(client.post('/api/arcade/start/',{},format='json').status_code,403)
