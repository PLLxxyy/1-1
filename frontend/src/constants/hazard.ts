import { HazardLevel, HazardStatus } from '../types/enums';

export const hazardLevelLabels: Record<HazardLevel, string> = {
  [HazardLevel.Low]: '低',
  [HazardLevel.Medium]: '中',
  [HazardLevel.High]: '高',
  [HazardLevel.Critical]: '重大',
};

export const hazardLevelColors: Record<HazardLevel, string> = {
  [HazardLevel.Low]: 'blue',
  [HazardLevel.Medium]: 'gold',
  [HazardLevel.High]: 'orange',
  [HazardLevel.Critical]: 'red',
};

export const hazardStatusLabels: Record<HazardStatus, string> = {
  [HazardStatus.PendingAssignment]: '待指派',
  [HazardStatus.Rectifying]: '整改中',
  [HazardStatus.PendingReview]: '待复核',
  [HazardStatus.Closed]: '已关闭',
};
