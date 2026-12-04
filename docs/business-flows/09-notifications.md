# 09 — Thông báo

> **Phạm vi:** toàn bộ backend và hai frontend.
> **Nguyên tắc:** tài liệu mô tả hệ thống **as-is**. Code là nguồn sự thật duy nhất. Luồng chi tiết của nhắc học và đăng ký thiết bị nằm ở [upskill.md](./modules/upskill.md); báo tin mới ở [jobs.md](./modules/jobs.md); mã xác minh email ở [auth.md](./modules/auth.md).

## 1. Kết luận

Hệ thống có **hai kênh đẩy**: **Web Push** qua dịch vụ push của trình duyệt (nhắc học, báo tin mới) và **email giao dịch** qua Resend (mã xác minh khi đăng ký). Ngoài hai kênh đó, mọi phản hồi khác vẫn là **kéo** — người dùng mở trang thì thấy.

**Vẫn không có:** SMS, tin nhắn chat, WebSocket/kênh đẩy theo người dùng, webhook đi ra, webhook đi vào. Không có email nào ngoài mã xác minh — đăng ký xong, đổi vai trò, nộp đơn, việc nền `DONE`/`FAILED` đều không gửi thư.

| Kênh | Cơ chế | Khi nào | Bật/tắt | Nguồn |
|---|---|---|---|---|
| Web Push — nhắc học | `web-push` + VAPID, cron `learning.study-reminder` mỗi 15 phút | 15 phút trước `User.studyTime` của người dùng, chỉ những ngày họ chọn và chỉ khi còn mục `LEARNING` cho ngày đó | `User.studyReminders` (mặc định **bật**) + phải có thiết bị đã đăng ký | [study-reminder.service.ts](../../server/src/modules/upskill/services/study-reminder.service.ts), [ADR 0018](../adr/0018-nhac-hoc-web-push.md) |
| Web Push — báo tin mới | `web-push` + VAPID, cron báo tin mới 07:30 giờ VN | Tin mới của "Việc làm phù hợp" và của công ty đang theo dõi, **tối đa một lần/ngày/người**, không có tin mới thì không gửi | `User.jobNotifications` (mặc định **tắt**) + phải có thiết bị đã đăng ký | [job-alert.service.ts](../../server/src/modules/jobs/job-alert.service.ts) |
| Email — mã xác minh | HTTP API của Resend | Đăng ký bằng mật khẩu, và lần đăng nhập tới của tài khoản mật khẩu cũ chưa xác minh | Không tắt được (bắt buộc để tạo tài khoản) | [mail.service.ts](../../server/src/modules/auth/services/mail.service.ts), [ADR 0023](../adr/0023-xac-minh-email.md) |

Cả hai cron push **tự tắt** khi chưa đặt `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` (ghi log một dòng lúc khởi động) và chỉ chạy ở tiến trình có `APP_ROLE` là `worker`/`all`.

## 2. Web Push — chi tiết

### 2.1 Đăng ký thiết bị

| Endpoint | Vai trò |
|---|---|
| `GET /api/push/public-key` | Khoá công khai VAPID để trình duyệt tạo subscription |
| `POST /api/push/subscriptions` | Lưu `endpoint`, `p256dh`, `auth` của thiết bị hiện tại |
| `DELETE /api/push/subscriptions` | Huỷ một thiết bị **của chính mình** theo `endpoint` |
| `GET /api/push/preferences` · `PATCH /api/push/preferences` | Đọc/bật/tắt riêng nhắc học và báo tin mới |
| `POST /api/push/test` | Tự gửi một thông báo thử tới thiết bị của mình |

`endpoint` do dịch vụ push của trình duyệt cấp nên **duy nhất trên toàn hệ thống**: đăng nhập tài khoản khác trên cùng trình duyệt thì dòng `push_subscriptions` chuyển chủ sang người mới. Thiết bị nào dịch vụ push trả **404/410** (người dùng đã xoá quyền) thì bị xoá khỏi bảng ngay trong lượt gửi.

### 2.2 Nội dung

- **Nhắc học:** `Hôm nay <giờ> học <các kỹ năng>.` cộng `Mốc tiếp theo: <mốc chưa xong đầu tiên>.` khi còn mốc. Giờ học chọn trong khung 06:00–23:00, bước 30 phút.
- **Báo tin mới:** tiêu đề `Careelot · Việc làm mới`, thân là các dòng tin mới kể từ lần báo trước (`User.jobAlertSentAt`; lần đầu tính 1 ngày trở lại). Link mở **danh sách đã lọc theo mốc đó** — "Việc làm phù hợp" nếu có tin phù hợp, không thì danh sách tin của công ty đang theo dõi — chứ không mở một tin cụ thể.

### 2.3 Chống gửi trùng

Báo tin mới giành chỗ bằng `updateMany({ where: { id, jobNotifications: true, OR: [jobAlertSentAt null, < đầu ngày VN] }, data: { jobAlertSentAt: now } })` rồi mới soạn nội dung — hai tiến trình cùng chạy thì chỉ một bên gửi. Nhắc học không cần mốc đó vì ô giờ (`studyTime` + mã thứ) đã là khoá tự nhiên của một lượt.

## 3. Cơ chế phản hồi khác (kéo, không đẩy)

| Kênh | Khi nào | Người nhận | Nội dung | Nguồn |
|---|---|---|---|---|
| Phản hồi HTTP đồng bộ | Mọi thao tác | Người gọi | JSON kết quả hoặc lỗi tiếng Việt | [11-error-handling.md](./11-error-handling.md) |
| Stream NDJSON | Tác vụ AI người dùng đang chờ | Người gọi | `partial` → `done` / `error` | [ndjson.ts](../../server/src/common/ndjson.ts) |
| Poll của FE | Việc nền (chấm điểm, tài liệu, bộ đề, đọc CV, upskill) | Người tạo việc | Trạng thái `PENDING/RUNNING/DONE/FAILED` + `failureKind` | Hook `use-*.ts` của FE, chu kỳ 2–5 s, bỏ cuộc sau ~180–210 s |
| Toast | Sau thao tác thành công/thất bại | Người đang mở trang | Câu tiếng Việt cố định | [toast-provider.tsx](../../../ui-ai-job-search/providers/toast-provider.tsx) |
| Thẻ cảnh báo console | Admin mở `/` của app admin | ADMIN | `attention[]` từ `GET /api/admin/overview`: hàng đợi \> 50 việc, portal lỗi/quá 26 giờ, AI \< 80% thành công | [admin-console.md](./modules/admin-console.md) |
| Nhãn "đã cũ" | Mở lại kết quả AI | Chủ dữ liệu | `stale` (điểm cũ hơn hồ sơ), `feedbackStale`, bản tìm hiểu công ty quá hạn | [matching.md](./modules/matching.md), [interview-prep.md](./modules/interview-prep.md), [company-research.md](./modules/company-research.md) |

Trường `ApplicationEvent` là nhật ký nội bộ, không phát thông báo; hiện cũng không route nào đọc nó ([applications.md#R4](./modules/applications.md)).

## 4. Sự kiện CHƯA có kênh đẩy

| Sự kiện | Người cần biết | Kênh hiện có | Ghi chú |
|---|---|---|---|
| Chấm điểm / tài liệu / bộ đề / đọc CV xong | USER | Poll khi đang mở trang; rời trang thì không biết | |
| Việc nền `FAILED` (kể cả do reconcile) | USER | Thấy khi mở lại trang | |
| Ngày phỏng vấn sắp tới (`Application.interviewAt`) | USER | Hiển thị ở màn Phỏng vấn, không nhắc | Hạ tầng push đã có, chỉ thiếu cron |
| Bị đổi vai trò | USER bị đổi | Không | Không có audit log ([admin-console.md](./modules/admin-console.md)) |
| Portal bị chặn / lượt quét hỏng | ADMIN | Thẻ cảnh báo khi mở console | |
| Gateway model hỏng nhiều | ADMIN | Thẻ cảnh báo, `/ai-health` | |

## 5. Suy giảm êm

| Hỏng gì | Hệ quả | Hành vi |
|---|---|---|
| Chưa đặt khoá VAPID | Không có nhắc học, không có báo tin mới | Hai cron không đăng ký, ghi log lúc khởi động; `GET /api/push/public-key` trả **503** `Máy chủ chưa bật thông báo đẩy` nên FE không mời bật thông báo |
| Dịch vụ push của trình duyệt lỗi | Mất một lượt nhắc của thiết bị đó | Lỗi chỉ ghi log, không chặn các thiết bị còn lại; 404/410 thì xoá thiết bị |
| Resend lỗi hoặc chưa có `RESEND_API_KEY` | **Không đăng ký được tài khoản mật khẩu mới** (không có mã) | Xem [auth.md](./modules/auth.md) §13; đăng nhập Google không bị ảnh hưởng |
| Mọi kênh đẩy chết | Người dùng vẫn dùng được hết tính năng | Poll của FE có trần thời gian: hết hạn thì tắt spinner và hiện câu hướng dẫn thử lại — xem §10 của từng module |

## 6. Checklist QA

- [ ] Chưa đặt VAPID: app vẫn khởi động, log hai dòng "Cron … TẮT", FE không hiện lời mời bật thông báo.
- [ ] Bật nhắc học, đặt giờ học sau 15–30 phút, có mục đang học của hôm nay → nhận đúng một thông báo.
- [ ] Tắt `studyReminders` → không nhận, dù thiết bị vẫn đăng ký.
- [ ] `jobNotifications` mặc định **tắt** với tài khoản mới.
- [ ] Bật báo tin mới, chạy hai lượt cron trong cùng ngày → chỉ một thông báo (`jobAlertSentAt` giữ chỗ).
- [ ] Không có tin mới → không nhận thông báo rỗng.
- [ ] Xoá quyền thông báo ở trình duyệt rồi chạy cron → dòng `push_subscriptions` tự biến mất.
- [ ] Huỷ thiết bị của người khác bằng `endpoint` của họ → không xoá được dòng đó.
- [ ] Đăng ký mật khẩu: không nhập mã thì **không có** hàng `users` nào được tạo.
- [ ] Ngoài mã xác minh, không email nào được gửi khi đăng ký xong, đổi vai trò, nộp đơn.
- [ ] Với mỗi việc nền: đóng tab khi đang `RUNNING`, mở lại sau khi xong → thấy kết quả `DONE`.
- [ ] Ép lỗi model (tắt gateway): FE hiển thị câu theo `failureKind`, không hiện lỗi thô.
- [ ] Admin overview hiện cảnh báo khi một portal có lượt gần nhất `FAILED`.

## Source References

**Backend:** [push/](../../server/src/modules/push/push.service.ts) · [study-reminder.service.ts](../../server/src/modules/upskill/services/study-reminder.service.ts) · [job-alert.service.ts](../../server/src/modules/jobs/job-alert.service.ts) · [mail.service.ts](../../server/src/modules/auth/services/mail.service.ts) · [ndjson.ts](../../server/src/common/ndjson.ts) · [overview.ts](../../server/src/modules/admin/utils/overview.ts)

**ADR:** [0018](../adr/0018-nhac-hoc-web-push.md) · [0023](../adr/0023-xac-minh-email.md)

**Frontend:** [toast-provider.tsx](../../../ui-ai-job-search/providers/toast-provider.tsx) · [mail-link.ts](../../../ui-ai-job-search/lib/mail-link.ts) · [failure-message.ts](../../../ui-ai-job-search/lib/failure-message.ts)
