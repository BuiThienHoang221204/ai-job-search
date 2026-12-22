import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService, type AuthResult } from './services/auth.service';
import {
  AUTH_COOKIE,
  REFRESH_COOKIE,
  clearAuthCookies,
  setAccessCookie,
  setRefreshCookie,
} from './auth.cookie';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { Public } from '@/common/decorators/public.decorator';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  GoogleLoginDto,
  LoginDto,
  RegisterDto,
  ResendCodeDto,
  ResetPasswordDto,
  VerifyCodeDto,
} from './auth.dto';
import { EmailCodeService } from './services/email-code.service';
import type { AuthUser } from '@/common/types/auth-user';
import { ThrottleAuth, ThrottleMail } from '@/common/throttle';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly emailCodes: EmailCodeService,
  ) {}

  @Public()
  @ThrottleAuth()
  @ApiOperation({
    summary: 'Đăng ký: gửi mã xác minh, tài khoản tạo khi nhập đúng mã',
  })
  @Post('register')
  @HttpCode(202)
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @ThrottleAuth()
  @ApiOperation({ summary: 'Đăng nhập hệ thống' })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.login(dto);
    if ('verificationRequired' in result) {
      response.status(202);
      return result;
    }
    return issue(response, result);
  }

  @Public()
  @ThrottleAuth()
  @ApiOperation({ summary: 'Đăng nhập / đăng ký bằng Google' })
  @Post('google')
  @HttpCode(200)
  async google(
    @Body() dto: GoogleLoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return issue(
      response,
      await this.auth.loginWithGoogle(dto.idToken, dto.ref),
    );
  }

  @Public()
  @ThrottleAuth()
  @ApiOperation({ summary: 'Nhập mã xác minh email rồi đăng nhập' })
  @Post('verify-code')
  @HttpCode(200)
  async verifyCode(
    @Body() dto: VerifyCodeDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return issue(response, await this.auth.verifyCode(dto.email, dto.code));
  }

  @Public()
  @ThrottleMail()
  @ApiOperation({ summary: 'Gửi lại mã xác minh email' })
  @Post('resend-code')
  @HttpCode(200)
  async resendCode(@Body() dto: ResendCodeDto) {
    await this.emailCodes.resend(dto.email);
    return { ok: true };
  }

  @Public()
  @ThrottleAuth()
  @ApiOperation({ summary: 'Đổi refresh token lấy cặp token mới' })
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const cookies = (request as { cookies?: Record<string, unknown> }).cookies;
    const token = cookies?.[REFRESH_COOKIE];
    return issue(
      response,
      await this.auth.refresh(typeof token === 'string' ? token : undefined),
    );
  }

  @Public()
  @ApiOperation({ summary: 'Đăng xuất khỏi hệ thống' })
  @Post('logout')
  @HttpCode(200)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const cookies = request.cookies as Record<string, string> | undefined;
    await this.auth.logout(cookies?.[AUTH_COOKIE]);
    clearAuthCookies(response);
    return { ok: true };
  }

  @Public()
  @ThrottleMail()
  @ApiOperation({
    summary:
      'Gửi mã đặt lại mật khẩu; trả như nhau dù email có tồn tại hay không',
  })
  @Post('forgot-password')
  @HttpCode(202)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.auth.forgotPassword(dto.email);
    return {
      message:
        'Nếu email này có tài khoản, chúng tôi đã gửi mã đặt lại mật khẩu. Hãy kiểm tra hộp thư.',
    };
  }

  @Public()
  @ThrottleAuth()
  @ApiOperation({
    summary:
      'Đặt lại mật khẩu bằng mã 6 số, thu hồi mọi phiên cũ và đăng nhập luôn',
  })
  @Post('reset-password')
  @HttpCode(200)
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return issue(response, await this.auth.resetPassword(dto));
  }

  @ApiBearerAuth()
  @ThrottleAuth()
  @ApiOperation({
    summary: 'Đổi mật khẩu, thu hồi mọi phiên khác và cấp lại token',
  })
  @Post('change-password')
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return issue(response, await this.auth.changePassword(user.id, dto));
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xoá tài khoản và mọi dữ liệu của người gọi' })
  @Delete('account')
  @HttpCode(200)
  async deleteAccount(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.auth.deleteAccount(user.id);
    clearAuthCookies(response);
    return { ok: true };
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lấy thông tin tài khoản hiện tại' })
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }
}

const issue = (response: Response, result: AuthResult) => {
  setAccessCookie(response, result.accessToken);
  setRefreshCookie(response, result.refreshToken);
  return { user: result.user };
};
