# Testing & QA Plan (V1.0 Demo No-Card)
# Nền tảng Fashion E-commerce (Online Store V1.0)

| Thuộc tính | Giá trị |
| :--- | :--- |
| **Tên dự án** | Fashion E-commerce Platform (Online Store — Gói 2 Professional) |
| **Phiên bản tài liệu** | `1.1.0 (V1.0 demo no-card baseline)` |
| **Ngôn ngữ Domain chuẩn** | Tuân thủ 100% [GLOSSARY.md](./GLOSSARY.md) |
| **Quyết định kiến trúc tham chiếu** | [ADR-0001](./adr/0001-online-store-scope-and-phased-ai.md), [ADR-0002](./adr/0002-core-domain-policies.md), [ADR-0003](./adr/0003-tech-stack-architecture-and-paas-deployment.md) |
| **Tài liệu liên quan** | [spec.md](./spec.md), [plan.md](./plan.md), [tech_spec.md](./tech_spec.md), [api_spec.md](./api_spec.md), [database_spec.md](./database_spec.md) |

> **Quy ước gắn nhãn:** `[Confirmed]` (đã chốt), `[Assumption]` (giả định), `[Proposal]` (đề xuất).

> **Baseline test V1.0 demo:** Unit + Integration cho critical flows là bắt buộc; E2E smoke + manual checklist bắt buộc trước demo; load/stress test chỉ smoke nhẹ (optional). Automated tests dùng mock providers/Testcontainers Postgres; sandbox/manual dùng cho ZaloPay/GHN/Cloudinary/Brevo khi demo.

---

## 1. Mục tiêu & Nguyên tắc Kiểm thử

1. **Bảo vệ tuyệt đối tính toàn vẹn tài chính và tồn kho `[Confirmed]`:** Đảm bảo tỷ lệ bán âm (Overselling Rate) = **0%**, không thất thoát tiền do thao túng giá từ client (`GBR-04`), không tạo trùng giao dịch thanh toán/hoàn tiền (`GBR-11`), và đảm bảo 4 trục trạng thái (`order_status`, `payment_status`, `shipment_status`, `return_status`) luôn nhất quán.
2. **Tự động hóa vừa đủ cho V1.0 demo `[Confirmed]`:** PR/main phải pass lint/typecheck + unit + integration cho critical flows. E2E smoke chạy trước demo/release.
3. **Phù hợp Render Free no-card `[Confirmed]`:** test phải bao phủ cold start/webhook miss, lazy sweep reservation hết hạn, manual reconcile/admin trigger, webhook simulation endpoint (non-prod guarded).
4. **Minh bạch năng lực chịu tải `[Confirmed]`:** Không tuyên bố chịu tải production nếu chưa benchmark thực tế. Với V1.0 demo no-card, chỉ cần smoke/perf sanity nhẹ (optional).

---

## 2. Chiến lược Kiểm thử 7 Tầng (7-Layer Testing Strategy)

```mermaid
flowchart TD
    L1["Tầng 1: Unit Testing<br/>Jest/Vitest<br/>Domain logic, pricing, state machine"] --> L2["Tầng 2: Integration Testing<br/>NestJS + Testcontainers PostgreSQL<br/>Transactions, queue worker, adapters"]
    L2 --> L3["Tầng 3: Database Testing<br/>Constraints, migrations,<br/>concurrency race conditions"]
    L3 --> L4["Tầng 4: API Testing<br/>Supertest<br/>Contracts, DTO, RBAC, idempotency, webhook signature"]
    L4 --> L5["Tầng 5: E2E Smoke<br/>Playwright (desktop/mobile)<br/>Critical buyer/admin journeys"]
    L5 --> L6["Tầng 6: Security Checks<br/>IDOR/tampering/auth/rate-limit/upload/webhook"]
    L6 --> L7["Tầng 7: Perf Smoke + Manual Ops<br/>k6 smoke optional<br/>manual checklist Render Free/webhook reconcile"]
```

### Bảng đặc tả chi tiết 7 Tầng Kiểm thử

| Tầng | Công cụ chính `[Proposal]` | Phạm vi kiểm thử trọng tâm | Thời điểm chạy | Tiêu chí đạt (Exit Criteria) |
| :--- | :--- | :--- | :--- | :--- |
| **1. Unit Testing** | **Jest** (Backend NestJS), **Vitest** (Frontend Next.js) | Logic tính giá VND (`BIGINT` không làm tròn sai), luật **Coupon** (%, trần tối đa, freeship, đơn tối thiểu), máy trạng thái hợp lệ cho 4 trục trạng thái, kiểm tra hạn 7 ngày (168h) của **Return Request**, kiểm tra điều kiện `Verified Buyer`, hàm xác thực chữ ký HMAC. | Mỗi commit / Pull Request | Pass 100%; Code coverage **≥ 80%** cho các module lõi (`Inventory`, `Order`, `Payment`, `Promotion`). |
| **2. Integration Testing** | **Jest + Testcontainers PostgreSQL** (real DB) | DB transaction giữ hàng 15 phút (`stock_reservations`), lazy sweep expired reservation, Postgres queue `enqueue()/claim/complete/fail`, gộp **Cart** ẩn danh sau login, `PaymentGatewayAdapter`/`ShippingCarrierAdapter`/`StorageProvider`/`EmailProvider` (mock). | Mỗi Pull Request vào `main` | Pass 100%; xác minh dữ liệu thực trong PostgreSQL (không cần external cache/queue service). |
| **3. Database Testing** | **Jest/SQL + Testcontainers PostgreSQL** | Ràng buộc `CHECK (on_hand >= 0 AND reserved >= 0 AND on_hand >= reserved)`, `UNIQUE` (sku, provider tx/refund id, idempotency key, review unique), partial unique cart active, migration up/down/up, concurrency (20-50 request tranh 1 SKU). | Mỗi PR có đổi schema/inventory/order | 0 lỗi constraint; 0 oversell; migration rollback an toàn. |
| **4. API Testing** | **Supertest** (CI) + Postman/Thunder (manual demo) | Contract `/api/v1/*`, response/error format, DTO validation, RBAC 6 role, `Idempotency-Key`, ZaloPay/GHN webhook (đúng/sai chữ ký, trùng lặp), reconcile endpoints, webhook simulation endpoint (non-prod guarded). | Mỗi PR + trước demo | Pass 100% critical cases; không 500 không kiểm soát. |
| **5. E2E Smoke** | **Playwright** (Chromium + 1 mobile viewport) | Smoke: Guest browse/cart -> login merge cart -> checkout COD; Admin confirm/order status; ZaloPay sandbox happy path (hoặc mock callback) -> paid; cancel before pickup; return request trong 7 ngày. | Trước demo/release | Pass critical smoke journeys. |
| **6. Security Checks** | Supertest + checklist thủ công (ZAP optional) | IDOR (customer A/B), price tampering, RBAC escalation, webhook spoofing (sai signature), brute-force/rate limit (DB/in-process), SQLi/XSS basics, upload MIME/size validation, refresh token reuse detection, CORS domain lạ, rate limit theo IP sau proxy (`trust proxy`), log không chứa mật khẩu/token, quét bí mật, CSP Report-Only (chi tiết 22 mục ở mục 6). | Trước demo/release | 0 lỗ hổng critical đã biết; case IDOR/tampering/webhook spoof bị chặn đúng. |
| **7. Perf Smoke + Manual Ops (V1.0 demo)** | **k6 smoke optional** + manual checklist | Smoke nhẹ API chính (health/products/cart/checkout), kiểm tra cold start, webhook miss/reconcile/manual trigger, backup/restore drill tối thiểu. | Khi cần / trước demo | Không có lỗi blocking; ops fallback chạy được. |

---

## 3. Ma trận Test Cases cho 9 Edge Cases Chí tử (Mục XIV của `file.md`)

Mọi kịch bản dưới đây đều là **Release Blocker** (bắt buộc Pass 100% ở cả 3 lớp **UI**, **API** và **Database** trước khi Go-Live).

---

### `TC-EDGE-01`: Hai khách hàng cùng mua sản phẩm cuối cùng (Race Condition Kho)
- **Mục tiêu:** Chứng minh cơ chế **Atomic Conditional Update + Optimistic Locking (`version`) + DB `CHECK` constraint** (`GBR-07`) ngăn chặn tuyệt đối tình trạng bán âm (`Available Quantity < 0`).
- **Tiền điều kiện:**
  - SKU `TSHIRT-BLK-M` thuộc Warehouse mặc định có `on_hand = 1`, `reserved = 0`, `available = 1`, `version = 10`.
  - Hai tài khoản `Customer A` và `Customer B` đều đã đăng nhập, có 1 `TSHIRT-BLK-M` trong **Cart**, và đang ở bước xác nhận đặt hàng (`/checkout`).
- **Các bước thực hiện:**
  1. Bắn đồng thời (trong cùng 1 mili-giây bằng Promise.all / k6 barrier) 2 request `POST /api/v1/orders` (với `Idempotency-Key` khác nhau) mua 1 `TSHIRT-BLK-M` từ `Customer A` và `Customer B`.
  2. Lặp lại bài test với 20 request đồng thời tranh 1 SKU cuối cùng.
- **Kết quả mong đợi (Expected Result):**
  - **API:** Đúng **1 request** (ví dụ `Customer A`) nhận HTTP `201 Created` kèm `order_code`. **1 request còn lại** (hoặc 19 request còn lại) nhận HTTP `409 Conflict` với mã lỗi chuẩn `INSUFFICIENT_STOCK` (kèm `sku: "TSHIRT-BLK-M"`, `available_quantity: 0`).
  - **UI:** `Customer A` chuyển sang trang xác nhận đơn / thanh toán thành công. `Customer B` nhận thông báo rõ ràng *"Sản phẩm Áo thun Basic (Đen - M) vừa hết hàng"*, nút đặt hàng bị vô hiệu hóa và Cart tự cập nhật trạng thái hết hàng.
  - **Database:**
    - Bảng `inventory`: `on_hand = 1`, `reserved = 1`, `available = 0`, `version = 11` (tăng đúng 1 lần; không bao giờ `reserved > on_hand`).
    - Bảng `orders`: Chỉ có đúng **1** bản ghi Order mới được tạo (của `Customer A`).
    - Bảng `stock_reservations`: Chỉ có đúng **1** bản ghi trạng thái `ACTIVE` với `expires_at = created_at + 15 phút`.

---

### `TC-EDGE-02`: Thanh toán ZaloPay thành công nhưng Frontend mất kết nối
- **Mục tiêu:** Đảm bảo tiền đã trừ trên ZaloPay vẫn được ghi nhận chính xác vào hệ thống thông qua Webhook server-to-server và cơ chế đối soát, không phụ thuộc trình duyệt của Customer.
- **Tiền điều kiện:**
  - `Customer A` đã tạo Order `ORD-2026-0001` phương thức `ZALOPAY`, `order_status = PENDING_PAYMENT`, `payment_status = PENDING`, `reserved = 1`, hạn giữ kho 15 phút.
- **Các bước thực hiện:**
  1. `Customer A` hoàn tất thanh toán thành công trên cổng ZaloPay Sandbox.
  2. Ngay trước khi ZaloPay redirect về `/payment/result`, ngắt mạng trình duyệt của `Customer A` (hoặc đóng tab ngay lập tức) khiến redirect URL không bao giờ tới Frontend.
  3. ZaloPay Sandbox gửi Webhook callback (`POST /api/v1/webhooks/zalopay`) kèm chữ ký MAC hợp lệ tới Backend NestJS.
  4. Sau 2 phút, `Customer A` mở lại trình duyệt và vào trang `/account/orders/ORD-2026-0001`.
  5. *(Biến thể bổ sung)*: Giả lập thêm trường hợp Webhook cũng bị trễ/mất → kiểm tra job đối soát định kỳ (Reconciliation Polling) gọi API truy vấn trạng thái đơn ZaloPay.
- **Kết quả mong đợi (Expected Result):**
  - **API:** Endpoint Webhook xác thực MAC thành công, xử lý giao dịch và trả HTTP `200 OK` (format theo chuẩn ZaloPay) trong ≤ 500ms. Khi Customer gọi `GET /api/v1/orders/ORD-2026-0001`, API trả về `payment_status: "PAID"`.
  - **UI:** Trên trang chi tiết đơn hàng, `Customer A` thấy rõ trạng thái thanh toán **"Đã thanh toán"** (không hiển thị nút "Thanh toán lại") và nhận được Email + In-app Notification xác nhận thanh toán thành công.
  - **Database:**
    - Bảng `orders`: `payment_status = PAID`, `order_status = CONFIRMED` (hoặc `PENDING_CONFIRMATION` chờ nhân viên xác nhận tùy cấu hình, không bị job 15 phút hủy).
    - Bảng `payments` & `payment_transactions`: Ghi nhận 1 giao dịch thành công kèm `provider_transaction_id` và `raw_payload`.
    - Bảng `stock_reservations`: Chuyển từ `ACTIVE` sang `CONVERTED` (đã chốt giữ hàng cho đơn thanh toán thành công).

---

### `TC-EDGE-03`: Webhook ZaloPay / GHN được gửi trùng lặp 3–5 lần
- **Mục tiêu:** Đảm bảo tính **Idempotency** (`GBR-11`) khi nhà cung cấp gửi lặp cùng 1 sự kiện Webhook do retry mạng.
- **Tiền điều kiện:**
  - Order `ORD-2026-0002` đang ở `payment_status = PENDING` (cho bài test ZaloPay) và một Order khác `ORD-2026-0003` đã có vận đơn GHN ở `shipment_status = PICKED_UP` (cho bài test GHN).
- **Các bước thực hiện:**
  1. Gửi cùng một payload Webhook ZaloPay (`provider_transaction_id = "ZP_TXN_999"`) liên tiếp **5 lần** (cả tuần tự lẫn song song) tới `POST /api/v1/webhooks/zalopay`.
  2. Gửi cùng một payload Webhook GHN chuyển trạng thái `DELIVERED` (`webhook_event_id` giống nhau) **5 lần** tới `POST /api/v1/webhooks/ghn`.
- **Kết quả mong đợi (Expected Result):**
  - **API:** Cả 5 request đều trả về HTTP `200 OK` (để ZaloPay/GHN ngừng retry), trong đó lần 1 xử lý nghiệp vụ, 4 lần sau phát hiện trùng khóa duy nhất và bỏ qua an toàn (no-op).
  - **UI:** Lịch sử trạng thái Order và Timeline giao hàng chỉ hiển thị **1 mốc duy nhất** cho mỗi sự kiện; Customer chỉ nhận **đúng 1 Email / 1 In-app Notification** (không bị spam 5 lần).
  - **Database:**
    - Bảng `payment_transactions`: Chỉ có đúng **1** bản ghi với `provider_transaction_id = "ZP_TXN_999"` (được bảo vệ bởi `UNIQUE` constraint).
    - Bảng `inventory_transactions`: Không bị trừ kho 2 lần.
    - Bảng `shipment_tracking` & `order_status_history`: Chỉ ghi nhận 1 dòng chuyển trạng thái `DELIVERED`, `delivered_at` giữ nguyên mốc thời gian đầu tiên.

---

### `TC-EDGE-04`: Đơn hàng tạo nhưng thanh toán thất bại / hết hạn 15 phút
- **Mục tiêu:** Đảm bảo hàng bị tạm giữ (`Reserved Quantity`) và lượt **Coupon** được giải phóng chính xác khi thanh toán online thất bại hoặc quá hạn 15 phút (`ADR-0002`).
- **Tiền điều kiện:**
  - SKU `JEAN-BLU-30` có `on_hand = 5`, `reserved = 0`, `available = 5`.
  - Coupon `SALE10` có `max_uses = 10`, `used_count = 0`.
  - `Customer A` tạo Order `ORD-2026-0004` mua 2 `JEAN-BLU-30`, áp dụng `SALE10`, chọn thanh toán `ZALOPAY` → lúc này `reserved = 2`, `available = 3`, `SALE10.used_count = 1`.
- **Các bước thực hiện:**
  - *Nhánh A (Hết hạn 15 phút):* Customer không thanh toán; giả lập thời gian vượt `expires_at` (tua clock/test clock). Kích hoạt lazy sweep hoặc endpoint manual trigger (vì Render Free không có cron luôn chạy).
  - *Nhánh B (Thanh toán thất bại tường minh):* ZaloPay gửi Webhook báo giao dịch thất bại / bị hủy (`FAILED`).
- **Kết quả mong đợi (Expected Result):**
  - **API:** `GET /api/v1/orders/ORD-2026-0004` trả về `order_status: "CANCELLED"`, `payment_status: "EXPIRED"` (Nhánh A) hoặc `"FAILED"` (Nhánh B).
  - **UI:** Trang chi tiết Order hiển thị đơn đã bị hủy do quá hạn/thất bại thanh toán; không còn nút thanh toán lại. Trên trang Product Detail, `Available Quantity` của `JEAN-BLU-30` quay lại **5**.
  - **Database:**
    - Bảng `inventory`: `on_hand = 5`, `reserved = 0`, `available = 5` (tăng `version`).
    - Bảng `stock_reservations`: Trạng thái chuyển sang `RELEASED` / `EXPIRED`.
    - Bảng `inventory_transactions`: Có bản ghi loại `RELEASE_RESERVATION` (+2 available).
    - Bảng `coupons` & `coupon_usages`: `SALE10.used_count` hoàn lại `0`, bản ghi usage đánh dấu `RELEASED/VOIDED` để Customer có thể dùng lại.

---

### `TC-EDGE-05`: Khách hàng hủy đơn (COD vs Online, Trước vs Sau bàn giao vận chuyển)
- **Mục tiêu:** Xác minh quy tắc hủy đơn `GBR-09` trên cả 4 nhánh nghiệp vụ thực tế.
- **Tiền điều kiện:** Có 3 Order của `Customer A` (bao phủ các nhánh chính của `BR-ORD-05`):
  - `ORD-A`: COD, `order_status = PENDING_CONFIRMATION`, chưa tạo vận đơn (`shipment_status = NONE`).
  - `ORD-B`: ZaloPay `payment_status = PAID`, `order_status = CONFIRMED`, đã tạo vận đơn GHN nhưng shipper chưa lấy hàng (`shipment_status = READY_TO_PICK`).
  - `ORD-C`: COD/ZaloPay, shipper đã lấy hàng (`shipment_status = PICKED_UP` hoặc `IN_TRANSIT`).
- **Các bước thực hiện:**
  1. `Customer A` gọi `POST /api/v1/orders/{id}/cancel` (kèm lý do hủy) lần lượt cho `ORD-A`, `ORD-B`, `ORD-C`.
- **Kết quả mong đợi (Expected Result):**
  - **Với `ORD-A` (COD, chưa bàn giao):**
    - *API/UI:* HTTP `200 OK`; UI hiển thị `Đã hủy`.
    - *DB:* `order_status = CANCELLED`, `payment_status` giữ `UNPAID` (V1.0 không có trạng thái payment `CANCELLED`), hoàn `Reserved Quantity` về `Available Quantity`, hoàn lượt Coupon (nếu có).
  - **Với `ORD-B` (ZaloPay đã trả tiền, đã tạo vận đơn nhưng chưa `PICKED_UP`):**
    - *API/UI:* HTTP `200 OK`; Backend gọi `ShippingCarrierAdapter.cancelShipment` sang GHN Sandbox; UI hiển thị `Đã hủy — Đang chờ hoàn tiền`.
    - *DB:* `order_status = CANCELLED`, `shipment_status = CANCELLED`, `payment_status = REFUND_PENDING`, tạo bản ghi chờ hoàn tiền trong bảng `refunds` (chờ Admin/CS duyệt hoặc hoàn tự động), hoàn tồn kho.
  - **Với `ORD-C` (Đã `PICKED_UP` / `IN_TRANSIT`):**
    - *API/UI:* HTTP `400 Bad Request` / `422 Unprocessable Entity` với mã lỗi `ORDER_CANNOT_BE_CANCELLED_AFTER_PICKUP`. UI ẩn nút Hủy đơn (và nếu gọi trực tiếp API vẫn bị chặn).
    - *DB:* Không thay đổi bất kỳ trạng thái nào của `ORD-C` và không thay đổi tồn kho.

---

### `TC-EDGE-06`: Hoàn hàng (`Return Request` trong 7 ngày — Hàng nguyên vẹn vs Hàng lỗi vs Quá hạn)
- **Mục tiêu:** Kiểm tra quy trình trả hàng hoàn tiền 7 ngày (`GBR-09`) và tác động khác nhau tới kho hàng giữa hàng nguyên vẹn và hàng lỗi.
- **Tiền điều kiện:**
  - `ORD-R1` (`delivered_at` cách đây 3 ngày — trong hạn 7 ngày): chứa 1 SKU `SHIRT-WHT-L` (`on_hand = 10`).
  - `ORD-R2` (`delivered_at` cách đây 3 ngày): chứa 1 SKU `SHIRT-WHT-L` bị rách/lỗi đường may.
  - `ORD-R3` (`delivered_at` cách đây 8 ngày = 192 giờ — quá hạn 7 ngày).
- **Các bước thực hiện:**
  1. `Customer A` gửi `POST /api/v1/orders/{id}/return-requests` kèm lý do và ảnh minh chứng cho `ORD-R1`, `ORD-R2`, `ORD-R3`.
  2. `CS_STAFF` duyệt tiếp nhận `ORD-R1` và `ORD-R2`.
  3. Sau khi nhận hàng hoàn về kho, `WAREHOUSE_MANAGER` kiểm tra và xác nhận: `ORD-R1` = **Hàng nguyên vẹn (Restockable)**; `ORD-R2` = **Hàng lỗi/hỏng (Damaged)**.
- **Kết quả mong đợi (Expected Result):**
  - **Với `ORD-R3` (Quá hạn 7 ngày):**
    - *API/UI:* HTTP `400 Bad Request`, mã lỗi `RETURN_WINDOW_EXPIRED`. UI không hiển thị nút Yêu cầu trả hàng.
    - *DB:* Không tạo bản ghi trong `return_requests`.
  - **Với `ORD-R1` (Hàng nguyên vẹn):**
    - *API/UI:* `return_status` đi qua `REQUESTED → APPROVED → ITEM_RECEIVED → COMPLETED`.
    - *DB:* `inventory.on_hand` tăng từ `10` lên `11` (`available` tăng 1); ghi nhận bản ghi `RETURN_RESTOCK` trong `inventory_transactions` và `audit_logs`.
  - **Với `ORD-R2` (Hàng lỗi/hỏng):**
    - *API/UI:* `return_status` hoàn tất quy trình trả hàng để chuyển sang bước hoàn tiền cho Customer.
    - *DB:* `inventory.on_hand` **KHÔNG tăng** vào hàng bán mới (vẫn giữ `11`), ghi nhận bản ghi `RETURN_DAMAGED` trong `inventory_transactions` (hoặc kho hàng lỗi) để kế toán/kho đối soát, tránh bán lại hàng hỏng cho khách sau.

---

### `TC-EDGE-07`: Hoàn tiền (Refund toàn phần / một phần & Chống hoàn tiền trùng)
- **Mục tiêu:** Đảm bảo tổng tiền hoàn không bao giờ vượt quá số tiền đã thu và ngăn chặn nhân viên/hệ thống bấm hoàn tiền 2 lần.
- **Tiền điều kiện:**
  - `ORD-REF-01` đã thanh toán ZaloPay `paid_amount = 500.000đ` (gồm 2 SKU: áo `300.000đ` + quần `200.000đ`), `payment_status = PAID`.
- **Các bước thực hiện:**
  1. *Hoàn tiền một phần:* Customer trả lại áo `300.000đ` hợp lệ. `ADMIN` bấm duyệt hoàn tiền `300.000đ` (kèm `Idempotency-Key` hoặc bấm double-click 2 lần liên tiếp).
  2. *Thử vượt trần hoàn tiền:* Cố tình gửi thêm 1 request hoàn tiền `250.000đ` cho cùng đơn hàng `ORD-REF-01` (tổng sẽ là `550.000đ > 500.000đ`).
  3. *Hoàn nốt phần còn lại:* Gửi request hoàn `200.000đ` hợp lệ.
- **Kết quả mong đợi (Expected Result):**
  - **Bước 1 (Double-click / Hoàn 300k):**
    - *API/UI:* Chỉ tạo 1 giao dịch hoàn tiền `300.000đ`; request trùng bị chặn bởi Idempotency/Lock. UI hiển thị `payment_status: "Hoàn tiền một phần (300.000đ / 500.000đ)"`.
    - *DB:* Bảng `refunds` có đúng 1 dòng `amount = 300000`, `status = COMPLETED`; `orders.payment_status = PARTIALLY_REFUNDED`; ghi `audit_logs` đầy đủ `actor_id` (`ADMIN`).
  - **Bước 2 (Vượt trần 500k):**
    - *API/UI:* HTTP `400 Bad Request` với mã lỗi `REFUND_AMOUNT_EXCEEDS_PAID_AMOUNT`.
    - *DB:* Không tạo thêm dòng trong `refunds`.
  - **Bước 3 (Hoàn nốt 200k):**
    - *API/UI:* HTTP `200 OK`; UI cập nhật `payment_status: "Đã hoàn tiền toàn phần"`.
    - *DB:* Tổng `SUM(refunds.amount) = 500000 = paid_amount`; `orders.payment_status = REFUNDED`.

---

### `TC-EDGE-08`: Mã giảm giá (`Coupon`) hết lượt (Race Condition lượt cuối & Vượt giới hạn/Customer)
- **Mục tiêu:** Ngăn chặn vượt `max_uses` khi nhiều Customer cùng áp dụng lượt cuối cùng và ngăn 1 Customer dùng quá `max_uses_per_customer`.
- **Tiền điều kiện:**
  - Coupon `FLASH50K` (giảm 50.000đ) có `max_uses = 100`, `used_count = 99` (chỉ còn đúng **1 lượt cuối**), `max_uses_per_customer = 1`.
- **Các bước thực hiện:**
  1. *Nhánh A (Nhiều người tranh 1 lượt cuối):* 10 tài khoản Customer khác nhau đều đã áp thử `FLASH50K` hợp lệ ở màn hình Cart, sau đó bắn đồng thời 10 request `POST /api/v1/orders` dùng mã `FLASH50K`.
  2. *Nhánh B (1 người mở 2 tab):* 1 tài khoản `Customer X` dùng 2 tab bắn đồng thời 2 request `POST /api/v1/orders` với Coupon khác `WELCOME20` (`max_uses = 500`, `max_uses_per_customer = 1`).
- **Kết quả mong đợi (Expected Result):**
  - **Nhánh A:**
    - *API:* Đúng **1 Customer** đặt đơn thành công với giảm giá 50.000đ (`201 Created`). **9 Customer còn lại** nhận HTTP `409 Conflict` mã lỗi `COUPON_USAGE_LIMIT_REACHED`.
    - *UI:* 9 Customer thất bại thấy thông báo *"Mã giảm giá FLASH50K vừa hết lượt sử dụng"*, cho phép bỏ mã để tiếp tục đặt hàng với giá gốc.
    - *DB:* `coupons.used_count = 100` (tuyệt đối không lên 101 nhờ `UPDATE coupons SET used_count = used_count + 1 WHERE id = :id AND used_count < max_uses`).
  - **Nhánh B:**
    - *API/DB:* Chỉ **1 đơn** áp dụng được `WELCOME20`, đơn thứ 2 nhận lỗi `COUPON_CUSTOMER_LIMIT_REACHED`; bảng `coupon_usages` chỉ có 1 bản ghi active cho `Customer X`.

---

### `TC-EDGE-09`: Sản phẩm thay đổi giá đúng lúc khách đang ở bước Checkout
- **Mục tiêu:** Xác minh nguyên tắc **Zero-Trust Client Pricing** (`GBR-04`) và **Snapshot bất biến cho Order** (`GBR-05`), đồng thời bảo vệ trải nghiệm khách hàng không bị âm thầm trừ số tiền khác với giá họ thấy trên màn hình.
- **Tiền điều kiện:**
  - SKU `JACKET-BLK-L` có giá hiện tại `500.000đ`.
  - `Customer A` đã đặt xong 1 đơn cũ `ORD-OLD` mua `JACKET-BLK-L` giá `500.000đ`.
  - `Customer B` đang ở trang `/checkout`, màn hình hiển thị tổng tiền hàng `500.000đ` (`expected_subtotal = 500000`).
- **Các bước thực hiện:**
  1. Trước khi `Customer B` bấm nút "Đặt hàng", `ADMIN` cập nhật giá bán `JACKET-BLK-L` từ `500.000đ` lên `550.000đ` (hoặc giảm xuống `450.000đ`).
  2. `Customer B` bấm nút "Đặt hàng" (`POST /api/v1/orders` gửi kèm `expected_total_amount` để đối chiếu).
  3. *(Biến thể tấn công)*: Kẻ tấn công dùng DevTools/Postman sửa `unit_price: 1000` trong payload gửi lên.
- **Kết quả mong đợi (Expected Result):**
  - **Bước 2 (Admin đổi giá lúc đang Checkout):**
    - *API:* Backend đọc giá mới nhất từ DB (`550.000đ`), phát hiện lệch so với `expected_total_amount` (`500.000đ`) → **từ chối tạo đơn âm thầm**, trả về HTTP `409 Conflict` với mã lỗi `PRICE_CHANGED` kèm chi tiết giá cũ/giá mới.
    - *UI:* Hiển thị hộp thoại cảnh báo rõ ràng *"Giá của sản phẩm Áo khoác (Đen - L) vừa thay đổi từ 500.000đ thành 550.000đ"*, tự động cập nhật lại bảng tính tiền và yêu cầu `Customer B` bấm xác nhận lại.
    - *DB:* Không tạo đơn hàng ở lần bấm đầu tiên; không trừ/giữ kho; **đơn cũ `ORD-OLD` của `Customer A` vẫn giữ nguyên snapshot giá `500.000đ`** (`GBR-05`).
  - **Bước 3 (Tấn công sửa giá xuống 1.000đ):**
    - *API/DB:* Backend bỏ qua hoàn toàn trường `unit_price` do client gửi (hoặc từ chối schema không hợp lệ), luôn tính theo giá DB `550.000đ` → trả lỗi `PRICE_CHANGED` / `400 Bad Request`. Không bao giờ tạo được đơn giá `1.000đ`.

---

## 4. Kế hoạch Performance/Load (V1.0 demo)

### 4.1 Nguyên tắc `[Confirmed]`
- V1.0 demo (Render Free/Supabase Free) **không cam kết** RPS/CCU production.
- Không chạy load test nặng lên free-tier production demo. Nếu chạy, chỉ smoke nhẹ trên local/staging riêng và sau khi warm app.
- Bắt buộc ưu tiên đúng nghiệp vụ (no oversell, idempotency, reconcile) hơn số RPS.

### 4.2 Dữ liệu seed tối thiểu cho test
- Local/CI integration: seed nhỏ (vài chục users/products/variants/orders) đủ cho flow tests.
- Smoke/staging (nếu có): vài trăm products/variants, vài nghìn users/orders giả để tránh kết quả ảo.
- Không cần seed 50k users cho V1.0 demo no-card.

### 4.3 Kịch bản smoke (optional)
| Kịch bản | Mục đích | Cấu hình | Ghi chú |
|---|---|---|---|
| Smoke API | Xác minh endpoint chính không lỗi | 1-5 VUs, 2-5 phút | Warm app trước |
| Checkout race sanity | Xác minh không oversell | 20-50 request đồng thời cho 1 SKU cuối | Bắt buộc chạy ở integration test; k6 optional |
| Webhook burst duplicate | Idempotency webhook | gửi lặp 5-20 lần cùng event | Có thể chạy bằng script/API test |

### 4.4 Ngưỡng sanity (tham khảo, không phải cam kết production)
| Metric | Mục tiêu tham khảo (warm env) | Ghi chú |
|---|---|---|
| API read đơn giản (`/health`, product list) | P95 < 500ms | Free tier có cold start nên tách riêng |
| Checkout transaction | P95 < 1500ms | đo local/staging warm |
| Error rate 5xx smoke | < 1% | loại trừ 4xx nghiệp vụ |
| Oversell / double payment / duplicate webhook side effect | 0 | blocker |

---

## 5. Quản lý Lỗi (Bug Severity) & Cổng Phê duyệt Release (Go / No-Go Gate)

| Mức độ (Severity) | Định nghĩa | Ví dụ điển hình | SLA xử lý | Chặn Release? |
| :--- | :--- | :--- | :--- | :---: |
| **S0 — Blocker** | Mất dữ liệu, bán âm kho, sai tiền/lỗi thanh toán, lỗ hổng bảo mật nghiêm trọng (IDOR/Price Tampering), sập hệ thống. | 2 người mua được 1 SKU cuối; sửa giá ở client thành công; Webhook tạo 2 giao dịch. | Sửa ngay lập tức (< 4 giờ) | **Bắt buộc chặn (0 lỗi)** |
| **S1 — Critical** | Tính năng cốt lõi không chạy được và không có đường vòng; lỗi phân quyền RBAC. | Không tạo được vận đơn GHN; không gộp được Cart khi login; `ORDER_STAFF` truy cập được trang cấu hình Role. | < 24 giờ | **Bắt buộc chặn (0 lỗi)** |
| **S2 — Major** | Lỗi chức năng phụ hoặc có cách xử lý tạm; lỗi hiển thị nặng trên Mobile. | Bộ lọc chất liệu trả sai kết quả; Email thông báo bị lỗi layout nhẹ. | Trong Sprint hiện tại | Có thể chấp nhận tạm nếu có workaround rõ ràng |
| **S3 — Minor** | Lỗi chính tả, căn chỉnh UI nhỏ, không ảnh hưởng nghiệp vụ. | Lệch margin 4px trên icon Footer. | Đưa vào backlog | Không chặn |

### Checklist Go / No-Go trước Demo V1.0 No-Card `[Confirmed]`
- [ ] **0 lỗi S0/S1** còn mở cho critical flows (auth/cart/checkout/payment/inventory/order).
- [ ] **Pass 9 edge cases** (`TC-EDGE-01` -> `TC-EDGE-09`) trên local/staging.
- [ ] **Unit + Integration** critical pass trong CI.
- [ ] **E2E smoke** pass (guest->login merge->checkout COD, admin xử lý đơn, payment reconcile path).
- [ ] **Security checks** pass: IDOR, price tampering, webhook spoofing, RBAC, rate limit, refresh token reuse; checklist 22 mục ở mục 6 đã chạy.
- [ ] **Webhook miss drill** pass: wake app -> reconcile/manual sync -> trạng thái đúng.
- [ ] **Lazy sweep reservation** pass: reservation hết hạn không chặn mua lại.
- [ ] **Backup** `pg_dump` workflow chạy được; đã thử restore tối thiểu trên local/staging.
- [ ] **UptimeRobot** ping `GET /health` (real DB query) + alert email hoạt động.
- [ ] Có script/checklist demo tay cho ZaloPay/GHN sandbox và fallback manual.

## 6. Checklist Kiểm thử Bảo mật (theo `security_spec.md` §12) `[Confirmed]`

A = test tự động, M = kiểm tra thủ công.

| # | Kiểm tra | Loại |
|---|---|---|
| 1 | Khách A không xem/sửa được đơn, địa chỉ, giỏ của khách B (trả 404) | A |
| 2 | Customer gọi `/admin/*` bị từ chối; mỗi vai trò nhân viên chỉ gọi được endpoint đúng permission; không tự nâng quyền | A |
| 3 | Gửi body có trường thừa (`role`, `price`) bị từ chối | A |
| 4 | Sửa giá/phí ship phía client không ảnh hưởng đơn | A |
| 5 | Gửi lại cùng `Idempotency-Key` không tạo đơn thứ hai | A |
| 6 | Hai khách cùng đặt món cuối: chỉ một đơn thành công | A |
| 7 | Reservation hết hạn mà job chưa quét vẫn không chặn tồn kho | A |
| 8 | Webhook sai chữ ký bị từ chối, không đổi trạng thái | A |
| 9 | Webhook gửi hai lần chỉ xử lý một lần | A |
| 10 | Webhook sai số tiền không đánh dấu `PAID` | A |
| 11 | Sai mật khẩu 5 lần/15 phút: khóa 15 phút (429), thông báo lỗi không phân biệt email/mật khẩu | A |
| 12 | Refresh token cũ bị dùng lại (ngoài grace 5 giây): thu hồi cả `family_id` | A |
| 13 | Đổi mật khẩu khi đang đăng nhập: thu hồi các phiên khác, giữ phiên hiện tại, tăng `token_version`; đặt lại mật khẩu/đăng xuất tất cả: thu hồi mọi phiên | A |
| 14 | Mật khẩu dưới 10 ký tự hoặc thuộc danh sách phổ biến bị từ chối | A |
| 15 | Rate limit chặn đúng endpoint nhạy cảm; hai IP khác nhau có bộ đếm riêng khi chạy sau proxy | A + M |
| 16 | CORS từ domain lạ bị chặn | M |
| 17 | Endpoint mô phỏng webhook không truy cập được ở `production`; app không khởi động nếu bật nhầm | A |
| 18 | Log không chứa mật khẩu, token, key | A |
| 19 | Không có key trong repo (quét bí mật sạch) | A (CI) |
| 20 | Upload sai định dạng/kích thước/folder bị từ chối | A + M |
| 21 | CSP Report-Only không báo lỗi bất ngờ trước khi siết | M |
| 22 | Response lỗi không lộ stack trace | A |
