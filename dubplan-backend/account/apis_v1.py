from django.urls import path, include
from rest_framework import routers

from .views import (
    EntityMasterViewSet,
    LoginView,
    LogoutView,
    MeView,
    UserManagementViewSet,
)

router = routers.SimpleRouter()
router.register("entity", EntityMasterViewSet, basename="EntityMaster")
router.register("user", UserManagementViewSet, basename="User")

urlpatterns = [
    path("login/", LoginView.as_view(), name="login"),
    path("logout/", LogoutView.as_view(), name="logout"),
    path("me/", MeView.as_view(), name="me"),
    path("", include(router.urls)),
]
