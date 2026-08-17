import type { RoomAvailability, StudioBooking } from "../types/dubbing"; // Adjusted import

export function parseBookingDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function getWeekdayName(dateStr: string) {
  return parseBookingDate(dateStr).toLocaleDateString("en-US", { weekday: "short" }); // Adjusted to Match Django's 3-letter DAY_CHOICES ("Mon", "Tue" etc.)
}

export function timeToMinutes(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + (minutes || 0);
}

export function normalizeWeekday(day: string) {
  return day.trim().toLowerCase();
}

export const WEEKDAY_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function sortAvailabilityByWeekday(items: RoomAvailability[]) {
  return [...items].sort((a, b) => {
    const aIdx = WEEKDAY_ORDER.findIndex((day) => day.toLowerCase() === a.day_of_week.toLowerCase());
    const bIdx = WEEKDAY_ORDER.findIndex((day) => day.toLowerCase() === b.day_of_week.toLowerCase());
    return (aIdx === -1 ? 99 : aIdx) - (bIdx === -1 ? 99 : bIdx);
  });
}

export function dedupeAvailabilityByWeekday(items: RoomAvailability[]) {
  const byWeekday = new Map<string, RoomAvailability>();
  for (const item of items) {
    const key = normalizeWeekday(item.day_of_week);
    if (!byWeekday.has(key)) {
      byWeekday.set(key, item);
    }
  }
  return sortAvailabilityByWeekday(Array.from(byWeekday.values()));
}

export function getAvailabilityForWeekday(
  availability: RoomAvailability[],
  weekday: string,
  excludeId?: string | null,
) {
  return (
    availability.find(
      (slot) => normalizeWeekday(slot.day_of_week) === normalizeWeekday(weekday) && slot.id !== excludeId,
    ) ?? null
  );
}

export function getAvailabilityForDate(dateStr: string, availability: RoomAvailability[]) {
  const weekday = getWeekdayName(dateStr);
  return getAvailabilityForWeekday(dedupeAvailabilityByWeekday(availability), weekday);
}

export function isBookingWithinAvailability(
  bookingDate: string,
  startTime: string,
  endTime: string,
  availability: RoomAvailability[],
) {
  const daySlot = getAvailabilityForDate(bookingDate, availability);
  if (!daySlot) return false;

  const bookingStart = timeToMinutes(startTime);
  const bookingEnd = timeToMinutes(endTime);
  const availabilityStart = timeToMinutes(daySlot.start_time);
  const availabilityEnd = timeToMinutes(daySlot.end_time);

  return bookingStart >= availabilityStart && bookingEnd <= availabilityEnd;
}

export function hasBookingConflict(
  bookingDate: string,
  startTime: string,
  endTime: string,
  existingBookings: StudioBooking[],
  excludeBookingId?: string | null,
) {
  const newStart = timeToMinutes(startTime);
  const newEnd = timeToMinutes(endTime);

  return existingBookings
    .filter((booking) => booking.booking_date === bookingDate && booking.id !== excludeBookingId)
    .some((booking) => {
      const existingStart = timeToMinutes(booking.start_time);
      const existingEnd = timeToMinutes(booking.end_time);
      return newStart < existingEnd && newEnd > existingStart;
    });
}

export function validateBookingInput(
  data: { bookingDate: string; startTime: string; endTime: string },
  availability: RoomAvailability[],
  existingBookings: StudioBooking[],
  excludeBookingId?: string | null,
  isTimeModified: boolean = true
): string | null {
  if (!data.bookingDate || !data.startTime || !data.endTime) {
    return "Please complete all booking fields.";
  }

  const bookingStart = timeToMinutes(data.startTime);
  const bookingEnd = timeToMinutes(data.endTime);
  if (bookingEnd <= bookingStart) {
    return "End time must be after start time.";
  }

  if (isTimeModified) {
    // Prevent scheduling in the past only if time/date was actually modified
    const now = new Date();
    const todayStr = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
    if (data.bookingDate < todayStr) {
      return "Cannot schedule a session in the past.";
    }
    if (data.bookingDate === todayStr) {
      const minutesNow = now.getHours() * 60 + now.getMinutes();
      if (bookingStart <= minutesNow) {
        return "Cannot schedule a session for a past time today.";
      }
    }
  }

  const weekday = getWeekdayName(data.bookingDate);
  const canonicalAvailability = dedupeAvailabilityByWeekday(availability);
  const daySlot = getAvailabilityForWeekday(canonicalAvailability, weekday);

  if (!daySlot) {
    return `This room is not available on ${weekday}s.`;
  }

  if (!isBookingWithinAvailability(data.bookingDate, data.startTime, data.endTime, availability)) {
    return `This room is only available between ${daySlot.start_time.substring(0,5)} and ${daySlot.end_time.substring(0,5)} on ${weekday}s.`;
  }

  if (hasBookingConflict(data.bookingDate, data.startTime, data.endTime, existingBookings, excludeBookingId)) {
    return "Booking conflict detected. The room is already booked during this period.";
  }

  return null;
}
