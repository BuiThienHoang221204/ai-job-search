import request from 'supertest';
import { AUTH_COOKIE, REFRESH_COOKIE } from 'src/modules/auth/auth.cookie.js';
import {
  createTestApp,
  type TestApp,
  type TestUser,
} from './support/app-harness.js';

// Trọng tâm: đổi mật khẩu phải THU HỒI phiên cũ. Một token đã ký vẫn hợp lệ về
// chữ ký sau khi mật khẩu đổi, nên nếu quên tăng `tokenVersion` thì kẻ đã trộm
// được phiên vẫn dùng tiếp - đúng tình huống người dùng đổi mật khẩu để chặn.
// Mặt kia của cùng một đồng xu: tăng `tokenVersion` đá văng cả thiết bị đang
// gọi, nên route phải ký lại cặp token mới cho chính nó.
describe('Đổi mật khẩu', () => {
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

  const NEW_PASSWORD = 'MatKhauMoi456!';

  const change = (body: object, bearer?: string) => {
    const call = request(harness.server).post('/api/auth/change-password');
    if (bearer) call.set('Authorization', `Bearer ${bearer}`);
    return call.send(body);
  };

  const login = (email: string, password: string) =>
    request(harness.server).post('/api/auth/login').send({ email, password });

  const cookiesOf = (response: request.Response): string[] => {
    const raw: unknown = response.headers['set-cookie'];
    if (Array.isArray(raw)) {
      return raw.filter((value): value is string => typeof value === 'string');
    }
    return typeof raw === 'string' ? [raw] : [];
  };

  const cookieNamed = (response: request.Response, name: string) =>
    cookiesOf(response).find((value) => value.startsWith(`${name}=`));

  const tokenOf = (response: request.Response, name: string) =>
    (cookieNamed(response, name) ?? '').split(';')[0].slice(name.length + 1);

  test('không có token thì bị từ chối: route không công khai', async () => {
    await change({
      currentPassword: user.password,
      newPassword: NEW_PASSWORD,
    }).expect(401);
  });

  test('sai mật khẩu hiện tại thì 401 và mật khẩu không đổi', async () => {
    await change(
      { currentPassword: 'SaiBetNhe999!', newPassword: NEW_PASSWORD },
      user.token,
    ).expect(401);

    await login(user.email, user.password).expect(200);
  });

  test('mật khẩu mới trùng mật khẩu cũ thì 400', async () => {
    await change(
      { currentPassword: user.password, newPassword: user.password },
      user.token,
    ).expect(400);
  });

  test('tài khoản đăng nhập bằng Google thì 400 vì chưa có mật khẩu', async () => {
    harness.google.willReturn('tok-google-only', {
      googleId: 'google-sub-doi-mk',
      email: 'googleonly@test.local',
      name: 'Người Google',
    });
    const signedIn = await request(harness.server)
      .post('/api/auth/google')
      .send({ idToken: 'tok-google-only', acceptTerms: true })
      .expect(200);

    const response = await change(
      { currentPassword: 'KhongCoGi123!', newPassword: NEW_PASSWORD },
      tokenOf(signedIn, AUTH_COOKIE),
    ).expect(400);

    expect((response.body as { message: string }).message).toContain('Google');
  });

  test('/auth/me báo hasPassword true cho tài khoản mật khẩu', async () => {
    const response = await request(harness.server)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);

    expect((response.body as { hasPassword: boolean }).hasPassword).toBe(true);
  });

  test('/auth/me báo hasPassword false cho tài khoản chỉ đăng nhập Google', async () => {
    harness.google.willReturn('tok-co-mk-khong', {
      googleId: 'google-sub-hasPassword',
      email: 'chigoogle@test.local',
      name: 'Chỉ Google',
    });
    const signedIn = await request(harness.server)
      .post('/api/auth/google')
      .send({ idToken: 'tok-co-mk-khong', acceptTerms: true })
      .expect(200);

    const response = await request(harness.server)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tokenOf(signedIn, AUTH_COOKIE)}`)
      .expect(200);

    expect((response.body as { hasPassword: boolean }).hasPassword).toBe(false);
  });

  test('đổi xong thì mật khẩu mới dùng được, mật khẩu cũ bị từ chối', async () => {
    await change(
      { currentPassword: user.password, newPassword: NEW_PASSWORD },
      user.token,
    ).expect(200);

    await login(user.email, NEW_PASSWORD).expect(200);
    await login(user.email, user.password).expect(401);
  });

  test('refresh token cấp trước khi đổi bị thu hồi', async () => {
    await change(
      { currentPassword: user.password, newPassword: NEW_PASSWORD },
      user.token,
    ).expect(200);

    await request(harness.server)
      .post('/api/auth/refresh')
      .set('Cookie', user.refreshCookie)
      .expect(401);
  });

  test('thiết bị vừa đổi nhận cặp token mới và vẫn gọi được API', async () => {
    const response = await change(
      { currentPassword: user.password, newPassword: NEW_PASSWORD },
      user.token,
    ).expect(200);

    const freshAccess = tokenOf(response, AUTH_COOKIE);
    const freshRefresh = cookieNamed(response, REFRESH_COOKIE) ?? '';
    expect(freshAccess).not.toBe('');

    await request(harness.server)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${freshAccess}`)
      .expect(200);

    await request(harness.server)
      .post('/api/auth/refresh')
      .set('Cookie', freshRefresh.split(';')[0])
      .expect(200);
  });
});
