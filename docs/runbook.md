# Operational Runbook — Fawn Fashion V1.0 ($0 / No-Card)

Tài liệu vận hành cho stack V1.0 demo **$0/tháng, không cần thẻ tín dụng**:
- **Frontend:** Vercel Hobby (`apps/web`, Next.js App Router, rewrite `/api/*` → Render)
- **Backend:** Render Free 1 Web Service (`apps/api`, NestJS modular monolith + in-process job worker)
- **Database:** Supabase Free PostgreSQL 16 (Supavisor pooler cho runtime, Direct URL cho migrations & `pg_dump`)
- **Media / Email / Payment / Shipping:** Cloudinary Free, Brevo Free, ZaloPay Sandbox, GHN Sandbox
- **Monitoring & Backup:** UptimeRobot (`GET /health` mỗi 5 phút) + GitHub Actions `pg_dump` hàng tuần

---

## 1. Backup & Restore Drill (`pg_dump`)

### 1.1 Cấu hình Backup tự động hàng tuần
Workflow [`.github/workflows/db-backup.yml`](../.github/workflows/db-backup.yml) chạy mỗi Chủ nhật `02:00 UTC` (`09:00` giờ VN) và hỗ trợ chạy tay qua `workflow_dispatch`.

1. Vào **GitHub Repo → Settings → Secrets and variables → Actions → New repository secret**:
   - Name: `SUPABASE_DIRECT_URL`
   - Value: chuỗi kết nối **Direct connection** (`postgresql://postgres.<ref>:<password>@db.<ref>.supabase.co:5432/postgres?sslmode=require`) từ Supabase Dashboard → *Connect*.
2. Chạy thử lần đầu: **Actions → Weekly PostgreSQL Backup → Run workflow**.
3. Xác nhận job pass, không in credentials ra log, và xuất hiện artifact `fawn-pg-backup-<run_id>` (lưu 30 ngày).

### 1.2 Kịch bản Restore Drill (Khôi phục kiểm chứng)
Thực hiện ít nhất 1 lần trước Go-Live và định kỳ khi có thay đổi schema lớn (khôi phục về DB local Docker hoặc staging — **KHÔNG** chạy đè trực tiếp lên production khi chưa chụp bản backup mới):

```bash
# 1. Tải artifact từ GitHub Actions (ví dụ: fawn-db-20261228-020000.sql.gz) và giải nén
gzip -dk fawn-db-20261228-020000.sql.gz

# 2. Khởi động Postgres 16 sạch (ví dụ local Docker)
docker compose up -d postgres

# 3. Tạo DB đích sạch (nếu cần) và bật extensions chuẩn
psql "postgresql://fawn:fawn@localhost:5432/postgres" -c "DROP DATABASE IF EXISTS fawn_restore_drill;"
psql "postgresql://fawn:fawn@localhost:5432/postgres" -c "CREATE DATABASE fawn_restore_drill;"

# 4. Nạp bản dump
psql "postgresql://fawn:fawn@localhost:5432/fawn_restore_drill" \
  -v ON_ERROR_STOP=1 \
  -f fawn-db-20261228-020000.sql

# 5. Xác minh số lượng bản ghi lõi
psql "postgresql://fawn:fawn@localhost:5432/fawn_restore_drill" -c "
  SELECT 'users' AS tbl, count(*) FROM users
  UNION ALL SELECT 'products', count(*) FROM products
  UNION ALL SELECT 'orders', count(*) FROM orders
  UNION ALL SELECT 'payments', count(*) FROM payments
  UNION ALL SELECT 'audit_logs', count(*) FROM audit_logs;
"
```

6. Trỏ tạm `DATABASE_URL` về `fawn_restore_drill`, khởi chạy `apps/api`, gọi `GET /health` và xác nhận trả về `200 OK` (`{"status":"ok","db":"up",...}`).

---

## 2. Diễn tập Render Free Sleep / Webhook Miss → Wake + Admin Reconcile

Render Free sẽ tự ngủ (spin down) sau ~15 phút không có traffic. Nếu ZaloPay hoặc GHN bắn webhook đúng lúc service đang cold-start, webhook có thể timeout/miss. Đây là kịch bản diễn tập bắt buộc trước buổi demo:

### Bước 1 — Wake App & Kiểm tra Sức khỏe DB
1. Gọi `GET https://<render-service>.onrender.com/health` (đợi cold start tối đa 30–60s).
2. Xác nhận response:
   ```json
   { "status": "ok", "db": "up", "timestamp": "...", "version": "1.0.0" }
   ```
   *(Nếu nhận `503` với `"db": "down"`, kiểm tra trạng thái project trên Supabase Dashboard xem có bị pause do inactivity không.)*

### Bước 2 — Đối soát Thanh toán ZaloPay bị Miss Webhook
1. Đăng nhập tài khoản `ADMIN` / `SUPER_ADMIN` tại `https://<vercel-domain>/admin/orders`.
2. Tìm đơn hàng đang kẹt `payment_status = PENDING` / `order_status = PENDING_PAYMENT` dù khách đã thanh toán thành công trên ZaloPay Sandbox.
3. Mở chi tiết đơn → bấm **Đối soát thanh toán (Reconcile)** (hoặc gọi API `POST /api/v1/admin/payments/:paymentId/reconcile` kèm header `Idempotency-Key` và Bearer token).
4. Backend gọi ZaloPay Query API (`ZaloPaySandboxAdapter.queryPaymentStatus`) hoặc áp dụng đối soát idempotent:
   - Cập nhật `payments.status = PAID`, `orders.payment_status = PAID`, `orders.order_status = CONFIRMED` (hoặc `late_payment_flag = true` nếu đơn đã quá hạn 15 phút và bị hủy trước đó).
   - Chuyển `stock_reservations` sang `CONVERTED`.
   - Ghi nhận 1 dòng mới trong `audit_logs` (ai bấm reconcile, thời gian, giá trị cũ/mới).

### Bước 3 — Đối soát Vận đơn GHN bị Miss Webhook
1. Tại `/admin/orders`, chọn đơn đã có vận đơn GHN nhưng trạng thái giao hàng chưa cập nhật.
2. Bấm **Đồng bộ vận đơn GHN (Sync Tracking)** (gọi `POST /api/v1/admin/shipments/:shipmentId/sync`).
3. Xác nhận `shipment_status` và lịch sử `shipment_tracking` được cập nhật idempotent (không tạo bản ghi trùng) và ghi `audit_logs`.

### Bước 4 — Kích hoạt Job thủ công khi Scheduler bị trễ do Sleep
Nếu đơn quá hạn thanh toán 15 phút hoặc email bị kẹt do app ngủ:
- **Giải phóng tồn kho hết hạn:** hệ thống tự chạy *lazy sweep* ngay khi khách tiếp theo kiểm tra kho/checkout; hoặc Admin kiểm tra hàng đợi tại `/admin/operations` (Dead-Letter Queue / Manual Job Trigger).

---

## 3. Giám sát UptimeRobot (5 phút) & Cảnh báo Supabase

1. Tạo tài khoản miễn phí tại [UptimeRobot](https://uptimerobot.com/) (không cần thẻ).
2. Thêm monitor **HTTP(s)**:
   - URL: `https://<render-service>.onrender.com/health`
   - Monitoring Interval: **5 minutes**
   - Keyword Check (tuỳ chọn): `"db":"up"`
   - Alert Contact: Email của bạn.
3. **Lưu ý Supabase Free:** UptimeRobot ping `/health` thực hiện truy vấn nhẹ thực tế trên bảng `job_queue`, giúp giảm nguy cơ Supabase tự pause sau 7 ngày không hoạt động. Tuy nhiên vẫn phải theo dõi email cảnh báo từ Supabase và giữ workflow `db-backup.yml` hoạt động.

---

## 4. Checklist Triển khai Live Go-Live (Bước 15B — $0 / No-Card)

### 4.1 Supabase Free (PostgreSQL 16)
- [ ] Tạo project tại Supabase (region Singapore), lưu `DATABASE_URL` (Transaction/Session Pooler) và `DIRECT_URL` (Direct Connection).
- [ ] Lưu `DIRECT_URL` vào GitHub Secret `SUPABASE_DIRECT_URL` cho workflow `db-backup.yml`.

### 4.2 Render Free (1 Web Service — `apps/api`)
- [ ] Kết nối repo `MaGiaVy/Fawn-Fashion` bằng [`render.yaml`](../render.yaml) (Blueprint) hoặc tạo Web Service thủ công với build/start command trong `render.yaml`.
- [ ] Điền đủ các biến `sync: false` trong Render Dashboard:
  - `DATABASE_URL`, `DIRECT_URL`
  - `JWT_ACCESS_SECRET` (ngẫu nhiên ≥ 32 ký tự; refresh token dùng opaque token hash SHA-256)
  - `CORS_ORIGIN=https://<your-app>.vercel.app` (**bắt buộc `https://`, không `*`, không `localhost`**)
  - `NEXT_PUBLIC_APP_URL=https://<your-app>.vercel.app`, `FRONTEND_URL=https://<your-app>.vercel.app`
  - `ZALOPAY_APP_ID`, `ZALOPAY_KEY1`, `ZALOPAY_KEY2`, `ZALOPAY_CALLBACK_URL=https://<your-api>.onrender.com/api/v1/webhooks/zalopay`, `ZALOPAY_RETURN_URL=https://<your-app>.vercel.app/checkout/result`
  - `GHN_TOKEN`, `GHN_SHOP_ID`, `GHN_WEBHOOK_TOKEN`
  - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
  - `BREVO_API_KEY`, `EMAIL_FROM_ADDRESS`
- [ ] Xác nhận `GET https://<your-api>.onrender.com/health` trả về `200 OK` với `"db": "up"`.

### 4.3 Vercel Hobby (`apps/web`)
- [ ] Import repo `MaGiaVy/Fawn-Fashion` trên Vercel, đặt **Root Directory** = `apps/web`.
- [ ] Thiết lập Environment Variables:
  - `API_URL=https://<your-api>.onrender.com`
  - `NEXT_PUBLIC_APP_URL=https://<your-app>.vercel.app`
- [ ] Deploy và xác minh rewrite `/api/v1/*` hoạt động cùng domain (cookie `refresh_token` có `HttpOnly; Secure; SameSite=Lax`).

### 4.4 Kiểm chứng Hậu Triển khai (Post-Deploy Verification)
- [ ] Kiểm tra header `Content-Security-Policy-Report-Only`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` trên trang chủ Vercel.
- [ ] Test CORS từ origin lạ bị chặn; test rate limit từ 2 IP khác nhau (ví dụ Wi-Fi và 4G) có bộ đếm độc lập.
- [ ] Bật UptimeRobot ping `/health` mỗi 5 phút.
- [ ] Chạy thử diễn tập Mục 2 (Wake + Admin Reconcile) và Mục 1 (Manual trigger `db-backup.yml`).
