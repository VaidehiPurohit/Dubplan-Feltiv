from rest_framework import viewsets

from .models import (
    Language,
    FileFormat,
    ProductGroup,
    ProductMaster,
    JobFlowHeader,
    AssetUploadType,
    EntityType,
    RoleType,
)
from .serializers import (
    LanguageSerializer,
    FileFormatSerializer,
    ProductGroupSerializer,
    ProductMasterSerializer,
    JobFlowHeaderSerializer,
    AssetUploadTypeSerializer,
    EntityTypeSerializer,
    RoleTypeSerializer,
)


class LanguageViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = Language.objects.all()
    serializer_class = LanguageSerializer


class FileFormatViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = FileFormat.objects.all()
    serializer_class = FileFormatSerializer


class ProductGroupViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = ProductGroup.objects.all()
    serializer_class = ProductGroupSerializer


class ProductMasterViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = ProductMaster.objects.all()
    serializer_class = ProductMasterSerializer
    filterset_fields = ["product_group"]


class JobFlowHeaderViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = JobFlowHeader.objects.all()
    serializer_class = JobFlowHeaderSerializer
    filterset_fields = ["product_group"]


class AssetUploadTypeViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = AssetUploadType.objects.all()
    serializer_class = AssetUploadTypeSerializer


class EntityTypeViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = EntityType.objects.all()
    serializer_class = EntityTypeSerializer


class RoleTypeViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = RoleType.objects.all()
    serializer_class = RoleTypeSerializer
