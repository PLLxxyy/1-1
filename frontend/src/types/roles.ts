import { UserRole } from './enums';

export interface CurrentUser {
  id: number;
  name: string;
  role: UserRole;
}

export const roleLabels: Record<UserRole, string> = {
  [UserRole.Admin]: '系统管理员',
  [UserRole.SafetyManager]: '安全管理员',
  [UserRole.Inspector]: '巡检人员',
  [UserRole.Worker]: '施工人员',
};

export const canReviewCertification = (role: UserRole) =>
  role === UserRole.Admin || role === UserRole.SafetyManager;

export const canCloseIncident = (role: UserRole) =>
  role === UserRole.Admin || role === UserRole.SafetyManager;

export const canAssignHazard = (role: UserRole) =>
  role === UserRole.Inspector ||
  role === UserRole.SafetyManager ||
  role === UserRole.Admin;

export const canRectifyHazard = (role: UserRole) =>
  role === UserRole.Inspector ||
  role === UserRole.SafetyManager ||
  role === UserRole.Admin;

export const canReviewHazard = (role: UserRole) =>
  role === UserRole.Admin || role === UserRole.SafetyManager;

export const canEscalateHazard = (role: UserRole) =>
  role === UserRole.Inspector ||
  role === UserRole.SafetyManager ||
  role === UserRole.Admin;
