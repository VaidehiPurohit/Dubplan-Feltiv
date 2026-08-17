import React, { useState, useMemo } from 'react';
import { Alert, Empty, Skeleton, Space, Tag, Typography, Input, Select, Card, Statistic, Row, Col } from 'antd';
import { SearchOutlined, LockOutlined } from '@ant-design/icons';
import { useProjectId } from '@hooks/useProjectId';
import { useJobContext } from '@hooks/useJobContext';
import { useCastingBoard } from '@hooks/useCastingBoard';
import { useAuth } from '../../contexts/AuthContext';
import { ProjectShell } from '@components/ProjectShell';
import CastingCharacterRow from './CastingCharacterRow';

const { Title, Text } = Typography;
const { Option } = Select;

// Casting board: one row per character on the project's primary asset,
// merging `auto-suggest` (what the system would cast) and `reuse-status`
// (what's actually cast, and whether it's a continuity reuse) onto each
// `Character` — see `useCastingBoard.ts` for the fetch/merge logic. This
// component only handles the page-level loading/error/empty states and
// wires the assign mutation to each row.
const Casting = () => {
  const projectId = useProjectId();
  const jobContext = useJobContext(projectId);
  const { jobId, assetId } = jobContext;
  const { canManageCasting } = useAuth();

  const board = useCastingBoard(jobId, assetId);

  // Search and Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [castStatusFilter, setCastStatusFilter] = useState('all');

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
                <Tag color="green" className="text-[10px] leading-none px-2 py-0.5 !m-0">Assigned: {board.autoCastedCount}</Tag>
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
                />
              ))}
            </div>
          )}
        </>
      )}
    </ProjectShell>
  );
};

export default Casting;
