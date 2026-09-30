"""
Cost rollup for a job: estimated cost derived from JobCasting rates ×
character dialogue counts, actual cost from confirmed StudioBooking spend,
plus the raw EstimationLog time-tracking rows for a per-character breakdown.
"""

from decimal import Decimal
from django.db.models import Sum, F, DecimalField
from django.db.models.functions import Coalesce

from dubbing.models import JobCasting, StudioBooking, EstimationLog, Character, RecordingSession
from dubbing.services import PricingService


def job_cost_summary(job):
    # Check for actual scheduled recording sessions
    all_sessions = RecordingSession.objects.filter(job=job)
    scheduled_sessions = all_sessions.exclude(status="cancelled")
    
    character_costs = {}
    total_actor_cost = Decimal('0.00')
    total_studio_cost = Decimal('0.00')

    for session in scheduled_sessions:
        costs = PricingService.calculate_session_costs(session)
        actor_cost = Decimal(str(costs['actor_cost']))
        studio_cost = Decimal(str(costs['studio_cost']))
        total_actor_cost += actor_cost
        total_studio_cost += studio_cost

        _, participant_details = PricingService.calculate_session_actor_cost(job, session, costs['duration_hours'])
        for p_detail in participant_details:
            char_id = p_detail["character_id"]
            if char_id not in character_costs:
                character_costs[char_id] = {
                    "character_id": char_id,
                    "character_name": p_detail["character_name"],
                    "actor_name": p_detail["actor_name"],
                    "dialogue_count": p_detail["dialogue_count"],
                    "rate_per_hour": p_detail["rate_per_hour"],
                    "estimated_cost": 0.0,
                }
            character_costs[char_id]["estimated_cost"] += p_detail["estimated_cost"]

    per_character = list(character_costs.values())
    total_actual_cost = total_actor_cost + total_studio_cost

    estimation_logs = EstimationLog.objects.filter(job=job)
    time_summary = estimation_logs.aggregate(
        total_estimated_minutes=Coalesce(Sum("estimated_minutes"), 0.0),
        total_actual_minutes=Coalesce(Sum("actual_minutes"), 0.0),
    )

    return {
        "job_id": str(job.id),
        "total_actual_cost": float(total_actual_cost),
        "actor_cost": float(total_actor_cost),
        "studio_cost": float(total_studio_cost),
        "total_characters_cast": len(per_character),
        "per_character": per_character,
        "time_tracking": time_summary,
    }
