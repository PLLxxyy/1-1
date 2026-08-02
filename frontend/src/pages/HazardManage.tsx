import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Timeline,
  Tooltip,
  Typography,
  message,
} from 'antd';
import { ArrowUpOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { hazardApi } from '../api/hazard';
import { EmptyState } from '../components/common/EmptyState';
import { StatusBadge } from '../components/common/StatusBadge';
import { UserAvatar } from '../components/common/UserAvatar';
import { usePagination } from '../hooks/usePagination';
import { useAuthStore } from '../stores/authStore';
import { useHazardStore } from '../stores/hazardStore';
import {
  hazardLevelColors,
  hazardLevelLabels,
} from '../constants/hazard';
import {
  HazardLevel,
  HazardStatus,
} from '../types/enums';
import type { SafetyHazard } from '../types';
import {
  canAssignHazard,
  canEscalateHazard,
  canRectifyHazard,
  canReviewHazard,
} from '../types/roles';

const assigneeOptions = [
  { value: 3, label: '王巡检（巡检人员）' },
  { value: 4, label: '陈班组（施工人员）' },
];

export function HazardManage() {
  const [filterForm] = Form.useForm();
  const [assignForm] = Form.useForm();
  const [rectifyForm] = Form.useForm();
  const [reviewForm] = Form.useForm<{ reason: string }>();
  const [detail, setDetail] = useState<SafetyHazard>();
  const [action, setAction] = useState<
    { type: 'assign' } | { type: 'rectify' } | { type: 'review' } | undefined
  >();
  const { hazards, loading, total, loadHazards } = useHazardStore();
  const pagination = usePagination(8);
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  const [escalating, setEscalating] = useState<number | null>(null);

  const load = (values: Record<string, unknown> = {}) => {
    loadHazards({
      ...values,
      page: pagination.page,
      pageSize: pagination.pageSize,
    });
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const result = await hazardApi.escalateOverdue();
        if (!active) return;
        if (result.escalatedCount > 0) {
          message.success(`检测到 ${result.escalatedCount} 条超期满 3 天隐患，已自动升级为安全事件`);
        }
        const errCount = (result as { errors?: unknown[] }).errors?.length ?? 0;
        if (errCount > 0) {
          message.warning(`${errCount} 条隐患升级失败，请手动检查处理`);
        }
        const skipCount = (result as { skipped?: unknown[] }).skipped?.length ?? 0;
        if (skipCount > 0) {
          message.info(`${skipCount} 条超期隐患已升级过，按规则不再重复升级`);
        }
      } catch {
        // 升级接口异常不阻塞页面加载，隐患原状态保持不变（错误已由全局拦截器提示）
      } finally {
        if (active) load(filterForm.getFieldsValue());
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadHazards, pagination.page, pagination.pageSize]);

  const refresh = async () => {
    await load(filterForm.getFieldsValue());
    if (detail) {
      const updated = await hazardApi.detail(detail.id);
      setDetail(updated);
    }
  };

  function handleEscalate(record: SafetyHazard) {
    Modal.confirm({
      title: '确认手动升级为安全事件',
      content: `隐患「${record.title}」未关闭且超期满 3 个自然日，将生成关联安全事件（状态：已上报），是否继续？`,
      okText: '确认升级',
      cancelText: '取消',
      onOk: async () => {
        setEscalating(record.id);
        try {
          const updated = await hazardApi.escalate(record.id);
          message.success(`已升级为安全事件 #${updated.escalationIncidentId}`);
          await refresh();
        } finally {
          setEscalating(null);
        }
      },
    });
  }

  const columns: ColumnsType<SafetyHazard> = useMemo(
    () => [
      {
        title: '隐患标题',
        dataIndex: 'title',
        render: (text, record) => (
          <Button type="link" onClick={() => setDetail(record)}>
            {text}
          </Button>
        ),
      },
      {
        title: '等级',
        dataIndex: 'level',
        render: (level: HazardLevel) => (
          <Tag color={hazardLevelColors[level]}>
            {hazardLevelLabels[level]}
          </Tag>
        ),
      },
      {
        title: '状态',
        dataIndex: 'status',
        render: (status: HazardStatus, record) => (
          <Space direction="vertical" size={2}>
            <StatusBadge status={status} />
            {record.overdue && <Tag color="red">已超期</Tag>}
            {record.escalated && (
              <Tooltip title={`已升级为安全事件 #${record.escalationIncidentId}`}>
                <Tag color="volcano" icon={<ArrowUpOutlined />}>
                  已升级 #{record.escalationIncidentId}
                </Tag>
              </Tooltip>
            )}
          </Space>
        ),
      },
      {
        title: '责任人',
        dataIndex: 'assigneeId',
        render: (id?: number) =>
          id ? <UserAvatar userId={id} /> : <Typography.Text type="secondary">未指派</Typography.Text>,
      },
      {
        title: '整改期限',
        dataIndex: 'deadline',
        render: (value: string | null, record) =>
          value ? (
            <Typography.Text type={record.overdue ? 'danger' : undefined}>
              {value}
            </Typography.Text>
          ) : (
            <Typography.Text type="secondary">-</Typography.Text>
          ),
      },
      {
        title: '来源检查',
        dataIndex: 'sourceInspectionId',
        render: (id: number) => `检查 #${id}`,
      },
      {
        title: '操作',
        render: (_, record) => (
          <Space>
            <Button size="small" onClick={() => setDetail(record)}>
              详情
            </Button>
            {record.status === HazardStatus.PendingAssignment && canAssignHazard(user.role) && (
              <Button
                size="small"
                type="primary"
                onClick={() => {
                  setDetail(record);
                  setAction({ type: 'assign' });
                  assignForm.setFieldsValue({ deadlineDays: 3 });
                }}
              >
                指派
              </Button>
            )}
            {record.status === HazardStatus.Rectifying && canRectifyHazard(user.role) && (
              <Button
                size="small"
                onClick={() => {
                  setDetail(record);
                  setAction({ type: 'rectify' });
                }}
              >
                提交整改
              </Button>
            )}
            {record.status === HazardStatus.PendingReview && canReviewHazard(user.role) && (
              <Button
                size="small"
                type="primary"
                onClick={() => {
                  setDetail(record);
                  setAction({ type: 'review' });
                }}
              >
                复核
              </Button>
            )}
            {canEscalateHazard(user.role) &&
              record.status !== HazardStatus.Closed &&
              !record.escalated &&
              record.overdue &&
              dayjs().diff(dayjs(record.deadline ?? undefined), 'day') >= 3 && (
                <Tooltip title="超期满 3 个自然日，升级为安全事件">
                  <Button
                    size="small"
                    danger
                    icon={<ArrowUpOutlined />}
                    loading={escalating === record.id}
                    onClick={() => handleEscalate(record)}
                  >
                    升级
                  </Button>
                </Tooltip>
              )}
            {record.escalated && (
              <Button
                size="small"
                type="link"
                onClick={() => navigate(`/incidents?fromHazard=${record.escalationIncidentId}`)}
              >
                查看事件 #{record.escalationIncidentId}
              </Button>
            )}
          </Space>
        ),
      },
    ],
    [assignForm, user.role, escalating, navigate],
  );

  async function handleAssign(values: { assigneeId: number; deadlineDays: number; note?: string }) {
    if (!detail) return;
    await hazardApi.assign(detail.id, values);
    message.success('整改人已指派');
    setAction(undefined);
    assignForm.resetFields();
    await refresh();
  }

  async function handleRectify(values: { rectificationNote: string }) {
    if (!detail) return;
    await hazardApi.rectify(detail.id, values);
    message.success('整改说明已提交，等待复核');
    setAction(undefined);
    rectifyForm.resetFields();
    await refresh();
  }

  function handleReviewApproved() {
    Modal.confirm({
      title: '确认复核通过',
      content: '复核通过后隐患将关闭，是否继续？',
      okText: '通过并关闭',
      cancelText: '取消',
      onOk: async () => {
        if (!detail) return;
        await hazardApi.review(detail.id, { approved: true });
        message.success('隐患已关闭');
        setAction(undefined);
        reviewForm.resetFields();
        await refresh();
      },
    });
  }

  function handleReviewRejected() {
    const reason = (reviewForm.getFieldValue('reason') ?? '').trim();
    if (!reason) {
      message.warning('退回整改必须填写原因');
      return;
    }
    (async () => {
      if (!detail) return;
      await hazardApi.review(detail.id, {
        approved: false,
        reason,
      });
      message.success('已退回整改');
      setAction(undefined);
      reviewForm.resetFields();
      await refresh();
    })();
  }

  return (
    <Space direction="vertical" size={16} className="page">
      <div className="page-header">
        <div>
          <Typography.Title level={2}>隐患整改管理</Typography.Title>
          <Typography.Text type="secondary">
            检查未通过项自动生成隐患，待指派 → 整改中 → 待复核 → 已关闭，形成整改闭环
          </Typography.Text>
        </div>
      </div>

      <Form
        form={filterForm}
        layout="inline"
        className="filter-bar"
        onFinish={(values) => {
          pagination.setPage(1);
          load(values);
        }}
      >
        <Form.Item name="status" label="状态">
          <Select
            allowClear
            style={{ width: 150 }}
            placeholder="全部状态"
            options={Object.values(HazardStatus).map((value) => ({
              value,
              label: {
                [HazardStatus.PendingAssignment]: '待指派',
                [HazardStatus.Rectifying]: '整改中',
                [HazardStatus.PendingReview]: '待复核',
                [HazardStatus.Closed]: '已关闭',
              }[value],
            }))}
          />
        </Form.Item>
        <Form.Item name="level" label="等级">
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder="全部等级"
            options={Object.values(HazardLevel).map((value) => ({
              value,
              label: hazardLevelLabels[value],
            }))}
          />
        </Form.Item>
        <Form.Item name="keyword" label="关键字">
          <Input allowClear placeholder="搜索隐患标题/描述" style={{ width: 200 }} />
        </Form.Item>
        <Button htmlType="submit">筛选</Button>
        <Button
          onClick={() => {
            filterForm.resetFields();
            pagination.setPage(1);
            load({});
          }}
        >
          重置
        </Button>
      </Form>

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={hazards}
        locale={{ emptyText: <EmptyState description="暂无隐患记录" /> }}
        pagination={{ ...pagination.tablePagination, total }}
      />

      <Drawer
        title="隐患详情"
        width={600}
        open={Boolean(detail) && !action}
        onClose={() => setDetail(undefined)}
      >
        {detail && (
          <Space direction="vertical" size={16} className="full">
            <Space>
              <Tag color={hazardLevelColors[detail.level]}>
                {hazardLevelLabels[detail.level]}
              </Tag>
              <StatusBadge status={detail.status} />
              {detail.overdue && <Tag color="red">已超期</Tag>}
              {detail.escalated && (
                <Tag color="volcano" icon={<ArrowUpOutlined />}>
                  已升级为事件 #{detail.escalationIncidentId}
                </Tag>
              )}
            </Space>
            <Typography.Title level={4}>{detail.title}</Typography.Title>
            {detail.description && (
              <Typography.Paragraph>{detail.description}</Typography.Paragraph>
            )}
            {detail.escalated && detail.escalationIncidentId && (
              <Alert
                type="warning"
                showIcon
                message={`该隐患超期未关闭，已升级为安全事件 #${detail.escalationIncidentId}`}
                action={
                  <Button
                    size="small"
                    type="link"
                    onClick={() => navigate(`/incidents?fromHazard=${detail.escalationIncidentId}`)}
                  >
                    查看事件
                  </Button>
                }
              />
            )}
            {detail.overdue && detail.status !== HazardStatus.Closed && !detail.escalated && (
              <Alert
                type="error"
                showIcon
                message={`该隐患已于 ${detail.deadline} 超期，请尽快处理`}
              />
            )}
            {detail.returnReason && (
              <Alert
                type="warning"
                showIcon
                message="复核退回原因"
                description={detail.returnReason}
              />
            )}
            <Descriptions column={2} bordered size="small">
              <Descriptions.Item label="来源检查">
                检查 #{detail.sourceInspectionId}
              </Descriptions.Item>
              <Descriptions.Item label="检查项">
                {detail.sourceItemId ? `检查项 #${detail.sourceItemId}` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="提交检查人">
                {detail.inspectorId ? <UserAvatar userId={detail.inspectorId} /> : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="整改责任人">
                {detail.assigneeId ? <UserAvatar userId={detail.assigneeId} /> : '未指派'}
              </Descriptions.Item>
              <Descriptions.Item label="整改期限">
                {detail.deadline ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="提交整改时间">
                {detail.submittedAt ? dayjs(detail.submittedAt).format('YYYY-MM-DD HH:mm') : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="升级事件" span={2}>
                {detail.escalated && detail.escalationIncidentId ? (
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0 }}
                    onClick={() => navigate(`/incidents?fromHazard=${detail.escalationIncidentId}`)}
                  >
                    安全事件 #{detail.escalationIncidentId}
                    {detail.escalatedAt ? `（${dayjs(detail.escalatedAt).format('YYYY-MM-DD HH:mm')}）` : ''}
                  </Button>
                ) : (
                  <Typography.Text type="secondary">未升级</Typography.Text>
                )}
              </Descriptions.Item>
            </Descriptions>
            {detail.rectificationNote && (
              <div>
                <Typography.Text strong>整改说明：</Typography.Text>
                <Typography.Paragraph>{detail.rectificationNote}</Typography.Paragraph>
              </div>
            )}
            <div>
              <Typography.Text strong>处理时间线</Typography.Text>
              <Timeline
                className="hazard-timeline"
                items={(detail.timeline ?? []).map((item) => ({
                  children: (
                    <Space direction="vertical" size={0}>
                      <Typography.Text type="secondary">
                        {dayjs(item.at).format('YYYY-MM-DD HH:mm')}
                      </Typography.Text>
                      <Typography.Text>
                        {item.label}
                        {item.actorId ? `（人员 #${item.actorId}）` : ''}
                      </Typography.Text>
                      {item.note && (
                        <Typography.Text type="secondary">{item.note}</Typography.Text>
                      )}
                    </Space>
                  ),
                }))}
              />
            </div>
            <Space>
              {detail.status === HazardStatus.PendingAssignment && canAssignHazard(user.role) && (
                <Button
                  type="primary"
                  onClick={() => {
                    setAction({ type: 'assign' });
                    assignForm.setFieldsValue({ deadlineDays: 3 });
                  }}
                >
                  指派整改人
                </Button>
              )}
              {detail.status === HazardStatus.Rectifying && canRectifyHazard(user.role) && (
                <Button type="primary" onClick={() => setAction({ type: 'rectify' })}>
                  提交整改说明
                </Button>
              )}
              {detail.status === HazardStatus.PendingReview && canReviewHazard(user.role) && (
                <Button type="primary" onClick={() => setAction({ type: 'review' })}>
                  去复核
                </Button>
              )}
            </Space>
          </Space>
        )}
      </Drawer>

      <Drawer
        title="指派整改人"
        width={460}
        open={action?.type === 'assign'}
        onClose={() => setAction(undefined)}
      >
        <Form form={assignForm} layout="vertical" onFinish={handleAssign}>
          <Form.Item
            name="assigneeId"
            label="整改责任人"
            rules={[{ required: true, message: '请选择整改责任人' }]}
          >
            <Select options={assigneeOptions} placeholder="选择责任人" />
          </Form.Item>
          <Form.Item
            name="deadlineDays"
            label="整改期限（自然日）"
            rules={[{ required: true, message: '请输入整改期限' }]}
          >
            <InputNumber min={0} max={365} className="full" addonAfter="天" />
          </Form.Item>
          <Form.Item name="note" label="指派说明">
            <Input.TextArea rows={3} placeholder="可填写整改要求或注意事项" />
          </Form.Item>
          <Button type="primary" htmlType="submit">
            确认指派
          </Button>
        </Form>
      </Drawer>

      <Drawer
        title="提交整改说明"
        width={460}
        open={action?.type === 'rectify'}
        onClose={() => setAction(undefined)}
      >
        <Form form={rectifyForm} layout="vertical" onFinish={handleRectify}>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message="提交后将进入待复核状态，由安全管理员/管理员复核。"
          />
          <Form.Item
            name="rectificationNote"
            label="整改说明"
            rules={[{ required: true, message: '请填写整改说明' }]}
          >
            <Input.TextArea rows={5} placeholder="请描述整改措施、整改结果等" />
          </Form.Item>
          <Button type="primary" htmlType="submit">
            提交整改
          </Button>
        </Form>
      </Drawer>

      <Drawer
        title="隐患复核"
        width={500}
        open={action?.type === 'review'}
        onClose={() => setAction(undefined)}
      >
        <Form form={reviewForm} layout="vertical">
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            message="仅安全管理员/管理员可复核；通过则关闭隐患，退回需填写原因。"
          />
          <Form.Item
            name="reason"
            label="复核备注"
            extra="复核通过时可选填备注；退回整改时必填原因。"
          >
            <Input.TextArea rows={4} placeholder="若复核不通过，请说明退回原因；通过时可留空" />
          </Form.Item>
          <Space>
            <Button type="primary" onClick={handleReviewApproved}>
              复核通过并关闭
            </Button>
            <Button danger onClick={handleReviewRejected}>
              退回整改
            </Button>
          </Space>
        </Form>
      </Drawer>
    </Space>
  );
}
