"""
Cost rollup for a job: estimated cost derived from JobCasting rates ×
character dialogue counts, actual cost from confirmed StudioBooking spend,
plus the raw EstimationLog time-tracking rows for a per-character breakdown.
"""

from decimal import Decimal
from django.db.models import Sum, F, DecimalField
from django.db.models.functions import Coalesce

from dubbing.models import JobCasting, StudioBooking, EstimationLog, Character
from dubbing.services import PricingService


def job_cost_summary(job):
    # Check for actual scheduled recording sessions
    scheduled_sessions = job.recording_sessions.exclude(status="cancelled")
    
    per_character = []
    total_actor_cost = Decimal('0.00')
    total_studio_cost = Decimal('0.00')

    # Aggregate costs strictly from existing RecordingSessions
    for session in scheduled_sessions:
        duration_hours = (session.estimated_duration or 0) / 60.0
        
        # 1. Calculate Actor Cost
        session_actor_cost = Decimal('0.00')
        if session.actor and session.character:
            casting = JobCasting.objects.filter(job=job, character=session.character, actor=session.actor).first()
            if casting:
                session_actor_cost = Decimal(str(PricingService.calculate_actor_cost(casting, duration_hours)))
                
                per_character.append({
                    "character_id": str(session.character_id),
                    "character_name": session.character.name,
                    "actor_name": session.actor.name,
                    "dialogue_count": session.character.dialogue_count or 0,
                    "rate_per_hour": float(PricingService.get_negotiated_rate(casting)),
                })
        
        total_actor_cost += session_actor_cost
        
        # 2. Calculate Studio Cost (derived from total - actor)
        if hasattr(session, 'studio_booking') and session.studio_booking:
            session_total = Decimal(str(session.studio_booking.total_cost or 0))
            # Studio cost is the remainder of the total session cost
            total_studio_cost += (session_total - session_actor_cost)
    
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
