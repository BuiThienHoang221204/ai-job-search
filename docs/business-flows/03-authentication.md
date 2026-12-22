# 03 — Xác thực

> **Phạm vi:** `server/src/modules/auth/**`, `server/src/common/guards/**`, interceptor axios của hai frontend.
> **Nguyên tắc:** tài liệu mô tả hệ thống **as-is**. Code là nguồn sự thật duy nhất. Luồng chi tiết, validation và rủi ro đầy đủ nằm ở [modules/auth.md](./modules/auth.md); file này tóm tắt cơ chế.

## 1. Cơ chế token / phiên

| Thành phần | Giá trị | Nguồn |
|---|---|---|
| Kiểu | JWT ký HMAC bằng `JWT_SECRET` (một secret cho cả hai loại token) | [auth.service.ts](../../server/src/modules/auth/services/auth.service.ts) |
| Access token | `typ = access`, hạn `JWT_ACCESS_EXPIRES_IN` (15m), cookie `aijob_token` path `/` | [auth.cookie.ts](../../server/src/modules/auth/auth.cookie.ts) |
| Refresh token | `typ = refresh`, hạn `JWT_REFRESH_EXPIRES_IN` (7d), cookie `aijob_refresh` **path `/api/auth/refresh`** — chỉ đi qua mạng khi gọi refresh | [auth.cookie.ts](../../server/src/modules/auth/auth.cookie.ts) |
| Payload | `{ sub, email, typ, ver }` — `ver` = `User.tokenVersion` | [jwt-payload.ts](../../server/src/modules/auth/jwt-payload.ts) |
| Ext token *(2026-11-01)* | `typ = ext`, hạn 30 ngày, **không** đặt cookie — tiện ích Chrome tự giữ và gửi qua header `Authorization`; chỉ `ExtAuthGuard` nhận, chỉ dùng cho `/api/ext/*`; thu hồi bằng `tokenVersion` như hai loại trên | [ext.md](./modules/ext.md), [ADR 0022](../adr/0022-ext-token-tien-ich.md) |
| Cờ cookie | `httpOnly`, `sameSite=lax`, `secure` khi production, `domain = COOKIE_DOMAIN` nếu có. `maxAge` cố định 15 phút / 7 ngày (không đọc theo biến hạn JWT — [auth.md#R5](./modules/auth.md)) | [auth.cookie.ts](../../server/src/modules/auth/auth.cookie.ts) |
| Body đăng nhập | Chỉ `{ user }`, **không** trả token trong JSON | [auth.controller.ts](../../server/src/modules/auth/auth.controller.ts) |
| Đọc token | Cookie trước, header `Authorization: Bearer` sau | [jwt.strategy.ts](../../server/src/modules/auth/jwt.strategy.ts) |
| Băm mật khẩu | bcrypt cost 12 | [auth.service.ts](../../server/src/modules/auth/services/auth.service.ts) |
| Khởi động | `JWT_SECRET` rỗng hoặc bắt đầu `thay-bang` → app ném lỗi, không khởi động | [main.ts](../../server/src/main.ts) |

## 2. Các luồng

```mermaid
sequenceDiagram
  participant B as Trình duyệt
  participant API
  participant DB
  B->>API: "POST /api/auth/login {email, password}"
  API->>DB: "findUnique(email đã lowercase)"
  API->>API: "bcrypt.compare (luôn chạy, kể cả user không tồn tại)"
  API-->>B: "200 {user} + Set-Cookie aijob_token, aijob_refresh"
  B->>API: "GET /api/... (cookie aijob_token)"
  API->>DB: "JwtStrategy.validate: đọc role, name, tokenVersion"
  alt "ver lệch / user mất / typ≠access"
    API-->>B: "401 Bạn cần đăng nhập để tiếp tục, hoặc phiên đăng nhập đã hết hạn."
  else hợp lệ
    API-->>B: "200"
  end
  Note over B,API: Access hết hạn → interceptor axios
  B->>API: "POST /api/auth/refresh (cookie aijob_refresh)"
  API-->>B: "200 + cặp cookie mới (refresh cũ vẫn còn hiệu lực)"
  B->>API: "chạy lại request gốc đúng 1 lần"
```

| Luồng | Endpoint | Tóm tắt | Chi tiết |
|---|---|---|---|
| Đăng ký — bước 1 *(2026-11-10)* | `POST /api/auth/register` | Email trim + lowercase, mật khẩu 8–72, tên 1–200; **chưa tạo gì trong `users`** — chỉ gửi mã 6 số qua Resend và giữ `name`/`passwordHash`/`ref` trong `email_codes`. Trùng email → 409 `Email đã được đăng ký`; trả **202** `{verificationRequired, email}` | [auth.md — Luồng A](./modules/auth.md#4-business-flow), [ADR 0023](../adr/0023-xac-minh-email.md) |
| Đăng ký — bước 2 *(2026-11-10)* | `POST /api/auth/verify-code` | Nhập đúng mã → **tạo `User`** (role USER) kèm `Profile` rỗng, đặt `emailVerifiedAt`, trả 200 + cookie. Mã lưu dạng HMAC, sống 10 phút, sai quá 5 lần thì phải xin mã mới | Luồng A |
| Xin lại mã *(2026-11-10)* | `POST /api/auth/resend-code` | Gửi lại mã cho đăng ký đang chờ; chặn gửi lại trong 60 giây, và `@ThrottleMail` 3 lượt/giờ | Luồng A |
| Xoá tài khoản *(2026-10-28)* | `DELETE /api/auth/account` | Xoá `ai_calls` của người gọi rồi xoá hàng `users` trong một transaction (bảng con cascade), sau đó xoá file của họ trên R2; lỗi xoá file chỉ ghi log | [auth.md](./modules/auth.md#4-business-flow), [05 §6](./05-database-overview.md#6-chiến-lược-xoá) |
| Đăng nhập | `POST /api/auth/login` | Sai email hay sai mật khẩu cùng một câu 401 `Email hoặc mật khẩu không đúng`; tài khoản chỉ Google cũng nhận câu này | Luồng B |
| Google | `POST /api/auth/google` | Kiểm ID token (audience = `GOOGLE_CLIENT_ID`, `email_verified`); tìm theo `googleId` rồi theo email; liên kết vào tài khoản mật khẩu thì **xoá `passwordHash` và tăng `tokenVersion`**; email đã gắn Google khác → 409 | Luồng C |
| Gia hạn | `POST /api/auth/refresh` | Đọc cookie refresh; kiểm `typ = refresh` và `ver`; phát cặp mới. Không xoay vòng: refresh cũ còn dùng được tới hết hạn | Luồng D |
| Đăng xuất | `POST /api/auth/logout` | `@Public`; xoá hai cookie **và** tăng `tokenVersion` để thu hồi token đã phát *(2026-10-28)* | Luồng E |
| Tài khoản hiện tại | `GET /api/auth/me` | Trả `{ id, email, name, role }` đọc tươi từ DB | Luồng F |
| Xác minh email | `POST /api/auth/verify-code`, `POST /api/auth/resend-code` | **Đã có từ 2026-11-10** (xem hai dòng đầu bảng). Tài khoản mật khẩu tạo trước mốc đó có `emailVerifiedAt = null` và phải nhập mã ở lần đăng nhập tới | [ADR 0023](../adr/0023-xac-minh-email.md) |
| Đổi mật khẩu (đã đăng nhập) | `POST /api/auth/change-password` | Đổi xong tăng `tokenVersion`: mọi phiên khác bị thu hồi, thiết bị hiện tại nhận cookie mới *(2026-12-22)* | [auth.md#luồng-l](./modules/auth.md) |
| Quên mật khẩu *(2026-12-22)* | `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` | Mã 6 số qua email (`purpose = RESET`, TTL 10 phút, sai quá 5 lần thì chết). Trả 202 cùng một câu dù email có tài khoản hay không. Đặt lại xong tăng `tokenVersion` và đăng nhập luôn. Tài khoản chỉ-Google dùng đường này để có mật khẩu lần đầu | [auth.md#luồng-m](./modules/auth.md) |

## 3. Xác thực mỗi request

1. `JwtAuthGuard` là `APP_GUARD` toàn cục, chạy **trước** `UserThrottlerGuard` và `RolesGuard` ([common.module.ts](../../server/src/common/common.module.ts)).
2. Route có `@Public()` → bỏ qua xác thực (và `request.user` không được gán, kể cả khi client gửi token — nên throttle của route công khai luôn đếm theo IP).
3. Route còn lại → `JwtStrategy.validate` kiểm `typ = access`, tra `User` theo `sub`, so `ver` với `tokenVersion`; lỗi bất kỳ → 401 `Bạn cần đăng nhập để tiếp tục, hoặc phiên đăng nhập đã hết hạn.` ([jwt-auth.guard.ts](../../server/src/common/guards/jwt-auth.guard.ts)).
4. `request.user = { id, email, name, role }` — role đọc từ DB, không đọc claim ([schema.prisma:26](../../server/prisma/schema.prisma#L26)).

## 4. Vô hiệu hoá phiên

| Cách | Có trong code? | Hiệu lực |
|---|---|---|
| Tăng `User.tokenVersion` | Có: nhánh liên kết Google, **và mỗi lần đăng xuất** *(2026-10-28)* | Mọi access/refresh token cũ bị từ chối ngay |
| Đăng xuất | Có | Xoá hai cookie **và** tăng `tokenVersion` có điều kiện (`where: { id, tokenVersion: payload.ver }`) nên token đã bị sao chép cũng hết hiệu lực. Access token hỏng/thiếu thì chỉ xoá cookie *(2026-10-28)* |
| "Đăng xuất mọi thiết bị" | Có, như hệ quả | `tokenVersion` là một số cho cả tài khoản, nên đăng xuất ở một thiết bị đẩy mọi thiết bị khác ra luôn |
| Thu hồi theo admin | Không | — |
| Hạ quyền ADMIN → USER | Có (admin) | Có hiệu lực ngay request kế vì role đọc từ DB, không cần thu hồi token |

## 5. Xác thực phía frontend

- Axios `withCredentials: true`; interceptor gặp 401 thì gọi `POST /auth/refresh` **một lần dùng chung** cho mọi request đang chờ, rồi chạy lại request gốc một lần; không áp cho `/auth/refresh`, `/auth/login`, `/auth/register` ([ui-ai-job-search/lib/axios.ts](../../../ui-ai-job-search/lib/axios.ts), [ui-admin-job-search/lib/axios.ts](../../../ui-admin-job-search/lib/axios.ts)).
- Route stream dùng `fetch` (không qua interceptor): 401 thì báo `Phiên đăng nhập đã hết hạn.` ([model-stream.ts](../../../ui-ai-job-search/lib/model-stream.ts)).
- `SessionProvider` gọi `/auth/me`; khách chỉ ở lại được các trang `isGuestPath` (`/dashboard` — trang chào, việc làm, thị trường, tra cứu lương, phân tích CV), còn lại chuyển `/login?next=…`, đường dẫn này chuyển tiếp về `/dashboard?auth=login&next=…` và mở modal đăng nhập (không còn trang đăng nhập riêng, *2026-10-27*); `next` chỉ nhận đường dẫn nội bộ (BR-AUTH-23). Đăng nhập qua modal gọi `SessionProvider.refresh` và `resetQueries` thay cho tải lại trang *(2026-10-27)*.
- Admin: `AdminGate` chặn console khi `role ≠ ADMIN`.

## 6. Auth realtime

Không tồn tại trong code: không có WebSocket/SSE có xác thực riêng. Route stream NDJSON là HTTP POST thường, đi qua cùng `JwtAuthGuard` và cookie.

## 7. Bảng lỗi xác thực

| Tình huống | HTTP | Thông điệp |
|---|---|---|
| Email đăng ký đã tồn tại | 409 | `Email đã được đăng ký` |
| Sai thông tin đăng nhập | 401 | `Email hoặc mật khẩu không đúng` |
| Email đã gắn Google khác | 409 | `Email này đã liên kết với một tài khoản Google khác` |
| ID token Google hỏng | 401 | `Token Google không hợp lệ` |
| Thiếu cookie refresh | 401 | `Thiếu refresh token` |
| Refresh hỏng/hết hạn/sai loại | 401 | `Refresh token không hợp lệ` |
| User mất hoặc phiên bị thu hồi (khi refresh) | 401 | `Phiên đăng nhập đã kết thúc` |
| Token thiếu/sai ở route bảo vệ | 401 | `Bạn cần đăng nhập để tiếp tục, hoặc phiên đăng nhập đã hết hạn.` |
| Thiếu vai trò | 403 | `Không có quyền truy cập` |
| Mã xác minh sai | 400 | `Mã không đúng. Bạn còn <N> lần thử.` *(2026-11-10)* |
| Mã hết hạn, sai quá 5 lần, hoặc không có đăng ký đang chờ | 400 | `Mã này đã hết hạn hoặc bị nhập sai quá 5 lần nên không dùng được nữa. Gửi mã mới để tiếp tục.` *(2026-11-10)* |
| Xin lại mã trong vòng 60 giây | 429 | `Mã vừa được gửi. Đợi <N> giây rồi gửi lại.` *(2026-11-10)* |
| Quá 10 lượt/phút ở register/login/google/refresh | 429 | `Bạn thao tác quá nhanh. Hãy đợi một lát rồi thử lại.` |
| Quá 3 lượt/giờ ở `resend-code` (`@ThrottleMail`) | 429 | `Bạn thao tác quá nhanh. Hãy đợi một lát rồi thử lại.` *(2026-11-10)* |

Nguồn từng dòng: [auth.md §13](./modules/auth.md#13-exceptions).

## 8. Đánh giá bảo mật

| Điểm | Đánh giá |
|---|---|
| ✅ Token chỉ ở cookie httpOnly, refresh bó path | Giảm rủi ro XSS đọc token và giảm số lần refresh đi qua mạng |
| ✅ Chống dò tài khoản | Một thông điệp cho mọi sai sót đăng nhập, bcrypt luôn chạy (hash đệm) |
| ✅ Role đọc tươi | Hạ quyền không chờ token hết hạn |
| ✅ Mặc-định-đóng | Route mới không gắn `@Public()` thì tự cần đăng nhập |
| ✅ Đăng xuất thu hồi token *(2026-10-28)* | Tăng `tokenVersion` có điều kiện; `auth.md#R1` đã đóng |
| ⚠️ Refresh không xoay vòng | [auth.md#R2](./modules/auth.md) — 🟡 |
| ✅ Bắt buộc xác minh email khi đăng ký bằng mật khẩu *(2026-11-10)* | Mã 6 số, lưu HMAC, 10 phút, 5 lần thử; tài khoản chỉ tồn tại sau khi nhập đúng ([ADR 0023](../adr/0023-xac-minh-email.md)) |
| ⚠️ Không đặt lại mật khẩu khi quên (đổi mật khẩu lúc đang đăng nhập thì có, từ 2026-12-22); liên kết Google xoá mật khẩu vĩnh viễn | [auth.md#R3](./modules/auth.md) — 🟡 |
| ⚠️ Throttle đăng nhập chỉ theo IP, phụ thuộc `TRUST_PROXY` đúng | [auth.md#R6](./modules/auth.md) — 🟡 |
| ⚠️ `MaxLength(72)` đếm ký tự, bcrypt cắt 72 **byte** (chữ có dấu chiếm 2–3 byte) | [auth.md#R4](./modules/auth.md) — 🟢 |
| ℹ️ CSRF | Dựa vào `sameSite=lax` + CORS `origin` cụ thể với `credentials: true` ([main.ts](../../server/src/main.ts)); không có token CSRF riêng |

## Source References

**Backend:** [auth.controller.ts](../../server/src/modules/auth/auth.controller.ts) · [auth.service.ts](../../server/src/modules/auth/services/auth.service.ts) · [google-auth.service.ts](../../server/src/modules/auth/services/google-auth.service.ts) · [jwt.strategy.ts](../../server/src/modules/auth/jwt.strategy.ts) · [jwt-payload.ts](../../server/src/modules/auth/jwt-payload.ts) · [auth.cookie.ts](../../server/src/modules/auth/auth.cookie.ts) · [auth.dto.ts](../../server/src/modules/auth/auth.dto.ts) · [jwt-auth.guard.ts](../../server/src/common/guards/jwt-auth.guard.ts) · [user-throttler.guard.ts](../../server/src/common/guards/user-throttler.guard.ts) · [throttle.ts](../../server/src/common/throttle.ts) · [main.ts](../../server/src/main.ts) · [auth-refresh.e2e-spec.ts](../../server/test/auth-refresh.e2e-spec.ts) · [auth-google.e2e-spec.ts](../../server/test/auth-google.e2e-spec.ts)

**Frontend:** [ui-ai-job-search/lib/axios.ts](../../../ui-ai-job-search/lib/axios.ts) · [model-stream.ts](../../../ui-ai-job-search/lib/model-stream.ts) · [session-provider.tsx](../../../ui-ai-job-search/providers/session-provider.tsx) · [ui-ai-job-search/services/auth.ts](../../../ui-ai-job-search/services/auth.ts) · [ui-admin-job-search/lib/axios.ts](../../../ui-admin-job-search/lib/axios.ts) · [admin-gate.tsx](../../../ui-admin-job-search/components/shell/admin-gate.tsx)
