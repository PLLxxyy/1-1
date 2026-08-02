import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { assertRole } from '../middlewares/rbac.middleware';
import { hazardRoutes } from '../routes/hazard.routes';
import { HazardService } from '../services/hazard.service';
import { RequestWithUser } from '../types/interfaces';
import { HazardLevel, HazardStatus, UserRole } from '../types/enums';
import { ok, page } from '../utils/response';

@Controller(hazardRoutes.base)
export class HazardController {
  constructor(private readonly hazardService: HazardService) {}

  @Get()
  async list(
    @Query('status') status?: HazardStatus,
    @Query('level') level?: HazardLevel,
    @Query('keyword') keyword?: string,
    @Query('page') currentPage?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const result = await this.hazardService.list({
      status,
      level,
      keyword,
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
    assertRole(req, UserRole.Inspector, UserRole.SafetyManager, UserRole.Admin);
    req.auditAction = '超期隐患批量升级';
    const result = await this.hazardService.escalateOverdue(req.user?.id ?? 0);
    const skipped = (result as { skipped?: unknown[] }).skipped?.length ?? 0;
    const errors = (result as { errors?: unknown[] }).errors?.length ?? 0;
    let message = `本次新升级 ${result.escalatedCount} 条超期隐患`;
    if (skipped) message += `，${skipped} 条已升级跳过`;
    if (errors) message += `，${errors} 条升级失败`;
    return ok(result, message);
  }

  @Post(hazardRoutes.escalate)
  async escalate(@Param('id') id: string, @Req() req: RequestWithUser) {
    assertRole(req, UserRole.Inspector, UserRole.SafetyManager, UserRole.Admin);
    req.auditAction = '超期隐患手动升级';
    return ok(
      await this.hazardService.escalateOne(Number(id), req.user?.id ?? 0),
      '隐患已升级为安全事件',
    );
  }

  @Patch(hazardRoutes.assign)
  async assign(
    @Param('id') id: string,
    @Body()
    body: { assigneeId: number; deadlineDays?: number; note?: string },
    @Req() req: RequestWithUser,
  ) {
    assertRole(req, UserRole.Inspector, UserRole.SafetyManager, UserRole.Admin);
    req.auditAction = '隐患整改指派';
    return ok(
      await this.hazardService.assign(
        Number(id),
        body,
        req.user?.id ?? 0,
      ),
      '整改人已指派',
    );
  }

  @Patch(hazardRoutes.rectify)
  async rectify(
    @Param('id') id: string,
    @Body()
    body: { rectificationNote: string; photoUrls?: string[] },
    @Req() req: RequestWithUser,
  ) {
    assertRole(req, UserRole.Inspector, UserRole.SafetyManager, UserRole.Admin);
    req.auditAction = '隐患整改提交';
    return ok(
      await this.hazardService.submitRectification(
        Number(id),
        body,
        req.user?.id ?? 0,
      ),
      '整改说明已提交',
    );
  }

  @Patch(hazardRoutes.review)
  async review(
    @Param('id') id: string,
    @Body() body: { approved: boolean; reason?: string },
    @Req() req: RequestWithUser,
  ) {
    assertRole(req, UserRole.SafetyManager, UserRole.Admin);
    req.auditAction = body.approved ? '隐患复核通过' : '隐患复核退回';
    return ok(
      await this.hazardService.review(Number(id), body, req.user?.id ?? 0),
      body.approved ? '隐患已关闭' : '已退回整改',
    );
  }
}
