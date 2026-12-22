import request from 'supertest';
import { AUTH_COOKIE, REFRESH_COOKIE } from 'src/modules/auth/auth.cookie.js';
import {
  createTestApp,
  type TestApp,
  type TestUser,
} from './support/app-harness.js';

// Trọng tâm: route `forgot-password` mở cho khách nên nó là chỗ dò xem email
// nào có tài khoản. Câu trả lời phải giống hệt nhau ở cả hai nhánh. Phần còn
// lại kiểm mã 6 số dùng MỘT lần và việc đặt lại thu hồi mọi phiên cũ - nếu
// quên, người đặt lại mật khẩu vì nghi bị chiếm tài khoản vẫn để kẻ kia ở lại.
describe('Quên mật khẩu', () => {
  let harness: TestApp;
  let user: TestUser;

  beforeAll(async () => {
    harness = await createTestApp();
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await harness.reset();
    user = await harness.signUp();
  });

  const NEW_PASSWORD = 'MatKhauDatLai789!';

  const forgot = (email: string) =>
    request(harness.server).post('/api/auth/forgot-password').send({ email });

  const reset = (body: object) =>
    request(harness.server).post('/api/auth/reset-password').send(body);

  const login = (email: string, password: string) =>
    request(harness.server).post('/api/auth/login').send({ email, password });

  const tokenOf = (response: request.Response, name: string): string => {
    const cookie = [response.headers['set-cookie']]
      .flat()
      .find((raw) => String(raw).startsWith(`${name}=`));
    return String(cookie)
      .split(';')[0]
      .slice(name.length + 1);
  };

  test('email chưa có tài khoản nhận đúng câu trả lời như email có thật', async () => {
    const la = await forgot('khong-ton-tai@test.local').expect(202);
    const that = await forgot(user.email).expect(202);

    expect(la.body).toEqual(that.body);
    expect(
      harness.mail.sent.filter((m) => m.to === 'khong-ton-tai@test.local'),
    ).toHaveLength(0);
    const choNguoiThat = harness.mail.sent.filter((m) => m.to === user.email);
    expect(choNguoiThat.at(-1)!.subject).toContain('đặt lại mật khẩu');
  });

  test('mã sai bị từ chối và không đổi mật khẩu', async () => {
    await forgot(user.email).expect(202);

    await reset({
      email: user.email,
      code: '000000',
      newPassword: NEW_PASSWORD,
    }).expect(400);

    await login(user.email, user.password).expect(200);
  });

  test('đặt lại xong thì mật khẩu mới dùng được, mật khẩu cũ bị từ chối', async () => {
    await forgot(user.email).expect(202);
    const code = harness.mail.codeFor(user.email);

    const done = await reset({
      email: user.email,
      code,
      newPassword: NEW_PASSWORD,
    }).expect(200);
    expect(String(done.headers['set-cookie'])).toContain(`${AUTH_COOKIE}=`);

    await login(user.email, NEW_PASSWORD).expect(200);
    await login(user.email, user.password).expect(401);
  });

  test('mã chỉ dùng được một lần', async () => {
    await forgot(user.email).expect(202);
    const code = harness.mail.codeFor(user.email);

    await reset({ email: user.email, code, newPassword: NEW_PASSWORD }).expect(
      200,
    );
    await reset({
      email: user.email,
      code,
      newPassword: 'MatKhauKhac999!',
    }).expect(400);
  });

  test('đặt lại mật khẩu thu hồi phiên đã phát trước đó', async () => {
    await request(harness.server)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);

    await forgot(user.email).expect(202);
    await reset({
      email: user.email,
      code: harness.mail.codeFor(user.email),
      newPassword: NEW_PASSWORD,
    }).expect(200);

    await request(harness.server)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(401);
  });

  test('thiết bị vừa đặt lại dùng được token mới ngay', async () => {
    await forgot(user.email).expect(202);
    const done = await reset({
      email: user.email,
      code: harness.mail.codeFor(user.email),
      newPassword: NEW_PASSWORD,
    }).expect(200);

    await request(harness.server)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tokenOf(done, AUTH_COOKIE)}`)
      .expect(200);
    await request(harness.server)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE}=${tokenOf(done, REFRESH_COOKIE)}`)
      .expect(200);
  });

  test('tài khoản chỉ đăng nhập Google đặt được mật khẩu lần đầu', async () => {
    harness.google.willReturn('tok-quen-mk', {
      googleId: 'google-sub-quen-mk',
      email: 'chigoogle-quen@test.local',
      name: 'Chỉ Google',
    });
    await request(harness.server)
      .post('/api/auth/google')
      .send({ idToken: 'tok-quen-mk', acceptTerms: true })
      .expect(200);

    await forgot('chigoogle-quen@test.local').expect(202);
    await reset({
      email: 'chigoogle-quen@test.local',
      code: harness.mail.codeFor('chigoogle-quen@test.local'),
      newPassword: NEW_PASSWORD,
    }).expect(200);

    await login('chigoogle-quen@test.local', NEW_PASSWORD).expect(200);
  });

  // Ghim lỗi đã sửa 2026-12-22: bản vá R17 cho mã chết bỏ qua cổng 60 giây đã
  // tháo nhầm cổng của CẢ đường đăng ký. Vì `register` chịu throttle 10/phút
  // (lỏng hơn `forgot-password` 3/giờ tới 200 lần), đốt 5 lượt thử rồi đăng ký
  // lại là bơm thư vô hạn vào hộp thư người lạ và vét sạch hạn mức Resend.
  test('đốt hết lượt thử mã ĐĂNG KÝ không mở được cổng 60 giây', async () => {
    const la = 'nan-nhan-doi-thu@test.local';
    await request(harness.server)
      .post('/api/auth/register')
      .send({
        email: la,
        name: 'Nạn nhân',
        password: 'MatKhauTest123!',
        acceptTerms: true,
      })
      .expect(202);
    expect(harness.mail.sent.filter((m) => m.to === la)).toHaveLength(1);

    for (let i = 0; i < 5; i += 1) {
      await request(harness.server)
        .post('/api/auth/verify-code')
        .send({ email: la, code: '000000' })
        .expect(400);
    }

    await request(harness.server)
      .post('/api/auth/register')
      .send({
        email: la,
        name: 'Nạn nhân',
        password: 'MatKhauTest123!',
        acceptTerms: true,
      })
      .expect(202);
    expect(harness.mail.sent.filter((m) => m.to === la)).toHaveLength(1);
  });

  // Bất biến DUY NHẤT mà cột `purpose` sinh ra. Bỏ `purpose` khỏi bất kỳ `where`
  // nào trong EmailCodeService là test này đỏ: mã RESET sẽ đè mã SIGNUP nên
  // bước cuối không còn xác minh được.
  test('mã đăng ký và mã đặt lại sống song song, không dùng chéo được', async () => {
    await harness.prisma.user.update({
      where: { email: user.email },
      data: { emailVerifiedAt: null },
    });
    await login(user.email, user.password).expect(202);
    const maDangKy = harness.mail.codeFor(user.email);

    await forgot(user.email).expect(202);
    const maDatLai = harness.mail.codeFor(user.email);
    expect(maDatLai).not.toBe(maDangKy);

    await reset({
      email: user.email,
      code: maDangKy,
      newPassword: NEW_PASSWORD,
    }).expect(400);

    await request(harness.server)
      .post('/api/auth/verify-code')
      .send({ email: user.email, code: maDangKy })
      .expect(200);
  });
});
