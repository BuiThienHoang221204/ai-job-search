import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EmailCodePurpose } from '@/generated/prisma/enums';
import { MINUTE_MS } from '@/common/duration';
import { PrismaService } from '@/prisma/prisma.service';
import {
  codeMail,
  hashCode,
  newCode,
  mailPurpose,
  sameHash,
  secondsUntilResend,
} from '../email-code.utils';
import { MailService } from './mail.service';

const TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const RESEND_AFTER_MS = MINUTE_MS;

const EXPIRED = {
  message:
    'Mã này đã hết hạn hoặc bị nhập sai quá 5 lần nên không dùng được nữa. Gửi mã mới để tiếp tục.',
  reason: 'CODE_EXPIRED',
};

type SignupData = { name: string; passwordHash: string; ref?: string };

type PendingCode = {
  name: string | null;
  passwordHash: string | null;
  ref: string | null;
};

@Injectable()
export class EmailCodeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  /** Gửi mã cho một mục đích (đăng ký/xác minh, hoặc đặt lại mật khẩu); trong 60 giây sau lần gửi trước thì chỉ cập nhật dữ liệu đăng ký, không gửi thêm thư — trừ mã đặt lại đã bị đốt hết lượt thử. */
  async start(
    email: string,
    signup: SignupData | null,
    purpose: EmailCodePurpose,
  ): Promise<void> {
    const data = {
      name: signup?.name ?? null,
      passwordHash: signup?.passwordHash ?? null,
      ref: signup?.ref ?? null,
    };
    const current = await this.prisma.emailCode.findUnique({
      where: { email_purpose: { email, purpose } },
      select: { sentAt: true, attempts: true },
    });
    const burned =
      purpose === 'RESET' &&
      current !== null &&
      current.attempts >= MAX_ATTEMPTS;
    if (!burned && secondsUntilResend(current?.sentAt, RESEND_AFTER_MS) > 0) {
      await this.prisma.emailCode.updateMany({
        where: { email, purpose },
        data,
      });
      return;
    }
    await this.send(email, data, purpose);
  }

  async resend(email: string): Promise<void> {
    const pending = await this.prisma.emailCode.findUnique({
      where: { email_purpose: { email, purpose: 'SIGNUP' } },
      select: { name: true, passwordHash: true, ref: true, sentAt: true },
    });
    if (!pending) {
      throw new BadRequestException(
        'Phiên xác minh đã hết hạn. Hãy điền lại thông tin để nhận mã mới.',
      );
    }
    const wait = secondsUntilResend(pending.sentAt, RESEND_AFTER_MS);
    if (wait > 0) {
      throw new BadRequestException(
        `Mã vừa được gửi. Đợi ${wait} giây rồi gửi lại.`,
      );
    }
    await this.send(
      email,
      {
        name: pending.name,
        passwordHash: pending.passwordHash,
        ref: pending.ref,
      },
      'SIGNUP',
    );
  }

  async consume(
    email: string,
    code: string,
    purpose: EmailCodePurpose,
  ): Promise<PendingCode> {
    const row = await this.prisma.emailCode.findUnique({
      where: { email_purpose: { email, purpose } },
    });
    if (!row || row.expiresAt <= new Date() || row.attempts >= MAX_ATTEMPTS) {
      throw new BadRequestException(EXPIRED);
    }

    const secret = this.config.get<string>('auth.jwtSecret')!;
    if (!sameHash(hashCode(secret, email, code), row.codeHash)) {
      const bumped = await this.prisma.emailCode.updateMany({
        where: {
          email,
          purpose,
          codeHash: row.codeHash,
          attempts: { lt: MAX_ATTEMPTS },
        },
        data: { attempts: { increment: 1 } },
      });
      const left = MAX_ATTEMPTS - row.attempts - 1;
      if (bumped.count === 0 || left <= 0) {
        throw new BadRequestException(EXPIRED);
      }
      throw new BadRequestException(`Mã không đúng. Bạn còn ${left} lần thử.`);
    }

    const claimed = await this.prisma.emailCode.deleteMany({
      where: {
        email,
        purpose,
        codeHash: row.codeHash,
        expiresAt: { gt: new Date() },
        attempts: { lt: MAX_ATTEMPTS },
      },
    });
    if (claimed.count === 0) throw new BadRequestException(EXPIRED);
    return { name: row.name, passwordHash: row.passwordHash, ref: row.ref };
  }

  private async send(
    email: string,
    data: PendingCode,
    codePurpose: EmailCodePurpose,
  ): Promise<void> {
    const code = newCode();
    const secret = this.config.get<string>('auth.jwtSecret')!;
    const fields = {
      ...data,
      codeHash: hashCode(secret, email, code),
      expiresAt: new Date(Date.now() + TTL_MINUTES * MINUTE_MS),
      sentAt: new Date(),
      attempts: 0,
    };
    await this.prisma.emailCode.upsert({
      where: { email_purpose: { email, purpose: codePurpose } },
      create: { email, purpose: codePurpose, ...fields },
      update: fields,
    });

    const mailKind = mailPurpose(codePurpose, data.passwordHash);
    try {
      await this.mail.send({
        to: email,
        ...codeMail(
          code,
          mailKind,
          TTL_MINUTES,
          this.config.get<string>('mail.webUrl')!,
          this.config.get<string>('mail.replyTo')!,
        ),
      });
    } catch (error) {
      await this.prisma.emailCode.updateMany({
        where: { email, purpose: codePurpose },
        data: { sentAt: new Date(0) },
      });
      throw error;
    }
  }
}
