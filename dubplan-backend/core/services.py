"""
Shared helper for advancing a JobAsset through the dubbing pre-production
pipeline's JobFlowHeader stages (U001..P003, see dubbing/management/commands/
seed_dubbing.py for the full stage list). Every domain (script parsing,
casting, scheduling, QC) calls this the same way to append a JobFlowStatus
row and update JobAsset.current_stage — a single seam instead of each domain
reimplementing flow bookkeeping.
"""

from internal.models import JobFlowHeader
from .models import JobFlowStatus, JobAsset


def advance_stage(asset, stage_code: str, status: str = "completed", remarks: str = None, performed_by=None):
    flow = JobFlowHeader.objects.filter(stage_code=stage_code).first()
    if flow is None:
        return None

    flow_status = JobFlowStatus.objects.create(
        entity=asset.entity,
        project=asset.project,
        job=asset.job,
        flow=flow,
        asset=asset,
        status=status,
        remarks=remarks,
        performed_by=performed_by,
    )
    if status == "completed":
        asset.current_stage = flow
        asset.progress = asset.get_progress
        asset.save(update_fields=["current_stage", "progress", "modified"])
    return flow_status


def process_parse_result(asset, result: dict):
    """
    Shared by JobAssetViewSet.parse() (synchronous, text scripts) and
    dubbing/services/transcription.py's background job (media transcription)
    — writes the raw AI result to process_data, materializes Character/
    Dialogue rows, runs continuity matching, and advances C002/C003. One
    seam so both entry points can't drift.
    """
    from dubbing.services.materialize import materialize_script
    from dubbing.services.continuity import match_characters
    import logging

    logger = logging.getLogger(__name__)

    try:
        # Success path
        asset.process_data = result
        asset.delivery_scripts_status = "C"  # Successfully Completed!
        asset.error_log = None  # Clear any previous error
        asset.save(update_fields=["process_data", "delivery_scripts_status", "error_log", "modified"])

        # Advance necessary stages
        advance_stage(asset, "F001", status="completed", remarks="Script text extracted/normalized")
        advance_stage(asset, "F002", status="completed", remarks="Script format validated")
        advance_stage(asset, "C001", status="completed", remarks="AI parse completed")
        advance_stage(asset, "C002", status="completed", remarks="AI parse completed")

        characters = materialize_script(asset, result)
        matched = match_characters(asset, characters)
        if matched:
            advance_stage(
                asset, "C003", status="completed",
                remarks=f"{len(matched)}/{len(characters)} characters matched against registry",
            )
        else:
            advance_stage(
                asset, "C003", status="skipped",
                remarks="No JobEpisodeMap for this job yet — continuity matching skipped",
            )

        # Compute and store character mapping metrics for the frontend summary
        matched_existing = sum(1 for c in characters if c.master_match_method == "exact_normalized_name")
        fuzzy_matched = sum(1 for c in characters if c.master_match_method == "fuzzy_match")
        created_new = sum(1 for c in characters if c.master_match_method == "new_registry_entry")

        process_data = dict(asset.process_data or {})
        process_data["_masterRegistrySummary"] = {
            "matchedExisting": matched_existing,
            "fuzzyMatched": fuzzy_matched,
            "createdNew": created_new,
            "autoCasted": 0,
            "preferredActorUnavailable": 0,
            "warnings": []
        }
        asset.process_data = process_data
        asset.save(update_fields=["process_data", "modified"])

        return characters

    except Exception as exc:
        # Failure path
        logger.exception("[process_parse_result] Failed to process and materialize parse results.")
        asset.delivery_scripts_status = "E"
        asset.error_log = {"stage": "materialization", "message": f"Processing parsed script failed: {exc}"}
        
        # Clear out a hanging transcribing/parsing phase if any, set it to error
        if isinstance(asset.process_data, dict):
            asset.process_data["phase"] = "error"
        else:
            asset.process_data = {"phase": "error"}
            
        asset.save(update_fields=["delivery_scripts_status", "error_log", "process_data", "modified"])
        
        # Mark current conversion stages as failed
        advance_stage(asset, "C001", status="failed", remarks=f"Materialization failed: {exc}")
        advance_stage(asset, "C002", status="failed", remarks=f"Materialization failed: {exc}")
        raise
