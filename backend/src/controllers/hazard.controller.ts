import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { hazardRoutes } from '../routes/hazard.routes';
import { HazardService } from '../services/hazard.service';
import { assertRole } from '../middlewares/rbac.middleware';
import { HazardStatus, SeverityLevel, UserRole } from '../types/enums';
import { RequestWithUser } from '../types/interfaces';
import { ok } from '../utils/response';

@Controller(hazardRoutes.base)
export class HazardController {
  constructor(private readonly hazardService: HazardService) {}

  @Get()
  async list(
    @Query('status') status?: HazardStatus,
    @Query('severity') severity?: SeverityLevel,
  ) {
    return ok(await this.hazardService.list({ status, severity }));
  }

  @Get(hazardRoutes.stats)
  async stats() {
    return ok(await this.hazardService.stats());
  }

  @Post(hazardRoutes.escalate)
  async escalateOverdue(@Req() req: RequestWithUser) {
    req.auditAction = '隐患超期升级';
    return ok(await this.hazardService.escalateOverdue(req.user?.id ?? 1));
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    return ok(await this.hazardService.getById(Number(id)));
  }

  @Patch(hazardRoutes.assign)
  async assign(
    @Param('id') id: string,
    @Body() body: { assigneeId: number; deadline: string; severity?: SeverityLevel },
    @Req() req: RequestWithUser,
  ) {
    assertRole(req, UserRole.Admin, UserRole.SafetyManager, UserRole.Inspector);
    req.auditAction = '隐患指派整改';
    return ok(await this.hazardService.assign(Number(id), body, req.user?.id ?? 1));
  }

  @Patch(hazardRoutes.rectify)
  async rectify(
    @Param('id') id: string,
    @Body() body: { rectifyNote: string },
    @Req() req: RequestWithUser,
  ) {
    req.auditAction = '隐患整改提交';
    return ok(
      await this.hazardService.submitRectification(Number(id), body.rectifyNote, req.user?.id ?? 1),
    );
  }

  @Patch(hazardRoutes.review)
  async review(
    @Param('id') id: string,
    @Body() body: { approved: boolean; note?: string },
    @Req() req: RequestWithUser,
  ) {
    assertRole(req, UserRole.Admin, UserRole.SafetyManager);
    req.auditAction = '隐患复核';
    return ok(await this.hazardService.review(Number(id), body, req.user?.id ?? 1));
  }
}
