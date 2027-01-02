from django.contrib.auth.views import LoginView, LogoutView
from django.urls import path

from . import views

urlpatterns = [
    path("", views.index, name="index"),
    path("account/", views.profile, name="profile"),
    path("badges/", views.badges, name="badges"),
    path("history/", views.history, name="history"),
    path("history/<str:day>/", views.sighting_day, name="sighting-day"),
    path("api/sightings/", views.sync_sighting, name="sync-sighting"),
    path("signup/", views.signup, name="signup"),
    path(
        "login/",
        LoginView.as_view(
            template_name="counter/account.html", redirect_authenticated_user=True
        ),
        name="login",
    ),
    path("logout/", LogoutView.as_view(), name="logout"),
    path("service-worker.js", views.service_worker, name="service-worker"),
    path("offline/", views.offline, name="offline"),
]
