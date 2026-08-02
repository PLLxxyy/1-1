import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { hazardRoutes } from '../routes/hazard.routes';
import { HazardService } from '../services/hazard.service';
import { HazardStatus, SeverityLevel, UserRole } from '../types/enums';
import { RequestWithUser } from '../types/interfaces';
import { ok, page } from '../utils/response';
import { assertRole } from '../middlewares/rbac.middleware';

@Controller(hazardRoutes.base)
export class HazardController {
  constructor(private readonly hazardService: HazardService) {}

  @Post(hazardRoutes.escalate)
  async escalate(@Req() req: RequestWithUser) {
    assertRole(req, UserRole.SafetyManager, UserRole.Admin, UserRole.Inspector);
    req.auditAction = '超期隐患升级触发';
    const result = await this.hazardService.escalateOverdue(req.user?.id ?? 1);
    return ok(result, result.escalated > 0 ? `已升级 ${result.escalated} 条隐患` : '暂无需要升级的隐患');
  }

  @Get(hazardRoutes.stats)
  async stats() {
    return ok(await this.hazardService.dashboardStats());
  }

  @Get(hazardRoutes.consistency)
  async consistency() {
    return ok(await this.hazardService.verifyChainConsistency());
  }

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

  @Patch(hazardRoutes.assign)
  async assign(
    @Param('id') id: string,
    @Body() body: { assigneeId: number; deadline: string; level?: SeverityLevel },
    @Req() req: RequestWithUser,
  ) {
    assertRole(req, UserRole.Inspector, UserRole.SafetyManager, UserRole.Admin);
    req.auditAction = '隐患整改指派';
    return ok(
      await this.hazardService.assign(Number(id), body, req.user?.id ?? 1),
      '隐患已指派整改人',
    );
  }

  @Patch(hazardRoutes.rectify)
  async rectify(
    @Param('id') id: string,
    @Body() body: { rectificationNote: string; rectificationPhotoUrls?: string[] },
    @Req() req: RequestWithUser,
  ) {
    assertRole(req, UserRole.Inspector, UserRole.SafetyManager, UserRole.Admin);
    req.auditAction = '隐患整改提交';
    return ok(
      await this.hazardService.submitRectification(Number(id), body, req.user?.id ?? 1),
      '整改说明已提交',
    );
  }

  @Patch(hazardRoutes.review)
  async review(
    @Param('id') id: string,
    @Body() body: { approved: boolean; note?: string },
    @Req() req: RequestWithUser,
  ) {
    assertRole(req, UserRole.SafetyManager, UserRole.Admin);
    req.auditAction = body.approved ? '隐患复核通过' : '隐患复核退回';
    return ok(
      await this.hazardService.review(Number(id), body, req.user?.id ?? 1),
      body.approved ? '隐患已关闭' : '隐患已退回整改',
    );
  }
}
