# AI/ML Spec (Phase 12 — Post-V1.0 Only)

| Thuộc tính | Giá trị |
|---|---|
| **Tên dự án** | Fashion E-commerce Platform — Phase 12 AI/ML |
| **Phiên bản** | `1.1.0 (post-V1.0 planning baseline)` |
| **Phạm vi** | **Post-V1.0 / Phase 12 only**. Không triển khai trong V1.0 demo no-card. |
| **Ngôn ngữ domain** | Theo [GLOSSARY.md](./GLOSSARY.md) |
| **Tài liệu liên quan** | [spec.md](./spec.md), [plan.md](./plan.md), [adr/0001-online-store-scope-and-phased-ai.md](./adr/0001-online-store-scope-and-phased-ai.md), [adr/0003-tech-stack-architecture-and-paas-deployment.md](./adr/0003-tech-stack-architecture-and-paas-deployment.md) |

> **Quy ước:** `[Confirmed]` đã chốt, `[Proposal]` đề xuất cho Phase 12.

## 1. Nguyên tắc phạm vi (Confirmed)

- V1.0 demo **không** có AI runtime dependency (không model serving, không vector pipeline bắt buộc, không worker AI bắt buộc).
- V1.0 chỉ thu thập dữ liệu tối thiểu/hook nhẹ để Phase 12 có thể dùng sau.
- Mọi tính năng AI phải có graceful fallback; lỗi AI không được ảnh hưởng checkout/payment/inventory/order.
- Stack V1.0 hiện tại: Supabase PostgreSQL (`pgvector` extension có sẵn nhưng chưa dùng), Cloudinary qua `StorageProvider`, Postgres-backed job queue + `enqueue()` abstraction. Không thêm external queue/cache/object-storage service bắt buộc cho V1.0.

## 2. Data hooks tối thiểu đã/ sẽ chuẩn bị ở V1.0

| Hook (V1.0) | Dữ liệu tối thiểu | Mục đích Phase 12 | Ghi chú |
|---|---|---|---|
| `product_images` metadata | `product_id`, `variant_id?`, `image_url/public_id`, `is_primary`, `sort_order`, `width/height/mime/size?` | Visual similarity indexing | Không sinh embedding ở V1.0 |
| `reviews` chuẩn hóa | `user_id`, `product_id`, `variant_id/order_item context`, `rating`, `comment`, `status`, verified-buyer linkage | ABSA/review insights | Chỉ review verified buyer |
| `anonymous_session_id` + cart/order linkage | session/cart/order mapping khi login merge | Intent/funnel analytics | Không lưu PII thô trong event payload |
| Domain events/audit tối thiểu | order/payment/shipment/review status changes | feature pipeline sau này | Có thể phát từ Postgres job/outbox; không cần broker riêng V1.0 |
| `pgvector` extension availability | extension enabled/migration-ready | lưu embedding khi bật Phase 12 | Chưa tạo workload vector ở V1.0 |

## 3. Bài toán ưu tiên Phase 12 (Proposal)

### 3.1 Priority #1 (V1.5) — Visual Similarity Search
- **Giá trị:** tìm sản phẩm tương tự từ ảnh; hữu ích cho fashion.
- **Input:** ảnh sản phẩm catalog (Cloudinary URLs/public IDs qua `StorageProvider`).
- **Output:** top-K sản phẩm tương tự (lọc theo active/in-stock).
- **Kiến trúc đề xuất (khi triển khai):**
  - Batch/offline indexing job qua Postgres queue (`enqueue()`), worker tách riêng hoặc process riêng.
  - Embedding model (Fashion-CLIP/SigLIP hoặc provider API) chạy ngoài request path.
  - Lưu vector vào PostgreSQL `pgvector` (HNSW) để tránh thêm vector DB mới.
- **Không làm ở V1.0:** không endpoint search-by-image public, không indexing pipeline.

### 3.2 Priority #2 (V2.0) — ABSA Review tiếng Việt
- **Giá trị:** tóm tắt cảm xúc theo khía cạnh (fit/size, chất liệu, màu sắc, giao hàng...).
- **Input:** review đã duyệt/verified.
- **Chiến lược:** bắt đầu batch/offline (LLM API hoặc model nhỏ) khi có đủ dữ liệu; tránh fine-tune sớm.
- **Không làm ở V1.0:** không auto-label runtime, không dashboard AI.

### 3.3 Priority #3 (V3.0) — Anonymous Intent / Recommendation
- **Giá trị:** gợi ý sản phẩm/campaign dựa trên hành vi.
- **Input:** event/clickstream đã được consent và ẩn danh.
- **Ràng buộc:** cần chính sách privacy/consent rõ ràng; chỉ dùng sau khi có dữ liệu thật.
- **Không làm ở V1.0:** không tracking nâng cao bắt buộc.

## 4. Thiết kế dữ liệu tối thiểu cho tương lai (Proposal)

Chỉ tạo khi bắt đầu Phase 12 (migration riêng):
- `product_image_embeddings(image_id, product_id, variant_id, model_name, embedding vector(...), updated_at)`
- `review_aspect_sentiments(review_id, aspect, sentiment, confidence, model_name, created_at)`
- `user_events`/`session_events` (nếu bật tracking) với TTL/retention và consent flag.

Yêu cầu:
- Khoá ngoại rõ ràng, batch idempotent (upsert theo image/model), có `model_name/version`.
- Có thể backfill từ dữ liệu V1.0.

## 5. Vận hành & chi phí (khi bật Phase 12)

- Chạy AI jobs ngoài luồng user request.
- Ưu tiên batch theo schedule/manual trigger.
- Nếu dùng API/model trả phí: cần budget riêng, không thuộc $0 V1.0 demo.
- Nếu self-host model: tách service/worker riêng; không chạy chung web service Render Free.
- Log lỗi AI riêng, metric cơ bản (job success/fail, latency batch), có kill switch.

## 6. Đánh giá/đo lường (khi có dữ liệu)

- Visual search: Recall@K/manual relevance set nhỏ.
- ABSA: precision/recall/F1 trên tập nhãn tay nhỏ.
- Intent/recommendation: CTR/conversion lift (A/B) chỉ khi đủ traffic.
- Không công bố chỉ số nếu chưa có dataset/evaluation thật.

## 7. Checklist bàn giao từ V1.0 sang Phase 12

- [ ] Dữ liệu catalog/images/reviews sạch và có quan hệ khoá ổn định.
- [ ] Có event/audit tối thiểu cho order/review.
- [ ] Có chính sách privacy/consent nếu thu thập behavior events.
- [ ] Có cơ chế job queue/idempotent chạy ổn định.
- [ ] Chọn 1 bài toán ưu tiên (#1 Visual Search) và pilot offline trước.
