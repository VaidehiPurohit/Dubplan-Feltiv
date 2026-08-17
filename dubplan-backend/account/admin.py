from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as DjangoUserAdmin

from .models import EntityMaster, User, AzureToken, UserRoleMap


@admin.register(EntityMaster)
class EntityMasterAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "entity_type", "status", "admin")
    list_filter = ("status", "entity_type")
    search_fields = ("code", "name", "alias_name")


@admin.register(User)
class UserAdmin(DjangoUserAdmin):
    ordering = ("email",)
    list_display = ("email", "first_name", "last_name", "entity", "status", "is_staff", "is_active")
    list_filter = ("status", "is_staff", "is_active")
    fieldsets = (
        (None, {"fields": ("email", "password")}),
        (
            "Personal info",
            {
                "fields": (
                    "first_name",
                    "last_name",
                    "nick_name",
                    "profile_pic",
                    "mobile_number",
                    "dob",
                    "gender",
                    "identification_number",
                    "entity",
                    "status",
                    "oid",
                )
            },
        ),
        (
            "Permissions",
            {"fields": ("is_active", "is_staff", "is_admin", "is_superuser", "groups", "user_permissions")},
        ),
    )
    add_fieldsets = (
        (None, {"classes": ("wide",), "fields": ("email", "password1", "password2")}),
    )
    search_fields = ("email", "first_name", "last_name")


admin.site.register(AzureToken)
admin.site.register(UserRoleMap)
