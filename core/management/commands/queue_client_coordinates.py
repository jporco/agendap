from django.core.management.base import BaseCommand
from core.models import Client
from core.client_coordinates import schedule_client
class Command(BaseCommand):
    help='Enfileira endereços existentes sem executar consultas externas.'
    def handle(self,*args,**kwargs):
        for pk in Client.objects.filter(deleted_at=None).values_list('pk',flat=True).iterator(chunk_size=100):schedule_client(pk)
        self.stdout.write('Endereços enfileirados para resolução em segundo plano.')
