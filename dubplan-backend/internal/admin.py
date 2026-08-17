from django.contrib import admin

from .models import (
    Language,
    FileFormat,
    ProductGroup,
    ProductMaster,
    ModelMaster,
    AssetUploadType,
    JobFlowHeader,
    EntityType,
    RoleType,
)

admin.site.register(Language)
admin.site.register(FileFormat)
admin.site.register(ProductGroup)
admin.site.register(ProductMaster)
admin.site.register(ModelMaster)
admin.site.register(AssetUploadType)
admin.site.register(JobFlowHeader)
admin.site.register(EntityType)
admin.site.register(RoleType)
