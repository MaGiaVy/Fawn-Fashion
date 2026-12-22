# Master Plan (V1.0 Demo No-Card) & Roadmap
# Nền tảng Fashion E-commerce (Online Store V1.0 → Phase 12)

| Thuộc tính | Giá trị |
| :--- | :--- |
| **Tên dự án** | Fashion E-commerce Platform (Online Store — Gói 2 Professional) |
| **Phiên bản tài liệu** | `1.1.0 (V1.0 demo no-card baseline)` |
| **Ngôn ngữ Domain chuẩn** | Tuân thủ 100% [GLOSSARY.md](./GLOSSARY.md) |
| **Quyết định kiến trúc tham chiếu** | [ADR-0001](./adr/0001-online-store-scope-and-phased-ai.md), [ADR-0002](./adr/0002-core-domain-policies.md), [ADR-0003](./adr/0003-tech-stack-architecture-and-paas-deployment.md) |
| **Tài liệu liên quan** | [spec.md](./spec.md), [tech_spec.md](./tech_spec.md), [api_spec.md](./api_spec.md), [database_spec.md](./database_spec.md), [test_plan.md](./test_plan.md), [ai_ml_spec.md](./ai_ml_spec.md) |

> **Quy ước gắn nhãn:** `[Confirmed]` (đã chốt), `[Assumption]` (giả định cần kiểm chứng), `[Proposal]` (đề xuất).

## 0. Baseline triển khai V1.0 demo (No-card / $0)

### 0.1 Mục tiêu bắt buộc
- **$0/tháng** cho hạ tầng demo, **không cần thẻ tín dụng**.
- Chạy được end-to-end các luồng cốt lõi Online Store in-stock (VN) trên sandbox/mock phù hợp.
- Chấp nhận tradeoff free-tier: cold start/sleep, webhook miss, delayed jobs best-effort.

### 0.2 Stack/ops chốt cho V1.0 demo (`[Confirmed]`)
| Hạng mục | Lựa chọn | Ghi chú vận hành |
|---|---|---|
| Frontend | Vercel Hobby | Next.js App Router |
| Backend | Render Free (1 web service) | NestJS modular monolith; sleep/cold start |
| Database | Supabase Free PostgreSQL | `pg_trgm`, `unaccent`, `pgvector` extension (chưa dùng AI); dùng pooler |
| Media | Cloudinary Free | Upload qua `StorageProvider` + signed direct upload |
| Email | Brevo | SMTP/API, quota free |
| Payment/Shipping | ZaloPay Sandbox + GHN Sandbox | Adapter pattern; sandbox có thể cần account nhưng không cần thẻ cho baseline này |
| Jobs/Queue | PostgreSQL table queue + in-process worker/scheduler | Không external queue service; delayed job best-effort khi app awake |
| Monitoring | UptimeRobot | Ping `GET /health` mỗi 5 phút + email alert |
| CI/Backup | GitHub Actions | CI + scheduled `pg_dump` backup |

### 0.3 Ràng buộc vận hành quan trọng
- **Render Free sleep:** webhook ZaloPay/GHN có thể timeout/miss. Trước demo webhook phải wake app; có nút admin/manual reconcile và webhook simulation endpoint (non-prod, guarded).
- **`GET /health`:** phải thực hiện truy vấn DB thật, nhẹ (ví dụ count/check nhỏ) để vừa kiểm tra DB vừa tạo activity thực; không dùng hardcoded health query làm cơ chế keepalive duy nhất.
- **Supabase inactivity:** theo dõi email cảnh báo pause; UptimeRobot ping 5 phút giúp tạo activity nhưng vẫn cần backup định kỳ.
- **Jobs:** scheduler chạy cùng process; nếu app ngủ thì delayed job có thể trễ. Mọi tác vụ quan trọng phải có lazy check khi đọc/ghi + manual trigger.
- **No-card:** không dùng dịch vụ bắt buộc nhập thẻ trong V1.0 demo.

### 0.4 Mock vs Sandbox vs Manual (chiến lược demo)
| Hạng mục | Automated tests (CI/local) | Demo/Staging |
|---|---|---|
| ZaloPay | Mock adapter + signed webhook fixture | Sandbox thật + manual reconcile/query-drill |
| GHN | Mock adapter + webhook fixture | Sandbox thật (nếu ổn định) + manual sync/status update fallback |
| Email (Brevo) | Mock provider / test mailbox | Brevo free thực tế |
| Cloudinary | Mock storage provider hoặc test folder | Cloudinary free thực tế |
| Queue/Jobs | Real Postgres test DB + run worker inline | Postgres queue + in-process scheduler/worker + manual trigger |
| Webhook miss | Test idempotency/reconcile logic | Wake app + reconcile/admin + webhook simulation (non-prod) |

## 1. So sánh phương án sản phẩm (giữ quyết định)

### 1.1 Kết luận đã chốt
- Chọn **Phương án 2 — Professional Fashion E-commerce** cho V1.0 `[Confirmed]`.
- Phương án 1 quá mỏng (thiếu nền móng kho/order/payment). Phương án 3 (AI/Flash sale/đa kho vận hành thực) để Phase 12+.
- V1.0 tập trung 13 module cốt lõi + policy chống oversell/refund/webhook/idempotency.

### 1.2 Phạm vi V1.0 (Must-have business)
- Customer/Auth (email + mật khẩu; Google OAuth là Nice-to-have), RBAC 6 roles, Guest browse/cart.
- Catalog/Category/Variant-SKU/Search/filter.
- Cart + Coupon + Checkout (login required at checkout, merge guest cart).
- Order 4 trục trạng thái + snapshot + cancel/return/refund flow.
- Payment COD + ZaloPay Sandbox (idempotent webhook/reconcile).
- Shipping GHN Sandbox (mode-aware 2-level default, 3-level fallback) + tracking sync.
- Inventory 1 warehouse default (multi-warehouse-ready), reserve 15 phút, no oversell.
- Review verified buyer, notification in-app/email, admin dashboard cơ bản.

## 2. Chi phí & hạ tầng (No-card)

### 2.1 Chi phí V1.0 demo (`[Confirmed]`)
| Hạng mục | Chi phí |
|---|---:|
| Vercel Hobby | $0 |
| Render Free (1 web service) | $0 |
| Supabase Free PostgreSQL | $0 |
| Cloudinary Free | $0 |
| Brevo Free | $0 |
| UptimeRobot Free | $0 |
| ZaloPay/GHN Sandbox | $0 |
| GitHub Actions (repo free tier đủ dùng) | $0 |
| **Tổng** | **$0/tháng** |

### 2.2 Nâng cấp khi cần (ngoài V1.0 demo)
- Backend paid/non-sleep khi cần webhook ổn định/SLA.
- Managed DB paid khi cần PITR/HA/không pause.
- Tách worker/queue managed khi tải job cao.
- Object storage/CDN trả phí khi media lớn.
- Monitoring/log retention trả phí.

### 2.3 Mốc chuyển đổi (trigger)
| Trigger | Hành động |
|---|---|
| Webhook miss ảnh hưởng demo/ops | Wake + reconcile/manual; nếu production cần nâng paid non-sleep |
| Supabase near limit/pause risk | Giảm dữ liệu test, backup `pg_dump`, nâng gói khi cần |
| Queue/job backlog tăng | Tăng polling interval khi awake, tách worker/process sau |
| Search chậm với dữ liệu lớn | Tối ưu index trước, search engine riêng chỉ khi thật cần |

## 3. Rủi ro chính & giảm thiểu (V1.0 demo)

| Mã | Rủi ro | Ảnh hưởng | Giảm thiểu `[Confirmed/Proposal]` |
|---|---|---|---|
| RSK-01 | Race condition oversell | Nghiêm trọng | Atomic conditional update + optimistic locking `version` + DB CHECK + transaction |
| RSK-02 | Webhook miss/duplicate (ZaloPay/GHN) | Cao | Idempotency key + webhook log + reconcile endpoint + manual admin action |
| RSK-03 | Render Free sleep/cold start | Cao | UptimeRobot `/health` 5 phút, wake trước demo, manual fallback |
| RSK-04 | Supabase pause/inactivity | Cao | Monitor email cảnh báo, backup `pg_dump` định kỳ, ping health tạo activity nhẹ |
| RSK-05 | Delayed jobs không chạy khi app ngủ | Trung bình | Lazy sweep/check + manual trigger + best-effort scheduler |
| RSK-06 | GHN sandbox không ổn định / khác master-data mode | Trung bình | Mode-aware config (2-level default), manual sync, fallback 3-level, fallback shipping fee |
| RSK-07 | Lạm dụng coupon/refund sai | Cao | Revalidate coupon server-side, atomic usage, snapshot order, refund pro-rata theo allocated discount |
| RSK-08 | Lộ secret/PII | Cao | `.env` + secret manager platform, redact logs, signed upload, RBAC/audit |

## 4. Development Roadmap (Phase + checklist, có Must demo / Nice-to-have)

> Quy ước: **[MUST DEMO]** = cần có để demo V1.0 no-card end-to-end. **[NICE]** = nên có nếu còn thời gian.

### Phase 0 — Repo/Docs Baseline `[MUST DEMO]`
- [ ] [MUST DEMO] Chốt scope docs đồng nhất (đã thực hiện).
- [ ] [MUST DEMO] Tạo `rule.md`, `AGENTS.md`, `docs/README.md`, `.github` baseline, gitignore.
- [ ] [MUST DEMO] Khởi tạo git repo + identity + commit baseline.
- [ ] [NICE] Thêm issue/PR templates chi tiết.

### Phase 1 — Project Bootstrap & Infra Skeleton `[MUST DEMO]`
- [ ] [MUST DEMO] Khởi tạo monorepo (Next.js + NestJS + shared types/config).
- [ ] [MUST DEMO] Docker local/CI cho Postgres + app.
- [ ] [MUST DEMO] Prisma schema/migrations + seed tối thiểu.
- [ ] [MUST DEMO] `.env.example` đầy đủ (Supabase/Cloudinary/Brevo/ZaloPay/GHN).
- [ ] [MUST DEMO] Bật quét bí mật (GitHub secret scanning/push protection hoặc `gitleaks`) và Dependabot; `npm audit` trong CI ở chế độ cảnh báo.
- [ ] [NICE] Setup Sentry free (optional).

### Phase 2 — Auth/RBAC/Customer `[MUST DEMO]`
- [ ] [MUST DEMO] Register/login/logout/refresh rotation/reuse detection.
- [ ] [MUST DEMO] Chính sách mật khẩu (≥10 ký tự, chặn mật khẩu phổ biến, bcrypt cost ≥ 12).
- [ ] [MUST DEMO] Gọi API qua rewrite Vercel (`/api/*`); access token chỉ giữ trong bộ nhớ, refresh token cookie HttpOnly; chống CSRF cho `/auth/refresh`.
- [ ] [NICE] Google OAuth (làm sau các mục MUST DEMO của Phase 2).
- [ ] [MUST DEMO] RBAC 6 roles + permission guard.
- [ ] [MUST DEMO] Profile/address/GHN location selection.
- [ ] [NICE] Admin audit log viewer UI đầy đủ.

### Phase 3 — Catalog/Search/Media `[MUST DEMO]`
- [ ] [MUST DEMO] Category/Product/Variant/SKU CRUD admin.
- [ ] [MUST DEMO] Cloudinary signed upload + media metadata.
- [ ] [MUST DEMO] Search/filter/sort/pagination (PG FTS + `pg_trgm` + unaccent).
- [ ] [MUST DEMO] Product detail + variant selection + availability.
- [ ] [NICE] Rich content blocks/editor polish.

### Phase 4 — Cart/Coupon/Checkout `[MUST DEMO]`
- [ ] [MUST DEMO] Guest cart + login-required checkout + merge cart.
- [ ] [MUST DEMO] Coupon validation/apply/remove (server revalidate).
- [ ] [MUST DEMO] Checkout preview + idempotency key.
- [ ] [MUST DEMO] Order snapshot + order items.
- [ ] [NICE] UX polish cho coupon/error states.

### Phase 5 — Inventory/Reservation/Order State Machine `[MUST DEMO]`
- [ ] [MUST DEMO] Inventory rows + atomic reserve/release.
- [ ] [MUST DEMO] Reservation 15 phút + lazy sweep + manual release trigger.
- [ ] [MUST DEMO] Order state transitions (4 trục) + audit log.
- [ ] [MUST DEMO] Cancel rules (customer/staff/admin theo policy).
- [ ] [NICE] Dashboard tồn kho nâng cao.

### Phase 6 — Payment ZaloPay Sandbox + Reconcile `[MUST DEMO]`
- [ ] [MUST DEMO] ZaloPay create payment + callback/return handling.
- [ ] [MUST DEMO] Webhook signature verify + idempotency + transaction log.
- [ ] [MUST DEMO] Query/reconcile endpoint + admin manual reconcile.
- [ ] [MUST DEMO] Refund request flow (sandbox/manual fallback).
- [ ] [NICE] Payment timeline UI chi tiết.

### Phase 7 — Shipping GHN Sandbox + Tracking `[MUST DEMO]`
- [ ] [MUST DEMO] GHN master-data sync (manual + best-effort) và mode-aware address.
- [ ] [MUST DEMO] Shipping fee quote + fallback fee rule.
- [ ] [MUST DEMO] Create/cancel shipment + tracking sync.
- [ ] [MUST DEMO] GHN webhook idempotent + reconcile/manual sync.
- [ ] [NICE] In phiếu vận đơn UI polish.

### Phase 8 — Notifications/Review/Return `[MUST DEMO]`
- [ ] [MUST DEMO] In-app notifications + polling unread count.
- [ ] [MUST DEMO] Brevo email templates (order/verify/reset/payment).
- [ ] [MUST DEMO] Review verified buyer.
- [ ] [MUST DEMO] Return request lifecycle + admin/warehouse actions.
- [ ] [NICE] Notification preferences.

### Phase 9 — Ops, Monitoring, Backup, Hardening `[MUST DEMO]`
- [ ] [MUST DEMO] `/health` DB-real lightweight query + `503` khi DB lỗi.
- [ ] [MUST DEMO] UptimeRobot monitor + alert email setup doc.
- [ ] [MUST DEMO] GitHub Actions `pg_dump` backup workflow (weekly) + restore drill notes.
- [ ] [MUST DEMO] Manual reconcile runbook (ZaloPay/GHN/jobs).
- [ ] [MUST DEMO] Rate limit (bật `trust proxy`, test từ 2 IP)/auth hardening/log redaction (che email, SĐT; không log mật khẩu, token).
- [ ] [MUST DEMO] `helmet` ở backend, CSP Report-Only ở frontend, CORS chỉ domain production.
- [ ] [MUST DEMO] Chạy checklist bảo mật 22 mục (`test_plan.md` mục 6).
- [ ] [NICE] Siết CSP từ Report-Only sang enforce.
- [ ] [NICE] Sentry dashboards/alerts.

### Phase 10 — Testing & Demo Readiness `[MUST DEMO]`
- [ ] [MUST DEMO] Unit + integration tests cho critical flows.
- [ ] [MUST DEMO] E2E smoke cho checkout/payment/shipping/admin cơ bản.
- [ ] [MUST DEMO] Manual demo checklist (wake app, webhook reconcile fallback).
- [ ] [MUST DEMO] Seed/demo data + demo script.
- [ ] [NICE] k6 smoke nhẹ (không bắt buộc cho no-card demo).

### Phase 11 — Go-Live Demo (No-card) `[MUST DEMO]`
- [ ] [MUST DEMO] Deploy Vercel + Render + Supabase + Cloudinary + Brevo.
- [ ] [MUST DEMO] Verify env/secrets + health monitor.
- [ ] [MUST DEMO] Chạy rehearsal: webhook miss -> reconcile/manual fallback.
- [ ] [NICE] Custom domain.

### Phase 12 — Post-V1.0 (AI/ML, optional) `[NICE / POST-V1.0]`
- [ ] [NICE] Thu thập dữ liệu tối thiểu (events/reviews) theo `ai_ml_spec.md`.
- [ ] [NICE] Visual similarity search prototype (pgvector) khi có dữ liệu.
- [ ] [NICE] ABSA/recommendations experiments tách khỏi core flow.

## 5. Definition of Done cho V1.0 demo
- [ ] Luồng mua hàng chính chạy được: browse -> cart -> checkout -> order -> payment/shipping status update.
- [ ] Không oversell trong test race condition cơ bản.
- [ ] Webhook idempotent + có reconcile/manual fallback.
- [ ] `/health` real DB query hoạt động, UptimeRobot ping được.
- [ ] Có backup `pg_dump` workflow và hướng dẫn restore tối thiểu.
- [ ] Tài liệu scope/spec/ADR/SRS/API/DB/Tech/Test/Plan/AI đồng nhất với baseline no-card.
