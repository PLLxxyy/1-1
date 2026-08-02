import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  DatePicker,
  Drawer,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Timeline,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { EmptyState } from '../components/common/EmptyState';
import { HazardStatusTag } from '../components/common/HazardStatusTag';
import { RiskLevelTag } from '../components/common/RiskLevelTag';
import { UserAvatar } from '../components/common/UserAvatar';
import { useHazardStore } from '../stores/hazardStore';
import { useAuthStore } from '../stores/authStore';
import { HazardStatus, SeverityLevel } from '../types/enums';
import type { SafetyHazard } from '../types';
import { severityLabels } from '../constants/severityColors';
import { canAssignHazard, canReviewHazard } from '../types/roles';

const statusLabels: Record<HazardStatus, string> = {
  [HazardStatus.Pending]: '待指派',
  [HazardStatus.Rectifying]: '整改中',
  [HazardStatus.Reviewing]: '待复核',
  [HazardStatus.Closed]: '已关闭',
};

const workerOptions = [1, 2, 3, 4].map((value) => ({ value, label: `人员 #${value}` }));

export function HazardManage() {
  const { hazards, loading, escalateThenLoad, loadHazards, assignHazard, rectifyHazard, reviewHazard } =
    useHazardStore();
  const user = useAuthStore((state) => state.user);
  const [filterForm] = Form.useForm();
  const [assignForm] = Form.useForm();
  const [rectifyForm] = Form.useForm();
  const [detail, setDetail] = useState<SafetyHazard>();
  const [assignTarget, setAssignTarget] = useState<SafetyHazard>();
  const [rectifyTarget, setRectifyTarget] = useState<SafetyHazard>();

  useEffect(() => {
    // 页面加载时先触发超期隐患升级，再拉取列表
    escalateThenLoad();
  }, [escalateThenLoad]);

  const columns: ColumnsType<SafetyHazard> = useMemo(
    () => [
      {
        title: '隐患',
        dataIndex: 'title',
        render: (text, record) => (
          <Button type="link" onClick={() => setDetail(record)}>
            {text}
          </Button>
        ),
      },
      { title: '来源检查', dataIndex: 'inspectionName' },
      { title: '检查项', dataIndex: 'inspectionItemName' },
      { title: '等级', dataIndex: 'severity', render: (level) => <RiskLevelTag level={level} /> },
      {
        title: '责任人',
        dataIndex: 'assigneeId',
        render: (assigneeId: number | null) =>
          assigneeId ? <UserAvatar userId={assigneeId} /> : <Typography.Text type="secondary">未指派</Typography.Text>,
      },
      {
        title: '整改期限',
        dataIndex: 'deadline',
        render: (deadline: string | null) => (deadline ? dayjs(deadline).format('YYYY-MM-DD') : '—'),
      },
      {
        title: '状态',
        dataIndex: 'status',
        render: (status, record) => (
          <Space size={4} wrap>
            <HazardStatusTag status={status} />
            {record.overdue && <Tag color="red">已超期{record.overdueDays > 0 ? ` ${record.overdueDays}天` : ''}</Tag>}
            {record.escalated && (
              <Tag color="volcano">已升级 · 事件#{record.escalatedIncidentId}</Tag>
            )}
          </Space>
        ),
      },
      {
        title: '操作',
        render: (_, record) => (
          <Space wrap>
            {canAssignHazard(user.role) &&
              (record.status === HazardStatus.Pending || record.status === HazardStatus.Rectifying) && (
                <Button
                  size="small"
                  onClick={() => {
                    setAssignTarget(record);
                    assignForm.setFieldsValue({
                      assigneeId: record.assigneeId ?? undefined,
                      severity: record.severity,
                      deadline: record.deadline ? dayjs(record.deadline) : undefined,
                    });
                  }}
                >
                  {record.status === HazardStatus.Pending ? '指派整改' : '重新指派'}
                </Button>
              )}
            {record.status === HazardStatus.Rectifying && (
              <Button
                size="small"
                onClick={() => {
                  setRectifyTarget(record);
                  rectifyForm.setFieldsValue({ rectifyNote: record.rectifyNote ?? '' });
                }}
              >
                提交整改
              </Button>
            )}
            {canReviewHazard(user.role) && record.status === HazardStatus.Reviewing && (
              <>
                <Button size="small" type="primary" onClick={() => handleReview(record, true)}>
                  复核通过
                </Button>
                <Button size="small" danger onClick={() => handleReviewReject(record)}>
                  退回
                </Button>
              </>
            )}
          </Space>
        ),
      },
    ],
    [assignForm, rectifyForm, user.role],
  );

  async function handleReview(record: SafetyHazard, approved: boolean, note?: string) {
    await reviewHazard(record.id, approved, note);
    message.success(approved ? '复核通过，隐患已关闭' : '已退回整改');
  }

  function handleReviewReject(record: SafetyHazard) {
    let reason = '';
    Modal.confirm({
      title: '退回整改',
      content: (
        <Input.TextArea
          rows={3}
          placeholder="请填写退回原因"
          onChange={(event) => {
            reason = event.target.value;
          }}
        />
      ),
      okText: '确认退回',
      cancelText: '取消',
      async onOk() {
        if (!reason.trim()) {
          message.error('退回必须填写原因');
          return Promise.reject();
        }
        await handleReview(record, false, reason.trim());
      },
    });
  }

  async function submitAssign(values: { assigneeId: number; deadline: dayjs.Dayjs; severity: SeverityLevel }) {
    if (!assignTarget) return;
    await assignHazard(
      assignTarget.id,
      values.assigneeId,
      values.deadline.format('YYYY-MM-DD'),
      values.severity,
    );
    message.success('已指派整改人');
    setAssignTarget(undefined);
    assignForm.resetFields();
  }

  async function submitRectify(values: { rectifyNote: string }) {
    if (!rectifyTarget) return;
    await rectifyHazard(rectifyTarget.id, values.rectifyNote);
    message.success('整改说明已提交，等待复核');
    setRectifyTarget(undefined);
    rectifyForm.resetFields();
  }

  return (
    <Space direction="vertical" size={16} className="page">
      <div className="page-header">
        <div>
          <Typography.Title level={2}>隐患管理</Typography.Title>
          <Typography.Text type="secondary">检查未通过项自动生成隐患，指派、整改、复核全流程闭环</Typography.Text>
        </div>
      </div>

      <Form
        form={filterForm}
        layout="inline"
        className="filter-bar"
        onFinish={(values) => loadHazards(values)}
      >
        <Form.Item name="status" label="状态">
          <Select
            allowClear
            style={{ width: 160 }}
            options={Object.values(HazardStatus).map((value) => ({ value, label: statusLabels[value] }))}
          />
        </Form.Item>
        <Form.Item name="severity" label="等级">
          <Select
            allowClear
            style={{ width: 140 }}
            options={Object.values(SeverityLevel).map((value) => ({ value, label: severityLabels[value] }))}
          />
        </Form.Item>
        <Space>
          <Button htmlType="submit">筛选</Button>
          <Button
            onClick={() => {
              filterForm.resetFields();
              loadHazards({});
            }}
          >
            重置
          </Button>
        </Space>
      </Form>

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={hazards}
        locale={{ emptyText: <EmptyState description="暂无隐患记录" /> }}
      />

      <Modal
        title="指派整改"
        open={Boolean(assignTarget)}
        onCancel={() => setAssignTarget(undefined)}
        onOk={() => assignForm.submit()}
        okText="确认指派"
        cancelText="取消"
      >
        <Form form={assignForm} layout="vertical" onFinish={submitAssign}>
          <Form.Item name="assigneeId" label="整改责任人" rules={[{ required: true, message: '请选择整改人' }]}>
            <Select options={workerOptions} />
          </Form.Item>
          <Form.Item name="severity" label="隐患等级" rules={[{ required: true }]}>
            <Select options={Object.values(SeverityLevel).map((value) => ({ value, label: severityLabels[value] }))} />
          </Form.Item>
          <Form.Item name="deadline" label="整改期限（自然日）" rules={[{ required: true, message: '请选择整改期限' }]}>
            <DatePicker className="full" disabledDate={(current) => current && current < dayjs().startOf('day')} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="提交整改说明"
        open={Boolean(rectifyTarget)}
        onCancel={() => setRectifyTarget(undefined)}
        onOk={() => rectifyForm.submit()}
        okText="提交整改"
        cancelText="取消"
      >
        <Form form={rectifyForm} layout="vertical" onFinish={submitRectify}>
          <Form.Item name="rectifyNote" label="整改说明" rules={[{ required: true, message: '请填写整改说明' }]}>
            <Input.TextArea rows={4} placeholder="请描述整改措施与结果" />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer title="隐患详情" width={560} open={Boolean(detail)} onClose={() => setDetail(undefined)}>
        {detail && (
          <Space direction="vertical" size={16} className="full">
            <Typography.Title level={4}>{detail.title}</Typography.Title>
            <Space wrap>
              <RiskLevelTag level={detail.severity} />
              <HazardStatusTag status={detail.status} />
              {detail.overdue && (
                <Tag color="red">已超期{detail.overdueDays > 0 ? ` ${detail.overdueDays}天` : ''}</Tag>
              )}
              {detail.escalated && <Tag color="volcano">已升级 · 事件#{detail.escalatedIncidentId}</Tag>}
            </Space>
            <Typography.Text type="secondary">
              来源检查：{detail.inspectionName} / 检查项：{detail.inspectionItemName}
            </Typography.Text>
            {detail.description && <Typography.Paragraph>{detail.description}</Typography.Paragraph>}
            <Space direction="vertical" size={4}>
              <Typography.Text>
                责任人：{detail.assigneeId ? `人员 #${detail.assigneeId}` : '未指派'}
              </Typography.Text>
              <Typography.Text>
                整改期限：{detail.deadline ? dayjs(detail.deadline).format('YYYY-MM-DD') : '—'}
              </Typography.Text>
              {detail.rectifyNote && <Typography.Text>整改说明：{detail.rectifyNote}</Typography.Text>}
              {detail.escalated && (
                <Typography.Text type="danger">
                  已于 {detail.escalatedAt ? dayjs(detail.escalatedAt).format('YYYY-MM-DD HH:mm') : '—'} 升级为安全事件 #
                  {detail.escalatedIncidentId}
                </Typography.Text>
              )}
            </Space>
            <Timeline
              items={(detail.timeline ?? []).map((item) => ({
                children: `${dayjs(item.at).format('MM-DD HH:mm')} ${item.label}${item.note ? `：${item.note}` : ''}`,
              }))}
            />
          </Space>
        )}
      </Drawer>
    </Space>
  );
}
