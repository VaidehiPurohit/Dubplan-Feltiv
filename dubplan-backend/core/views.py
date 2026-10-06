from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.permissions import AllowAny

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
from dubbing.services.cloud_providers import get_cloud_provider
from dubbing.serializers import CharacterSerializer
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework.exceptions import ValidationError
import tempfile
import os
import uuid
import logging
from django.core.files.storage import default_storage
from django.core.files.base import ContentFile
from django.conf import settings
from .permissions import HasProjectPermission

logger = logging.getLogger(__name__)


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
        import logging
        logger = logging.getLogger(__name__)
        logger.info("[UPLOAD] Request received. file_type=%s, asset_id=%s", request.data.get("file_type"), pk)
        print(f"[UPLOAD] Request received. file_type={request.data.get('file_type')}, asset_id={pk}", flush=True)

        asset = self.get_object()
        file_type = request.data.get("file_type", "script")
        if file_type not in ("script", "media"):
            raise ValidationError({"file_type": "Must be 'script' or 'media'."})
        uploaded_file = request.FILES.get("file")
        if uploaded_file is None:
            raise ValidationError({"file": "No file provided."})

        # Detect if it's a script format to force file_type to "script" for direct testing
        import os
        ext = os.path.splitext(uploaded_file.name)[1].lower()
        is_direct_script = ext in {".txt", ".pdf", ".srt", ".vtt", ".docx", ".doc", ".rtf", ".xlsx", ".csv"}
        if is_direct_script:
            file_type = "script"

        try:
            asset = save_upload(asset, uploaded_file, file_type)
        except DjangoValidationError as exc:
            raise ValidationError({"file": exc.messages})

        advance_stage(asset, "U001" if file_type == "script" else "U002", status="completed")

        return Response(JobAssetSerializer(asset).data, status=201)

    @action(detail=True, methods=["post"], url_path="register-asset")
    def register_asset(self, request, pk=None):
        """
        POST JSON: {file_type: "script"|"media", source: "gdrive"|"onedrive"|"s3"|"azure_blob"|"url", metadata: {...}}
        Saves the cloud asset metadata to the matching JobAsset fields.
        """
        asset = self.get_object()
        file_type = request.data.get("file_type", "script")
        source = request.data.get("source")
        metadata = request.data.get("metadata", {})

        if file_type not in ("script", "media"):
            raise ValidationError({"file_type": "Must be 'script' or 'media'."})

        # Process metadata based on source
        file_name = "Cloud Asset"
        file_link = ""

        if source == "gdrive":
            file_name = metadata.get("name", "gdrive_file")
            file_link = f"https://drive.google.com/open?id={metadata.get('fileId')}"
        elif source == "onedrive":
            file_name = metadata.get("name", "onedrive_file")
            file_link = f"https://onedrive.live.com/view.aspx?id={metadata.get('itemId')}"
        elif source == "s3":
            bucket = metadata.get("bucket", "")
            key = metadata.get("key", "")
            region = metadata.get("region", "")
            file_name = key.split("/")[-1] if key else "s3_file"
            file_link = f"https://{bucket}.s3.{region}.amazonaws.com/{key}"
        elif source == "azure_blob":
            account = metadata.get("storageAccount", "")
            container = metadata.get("container", "")
            path = metadata.get("blobPath", "")
            file_name = path.split("/")[-1] if path else "azure_blob"
            file_link = f"https://{account}.blob.core.windows.net/{container}/{path}"
        elif source == "url":
            file_link = metadata.get("url", "")
            file_name = file_link.split("/")[-1] or "public_url"
            if "youtube.com" in file_link or "youtu.be" in file_link:
                file_name = "YouTube Video Reference"

        # Update fields on the asset
        if file_type == "script":
            asset.source_scripts_file = file_name
            asset.source_scripts_link = file_link
            asset.source_scripts_asset_id = f"cloud://{source}/{file_name}"
            asset.source_scripts_status = "U"
        else:
            asset.source_media_file = file_name
            asset.source_media_link = file_link
            asset.source_media_asset_id = f"cloud://{source}/{file_name}"

        # Save extra meta inside azure_data or process_data
        if not asset.azure_data:
            asset.azure_data = {}
        asset.azure_data[f"cloud_source_{file_type}"] = {
            "source": source,
            "metadata": metadata
        }

        asset.save()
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
        print("[Django core/views.py] parse() entered! JobAsset pk:", pk)
        asset = self.get_object()
        provider = request.data.get("provider") or request.data.get("ai_provider") or "gemini"
        raw_text = request.data.get("raw_text") or request.data.get("pasted_text")
        print("request script_type:", request.data.get("script_type"))
        script_type = request.data.get("script_type")

        if raw_text:
            # "Paste Text" flow — python_parser only accepts a file path, so
            # pasted text is materialized into a real file first.
            asset = save_pasted_text(asset, raw_text)

        # 1. Reset state machine (clear previous error_log, set status to Processing, and initialize process_data)
        asset.error_log = None
        asset.delivery_scripts_status = "IN"  # "IN" for In Progress/Initiated
        asset.process_data = {"phase": "parsing"}
        if script_type in ["source", "dub"]:
            asset.script_type = script_type
        asset.save(update_fields=["error_log", "delivery_scripts_status", "process_data", "script_type", "modified"])
        print("saved asset.script_type:", asset.script_type)

        # [Pilot bypass] Simply bypass Feltiv transcription/STT branch during parse so there are no conflicts
        if False and not asset.source_scripts_asset_id and asset.source_media_asset_id:
            asset.process_data = {"phase": "transcribing", "total": 0, "clips": []}
            asset.save(update_fields=["process_data", "modified"])
            start_transcription_job(asset)
            print("[Django core/views.py] Started background transcription job. Returning 202 status.")
            return Response({"asset": JobAssetSerializer(asset).data, "characters": []}, status=202)

        if not asset.source_scripts_asset_id:
            raise ValidationError({"file": "No script uploaded or pasted for this asset yet."})

        advance_stage(asset, "C001", status="initiated", remarks="AI parse triggered")
        cloud_provider = None
        try:
            # Resolve script path
            script_asset_id = asset.source_scripts_asset_id
            file_path_to_parse = None

            # Check if it's a cloud asset (starts with cloud://)
            if script_asset_id and script_asset_id.startswith("cloud://"):
                logger.info("[Parse View] Handling cloud-based script file: %s", script_asset_id)
                cloud_data = asset.azure_data.get("cloud_source_script", {})
                source = cloud_data.get("source")
                metadata = cloud_data.get("metadata", {})
                
                cloud_provider = get_cloud_provider(source, metadata)
                # Download to a temporary directory
                target_dir = tempfile.mkdtemp()
                local_path = cloud_provider.download(target_dir)
                logger.info("[Parse View] Cloud script downloaded locally to: %s. Uploading to default storage.", local_path)
                
                # Upload to default_storage so that the remote parser can download it via HTTP/HTTPS URL
                file_name = os.path.basename(local_path)
                entity_code = asset.entity.code.lower() if (asset.entity and asset.entity.code) else "default"
                stored_name = f"{uuid.uuid4().hex}_{file_name}"
                relative_path = f"uploads/{entity_code}/scripts/{stored_name}"
                
                with open(local_path, "rb") as f:
                    actual_path = default_storage.save(relative_path, ContentFile(f.read()))
                
                # Resolve full URL
                raw_url = default_storage.url(actual_path)
                if raw_url.startswith("http://") or raw_url.startswith("https://"):
                    full_url = raw_url
                else:
                    full_url = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/{raw_url.lstrip('/')}"
                
                # Update the asset fields so it behaves like a normal uploaded script
                asset.source_scripts_file = file_name
                asset.source_scripts_link = full_url
                asset.source_scripts_asset_id = actual_path
                asset.save(update_fields=["source_scripts_file", "source_scripts_link", "source_scripts_asset_id", "modified"])
                
                file_path_to_parse = full_url
                logger.info("[Parse View] Cloud script uploaded and resolved to: %s", file_path_to_parse)
            else:
                # Resolve local file path (supports both FileSystemStorage and AzureStorage via URL fallback)
                if script_asset_id:
                    if os.path.isabs(script_asset_id):
                        file_path_to_parse = script_asset_id
                    else:
                        try:
                            file_path_to_parse = default_storage.path(script_asset_id)
                        except (NotImplementedError, AttributeError):
                            if asset.source_scripts_link and (asset.source_scripts_link.startswith("http://") or asset.source_scripts_link.startswith("https://")):
                                file_path_to_parse = asset.source_scripts_link
                            else:
                                raw_url = default_storage.url(script_asset_id)
                                if raw_url.startswith("http://") or raw_url.startswith("https://"):
                                    file_path_to_parse = raw_url
                                else:
                                    file_path_to_parse = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/{raw_url.lstrip('/')}"
                            logger.info("[Parse View] Azure storage blob resolved to public URL: %s", file_path_to_parse)
                        except Exception:
                            file_path_to_parse = os.path.join(settings.MEDIA_ROOT, script_asset_id.lstrip("/"))
                elif asset.source_scripts_link and (asset.source_scripts_link.startswith("http://") or asset.source_scripts_link.startswith("https://")):
                    file_path_to_parse = asset.source_scripts_link
                else:
                    file_path_to_parse = asset.source_scripts_link

            logger.info("[Parse View] Script URL to parse: %s", file_path_to_parse)

            # Resolve video path
            video_url_to_parse = None
            if asset.source_media_asset_id:
                if asset.source_media_asset_id.startswith("http://") or asset.source_media_asset_id.startswith("https://"):
                    video_url_to_parse = asset.source_media_asset_id
                else:
                    try:
                        # Try resolving to local absolute path to avoid HTTP deadlock in local dev
                        video_url_to_parse = default_storage.path(asset.source_media_asset_id)
                    except (NotImplementedError, AttributeError):
                        raw_url = default_storage.url(asset.source_media_asset_id)
                        if raw_url.startswith("http://") or raw_url.startswith("https://"):
                            video_url_to_parse = raw_url
                        else:
                            video_url_to_parse = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/{raw_url.lstrip('/')}"
            else:
                video_url_to_parse = asset.source_media_link

            logger.info("[Parse View] Video URL to parse: %s", video_url_to_parse)

            try:
                print("[Django core/views.py] parser_client called with file_path:", file_path_to_parse, "video_path:", video_url_to_parse)
                result = parse_script(
                    file_path=file_path_to_parse,
                    job_asset_id=str(asset.id),
                    provider=provider,
                    video_path=video_url_to_parse,
                    target_language=request.data.get("target_language"),
                    script_type=request.data.get("script_type") or asset.script_type,
                )
                print("[Django core/views.py] parser returned result! Keys:", list(result.keys()) if result else None)
            except Exception as context_exc:
                print("[Django core/views.py] parser_client with video failed. Error:", context_exc, "Retrying with video_path=None...")
                logger.warning("[Parse View] Video-based parse failed: %s. Falling back to text-only script parse.", context_exc)
                result = parse_script(
                    file_path=file_path_to_parse,
                    job_asset_id=str(asset.id),
                    provider=provider,
                    video_path=None,
                    target_language=request.data.get("target_language"),
                    script_type=request.data.get("script_type") or asset.script_type,
                )
                print("[Django core/views.py] parser returned text-only result! Keys:", list(result.keys()) if result else None)

            print("[Django core/views.py] calling process_parse_result to materialize database rows...")
            characters = process_parse_result(asset, result)
            print("[Django core/views.py] materialize finished! Total characters materialized:", len(characters))

            # Automatically trigger AI-powered character profiling from video if media is available
            if asset.source_media_asset_id or asset.source_media_link:
                try:
                    from django.db import transaction
                    from dubbing.services.video_profiling import start_profiling_job
                    print("[Django core/views.py] Registering background AI video profiling on transaction commit...", flush=True)
                    transaction.on_commit(lambda: start_profiling_job(asset))
                except Exception as profiling_exc:
                    logger.error("[Django core/views.py] Failed to start background video profiling: %s", profiling_exc)
                    print("[Django core/views.py] Failed to start background video profiling:", profiling_exc, flush=True)
        except Exception as exc:
            print("[Django core/views.py] parser_client completely failed! Error:", exc)
            asset.delivery_scripts_status = "E"
            asset.error_log = {"stage": "C001", "message": str(exc)}
            asset.save(update_fields=["delivery_scripts_status", "error_log", "modified"])
            advance_stage(asset, "C001", status="failed", remarks=str(exc))
            raise
        finally:
            if cloud_provider:
                cloud_provider.cleanup()

        print("[Django core/views.py] response returned successfully.")
        return Response(
            {
                "asset": JobAssetSerializer(asset).data,
                "characters": CharacterSerializer(characters, many=True).data,
            }
        )

    @action(detail=True, methods=["post"], url_path="profile-characters")
    def profile_characters(self, request, pk=None):
        """
        POST /api/v1/core/job_asset/{id}/profile-characters/
        Manually triggers or retries video-based AI character profiling.
        """
        asset = self.get_object()
        if not asset.source_media_asset_id and not asset.source_media_link:
            raise ValidationError({"detail": "No reference video uploaded or registered for this asset yet."})
            
        from dubbing.services.video_profiling import start_profiling_job
        print(f"[Django core/views.py] Manually triggering profiling for Asset ID: {asset.id}", flush=True)
        start_profiling_job(asset)
        
        return Response({"detail": "AI Video Character profiling successfully started in background."}, status=202)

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
                "batch_id": process_data.get("batch_id"),
                "feltiv_response": process_data.get("feltiv_response"),
            }
        )


class JobFlowStatusViewSet(SecuredCoreModelViewSet):
    serializer_class = JobFlowStatusSerializer
    filterset_fields = ["project", "job", "asset", "flow", "status"]

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return JobFlowStatus.objects.none()

        # Tenant isolation
        qs = JobFlowStatus.objects.filter(entity=user.entity).select_related("flow") if user.entity else JobFlowStatus.objects.none()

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


class MockAssetRegisterView(APIView):
    permission_classes = [AllowAny]

    def post(self, request, *args, **kwargs):
        source = request.data.get("source")
        metadata = request.data.get("metadata", {})
        print(f"[MOCK ASSET REGISTER] Source: {source}, Metadata: {metadata}")
        return Response(
            {
                "success": True,
                "message": "Asset registered successfully (mocked)",
                "source": source,
                "metadata": metadata,
            },
            status=201,
        )
