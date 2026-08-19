from rest_framework import serializers
from internal.serializers import HashIdModelSerializer
from .models import User, EntityMaster, UserRoleMap
from internal.models import RoleType, EntityType


class EntityMasterSerializer(HashIdModelSerializer):
    class Meta:
        model = EntityMaster
        fields = "__all__"


class RoleTypeSerializer(HashIdModelSerializer):
    class Meta:
        model = RoleType
        fields = ["id", "code", "name", "description"]


class UserRoleMapDetailSerializer(HashIdModelSerializer):
    role_type = RoleTypeSerializer(read_only=True)

    class Meta:
        model = UserRoleMap
        fields = ["id", "entity", "entity_type", "role_type"]


class UserProfileSerializer(HashIdModelSerializer):
    role_map = UserRoleMapDetailSerializer(read_only=True)
    role_code = serializers.CharField(source="role_map.role_type.code", read_only=True, allow_null=True)
    role_name = serializers.CharField(source="role_map.role_type.name", read_only=True, allow_null=True)
    entity_name = serializers.CharField(source="entity.name", read_only=True, allow_null=True)
    entity_code = serializers.CharField(source="entity.code", read_only=True, allow_null=True)
    csrf_token = serializers.CharField(read_only=True, required=False, allow_null=True)
    assigned_projects = serializers.SerializerMethodField()

    def get_assigned_projects(self, obj):
        from internal.serializers import CustomHashidSerializerCharField
        
        field = CustomHashidSerializerCharField(source_field="core.ProjectHeader.id")
        # Use prefetched project_assignments to avoid N+1 queries.
        assignments = obj.project_assignments.all()
        return [field.to_representation(a.project_id) for a in assignments]

    class Meta:
        model = User
        fields = [
            "id",
            "email",
            "first_name",
            "last_name",
            "profile_pic",
            "mobile_number",
            "nick_name",
            "dob",
            "gender",
            "identification_number",
            "entity",
            "entity_name",
            "entity_code",
            "status",
            "role_map",
            "role_code",
            "role_name",
            "is_superuser",
            "csrf_token",
            "is_active",
            "assigned_projects",
        ]
        read_only_fields = ["id", "email", "status"]


class UserCreateSerializer(serializers.Serializer):
    email = serializers.EmailField()
    first_name = serializers.CharField(required=False, allow_blank=True, default="")
    last_name = serializers.CharField(required=False, allow_blank=True, default="")
    entity_id = serializers.CharField()  # Expected as Hashid string
    role_code = serializers.CharField()  # "admin", "manager", or "user"
    project_ids = serializers.ListField(child=serializers.CharField(), required=False, default=list)

    def validate_email(self, value):
        if User.objects.filter(email=value).exists():
            raise serializers.ValidationError("A user with this email already exists.")
        return value

    def validate_role_code(self, value):
        if value not in ("admin", "manager", "user"):
            raise serializers.ValidationError("Role must be 'admin', 'manager', or 'user'.")
        return value
