from django.urls import path
from rest_framework import routers

from .views import (
    ProjectHeaderViewSet,
    JobHeaderViewSet,
    JobDetailViewSet,
    JobAssetViewSet,
    JobFlowStatusViewSet,
    ProjectAssignmentViewSet,
    MockAssetRegisterView,
)
from .products.dubbing import DubbingProjectView

router = routers.SimpleRouter()
router.register("project", ProjectHeaderViewSet, basename="ProjectHeader")
router.register("job", JobHeaderViewSet, basename="JobHeader")
router.register("job_detail", JobDetailViewSet, basename="JobDetail")
router.register("job_asset", JobAssetViewSet, basename="JobAsset")
router.register("job_flow_status", JobFlowStatusViewSet, basename="JobFlowStatus")
router.register("project_assignment", ProjectAssignmentViewSet, basename="ProjectAssignment")
router.register("dubbing_project", DubbingProjectView, basename="DubbingProject")

urlpatterns = [
    path("assets/register/", MockAssetRegisterView.as_view(), name="mock-assets-register"),
] + router.urls
