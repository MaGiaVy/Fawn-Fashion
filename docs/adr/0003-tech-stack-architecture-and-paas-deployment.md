# Chốt Gói 2 (Professional V1.0), Stack TypeScript Modular Monolith và triển khai $0/no-card (Vercel + Render + Supabase)

V1.0 triển khai theo **Gói 2 — Professional Fashion E-commerce** (đầy đủ 13 module cốt lõi; DA/DS/AI xếp vào Phase 12) với Tech Stack **Next.js (FE) + NestJS (BE) + PostgreSQL (Supabase)**, kiến trúc **Modular Monolith**, tìm kiếm bằng **PostgreSQL Full-Text Search / `pg_trgm`** (chưa dùng Elasticsearch). Tác vụ bất đồng bộ (Notification Email/In-app, job nền) dùng **Postgres-backed queue** bọc sau interface `enqueue()` nhỏ; worker/scheduler chạy chung process NestJS trong 1 web service, và sau này có thể đổi adapter sang managed queue khi nâng cấp mà không sửa business logic.

Ràng buộc triển khai V1.0 demo/học tập: **$0 và không cần thẻ tín dụng**. Hạ tầng chọn: **Vercel Hobby** (Next.js) + **Render Free** (NestJS, 1 web service) + **Supabase Free PostgreSQL** (`pg_trgm`, `pgvector`, connection pooler) + **Cloudinary Free** (ảnh sản phẩm, resize/WebP) + **Brevo** (email giao dịch). V1.0 demo không dùng external cache/managed queue và không hardcode object storage provider. Giữ **Docker/portable** để nâng cấp hạ tầng sau.

## Considered Options

- **Monolith MVC truyền thống**: Loại vì 13 module nghiệp vụ đan xen (Order–Inventory–Payment–Promotion) dễ sinh phụ thuộc chéo (spaghetti code) khi phát triển dài hạn.
- **Microservices + Elasticsearch + Kafka**: Loại vì overengineering so với quy mô 300–1.000 **Product** và ngân sách SME giai đoạn đầu.
- **Queue/worker dịch vụ ngoài ngay V1.0 demo**: Loại cho bản demo $0/no-card; chọn Postgres-backed queue + interface `enqueue()` trong cùng NestJS process để giữ đường nâng cấp.
- **Object storage cần thẻ cho V1.0 demo**: Loại cho V1.0 demo vì ràng buộc không cần thẻ; chọn Cloudinary Free cho ảnh **Product** (resize/WebP) và giữ storage abstraction để đổi provider sau.
- **Paid non-sleep cho môi trường nhận webhook production**: Phù hợp production webhook, nhưng V1.0 demo ưu tiên $0/no-card nên chọn Render Free + UptimeRobot + fallback thủ công và chấp nhận rủi ro webhook.

## Consequences

- **Render Free + webhook risk**: Render Free có thể sleep sau ~15 phút không có traffic (cold start), nên webhook ZaloPay/GHN có thể timeout/miss. V1.0 demo chấp nhận rủi ro này; dùng **UptimeRobot** ping `GET /health` mỗi 5 phút và cảnh báo email khi down. Trước khi test webhook phải wake service; nếu webhook miss thì đối soát/reconcile thủ công từ admin/log/dashboard (query trạng thái ZaloPay/GHN, cập nhật idempotent). Khi cần ổn định webhook production, nâng cấp lên instance paid/non-sleep (giữ Docker/portable nên nâng cấp 1 bước).
- **`/health` và Supabase**: Endpoint `GET /health` trả trạng thái service và thực hiện **một truy vấn DB thật, nhẹ** (ví dụ đọc 1 dòng cấu hình/health marker qua ORM/query) để kiểm tra kết nối DB và tạo hoạt động thật. Không dùng hardcoded health query như tín hiệu giữ sống duy nhất; đồng thời theo dõi email cảnh báo inactivity/pause của Supabase. Supabase cung cấp `pg_trgm` cho tìm kiếm và `pgvector` cho Phase 12.
- **Thiết kế abstraction**: Mọi tích hợp thanh toán/vận chuyển qua Adapter (ADR-0002); queue qua `enqueue()`; storage/email qua abstraction để đổi provider mà không sửa business logic lõi.
- **UI/UX Visual Design**: Để mở cho tài liệu `DESIGN.md` do chủ dự án tự thực hiện sau; bộ SRS chỉ định nghĩa Sitemap và luồng chức năng cốt lõi.