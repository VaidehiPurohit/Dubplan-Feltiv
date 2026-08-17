import { useState } from 'react';
import { Button, Popconfirm, Select, Tag, Tooltip, Typography } from 'antd';
import type { Dialogue, RecordingSession } from '../../types/dubbing';

const { Text } = Typography;

interface RecordDialogueButtonProps {
  dialogue: Dialogue;
  sessions: RecordingSession[];
  isRecording: boolean;
  onRecord: (dialogueId: string, sessionId: string) => void;
}

// One row's "mark recorded" control. Kept as its own component (rather than
// inlined in the table's `render`) so each row can hold its own "which
// session did you pick" state without one row's Select fighting another's.
const RecordDialogueButton = ({
  dialogue,
  sessions,
  isRecording,
  onRecord,
}: RecordDialogueButtonProps) => {
  const [sessionId, setSessionId] = useState<string>(sessions[0]?.id ?? '');

  if (dialogue.recorded) {
    return <Tag color="green">Recorded</Tag>;
  }

  if (sessions.length === 0) {
    return (
      <Tooltip title="Schedule a recording session first">
        <Button size="small" disabled>
          Mark recorded
        </Button>
      </Tooltip>
    );
  }

  return (
    <Popconfirm
      title={
        <div style={{ maxWidth: 240 }}>
          <Text>Mark line {dialogue.line_number} as recorded?</Text>
          {sessions.length > 1 && (
            <Select
              size="small"
              className="w-full mt-2"
              style={{ width: '100%', marginTop: 8 }}
              value={sessionId || sessions[0].id}
              onChange={(value) => setSessionId(value)}
              options={sessions.map((session) => ({
                value: session.id,
                label: session.scheduled_date
                  ? `${session.scheduled_date} — ${session.status}`
                  : `Session ${session.id} — ${session.status}`,
              }))}
            />
          )}
        </div>
      }
      okText="Mark recorded"
      onConfirm={() => onRecord(dialogue.id, sessionId || sessions[0].id)}
    >
      <Button size="small" loading={isRecording}>
        Mark recorded
      </Button>
    </Popconfirm>
  );
};

export default RecordDialogueButton;
