from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from .models import ProjectHeader, JobHeader, JobDetail, JobAsset, JobFlowStatus, ProjectAssignment
from .serializers import (
    ProjectHeaderSerializer,
    JobHeaderSerializer,
    JobDetailSerializer,
    JobAssetSerializer,
    JobFlowStatusSerializer,
    ProjectAssignmentSerializer,
)
from account.permissions import IsAdminUser
from internal.models import JobFlowHeader
from .services import advance_stage, process_parse_result
from dubbing.services.parser_client import parse_script
from dubbing.services.cost import job_cost_summary
from dubbing.services.uploads import save_upload, save_pasted_text, local_file_context
from dubbing.services.transcription import start_transcription_job
from dubbing.serializers import CharacterSerializer
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework.exceptions import ValidationError
from .permissions import HasProjectPermission


class SecuredCoreModelViewSet(viewsets.ModelViewSet):
    permission_classes = [HasProjectPermission]

    def perform_create(self, serializer):
        user = self.request.user
        model = self.queryset.model if (self.queryset is not None and hasattr(self.queryset, "model")) else None
        if not model and hasattr(self, "serializer_class") and self.serializer_class:
            model = self.serializer_class.Meta.model
        if model:
            has_entity_field = any(f.name == "entity" for f in model._meta.fields)
            if has_entity_field and user.is_authenticated and user.entity:
                serializer.save(entity=user.entity)
                return
        serializer.save()


class ProjectHeaderViewSet(SecuredCoreModelViewSet):
    serializer_class = ProjectHeaderSerializer
    filterset_fields = ["project_status", "product_group"]

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return ProjectHeader.objects.none()
        if user.is_superuser:
            return ProjectHeader.objects.all().order_by("-created")

        # Tenant isolation
        qs = ProjectHeader.objects.filter(entity=user.entity) if user.entity else ProjectHeader.objects.none()

        try:
            role_code = user.role_map.role_type.code
        except AttributeError:
            role_code = None

        if role_code == "user":
            qs = qs.filter(user_assignments__user=user).distinct()

        return qs.order_by("-created")


class JobHeaderViewSet(SecuredCoreModelViewSet):
    serializer_class = JobHeaderSerializer
    filterset_fields = ["project", "job_status"]

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return JobHeader.objects.none()
        if user.is_superuser:
            return JobHeader.objects.all().order_by("-created")

        # Tenant isolation
        qs = JobHeader.objects.filter(entity=user.entity) if user.entity else JobHeader.objects.none()

        try:
            role_code = user.role_map.role_type.code
        except AttributeError:
            role_code = None

        if role_code == "user":
            qs = qs.filter(project__user_assignments__user=user).distinct()

        return qs.order_by("-created")

    @action(detail=True, methods=["get"], url_path="cost-summary")
    def cost_summary(self, request, pk=None):
        user = self.request.user
        try:
            role_code = user.role_map.role_type.code
        except AttributeError:
            role_code = None

        if role_code == "user":
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("You do not have permission to view cost information.")

        job = self.get_object()
        return Response(job_cost_summary(job))


class JobDetailViewSet(SecuredCoreModelViewSet):
    serializer_class = JobDetailSerializer
    filterset_fields = ["project", "job"]

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return JobDetail.objects.none()
        if user.is_superuser:
            return JobDetail.objects.all().order_by("-created")

        # Tenant isolation
        qs = JobDetail.objects.filter(entity=user.entity) if user.entity else JobDetail.objects.none()

        try:
            role_code = user.role_map.role_type.code
        except AttributeError:
            role_code = None

        if role_code == "user":
            qs = qs.filter(project__user_assignments__user=user).distinct()

        return qs.order_by("-created")


class JobAssetViewSet(SecuredCoreModelViewSet):
    serializer_class = JobAssetSerializer
    filterset_fields = ["project", "job", "source_scripts_status", "delivery_scripts_status"]

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return JobAsset.objects.none()
        if user.is_superuser:
            return JobAsset.objects.all().order_by("-created")

        # Tenant isolation
        qs = JobAsset.objects.filter(entity=user.entity) if user.entity else JobAsset.objects.none()

        try:
            role_code = user.role_map.role_type.code
        except AttributeError:
            role_code = None

        if role_code == "user":
            qs = qs.filter(project__user_assignments__user=user).distinct()

        return qs.order_by("-created")

    @action(detail=True, methods=["post"], url_path="upload")
    def upload(self, request, pk=None):
        """
        POST multipart/form-data: {file_type: "script"|"media", file: <binary>}
        Saves to local disk (MEDIA_ROOT) and updates the matching JobAsset
        fields. See dubbing/services/uploads.py.
        """
        asset = self.get_object()
        file_type = request.data.get("file_type", "script")
        if file_type not in ("script", "media"):
            raise ValidationError({"file_type": "Must be 'script' or 'media'."})
        uploaded_file = request.FILES.get("file")
        if uploaded_file is None:
            raise ValidationError({"file": "No file provided."})

        try:
            asset = save_upload(asset, uploaded_file, file_type)
        except DjangoValidationError as exc:
            raise ValidationError({"file": exc.messages})

        advance_stage(asset, "U001" if file_type == "script" else "U002", status="completed")
        return Response(JobAssetSerializer(asset).data, status=201)

    @action(detail=True, methods=["post"])
    def parse(self, request, pk=None):
        """
        Trigger AI parsing for this asset. Two paths:
        - Text script (uploaded file or pasted text): synchronous — calls
          python_parser directly and returns the result in the same request.
        - Media-only (audio/video, no script yet): kicks off a background
          transcription job (dubbing/services/transcription.py) and returns
          immediately with phase="transcribing"; the client polls
          parse-status for live per-clip progress, matching the old app's
          SSE experience but pull- instead of push-based (see plan doc's
          streaming/async UX decision).
        """
        asset = self.get_object()
        provider = request.data.get("provider") or request.data.get("ai_provider") or "gemini"
        raw_text = request.data.get("raw_text") or request.data.get("pasted_text")

        if raw_text:
            # "Paste Text" flow — python_parser only accepts a file path, so
            # pasted text is materialized into a real file first.
            asset = save_pasted_text(asset, raw_text)

        if not asset.source_scripts_asset_id and asset.source_media_asset_id:
            start_transcription_job(asset)
            asset.process_data = {"phase": "transcribing", "total": 0, "clips": []}
            asset.save(update_fields=["process_data", "modified"])
            return Response({"asset": JobAssetSerializer(asset).data, "characters": []}, status=202)

        if not asset.source_scripts_asset_id:
            raise ValidationError({"file": "No script uploaded or pasted for this asset yet."})

        advance_stage(asset, "C001", status="initiated", remarks="AI parse triggered")
        try:
            file_path_to_parse = asset.source_scripts_link or asset.source_scripts_asset_id
            result = parse_script(
                file_path=file_path_to_parse,
                job_asset_id=str(asset.id),
                provider=provider,
            )
        except Exception as exc:
            asset.delivery_scripts_status = "E"
            asset.error_log = {"stage": "C001", "message": str(exc)}
            asset.save(update_fields=["delivery_scripts_status", "error_log", "modified"])
            advance_stage(asset, "C001", status="failed", remarks=str(exc))
            raise

        characters = process_parse_result(asset, result)
        return Response(
            {
                "asset": JobAssetSerializer(asset).data,
                "characters": CharacterSerializer(characters, many=True).data,
            }
        )

    @action(detail=True, methods=["post"], url_path="advance-stage")
    def advance_stage_view(self, request, pk=None):
        """
        POST {stage_code, status?, remarks?} — generic manual stage
        transition (QC gates, delivery sign-off, etc.) on top of the
        automatic ones fired by parse/casting/scheduling.
        """
        asset = self.get_object()
        flow_status = advance_stage(
            asset,
            request.data["stage_code"],
            status=request.data.get("status", "completed"),
            remarks=request.data.get("remarks"),
        )
        if flow_status is None:
            return Response({"detail": "Unknown stage_code"}, status=400)
        return Response(
            {"current_stage": asset.current_stage.stage_code if asset.current_stage else None, "approved": True}
        )

    @action(detail=True, methods=["get"])
    def progress(self, request, pk=None):
        """GET .../job_asset/{id}/progress/ — full stage timeline for this asset."""
        asset = self.get_object()
        completed_codes = set(
            asset.flow_statuses.filter(status="completed").values_list("flow__stage_code", flat=True)
        )
        stages = []
        for stage_code in asset.STAGE_ORDER_DB:
            flow = JobFlowHeader.objects.filter(stage_code=stage_code).first()
            stages.append(
                {
                    "code": stage_code,
                    "name": flow.stage_description if flow else stage_code,
                    "is_completed": stage_code in completed_codes,
                }
            )
        return Response({"perc": asset.get_progress, "stages": stages})

    @action(detail=True, methods=["get"], url_path="parse-status")
    def parse_status(self, request, pk=None):
        """
        Poll-based replacement for DubPlan's old SSE transcription-stream
        endpoint (Express/EventSource is retired; Django behind a
        statically-exported SPA needs a pollable endpoint instead — see plan
        doc's "Streaming/async UX" section).
        """
        asset = self.get_object()
        process_data = asset.process_data or {}
        phase = process_data.get("phase", "done" if process_data else "pending")
        if asset.delivery_scripts_status == "E":
            phase = "error"
        return Response(
            {
                "phase": phase,
                "progress": asset.get_progress,
                "delivery_scripts_status": asset.delivery_scripts_status,
                # Present (with a "clips" array) while phase == "transcribing" —
                # the per-clip status grid the old app's SSE stream drove.
                "total": process_data.get("total"),
                "clips": process_data.get("clips"),
            }
        )


class JobFlowStatusViewSet(SecuredCoreModelViewSet):
    serializer_class = JobFlowStatusSerializer
    filterset_fields = ["project", "job", "asset", "flow", "status"]

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return JobFlowStatus.objects.none()
        if user.is_superuser:
            return JobFlowStatus.objects.all().order_by("-created")

        # Tenant isolation
        qs = JobFlowStatus.objects.filter(entity=user.entity) if user.entity else JobFlowStatus.objects.none()

        try:
            role_code = user.role_map.role_type.code
        except AttributeError:
            role_code = None

        if role_code == "user":
            qs = qs.filter(job__project__user_assignments__user=user).distinct()

        return qs.order_by("-created")


class ProjectAssignmentViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAdminUser]
    serializer_class = ProjectAssignmentSerializer
    queryset = ProjectAssignment.objects.all()
    filterset_fields = ["user", "project"]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if not user.is_authenticated:
            return qs.none()
        if user.is_superuser:
            return qs

        qs = qs.filter(project__entity=user.entity)
        return qs

    def perform_create(self, serializer):
        # Enforce that assignments can only be made within the user's entity
        user = self.request.user
        project = serializer.validated_data.get("project")
        if project and project.entity != user.entity:
            from rest_framework.exceptions import ValidationError
            raise ValidationError("You can only assign projects belonging to your own entity.")
        serializer.save()
