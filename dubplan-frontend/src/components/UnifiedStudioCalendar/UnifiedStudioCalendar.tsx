import { useState, useMemo, useRef, useEffect } from "react";
import { format, parse, startOfDay, addMinutes, isSameDay, differenceInMinutes, addDays, startOfWeek } from "date-fns";
import { LeftOutlined, RightOutlined, CalendarOutlined, ClockCircleOutlined } from "@ant-design/icons";
import { Button, Badge, Select, Popover, DatePicker } from "antd";
import dayjs from "dayjs";
import { PIXELS_PER_MINUTE, calculateBookingStyle, getBookingDisplay, type CalendarBooking, getStudioLocalTime, getStudioLocalDateStr, getTimeZoneAbbreviation } from "../../utils/calendarUtils";

interface Props {
  bookings: CalendarBooking[];
  onSlotClick: (studioId: string, roomId: string, date: Date) => void;
  onBookingClick: (booking: CalendarBooking) => void;
  studios: Array<{ id: string, name: string, rooms: Array<{ id: string, name: string, type: string | null, bookings: CalendarBooking[] }> }>;
  defaultStudioName?: string;
}

const UnifiedStudioCalendar = ({ bookings, onSlotClick, onBookingClick, studios, defaultStudioName }: Props) => {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [viewMode, setViewMode] = useState<"day" | "week">("day");
  const [selectedStudioName, setSelectedStudioName] = useState("all");
  const [selectedRoomType, setSelectedRoomType] = useState("all");
  const scrollRef = useRef<HTMLDivElement>(null);

  const [now, setNow] = useState(new Date());

  useEffect(() => {
    let timeoutId: NodeJS.Timeout;
    let intervalId: NodeJS.Timeout;

    const syncTimer = () => {
      const msUntilNextMinute = 60000 - (new Date().getTime() % 60000);
      timeoutId = setTimeout(() => {
        setNow(new Date());
        intervalId = setInterval(() => setNow(new Date()), 60000);
      }, msUntilNextMinute);
    };

    syncTimer();

    return () => {
      clearTimeout(timeoutId);
      clearInterval(intervalId);
    };
  }, []);

  const activeTimeZone = useMemo(() => {
    if (selectedStudioName === "all") return "Asia/Kolkata";
    const s = studios.find(st => st.name === selectedStudioName);
    return (s as any)?.timeZone || "Asia/Kolkata";
  }, [studios, selectedStudioName]);

  const minutesSinceMidnight = useMemo(() => {
    const localTime = getStudioLocalTime(now, activeTimeZone);
    return localTime.hours * 60 + localTime.minutes;
  }, [now, activeTimeZone]);

  const timeIndicatorStyle = useMemo(() => {
    return {
      top: `${minutesSinceMidnight * PIXELS_PER_MINUTE}px`,
    };
  }, [minutesSinceMidnight]);

  const startOfCurrentWeek = useMemo(() => {
    return startOfWeek(currentDate, { weekStartsOn: 1 });
  }, [currentDate]);

  const weekDays = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => addDays(startOfCurrentWeek, i));
  }, [startOfCurrentWeek]);

  const isNowInVisibleRange = useMemo(() => {
    const localDateStr = getStudioLocalDateStr(now, activeTimeZone);
    if (viewMode === "week") {
      const startStr = format(startOfCurrentWeek, "yyyy-MM-dd");
      const endStr = format(addDays(startOfCurrentWeek, 7), "yyyy-MM-dd");
      return localDateStr >= startStr && localDateStr < endStr;
    }
    return format(currentDate, "yyyy-MM-dd") === localDateStr;
  }, [viewMode, startOfCurrentWeek, currentDate, now, activeTimeZone]);

  const dateLabel = useMemo(() => {
    if (viewMode === "week") {
      const start = startOfCurrentWeek;
      const end = addDays(start, 6);
      if (start.getFullYear() !== end.getFullYear()) {
        return `${format(start, "MMM d, yyyy")} - ${format(end, "MMM d, yyyy")}`;
      }
      return `${format(start, "MMM d")} - ${format(end, "MMM d, yyyy")}`;
    }
    return format(currentDate, "MMMM d, yyyy");
  }, [currentDate, viewMode, startOfCurrentWeek]);

  useEffect(() => {
    if (defaultStudioName) {
      setSelectedStudioName(defaultStudioName);
    } else {
      setSelectedStudioName("all");
    }
  }, [defaultStudioName]);

  useEffect(() => {
    if (isSameDay(currentDate, new Date()) && scrollRef.current) {
      const n = new Date();
      scrollRef.current.scrollTop = Math.max(0, (n.getHours() * 60 + n.getMinutes()) * PIXELS_PER_MINUTE - 200);
    }
  }, [currentDate]);

  const roomTypes = useMemo(() => {
    const types = new Set<string>();
    studios.forEach(s => s.rooms.forEach(r => {
      if (r.type) types.add(r.type);
    }));
    return Array.from(types);
  }, [studios]);

  const filteredStudios = useMemo(() => {
    return studios
      .map((s) => ({
        ...s,
        rooms: s.rooms.filter((r) => {
            return selectedRoomType === "all" || r.type === selectedRoomType;
        })
      }))
      .filter((s) => selectedStudioName === "all" || s.name === selectedStudioName)
      .filter(s => s.rooms.length > 0);
  }, [studios, selectedStudioName, selectedRoomType]);

  const timeline = Array.from({ length: 48 }, (_, i) => i * 30);
  const isSingle = filteredStudios.length === 1;

  const filteredRoomIds = useMemo(() => {
    const ids = new Set<string>();
    filteredStudios.forEach(s => s.rooms.forEach(r => ids.add(r.id)));
    return ids;
  }, [filteredStudios]);

  const currentWeekBookings = useMemo(() => {
    const start = startOfCurrentWeek;
    const end = addDays(start, 7);
    return bookings.filter(b => {
      if (!filteredRoomIds.has(b.roomId)) return false;
      const bDate = parse(b.bookingDate, "yyyy-MM-dd", new Date());
      return bDate >= start && bDate < end;
    });
  }, [bookings, startOfCurrentWeek, filteredRoomIds]);

  const activeBookingsCount = useMemo(() => {
    const parseTimeToMinutes = (timeStr: string) => {
      const [hours, minutes] = timeStr.split(":").map(Number);
      return hours * 60 + (minutes || 0);
    };

    return bookings.filter(b => {
      if (!filteredRoomIds.has(b.roomId)) return false;

      const studio = studios.find(s => s.rooms.some(r => r.id === b.roomId));
      const tz = (studio as any)?.timeZone || "Asia/Kolkata";

      const localTime = getStudioLocalTime(now, tz);
      const minutesNow = localTime.hours * 60 + localTime.minutes;
      const todayStr = getStudioLocalDateStr(now, tz);

      if (b.bookingDate !== todayStr) return false;
      const startMin = parseTimeToMinutes(b.startTime);
      const endMin = parseTimeToMinutes(b.endTime);
      return minutesNow >= startMin && minutesNow < endMin;
    }).length;
  }, [bookings, filteredRoomIds, studios, now]);

  return (
    <div className="flex flex-col h-[700px] border border-gray-200 dark:border-zinc-800 rounded-lg bg-white dark:bg-[#1f1f1f] shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between p-3 border-b border-gray-200 dark:border-zinc-800 gap-3 bg-gray-50 dark:bg-zinc-900">
        <div className="flex items-center gap-3">
          <div className="flex items-center bg-gray-200 dark:bg-zinc-850 p-1 rounded-lg border border-gray-300 dark:border-zinc-700 gap-0.5 text-xs">
            <button
              type="button"
              className={`px-3 py-1 font-semibold rounded-md transition-all ${
                viewMode === "day"
                  ? "bg-[#F0C530] text-black shadow-sm"
                  : "text-gray-500 dark:text-zinc-400 hover:text-black dark:hover:text-[#F0C530] hover:bg-white/50 dark:hover:bg-zinc-800/50"
              }`}
              onClick={() => setViewMode("day")}
            >
              Day
            </button>
            <button
              type="button"
              className={`px-3 py-1 font-semibold rounded-md transition-all ${
                viewMode === "week"
                  ? "bg-[#F0C530] text-black shadow-sm"
                  : "text-gray-500 dark:text-zinc-400 hover:text-black dark:hover:text-[#F0C530] hover:bg-white/50 dark:hover:bg-zinc-800/50"
              }`}
              onClick={() => setViewMode("week")}
            >
              Week
            </button>
          </div>

          <div className="flex items-center border border-gray-200 dark:border-zinc-700 rounded-lg p-0.5 bg-gray-100 dark:bg-zinc-800">
            <Button type="text" size="small" icon={<LeftOutlined className="dark:text-zinc-300 hover:text-[#F0C530]" />} onClick={() => setCurrentDate(d => addDays(d, viewMode === "week" ? -7 : -1))} />
            <Button type="text" size="small" className="font-semibold text-gray-800 dark:text-zinc-200 hover:text-[#F0C530] dark:hover:text-[#F0C530]" onClick={() => setCurrentDate(new Date())}>Today</Button>
            <Button type="text" size="small" icon={<RightOutlined className="dark:text-zinc-300 hover:text-[#F0C530]" />} onClick={() => setCurrentDate(d => addDays(d, viewMode === "week" ? 7 : 1))} />
          </div>

          <DatePicker 
            value={dayjs(currentDate)} 
            onChange={(d) => d && setCurrentDate(d.toDate())}
            format={viewMode === "week" ? "[W]w YYYY" : "MMM D, YYYY"}
            allowClear={false}
          />
        </div>
        <div className="flex gap-2">
           <Select value={selectedStudioName} onChange={setSelectedStudioName} style={{ width: 160 }}>
              <Select.Option value="all">All Studios</Select.Option>
              {studios.map(s => <Select.Option key={s.name} value={s.name}>{s.name}</Select.Option>)}
           </Select>
           {roomTypes.length > 1 && (
             <Select value={selectedRoomType} onChange={setSelectedRoomType} style={{ width: 160 }}>
                <Select.Option value="all">All Types</Select.Option>
                {roomTypes.map(t => <Select.Option key={t} value={t}>{t}</Select.Option>)}
             </Select>
           )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-6 px-4 py-2 bg-gray-50 dark:bg-zinc-900 border-b border-gray-200 dark:border-zinc-800 text-xs text-gray-500 dark:text-zinc-400 font-medium">
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
          <span>Bookings This Week: <strong className="text-black dark:text-white font-bold">{currentWeekBookings.length}</strong></span>
        </div>
        <div
          className={`flex items-center gap-1.5 border-l pl-6 border-gray-300 dark:border-zinc-800 cursor-help ${activeBookingsCount > 0 ? "text-green-600 dark:text-emerald-400 font-semibold" : "text-gray-400 dark:text-zinc-500"}`}
          title="Live Now: Active bookings right now based on the current real-world time."
        >
          <ClockCircleOutlined className={`${activeBookingsCount > 0 ? "animate-pulse text-green-500 dark:text-emerald-400" : ""}`} />
          <span>Live Now: <strong className="text-black dark:text-white font-bold">{activeBookingsCount}</strong></span>
        </div>
      </div>

      <div className="flex-1 overflow-auto bg-gray-100/50 dark:bg-zinc-950/25 custom-scrollbar relative" ref={scrollRef}>
        <div className="flex min-w-max min-h-[2160px] relative">
          <div className="w-16 flex-shrink-0 border-r border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900 sticky left-0 z-30 shadow-[1px_0_2px_rgba(0,0,0,0.05)]">
             <div className="h-10 bg-transparent border-b border-transparent" />
             <div className="h-10 sticky top-0 bg-gray-50 dark:bg-zinc-900 z-30 border-b border-transparent flex items-center justify-center font-bold text-[10px] text-gray-500 dark:text-zinc-400 uppercase">
               {getTimeZoneAbbreviation(currentDate, activeTimeZone)}
             </div>
             {viewMode === "week" && (
               <div className="h-8 sticky top-10 bg-gray-50 dark:bg-zinc-900 z-30 border-b border-transparent" />
             )}
             <div className="relative">
               {isNowInVisibleRange && (
                 <div className="absolute right-0 w-2.5 h-2.5 bg-red-500 rounded-full z-40 transform translate-x-1/2 -translate-y-1/2 shadow-sm border border-white dark:border-zinc-900" style={timeIndicatorStyle} title="Current Time" />
               )}
               {timeline.map(m => (
                 <div key={m} className="h-[45px] text-xs text-gray-500 dark:text-zinc-400 pt-1 px-1 text-center font-medium">
                   {format(addMinutes(startOfDay(currentDate), m), "HH:mm")}
                 </div>
               ))}
             </div>
          </div>

          <div className="flex flex-1 gap-4 p-2 pl-4 relative">
            {filteredStudios.map(studio => {
              const minW = viewMode === "week" ? Math.max(250, studio.rooms.length * 840) : Math.max(250, studio.rooms.length * 150);
              return (
                <div key={studio.id} className="flex flex-col border border-gray-200 dark:border-zinc-800 rounded-md overflow-hidden bg-white dark:bg-zinc-900 shadow-sm flex-shrink-0"
                     style={{
                       flex: isSingle ? '1 0 auto' : '0 0 auto',
                       width: isSingle ? 'auto' : `max(calc(33.33vw - 120px), ${minW}px)`,
                       minWidth: isSingle ? `${minW}px` : 'auto'
                     }}>
                  <div className="h-10 bg-gray-100 dark:bg-zinc-850 flex items-center justify-center font-bold border-b border-gray-200 dark:border-zinc-800 text-gray-950 dark:text-zinc-50 truncate px-2">{studio.name}</div>
                  <div className="flex flex-1">
                    {studio.rooms.map((room, idx) => {
                      if (viewMode === "week") {
                        return (
                          <div key={`${studio.id}-${room.id}`} className={`flex flex-col flex-shrink-0 min-w-[840px] ${idx !== studio.rooms.length - 1 ? 'border-r-2 border-gray-200 dark:border-zinc-800' : ''}`}>
                            <div className="h-10 bg-white dark:bg-zinc-900 sticky top-0 z-20 flex items-center justify-center border-b border-gray-200 dark:border-zinc-800 shadow-sm px-2">
                                <div className="text-xs text-gray-900 dark:text-zinc-100 font-bold truncate">{room.name}</div>
                            </div>
                            <div className="flex flex-1">
                              {weekDays.map(day => {
                                return (
                                  <div key={day.toISOString()} className="flex-1 min-w-[120px] border-r border-gray-200 dark:border-zinc-800 last:border-r-0 relative">
                                    <div className="h-8 bg-gray-50 dark:bg-zinc-900 sticky top-10 z-10 flex flex-col items-center justify-center border-b border-gray-200 dark:border-zinc-800 text-[10px] font-semibold text-gray-500 dark:text-zinc-400 px-1 leading-tight">
                                      <span className="uppercase font-bold text-gray-600 dark:text-zinc-300">{format(day, "EEE")}</span>
                                      <span>{format(day, "M/d")}</span>
                                    </div>
                                    <div className="relative">
                                      {isSameDay(day, now) && (
                                        <div className="absolute left-0 right-0 h-0.5 bg-red-500/80 z-20 pointer-events-none" style={timeIndicatorStyle} />
                                      )}
                                      {timeline.map(m => (
                                        <div key={m} className="h-[45px] border-b border-gray-100 dark:border-zinc-800/45 hover:bg-gray-50 dark:hover:bg-zinc-800/35 cursor-pointer transition-colors" onClick={() => {
                                            const date = addMinutes(startOfDay(day), m);
                                            const dateStr = format(date, "yyyy-MM-dd");
                                            const conflict = room.bookings.some(b => {
                                                if (b.bookingDate !== dateStr) return false;
                                                const [sH, sM] = b.startTime.split(':').map(Number);
                                                const [eH, eM] = b.endTime.split(':').map(Number);
                                                const bStart = sH * 60 + sM;
                                                const bEnd = eH * 60 + eM;
                                                return m < bEnd && (m + 30) > bStart;
                                            });
                                            if (!conflict) {
                                                onSlotClick(studio.id, room.id, date);
                                            }
                                        }} />
                                      ))}

                                      {room.bookings.map((b: CalendarBooking) => {
                                          if (!isSameDay(parse(b.bookingDate, "yyyy-MM-dd", new Date()), day)) return null;
                                          const style = calculateBookingStyle(b, day);
                                          const duration = differenceInMinutes(parse(b.endTime.substring(0,5), "HH:mm", day), parse(b.startTime.substring(0,5), "HH:mm", day));
                                          return (
                                              <div key={b.id} className="absolute left-1 right-1 bg-[#F0C530] dark:bg-[#F0C530]/95 rounded border-l-4 border-yellow-600 dark:border-amber-600 p-1.5 text-xs font-bold text-zinc-950 cursor-pointer hover:bg-amber-400 dark:hover:bg-amber-400 z-10 overflow-hidden shadow-sm transition-colors"
                                                   style={style} onClick={(e) => { e.stopPropagation(); onBookingClick(b); }}>
                                                   {getBookingDisplay(b, duration)}
                                              </div>
                                          )
                                      })}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div key={`${studio.id}-${room.id}`} className={`flex-1 min-w-[150px] ${idx !== studio.rooms.length - 1 ? 'border-r border-gray-200 dark:border-zinc-800' : ''}`}>
                          <div className="h-10 bg-white dark:bg-zinc-900 sticky top-0 z-20 flex items-center justify-center border-b border-gray-200 dark:border-zinc-800 shadow-sm px-2">
                              <div className="text-xs text-gray-900 dark:text-zinc-100 font-bold truncate">{room.name}</div>
                          </div>
                          <div className="relative">
                            {isSameDay(currentDate, now) && (
                              <div className="absolute left-0 right-0 h-0.5 bg-red-500/80 z-20 pointer-events-none" style={timeIndicatorStyle} />
                            )}
                            {timeline.map(m => (
                              <div key={m} className="h-[45px] border-b border-gray-100 dark:border-zinc-800/45 hover:bg-gray-50 dark:hover:bg-zinc-800/35 cursor-pointer transition-colors" onClick={() => {
                                  const date = addMinutes(startOfDay(currentDate), m);
                                  const dateStr = format(date, "yyyy-MM-dd");
                                  const conflict = room.bookings.some(b => {
                                      if (b.bookingDate !== dateStr) return false;
                                      const [sH, sM] = b.startTime.split(':').map(Number);
                                      const [eH, eM] = b.endTime.split(':').map(Number);
                                      const bStart = sH * 60 + sM;
                                      const bEnd = eH * 60 + eM;
                                      return m < bEnd && (m + 30) > bStart;
                                  });
                                  if (!conflict) {
                                      onSlotClick(studio.id, room.id, date);
                                  }
                              }} />
                            ))}

                            {room.bookings.map((b: CalendarBooking) => {
                                if (!isSameDay(parse(b.bookingDate, "yyyy-MM-dd", new Date()), currentDate)) return null;
                                const style = calculateBookingStyle(b, currentDate);
                                const duration = differenceInMinutes(parse(b.endTime.substring(0,5), "HH:mm", currentDate), parse(b.startTime.substring(0,5), "HH:mm", currentDate));
                                return (
                                    <div key={b.id} className="absolute left-1 right-1 bg-[#F0C530] dark:bg-[#F0C530]/95 rounded border-l-4 border-yellow-600 dark:border-amber-600 p-1.5 text-xs font-bold text-zinc-950 cursor-pointer hover:bg-amber-400 dark:hover:bg-amber-400 z-10 overflow-hidden shadow-sm transition-colors"
                                         style={style} onClick={(e) => { e.stopPropagation(); onBookingClick(b); }}>
                                         {getBookingDisplay(b, duration)}
                                    </div>
                                )
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export default UnifiedStudioCalendar;
