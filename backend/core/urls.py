from django.urls import path, re_path

from .views import api, auth, bookings, deploy, health, stream

urlpatterns = [
    path("health", health.health),
    path("deploy", deploy.deploy),
    path("auth/sign-in", auth.sign_in),
    path("auth/sign-up", auth.sign_up),
    path("auth/sign-out", auth.sign_out),
    path("auth/me", auth.me),
    path("bookings", bookings.bookings),
    path("bookings/<str:bid>", bookings.booking_cancel),
    path("bookings/<str:bid>/ics", bookings.booking_ics),
    path("v1/board-sessions/<str:sid>/stream", stream.board_stream),
    re_path(r"^v1/(?P<path>.+)$", api.dispatch),
]
