import { useState, useMemo } from 'react';
import { Form, message } from 'antd';
import { useMutation, useQueryClient } from 'react-query';
import dayjs, { Dayjs } from 'dayjs';
import { apiInstance } from '@utils';
import type { RecordingSession, Studio, StudioRoom, JobCasting, AvailabilitySlot } from '../types/dubbing';

interface BookingFormValues {
  booking_date: Dayjs;
  start_time: Dayjs;
  end_time: Dayjs;
  job_casting_ids: string[];
  studio_id?: string;
  room_id?: string;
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
  id: string;
}

export const useSchedulingModal = (jobId: string) => {
  const [form] = Form.useForm<BookingFormValues>();
  const queryClient = useQueryClient();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<RecordingSession | null>(null);
  const [selectedCastingIds, setSelectedCastingIds] = useState<string[]>([]);

  const checkConflictsMutation = useMutation<ConflictCheckResult, Error, ConflictCheckPayload>(
    (payload) => apiInstance.post('dubbing/studio-booking/check-conflicts/', payload)
  );

  const scheduleSessionMutation = useMutation<ScheduleSessionResult, Error, ScheduleSessionPayload>(
    (payload) => apiInstance.post('dubbing/studio-booking/schedule-session/', payload),
    {
      onSuccess: () => {
        message.success('Session scheduled successfully.');
        setIsModalOpen(false);
        form.resetFields();
        queryClient.invalidateQueries(['all-bookings']);
        queryClient.invalidateQueries(['recording-sessions', jobId]);
      },
      onError: () => {
        message.error('Could not schedule the session.');
      },
    }
  );

  const openModal = (session?: RecordingSession, prefillCastingIds?: string[]) => {
    setEditingSession(session || null);
    form.resetFields();
    if (prefillCastingIds) {
      setSelectedCastingIds(prefillCastingIds);
      form.setFieldsValue({ job_casting_ids: prefillCastingIds });
    }
    setIsModalOpen(true);
  };

  const closeModal = () => setIsModalOpen(false);

  return {
    isModalOpen,
    editingSession,
    form,
    selectedCastingIds,
    setSelectedCastingIds,
    openModal,
    closeModal,
    checkConflictsMutation,
    scheduleSessionMutation,
  };
};
