import React from 'react';
import {
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Tag,
  Typography,
} from 'antd';
import { EditableTimePicker } from '../EditableTimePicker/EditableTimePicker';
import dayjs, { Dayjs } from 'dayjs';
import { formatCost } from '@utils';
import type { FormInstance } from 'antd';
import type { RecordingSession, Studio, StudioRoom, JobCasting } from '../../types/dubbing';

const { Text, Paragraph } = Typography;
const { TextArea } = Input;
const { Option } = Select;

const formatHm = (value: string | null | undefined) => (value ? value.slice(0, 5) : '—');

export interface BookingFormValues {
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

interface ScheduleModalProps {
  open: boolean;
  onCancel: () => void;
  form: FormInstance<BookingFormValues>;
  onFinish: (values: BookingFormValues) => void;
  editingSession: RecordingSession | null;
  confirmLoading: boolean;
  jobCastings: JobCasting[];
  selectedCastingIds: string[];
  setSelectedCastingIds: (ids: string[]) => void;
  characterMap: Map<string, string>;
  actorMap: Map<string, string>;
  studios: Studio[];
  studiosLoading: boolean;
  rooms: StudioRoom[];
  roomsLoading: boolean;
  studioId?: string;
  roomId?: string;
  handleStudioChange: (value?: string) => void;
  setRoomId: (id?: string) => void;
  liveAvailabilityDetails: {
    workingHours: string;
    bookedRanges: Array<{ start_time: string; end_time: string }>;
    hasBookings: boolean;
    studioName?: string;
    roomName?: string;
  } | null;
  costPreview: {
    hasCharacter: boolean;
    hasRate: boolean;
    actorCost: number;
    durationHours: number;
    studioCost: number;
    actorRates: number[];
    total: number;
  };
  selectedStudio?: Studio;
  selectedRoom?: StudioRoom;
}

export const ScheduleModal: React.FC<ScheduleModalProps> = ({
  open,
  onCancel,
  form,
  onFinish,
  editingSession,
  confirmLoading,
  jobCastings,
  selectedCastingIds,
  setSelectedCastingIds,
  characterMap,
  actorMap,
  studios,
  studiosLoading,
  rooms,
  roomsLoading,
  studioId,
  roomId,
  handleStudioChange,
  setRoomId,
  liveAvailabilityDetails,
  costPreview,
  selectedStudio,
  selectedRoom,
}) => {
  return (
    <Modal
      title={editingSession ? "Edit Recording Session" : "Schedule Recording Session"}
      open={open}
      onCancel={onCancel}
      onOk={() => form.submit()}
      okText={editingSession ? "Save Session" : "Schedule Session"}
      confirmLoading={confirmLoading}
      width={620}
      bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
      destroyOnClose
    >
      <Form<BookingFormValues>
        form={form}
        layout="vertical"
        onFinish={onFinish}
        className="space-y-1"
      >
        <Form.Item 
          name="job_casting_ids" 
          label="Casting Placements" 
          rules={[{ required: true, message: 'Please select at least one casting placement' }]}
          tooltip="Search and select multiple Character ↔ Actor assignments for group recording or crowd dubbing"
          style={{ marginBottom: 12 }}
        >
          <Select 
            showSearch 
            placeholder="Add another character..." 
            value={undefined}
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

        {liveAvailabilityDetails && (
          <Card 
            size="small" 
            type="inner" 
            title={<span className="text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase">Live Studio Availability Preview ({liveAvailabilityDetails.roomName})</span>} 
            className="mb-3 bg-slate-50 border-gray-100 dark:bg-zinc-850 dark:border-zinc-750 dark:text-zinc-200"
          >
            <Row gutter={16} className="text-xs leading-normal">
              <Col span={8}>
                <span className="text-gray-400 dark:text-zinc-500 block font-medium mb-0.5">Operating Hours:</span>
                <span className="font-semibold text-gray-800 dark:text-zinc-200">{liveAvailabilityDetails.workingHours}</span>
              </Col>
              <Col span={8}>
                <span className="text-gray-400 dark:text-zinc-500 block font-medium mb-0.5">Booked Slots:</span>
                <div className="space-y-0.5">
                  {liveAvailabilityDetails.bookedRanges.length === 0 ? (
                    <span className="text-gray-400 dark:text-zinc-500 italic">No bookings today</span>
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
                <span className="text-gray-400 dark:text-zinc-500 block font-medium mb-0.5">Availability Status:</span>
                <Tag color={liveAvailabilityDetails.hasBookings ? 'orange' : 'green'} className="text-[10px] leading-none px-2 py-0.5 !m-0">
                  {liveAvailabilityDetails.hasBookings ? 'Partially Booked' : 'Fully Available'}
                </Tag>
              </Col>
            </Row>
          </Card>
        )}

        {roomId && (
          <Card size="small" type="inner" title={<span className="text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase">Estimated pricing preview</span>} className="mb-2.5 dark:bg-zinc-850 dark:border-zinc-750 dark:text-zinc-200">
            <Descriptions column={2} size="small" bordered className="text-xs dark:border-zinc-700">
              <Descriptions.Item label="Session Duration" span={2}>
                {costPreview.durationHours.toFixed(2)} hrs
              </Descriptions.Item>
              <Descriptions.Item label="Actor Rate" span={2}>
                {!costPreview.hasCharacter
                  ? 'Select character(s) to view rate'
                  : costPreview.actorRates.map((r: number) => formatCost(r, selectedStudio?.currency) + '/hr').join(' + ')}
              </Descriptions.Item>
              <Descriptions.Item label="Studio Rate" span={2}>
                {selectedRoom?.hourly_cost != null
                  ? `${formatCost(selectedRoom.hourly_cost, selectedStudio?.currency)}/hr`
                  : 'Room has no hourly cost configured'}
              </Descriptions.Item>
              <Descriptions.Item label="Total Estimate" span={2}>
                <Text strong className="text-green-700 dark:text-green-400">{formatCost(costPreview.total, selectedStudio?.currency)}</Text>
              </Descriptions.Item>
            </Descriptions>
          </Card>
        )}
      </Form>
    </Modal>
  );
};
