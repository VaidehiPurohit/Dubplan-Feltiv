import { useMemo, useState, useEffect, useRef } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Row,
  Select,
  Skeleton,
  Slider,
  Space,
  Tag,
  Tooltip,
  Typography,
  message,
  Popconfirm,
  Badge,
} from 'antd';
import { EditableTimePicker } from '../EditableTimePicker/EditableTimePicker';
import {
  PlusOutlined,
  CalendarOutlined,
  ClockCircleOutlined,
  EditOutlined,
  DeleteOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  SettingOutlined,
  VideoCameraOutlined,
  PlaySquareOutlined,
  GlobalOutlined,
  UserOutlined,
  CustomerServiceOutlined,
  DollarOutlined,
  EyeOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  CloseOutlined,
  LockOutlined,
} from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import { apiInstance, formatCost } from '@utils';
import { useProjectId } from '@hooks/useProjectId';
import { useJobContext } from '@hooks/useJobContext';
import { ProjectShell } from '@components/ProjectShell';
import { useAuth } from '@contexts/AuthContext';
import DialogueCompletionTracker from './DialogueCompletionTracker';
import type {
  Actor,
  AvailabilitySlot,
  Character,
  JobCasting,
  RecordingSession,
  SessionFeedback,
  Studio,
  StudioBooking,
  StudioRoom,
} from '../../types/dubbing';

const { Text, Paragraph, Title } = Typography;
const { TextArea } = Input;
const { Option } = Select;

// A 2-week look-ahead is enough for the MVP list/form UI this page builds
const AVAILABILITY_WINDOW_DAYS = 13; // today + 13 = a 14-day window

interface BookingFormValues {
  booking_date: Dayjs;
  start_time: Dayjs;
  end_time: Dayjs;
  job_casting_ids: string[];
  studio_id?: string;
  room_id?: string;
  character?: string;
  actor?: string;
  notes?: string;
}

interface ConflictCheckPayload {
  room: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  actor?: string;
  session_id?: string;
}

interface ScheduleSessionPayload extends ConflictCheckPayload {
  job: string;
  character?: string;
  notes?: string;
  force?: boolean;
}

interface ConflictCheckResult {
  conflicts: string[];
}

interface ScheduleSessionResult {
  booking: StudioBooking;
  session: RecordingSession;
}

interface FeedbackFormValues {
  actual_duration?: number;
  retake_count?: number;
  complexity_level?: string;
  performance_score?: number;
  sync_difficulty?: string;
  notes?: string;
}

interface FeedbackPayload {
  actual_duration: number | null;
  retake_count: number;
  complexity_level: string | null;
  performance_score: number | null;
  sync_difficulty: string | null;
  notes: string | null;
}

const SESSION_STATUS_COLORS: Record<RecordingSession['status'], string> = {
  scheduled: 'blue',
  'in-progress': 'gold',
  completed: 'green',
  cancelled: 'red',
};

// Backend times are `HH:MM:SS` (or `HH:MM`) strings — trim to `HH:MM` for
// display without pulling in a date-time parse just to reformat a string.
const formatHm = (value: string | null | undefined) => (value ? value.slice(0, 5) : '—');

const Schedule = () => {
  const id = useProjectId();
  const { isLoading: contextLoading, isError: contextError, jobId, assetId } = useJobContext(id);
  const queryClient = useQueryClient();
  const [form] = Form.useForm<BookingFormValues>();
  const [feedbackForm] = Form.useForm<FeedbackFormValues>();
  const { canManageSchedule: canManage, user } = useAuth();

  const [studioId, setStudioId] = useState<string | undefined>(undefined);
  const [roomId, setRoomId] = useState<string | undefined>(undefined);
  const [feedbackSession, setFeedbackSession] = useState<RecordingSession | null>(null);
  const [trackerSession, setTrackerSession] = useState<RecordingSession | null>(null);

  // Modal State
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<RecordingSession | null>(null);
  const [selectedCastingIds, setSelectedCastingIds] = useState<string[]>([]);

  const startDate = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const endDate = useMemo(
    () => dayjs().add(AVAILABILITY_WINDOW_DAYS, 'day').format('YYYY-MM-DD'),
    []
  );

  // Queries
  const { data: studios = [], isLoading: studiosLoading, isError: studiosError } = useQuery<Studio[]>(
    ['studios'], 
    () => apiInstance.get<any, Studio[]>('dubbing/studio/')
  );

  const { data: rooms = [], isLoading: roomsLoading, isError: roomsError } = useQuery<StudioRoom[]>(
    ['studio-rooms', studioId],
    () => apiInstance.get<any, StudioRoom[]>(`dubbing/studio-room/?studio=${studioId}`),
    { enabled: !!studioId }
  );

  const { data: allRooms = [] } = useQuery<StudioRoom[]>(
    ['all-rooms'],
    () => apiInstance.get<any, StudioRoom[]>('dubbing/studio-room/')
  );

  const { data: allBookings = [] } = useQuery<StudioBooking[]>(
    ['all-bookings'],
    () => apiInstance.get<any, StudioBooking[]>('dubbing/studio-booking/')
  );

  const { data: availability = [], isLoading: availabilityLoading, isError: availabilityError } = useQuery<AvailabilitySlot[]>(
    ['room-availability', roomId, startDate, endDate],
    () =>
      apiInstance.get<any, AvailabilitySlot[]>(
        `dubbing/studio-room/${roomId}/availability/?start_date=${startDate}&end_date=${endDate}`
      ),
    { enabled: !!roomId }
  );

  const { data: characters = [], isLoading: charactersLoading } = useQuery<Character[]>(
    ['characters', assetId],
    () => apiInstance.get<any, Character[]>(`dubbing/character/?job_asset=${assetId}`),
    { enabled: !!assetId }
  );

  const { data: actors = [], isLoading: actorsLoading } = useQuery<Actor[]>(['actors'], () =>
    apiInstance.get<any, Actor[]>('dubbing/actor/')
  );

  // The negotiated per-line rate for this job's cast lives on JobCasting
  // (`project_rate`), not on the actor's raw `cost_per_hour`
  const { data: jobCastings = [] } = useQuery<JobCasting[]>(
    ['job-castings', jobId],
    () => apiInstance.get<any, JobCasting[]>(`dubbing/job-casting/?job=${jobId}`),
    { enabled: !!jobId }
  );

  const { data: sessions = [], isLoading: sessionsLoading, isError: sessionsError } = useQuery<RecordingSession[]>(
    ['recording-sessions', jobId],
    () => apiInstance.get<any, RecordingSession[]>(`dubbing/recording-session/?job=${jobId}`),
    { enabled: !!jobId }
  );

  const characterMap = useMemo(
    () => new Map(characters.map((c) => [c.id, c.name])),
    [characters]
  );
  const actorMap = useMemo(() => new Map(actors.map((a) => [a.id, a.name])), [actors]);

  // Find the actor corresponding to the logged-in user by email match
  const currentUserActor = useMemo(() => {
    if (!user?.email || !actors.length) return null;
    return actors.find((actor) => actor.email?.toLowerCase() === user.email.toLowerCase()) || null;
  }, [user, actors]);

  const isAssignedActorForSession = (session: RecordingSession) => {
    return currentUserActor && session.actor === currentUserActor.id;
  };

  const studioMap = useMemo(() => new Map(studios.map((s) => [s.id, s.name])), [studios]);
  const roomMap = useMemo(() => new Map(allRooms.map((r) => [r.id, r.room_name])), [allRooms]);

  const selectedRoom = useMemo(() => allRooms.find((r) => r.id === roomId), [allRooms, roomId]);
  const selectedStudio = useMemo(() => studios.find((s) => s.id === studioId), [studios, studioId]);

  // Live cost preview — recomputed on every form field change
  const watchedStart = Form.useWatch('start_time', form);
  const watchedEnd = Form.useWatch('end_time', form);
  const watchedDate = Form.useWatch('booking_date', form);

  const costPreview = useMemo(() => {
    let actorCost = 0;
    let hasRate = true;
    let hasCharacter = selectedCastingIds.length > 0;
    const actorRates: number[] = [];

    let durationHours = 0;
    if (watchedStart && watchedEnd) {
      const minutes = (watchedEnd as Dayjs).diff(watchedStart as Dayjs, 'minute');
      durationHours = minutes > 0 ? minutes / 60 : 0;
    }

    selectedCastingIds.forEach((jcId: string) => {
      const casting = jobCastings.find((jc) => jc.id === jcId);
      if (casting) {
        let rate = casting.project_rate;
        if (rate == null) {
          const actorObj = actors.find((a) => a.id === casting.actor);
          rate = actorObj?.cost_per_hour ?? null;
        }
        const rateNum = rate != null ? Number(rate) : 0;
        actorRates.push(rateNum);
        actorCost += rateNum * durationHours;
        if (rate == null) {
          hasRate = false;
        }
      }
    });

    const studioCost = selectedRoom?.hourly_cost ? Number(selectedRoom.hourly_cost) * durationHours : 0;

    return {
      hasCharacter,
      hasRate,
      actorCost,
      durationHours,
      studioCost,
      actorRates,
      total: actorCost + studioCost,
    };
  }, [jobCastings, selectedCastingIds, watchedStart, watchedEnd, selectedRoom, actors]);

  // Live Studio Availability (updates instantly on Studio, Room or Date change)
  const liveAvailabilityDetails = useMemo(() => {
    if (!watchedDate || !roomId) return null;
    const selectedDateStr = (watchedDate as Dayjs).format('YYYY-MM-DD');
    const daySlot = availability.find((slot) => slot.date === selectedDateStr);
    
    // Find room details
    const roomObj = allRooms.find((r) => r.id === roomId);
    const studioObj = roomObj ? studios.find((s) => s.id === roomObj.studio) : null;
    
    return {
      workingHours: daySlot ? `${formatHm(daySlot.start_time)} – ${formatHm(daySlot.end_time)}` : '—',
      bookedRanges: daySlot?.booked_ranges || [],
      hasBookings: daySlot?.has_bookings || false,
      studioName: studioObj?.name,
      roomName: roomObj?.room_name,
    };
  }, [watchedDate, roomId, availability, allRooms, studios]);

  // Mutations
  const checkConflictsMutation = useMutation<ConflictCheckResult, Error, ConflictCheckPayload>(
    (payload) => apiInstance.post('dubbing/studio-booking/check-conflicts/', payload)
  );

  const scheduleSessionMutation = useMutation<ScheduleSessionResult, Error, ScheduleSessionPayload>(
    (payload) => apiInstance.post('dubbing/studio-booking/schedule-session/', payload),
    {
      onSuccess: () => {
        message.success('Session scheduled successfully.');
        setIsScheduleModalOpen(false);
        form.resetFields();
        queryClient.invalidateQueries(['all-bookings']);
        if (roomId) queryClient.invalidateQueries(['room-availability', roomId]);
        if (jobId) queryClient.invalidateQueries(['recording-sessions', jobId]);
      },
      onError: () => {
        message.error('Could not schedule the session. Please try again.');
      },
    }
  );

  const completeSessionMutation = useMutation<RecordingSession, Error, string>(
    (sessionId) => apiInstance.post(`dubbing/recording-session/${sessionId}/complete/`),
    {
      onSuccess: (data) => {
        message.success('Session marked completed. Launching Record Dialogues!');
        if (jobId) queryClient.invalidateQueries(['recording-sessions', jobId]);
        setTrackerSession(data);
      },
      onError: () => {
        message.error('Could not mark the session complete. Please try again.');
      },
    }
  );

  const deleteSessionMutation = useMutation(
    (sessionId: string) => apiInstance.delete(`dubbing/recording-session/${sessionId}/`),
    {
      onSuccess: () => {
        message.success('Session booking deleted.');
        if (jobId) queryClient.invalidateQueries(['recording-sessions', jobId]);
      },
      onError: () => {
        message.error('Could not delete session. Please try again.');
      }
    }
  );

  const feedbackMutation = useMutation<SessionFeedback, Error, { sessionId: string; payload: FeedbackPayload }>(
    ({ sessionId, payload }) => apiInstance.post(`dubbing/recording-session/${sessionId}/feedback/`, payload),
    {
      onSuccess: () => {
        message.success('Feedback saved.');
        setFeedbackSession(null);
        feedbackForm.resetFields();
      },
      onError: () => {
        message.error('Could not save feedback. Please try again.');
      },
    }
  );

  const handleFeedbackSubmit = (values: FeedbackFormValues) => {
    if (!feedbackSession) return;
    feedbackMutation.mutate({
      sessionId: feedbackSession.id,
      payload: {
        actual_duration: values.actual_duration ?? null,
        retake_count: values.retake_count ?? 0,
        complexity_level: values.complexity_level ?? null,
        performance_score: values.performance_score ?? null,
        sync_difficulty: values.sync_difficulty ?? null,
        notes: values.notes ?? null,
      },
    });
  };

  const handleFinish = (values: BookingFormValues) => {
    if (!roomId) {
      message.error('Please select a studio and room.');
      return;
    }

    // 1. End time strictly after start time
    if (!values.end_time.isAfter(values.start_time)) {
      message.error('End time must be strictly after start time.');
      return;
    }

    // 2. Past start times for today
    const today = dayjs().startOf('day');
    if (values.booking_date.isSame(today, 'day') && values.start_time.isBefore(dayjs())) {
      message.error('Cannot schedule a session starting in the past today.');
      return;
    }

    // 3. No configured availability on a day of the week
    const selectedDateStr = values.booking_date.format('YYYY-MM-DD');
    const daySlot = availability.find((slot) => slot.date === selectedDateStr);
    if (!daySlot) {
      message.error('Selected room has no configured availability on this day of the week.');
      return;
    }

    // Extract first casting as primary
    let primaryActor: string | undefined = undefined;
    let primaryCharacter: string | undefined = undefined;

    if (values.job_casting_ids && values.job_casting_ids.length > 0) {
      const primaryCasting = jobCastings.find((jc) => jc.id === values.job_casting_ids[0]);
      if (primaryCasting) {
        primaryActor = primaryCasting.actor;
        primaryCharacter = primaryCasting.character;
      }
    }

    // Format ensemble metadata inside Notes to keep schema intact (Backward/Forward compatible!)
    const serializedCastings = `Ensemble Castings: ${values.job_casting_ids.join(',')}`;
    const combinedNotes = values.notes ? `${serializedCastings}\n${values.notes}` : serializedCastings;

    const payload: ScheduleSessionPayload = {
      room: roomId,
      booking_date: values.booking_date.format('YYYY-MM-DD'),
      start_time: values.start_time.format('HH:mm:00'),
      end_time: values.end_time.format('HH:mm:00'),
      job: jobId as string,
      actor: primaryActor || undefined,
      character: primaryCharacter || undefined,
      notes: combinedNotes,
      session_id: editingSession ? editingSession.id : undefined,
    };

    // First check conflicts, then proceed
    checkConflictsMutation.mutate(payload, {
      onSuccess: (res) => {
        if (res.conflicts.length > 0) {
          // 6. RESTORE BOOKING CONFLICT DIALOG (WITH DETAILED SLOTS & OVERRIDES)
          Modal.confirm({
            title: '⚠ Booking Conflict Detected',
            icon: <ExclamationCircleOutlined className="text-red-500" />,
            content: (
              <div className="space-y-3.5 text-xs text-gray-700">
                <Paragraph type="danger" className="font-bold leading-snug !m-0">
                  The selected booth room or actor is already booked during this timeframe.
                </Paragraph>
                <div className="bg-slate-50 p-3 rounded-lg border border-gray-100">
                  <span className="font-semibold block text-gray-800 mb-1.5">Conflict Details:</span>
                  <ul className="pl-4 space-y-1 list-disc font-medium text-red-500 mb-0">
                    {res.conflicts.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
                <div className="bg-amber-50 p-2.5 rounded border border-amber-100/60 text-amber-800 leading-normal">
                  <span className="font-semibold text-xs block mb-0.5">Requested Slot:</span>
                  <span>{values.booking_date.format('YYYY-MM-DD')} · {values.start_time.format('HH:mm')} – {values.end_time.format('HH:mm')}</span>
                </div>
              </div>
            ),
            okText: 'Override Booking',
            okType: 'primary',
            cancelText: 'Cancel',
            onOk: () => scheduleSessionMutation.mutate({ ...payload, force: true }),
          });
        } else {
          scheduleSessionMutation.mutate(payload);
        }
      },
      onError: () => {
        message.error('Failed to run scheduling conflict checks. Please try again.');
      },
    });
  };

  const handleStudioChange = (value?: string) => {
    setStudioId(value);
    setRoomId(undefined);
    form.setFieldsValue({ room_id: undefined });
  };

  const openScheduleModal = (session?: RecordingSession) => {
    setEditingSession(session || null);
    form.resetFields();
    
    if (session) {
      const bookingObj = allBookings.find(
        (b) =>
          b.job === session.job &&
          b.booking_date === session.scheduled_date &&
          session.start_time &&
          b.start_time.startsWith(session.start_time.slice(0, 5)) &&
          session.end_time &&
          b.end_time.startsWith(session.end_time.slice(0, 5))
      );
      const roomObj = bookingObj ? allRooms.find((r) => r.id === bookingObj.room) : null;
      setStudioId(roomObj?.studio);
      setRoomId(roomObj?.id);
      
      // Parse ensemble castings from notes if present
      let parsedCastingIds: string[] = [];
      let parsedNotes = session.notes || '';
      
      if (session.notes && session.notes.startsWith('Ensemble Castings:')) {
        const lines = session.notes.split('\n');
        const firstLine = lines[0];
        parsedCastingIds = firstLine.replace('Ensemble Castings:', '').trim().split(',').filter(Boolean);
        parsedNotes = lines.slice(1).join('\n');
      } else {
        // Fallback to primary character/actor
        const primaryCasting = jobCastings.find((jc) => jc.character === session.character && jc.actor === session.actor);
        if (primaryCasting) {
          parsedCastingIds = [primaryCasting.id];
        }
      }
      
      form.setFieldsValue({
        booking_date: dayjs(session.scheduled_date),
        start_time: dayjs(session.start_time, 'HH:mm:ss'),
        end_time: dayjs(session.end_time, 'HH:mm:ss'),
        job_casting_ids: parsedCastingIds,
        notes: parsedNotes,
        studio_id: roomObj?.studio,
        room_id: roomObj?.id,
      });
      setSelectedCastingIds(parsedCastingIds);
    } else {
      setStudioId(undefined);
      setRoomId(undefined);
      form.setFieldsValue({
        booking_date: dayjs(),
        start_time: dayjs('10:00', 'HH:mm'),
        end_time: dayjs('14:00', 'HH:mm'),
        job_casting_ids: [],
      });
      setSelectedCastingIds([]);
    }
    
    setIsScheduleModalOpen(true);
  };

  // Helper to resolve card costs & castings
  const getSessionCosts = (session: RecordingSession) => {
    const bookingObj = allBookings.find(
      (b) =>
        b.job === session.job &&
        b.booking_date === session.scheduled_date &&
        session.start_time &&
        b.start_time.startsWith(session.start_time.slice(0, 5)) &&
        session.end_time &&
        b.end_time.startsWith(session.end_time.slice(0, 5))
    );
    const roomObj = bookingObj ? allRooms.find((r) => r.id === bookingObj.room) : null;
    
    // Parse ensemble casting IDs or fallback to primary
    let castingIds: string[] = [];
    if (session.notes && session.notes.startsWith('Ensemble Castings:')) {
      const firstLine = session.notes.split('\n')[0];
      castingIds = firstLine.replace('Ensemble Castings:', '').trim().split(',').filter(Boolean);
    } else {
      const primaryCasting = jobCastings.find((jc) => jc.character === session.character && jc.actor === session.actor);
      if (primaryCasting) {
        castingIds = [primaryCasting.id];
      }
    }

    // Studio Cost & Duration
    let durationHours = 0;
    if (session.start_time && session.end_time) {
      const start = dayjs(session.start_time, 'HH:mm:ss');
      const end = dayjs(session.end_time, 'HH:mm:ss');
      durationHours = end.diff(start, 'minute') / 60;
    }
    const studioCost = roomObj?.hourly_cost ? Number(roomObj.hourly_cost) * durationHours : 0;

    // Resolve Actor Cost (sum over all assigned castings)
    let actorCost = 0;
    const actorRates: number[] = [];
    castingIds.forEach((jcId) => {
      const casting = jobCastings.find((jc) => jc.id === jcId);
      if (casting) {
        let rate = casting.project_rate;
        if (rate == null) {
          const actorObj = actors.find((a) => a.id === casting.actor);
          rate = actorObj?.cost_per_hour ?? null;
        }
        const rateNum = rate != null ? Number(rate) : 0;
        actorRates.push(rateNum);
        actorCost += rateNum * durationHours;
      }
    });

    const roomHourlyCost = roomObj?.hourly_cost ? Number(roomObj.hourly_cost) : 0;

    return {
      roomName: roomObj?.room_name || 'Unassigned Room',
      studioName: roomObj ? studioMap.get(roomObj.studio) || 'Unassigned Studio' : 'Unassigned Studio',
      actorCost,
      studioCost,
      totalCost: actorCost + studioCost,
      durationHours,
      castingIds,
      actorRates,
      roomHourlyCost,
    };
  };

  const isLoadingTotal = contextLoading || studiosLoading || sessionsLoading;

  return (
    <ProjectShell projectId={id} activeTab="schedule">
      {isLoadingTotal && <Skeleton active paragraph={{ rows: 6 }} />}
      {contextError && (
        <Alert
          type="warning"
          showIcon
          message="Couldn't load this project"
          description="The backend may not be reachable, or this project id doesn't exist."
        />
      )}
      {!isLoadingTotal && !contextError && (
        <div className="space-y-4">
          {!canManage && (
            <Alert
              type="info"
              icon={<LockOutlined />}
              message="Read-only view"
              description="You can view recording sessions but cannot schedule, edit, or delete sessions. Contact a manager to make changes."
              showIcon
            />
          )}
          {/* HEADER SECTION WITH SESSION COUNT & CTA BUTTON */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3.5 bg-white p-4 rounded-xl border border-gray-100 shadow-sm">
            <div>
              <Title level={4} className="!m-0 tracking-tight font-bold text-gray-900">
                Recording Sessions ({sessions.length})
              </Title>
              <Text type="secondary" className="text-xs">Schedule and track completion of recordings inside booked sound-booths.</Text>
            </div>
            {canManage && (
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => openScheduleModal()}
                className="font-bold text-xs"
              >
                Schedule Session
              </Button>
            )}
          </div>

          {/* GRID OF COMPACT SESSION CARDS */}
          {sessions.length === 0 ? (
            <Empty description="No sessions scheduled yet. Click Schedule Session above to spin up a booth booking!" />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {sessions.map((session) => {
                const costs = getSessionCosts(session);
                const statusColor = SESSION_STATUS_COLORS[session.status] ?? 'default';
                const canComplete = session.status !== 'completed' && session.status !== 'cancelled';
                const isCompleted = session.status === 'completed';
                
                // Muted/Disabled styling for future complete attempts
                const scheduledDateTime = dayjs(`${session.scheduled_date}T${session.start_time || '00:00:00'}`);
                const isFutureSession = scheduledDateTime.isAfter(dayjs());

                // Stripping out "Ensemble Castings:" header line from visible notes
                let visibleNotes = session.notes || '';
                if (session.notes && session.notes.startsWith('Ensemble Castings:')) {
                  const lines = session.notes.split('\n');
                  visibleNotes = lines.slice(1).join('\n');
                }

                return (
                  <Card
                    key={session.id}
                    size="small"
                    title={
                      <Space size={6} className="text-xs font-semibold text-gray-700">
                        <CalendarOutlined className="text-amber-500" />
                        <span>{dayjs(session.scheduled_date).format('MMM D, YYYY')}</span>
                        <span className="text-gray-300">·</span>
                        <ClockCircleOutlined className="text-purple-500" />
                        <span>{formatHm(session.start_time)} – {formatHm(session.end_time)} ({costs.durationHours.toFixed(1)}h)</span>
                      </Space>
                    }
                    extra={
                      <Tag color={statusColor} className="capitalize text-[9px] leading-relaxed font-bold px-2 py-0.5 !m-0">
                        {session.status}
                      </Tag>
                    }
                    className="shadow-xs border-gray-100 hover:border-amber-200 transition-all duration-150 h-full flex flex-col justify-between"
                  >
                    <div className="space-y-2.5 pb-2 text-xs">
                      {/* Character <-> Actor assignments (Supports Multi-Character list!) */}
                      <div className="bg-slate-50 dark:bg-zinc-800/40 p-2.5 rounded border border-gray-200/70 dark:border-zinc-700/50">
                        <div className="text-[10px] text-gray-500 dark:text-gray-400 font-extrabold uppercase tracking-wider mb-1">Recording Focus</div>
                        <div className="space-y-1.5 max-h-[110px] overflow-y-auto pr-0.5">
                          {costs.castingIds.length === 0 ? (
                            <div className="text-gray-400 dark:text-gray-500 italic">No casting assigned</div>
                          ) : (
                            costs.castingIds.map((jcId) => {
                              const casting = jobCastings.find((jc) => jc.id === jcId);
                              const char = casting ? characterMap.get(casting.character) ?? '—' : '—';
                              const actor = casting ? actorMap.get(casting.actor) ?? '—' : '—';
                              return (
                                <div key={jcId} className="flex justify-between items-center gap-2 border-b border-b-gray-200/50 dark:border-b-zinc-700/30 pb-1 last:border-0 last:pb-0">
                                  <span className="font-semibold text-gray-900 dark:text-gray-100">{char}</span>
                                  <span className="text-gray-400 text-[10px]">↔</span>
                                  <span className="font-semibold text-gray-900 dark:text-gray-100 text-right">{actor}</span>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>

                      {/* Studio & Room */}
                      <div className="text-xs flex justify-between items-center flex-wrap gap-1">
                        <span className="text-gray-500 dark:text-gray-400">Studio Booth:</span>
                        <span className="font-semibold text-gray-900 dark:text-gray-100">{costs.studioName} — {costs.roomName}</span>
                      </div>

                      {/* Notes if available */}
                      {visibleNotes && (
                        <div className="bg-slate-50/40 dark:bg-zinc-800/20 p-2 rounded border border-gray-200 dark:border-zinc-700 border-dashed text-[11px] text-gray-800 dark:text-gray-300">
                          {visibleNotes}
                        </div>
                      )}

                      {/* Cost summary table */}
                      <div className="border-t border-t-gray-100/60 pt-2 space-y-1 text-[11px] text-gray-500">
                        <div className="flex justify-between items-center">
                          <span>Session Duration:</span>
                          <span className="font-medium text-gray-800">{costs.durationHours.toFixed(2)} hrs</span>
                        </div>
                        {canManage && (
                          <>
                            <div className="flex justify-between items-center">
                              <span>Actor Rate:</span>
                              <span className="font-medium text-gray-800">
                                {costs.actorRates.length > 0 
                                  ? costs.actorRates.map(r => formatCost(r, 'INR') + '/hr').join(' + ')
                                  : '₹0.00/hr'}
                              </span>
                            </div>
                            <div className="flex justify-between items-center">
                              <span>Studio Rate:</span>
                              <span className="font-medium text-gray-800">{formatCost(costs.roomHourlyCost, 'INR')}/hr</span>
                            </div>
                            <div className="flex justify-between items-center pt-1 border-t border-t-gray-50 text-xs font-semibold">
                              <span className="text-gray-700">Total Session Cost:</span>
                              <span className="text-green-700 font-bold">{formatCost(costs.totalCost, 'INR')}</span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Action buttons snug at bottom */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-t-gray-100/50 mt-1.5">
                      {canComplete && canManage ? (
                        isFutureSession ? (
                          // 9. DISABLE MARK COMPLETE FOR FUTURE SESSIONS
                          <Tooltip title="Cannot complete a future session before its scheduled date/time is reached">
                            <Button
                              disabled
                              size="small"
                              style={{ cursor: 'not-allowed', color: '#bfbfbf', backgroundColor: '#f5f5f5', borderColor: '#d9d9d9' }}
                              className="text-xs font-bold"
                            >
                              Mark Complete
                            </Button>
                          </Tooltip>
                        ) : (
                          <Button
                            type="primary"
                            size="small"
                            icon={<CheckOutlined />}
                            loading={completeSessionMutation.isLoading && completeSessionMutation.variables === session.id}
                            onClick={() => completeSessionMutation.mutate(session.id)}
                            className="text-xs font-bold"
                          >
                            Mark Complete
                          </Button>
                        )
                      ) : null}
                      
                      {((canManage && isCompleted) || (isCompleted && isAssignedActorForSession(session))) && (
                        <Button 
                          type="primary"
                          size="small" 
                          icon={<CustomerServiceOutlined />}
                          onClick={() => setTrackerSession(session)}
                          className="text-xs font-semibold bg-green-600 hover:bg-green-700 border-0 flex items-center gap-1.5"
                        >
                          Record Dialogues
                        </Button>
                      )}

                      {canManage && (
                        <Button
                          size="small"
                          icon={<EyeOutlined />}
                          disabled={!isCompleted}
                          onClick={() => {
                            feedbackForm.resetFields();
                            setFeedbackSession(session);
                          }}
                          className="text-xs"
                        >
                          Feedback
                        </Button>
                      )}

                      {/* 7. REUSE Schedule Modal for Session Editing */}
                      {canManage && (
                        <Button
                          size="small"
                          icon={<EditOutlined />}
                          onClick={() => openScheduleModal(session)}
                          className="text-xs"
                        />
                      )}

                      {/* Delete Session popconfirm */}
                      {canManage && (
                        <Popconfirm
                          title="Delete this session booking?"
                          onConfirm={() => deleteSessionMutation.mutate(session.id)}
                          okText="Yes"
                          cancelText="No"
                        >
                          <Button
                            size="small"
                            danger
                            icon={<DeleteOutlined />}
                            loading={deleteSessionMutation.isLoading && deleteSessionMutation.variables === session.id}
                          />
                        </Popconfirm>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SCHEDULE SESSION MODAL (RESTORED TO PREVIOUS UX) */}
      <Modal
        title={editingSession ? "Edit Recording Session" : "Schedule Recording Session"}
        open={isScheduleModalOpen}
        onCancel={() => setIsScheduleModalOpen(false)}
        onOk={() => form.submit()}
        okText={editingSession ? "Save Session" : "Schedule Session"}
        confirmLoading={checkConflictsMutation.isLoading || scheduleSessionMutation.isLoading}
        width={620}
        destroyOnClose
      >
        <Form<BookingFormValues>
          form={form}
          layout="vertical"
          onFinish={handleFinish}
        >
          {/* 3. MULTI-CHARACTER CASTING PLACEMENTS (RESTORED LEGACY UX) */}
          <Form.Item 
            name="job_casting_ids" 
            label="Casting Placements" 
            rules={[{ required: true, message: 'Please select at least one casting placement' }]}
            tooltip="Search and select multiple Character ↔ Actor assignments for group recording or crowd dubbing"
          >
            <Select 
              showSearch 
              placeholder="Add another character..." 
              value={undefined} // Always empty to show placeholder
              onChange={(value: string) => {
                if (!selectedCastingIds.includes(value)) {
                  const next = [...selectedCastingIds, value];
                  setSelectedCastingIds(next);
                  form.setFieldsValue({ job_casting_ids: next });
                }
              }}
              optionFilterProp="label"
              size="small"
              className="w-full"
            >
              {jobCastings
                .filter(jc => !selectedCastingIds.includes(jc.id))
                .map(jc => (
                  <Option key={jc.id} value={jc.id} label={`${characterMap.get(jc.character) ?? '—'} ↔ ${actorMap.get(jc.actor) ?? '—'}`}>
                    {characterMap.get(jc.character) ?? '—'} ↔ {actorMap.get(jc.actor) ?? '—'}
                  </Option>
                ))}
            </Select>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {selectedCastingIds.map((jcId) => {
                const jc = jobCastings.find(c => c.id === jcId);
                if (!jc) return null;
                const charName = characterMap.get(jc.character) ?? '—';
                const actorName = actorMap.get(jc.actor) ?? '—';
                return (
                  <Tag
                    key={jcId}
                    closable
                    onClose={() => {
                      const next = selectedCastingIds.filter(id => id !== jcId);
                      setSelectedCastingIds(next);
                      form.setFieldsValue({ job_casting_ids: next });
                    }}
                    className="text-xs py-0.5 leading-none"
                  >
                    {charName} ↔ {actorName}
                  </Tag>
                );
              })}
            </div>
          </Form.Item>

          <Row gutter={16}>
            <Col xs={24} sm={12}>
              <Form.Item name="studio_id" label="Studio" rules={[{ required: true, message: 'Please select a studio' }]}>
                <Select placeholder="Select studio" onChange={handleStudioChange} loading={studiosLoading} value={studioId}>
                  {studios.map(s => (
                    <Option key={s.id} value={s.id}>{s.name}</Option>
                  ))}
                </Select>
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item name="room_id" label="Sound-booth / Room" rules={[{ required: true, message: 'Please select a booth' }]}>
                <Select placeholder="Select booth" disabled={!studioId} onChange={setRoomId} value={roomId} loading={roomsLoading}>
                  {rooms.map(r => (
                    <Option key={r.id} value={r.id}>{r.room_name}</Option>
                  ))}
                </Select>
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col xs={24} sm={8}>
              <Form.Item
                name="booking_date"
                label="Date"
                rules={[{ required: true, message: 'Please pick a date' }]}
              >
                <DatePicker
                  style={{ width: '100%' }}
                  disabledDate={(current) => current.isBefore(dayjs().startOf('day'))}
                />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8}>
              <Form.Item
                name="start_time"
                label="Start time"
                rules={[{ required: true, message: 'Please pick a start time' }]}
              >
                <EditableTimePicker style={{ width: '100%' }} minuteStep={15} />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8}>
              <Form.Item
                name="end_time"
                label="End time"
                rules={[{ required: true, message: 'Please pick an end time' }]}
              >
                <EditableTimePicker style={{ width: '100%' }} minuteStep={15} />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="notes" label="Notes / Participants">
            <TextArea rows={2} placeholder="Add special instructions, session participants, vocal adjustments..." />
          </Form.Item>

          {/* 4 & 5. RESTORE LIVE STUDIO AVAILABILITY PREVIEW CARD */}
          {liveAvailabilityDetails && (
            <Card 
              size="small" 
              type="inner" 
              title={<span className="text-xs font-bold text-gray-500 uppercase">Live Studio Availability Preview ({liveAvailabilityDetails.roomName})</span>} 
              className="mb-3 bg-slate-50 border-gray-100"
            >
              <Row gutter={16} className="text-xs leading-normal">
                <Col span={8}>
                  <span className="text-gray-400 block font-medium mb-0.5">Operating Hours:</span>
                  <span className="font-semibold text-gray-800">{liveAvailabilityDetails.workingHours}</span>
                </Col>
                <Col span={8}>
                  <span className="text-gray-400 block font-medium mb-0.5">Booked Slots:</span>
                  <div className="space-y-0.5">
                    {liveAvailabilityDetails.bookedRanges.length === 0 ? (
                      <span className="text-gray-400 italic">No bookings today</span>
                    ) : (
                      liveAvailabilityDetails.bookedRanges.map((range, idx) => (
                        <Tag color="volcano" key={idx} className="text-[10px] leading-none px-1 py-0.5 !m-0 block w-fit">
                          {formatHm(range.start_time)} – {formatHm(range.end_time)}
                        </Tag>
                      ))
                    )}
                  </div>
                </Col>
                <Col span={8}>
                  <span className="text-gray-400 block font-medium mb-0.5">Availability Status:</span>
                  <Tag color={liveAvailabilityDetails.hasBookings ? 'orange' : 'green'} className="text-[10px] leading-none px-2 py-0.5 !m-0">
                    {liveAvailabilityDetails.hasBookings ? 'Partially Booked' : 'Fully Available'}
                  </Tag>
                </Col>
              </Row>
            </Card>
          )}

          {/* Dynamic Cost Preview card inside scheduling modal */}
          {roomId && (
            <Card size="small" type="inner" title={<span className="text-xs font-bold text-gray-500 uppercase">Estimated pricing preview</span>} className="mb-2.5">
              <Descriptions column={2} size="small" bordered className="text-xs">
                <Descriptions.Item label="Session Duration" span={2}>
                  {costPreview.durationHours.toFixed(2)} hrs
                </Descriptions.Item>
                <Descriptions.Item label="Actor Rate" span={2}>
                  {!costPreview.hasCharacter
                    ? 'Select character(s) to view rate'
                    : costPreview.hasRate
                    ? costPreview.actorRates.map(r => formatCost(r, selectedStudio?.currency) + '/hr').join(' + ')
                    : 'No negotiated rate found for some selected characters'}
                </Descriptions.Item>
                <Descriptions.Item label="Studio Rate" span={2}>
                  {selectedRoom?.hourly_cost != null
                    ? `${formatCost(selectedRoom.hourly_cost, selectedStudio?.currency)}/hr`
                    : 'Room has no hourly cost configured'}
                </Descriptions.Item>
                <Descriptions.Item label="Total Estimate" span={2}>
                  <Text strong className="text-green-700">{formatCost(costPreview.total, selectedStudio?.currency)}</Text>
                </Descriptions.Item>
              </Descriptions>
            </Card>
          )}
        </Form>
      </Modal>

      {/* FEEDBACK MODAL */}
      <Modal
        title={
          feedbackSession
            ? `Session feedback — ${
                feedbackSession.scheduled_date
                  ? dayjs(feedbackSession.scheduled_date).format('MMM D, YYYY')
                  : 'Session'
              }`
            : 'Session feedback'
        }
        open={!!feedbackSession}
        onCancel={() => setFeedbackSession(null)}
        footer={null}
        destroyOnClose
      >
        <Form<FeedbackFormValues> form={feedbackForm} layout="vertical" onFinish={handleFeedbackSubmit}>
          <Row gutter={16}>
            <Col xs={24} sm={12}>
              <Form.Item name="actual_duration" label="Actual duration (minutes)">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item name="retake_count" label="Retake count">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} sm={12}>
              <Form.Item name="complexity_level" label="Complexity level">
                <Select
                  allowClear
                  placeholder="Select complexity"
                  options={[
                    { value: 'Low', label: 'Low' },
                    { value: 'Medium', label: 'Medium' },
                    { value: 'High', label: 'High' },
                  ]}
                />
              </Form.Item>
            </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="performance_score" label="Performance score (1-5)">
                  <Slider min={1} max={5} step={1} />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item name="sync_difficulty" label="Sync difficulty">
              <Select
                allowClear
                placeholder="Select difficulty"
                options={[
                  { value: 'None', label: 'None' },
                  { value: 'Easy', label: 'Easy' },
                  { value: 'Moderate', label: 'Moderate' },
                  { value: 'Difficult', label: 'Difficult' },
                ]}
              />
            </Form.Item>
            <Form.Item name="notes" label="Notes">
              <TextArea rows={2} />
            </Form.Item>
            <Form.Item className="mb-0 flex justify-end">
              <Space>
                <Button onClick={() => setFeedbackSession(null)}>Cancel</Button>
                <Button type="primary" htmlType="submit" loading={feedbackMutation.isLoading}>
                  Save feedback
                </Button>
              </Space>
            </Form.Item>
          </Form>
        </Modal>

      {/* RECORD DIALOGUES MODAL (COMPLETION WORKFLOW) */}
      {trackerSession && (
        <DialogueCompletionTracker
          open={!!trackerSession}
          session={trackerSession}
          sessions={sessions}
          assetId={assetId}
          onClose={() => {
            setTrackerSession(null);
            // Re-fetch project/dialogues stats so the entire system is instantly synchronized
            queryClient.invalidateQueries(['recording-sessions', jobId]);
            queryClient.invalidateQueries(['job-episode-maps']);
            queryClient.invalidateQueries(['script-asset', assetId]);
          }}
        />
      )}
    </ProjectShell>
  );
};

export default Schedule;