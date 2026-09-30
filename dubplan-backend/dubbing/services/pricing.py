from decimal import Decimal
from dubbing.models import JobCasting

class PricingService:
    @staticmethod
    def get_negotiated_rate(casting):
        """Returns negotiated rate if set, else actor default."""
        rate = casting.negotiated_rate or (casting.actor.cost_per_hour if casting.actor else Decimal('0.00'))
        return rate or Decimal('0.00')

    @staticmethod
    def calculate_studio_cost(room, duration_hours):
        """Calculates studio cost based on room rate and duration (inheriting parent studio hourly rate)."""
        if not room:
            return Decimal('0.00')
        rate = room.effective_hourly_cost if hasattr(room, 'effective_hourly_cost') else (room.studio.hourly_rate if (room.studio and room.studio.hourly_rate is not None) else (room.hourly_cost or Decimal('0.00')))
        return Decimal(str(rate)) * Decimal(str(duration_hours))

    @staticmethod
    def calculate_actor_cost(casting, duration_hours):
        """Calculates actor cost based on negotiated rate and duration."""
        rate = PricingService.get_negotiated_rate(casting)
        return float(rate) * duration_hours

    @staticmethod
    def calculate_session_actor_cost(job, session, duration_hours):
        """Calculates total actor cost for a session across all its participants (primary + ensemble)."""
        total_actor_cost = Decimal('0.00')
        participant_details = []

        casting_ids = []
        if session.notes and session.notes.startswith('Ensemble Castings:'):
            first_line = session.notes.split('\n')[0]
            casting_ids = [x.strip() for x in first_line.replace('Ensemble Castings:', '').split(',') if x.strip()]

        castings = []
        if casting_ids:
            for jc_id in casting_ids:
                casting = JobCasting.objects.filter(id=jc_id).first()
                if casting:
                    castings.append(casting)
        else:
            participants = session.participants.all()
            if participants.exists():
                for p in participants:
                    casting = JobCasting.objects.filter(job=job, character=p.character, actor=p.actor).first() if (p.character and p.actor) else None
                    if casting:
                        castings.append(casting)
                    elif p.actor:
                        rate = p.actor.cost_per_hour or Decimal('0.00')
                        cost = float(rate) * duration_hours
                        total_actor_cost += Decimal(str(cost))
                        participant_details.append({
                            "character_id": str(p.character_id) if p.character else "",
                            "character_name": p.character.name if p.character else "Unassigned",
                            "actor_name": p.actor.name,
                            "dialogue_count": p.character.dialogue_count or 0 if p.character else 0,
                            "rate_per_hour": float(rate),
                            "estimated_cost": float(cost),
                        })
            elif session.actor:
                casting = JobCasting.objects.filter(job=job, character=session.character, actor=session.actor).first() if (session.character and session.actor) else None
                if casting:
                    castings.append(casting)
                else:
                    rate = session.actor.cost_per_hour or Decimal('0.00')
                    cost = float(rate) * duration_hours
                    total_actor_cost += Decimal(str(cost))
                    participant_details.append({
                        "character_id": str(session.character_id) if session.character else "",
                        "character_name": session.character.name if session.character else "Unassigned",
                        "actor_name": session.actor.name,
                        "dialogue_count": session.character.dialogue_count or 0 if session.character else 0,
                        "rate_per_hour": float(rate),
                        "estimated_cost": float(cost),
                    })

        for casting in castings:
            cost = Decimal(str(PricingService.calculate_actor_cost(casting, duration_hours)))
            total_actor_cost += cost
            participant_details.append({
                "character_id": str(casting.character_id),
                "character_name": casting.character.name,
                "actor_name": casting.actor.name,
                "dialogue_count": casting.character.dialogue_count or 0,
                "rate_per_hour": float(PricingService.get_negotiated_rate(casting)),
                "estimated_cost": float(cost),
            })

        print(f"[PricingService.calculate_session_actor_cost] Session ID={getattr(session, 'id', 'preview')}, Duration={duration_hours}h, Total Actor Cost={total_actor_cost}, Details={participant_details}")
        return total_actor_cost, participant_details

    @staticmethod
    def calculate_session_costs(session):
        """
        Single authoritative calculation path for a recording session across the entire app.
        Returns {'actor_cost': float, 'studio_cost': float, 'total_cost': float, 'duration_hours': float, 'actor_rates': list[float]}
        """
        duration_hours = (session.estimated_duration or 0) / 60.0
        job = session.job
        actor_cost, details = PricingService.calculate_session_actor_cost(job, session, duration_hours)
        
        actor_rates = [d['rate_per_hour'] for d in details]
        
        room = None
        if hasattr(session, 'studio_booking') and session.studio_booking and session.studio_booking.room:
            room = session.studio_booking.room
        elif session.studio and session.studio.rooms.exists():
            room = session.studio.rooms.first()
            
        studio_cost = PricingService.calculate_studio_cost(room, duration_hours) if room else Decimal('0.00')
        total_cost = actor_cost + studio_cost
        
        return {
            'actor_cost': float(actor_cost),
            'studio_cost': float(studio_cost),
            'total_cost': float(total_cost),
            'duration_hours': float(duration_hours),
            'actor_rates': actor_rates,
        }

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
