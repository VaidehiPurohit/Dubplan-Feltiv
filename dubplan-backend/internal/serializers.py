from hashid_field.rest import HashidSerializerCharField
from rest_framework import serializers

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


class CustomHashidSerializerCharField(HashidSerializerCharField):
    """Mirrors Panther's internal/serializers.py::CustomHashidSerializerCharField exactly."""

    def to_representation(self, value):
        return str(value)


class HashIdModelSerializer(serializers.ModelSerializer):
    """
    Shared base for every ModelSerializer in this project. DRF cannot infer a
    serializer field for HashidAutoField automatically (confirmed against
    Panther's own account/serializers.py, which hand-declares
    `id = CustomHashidSerializerCharField(source_field='app.Model.id')` on
    every serializer) — this base does the same thing once, generically, by
    deriving `app.Model.id` from `Meta.model` instead of repeating it per
    serializer.
    
    Also provides a mechanism to exclude financial fields for Standard Users
    via Meta.financial_fields.
    """

    def get_fields(self):
        fields = super().get_fields()
        model = self.Meta.model
        source_field = f"{model._meta.app_label}.{model.__name__}.id"
        # read_only=True: the PK is server-generated (HashidAutoField wraps
        # an autoincrement int) — without this, DRF treats the field as
        # required on create since CustomHashidSerializerCharField has no
        # default, rejecting every POST with {"id": ["This field is required."]}.
        fields["id"] = CustomHashidSerializerCharField(source_field=source_field, read_only=True)
        return fields

    def build_relational_field(self, field_name, relation_info):
        # FK/M2M fields default to PrimaryKeyRelatedField, whose pk_field
        # must also be told how to (de)serialize a Hashid — same fix as
        # get_fields() above, but for every foreign key, generically, instead
        # of Panther's per-field `pk_field=CustomHashidSerializerCharField(...)`
        # declarations.
        field_class, field_kwargs = super().build_relational_field(field_name, relation_info)
        related_model = relation_info.related_model
        if related_model is not None:
            field_kwargs["pk_field"] = CustomHashidSerializerCharField(
                source_field=f"{related_model._meta.app_label}.{related_model.__name__}.id"
            )
        return field_class, field_kwargs

    def to_representation(self, instance):
        """
        Override to_representation to exclude financial fields for Standard Users.
        
        Add 'financial_fields' list to Meta class to specify which fields should
        be hidden from Standard Users:
        
        class Meta:
            model = MyModel
            fields = '__all__'
            financial_fields = ['cost_per_hour', 'estimated_cost']
        """
        ret = super().to_representation(instance)
        
        # Check if this serializer has financial fields to filter
        financial_fields = getattr(self.Meta, 'financial_fields', [])
        if not financial_fields:
            return ret
        
        # Get the request and user from context
        request = self.context.get('request')
        if not request or not hasattr(request, 'user'):
            return ret
        
        user = request.user
        
        # Check if user is a Standard User (not admin or manager)
        is_standard_user = False
        if user.is_authenticated:
            try:
                role_code = user.role_map.role_type.code.lower()
                is_standard_user = role_code == 'user'
            except (AttributeError, TypeError):
                pass
        
        # Remove financial fields for Standard Users
        if is_standard_user:
            for field in financial_fields:
                ret.pop(field, None)
        
        return ret


class LanguageSerializer(HashIdModelSerializer):
    class Meta:
        model = Language
        fields = "__all__"


class FileFormatSerializer(HashIdModelSerializer):
    class Meta:
        model = FileFormat
        fields = "__all__"


class ProductGroupSerializer(HashIdModelSerializer):
    class Meta:
        model = ProductGroup
        fields = "__all__"


class ProductMasterSerializer(HashIdModelSerializer):
    class Meta:
        model = ProductMaster
        fields = "__all__"


class JobFlowHeaderSerializer(HashIdModelSerializer):
    class Meta:
        model = JobFlowHeader
        fields = "__all__"


class AssetUploadTypeSerializer(HashIdModelSerializer):
    class Meta:
        model = AssetUploadType
        fields = "__all__"


class EntityTypeSerializer(HashIdModelSerializer):
    class Meta:
        model = EntityType
        fields = "__all__"


class RoleTypeSerializer(HashIdModelSerializer):
    class Meta:
        model = RoleType
        fields = "__all__"
