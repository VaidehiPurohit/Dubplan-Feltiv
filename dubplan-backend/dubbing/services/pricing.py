from decimal import Decimal
from dubbing.models import JobCasting

class PricingService:
    @staticmethod
    def get_negotiated_rate(casting):
        """Returns negotiated rate if set, else actor default."""
        return casting.negotiated_rate or casting.actor.cost_per_hour or Decimal('0.00')

    @staticmethod
    def calculate_studio_cost(room, duration_hours):
        """Calculates studio cost based on room rate and duration."""
        rate = room.hourly_cost or Decimal('0.00')
        return rate * Decimal(str(duration_hours))

    @staticmethod
    def calculate_actor_cost(casting, duration_hours):
        """Calculates actor cost based on negotiated rate and duration."""
        rate = PricingService.get_negotiated_rate(casting)
        return float(rate) * duration_hours

    @staticmethod
    def calculate_session_total(job, room, duration_hours, participants):
        """Calculates total session cost: (Actors + Studio) * Duration."""
        actor_costs = sum(
            PricingService.get_negotiated_rate(JobCasting.objects.get(job=job, character=p.character))
            for p in participants
        )
        
        studio_cost = PricingService.calculate_studio_cost(room, duration_hours)
        actor_total = actor_costs * Decimal(str(duration_hours))
        
        return {
            'actor_cost': float(actor_total),
            'studio_cost': float(studio_cost),
            'total_cost': float(actor_total + studio_cost)
        }
