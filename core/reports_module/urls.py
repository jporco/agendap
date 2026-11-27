from django.urls import path

from . import views

urlpatterns = [
    path("options/", views.options),
    path("preview/", views.preview),
    path("pdf/", views.pdf),
    path("client-pdf/", views.client_pdf),
    path("csv/", views.csv_export),
]
