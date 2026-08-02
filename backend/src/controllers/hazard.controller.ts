import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { hazardRoutes } from '../routes/hazard.routes';
import { HazardService } from '../services/hazard.service';
import { HazardStatus, SeverityLevel, UserRole } from '../types/enums';
import { RequestWithUser } from '../types/interfaces';
import { assertRole } from '../middlewares/rbac.middleware';
import { ok, page } from '../utils/response';

@Controller(hazardRoutes.base)
export class HazardController {
  constructor(private readonly hazardService: HazardService) {}

  @Get()
  async list(
    @Query('status') status?: HazardStatus,
    @Query('level') level?: SeverityLevel,
    @Query('page') currentPage?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const result = await this.hazardService.list({
      status,
      level,
      page: Number(currentPage ?? 1),
      pageSize: Number(pageSize ?? 20),
    });
    return page(result.items, result.total, result.page, result.pageSize);
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    return ok(await this.hazardService.getById(Number(id)));
  }

  @Post(hazardRoutes.escalateOverdue)
  async escalateOverdue(@Req() req: RequestWithUser) {
    req.auditAction = '超期隐患升级';
    return ok(await this.hazardService.escalateOverdue(req.user?.id), '超期隐患升级完成');
  }

  @Patch(hazardRoutes.assign)
  async assign(
    @Param('id') id: string,
    @Body() body: { assigneeId: number; level?: SeverityLevel; deadlineDays?: number },
    @Req() req: RequestWithUser,
  ) {
    assertRole(req, UserRole.Inspector, UserRole.SafetyManager, UserRole.Admin);
    req.auditAction = '隐患指派';
    return ok(await this.hazardService.assign(Number(id), body, req.user?.id ?? 1), '隐患已指派');
  }

  @Patch(hazardRoutes.rectify)
  async rectify(@Param('id') id: string, @Body() body: { note: string }, @Req() req: RequestWithUser) {
    assertRole(req, UserRole.Inspector, UserRole.SafetyManager, UserRole.Admin);
    req.auditAction = '隐患整改提交';
    return ok(await this.hazardService.submitRectification(Number(id), body.note, req.user?.id ?? 1), '整改说明已提交');
  }

  @Patch(hazardRoutes.review)
  async review(
    @Param('id') id: string,
    @Body() body: { approved: boolean; reason?: string },
    @Req() req: RequestWithUser,
  ) {
    assertRole(req, UserRole.Admin, UserRole.SafetyManager);
    req.auditAction = '隐患复核';
    return ok(await this.hazardService.review(Number(id), body.approved, body.reason, req.user?.id ?? 1));
  }
}
