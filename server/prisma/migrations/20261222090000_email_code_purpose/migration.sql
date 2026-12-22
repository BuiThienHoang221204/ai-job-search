-- Mã đăng ký và mã đặt lại mật khẩu phải cùng tồn tại cho một email,
-- nên khoá chính chuyển từ `email` sang `(email, purpose)`.
CREATE TYPE "EmailCodePurpose" AS ENUM ('SIGNUP', 'RESET');

ALTER TABLE "email_codes"
  ADD COLUMN "purpose" "EmailCodePurpose" NOT NULL DEFAULT 'SIGNUP';

ALTER TABLE "email_codes" DROP CONSTRAINT "email_codes_pkey";
ALTER TABLE "email_codes" ADD CONSTRAINT "email_codes_pkey" PRIMARY KEY ("email", "purpose");
