import React, { useState, useMemo } from 'react';
import { useRouter } from 'next/router';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import {
  Alert, Skeleton, Card, Typography, Button, Modal, Form,
  Input, Select, Space, Popconfirm, Breadcrumb, Table, Tag, Checkbox
} from 'antd';
import {
  PlusOutlined, EditOutlined, DeleteOutlined, LinkOutlined, GlobalOutlined
} from '@ant-design/icons';
import Link from 'next/link';
import { apiInstance } from '@utils';
import type { Series, SeriesDubLanguage } from '../../../types/series';
import type {
  Language, SeriesMasterCharacter, LanguageMasterCharacter, SeriesMasterCharacterLink
} from '../../../types/dubbing';
import { useAuth } from '../../../contexts/AuthContext';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

export default function SeriesMasterCharactersPage() {
  const { canManageProjects } = useAuth();
  const router = useRouter();
  const { id } = router.query;
  const seriesId = id as string;
  const queryClient = useQueryClient();

  const [createForm] = Form.useForm();
  const [isCreateOpen, setCreateOpen] = useState(false);

  const [editForm] = Form.useForm();
  const [isEditOpen, setEditOpen] = useState(false);
  const [activeCharacterId, setActiveCharacterId] = useState<string | null>(null);

  const [isManageOpen, setManageOpen] = useState(false);
  const [selectedLanguageMasterIds, setSelectedLanguageMasterIds] = useState<string[]>([]);

  // Queries
  const { data: seriesData, isLoading: seriesLoading } = useQuery<Series>(
    ['series', seriesId],
    () => apiInstance.get(`dubbing/series/${seriesId}/`),
    { enabled: !!seriesId }
  );

  const { data: seriesMasterCharacters = [], isLoading: masterLoading } = useQuery<SeriesMasterCharacter[]>(
    ['series-master-characters', seriesId],
    () => apiInstance.get('dubbing/series-master-character/', { params: { series: seriesId } }),
    { enabled: !!seriesId }
  );

  const { data: dubLanguages = [] } = useQuery<SeriesDubLanguage[]>(
    ['dub-languages', seriesId],
    () => apiInstance.get('dubbing/series-dub-language/', { params: { series: seriesId } }),
    { enabled: !!seriesId }
  );

  const { data: allLanguages = [] } = useQuery<Language[]>(
    ['languages'],
    () => apiInstance.get<any, Language[]>('internal/language/')
  );

  const { data: languageMasterCharacters = [] } = useQuery<LanguageMasterCharacter[]>(
    ['language-master-characters'],
    () => apiInstance.get<any, LanguageMasterCharacter[]>('dubbing/language-master-character/')
  );

  const { data: allLinks = [] } = useQuery<SeriesMasterCharacterLink[]>(
    ['series-master-character-links'],
    () => apiInstance.get<any, SeriesMasterCharacterLink[]>('dubbing/series-master-character-link/')
  );

  // Derived state
  const languageMap = useMemo(() => new Map(allLanguages.map((l: Language) => [l.id, l.language])), [allLanguages]);

  const seriesDubLangIds = useMemo(() => new Set(dubLanguages.map(dl => dl.id)), [dubLanguages]);

  // Language Master Characters that belong to this series
  const seriesLanguageCharacters = useMemo(() => {
    return languageMasterCharacters
      .filter((lmc: LanguageMasterCharacter) => seriesDubLangIds.has(lmc.series_dub_language))
      .map((lmc: LanguageMasterCharacter) => {
        const dl = dubLanguages.find(d => d.id === lmc.series_dub_language);
        return {
          ...lmc,
          language_name: dl ? (languageMap.get(dl.language) || 'Unknown') : 'Unknown'
        };
      })
      .sort((a: any, b: any) => a.canonical_name.localeCompare(b.canonical_name));
  }, [languageMasterCharacters, seriesDubLangIds, dubLanguages, languageMap]);

  // Map links to SeriesMasterCharacters
  const linksBySMC = useMemo(() => {
    const map = new Map<string, SeriesMasterCharacterLink[]>();
    allLinks.forEach((link: SeriesMasterCharacterLink) => {
      if (!map.has(link.series_master_character)) map.set(link.series_master_character, []);
      map.get(link.series_master_character)!.push(link);
    });
    return map;
  }, [allLinks]);

  // Mutations
  const createMutation = useMutation(
    (values: any) => apiInstance.post('dubbing/series-master-character/', {
      ...values,
      series: seriesId,
      status: 1
    }),
    {
      onSuccess: () => {
        queryClient.invalidateQueries(['series-master-characters', seriesId]);
        setCreateOpen(false);
        createForm.resetFields();
      }
    }
  );

  const editMutation = useMutation(
    (values: any) => apiInstance.patch(`dubbing/series-master-character/${activeCharacterId}/`, values),
    {
      onSuccess: () => {
        queryClient.invalidateQueries(['series-master-characters', seriesId]);
        setEditOpen(false);
        setActiveCharacterId(null);
      }
    }
  );

  const deleteMutation = useMutation(
    (id: string) => apiInstance.delete(`dubbing/series-master-character/${id}/`),
    {
      onSuccess: () => {
        queryClient.invalidateQueries(['series-master-characters', seriesId]);
      }
    }
  );

  // Link mutation requires calculating diffs since there's no bulk update endpoint
  const linkMutation = useMutation(
    async () => {
      if (!activeCharacterId) return;
      const currentLinks = linksBySMC.get(activeCharacterId) || [];
      const currentLmcIds = new Set(currentLinks.map(l => l.language_master_character));
      const targetLmcIds = new Set(selectedLanguageMasterIds);

      // Links to delete
      const linksToDelete = currentLinks.filter(l => !targetLmcIds.has(l.language_master_character));
      for (const link of linksToDelete) {
        await apiInstance.delete(`dubbing/series-master-character-link/${link.id}/`);
      }

      // Links to add
      const idsToAdd = selectedLanguageMasterIds.filter(id => !currentLmcIds.has(id));
      for (const id of idsToAdd) {
        // Find language from LMC
        const lmc = seriesLanguageCharacters.find((l: any) => l.id === id);
        const dl = dubLanguages.find(d => d.id === lmc?.series_dub_language);
        await apiInstance.post('dubbing/series-master-character-link/', {
          series_master_character: activeCharacterId,
          language_master_character: id,
          language: dl ? dl.language : null
        });
      }
    },
    {
      onSuccess: () => {
        queryClient.invalidateQueries(['series-master-character-links']);
        setManageOpen(false);
        setActiveCharacterId(null);
        setSelectedLanguageMasterIds([]);
      }
    }
  );

  const openEdit = (char: SeriesMasterCharacter) => {
    setActiveCharacterId(char.id);
    editForm.setFieldsValue({ canonical_name: char.canonical_name, role_type: char.role_type });
    setEditOpen(true);
  };

  const openManage = (char: SeriesMasterCharacter) => {
    setActiveCharacterId(char.id);
    const links = linksBySMC.get(char.id) || [];
    setSelectedLanguageMasterIds(links.map(l => l.language_master_character));
    setManageOpen(true);
  };

  const activeCharacter = useMemo(() => {
    return seriesMasterCharacters.find(c => c.id === activeCharacterId);
  }, [seriesMasterCharacters, activeCharacterId]);

  if (seriesLoading || !seriesData) {
    return <Skeleton active paragraph={{ rows: 10 }} />;
  }

  const columns = [
    {
      title: 'Canonical Name',
      dataIndex: 'canonical_name',
      key: 'canonical_name',
      render: (text: string) => <Text strong>{text}</Text>,
    },
    {
      title: 'Role Type',
      dataIndex: 'role_type',
      key: 'role_type',
      render: (text: string) => <Tag color="blue">{text || 'Unknown'}</Tag>,
    },
    {
      title: 'Linked Languages',
      key: 'links',
      render: (_: any, record: SeriesMasterCharacter) => {
        const links = linksBySMC.get(record.id) || [];
        if (links.length === 0) return <Text type="secondary" className="text-xs">No links</Text>;
        return (
          <div className="flex flex-wrap gap-1">
            {links.map(link => {
              const langName = languageMap.get(link.language || '') || 'Unknown';
              return <Tag key={link.id} color="purple">{langName as string}</Tag>;
            })}
          </div>
        );
      },
    },
    ...(canManageProjects ? [{
      title: 'Actions',
      key: 'actions',
      width: 250,
      render: (_: any, record: SeriesMasterCharacter) => (
        <Space>
          <Button size="small" type="primary" ghost icon={<LinkOutlined />} onClick={() => openManage(record)}>
            Manage Links
          </Button>
          <Button size="small" type="text" icon={<EditOutlined />} onClick={() => openEdit(record)} />
          <Popconfirm title="Delete series character?" onConfirm={() => deleteMutation.mutate(record.id)}>
            <Button size="small" type="text" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    }] : []),
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <Breadcrumb>
        <Breadcrumb.Item><Link href="/">Titles</Link></Breadcrumb.Item>
        <Breadcrumb.Item><Link href={`/series/${seriesId}`}>{seriesData.name}</Link></Breadcrumb.Item>
        <Breadcrumb.Item>Master Characters</Breadcrumb.Item>
      </Breadcrumb>

      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <Title level={2} className="!m-0">Series Master Registry</Title>
          <Text type="secondary">Define canonical characters for {seriesData.name} and link them to localized language masters.</Text>
        </div>
        {canManageProjects && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => {
            createForm.setFieldsValue({ role_type: 'supporting' });
            setCreateOpen(true);
          }}>
            Create Series Character
          </Button>
        )}
      </div>

      <Card>
        <Table
          rowKey="id"
          dataSource={seriesMasterCharacters}
          columns={columns}
          loading={masterLoading}
          pagination={{ pageSize: 20 }}
          bordered
          scroll={{ x: 'max-content' }}
        />
      </Card>

      {/* Create Modal */}
      <Modal
        title="Create Series Character"
        open={isCreateOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => createForm.submit()}
        confirmLoading={createMutation.isLoading}
      >
        <Form form={createForm} layout="vertical" onFinish={(v) => createMutation.mutate(v)}>
          <Form.Item name="canonical_name" label="Canonical Name" rules={[{ required: true }]}><Input placeholder="e.g. AKIRA" /></Form.Item>
          <Form.Item name="role_type" label="Role Type" rules={[{ required: true }]}>
            <Select>
              <Option value="main">Main</Option>
              <Option value="supporting">Supporting</Option>
              <Option value="background">Background</Option>
            </Select>
          </Form.Item>
        </Form>
      </Modal>

      {/* Edit Modal */}
      <Modal
        title="Edit Series Character"
        open={isEditOpen}
        onCancel={() => setEditOpen(false)}
        onOk={() => editForm.submit()}
        confirmLoading={editMutation.isLoading}
      >
        <Form form={editForm} layout="vertical" onFinish={(v) => editMutation.mutate(v)}>
          <Form.Item name="canonical_name" label="Canonical Name" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="role_type" label="Role Type" rules={[{ required: true }]}>
            <Select>
              <Option value="main">Main</Option>
              <Option value="supporting">Supporting</Option>
              <Option value="background">Background</Option>
            </Select>
          </Form.Item>
        </Form>
      </Modal>

      {/* Manage Links Modal */}
      <Modal
        title="Manage Language Masters"
        open={isManageOpen}
        onCancel={() => setManageOpen(false)}
        onOk={() => linkMutation.mutate()}
        confirmLoading={linkMutation.isLoading}
      >
        <Paragraph>
          Link <Text strong>{activeCharacter?.canonical_name}</Text> to localized language master characters.
        </Paragraph>
        
        {seriesLanguageCharacters.length > 0 ? (
          <div className="border rounded p-2 max-h-64 overflow-y-auto space-y-2 bg-gray-50">
            {seriesLanguageCharacters.map(lmc => (
              <div key={lmc.id} className="flex items-center gap-2 p-2 bg-white border rounded">
                <Checkbox
                  checked={selectedLanguageMasterIds.includes(lmc.id)}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedLanguageMasterIds(prev => [...prev, lmc.id]);
                    } else {
                      setSelectedLanguageMasterIds(prev => prev.filter(id => id !== lmc.id));
                    }
                  }}
                >
                  <Text strong>{lmc.language_name}</Text>: {lmc.canonical_name}
                </Checkbox>
              </div>
            ))}
          </div>
        ) : (
          <Alert type="info" message="No language master characters found for this series." />
        )}
      </Modal>
    </div>
  );
}
