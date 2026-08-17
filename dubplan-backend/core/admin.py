from django.contrib import admin

from .models import ProjectHeader, JobHeader, JobDetail, JobAsset, JobFlowStatus, ProjectAssignment


@admin.register(ProjectHeader)
class ProjectHeaderAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "product_group", "project_status", "created")
    search_fields = ("code", "name")
    list_filter = ("project_status", "product_group")


@admin.register(JobHeader)
class JobHeaderAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "project", "job_status", "created")
    search_fields = ("code", "name")
    list_filter = ("job_status",)


admin.site.register(JobDetail)


@admin.register(JobAsset)
class JobAssetAdmin(admin.ModelAdmin):
    list_display = ("id", "job", "source_scripts_status", "delivery_scripts_status", "progress", "current_stage")
    list_filter = ("source_scripts_status", "delivery_scripts_status")


@admin.register(JobFlowStatus)
class JobFlowStatusAdmin(admin.ModelAdmin):
    list_display = ("job", "flow", "asset", "status", "created")
    list_filter = ("status", "flow")


@admin.register(ProjectAssignment)
class ProjectAssignmentAdmin(admin.ModelAdmin):
    list_display = ("user", "project", "created")
    search_fields = ("user__email", "project__name", "project__code")
