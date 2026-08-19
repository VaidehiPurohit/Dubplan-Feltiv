import React, { useState } from 'react';
import { Card, Tabs, Typography, Skeleton } from 'antd';
import { ActorsTab } from '../components/Talent/ActorsTab';
import { WritersTab } from '../components/Talent/WritersTab';
import { useAuth } from '../contexts/AuthContext';

const { Title, Paragraph } = Typography;

export default function TalentPage() {
  const { canManageActors, isLoading: authLoading } = useAuth();
  const [activeTab, setActiveTab] = useState('actors');

  if (authLoading) {
    return (
      <div style={{ padding: '24px' }}>
        <Skeleton active paragraph={{ rows: 10 }} />
      </div>
    );
  }

  if (!canManageActors) {
    return null;
  }

  return (
    <div style={{ padding: '24px', maxWidth: '1300px', margin: '0 auto' }}>
      <div style={{ marginBottom: '24px' }}>
        <Title level={2} style={{ margin: 0 }}>Talent Workspace</Title>
        <Paragraph type="secondary" style={{ margin: '4px 0 0 0' }}>
          Manage voice actors and writers for your dubbing projects.
        </Paragraph>
      </div>

      <Card bodyStyle={{ padding: '20px 24px' }}>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'actors',
              label: 'Voice Actors',
              children: <ActorsTab />,
            },
            {
              key: 'writers',
              label: 'Writers',
              children: <WritersTab />,
            },
          ]}
        />
      </Card>
    </div>
  );
}
