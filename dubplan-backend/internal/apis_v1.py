from rest_framework import routers

from . import views as v

router = routers.SimpleRouter()
router.register("language", v.LanguageViewSet, basename="Language")
router.register("file_format", v.FileFormatViewSet, basename="FileFormat")
router.register("product_group", v.ProductGroupViewSet, basename="ProductGroup")
router.register("product_master", v.ProductMasterViewSet, basename="ProductMaster")
router.register("job_flow_header", v.JobFlowHeaderViewSet, basename="JobFlowHeader")
router.register("asset_upload_type", v.AssetUploadTypeViewSet, basename="AssetUploadType")
router.register("entity_type", v.EntityTypeViewSet, basename="EntityType")
router.register("role_type", v.RoleTypeViewSet, basename="RoleType")

urlpatterns = router.urls
