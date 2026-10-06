import React, { useState, useMemo, useEffect } from 'react';
import {
  Alert,
  Skeleton,
  Table,
  Typography,
  Button,
  Modal,
  Form,
  Input,
  InputNumber,
  Select,
  message,
  Popconfirm,
  Tabs,
  Badge,
  DatePicker,
  Row,
  Col,
  Card,
  Space,
  Statistic,
  Tag,
  Empty,
} from 'antd';
import { EditableTimePicker } from '../components/EditableTimePicker/EditableTimePicker';
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  CalendarOutlined,
  UnorderedListOutlined,
  ClockCircleOutlined,
  EnvironmentOutlined,
  GlobalOutlined,
  UserOutlined,
  DollarOutlined,
  InfoCircleOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  ExclamationCircleOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import dayjs from 'dayjs';
import { apiInstance } from '@utils';
import { useRouter } from 'next/router';
import type { Studio, StudioRoom, RoomAvailability, StudioBooking, JobEpisodeMap } from '../types/dubbing';
import UnifiedStudioCalendar from '../components/UnifiedStudioCalendar/UnifiedStudioCalendar';
import StudioAvailabilitySummary from '../components/StudioAvailabilitySummary/StudioAvailabilitySummary';
import { MASTER_TIMEZONES } from '../utils/timezones';
import { dedupeAvailabilityByWeekday, getAvailabilityForDate, timeToMinutes } from '../utils/schedulingUtils';
import { formatCost, getCurrencySymbol } from '../utils/currency';
import { useAuth } from '../contexts/AuthContext';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;
const { TextArea } = Input;

export default function StudiosPage() {
  const { canManageStudios, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<'calendar' | 'list'>('list');

  // Load from sessionStorage on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedMode = sessionStorage.getItem('studios_view_mode') as 'calendar' | 'list' | null;
      if (savedMode === 'calendar' || savedMode === 'list') {
        setViewMode(savedMode);
      }
    }
  }, []);

  // Save to sessionStorage when viewMode changes
  const handleViewModeChange = (mode: 'calendar' | 'list') => {
    setViewMode(mode);
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('studios_view_mode', mode);
    }
  };

  const [selectedStudioId, setSelectedStudioId] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);

  // Modals state
  const [isStudioModalOpen, setIsStudioModalOpen] = useState(false);
  const [editingStudio, setEditingStudio] = useState<Studio | null>(null);
  const [studioForm] = Form.useForm();

  const [isRoomModalOpen, setIsRoomModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<StudioRoom | null>(null);
  const [roomForm] = Form.useForm();

  const [isAvailabilityModalOpen, setIsAvailabilityModalOpen] = useState(false);
  const [editingAvailability, setEditingAvailability] = useState<RoomAvailability | null>(null);
  const [availabilityForm] = Form.useForm();

  const [isBookingModalOpen, setIsBookingModalOpen] = useState(false);
  const [editingBooking, setEditingBooking] = useState<StudioBooking | null>(null);
  const [bookingForm] = Form.useForm();
  
  // Realtime Booking validation context
  const [bookingDateContext, setBookingDateContext] = useState<string | null>(null);
  const [costPreview, setCostPreview] = useState<{ duration: number; totalCost: number } | null>(null);

  // Data fetching
  const { data: studios = [], isLoading: studiosLoading } = useQuery<Studio[]>(
    ['studios'],
    () => apiInstance.get<any, Studio[]>('dubbing/studio/'),
    { enabled: !authLoading && canManageStudios }
  );

  const { data: allRooms = [], isLoading: roomsLoading } = useQuery<StudioRoom[]>(
    ['all-rooms'],
    () => apiInstance.get<any, StudioRoom[]>('dubbing/studio-room/'),
    { enabled: !authLoading && canManageStudios }
  );

  const { data: allAvailability = [], isLoading: availabilityLoading } = useQuery<RoomAvailability[]>(
    ['all-availability'],
    () => apiInstance.get<any, RoomAvailability[]>('dubbing/room-availability/'),
    { enabled: !authLoading && canManageStudios }
  );

  const { data: allBookings = [], isLoading: bookingsLoading } = useQuery<StudioBooking[]>(
    ['all-bookings'],
    () => apiInstance.get<any, StudioBooking[]>('dubbing/studio-booking/'),
    { enabled: !authLoading && canManageStudios }
  );

  // Fetch job episode maps to resolve project info on booking cards
  const { data: jobEpisodeMaps = [] } = useQuery<JobEpisodeMap[]>(
    ['job-episode-maps'],
    () => apiInstance.get<any, JobEpisodeMap[]>('dubbing/job-episode-map/'),
    { enabled: !authLoading && canManageStudios }
  );

  // Default selection
  useEffect(() => {
    if (studios.length > 0 && !selectedStudioId) {
      setSelectedStudioId(studios[0].id);
    }
  }, [studios, selectedStudioId]);

  const selectedStudio = useMemo(() => studios.find(s => s.id === selectedStudioId) || null, [studios, selectedStudioId]);
  const studioRooms = useMemo(() => allRooms.filter(r => r.studio === selectedStudioId), [allRooms, selectedStudioId]);
  
  // Keep selectedRoomId in sync with tabs or select first room if none selected
  useEffect(() => {
    if (studioRooms.length > 0 && (!selectedRoomId || !studioRooms.some(r => r.id === selectedRoomId))) {
      setSelectedRoomId(studioRooms[0].id);
    }
  }, [studioRooms, selectedRoomId]);

  const selectedRoom = useMemo(() => studioRooms.find(r => r.id === selectedRoomId) || null, [studioRooms, selectedRoomId]);

  // Mutations: Studio
  const saveStudio = useMutation(
    (values: any) => {
      const payload = {
        ...values,
        operating_start: values.operating_start ? values.operating_start.format('HH:mm:00') : null,
        operating_end: values.operating_end ? values.operating_end.format('HH:mm:00') : null,
      };
      if (editingStudio) {
        return apiInstance.patch(`dubbing/studio/${editingStudio.id}/`, payload);
      }
      return apiInstance.post('dubbing/studio/', payload);
    },
    {
      onSuccess: () => {
        message.success(`Studio ${editingStudio ? 'updated' : 'added'}`);
        queryClient.invalidateQueries(['studios']);
        setIsStudioModalOpen(false);
      }
    }
  );

  const deleteStudio = useMutation(
    (id: string) => apiInstance.delete(`dubbing/studio/${id}/`),
    {
      onSuccess: (_, id) => {
        message.success('Studio deleted');
        queryClient.invalidateQueries(['studios']);
        if (selectedStudioId === id) setSelectedStudioId(null);
      }
    }
  );

  // Mutations: Room
  const saveRoom = useMutation(
    (values: any) => {
      const payload = { ...values, studio: selectedStudioId };
      if (editingRoom) {
        return apiInstance.patch(`dubbing/studio-room/${editingRoom.id}/`, payload);
      }
      return apiInstance.post('dubbing/studio-room/', payload);
    },
    {
      onSuccess: () => {
        message.success(`Room ${editingRoom ? 'updated' : 'added'}`);
        queryClient.invalidateQueries(['all-rooms']);
        setIsRoomModalOpen(false);
      }
    }
  );

  const deleteRoom = useMutation(
    (id: string) => apiInstance.delete(`dubbing/studio-room/${id}/`),
    {
      onSuccess: (_, id) => {
        message.success('Room deleted');
        queryClient.invalidateQueries(['all-rooms']);
        if (selectedRoomId === id) setSelectedRoomId(null);
      }
    }
  );

  // Mutations: Availability
  const saveAvailability = useMutation(
    (values: any) => {
      const payload = {
        room: selectedRoomId,
        day_of_week: values.day_of_week,
        start_time: values.start_time.format('HH:mm:00'),
        end_time: values.end_time.format('HH:mm:00'),
      };
      if (editingAvailability) {
        return apiInstance.patch(`dubbing/room-availability/${editingAvailability.id}/`, payload);
      }
      return apiInstance.post('dubbing/room-availability/', payload);
    },
    {
      onSuccess: () => {
        message.success('Availability saved');
        queryClient.invalidateQueries(['all-availability']);
        setIsAvailabilityModalOpen(false);
      }
    }
  );

  const deleteAvailability = useMutation(
    (id: string) => apiInstance.delete(`dubbing/room-availability/${id}/`),
    {
      onSuccess: () => {
        message.success('Availability deleted');
        queryClient.invalidateQueries(['all-availability']);
      }
    }
  );

  // Mutations: Booking
  const saveBooking = useMutation(
    (values: any) => {
      const start = values.start_time;
      const end = values.end_time;
      const durationHours = end.diff(start, 'minute') / 60;
      const totalCost = durationHours * (selectedStudio?.hourly_rate ?? 0);

      // Resolve matching JobEpisodeMap to set job/episode
      const selectedJem = jobEpisodeMaps.find(jem => jem.id === values.job_episode_map_id);

      const payload = {
        room: selectedRoomId,
        booking_date: values.booking_date.format('YYYY-MM-DD'),
        start_time: values.start_time.format('HH:mm:00'),
        end_time: values.end_time.format('HH:mm:00'),
        booking_status: values.booking_status,
        notes: values.notes,
        duration_hours: durationHours,
        total_cost: totalCost,
        job: selectedJem ? selectedJem.job : null,
        episode: selectedJem ? selectedJem.episode : null,
      };
      if (editingBooking) {
        return apiInstance.patch(`dubbing/studio-booking/${editingBooking.id}/`, payload);
      }
      return apiInstance.post('dubbing/studio-booking/', payload);
    },
    {
      onSuccess: () => {
        message.success('Booking saved');
        queryClient.invalidateQueries(['all-bookings']);
        setIsBookingModalOpen(false);
      },
      onError: (err: any) => {
        message.error(`Booking failed: ${err.message || 'Unknown error'}`);
      }
    }
  );

  const deleteBooking = useMutation(
    (id: string) => apiInstance.delete(`dubbing/studio-booking/${id}/`),
    {
      onSuccess: () => {
        message.success('Booking deleted successfully.');
        queryClient.invalidateQueries(['all-bookings']);
      }
    }
  );

  const confirmDeleteStudio = (studio: Studio) => {
    Modal.confirm({
      title: `Delete Studio "${studio.name}"?`,
      icon: <ExclamationCircleOutlined className="text-red-500" />,
      content: (
        <div className="space-y-2 text-xs text-gray-700 leading-relaxed">
          <Paragraph type="danger" className="font-bold !m-0">
            This action cannot be undone.
          </Paragraph>
          <p>This will permanently remove:</p>
          <ul className="pl-4 list-disc font-medium space-y-0.5">
            <li>Studio Profile & Billing config</li>
            <li>All associated Booths / Rooms</li>
            <li>All Room Availability calendars</li>
            <li>All Studio bookings & calendar slots</li>
            <li>Dependent dashboard metrics</li>
          </ul>
        </div>
      ),
      okText: 'Delete',
      okType: 'danger',
      cancelText: 'Cancel',
      okButtonProps: { className: 'bg-red-600 hover:bg-red-700 font-bold border-0 rounded text-white' },
      cancelButtonProps: { className: 'rounded font-bold' },
      onOk: () => {
        deleteStudio.mutate(studio.id);
      },
    });
  };

  const confirmDeleteRoom = (room: StudioRoom) => {
    Modal.confirm({
      title: `Delete Room "${room.room_name}"?`,
      icon: <ExclamationCircleOutlined className="text-red-500" />,
      content: (
        <div className="space-y-2 text-xs text-gray-700 leading-relaxed">
          <Paragraph type="danger" className="font-bold !m-0">
            This action cannot be undone.
          </Paragraph>
          <p>This will permanently remove:</p>
          <ul className="pl-4 list-disc font-medium space-y-0.5">
            <li>Booth profile details</li>
            <li>All weekly availability records</li>
            <li>All scheduled bookings inside this room</li>
          </ul>
        </div>
      ),
      okText: 'Delete',
      okType: 'danger',
      cancelText: 'Cancel',
      okButtonProps: { className: 'bg-red-600 hover:bg-red-700 font-bold border-0 rounded text-white' },
      cancelButtonProps: { className: 'rounded font-bold' },
      onOk: () => {
        deleteRoom.mutate(room.id);
      },
    });
  };

  const confirmDeleteBooking = (booking: StudioBooking) => {
    Modal.confirm({
      title: 'Delete Studio Booking?',
      icon: <ExclamationCircleOutlined className="text-red-500" />,
      content: (
        <div className="space-y-2 text-xs text-gray-700 leading-relaxed">
          <Paragraph type="danger" className="font-bold !m-0">
            This action cannot be undone.
          </Paragraph>
          <p>This will permanently remove the reserved calendar slot and cost tracking statistics.</p>
        </div>
      ),
      okText: 'Delete',
      okType: 'danger',
      cancelText: 'Cancel',
      okButtonProps: { className: 'bg-red-600 hover:bg-red-700 font-bold border-0 rounded text-white' },
      cancelButtonProps: { className: 'rounded font-bold' },
      onOk: () => {
        deleteBooking.mutate(booking.id);
      },
    });
  };

  // Derived data for Calendar
  const calendarBookings = useMemo(() => {
    return allBookings.map(b => {
      const room = allRooms.find(r => r.id === b.room);
      const studio = studios.find(s => s.id === room?.studio);
      const jem = jobEpisodeMaps.find(j => j.job === b.job && j.episode === b.episode);
      return {
        id: b.id,
        roomId: b.room,
        studioName: studio?.name || 'Unknown Studio',
        roomName: room?.room_name || 'Unknown Room',
        startTime: b.start_time.substring(0, 5),
        endTime: b.end_time.substring(0, 5),
        bookingDate: b.booking_date,
        notes: jem ? `${jem.series_name} — ${jem.season_number != null ? `S${jem.season_number} · ` : ''}Ep.${jem.episode_number} (${jem.language_name})` : b.notes,
        timeZone: studio?.time_zone,
      };
    });
  }, [allBookings, allRooms, studios, jobEpisodeMaps]);

  const calendarStudios = useMemo(() => {
    return studios.map(s => ({
      id: s.id,
      name: s.name,
      rooms: allRooms.filter(r => r.studio === s.id).map(r => ({
        id: r.id,
        name: r.room_name,
        type: r.room_type,
        bookings: calendarBookings.filter(b => b.roomId === r.id)
      }))
    }));
  }, [studios, allRooms, calendarBookings]);

  // Handle Form opens
  const openStudioModal = (studio?: Studio) => {
    setEditingStudio(studio || null);
    if (studio) {
      studioForm.setFieldsValue({
        ...studio,
        operating_start: studio.operating_start ? dayjs(studio.operating_start, 'HH:mm:ss') : null,
        operating_end: studio.operating_end ? dayjs(studio.operating_end, 'HH:mm:ss') : null,
      });
    } else {
      studioForm.resetFields();
      studioForm.setFieldsValue({
        time_zone: 'Asia/Kolkata',
        currency: 'INR'
      });
    }
    setIsStudioModalOpen(true);
  };

  const openRoomModal = (room?: StudioRoom) => {
    setEditingRoom(room || null);
    if (room) {
      roomForm.setFieldsValue(room);
    } else {
      roomForm.resetFields();
      roomForm.setFieldsValue({ room_type: 'Dubbing Booth', capacity: 2, status: 1 });
    }
    setIsRoomModalOpen(true);
  };

  const openAvailabilityModal = (avail?: RoomAvailability) => {
    setEditingAvailability(avail || null);
    if (avail) {
      availabilityForm.setFieldsValue({
        day_of_week: avail.day_of_week,
        start_time: dayjs(avail.start_time, 'HH:mm:ss'),
        end_time: dayjs(avail.end_time, 'HH:mm:ss'),
      });
    } else {
      availabilityForm.resetFields();
    }
    setIsAvailabilityModalOpen(true);
  };

  const openBookingModal = (roomId: string, booking?: StudioBooking, date?: Date) => {
    setSelectedRoomId(roomId);
    setEditingBooking(booking || null);
    const hourlyRate = selectedStudio?.hourly_rate ?? 0;
    
    if (booking) {
      // Find matching JobEpisodeMap to pre-fill Select
      const matchingJem = jobEpisodeMaps.find(jem => jem.job === booking.job && jem.episode === booking.episode);
      
      bookingForm.setFieldsValue({
        booking_date: dayjs(booking.booking_date),
        start_time: dayjs(booking.start_time, 'HH:mm:ss'),
        end_time: dayjs(booking.end_time, 'HH:mm:ss'),
        booking_status: booking.booking_status,
        notes: booking.notes,
        job_episode_map_id: matchingJem ? matchingJem.id : undefined,
      });
      setBookingDateContext(booking.booking_date);
      const start = dayjs(booking.start_time, 'HH:mm:ss');
      const end = dayjs(booking.end_time, 'HH:mm:ss');
      const dur = end.diff(start, 'minute') / 60;
      setCostPreview({ duration: dur, totalCost: dur * hourlyRate });
    } else {
      bookingForm.resetFields();
      const bDate = date ? dayjs(date) : dayjs();
      bookingForm.setFieldsValue({
        booking_date: bDate,
        booking_status: 'tentative',
        start_time: dayjs('10:00', 'HH:mm'),
        end_time: dayjs('14:00', 'HH:mm'),
      });
      setBookingDateContext(bDate.format('YYYY-MM-DD'));
      setCostPreview({ duration: 4, totalCost: 4 * hourlyRate });
    }
    setIsBookingModalOpen(true);
  };

  const roomAvailability = useMemo(() => {
    return allAvailability.filter(a => a.room === selectedRoomId);
  }, [allAvailability, selectedRoomId]);

  const roomBookings = useMemo(() => {
    return allBookings.filter(b => b.room === selectedRoomId);
  }, [allBookings, selectedRoomId]);

  // LIGHTWEIGHT ROOM OPERATIONAL ANALYTICS HELPERS
  const getRoomMetrics = (roomId: string, bookings: StudioBooking[]) => {
    const todayStr = dayjs().format('YYYY-MM-DD');
    const currentTimeStr = dayjs().format('HH:mm:ss');

    // Filter room bookings (ignore cancelled)
    const roomB = bookings.filter(b => b.room === roomId && b.booking_status !== 'cancelled');

    // Today's bookings
    const todayBookings = roomB.filter(b => b.booking_date === todayStr);

    // Hours Booked Today
    const hoursBookedToday = todayBookings.reduce((sum, b) => sum + Number(b.duration_hours || 0), 0);

    // Current real-time status
    let currentStatus = 'Available';
    let statusColor: 'success' | 'error' | 'warning' | 'default' = 'success';

    const activeBooking = todayBookings.find(b => {
      const start = b.start_time;
      const end = b.end_time;
      return currentTimeStr >= start && currentTimeStr <= end;
    });

    if (activeBooking) {
      if (activeBooking.notes?.toLowerCase().includes('maintenance') || activeBooking.notes?.toLowerCase().includes('repair')) {
        currentStatus = 'Maintenance';
        statusColor = 'warning';
      } else {
        currentStatus = 'Occupied';
        statusColor = 'error';
      }
    }

    // Next Booking (today or future)
    const futureBookings = roomB
      .filter(b => {
        if (b.booking_date > todayStr) return true;
        if (b.booking_date === todayStr) {
          return b.start_time > currentTimeStr;
        }
        return false;
      })
      .sort((a, b) => {
        if (a.booking_date !== b.booking_date) {
          return a.booking_date.localeCompare(b.booking_date);
        }
        return a.start_time.localeCompare(b.start_time);
      });

    const nextBooking = futureBookings[0] || null;

    return {
      todaySessionsCount: todayBookings.length,
      hoursBookedToday,
      currentStatus,
      statusColor,
      nextBooking,
    };
  };

  const getStatusBadgeColor = (status: string) => {
    switch (status.toLowerCase()) {
      case 'confirmed':
      case 'completed':
      case 'available':
        return 'green';
      case 'occupied':
        return 'red';
      case 'tentative':
      case 'planned':
        return 'blue';
      case 'cancelled':
        return 'default';
      case 'maintenance':
        return 'orange';
      default:
        return 'blue';
    }
  };

  if (studiosLoading || roomsLoading || availabilityLoading || bookingsLoading) {
    return <Skeleton active paragraph={{ rows: 10 }} />;
  }

  if (!canManageStudios) {
    return null;
  }

  return (
    <div className="space-y-3.5">
      {/* HEADER SECTION */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3.5 bg-white p-4 rounded-xl border border-gray-100 shadow-sm">
        <div>
          <Title level={3} className="!m-0 tracking-tight font-bold text-gray-900">Studios & Booking Rooms</Title>
          <Text type="secondary" className="text-xs">Schedule and coordinate recordings across localized studios and sound-booths.</Text>
        </div>
        <Space>
          <Button 
            type={viewMode === 'calendar' ? 'primary' : 'default'} 
            icon={<CalendarOutlined />} 
            onClick={() => handleViewModeChange('calendar')}
            className="font-semibold"
          >
            Calendar View
          </Button>
          <Button 
            type={viewMode === 'list' ? 'primary' : 'default'} 
            icon={<UnorderedListOutlined />} 
            onClick={() => handleViewModeChange('list')}
            className="font-semibold"
          >
            List Management
          </Button>
        </Space>
      </div>

      {viewMode === 'calendar' ? (
        <UnifiedStudioCalendar 
          studios={calendarStudios}
          bookings={calendarBookings}
          onSlotClick={(studioId, roomId, date) => {
            setSelectedStudioId(studioId);
            openBookingModal(roomId, undefined, date);
          }}
          onBookingClick={(booking) => {
            const b = allBookings.find(b => b.id === booking.id);
            if (b) openBookingModal(booking.roomId, b);
          }}
          defaultStudioName={selectedStudio?.name}
        />
      ) : (
        <Row gutter={[14, 14]}>
          {/* STUDIOS SIDEBAR LIST */}
          <Col xs={24} md={6}>
            <Card 
              size="small"
              title={<span className="text-sm font-bold text-gray-800">Local Studios</span>} 
              extra={<Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => openStudioModal()} className="text-xs">New</Button>}
              className="border-gray-100 shadow-xs h-full"
              bodyStyle={{ padding: 0 }}
            >
              <div className="max-h-[650px] overflow-auto">
                {studios.length === 0 && (
                  <div className="p-4 text-center text-gray-400 text-xs">No studios added.</div>
                )}
                {studios.map(s => {
                  const sRooms = allRooms.filter(r => r.studio === s.id);
                  const isSelected = selectedStudioId === s.id;
                  return (
                    <div 
                      key={s.id} 
                      className={`p-3 border-b border-b-gray-100 dark:border-zinc-800 cursor-pointer hover:bg-gray-50 dark:hover:bg-zinc-800 flex items-start justify-between gap-2.5 transition-all ${
                        isSelected ? 'bg-amber-50/60 border-l-4 border-l-amber-500 dark:bg-zinc-800 dark:border-zinc-700' : ''
                      }`}
                      onClick={() => {
                        setSelectedStudioId(s.id);
                        setSelectedRoomId(null);
                      }}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-sm text-gray-900 truncate block">{s.name}</span>
                          <Badge count={sRooms.length} overflowCount={9} style={{ backgroundColor: '#1677ff', fontSize: 10, height: 16, minWidth: 16, lineHeight: '16px' }} />
                        </div>
                        <div className="text-xs text-gray-500 truncate flex items-center gap-1">
                          <EnvironmentOutlined /> {s.location || 'Unknown Location'}
                        </div>
                      </div>
                      <Button 
                        type="text" 
                        size="small" 
                        icon={<EditOutlined className="text-gray-400 hover:text-amber-500" />} 
                        onClick={(e) => { e.stopPropagation(); openStudioModal(s); }} 
                      />
                    </div>
                  );
                })}
              </div>
            </Card>
          </Col>

          {/* ROOMS MANAGEMENT WORKSPACE */}
          <Col xs={24} md={18}>
            {selectedStudio ? (
              <div className="space-y-3.5">
                {/* 1. STUDIO SUMMARY HEADER (OVERVIEW BANNER) */}
                <Card 
                  size="small"
                  className="bg-slate-50 border-slate-200/60 shadow-xs"
                  bodyStyle={{ padding: '16px' }}
                >
                  <div className="flex flex-col md:flex-row justify-between items-start gap-4">
                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-bold text-gray-900 !m-0">{selectedStudio.name}</h2>
                        <Tag color="blue" icon={<GlobalOutlined />} className="text-xs font-semibold">{selectedStudio.time_zone || 'Asia/Kolkata'}</Tag>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-1.5">
                        <div>
                          <span className="text-[10px] text-gray-400 uppercase font-bold block">Location</span>
                          <span className="text-xs font-semibold text-gray-800 flex items-center gap-1 mt-0.5">
                            <EnvironmentOutlined className="text-blue-500" /> {selectedStudio.location || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-gray-400 uppercase font-bold block">Capacity</span>
                          <span className="text-xs font-semibold text-gray-800 block mt-0.5">
                            {studioRooms.length} Active {studioRooms.length === 1 ? 'Room' : 'Rooms'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-gray-400 uppercase font-bold block">Operating Hours</span>
                          <span className="text-xs font-semibold text-gray-800 flex items-center gap-1 mt-0.5">
                            <ClockCircleOutlined className="text-purple-500" /> {selectedStudio.operating_start ? selectedStudio.operating_start.substring(0,5) : '—'} - {selectedStudio.operating_end ? selectedStudio.operating_end.substring(0,5) : '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-gray-400 uppercase font-bold block">Hourly Rate</span>
                          <span className="text-xs font-semibold text-green-700 flex items-center gap-0.5 mt-0.5">
                            <DollarOutlined /> {formatCost(Number(selectedStudio.hourly_rate || 0), selectedStudio.currency)} / hr
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-row md:flex-col gap-1.5 shrink-0 w-full md:w-auto">
                      <Button 
                        type="primary" 
                        size="small" 
                        icon={<CalendarOutlined />} 
                        onClick={() => handleViewModeChange('calendar')}
                        className="flex-1 md:flex-initial"
                      >
                        Calendar
                      </Button>
                      <Button 
                        icon={<EditOutlined />} 
                        size="small" 
                        onClick={() => openStudioModal(selectedStudio)}
                        className="flex-1 md:flex-initial"
                      >
                        Edit Details
                      </Button>
                      <Button 
                        danger 
                        icon={<DeleteOutlined />} 
                        size="small"
                        className="flex-1 md:flex-initial font-bold"
                        onClick={() => confirmDeleteStudio(selectedStudio)}
                      >
                        Delete Studio
                      </Button>
                    </div>
                  </div>
                </Card>

                {/* ROOM TABS OR EMPTY STATE */}
                <Card 
                  size="small"
                  title={<span className="text-sm font-bold text-gray-800">Manage Sound-booths & Rooms</span>}
                  extra={<Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => openRoomModal()}>Add Room</Button>}
                  className="border-gray-100 shadow-xs"
                >
                  {studioRooms.length === 0 ? (
                    <div className="py-12 flex flex-col items-center">
                      <Empty description="No rooms created for this studio yet. Add a room to schedule recordings!" />
                    </div>
                  ) : (
                    <Tabs 
                      activeKey={selectedRoomId || ''} 
                      onChange={(key) => setSelectedRoomId(key)}
                      tabPosition="top"
                      className="rooms-tabs-workspace"
                    >
                      {studioRooms.map(room => {
                        const metrics = getRoomMetrics(room.id, allBookings);
                        return (
                          <Tabs.TabPane tab={room.room_name} key={room.id}>
                            <div className="space-y-4 pt-1">
                              {/* 3 & 7. ROOM OPERATIONS ANALYTICS BAR (ALWAYS VISIBLE) */}
                              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50/50 p-3.5 rounded-lg border border-gray-100 dark:bg-zinc-900 dark:border-zinc-800">
                                <div className="bg-white p-2.5 rounded border border-gray-100/70 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100">
                                  <span className="text-[10px] text-gray-400 dark:text-zinc-400 font-bold uppercase block">Current Status</span>
                                  <div className="flex items-center gap-1.5 mt-1">
                                    <Badge status={metrics.statusColor} />
                                    <span className="text-xs font-bold text-gray-800 dark:text-zinc-100">{metrics.currentStatus}</span>
                                  </div>
                                </div>
                                <div className="bg-white p-2.5 rounded border border-gray-100/70 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100">
                                  <span className="text-[10px] text-gray-400 dark:text-zinc-400 font-bold uppercase block">Next Booking</span>
                                  <div className="truncate text-xs font-bold text-gray-800 dark:text-zinc-100 mt-1" title={metrics.nextBooking ? `${metrics.nextBooking.booking_date} @ ${metrics.nextBooking.start_time}` : 'No upcoming bookings'}>
                                    {metrics.nextBooking ? (
                                      <span>
                                        {dayjs(metrics.nextBooking.booking_date).format('MMM D')} @ {metrics.nextBooking.start_time.substring(0,5)}
                                      </span>
                                    ) : (
                                      <span className="text-gray-400 dark:text-zinc-500 font-normal">None Scheduled</span>
                                    )}
                                  </div>
                                </div>
                                <div className="bg-white p-2.5 rounded border border-gray-100/70 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100">
                                  <span className="text-[10px] text-gray-400 dark:text-zinc-400 font-bold uppercase block">{"Today's Sessions"}</span>
                                  <span className="text-sm font-bold text-blue-600 dark:text-blue-400 block mt-0.5">{metrics.todaySessionsCount} Sessions</span>
                                </div>
                                <div className="bg-white p-2.5 rounded border border-gray-100/70 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100">
                                  <span className="text-[10px] text-gray-400 dark:text-zinc-400 font-bold uppercase block">Hours Booked Today</span>
                                  <span className="text-sm font-bold text-purple-600 dark:text-purple-400 block mt-0.5">{metrics.hoursBookedToday.toFixed(1)} hrs</span>
                                </div>
                              </div>

                              {/* 4. BALANCED INFORMATION HIERARCHY WORKSPACE */}
                              <Row gutter={14}>
                                {/* LEFT WORKSPACE: ROOM DETAILS & WEEKLY AVAILABILITY */}
                                <Col xs={24} lg={11} className="space-y-3.5">
                                  {/* Room Details Card */}
                                  <Card 
                                    size="small" 
                                    title={<span className="text-xs font-bold text-gray-800 uppercase">Room Profile</span>} 
                                    extra={
                                      <Space size="middle">
                                        <Button type="text" size="small" style={{ padding: 0 }} icon={<EditOutlined className="text-gray-400 hover:text-blue-500" />} onClick={() => openRoomModal(room)} />
                                        <Button
                                          type="text"
                                          size="small"
                                          danger
                                          style={{ padding: 0 }}
                                          icon={<DeleteOutlined />}
                                          onClick={() => confirmDeleteRoom(room)}
                                        />
                                      </Space>
                                    }
                                    className="border-gray-100 shadow-xs"
                                  >
                                    <div className="grid grid-cols-2 gap-y-2 gap-x-4 text-xs">
                                      <div>
                                        <span className="text-gray-400">Booth Name:</span>
                                        <span className="font-semibold text-gray-800 block">{room.room_name}</span>
                                      </div>
                                      <div>
                                        <span className="text-gray-400">Booth Type:</span>
                                        <span className="font-semibold text-gray-800 block">{room.room_type || '—'}</span>
                                      </div>
                                      <div>
                                        <span className="text-gray-400">Microphone Capacity:</span>
                                        <span className="font-semibold text-gray-800 block">{room.capacity ? `${room.capacity} mic slots` : '—'}</span>
                                      </div>
                                      <div>
                                        <span className="text-gray-400">Default Engineer:</span>
                                        <span className="font-semibold text-gray-800 block flex items-center gap-1">
                                          <UserOutlined /> {room.default_engineer || '—'}
                                        </span>
                                      </div>
                                    </div>
                                  </Card>

                                  {/* 5. Weekly Availability Section */}
                                  <Card 
                                    size="small" 
                                    title={<span className="text-xs font-bold text-gray-800 uppercase">Weekly Availability</span>} 
                                    extra={
                                      <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openAvailabilityModal()}>+ Add Slot</Button>
                                    }
                                    className="border-gray-100 shadow-xs"
                                  >
                                    {roomAvailability.length === 0 ? (
                                      <div className="text-center py-4 text-gray-400 text-xs">No availability hours configured.</div>
                                    ) : (
                                      <div className="grid grid-cols-2 gap-2">
                                        {dedupeAvailabilityByWeekday(roomAvailability).map(avail => (
                                          <Card 
                                            key={avail.id} 
                                            size="small" 
                                            className="bg-slate-50 border-slate-100/70"
                                            bodyStyle={{ padding: '8px 10px' }}
                                          >
                                            <div className="flex justify-between items-start">
                                              <div>
                                                <span className="font-bold text-xs text-gray-800 block">{avail.day_of_week}</span>
                                                <span className="text-[10px] text-gray-500 block mt-0.5">{avail.start_time.substring(0,5)} - {avail.end_time.substring(0,5)}</span>
                                              </div>
                                              <div className="flex gap-0.5 ml-2 shrink-0">
                                                <Button size="small" type="text" style={{ padding: '0 2px', height: 'auto' }} icon={<EditOutlined className="text-gray-400 hover:text-blue-500 text-[10px]" />} onClick={() => openAvailabilityModal(avail)} />
                                                <Popconfirm title="Delete availability?" onConfirm={() => deleteAvailability.mutate(avail.id)}>
                                                  <Button size="small" type="text" style={{ padding: '0 2px', height: 'auto' }} danger icon={<DeleteOutlined className="text-[10px]" />} />
                                                </Popconfirm>
                                              </div>
                                            </div>
                                          </Card>
                                        ))}
                                      </div>
                                    )}
                                  </Card>
                                </Col>
                                
                                {/* RIGHT WORKSPACE: SCHEDULED SESSIONS */}
                                <Col xs={24} lg={13}>
                                  <Card 
                                    size="small" 
                                    title={<span className="text-xs font-bold text-gray-800 uppercase">Scheduled Sessions Bookings ({roomBookings.length})</span>} 
                                    extra={
                                      <Button type="primary" size="small" onClick={() => openBookingModal(room.id)}>+ Book Room</Button>
                                    }
                                    className="border-gray-100 shadow-xs"
                                  >
                                    <div className="max-h-[380px] overflow-auto space-y-2 pr-0.5">
                                      {roomBookings.length === 0 ? (
                                        <div className="text-center py-10 text-gray-400 text-xs">No active bookings for this booth.</div>
                                      ) : (
                                        roomBookings.map(booking => {
                                          // Resolve project details from maps using job & episode ID
                                          const jem = jobEpisodeMaps.find(j => j.job === booking.job && j.episode === booking.episode);
                                          const badgeColor = getStatusBadgeColor(booking.booking_status);
                                          return (
                                            <div 
                                              key={booking.id} 
                                              className="p-3 bg-white border border-gray-100 rounded-lg hover:border-blue-200 hover:shadow-xs transition-all flex flex-col justify-between gap-2.5"
                                            >
                                              {/* Row 1: Status, Time, Actions */}
                                              <div className="flex justify-between items-center">
                                                <Space size="small" className="flex-wrap">
                                                  <Tag color={badgeColor} className="capitalize text-[10px] leading-relaxed font-semibold px-2">
                                                    {booking.booking_status}
                                                  </Tag>
                                                  <span className="text-xs font-bold text-gray-800">
                                                    {dayjs(booking.booking_date).format('MMM D, YYYY')}
                                                  </span>
                                                  <span className="text-xs text-gray-500">
                                                    {booking.start_time.substring(0,5)} - {booking.end_time.substring(0,5)} ({booking.duration_hours?.toFixed(1)}h)
                                                  </span>
                                                </Space>
                                                <Space size={4}>
                                                  <Button size="small" type="text" style={{ padding: '0 4px' }} icon={<EditOutlined className="text-gray-400 hover:text-blue-500" />} onClick={() => openBookingModal(room.id, booking)} />
                                                  <Button
                                                    size="small"
                                                    type="text"
                                                    danger
                                                    style={{ padding: '0 4px' }}
                                                    icon={<DeleteOutlined />}
                                                    onClick={() => confirmDeleteBooking(booking)}
                                                  />
                                                </Space>
                                              </div>

                                              {/* Row 2: Rich Operational Project Info */}
                                              {jem ? (
                                                <div className="bg-white dark:bg-zinc-800 p-2 rounded border border-gray-100 dark:border-zinc-700 text-xs space-y-1 text-gray-800 dark:text-zinc-200">
                                                  <div className="flex items-center gap-1.5 flex-wrap">
                                                    <span className="font-bold text-gray-900 dark:text-zinc-100 text-xs">{jem.series_name}</span>
                                                    <Tag color="blue" className="text-[10px] leading-none !m-0">{jem.language_name}</Tag>
                                                  </div>
                                                  <div className="text-gray-500 dark:text-zinc-400 text-[11px]">
                                                    {jem.season_number != null ? `S${jem.season_number} · ` : ''}Episode {jem.episode_number}: {jem.episode_title || 'Untitled Episode'}
                                                  </div>
                                                </div>
                                              ) : (
                                                booking.notes && (
                                                  <div className="text-xs text-gray-600 dark:text-zinc-300 bg-white dark:bg-zinc-800 p-2 rounded border border-gray-200 dark:border-zinc-700 border-dashed">
                                                    {booking.notes}
                                                  </div>
                                                )
                                              )}

                                              {/* Row 3: Pricing Summary */}
                                              <div className="flex justify-between items-center pt-1 border-t border-t-gray-50 text-xs">
                                                <span className="text-gray-400">Total Cost Estimate:</span>
                                                <span className="font-bold text-green-700">
                                                  {formatCost(Number(booking.total_cost || 0), selectedStudio?.currency)}
                                                </span>
                                              </div>
                                            </div>
                                          );
                                        })
                                      )}
                                    </div>
                                  </Card>
                                </Col>
                              </Row>
                            </div>
                          </Tabs.TabPane>
                        );
                      })}
                    </Tabs>
                  )}
                </Card>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-20 bg-white border border-gray-100 rounded-xl shadow-sm text-gray-400 text-xs">
                Select or create a studio to start managing sound-booths.
              </div>
            )}
          </Col>
        </Row>
      )}

      {/* Studio Modal */}
      <Modal
        title={editingStudio ? "Edit Studio" : "Add Studio"}
        open={isStudioModalOpen}
        onCancel={() => setIsStudioModalOpen(false)}
        onOk={() => studioForm.submit()}
        confirmLoading={saveStudio.isLoading}
        destroyOnClose
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText={editingStudio ? "Save" : "Create"}
      >
        <Form form={studioForm} layout="vertical" onFinish={(v) => saveStudio.mutate(v)}>
          <Row gutter={16}>
            <Col xs={24} sm={12}><Form.Item name="name" label="Studio Name" rules={[{ required: true, message: 'Studio name is required' }]}><Input /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="location" label="Location"><Input /></Form.Item></Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} sm={12}><Form.Item name="operating_start" label="Opening Time"><EditableTimePicker className="w-full" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="operating_end" label="Closing Time"><EditableTimePicker className="w-full" /></Form.Item></Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} sm={12}>
              <Form.Item name="time_zone" label="Time Zone" rules={[{ required: true, message: 'Timezone is required' }]}>
                <Select showSearch>
                  {MASTER_TIMEZONES.map(tz => (
                    <Option key={tz.iana} value={tz.iana}>{tz.displayName}</Option>
                  ))}
                </Select>
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item name="hourly_rate" label="Hourly Rate" rules={[{ required: true, message: 'Rate is required' }]}><InputNumber min={0} className="w-full" /></Form.Item>
            </Col>
          </Row>
          <Form.Item name="currency" label="Currency">
            <Select>
              <Option value="USD">USD ($)</Option>
              <Option value="INR">INR (₹)</Option>
              <Option value="EUR">EUR (€)</Option>
              <Option value="GBP">GBP (£)</Option>
            </Select>
          </Form.Item>
          <Form.Item name="notes" label="Notes"><TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>

      {/* Room Modal */}
      <Modal
        title={editingRoom ? "Edit Room" : "Add Room"}
        open={isRoomModalOpen}
        onCancel={() => setIsRoomModalOpen(false)}
        onOk={() => roomForm.submit()}
        confirmLoading={saveRoom.isLoading}
        destroyOnClose
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText={editingRoom ? "Save" : "Create"}
      >
        <Form form={roomForm} layout="vertical" onFinish={(v) => saveRoom.mutate(v)}>
          <Form.Item name="room_name" label="Room Name" rules={[{ required: true, message: 'Room name is required' }]}><Input /></Form.Item>
          <Row gutter={16}>
            <Col span={12}><Form.Item name="room_type" label="Type"><Input placeholder="e.g. Dubbing Booth" /></Form.Item></Col>
            <Col span={12}><Form.Item name="capacity" label="Capacity"><InputNumber className="w-full" min={1} /></Form.Item></Col>
          </Row>
          <Form.Item name="default_engineer" label="Default Engineer"><Input /></Form.Item>
          <Form.Item name="status" label="Status"><Select><Option value={1}>Active</Option><Option value={0}>Inactive</Option></Select></Form.Item>
        </Form>
      </Modal>

      {/* Availability Modal */}
      <Modal
        title={editingAvailability ? "Edit Availability" : "Add Availability"}
        open={isAvailabilityModalOpen}
        onCancel={() => setIsAvailabilityModalOpen(false)}
        onOk={() => availabilityForm.submit()}
        confirmLoading={saveAvailability.isLoading}
        destroyOnClose
        width={680}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText={editingAvailability ? "Save" : "Create"}
      >
        <Form form={availabilityForm} layout="vertical" onFinish={(v) => saveAvailability.mutate(v)}>
          <Form.Item name="day_of_week" label="Day of Week" rules={[{ required: true, message: 'Day of week is required' }]}>
            <Select>
              <Option value="Mon">Monday</Option>
              <Option value="Tue">Tuesday</Option>
              <Option value="Wed">Wednesday</Option>
              <Option value="Thu">Thursday</Option>
              <Option value="Fri">Friday</Option>
              <Option value="Sat">Saturday</Option>
              <Option value="Sun">Sunday</Option>
            </Select>
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}><Form.Item name="start_time" label="Start Time" rules={[{ required: true, message: 'Start time is required' }]}><EditableTimePicker className="w-full" minuteStep={15} /></Form.Item></Col>
            <Col span={12}><Form.Item name="end_time" label="End Time" rules={[{ required: true, message: 'End time is required' }]}><EditableTimePicker className="w-full" minuteStep={15} /></Form.Item></Col>
          </Row>
        </Form>
      </Modal>

      {/* Booking Modal */}
      <Modal
        title={editingBooking ? "Edit Booking" : "Add Booking"}
        open={isBookingModalOpen}
        onCancel={() => setIsBookingModalOpen(false)}
        onOk={() => bookingForm.submit()}
        confirmLoading={saveBooking.isLoading}
        destroyOnClose
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText={editingBooking ? "Save" : "Create"}
      >
        <div className="mb-4">
           <StudioAvailabilitySummary 
              bookingDate={bookingDateContext || ''}
              roomAvailability={roomAvailability}
              roomBookings={roomBookings}
              excludeBookingId={editingBooking?.id}
              timeZone={selectedStudio?.time_zone}
           />
        </div>
        <Form 
          form={bookingForm} 
          layout="vertical" 
          onFinish={(v) => saveBooking.mutate(v)}
          onValuesChange={(changedValues, allValues) => {
            if (changedValues.booking_date) {
              setBookingDateContext(changedValues.booking_date.format('YYYY-MM-DD'));
            }
            const start = allValues.start_time;
            const end = allValues.end_time;
            if (start && end) {
              const diffMin = end.diff(start, 'minute');
              if (diffMin > 0) {
                const dur = diffMin / 60;
                setCostPreview({
                  duration: dur,
                  totalCost: dur * (selectedStudio?.hourly_rate ?? 0)
                });
              } else {
                setCostPreview(null);
              }
            } else {
              setCostPreview(null);
            }
          }}
        >
          <Form.Item name="booking_date" label="Date" rules={[{ required: true }]}><DatePicker className="w-full" /></Form.Item>
          <Row gutter={16}>
            <Col span={12}><Form.Item name="start_time" label="Start Time" rules={[{ required: true }]}><EditableTimePicker className="w-full" minuteStep={15} /></Form.Item></Col>
            <Col span={12}><Form.Item name="end_time" label="End Time" rules={[{ required: true }]}><EditableTimePicker className="w-full" minuteStep={15} /></Form.Item></Col>
          </Row>

          {/* PROJECT / EPISODE DROPDOWN ASSOCIATION */}
          <Form.Item name="job_episode_map_id" label="Associate with Project / Episode" tooltip="Optionally associate this booking with an active episode/project">
            <Select placeholder="Select a project / episode" showSearch optionFilterProp="children" allowClear>
              {jobEpisodeMaps.map(jem => (
                <Option key={jem.id} value={jem.id}>
                  {jem.series_name} — {jem.season_number != null ? `S${jem.season_number} · ` : ''}Ep. {jem.episode_number} ({jem.language_name})
                </Option>
              ))}
            </Select>
          </Form.Item>

          {costPreview && (
            <Card size="small" className="bg-green-50 border-green-200 mb-3 animate-fade-in" bodyStyle={{ padding: '8px 12px' }}>
              <Row gutter={16}>
                <Col span={12}>
                  <Text type="secondary" className="text-xs">Duration: </Text>
                  <Text strong>{costPreview.duration.toFixed(1)} hrs</Text>
                </Col>
                <Col span={12} className="text-right">
                  <Text type="secondary" className="text-xs">Est. Cost: </Text>
                  <Text strong className="text-green-600">{formatCost(costPreview.totalCost, selectedStudio?.currency)}</Text>
                </Col>
              </Row>
            </Card>
          )}
          <Form.Item name="booking_status" label="Status" rules={[{ required: true }]}>
            <Select>
              <Option value="tentative">Tentative</Option>
              <Option value="confirmed">Confirmed</Option>
              <Option value="completed">Completed</Option>
              <Option value="cancelled">Cancelled</Option>
            </Select>
          </Form.Item>
          <Form.Item name="notes" label="Notes / Participants">
            <TextArea rows={2} placeholder="Add recording session details, actor names, engineer adjustments..." />
          </Form.Item>
        </Form>
      </Modal>

    </div>
  );
}
