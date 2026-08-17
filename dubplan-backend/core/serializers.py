from rest_framework import serializers

from internal.serializers import HashIdModelSerializer
from .models import ProjectHeader, JobHeader, JobDetail, JobAsset, JobFlowStatus, ProjectAssignment


class ProjectHeaderSerializer(HashIdModelSerializer):
    class Meta:
        model = ProjectHeader
        fields = "__all__"
        read_only_fields = ("created", "modified")


class JobHeaderSerializer(HashIdModelSerializer):
    class Meta:
        model = JobHeader
        fields = "__all__"
        read_only_fields = ("created", "modified")


class JobDetailSerializer(HashIdModelSerializer):
    class Meta:
        model = JobDetail
        fields = "__all__"
        read_only_fields = ("created", "modified")


class JobAssetSerializer(HashIdModelSerializer):
    progress_computed = serializers.ReadOnlyField(source="get_progress")

    class Meta:
        model = JobAsset
        fields = "__all__"
        read_only_fields = ("created", "modified")


class JobFlowStatusSerializer(HashIdModelSerializer):
    stage_code = serializers.CharField(source="flow.stage_code", read_only=True)

    class Meta:
        model = JobFlowStatus
        fields = "__all__"
        read_only_fields = ("created", "modified")


class ProjectAssignmentSerializer(HashIdModelSerializer):
    class Meta:
        model = ProjectAssignment
        fields = "__all__"
        read_only_fields = ("created", "modified")
