"""
Cost rollup for a job: estimated cost derived from JobCasting rates ×
character dialogue counts, actual cost from confirmed StudioBooking spend,
plus the raw EstimationLog time-tracking rows for a per-character breakdown.
"""

from django.db.models import Sum, F, DecimalField
from django.db.models.functions import Coalesce

from dubbing.models import JobCasting, StudioBooking, EstimationLog, Character


def job_cost_summary(job):
    castings = JobCasting.objects.filter(job=job).select_related("character", "actor")
    per_character = []
    total_estimated_cost = 0
    for casting in castings:
        dialogue_count = casting.character.dialogue_count or 0
        rate = float(casting.project_rate or 0)
        
        # Real-world dubbing billing formula:
        # Each dialogue is estimated at 0.1 minutes (6 seconds) of session time.
        # Estimated Hours = (dialogue_count * 0.1) / 60.0
        # Estimated Cost = hourly_rate * Estimated Hours
        estimated = (dialogue_count * 0.1 / 60.0) * rate
        
        # Persist on the Character model so individual grids and barcharts sync up
        character = casting.character
        character.estimated_cost = estimated
        character.save(update_fields=["estimated_cost", "modified"])
        
        total_estimated_cost += estimated
        per_character.append(
            {
                "character_id": str(casting.character_id),
                "character_name": casting.character.name,
                "actor_name": casting.actor.name,
                "dialogue_count": dialogue_count,
                "rate_per_line": rate,
                "rate_per_hour": rate,
                "estimated_cost": estimated,
            }
        )

    actual_cost = (
        StudioBooking.objects.filter(job=job)
        .exclude(booking_status="cancelled")
        .aggregate(total=Coalesce(Sum("total_cost"), 0, output_field=DecimalField()))["total"]
    )

    estimation_logs = EstimationLog.objects.filter(job=job)
    time_summary = estimation_logs.aggregate(
        total_estimated_minutes=Coalesce(Sum("estimated_minutes"), 0.0),
        total_actual_minutes=Coalesce(Sum("actual_minutes"), 0.0),
    )

    return {
        "job_id": str(job.id),
        "total_estimated_cost": total_estimated_cost,
        "total_actual_cost": float(actual_cost),
        "total_characters_cast": len(per_character),
        "per_character": per_character,
        "time_tracking": time_summary,
    }
