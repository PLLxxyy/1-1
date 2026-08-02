import { Tag } from 'antd';
import { HazardStatus } from '../../types/enums';

const hazardStatusMap: Record<HazardStatus, { color: string; label: string }> = {
  [HazardStatus.Pending]: { color: 'gold', label: '待指派' },
  [HazardStatus.Rectifying]: { color: 'blue', label: '整改中' },
  [HazardStatus.Reviewing]: { color: 'purple', label: '待复核' },
  [HazardStatus.Closed]: { color: 'green', label: '已关闭' },
};

export function HazardStatusTag({ status }: { status: HazardStatus }) {
  const item = hazardStatusMap[status] ?? { color: 'default', label: String(status) };
  return <Tag color={item.color}>{item.label}</Tag>;
}
