from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import path, include
from core.views import MockAssetRegisterView

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/v1/assets/register/", MockAssetRegisterView.as_view(), name="mock-global-assets-register"),
    path("api/v1/account/", include("account.apis_v1")),
    path("api/v1/internal/", include("internal.apis_v1")),
    path("api/v1/core/", include("core.apis_v1")),
    path("api/v1/dubbing/", include("dubbing.apis_v1")),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
