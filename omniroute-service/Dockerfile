# Ghim phiên bản, KHÔNG dùng `latest`. Ngày 18/12/2026 bản 3.8.55 đổi sang nền
# không có `apt-get`, nên `playwright install --with-deps` chết với mã 127 và
# chặn luôn bước deploy của cả backend. 3.8.54 là bản đã chạy ổn trước đó.
# Nâng phiên bản thì đổi tay ở đây và xem CI xanh rồi mới merge.
FROM diegosouzapw/omniroute:3.8.54

USER root

RUN cd /app && npm install playwright-core@1.62.1 playwright@1.62.1 --legacy-peer-deps && \
    npx playwright install --with-deps chromium && \
    mkdir -p /app/node_modules/playwright/node_modules && ln -sf /app/node_modules/playwright-core /app/node_modules/playwright/node_modules/playwright-core && \
    cp -r /root/.cache/ms-playwright /app/ms-playwright && \
    chown -R node:node /app/node_modules/playwright /app/ms-playwright /app/node_modules/playwright-core

ENV PLAYWRIGHT_BROWSERS_PATH=/app/ms-playwright

USER node
