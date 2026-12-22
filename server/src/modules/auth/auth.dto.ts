import { Transform } from 'class-transformer';
import {
  Equals,
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const normalizedEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

const TERMS_MESSAGE =
  'Hãy đồng ý với Điều khoản sử dụng và Chính sách bảo mật để tiếp tục.';

export class RegisterDto {
  @Transform(normalizedEmail)
  @IsEmail({}, { message: 'Email không hợp lệ' })
  email!: string;

  @IsString()
  @MinLength(8, { message: 'Mật khẩu tối thiểu 8 ký tự' })
  @MaxLength(72, { message: 'Mật khẩu tối đa 72 ký tự' })
  password!: string;

  @IsString()
  @MinLength(1, { message: 'Tên không được để trống' })
  @MaxLength(200, { message: 'Tên tối đa 200 ký tự' })
  name!: string;

  @Equals(true, { message: TERMS_MESSAGE }) acceptTerms!: boolean;

  @IsOptional() @IsString() @MaxLength(16) ref?: string;
}

export class LoginDto {
  @Transform(normalizedEmail)
  @IsEmail({}, { message: 'Email không hợp lệ' })
  email!: string;

  @IsString()
  password!: string;
}

export class ChangePasswordDto {
  @IsString()
  @MaxLength(72, { message: 'Mật khẩu tối đa 72 ký tự' })
  currentPassword!: string;

  @IsString()
  @MinLength(8, { message: 'Mật khẩu tối thiểu 8 ký tự' })
  @MaxLength(72, { message: 'Mật khẩu tối đa 72 ký tự' })
  newPassword!: string;
}

export class VerifyCodeDto {
  @Transform(normalizedEmail)
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @MaxLength(254)
  email!: string;

  @Matches(/^\d{6}$/, { message: 'Mã xác minh gồm 6 chữ số' })
  code!: string;
}

export class ResendCodeDto {
  @Transform(normalizedEmail)
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @MaxLength(254)
  email!: string;
}

export class ForgotPasswordDto {
  @Transform(normalizedEmail)
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @MaxLength(254)
  email!: string;
}

export class ResetPasswordDto {
  @Transform(normalizedEmail)
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @MaxLength(254)
  email!: string;

  @Matches(/^\d{6}$/, { message: 'Mã xác minh gồm 6 chữ số' })
  code!: string;

  @IsString()
  @MinLength(8, { message: 'Mật khẩu tối thiểu 8 ký tự' })
  @MaxLength(72, { message: 'Mật khẩu tối đa 72 ký tự' })
  newPassword!: string;
}

export class GoogleLoginDto {
  @IsString()
  @MinLength(1, { message: 'Thiếu ID token' })
  idToken!: string;

  @Equals(true, { message: TERMS_MESSAGE }) acceptTerms!: boolean;

  @IsOptional() @IsString() @MaxLength(16) ref?: string;
}
