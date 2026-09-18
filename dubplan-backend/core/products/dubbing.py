"""
Orchestration endpoint for the "DB" (Dubbing) product group.

Mirrors Panther's core/products/*.py pattern (one dedicated view module per
product, registered on the shared router) — replaces DubPlan's old monolithic
`POST /api/projects` with a single call that creates the full
Series/Season/Episode -> ProjectHeader/JobHeader/JobDetail/JobAsset ->
JobEpisodeMap chain.
"""

from django.db import transaction
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response

from internal.models import ProductGroup, ProductMaster
from core.models import ProjectHeader, JobHeader, JobDetail, JobAsset
from core.serializers import JobAssetSerializer
from core.permissions import HasProjectPermission
from dubbing.models import Series, Season, Episode, SeriesDubLanguage, JobEpisodeMap
from dubbing.serializers import JobEpisodeMapSerializer


class DubbingProjectView(viewsets.ViewSet):
    permission_classes = [HasProjectPermission]
    """
    POST /api/v1/core/dubbing_project/
    {
      "series_id": "<hashid>" | null,
      "series_name": "Ramayan Dubbing",           # required if series_id absent
      "season_number": 1,                          # optional
      "episode_number": 1,
      "episode_title": "S1E1",
      "source_language_id": "<hashid>",
      "target_language_id": "<hashid>",
      "product_code": "DB-PP"                       # optional, defaults to DB-PP
    }
    """

    @transaction.atomic
    def create(self, request):
        data = request.data
        user = request.user
        product_group = ProductGroup.objects.get(code="DB")
        product = ProductMaster.objects.get(
            productmaster_code=data.get("product_code", "DB-PP"), product_group=product_group
        )

        series_id = data.get("series_id")
        if series_id:
            series = Series.objects.get(pk=series_id)
        else:
            series = Series.objects.create(
                name=data["series_name"],
                source_language_id=data.get("source_language_id"),
                entity=user.entity,
            )

        season = None
        if data.get("season_number"):
            season, _ = Season.objects.get_or_create(
                series=series, season_number=data["season_number"]
            )

        episode, _ = Episode.objects.get_or_create(
            series=series,
            season=season,
            episode_number=data["episode_number"],
            defaults={"title": data.get("episode_title")},
        )

        dub_language, _ = SeriesDubLanguage.objects.get_or_create(
            series=series, language_id=data["target_language_id"]
        )

        project, _ = ProjectHeader.objects.get_or_create(
            code=f"{series.id}-{dub_language.language_id}",
            defaults={
                "name": f"{series.name} ({dub_language.language})",
                "product_group": product_group,
                "product": product,
                "entity": user.entity,
            },
        )

        # Trigger project creation in Feltiv if integration is active
        from django.conf import settings
        # [Pilot bypass] Simply bypass Feltiv project creation for this pilot
        if False and getattr(settings, "FELTIV_TRANSCRIPTION_ENABLED", False):
            if not project.process_data:
                project.process_data = {}
            if "feltiv_project_id" not in project.process_data:
                import logging
                logger = logging.getLogger(__name__)
                create_project_in_feltiv = None
                try:
                    from dubbing.services.feltiv_client import create_project_in_feltiv
                except (ImportError, AttributeError):
                    logger.warning("Feltiv integration unavailable. Continuing with local DubPlan project creation.")
                    print("Feltiv integration unavailable. Continuing with local DubPlan project creation.", flush=True)

                if create_project_in_feltiv is not None:
                    try:
                        print("Creating Feltiv project", flush=True)
                        print("product_group = TS", flush=True)
                        print("product_code = Transcription - Video", flush=True)
                        feltiv_proj = create_project_in_feltiv(
                            project_name=project.name,
                            code=project.code,
                            product_group_code="TS",
                            product_code="Transcription - Video",
                            entity_hashid=str(project.entity_id) if project.entity_id else None
                        )
                        feltiv_proj_id = feltiv_proj.get("id") or feltiv_proj.get("project_id")
                        
                        # [DEBUG LOG] Print exactly as requested
                        print("\n========== FELTIV PROJECT CREATED ==========")
                        print("Project ID       :", feltiv_proj_id)
                        print("Product ID       :", feltiv_proj.get("product_master") or (project.product.id if project.product else None))
                        print("Product Group ID :", feltiv_proj.get("product_group") or (project.product_group.id if project.product_group else None))
                        print("============================================\n", flush=True)

                        if feltiv_proj_id:
                            project.process_data["feltiv_project_id"] = feltiv_proj_id
                            project.save(update_fields=["process_data"])
                            # [TEMPORARY LOG]
                            logger.info("[TEMPORARY LOG] Written into process_data['feltiv_project_id']: %s", feltiv_proj_id)
                            print(f"[TEMPORARY LOG] Written into process_data['feltiv_project_id']: {feltiv_proj_id}", flush=True)
                    except Exception as exc:
                        logger.warning("[Feltiv Project] Failed to create project in Feltiv: %s. Proceeding locally.", exc)
                        print(f"[Feltiv Project] Failed to create project in Feltiv: {exc}. Proceeding locally.", flush=True)

        series.project = series.project or project
        series.save(update_fields=["project"])

        job = JobHeader.objects.create(
            project=project,
            name=f"{series.name} - {episode} - {dub_language.language}",
            code=f"{episode.id}-{dub_language.id}",
            product=product,
            job_status=0,
            entity=user.entity,
        )
        JobDetail.objects.create(
            project=project,
            job=job,
            title=job.name,
            source_language_id=data.get("source_language_id"),
            target_language_id=data["target_language_id"],
            entity=user.entity,
        )
        asset = JobAsset.objects.create(
            project=project,
            job=job,
            source_language_id=data.get("source_language_id"),
            target_language_id=data.get("target_language_id") or data.get("target_language"),
            source_scripts_status="NU",
            delivery_scripts_status="P",
            entity=user.entity,
        )
        job_episode_map = JobEpisodeMap.objects.create(
            job=job, episode=episode, dub_language=dub_language
        )

        return Response(
            {
                "job_episode_map": JobEpisodeMapSerializer(job_episode_map).data,
                "job_asset": JobAssetSerializer(asset).data,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["get"])
    def dashboard(self, request, pk=None):
        """Replaces GET /api/projects/:id/dashboard. pk = JobEpisodeMap id."""
        job_episode_map = JobEpisodeMap.objects.select_related("job", "episode", "dub_language").get(pk=pk)
        
        # Access control
        user = request.user
        if not user.is_superuser:
            try:
                role_code = user.role_map.role_type.code
            except AttributeError:
                role_code = None

            if role_code == "user":
                from core.models import ProjectAssignment
                if not ProjectAssignment.objects.filter(user=user, project=job_episode_map.job.project).exists():
                    from rest_framework.exceptions import PermissionDenied
                    raise PermissionDenied("You are not assigned to this project.")
            elif not user.entity or job_episode_map.job.project.entity != user.entity:
                from rest_framework.exceptions import PermissionDenied
                raise PermissionDenied("Tenant isolation mismatch.")

        job = job_episode_map.job
        assets = JobAsset.objects.filter(job=job)
        return Response(
            {
                "job_episode_map": JobEpisodeMapSerializer(job_episode_map).data,
                "assets": JobAssetSerializer(assets, many=True).data,
                "casting_initialized": job_episode_map.casting_initialized,
            }
        )

    @action(detail=True, methods=["get"], url_path="sibling-projects")
    def sibling_projects(self, request, pk=None):
        """Replaces GET /api/projects/:id/sibling-projects — other dub
        languages for the same episode."""
        job_episode_map = JobEpisodeMap.objects.get(pk=pk)
        
        # Access control
        user = request.user
        if not user.is_superuser:
            try:
                role_code = user.role_map.role_type.code
            except AttributeError:
                role_code = None

            if role_code == "user":
                from core.models import ProjectAssignment
                if not ProjectAssignment.objects.filter(user=user, project=job_episode_map.job.project).exists():
                    from rest_framework.exceptions import PermissionDenied
                    raise PermissionDenied("You are not assigned to this project.")
            elif not user.entity or job_episode_map.job.project.entity != user.entity:
                from rest_framework.exceptions import PermissionDenied
                raise PermissionDenied("Tenant isolation mismatch.")

        siblings = JobEpisodeMap.objects.filter(
            episode=job_episode_map.episode
        ).exclude(pk=job_episode_map.pk)
        return Response(JobEpisodeMapSerializer(siblings, many=True).data)
