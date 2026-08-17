/**
 * /users — System User Management page.
 *
 * Access: Admin only.
 * Route guard is enforced at TWO levels:
 *  1. AppShell redirects away from /users when canViewUsers is false.
 *  2. This page renders null while auth is loading and returns a no-access
 *     state if canViewUsers is false (defence-in-depth).
 *
 * Role-switching behaviour:
 *  After editing a user's role, `refreshProfile()` is called when the
 *  edited user is the currently logged-in admin. This propagates the
 *  new role to AuthContext immediately — no browser refresh required.
 */
import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Skeleton,
  Table,
  Typography,
  Button,
  Modal,
  Form,
  Input,
  Select,
  message,
  Popconfirm,
  Tag,
  Space,
} from 'antd';
import { PlusOutlined, UserOutlined } from '@ant-design/icons';
import apiInstance from '@utils/api';
import { useAuth } from '@contexts/AuthContext';

const { Title, Text } = Typography;

// ─── Types ────────────────────────────────────────────────────────────────────

interface Entity {
  id: string;
  code: string;
  name: string;
}

interface UserListItem {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  entity: string | null;
  entity_name: string | null;
  role_map: {
    role_type: {
      code: string;
      name: string;
    };
  } | null;
  is_active: boolean;
  assigned_projects?: string[];
}

interface ProjectHeader {
  id: string;
  name: string;
  code: string;
  project_status?: string;
  is_archived?: string;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function UsersPage() {
  const {
    user: currentUser,
    isLoading: authLoading,
    canViewUsers,
    canManageUsers,
    refreshProfile,
  } = useAuth();

  const [users, setUsers] = useState<UserListItem[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [projects, setProjects] = useState<ProjectHeader[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserListItem | null>(null);
  const [form] = Form.useForm();
  const [submitLoading, setSubmitLoading] = useState(false);
  const selectedRoleCode = Form.useWatch('role_code', form);

  // Filter and sort projects for the Assigned Projects dropdown:
  // 1. Filter out archived and inactive projects.
  // 2. Sort alphabetically by project name.
  const sortedActiveProjects = useMemo(() => {
    return projects
      .filter((proj) => {
        if (proj.is_archived === 'A') return false;
        if (proj.project_status && ['archived', 'closed', 'canceled', 'failed'].includes(proj.project_status)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [projects]);

  // Count active Admins in the system to prevent deactivating the last Admin
  const activeAdminsCount = useMemo(() => {
    return users.filter((u) => u.is_active && u.role_map?.role_type?.code === 'admin').length;
  }, [users]);

  // ─── Data fetching ──────────────────────────────────────────────────────

  const fetchData = useCallback(async () => {
    if (!canViewUsers) return;
    setLoading(true);
    try {
      const [usersList, entitiesList, projectsList] = await Promise.all([
        apiInstance.get<any, UserListItem[]>('account/user/'),
        apiInstance.get<any, Entity[]>('account/entity/'),
        apiInstance.get<any, ProjectHeader[]>('core/project/'),
      ]);
      setUsers(usersList);
      setEntities(entitiesList);
      setProjects(projectsList);
    } catch {
      // Errors handled by apiInstance interceptor; 403 means user lost access
      // — AppShell will redirect them away.
    } finally {
      setLoading(false);
    }
  }, [canViewUsers]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // ─── Auth guard ─────────────────────────────────────────────────────────

  if (authLoading) {
    return (
      <div style={{ padding: '24px' }}>
        <Skeleton active paragraph={{ rows: 10 }} />
      </div>
    );
  }

  if (!canViewUsers) {
    // AppShell will have already redirected; this is a safety net.
    return null;
  }

  // ─── CRUD handlers ───────────────────────────────────────────────────────

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingUser(null);
    form.resetFields();
  };

  const handleSaveUser = async (values: any) => {
    setSubmitLoading(true);
    try {
      if (editingUser) {
        // PATCH — update profile and/or role and project assignments
        await apiInstance.patch(`account/user/${editingUser.id}/`, {
          first_name: values.first_name,
          last_name: values.last_name,
          role_code: values.role_code,
          project_ids: values.project_ids ?? [],
        });
        message.success('User updated successfully.');

        // If the edited user is the currently logged-in user, refresh
        // AuthContext so their new capabilities take effect immediately.
        if (editingUser.id === currentUser?.id) {
          await refreshProfile();
        }
      } else {
        // POST — invite / create new user with role and initial project assignments
        await apiInstance.post('account/user/', {
          email: values.email,
          first_name: values.first_name,
          last_name: values.last_name,
          entity_id: values.entity_id,
          role_code: values.role_code,
          project_ids: values.project_ids ?? [],
        });
        message.success('User invited successfully.');
      }

      closeModal();
      fetchData();
    } catch (err: any) {
      const errorMsg =
        err?.response?.data?.detail ??
        (err?.response?.data && JSON.stringify(err.response.data)) ??
        err?.message ??
        'Failed to save user.';
      message.error(errorMsg);
    } finally {
      setSubmitLoading(false);
    }
  };

  const handleDeactivate = async (userId: string) => {
    try {
      await apiInstance.delete(`account/user/${userId}/`);
      message.success('User deactivated.');
      fetchData();
    } catch (err: any) {
      message.error(err?.response?.data?.detail ?? 'Failed to deactivate user.');
    }
  };

  const handleReactivate = async (userId: string) => {
    try {
      await apiInstance.post(`account/user/${userId}/reactivate/`);
      message.success('User reactivated.');
      fetchData();
    } catch (err: any) {
      message.error(err?.response?.data?.detail ?? 'Failed to reactivate user.');
    }
  };

  const openEditModal = (record: UserListItem) => {
    setEditingUser(record);
    form.setFieldsValue({
      email: record.email,
      first_name: record.first_name ?? '',
      last_name: record.last_name ?? '',
      entity_id: record.entity ?? currentUser?.entity,
      role_code: record.role_map?.role_type?.code ?? 'user',
      project_ids: record.assigned_projects ?? [],
    });
    setIsModalOpen(true);
  };

  // ─── Whether current user is a global admin (can pick any entity) ────────
  const isGlobalAdmin =
    currentUser?.is_superuser || currentUser?.entity_code === 'FELTIV';

  // ─── Table columns ───────────────────────────────────────────────────────

  const columns = [
    {
      title: 'Email',
      dataIndex: 'email',
      key: 'email',
      render: (text: string) => (
        <Space>
          <UserOutlined />
          <Text strong>{text}</Text>
        </Space>
      ),
    },
    {
      title: 'Name',
      key: 'name',
      render: (_: any, record: UserListItem) => (
        <Text>
          {record.first_name || record.last_name
            ? `${record.first_name ?? ''} ${record.last_name ?? ''}`.trim()
            : '—'}
        </Text>
      ),
    },
    {
      title: 'Organisation',
      dataIndex: 'entity_name',
      key: 'entity_name',
      render: (text: string | null) => <Text>{text ?? 'Internal'}</Text>,
    },
    {
      title: 'System Role',
      key: 'role',
      render: (_: any, record: UserListItem) => {
        const role = record.role_map?.role_type;
        if (!role) return <Tag>No Role</Tag>;
        const colorMap: Record<string, string> = {
          admin: 'red',
          manager: 'blue',
          user: 'default',
        };
        return <Tag color={colorMap[role.code] ?? 'default'}>{role.name}</Tag>;
      },
    },
    {
      title: 'Status',
      key: 'status',
      render: (_: any, record: UserListItem) => (
        <Tag color={record.is_active ? 'green' : 'default'}>
          {record.is_active ? 'Active' : 'Deactivated'}
        </Tag>
      ),
    },
    {
      title: 'Actions',
      key: 'actions',
      render: (_: any, record: UserListItem) => (
        <Space size="middle">
          {canManageUsers && (
            <Button type="link" style={{ padding: 0 }} onClick={() => openEditModal(record)}>
              Edit
            </Button>
          )}
          {canManageUsers && record.id !== currentUser?.id && (() => {
            const isLastAdmin = record.role_map?.role_type?.code === 'admin' && activeAdminsCount <= 1;
            return record.is_active ? (
              <Popconfirm
                disabled={isLastAdmin}
                title="Deactivate this user?"
                description="They will immediately lose access. Historical data is preserved."
                onConfirm={() => handleDeactivate(record.id)}
                okText="Deactivate"
                okButtonProps={{ danger: true }}
              >
                <Button type="link" danger style={{ padding: 0 }} disabled={isLastAdmin}>
                  Deactivate
                </Button>
              </Popconfirm>
            ) : (
              <Popconfirm
                title="Reactivate this user?"
                description="This will restore their access to the system."
                onConfirm={() => handleReactivate(record.id)}
                okText="Reactivate"
              >
                <Button type="link" style={{ padding: 0, color: '#52c41a' }}>
                  Reactivate
                </Button>
              </Popconfirm>
            );
          })()}
        </Space>
      ),
    },
  ];

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <div style={{ padding: '24px', maxWidth: '1100px', margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
        <div>
          <Title level={3} style={{ margin: 0 }}>System Users</Title>
          <Text type="secondary">Manage administrator and manager access to DubPlan</Text>
        </div>
        {canManageUsers && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditingUser(null);
              form.resetFields();
              form.setFieldsValue({
                entity_id: currentUser?.entity,
                role_code: 'manager',
              });
              setIsModalOpen(true);
            }}
          >
            Invite User
          </Button>
        )}
      </div>

      <Table
        dataSource={users}
        columns={columns}
        rowKey="id"
        loading={loading}
        pagination={{ pageSize: 10 }}
        style={{
          background: '#fff',
          borderRadius: '8px',
          overflow: 'hidden',
          boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
        }}
      />

      <Modal
        title={editingUser ? 'Edit User' : 'Invite / Create User'}
        open={isModalOpen}
        onCancel={closeModal}
        footer={null}
        destroyOnClose
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={handleSaveUser}
          requiredMark={false}
          style={{ marginTop: '16px' }}
        >
          <Form.Item
            name="email"
            label="Email Address"
            rules={[
              { required: true, message: 'Email is required' },
              { type: 'email', message: 'Enter a valid email address' },
            ]}
          >
            <Input placeholder="email@example.com" disabled={editingUser !== null} />
          </Form.Item>

          <Form.Item
            name="first_name"
            label="First Name"
            rules={[{ required: true, message: 'First name is required' }]}
          >
            <Input placeholder="First Name" />
          </Form.Item>

          <Form.Item
            name="last_name"
            label="Last Name"
            rules={[{ required: true, message: 'Last name is required' }]}
          >
            <Input placeholder="Last Name" />
          </Form.Item>

          {/* Entity picker: disabled for non-global admins (auto-fills their own entity) */}
          <Form.Item
            name="entity_id"
            label="Organisation / Tenant"
            rules={[{ required: true, message: 'Organisation is required' }]}
          >
            <Select disabled={!isGlobalAdmin}>
              {entities.map((ent) => (
                <Select.Option key={ent.id} value={ent.id}>
                  {ent.name} ({ent.code})
                </Select.Option>
              ))}
            </Select>
          </Form.Item>

          <Form.Item
            name="role_code"
            label="System Role"
            rules={[{ required: true, message: 'Role is required' }]}
          >
            <Select disabled={editingUser?.role_map?.role_type?.code === 'admin'}>
              <Select.Option value="admin">Admin — Full Control</Select.Option>
              <Select.Option value="manager">Manager — Production Access</Select.Option>
              <Select.Option value="user">User — Standard Access</Select.Option>
            </Select>
          </Form.Item>

          {selectedRoleCode !== 'admin' && (
            <Form.Item
              name="project_ids"
              label="Assigned Projects"
              extra="Only standard users are restricted to assigned projects. Managers and Admins can see all projects in their entity."
            >
              <Select
                mode="multiple"
                placeholder="Select assigned projects"
                style={{ width: '100%' }}
                allowClear
                optionFilterProp="children"
              >
                {sortedActiveProjects.map((proj) => (
                  <Select.Option key={proj.id} value={proj.id}>
                    {proj.name}
                  </Select.Option>
                ))}
              </Select>
            </Form.Item>
          )}

          <Form.Item style={{ marginBottom: 0, textAlign: 'right', marginTop: '24px' }}>
            <Space>
              <Button onClick={closeModal}>Cancel</Button>
              <Button type="primary" htmlType="submit" loading={submitLoading}>
                {editingUser ? 'Save Changes' : 'Invite User'}
              </Button>
            </Space>
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
