import React, { useState, useMemo } from 'react';
import { Alert, Empty, Skeleton, Space, Tag, Typography, Input, Select, Modal, message, Form } from 'antd';
import { SearchOutlined, LockOutlined, ExclamationCircleOutlined } from '@ant-design/icons';
import { useProjectId } from '@hooks/useProjectId';
import { useJobContext } from '@hooks/useJobContext';
import { useCastingBoard } from '@hooks/useCastingBoard';
import { useAuth } from '../../contexts/AuthContext';
import { ProjectShell } from '@components/ProjectShell';
import CastingCharacterRow from './CastingCharacterRow';
import { ScheduleModal } from '../Schedule/ScheduleModal';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import { apiInstance } from '@utils';
import dayjs, { Dayjs } from 'dayjs';
import type { Studio, StudioRoom, JobCasting, AvailabilitySlot } from '../../types/dubbing';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

const formatHm = (value: string | null | undefined) => (value ? value.slice(0, 5) : '—');
const AVAILABILITY_WINDOW_DAYS = 13;

const Casting = () => {
  const projectId = useProjectId();
  const jobContext = useJobContext(projectId);
  const { jobId, assetId } = jobContext;
  const { canManageCasting } = useAuth();
  const queryClient = useQueryClient();

  const board = useCastingBoard(jobId, assetId);

  // Search and Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [castStatusFilter, setCastStatusFilter] = useState('all');

  // Scheduling Modal State
  const [form] = Form.useForm();
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [selectedCastingIds, setSelectedCastingIds] = useState<string[]>([]);
  const [studioId, setStudioId] = useState<string | undefined>(undefined);
  const [roomId, setRoomId] = useState<string | undefined>(undefined);

  const startDate = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const endDate = useMemo(() => dayjs().add(AVAILABILITY_WINDOW_DAYS, 'day').format('YYYY-MM-DD'), []);

  // Scheduling Queries
  const { data: studios = [], isLoading: studiosLoading } = useQuery<Studio[]>(
    ['studios'], 
    () => apiInstance.get<any, Studio[]>('dubbing/studio/')
  );

  const { data: rooms = [], isLoading: roomsLoading } = useQuery<StudioRoom[]>(
    ['studio-rooms', studioId],
    () => apiInstance.get<any, StudioRoom[]>(`dubbing/studio-room/?studio=${studioId}`),
    { enabled: !!studioId }
  );

  const { data: allRooms = [] } = useQuery<StudioRoom[]>(
    ['all-rooms'],
    () => apiInstance.get<any, StudioRoom[]>('dubbing/studio-room/')
  );

  const { data: availability = [] } = useQuery<AvailabilitySlot[]>(
    ['room-availability', roomId, startDate, endDate],
    () => apiInstance.get<any, AvailabilitySlot[]>(`dubbing/studio-room/${roomId}/availability/?start_date=${startDate}&end_date=${endDate}`),
    { enabled: !!roomId }
  );

  const { data: jobCastings = [] } = useQuery<JobCasting[]>(
    ['job-castings', jobId],
    () => apiInstance.get<any, JobCasting[]>(`dubbing/job-casting/?job=${jobId}`),
    { enabled: !!jobId }
  );

  const characterMap = useMemo(
    () => new Map((board.rows || []).map((r) => [r.character.id, r.character.name])),
    [board.rows]
  );
  const actorMap = useMemo(() => new Map((board.actors || []).map((a) => [a.id, a.name])), [board.actors]);

  const selectedRoom = useMemo(() => allRooms.find((r) => r.id === roomId), [allRooms, roomId]);
  const selectedStudio = useMemo(() => studios.find((s) => s.id === studioId), [studios, studioId]);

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
          const actorObj = (board.actors || []).find((a) => a.id === casting.actor);
          rate = actorObj?.cost_per_hour ?? null;
        }
        const rateNum = rate != null ? Number(rate) : 0;
        actorRates.push(rateNum);
        actorCost += rateNum * durationHours;
        if (rate == null) hasRate = false;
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
  }, [jobCastings, selectedCastingIds, watchedStart, watchedEnd, selectedRoom, board.actors]);

  const liveAvailabilityDetails = useMemo(() => {
    if (!watchedDate || !roomId) return null;
    const selectedDateStr = (watchedDate as Dayjs).format('YYYY-MM-DD');
    const daySlot = availability.find((slot) => slot.date === selectedDateStr);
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

  const checkConflictsMutation = useMutation<any, Error, any>(
    (payload) => apiInstance.post('dubbing/studio-booking/check-conflicts/', payload)
  );

  const scheduleSessionMutation = useMutation<any, Error, any>(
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

  const handleStudioChange = (value?: string) => {
    setStudioId(value);
    setRoomId(undefined);
    form.setFieldsValue({ room_id: undefined });
  };

  const handleFinish = (values: any) => {
    if (!roomId) {
      message.error('Please select a studio and room.');
      return;
    }
    if (!values.end_time.isAfter(values.start_time)) {
      message.error('End time must be strictly after start time.');
      return;
    }
    const today = dayjs().startOf('day');
    if (values.booking_date.isSame(today, 'day') && values.start_time.isBefore(dayjs())) {
      message.error('Cannot schedule a session starting in the past today.');
      return;
    }
    const selectedDateStr = values.booking_date.format('YYYY-MM-DD');
    const daySlot = availability.find((slot) => slot.date === selectedDateStr);
    if (!daySlot) {
      message.error('Selected room has no configured availability on this day of the week.');
      return;
    }

    let primaryActor: string | undefined = undefined;
    let primaryCharacter: string | undefined = undefined;
    if (values.job_casting_ids && values.job_casting_ids.length > 0) {
      const primaryCasting = jobCastings.find((jc) => jc.id === values.job_casting_ids[0]);
      if (primaryCasting) {
        primaryActor = primaryCasting.actor;
        primaryCharacter = primaryCasting.character;
      }
    }

    const serializedCastings = `Ensemble Castings: ${values.job_casting_ids.join(',')}`;
    const combinedNotes = values.notes ? `${serializedCastings}\n${values.notes}` : serializedCastings;

    const payload = {
      room: roomId,
      booking_date: values.booking_date.format('YYYY-MM-DD'),
      start_time: values.start_time.format('HH:mm:00'),
      end_time: values.end_time.format('HH:mm:00'),
      job: jobId as string,
      actor: primaryActor || undefined,
      character: primaryCharacter || undefined,
      notes: combinedNotes,
      session_id: undefined,
    };

    checkConflictsMutation.mutate(payload, {
      onSuccess: (res: any) => {
        const conflicts = res?.conflicts || [];
        if (conflicts.length > 0) {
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
                    {conflicts.map((c: string, i: number) => (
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

  const openScheduleModalForCasting = (castingId: string) => {
    setStudioId(undefined);
    setRoomId(undefined);
    form.resetFields();
    form.setFieldsValue({
      booking_date: dayjs(),
      start_time: dayjs('10:00', 'HH:mm'),
      end_time: dayjs('14:00', 'HH:mm'),
      job_casting_ids: [castingId],
    });
    setSelectedCastingIds([castingId]);
    setIsScheduleModalOpen(true);
  };

  const contextReady = !!jobId && !!assetId;
  const isLoading = jobContext.isLoading || (contextReady && board.isLoading);
  const isError = jobContext.isError || (contextReady && board.isError);

  // Client-side filtering logic
  const filteredRows = useMemo(() => {
    let list = [...(board.rows || [])];

    // 1. Cast Status Filter
    if (castStatusFilter !== 'all') {
      if (castStatusFilter === 'assigned') {
        list = list.filter((row) => row.reuseStatus?.already_cast);
      } else if (castStatusFilter === 'unassigned') {
        list = list.filter((row) => !row.reuseStatus?.already_cast);
      } else if (castStatusFilter === 'suggested') {
        // Suggestion exists but character is not yet cast
        list = list.filter((row) => !!row.suggestion?.suggested_actor_id && !row.reuseStatus?.already_cast);
      }
    }

    // 2. Search Query (Matches character name, cast actor name, or suggested actor name)
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((row) => {
        const charName = row.character.name.toLowerCase();
        // Resolve cast actor name
        const castActorId = row.reuseStatus?.cast_actor_id;
        const foundActor = castActorId ? board.actors.find((actor) => actor.id === castActorId) : null;
        const castActorName = foundActor ? foundActor.name : (row.reuseStatus?.continuity_actor_name || '');
        const castName = castActorName.toLowerCase();
        const sugName = (row.suggestion?.suggested_actor_name || '').toLowerCase();

        return charName.includes(q) || castName.includes(q) || sugName.includes(q);
      });
    }

    return list;
  }, [board.rows, board.actors, searchQuery, castStatusFilter]);

  return (
    <ProjectShell projectId={projectId} activeTab="casting">
      {isLoading && <Skeleton active paragraph={{ rows: 6 }} />}

      {!isLoading && isError && (
        <Alert
          type="warning"
          showIcon
          message="Couldn't load the casting board"
          description="The backend may not be reachable, or this project doesn't have casting data yet."
        />
      )}

      {!isLoading && !isError && !contextReady && (
        <Alert
          type="warning"
          showIcon
          message="No asset resolved for this project"
          description="This project doesn't have a script asset to cast characters against yet."
        />
      )}

      {!isLoading && !isError && contextReady && (
        <>
          {!canManageCasting && (
            <Alert
              type="info"
              icon={<LockOutlined />}
              message="Read-only view"
              description="You can view casting information but cannot make changes. Contact a manager to assign or change actors."
              className="mb-4"
              showIcon
            />
          )}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-3.5">
            <div>
              <Title level={4} className="!mb-0">
                Casting Board
              </Title>
              <Text className="text-xs font-semibold text-gray-500">
                {board.castCount} of {board.totalCount} characters cast
              </Text>
            </div>
            {board.hasContinuityHistory ? (
              <Space wrap size={4}>
                <Tag color="green" className="text-[10px] leading-none px-2 py-0.5 !m-0">Assigned: {board.castCount}</Tag>
                <Tag color="orange" className="text-[10px] leading-none px-2 py-0.5 !m-0">Remaining: {board.leftCount}</Tag>
              </Space>
            ) : (
              board.rows.length > 0 && (
                <Tag className="text-[10px] leading-none px-2 py-0.5">No previous castings available for this job</Tag>
              )
            )}
          </div>

          {/* HIGH DENSITY TOOLBAR LINE */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3.5 mb-3 bg-white p-3 rounded-xl border border-gray-100 shadow-xs">
            <div className="flex flex-wrap items-center gap-2 flex-1 w-full sm:w-auto text-xs">
              <Input
                prefix={<SearchOutlined className="text-gray-400" />}
                placeholder="Search character or actor name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                allowClear
                size="small"
                style={{ width: 220 }}
              />
              <Select
                value={castStatusFilter}
                onChange={setCastStatusFilter}
                size="small"
                style={{ width: 140 }}
                placeholder="Cast Status"
              >
                <Option value="all">All Cast Statuses</Option>
                <Option value="assigned">Assigned</Option>
                <Option value="unassigned">Unassigned</Option>
                <Option value="suggested">Suggested</Option>
              </Select>
              <Tag color="blue" className="!m-0 text-xs font-semibold px-2 py-0.5 shrink-0">
                {filteredRows.length} characters
              </Tag>
            </div>
          </div>

          {filteredRows.length === 0 ? (
            <Empty description="No matching characters found." />
          ) : (
            <div className="space-y-2">
              {filteredRows.map((row) => (
                <CastingCharacterRow
                  key={row.character.id}
                  row={row}
                  actors={board.actors}
                  jobId={jobId as string}
                  isAssigning={board.assigningCharacterId === row.character.id}
                  isUnassigning={board.unassigningCharacterId === row.character.id}
                  hasAssignError={board.assignErrorCharacterId === row.character.id}
                  onAssign={board.assign}
                  onUnassign={board.unassign}
                  onSchedule={openScheduleModalForCasting}
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* REUSED SCHEDULING MODAL */}
      <ScheduleModal
        open={isScheduleModalOpen}
        onCancel={() => setIsScheduleModalOpen(false)}
        form={form}
        editingSession={null}
        jobCastings={jobCastings}
        characterMap={characterMap}
        actorMap={actorMap}
        studios={studios}
        studiosLoading={studiosLoading}
        rooms={rooms}
        roomsLoading={roomsLoading}
        studioId={studioId}
        roomId={roomId}
        handleStudioChange={handleStudioChange}
        setRoomId={setRoomId}
        selectedCastingIds={selectedCastingIds}
        setSelectedCastingIds={setSelectedCastingIds}
        liveAvailabilityDetails={liveAvailabilityDetails}
        costPreview={costPreview}
        confirmLoading={checkConflictsMutation.isLoading || scheduleSessionMutation.isLoading}
        onFinish={handleFinish}
        selectedStudio={selectedStudio}
        selectedRoom={selectedRoom}
      />
    </ProjectShell>
  );
};

export default Casting;
