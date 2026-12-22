# SRS CHI TIẾT — MODULE 7 (PAYMENT) & MODULE 8 (SHIPPING)

- **Phiên bản tài liệu:** 1.1 (Baseline V1.0 demo no-card — Gói 2 Professional Fashion E-commerce)
- **Ngày cập nhật:** 2026-12-20
- **Tài liệu tham chiếu bắt buộc:**
  - `docs/GLOSSARY.md` (Thuật ngữ domain chuẩn)
  - `docs/spec.md`
  - `docs/adr/0001-online-store-scope-and-phased-ai.md`
  - `docs/adr/0002-core-domain-policies.md`
  - `docs/adr/0003-tech-stack-architecture-and-paas-deployment.md`
  - `docs/srs/05-order-and-return.md`
- **Quy ước phân loại yêu cầu:**
  - `[Confirmed]` Yêu cầu đã được chốt trong ADR hoặc user-confirmed baseline.
  - `[Assumption]` Giả định nghiệp vụ/kỹ thuật hợp lý cho V1.0 cần giữ nhất quán khi triển khai.
  - `[Proposal]` Đề xuất bổ sung giúp vận hành an toàn và sẵn sàng mở rộng.
- **Ràng buộc V1.0 demo:** No-card/$0 stack (Render Free web service, Supabase Free, Cloudinary, Brevo). Webhook có thể miss do cold start; phải có query/reconcile/manual sync. Background jobs là Postgres-backed best-effort (`enqueue()`), worker/scheduler chạy trong cùng NestJS process; không dùng queue/worker dịch vụ ngoài ở V1.0 demo.

---

# PHẦN A: MODULE 7 — PAYMENT (THANH TOÁN)

## 1. Mục tiêu & Phạm vi Module 7

### 1.1. Mục tiêu
Xây dựng phân hệ **Payment** tách biệt hoàn toàn với trạng thái xử lý **Order**, đảm bảo thu tiền chính xác cho từng **Order** (COD và trực tuyến), chống xử lý trùng lặp (idempotency), bảo mật tuyệt đối dữ liệu tài chính, đồng bộ nhất quán với tồn kho (`Reserved Quantity` / `On-hand Quantity`), và hỗ trợ hoàn tiền cũng như đối soát tài chính minh bạch.

### 1.2. Phạm vi In-scope (V1.0) vs Out-of-scope (Phase sau)

| Hạng mục | Trạng thái | Ghi chú |
|---|---|---|
| Thanh toán tiền mặt khi nhận hàng (**COD**) | `[Confirmed]` In-scope V1.0 | Ghi nhận nghĩa vụ thu hộ khi tạo **Order**; cập nhật `PAID` khi **Shipment** giao thành công và xác nhận thu COD. |
| Thanh toán trực tuyến qua **ZaloPay Sandbox** (Redirect / QR Code) | `[Confirmed]` In-scope V1.0 | Tích hợp bắt buộc thông qua interface `PaymentGatewayAdapter`. |
| Kiến trúc `PaymentGatewayAdapter` chuẩn hóa | `[Confirmed]` In-scope V1.0 | Tách biệt hoàn toàn logic cổng thanh toán khỏi nghiệp vụ **Order**. |
| Xử lý Webhook/Callback xác thực chữ ký HMAC-SHA256 & Idempotency | `[Confirmed]` In-scope V1.0 | Đảm bảo mỗi giao dịch chỉ ghi nhận thành công đúng 1 lần. |
| Background Job đối soát chủ động (Active Query API) & hết hạn 15 phút | `[Confirmed]` In-scope V1.0 | Xử lý trường hợp frontend mất mạng hoặc **Customer** bỏ dở thanh toán. |
| Thanh toán lại (Retry Payment) trong khung 15 phút | `[Proposal]` In-scope V1.0 | Cho phép **Customer** thử thanh toán lại khi lần đầu thất bại nhưng chưa quá hạn giữ kho. |
| Luồng Hoàn tiền (Refund) gắn với hủy **Order** đã thanh toán hoặc **Return Request** được duyệt | `[Confirmed]` In-scope V1.0 | Hỗ trợ hoàn toàn phần hoặc một phần (khi trả 1 phần **SKU** trong **Return Request**), kích hoạt qua API cổng hoặc ghi nhận hoàn chuyển khoản thủ công kèm chứng từ. |
| Báo cáo Đối soát giao dịch (Reconciliation) cho Admin/Kế toán | `[Confirmed]` In-scope V1.0 | Tra cứu, lọc, xuất CSV và đánh dấu trạng thái đối soát giữa sổ hệ thống và sao kê cổng/COD. |
| Tích hợp **VNPay, MoMo, chuyển khoản ngân hàng tự động (VietQR Webhook)** | `[Confirmed]` Out-of-scope V1.0 | Cắm thêm Adapter ở phiên bản sau mà không sửa nghiệp vụ **Order**. |
| Thanh toán quốc tế (Visa/Mastercard trực tiếp, Stripe, đa tiền tệ) | `[Confirmed]` Out-of-scope V1.0 | V1.0 chỉ hỗ trợ nội địa Việt Nam, đơn vị tiền tệ duy nhất là VND. |
| Lưu thẻ (Tokenization / One-click checkout) & Trả góp (BNPL) | `[Confirmed]` Out-of-scope V1.0 | Không nằm trong phạm vi V1.0. |

---

## 2. Actors & Ma trận phân quyền (Module 7)

| Chức năng / Hành động | `SUPER_ADMIN` | `ADMIN` | `WAREHOUSE_MANAGER` | `ORDER_STAFF` | `CS_STAFF` | `CUSTOMER` | `SYSTEM / GATEWAY` |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Chọn phương thức thanh toán & khởi tạo Payment Intent | - | - | - | - | - | Có (đơn của mình) | - |
| Thanh toán lại (Retry Payment) trong hạn 15 phút | - | - | - | - | - | Có (đơn của mình) | - |
| Xem lịch sử **Payment** của **Order** cá nhân | - | - | - | - | - | Có (đơn của mình) | - |
| Nhận & xác thực Webhook/Callback từ ZaloPay | - | - | - | - | - | - | Có (ZaloPay → System) |
| Chạy Job đối soát chủ động (Query API) & hủy hết hạn 15 phút | - | - | - | - | - | - | Có (Cron/Worker) |
| Xem danh sách & chi tiết **Payment** toàn hệ thống | Có | Có | Không | Chỉ xem (đơn xử lý) | Chỉ xem (hỗ trợ khách) | - | - |
| Xác nhận đã thu tiền COD (khi đối soát tay hoặc đồng bộ GHN) | Có | Có | Không | Không | Không | - | Có (từ Webhook GHN) |
| Khởi tạo / Phê duyệt hoàn tiền (Refund) | Có | Có | Không | Không | Đề xuất (qua Return Request) | - | Tự động đề xuất khi hủy đơn đã trả |
| Thực hiện đối soát giao dịch (Reconciliation) & Xuất báo cáo CSV | Có | Có | Không | Không | Không | - | - |
| Cấu hình khóa API cổng thanh toán / bật tắt phương thức thanh toán | Có | Không | Không | Không | Không | - | - |

---

## 3. Danh sách Functional Requirements (Module 7)

| Mã FR | Tên yêu cầu | Phân loại | Mô tả chi tiết |
|---|---|---|---|
| **FR-07-01** | Quản lý lớp `PaymentGatewayAdapter` | `[Confirmed]` | Hệ thống cung cấp giao diện trừu tượng `PaymentGatewayAdapter` gồm các hợp đồng chuẩn: `createPaymentIntent()`, `verifyCallbackSignature()`, `parseCallbackPayload()`, `queryPaymentStatus()`, `createRefund()`. V1.0 cài đặt 2 provider: `CodPaymentAdapter` và `ZaloPaySandboxAdapter`. |
| **FR-07-02** | Khởi tạo bản ghi **Payment** cho phương thức COD | `[Confirmed]` | Khi **Customer** đặt **Order** chọn COD, hệ thống tạo bản ghi **Payment** với `method = COD`, `payment_status = UNPAID`, `amount = order.grand_total`, `currency = VND`. |
| **FR-07-03** | Khởi tạo Payment Intent cho ZaloPay Sandbox | `[Confirmed]` | Khi **Customer** đặt **Order** chọn ZaloPay, hệ thống tạo bản ghi **Payment** (`payment_status = PENDING`, `expires_at = created_at + 15 phút`), gọi API tạo đơn hàng của ZaloPay Sandbox để lấy `order_url` / `qr_code` và `zp_trans_token`, trả về frontend để chuyển hướng hoặc hiển thị mã QR. |
| **FR-07-04** | Tiếp nhận & xác thực Webhook/Callback từ ZaloPay | `[Confirmed]` | Cung cấp endpoint nhận server-to-server callback từ ZaloPay, bắt buộc kiểm tra chữ ký `mac` bằng thuật toán **HMAC-SHA256** với `key2` bí mật trước mọi thao tác đọc/ghi nghiệp vụ. |
| **FR-07-05** | Kiểm soát Idempotency cho Webhook thanh toán | `[Confirmed]` | Mọi Webhook đến phải kiểm tra khóa duy nhất (`idempotency_key` / `gateway_transaction_id` / `app_trans_id`). Nếu giao dịch đã được xử lý thành công trước đó, hệ thống trả về mã xác nhận thành công chuẩn của ZaloPay (`return_code = 1`) mà **không** thực hiện lại thao tác cộng/trừ kho hay gửi lại thông báo. |
| **FR-07-06** | Đối chiếu toàn vẹn số tiền & xác nhận thanh toán | `[Confirmed]` | Trước khi chuyển `payment_status = PAID`, hệ thống bắt buộc so khớp `callback.amount === payment.amount` (VND nguyên) và kiểm tra **Order** chưa bị hủy. Khi khớp: cập nhật `payment_status = PAID`, ghi `paid_at`, `gateway_transaction_id`, chuyển `order_status = CONFIRMED` (idempotent, cho đơn online đã thanh toán), reservation `CONFIRMED`, phát event `order.confirmed` (in-app). |
| **FR-07-07** | Xử lý Return URL phía Frontend (Redirect về web) | `[Confirmed]` | Sau khi thanh toán trên trang ZaloPay, trình duyệt điều hướng về trang kết quả trên Next.js. Trang này **chỉ dùng để hiển thị trạng thái** bằng cách gọi API backend truy vấn trạng thái **Payment** thực tế (có polling ngắn 2–3 giây tối đa 15 giây nếu webhook chưa tới), **tuyệt đối không** dùng query param trên Return URL để tự ý cập nhật `PAID`. |
| **FR-07-08** | Cơ chế Đối soát chủ động (Active Query Job) khi mất Webhook | `[Confirmed]` | Background Job định kỳ (mỗi 2 phút) quét các bản ghi **Payment** trực tuyến đang ở `PENDING` quá 3 phút kể từ lúc tạo (nhưng chưa quá hạn hoặc vừa quá hạn) và gọi `queryPaymentStatus()` tới ZaloPay API để cập nhật trạng thái thực tế, giải quyết triệt để trường hợp khách đã trả tiền nhưng frontend mất mạng hoặc webhook bị rớt. |
| **FR-07-09** | Xử lý thanh toán thất bại & Thanh toán lại (Retry Payment) | `[Proposal]` | Khi thanh toán thất bại (`FAILED`) hoặc khách hủy trên cổng ZaloPay nhưng thời hạn giữ kho 15 phút (`stock_reservations.expires_at`) vẫn còn hiệu lực, cho phép **Customer** bấm "Thanh toán lại" để sinh một Payment Attempt mới (`app_trans_id` mới) cho cùng **Order** đó. |
| **FR-07-10** | Tự động hết hạn **Payment** sau 15 phút & Giải phóng tồn kho | `[Confirmed]` | Background Scheduled job quét các **Payment** trực tuyến quá `expires_at` (15 phút) chưa đạt `PAID`: trước khi hủy bắt buộc gọi `queryPaymentStatus()` lần cuối với ZaloPay; nếu thực sự chưa thanh toán thì cập nhật `payment_status = EXPIRED`, `order_status = CANCELLED`, và giải phóng `Reserved Quantity` về `Available Quantity`. |
| **FR-07-11** | Xác nhận thu tiền COD | `[Confirmed]` | Khi **Shipment** của đơn COD chuyển sang `DELIVERED`, hệ thống ghi nhận `cod_collected = true` và cập nhật `payment_status = PAID` (tự động qua Webhook GHN hoặc xác nhận thủ công bởi `ADMIN`/`SUPER_ADMIN` khi đối soát thực tế). |
| **FR-07-12** | Quản lý Hoàn tiền (Refund) | `[Confirmed]` | Cho phép `ADMIN`/`SUPER_ADMIN` thực hiện hoàn tiền (toàn phần hoặc một phần) cho các **Payment** đã ở trạng thái `PAID` khi **Order** bị hủy hợp lệ hoặc **Return Request** đã nhận hàng hoàn và được duyệt. Hỗ trợ 2 hình thức: (a) gọi API Refund của ZaloPay (cho đơn thanh toán ZaloPay trong hạn hoàn của cổng), (b) hoàn chuyển khoản ngân hàng thủ công cho đơn COD đã giao hoặc đơn quá hạn API refund (bắt buộc nhập mã giao dịch ngân hàng & ảnh chứng từ). |
| **FR-07-13** | Tra cứu & Đối soát giao dịch (Reconciliation) | `[Confirmed]` | Cung cấp màn hình quản trị cho `ADMIN`/`SUPER_ADMIN` lọc danh sách **Payment** theo thời gian, phương thức (`COD`, `ZALOPAY`), trạng thái, trạng thái đối soát (`UNRECONCILED`, `MATCHED`, `DISCREPANCY`), xem raw payload webhook (đã che thông tin nhạy cảm), đánh dấu đối soát và xuất file CSV phục vụ kế toán. |
| **FR-07-14** | Bảo mật dữ liệu thanh toán (No Sensitive Card Data) | `[Confirmed]` | Hệ thống tuyệt đối không thu thập, không truyền qua backend và không lưu trữ số thẻ (PAN), CVV/CVC, ngày hết hạn thẻ, mã PIN hay mật khẩu ví điện tử trong Database hoặc file log. Mọi tương tác nhập thông tin thanh toán diễn ra hoàn toàn trên trang/ứng dụng của ZaloPay. |

---

## 4. State Machine — Vòng đời `payment_status`

```mermaid
stateDiagram-v2
    [*] --> UNPAID : "Tạo Order (COD)"
    [*] --> PENDING : "Tạo Order + Payment Intent (ZaloPay)"

    UNPAID --> PAID : "GHN báo DELIVERED (thu COD) / Admin xác nhận COD"
    UNPAID --> UNPAID : "Order COD bị hủy trước giao (không thu tiền, ghi lý do ở Order)"

    PENDING --> PAID : "Webhook HMAC hợp lệ HOẶC Query API xác nhận thành công"
    PENDING --> FAILED : "Cổng báo lỗi / Khách hủy tại cổng"
    PENDING --> EXPIRED : "Quá 15 phút + Query API lần cuối xác nhận chưa trả"

    FAILED --> PENDING : "Khách chọn Thanh toán lại (còn trong hạn 15 phút)"
    FAILED --> EXPIRED : "Hết hạn 15 phút giữ kho"

    PAID --> REFUND_PENDING : "Khởi tạo yêu cầu hoàn tiền (Hủy đơn đã trả / Return Request duyệt)"
    REFUND_PENDING --> PARTIALLY_REFUNDED : "Hoàn 1 phần tiền thành công (tổng hoàn < tổng thu)"
    REFUND_PENDING --> REFUNDED : "Hoàn toàn bộ tiền thành công (tổng hoàn = tổng thu)"
    REFUND_PENDING --> PAID : "Lệnh hoàn tiền thất bại (giữ trạng thái PAID để thử lại)"

    PARTIALLY_REFUNDED --> REFUND_PENDING : "Phát sinh đợt hoàn tiếp theo"
```

> **Ghi chú `[Confirmed]`:** V1.0 không dùng trạng thái payment `CANCELLED`. Đơn COD hủy trước giao giữ `payment_status = UNPAID` và `order_status = CANCELLED` (có reason). Đơn online quá hạn chưa thanh toán dùng `payment_status = EXPIRED` + `order_status = CANCELLED`. 

---

## 5. Use Case Specifications (Module 7)

### UC-07-01: Khởi tạo và Thanh toán trực tuyến qua ZaloPay Sandbox
- **ID:** `UC-07-01`
- **Actor:** `CUSTOMER`, `ZaloPay Gateway`
- **Preconditions:**
  - **Customer** đã đăng nhập (theo ADR-002).
  - **Order** vừa được tạo ở trạng thái `PENDING_PAYMENT`, tồn kho đã được tạm giữ (`Reserved Quantity`) với `expires_at = now + 15 phút`.
  - Phương thức thanh toán chọn là `ZALOPAY`.
- **Trigger:** **Customer** bấm "Đặt hàng & Thanh toán" tại trang Checkout.
- **Main Flow:**
  1. Hệ thống tạo bản ghi `Payment` (`payment_status = PENDING`, `method = ZALOPAY`, `amount = order.grand_total`, `expires_at = reservation.expires_at`) và 1 bản ghi `PaymentAttempt` chứa `app_trans_id` duy nhất theo chuẩn ZaloPay (`YYMMDD_<unique_id>`).
  2. Hệ thống gọi `ZaloPaySandboxAdapter.createPaymentIntent()` gửi yêu cầu tạo giao dịch tới ZaloPay API kèm chữ ký HMAC-SHA256 (`key1`) và `callback_url` trỏ về backend NestJS.
  3. ZaloPay trả về `return_code = 1`, `order_url`, `zp_trans_token`.
  4. Hệ thống lưu `zp_trans_token`, `order_url` vào `PaymentAttempt` và trả `order_url` cho Frontend Next.js.
  5. Frontend điều hướng **Customer** sang trang thanh toán ZaloPay (hoặc hiển thị QR Code).
  6. **Customer** hoàn tất thanh toán trên giao diện ZaloPay Sandbox.
  7. ZaloPay gửi server-to-server Webhook (POST Callback) tới backend NestJS (xử lý chi tiết tại `UC-07-02`).
  8. Đồng thời, ZaloPay điều hướng trình duyệt của **Customer** về Return URL của Next.js (`/checkout/result?orderCode=...`).
  9. Trang kết quả gọi API `GET /orders/{orderCode}/payment-status` để kiểm tra trạng thái thực tế từ DB; khi thấy `payment_status = PAID`, hiển thị màn hình "Thanh toán thành công" kèm mã **Order**.
- **Alternative Flows:**
  - **AF-1 (Webhook đến chậm hơn Return URL):** Tại bước 9, API trả về `payment_status = PENDING`. Frontend hiển thị trạng thái "Đang xác nhận giao dịch..." và thực hiện polling mỗi 3 giây (tối đa 5 lần / 15 giây). Nếu sau 15 giây vẫn `PENDING`, backend có thể gọi đồng bộ `queryPaymentStatus()` một lần hoặc hiển thị thông báo "Giao dịch đang được xác minh, bạn sẽ nhận thông báo qua Email ngay khi hoàn tất".
  - **AF-2 (Customer đóng trình duyệt / mất mạng ngay sau bước 6):** Trình duyệt không quay lại Return URL. Webhook (`UC-07-02`) hoặc Active Query/Reconcile job (`UC-07-03`) vẫn cập nhật `payment_status = PAID` bình thường và gửi Email/In-app notification xác nhận cho **Customer**.
- **Exception Flows:**
  - **EF-1 (ZaloPay API lỗi hoặc timeout tại bước 2):** Hệ thống ghi log lỗi kỹ thuật, đánh dấu `PaymentAttempt = FAILED`, trả thông báo thân thiện cho **Customer** ("Cổng thanh toán ZaloPay tạm thời gián đoạn, vui lòng thử lại") và giữ **Order** ở trạng thái `PENDING_PAYMENT` trong hạn 15 phút để khách có thể thử lại (`UC-07-04`) hoặc chuyển sang COD (nếu được phép trước khi hết hạn).
  - **EF-2 (Customer bấm Hủy trên trang ZaloPay):** Trình duyệt quay về Return URL với trạng thái chưa thanh toán. Hệ thống cập nhật `PaymentAttempt = FAILED` (sau khi xác minh qua Query API), hiển thị nút "Thanh toán lại" cùng đồng hồ đếm ngược thời gian còn lại của 15 phút giữ kho.
- **Postconditions:**
  - Thành công: `Payment` có `payment_status = PAID`, **Order** chuyển sang `CONFIRMED` (online paid) hoặc theo flow đơn tương ứng, tồn kho được chốt.
  - Thất bại: **Order** vẫn giữ chỗ đến hết 15 phút để thử lại hoặc tự hủy ở `UC-07-05`.

### UC-07-02: Xử lý Webhook / Callback xác nhận thanh toán từ ZaloPay (Idempotent)
- **ID:** `UC-07-02`
- **Actor:** `ZaloPay Gateway` (External System)
- **Preconditions:** Endpoint Webhook đang hoạt động ổn định trên server không bị sleep (Render Free V1.0 demo; chấp nhận cold start, cần UptimeRobot ping /health + manual reconcile theo ADR-003).
- **Trigger:** ZaloPay gửi HTTP POST chứa `data` (JSON string) và `mac` tới endpoint `/api/v1/webhooks/zalopay`.
- **Main Flow:**
  1. Hệ thống ghi nhận yêu cầu Webhook vào bảng `payment_webhook_logs` (lưu `raw_payload`, `headers`, `received_at`, `signature_valid`).
  2. Hệ thống tính toán `expected_mac = HMAC_SHA256(data, ZALOPAY_KEY2)` và so sánh hằng thời gian (constant-time comparison) với `payload.mac`.
  3. Chữ ký hợp lệ. Hệ thống parse `data` để lấy `app_trans_id`, `zp_trans_id`, `amount`, `server_time`.
  4. Hệ thống mở Database Transaction và khóa bản ghi `Payment` tương ứng theo `app_trans_id` (sử dụng cơ chế chống race condition cùng lúc với Active Query Job).
  5. Hệ thống kiểm tra tính **Idempotency**: kiểm tra `gateway_transaction_id = zp_trans_id` hoặc `payment.payment_status == PAID`. Chưa được xử lý trước đó.
  6. Hệ thống đối chiếu số tiền: kiểm tra `callback.amount === payment.amount`.
  7. Hệ thống kiểm tra trạng thái **Order**: xác nhận `order_status == PENDING_PAYMENT` (chưa bị hủy).
  8. Hệ thống cập nhật nguyên tử (atomic trong 1 DB Transaction):
     - `Payment`: `payment_status = PAID`, `gateway_transaction_id = zp_trans_id`, `paid_at = server_time`, `reconciliation_status = UNRECONCILED`.
     - `Order`: nếu `order_status == PENDING_PAYMENT` thì chuyển `order_status = CONFIRMED` idempotent (không reopen order đã hủy), ghi lịch sử `order_status_histories`.
     - `StockReservation`: chuyển reservation `ACTIVE -> CONFIRMED` (không còn bị timeout 15 phút thu hồi).
  9. Commit Transaction thành công.
  10. Sau commit DB, `enqueue()` event `payment.succeeded` để Module 13 tạo in-app notification + gửi email xác nhận thanh toán.
  11. Hệ thống trả về HTTP 200 với payload chuẩn ZaloPay: `{ return_code: 1, return_message: "success" }`.
- **Alternative Flows:**
  - **AF-1 (Webhook gọi lặp lại lần 2–5 — Idempotency Hit):** Tại bước 5, hệ thống phát hiện `payment_status == PAID` và `gateway_transaction_id == zp_trans_id`. Hệ thống **không** cập nhật DB, **không** gửi lại thông báo, ghi nhận `duplicate_ignored = true` vào `payment_webhook_logs`, và vẫn trả về HTTP 200 `{ return_code: 1, return_message: "already processed" }` để ZaloPay ngừng retry.
- **Exception Flows:**
  - **EF-1 (Sai chữ ký HMAC-SHA256 tại bước 2):** Ghi nhận `signature_valid = false` vào log cảnh báo bảo mật, không sửa dữ liệu, trả về `{ return_code: -1, return_message: "mac not equal" }`.
  - **EF-2 (Lệch số tiền tại bước 6):** Không chuyển `PAID` tự động. Đánh dấu `payment.reconciliation_status = DISCREPANCY`, ghi cảnh báo mức độ Critical cho `ADMIN`/`SUPER_ADMIN`, vẫn trả về `{ return_code: 1 }` để tránh ZaloPay spam retry vô hạn trong khi hệ thống chờ kế toán xử lý.
  - **EF-3 (Webhook đến muộn sau khi Order đã bị hủy quá hạn 15 phút tại bước 7 — Late Payment):** Không tự động kích hoạt lại **Order** (vì tồn kho có thể đã bán cho người khác). Hệ thống ghi nhận `gateway_transaction_id`, đánh dấu cờ `late_payment_flag = true`, `reconciliation_status = DISCREPANCY`, tự động tạo yêu cầu hoàn tiền (`REFUND_PENDING`) hoặc cảnh báo khẩn cấp cho `ADMIN` hoàn tiền 100% cho **Customer** và gửi thông báo xin lỗi **Customer**.
  - **EF-4 (Lỗi kết nối DB tạm thời tại bước 8):** Rollback transaction, trả về `{ return_code: 0, return_message: "temporary error" }` để ZaloPay thực hiện cơ chế retry của cổng.
- **Postconditions:** Giao dịch được ghi nhận chính xác đúng 1 lần; tồn kho và trạng thái **Order** nhất quán tuyệt đối.

### UC-07-03: Đối soát chủ động (Active Query Job) khi mất Webhook / Frontend mất mạng
- **ID:** `UC-07-03`
- **Actor:** `SYSTEM` (Scheduled Worker)
- **Preconditions:** Có các bản ghi `Payment` với `method = ZALOPAY`, `payment_status = PENDING`, và `created_at <= now - 3 phút`.
- **Trigger:** Scheduled job Postgres-backed mục tiêu mỗi 2-5 phút khi app awake (best-effort trên Render Free) + manual reconcile trigger.
- **Main Flow:**
  1. Worker truy vấn danh sách `PaymentAttempt` đang `PENDING` đã qua ít nhất 3 phút kể từ khi khởi tạo.
  2. Với mỗi bản ghi, Worker gọi `ZaloPaySandboxAdapter.queryPaymentStatus(app_trans_id)`.
  3. Nếu ZaloPay trả về `return_code = 1` (Giao dịch thành công): Worker gọi chung hàm xử lý xác nhận thanh toán nội bộ (chung logic transaction + idempotency với `UC-07-02` bước 4–10) để chuyển `payment_status = PAID` và cập nhật **Order**.
  4. Nếu ZaloPay trả về `return_code = 3` (Đang xử lý / Chờ thanh toán): giữ nguyên `PENDING` để lần chạy sau kiểm tra tiếp (cho đến hạn 15 phút).
  5. Nếu ZaloPay trả về `return_code = 2` (Giao dịch thất bại): cập nhật `PaymentAttempt = FAILED`; nếu vẫn còn trong hạn 15 phút thì để **Customer** có thể thử lại (`UC-07-04`).
- **Exception Flows:**
  - **EF-1 (API Query ZaloPay timeout):** Ghi log lỗi, tăng `query_retry_count`, bỏ qua để lần reconcile/scheduler tiếp theo thử lại.
- **Postconditions:** Không có đơn hàng nào khách đã trừ tiền thực tế nhưng bị treo `PENDING` vĩnh viễn do mất mạng hoặc mất Webhook.

### UC-07-04: Thanh toán lại (Retry Payment) trong khung 15 phút
- **ID:** `UC-07-04`
- **Actor:** `CUSTOMER`
- **Preconditions:** **Order** ở trạng thái `PENDING_PAYMENT`, `payment_status` là `PENDING` hoặc `FAILED`, và `now < order.payment_expires_at` (còn ít nhất 60 giây trước khi hết hạn 15 phút).
- **Trigger:** **Customer** bấm nút "Thanh toán lại" trong chi tiết **Order** hoặc trang kết quả thanh toán.
- **Main Flow:**
  1. Hệ thống kiểm tra còn thời hạn giữ kho (`expires_at - now >= 60 giây`) và số lần thử chưa vượt giới hạn tối đa (tối đa 3 lần thử cho 1 **Order**).
  2. Hệ thống gọi `queryPaymentStatus()` đối với `PaymentAttempt` gần nhất để chắc chắn lần trước chưa thực sự trừ tiền thành công.
  3. Nếu lần trước chưa thành công, hệ thống sinh `PaymentAttempt` mới với `app_trans_id` mới và gọi ZaloPay tạo `order_url` mới (thời hạn `expire_duration_seconds` gửi sang ZaloPay bằng đúng thời gian còn lại của 15 phút giữ kho).
  4. Trả `order_url` mới để **Customer** thanh toán.
- **Exception Flows:**
  - **EF-1 (Lần thử trước thực ra đã thành công ở bước 2):** Hệ thống lập tức chốt `payment_status = PAID`, không tạo giao dịch mới, báo cho **Customer** "Đơn hàng đã được thanh toán thành công" (chống trả tiền 2 lần).
  - **EF-2 (Đã hết hạn 15 phút hoặc còn dưới 60 giây):** Từ chối tạo phiên mới, thông báo phiên thanh toán đã hết hạn, mời khách đặt lại **Order** mới.
- **Postconditions:** **Customer** có phiên thanh toán mới mà không bị tính tiền trùng lặp.

### UC-07-05: Hết hạn thanh toán 15 phút & Giải phóng tồn kho
- **ID:** `UC-07-05`
- **Actor:** `SYSTEM` (Scheduled Worker)
- **Preconditions:** Có **Order** ở trạng thái `PENDING_PAYMENT` với `payment_expires_at < now`.
- **Trigger:** Scheduled job Postgres-backed mục tiêu mỗi 1 phút khi app awake (best-effort trên Render Free) + quét bù khi app thức lại/manual trigger.
- **Main Flow:**
  1. Worker lấy danh sách các **Order** đã quá `payment_expires_at` (giới hạn batch 50 đơn/lần chạy).
  2. Với mỗi **Order**, Worker gọi `queryPaymentStatus()` lần cuối tới ZaloPay cho `PaymentAttempt` gần nhất (vùng đệm an toàn tránh hủy nhầm đơn khách vừa thanh toán ở giây cuối).
  3. Xác nhận ZaloPay trả về chưa thanh toán/thất bại/hết hạn.
  4. Mở DB Transaction:
     - Cập nhật `Payment`: `payment_status = EXPIRED`.
     - Cập nhật `Order`: `order_status = CANCELLED`, `cancel_reason = "PAYMENT_EXPIRED"`.
     - Hoàn trả `Reserved Quantity` về `Available Quantity` cho từng **SKU** trong **Order** (Atomic Update + kiểm tra `version` + ghi `inventory_transactions` loại `RELEASE`).
     - Nếu **Order** có áp dụng **Coupon**, hoàn lại lượt sử dụng **Coupon** (giảm `used_count` và hủy bản ghi `coupon_usages`).
  5. `enqueue()` event `order.payment_expired` để thông báo cho **Customer** (in-app + email theo template hỗ trợ).
- **Alternative Flows:**
  - **AF-1 (Bước 2 phát hiện khách vừa thanh toán thành công ở giây cuối):** Không hủy **Order**; chuyển sang luồng xác nhận `PAID` giống `UC-07-02`.
- **Postconditions:** Tồn kho được giải phóng sạch sẽ, không xảy ra hiện tượng giữ kho ảo (zombie reservation).

### UC-07-06: Hoàn tiền (Refund) cho Order đã thanh toán
- **ID:** `UC-07-06`
- **Actor:** `ADMIN` hoặc `SUPER_ADMIN`
- **Preconditions:**
  - **Payment** có `payment_status = PAID` hoặc `PARTIALLY_REFUNDED`.
  - Nguồn phát sinh hoàn tiền hợp lệ: (a) **Order** bị hủy trước khi bàn giao vận chuyển, (b) **Return Request** đã qua bước kho nhận hàng và được duyệt, hoặc (c) `late_payment_flag = true` (khách thanh toán muộn sau khi đơn hủy).
  - Số tiền yêu cầu hoàn `refund_amount <= (payment.amount - payment.total_refunded_amount)`.
- **Trigger:** `ADMIN`/`SUPER_ADMIN` mở yêu cầu hoàn tiền và bấm "Thực hiện hoàn tiền".
- **Main Flow:**
  1. Hệ thống hiển thị thông tin **Order**, tổng đã thu, tổng đã hoàn trước đó, số tiền hoàn đề xuất và lý do hoàn.
  2. `ADMIN` chọn kênh hoàn tiền:
     - **Kênh tự động qua ZaloPay API** (nếu đơn thanh toán bằng ZaloPay và còn trong hạn cho phép hoàn API của ZaloPay).
     - **Kênh chuyển khoản ngân hàng thủ công** (áp dụng cho đơn COD đã thu tiền hoặc khi hoàn qua cổng thất bại/quá hạn), kèm thông tin tài khoản nhận hoàn do **Customer** cung cấp trong **Return Request**.
  3. Hệ thống tạo bản ghi `PaymentRefund` (`status = REFUND_PENDING`, `idempotency_key` duy nhất) và chuyển `payment_status = REFUND_PENDING`.
  4. **Nếu chọn ZaloPay API:** Hệ thống gọi `ZaloPaySandboxAdapter.createRefund(zp_trans_id, refund_amount, m_refund_id)`. ZaloPay trả về kết quả (thành công ngay hoặc đang xử lý bất đồng bộ — có Job query trạng thái refund `queryRefundStatus()`).
  5. **Nếu chọn Chuyển khoản thủ công:** `ADMIN` thực hiện chuyển khoản thực tế ngoài hệ thống, sau đó nhập `bank_transfer_ref` và tải lên ảnh biên lai chuyển khoản (lưu qua Cloudinary `StorageProvider` hoặc metadata URL đã audit).
  6. Khi hoàn tiền xác nhận thành công:
     - Cập nhật `PaymentRefund.status = SUCCEEDED`, `refunded_at = now`.
     - Cộng dồn `payment.total_refunded_amount += refund_amount`.
     - Nếu `total_refunded_amount == payment.amount` → `payment_status = REFUNDED`; ngược lại → `payment_status = PARTIALLY_REFUNDED`.
     - Nếu gắn với **Return Request**, cập nhật `return_status = COMPLETED`.
  7. Ghi Audit Log (ai duyệt, thời gian, số tiền, mã tham chiếu) và đẩy sự kiện gửi thông báo hoàn tiền thành công cho **Customer**.
- **Exception Flows:**
  - **EF-1 (ZaloPay Refund API trả lỗi):** Ghi nhận `PaymentRefund.status = FAILED` kèm mã lỗi, khôi phục `payment_status` về trạng thái trước đó (`PAID` hoặc `PARTIALLY_REFUNDED`), thông báo để `ADMIN` kiểm tra số dư merchant trên ZaloPay hoặc chuyển sang phương án hoàn chuyển khoản thủ công.
- **Postconditions:** Dòng tiền hoàn trả được ghi nhận chính xác, không bao giờ vượt quá số tiền đã thu.

### UC-07-07: Đối soát giao dịch (Reconciliation) & Xuất báo cáo
- **ID:** `UC-07-07`
- **Actor:** `ADMIN` hoặc `SUPER_ADMIN`
- **Preconditions:** Người dùng đã đăng nhập với quyền `ADMIN` hoặc `SUPER_ADMIN`.
- **Trigger:** Truy cập mục "Quản lý Thanh toán & Đối soát" trên Admin Dashboard.
- **Main Flow:**
  1. Người dùng lọc danh sách **Payment** theo khoảng ngày (`paid_at` / `created_at`), phương thức (`COD`, `ZALOPAY`), `payment_status`, và `reconciliation_status` (`UNRECONCILED`, `MATCHED`, `DISCREPANCY`).
  2. Hệ thống hiển thị bảng tổng hợp: Tổng số giao dịch, Tổng tiền đã thu (`PAID`), Tổng tiền đã hoàn (`REFUNDED`), Tổng COD chờ đối soát, Số giao dịch lệch (`DISCREPANCY`).
  3. Người dùng chọn một hoặc nhiều giao dịch đã khớp với sao kê ZaloPay/GHN, bấm "Đánh dấu Đã đối soát (`MATCHED`)" và nhập ghi chú đợt đối soát (ví dụ: `Đợt đối soát GHN tuần 42`).
  4. Với giao dịch `DISCREPANCY`, người dùng xem chi tiết đối chiếu (số tiền hệ thống vs số tiền webhook, log raw webhook đã che bí mật) để xử lý nghiệp vụ và ghi chú giải trình.
  5. Người dùng bấm "Xuất CSV" để tải bảng kê chi tiết phục vụ kế toán.
- **Postconditions:** Trạng thái đối soát và Audit Log được lưu trữ minh bạch.

---

## 6. Business Rules (Module 7)

| Mã BR | Quy tắc nghiệp vụ | Phân loại |
|---|---|---|
| **BR-07-01** | **Tách biệt trạng thái:** `payment_status` phải được lưu ở cột/bảng độc lập với `order_status`, `shipment_status` và `return_status`. Mọi thay đổi `payment_status` phải ghi nhận lịch sử kèm nguồn thay đổi (`WEBHOOK`, `ACTIVE_QUERY`, `ADMIN_MANUAL`, `SCHEDULER_EXPIRE`). | `[Confirmed]` |
| **BR-07-02** | **Đơn vị tiền tệ & Làm tròn:** Toàn bộ số tiền **Payment** ở V1.0 sử dụng đơn vị **VND** kiểu số nguyên (`BIGINT`, không dùng số thực `FLOAT/DOUBLE` để tránh sai số dấu phẩy động). | `[Confirmed]` |
| **BR-07-03** | **Khung thời gian thanh toán trực tuyến:** Thời hạn thanh toán trực tuyến luôn đồng bộ chính xác với thời gian giữ tồn kho là **15 phút** kể từ thời điểm tạo **Order**. Không cho phép gia hạn thời gian giữ kho. | `[Confirmed]` |
| **BR-07-04** | **Bắt buộc xác thực Webhook bằng HMAC-SHA256:** Mọi yêu cầu callback tới endpoint thanh toán không vượt qua bước xác thực chữ ký mật mã phải bị từ chối ngay lập tức và ghi log cảnh báo bảo mật. Không bao giờ tin tưởng dữ liệu từ Return URL phía trình duyệt để cập nhật `PAID`. | `[Confirmed]` |
| **BR-07-05** | **Chống xử lý trùng lặp tuyệt đối (Idempotency):** Cột `(gateway_provider, gateway_transaction_id)` phải có ràng buộc `UNIQUE` trong PostgreSQL (với điều kiện `NOT NULL`). Việc nhận cùng một Webhook từ 2 đến 5 lần (hoặc Webhook đến song song với Active Query Job) chỉ được phép cập nhật trạng thái và gửi thông báo đúng **1 lần duy nhất**. | `[Confirmed]` |
| **BR-07-06** | **Toàn vẹn số tiền:** Chỉ cập nhật `payment_status = PAID` khi `gateway_amount === payment.amount`. Nếu lệch dù chỉ 1 VND, hệ thống bắt buộc gắn cờ `DISCREPANCY` và dừng tự động xác nhận đơn. | `[Confirmed]` |
| **BR-07-07** | **Giới hạn số lần thanh toán lại:** Một **Order** ở trạng thái `PENDING_PAYMENT` được phép tạo tối đa **3 lần thử** (`PaymentAttempt`) trong khung 15 phút; lần thử mới chỉ được tạo khi còn tối thiểu 60 giây trước `expires_at` và đã xác minh lần thử trước chưa thành công. | `[Assumption]` |
| **BR-07-08** | **Chính sách Late Payment (Thanh toán muộn sau khi hủy đơn):** Nếu khách hoàn tất thanh toán trên ZaloPay đúng lúc hoặc sau khi **Order** đã bị hủy quá hạn 15 phút, hệ thống tuyệt đối **không** tự ý mở lại **Order** (tránh bán âm kho), mà tự động đánh dấu `late_payment_flag = true` và đưa vào hàng đợi hoàn tiền 100% cho **Customer**. | `[Confirmed]` |
| **BR-07-09** | **Trần hoàn tiền:** Tổng số tiền hoàn (`SUM(refund_amount)` của các lệnh `SUCCEEDED` và `REFUND_PENDING`) không bao giờ được vượt quá `payment.amount` ban đầu. | `[Confirmed]` |
| **BR-07-10** | **Không lưu dữ liệu thẻ nhạy cảm:** Cấm tuyệt đối việc lưu số thẻ, CVV, OTP, mật khẩu ví, hoặc khóa bí mật (`key1`, `key2`) vào cơ sở dữ liệu hay application logs. | `[Confirmed]` |
| **BR-07-11** | **Giới hạn giá trị COD:** Để hạn chế rủi ro bom hàng thời trang, đơn hàng có `grand_total` vượt quá **5.000.000 VND** không cho phép chọn COD mà yêu cầu thanh toán trực tuyến (ngưỡng có thể cấu hình bởi `SUPER_ADMIN`). | `[Proposal]` |

---

## 7. Validation Rules (Module 7)

| Trường dữ liệu | Kiểu | Bắt buộc | Giới hạn / Định dạng | Thông báo lỗi chuẩn |
|---|---|:---:|---|---|
| `payment_method` | Enum (`COD`, `ZALOPAY`) | Có | Phải thuộc danh sách phương thức đang bật (`is_active = true`) | "Phương thức thanh toán không hợp lệ hoặc tạm thời ngưng hỗ trợ." |
| `amount` | BigInt (VND) | Có | `>= 1000` (ZaloPay tối thiểu 1.000đ) và `=== order.grand_total` | "Số tiền thanh toán không hợp lệ hoặc không khớp giá trị đơn hàng." |
| `app_trans_id` | String | Có (Online) | Tối đa 40 ký tự, định dạng `YYMMDD_<orderId>_<attemptNo>`, duy nhất | (Lỗi nội bộ hệ thống — sinh lại mã mới) |
| `mac` (Webhook) | String (Hex) | Có (Webhook) | Chuỗi hex 64 ký tự khớp `HMAC-SHA256(data, key2)` | `{ return_code: -1, return_message: "mac not equal" }` |
| `refund_amount` | BigInt (VND) | Có (Refund) | `>= 1000` và `<= (payment.amount - total_refunded_amount)` | "Số tiền hoàn phải lớn hơn 0 và không vượt quá số tiền có thể hoàn." |
| `refund_reason` | String | Có (Refund) | 10–500 ký tự | "Vui lòng nhập lý do hoàn tiền từ 10 đến 500 ký tự." |
| `bank_transfer_ref` | String | Có (nếu hoàn thủ công) | 4–100 ký tự chữ/số | "Vui lòng nhập mã giao dịch chuyển khoản ngân hàng." |
| `refund_proof_url` | URL (Ảnh) | Có (nếu hoàn thủ công) | Định dạng JPG/PNG/WEBP, dung lượng `<= 5MB` | "Vui lòng tải lên ảnh chứng từ chuyển khoản hợp lệ (tối đa 5MB)." |

---

## 8. Edge Cases & Cách xử lý (Module 7)

| Mã EC | Tình huống Edge Case | Cách xử lý chuẩn |
|---|---|---|
| **EC-07-01** | **Webhook ZaloPay gọi lặp lại 3 lần liên tiếp trong cùng 100ms (Concurrency Duplicate)** | Sử dụng khóa mức hàng (`SELECT ... FOR UPDATE` trên dòng `payments` trong transaction ngắn) kết hợp `UNIQUE(gateway_provider, gateway_transaction_id)`. Request đầu tiên cập nhật `PAID`; 2 request còn lại đọc thấy `PAID`, ghi log trùng lặp và trả về `return_code = 1` mà không trừ kho hay gửi mail lần 2. |
| **EC-07-02** | **Khách thanh toán thành công trên app ZaloPay nhưng trình duyệt mất mạng / tắt app ngay lập tức** | Frontend không bao giờ gọi Return URL. Hệ thống vẫn nhận Webhook server-to-server (`UC-07-02`) để chốt đơn; nếu Webhook cũng bị rớt mạng, Active Query/Reconcile job (`UC-07-03`) chạy sau 3 phút sẽ chủ động gọi ZaloPay Query API để đồng bộ `PAID` và gửi thông báo xác nhận (in-app/email theo event policy). |
| **EC-07-03** | **Khách thanh toán đúng giây thứ 14:59, trùng lúc timeout job hết hạn 15 phút bắt đầu chạy** | Timeout job (`UC-07-05`) bắt buộc gọi `queryPaymentStatus()` lần cuối và khóa dòng `payments` trước khi hủy. Nếu ZaloPay báo đã thanh toán, chuyển sang chốt `PAID`. Nếu đơn đã lỡ bị hủy trước khi tiền vào ZaloPay, xử lý theo `BR-07-08` (Late Payment → đánh dấu conflict/refund pending, không reopen order). |
| **EC-07-04** | **Khách mở 2 tab trình duyệt cùng bấm "Thanh toán lại" cho 1 Order** | Backend kiểm tra khóa giao dịch/tạo `PaymentAttempt` tuần tự; giới hạn chỉ có 1 attempt mới được tạo trong mỗi 30 giây (rate-limit theo `order_id`), đồng thời luôn query trạng thái attempt trước đó để tránh thanh toán đúp. |
| **EC-07-05** | **Khách thanh toán thành công trên 2 `app_trans_id` khác nhau của cùng 1 Order (Double Charge)** | Khi `attempt #2` báo thành công trong khi `Order` đã `PAID` bởi `attempt #1`, hệ thống không đổi trạng thái đơn, ghi nhận bản ghi thu thừa (`overpayment_flag = true`, `reconciliation_status = DISCREPANCY`) và tự động tạo lệnh hoàn tiền cho `attempt #2` kèm cảnh báo cho `ADMIN`. |
| **EC-07-06** | **Server Render bị Cold Start (nếu cấu hình sai gói Free) khiến Webhook ZaloPay bị timeout** | V1.0 demo chạy Render Free (ADR-003): service có thể sleep/cold start nên webhook có thể miss. UptimeRobot ping `/health` mỗi 5 phút để giảm sleep/cảnh báo down; trước demo/test webhook phải wake app. Lưới an toàn bắt buộc là Active Query/Reconcile (`UC-07-03`) + admin manual reconcile. |
| **EC-07-07** | **Đơn hàng có tổng thanh toán bằng 0 VND (áp dụng Coupon giảm 100% + Miễn phí vận chuyển)** | Khi `order.grand_total === 0`, hệ thống bỏ qua bước gọi cổng ZaloPay, tự động tạo bản ghi **Payment** với `method = ZERO_AMOUNT`, `payment_status = PAID`, `paid_at = now` và chuyển thẳng **Order** sang `CONFIRMED`. |

---

## 9. Acceptance Criteria — Given / When / Then (Module 7)

- **AC-07-01 (Xác thực Webhook & Idempotency):**
  - **Given** một **Order** đang ở `order_status = PENDING_PAYMENT`, `payment_status = PENDING` với `amount = 450000` VND.
  - **When** ZaloPay gửi 3 Webhook liên tiếp có cùng `zp_trans_id`, chữ ký HMAC-SHA256 hợp lệ và `amount = 450000`.
  - **Then** hệ thống chỉ cập nhật `payment_status = PAID` và `order_status = CONFIRMED` đúng 1 lần, chỉ gửi đúng 1 Email xác nhận, và cả 3 request đều nhận HTTP 200 `{ return_code: 1 }`.
- **AC-07-02 (Từ chối Webhook giả mạo):**
  - **Given** một request gửi tới `/api/v1/webhooks/zalopay` có `mac` không khớp với `HMAC-SHA256(data, key2)`.
  - **When** hệ thống tiếp nhận request.
  - **Then** hệ thống trả về `{ return_code: -1 }`, ghi log cảnh báo bảo mật, và trạng thái `Payment`/`Order` không thay đổi.
- **AC-07-03 (Khôi phục trạng thái khi mất mạng & mất Webhook):**
  - **Given** **Customer** đã thanh toán thành công trên ZaloPay Sandbox nhưng trình duyệt mất mạng và Webhook bị chặn không tới server.
  - **When** Active Query/Reconcile job (`UC-07-03`) chạy (hoặc admin manual reconcile).
  - **Then** Job gọi ZaloPay Query API nhận kết quả thành công, tự động cập nhật `payment_status = PAID`, `order_status = CONFIRMED`, chốt tồn kho và gửi thông báo cho **Customer**.
- **AC-07-04 (Tự động hủy & giải phóng tồn kho sau 15 phút):**
  - **Given** một **Order** online đã quá `expires_at` (15 phút) và ZaloPay Query API xác nhận chưa thanh toán.
  - **When** timeout job/reconcile (`UC-07-05`) thực thi (hoặc manual trigger).
  - **Then** `payment_status` chuyển thành `EXPIRED`, `order_status` chuyển thành `CANCELLED`, `Reserved Quantity` của các **SKU** trong đơn giảm tương ứng để trả về `Available Quantity`, và lượt **Coupon** (nếu có) được hoàn lại.
- **AC-07-05 (Hoàn tiền đúng hạn mức):**
  - **Given** một **Payment** có `amount = 600000` VND ở trạng thái `PAID` đã được hoàn 1 phần `200000` VND (`PARTIALLY_REFUNDED`).
  - **When** `ADMIN` nhập yêu cầu hoàn thêm `450000` VND.
  - **Then** hệ thống từ chối với thông báo lỗi vượt quá số tiền có thể hoàn (`400000` VND).

---
---

# PHẦN B: MODULE 8 — SHIPPING (GIAO HÀNG)

## 1. Mục tiêu & Phạm vi Module 8

### 1.1. Mục tiêu
Xây dựng phân hệ **Shipping** tích hợp với đơn vị vận chuyển nội địa Việt Nam (**GHN Sandbox** ở V1.0) qua lớp `ShippingCarrierAdapter`, đảm bảo tính phí vận chuyển chính xác theo địa giới hành chính và khối lượng gói hàng, tự động tạo vận đơn (**Shipment**) khi đóng gói, theo dõi hành trình giao hàng thời gian thực qua Webhook, xử lý chặt chẽ các tình huống giao thất bại / hoàn hàng, đổi địa chỉ và hủy đơn trước & sau khi tạo vận đơn.

### 1.2. Phạm vi In-scope (V1.0) vs Out-of-scope (Phase sau)

| Hạng mục | Trạng thái | Ghi chú |
|---|---|---|
| Kiến trúc `ShippingCarrierAdapter` chuẩn hóa | `[Confirmed]` In-scope V1.0 | Sẵn sàng cắm thêm GHTK, Viettel Post ở phiên bản sau mà không sửa nghiệp vụ **Order**. |
| Tích hợp **GHN Sandbox** (Danh mục địa chỉ, Tính phí, Tạo vận đơn, Hủy vận đơn, Webhook trạng thái, In phiếu giao) | `[Confirmed]` In-scope V1.0 | Hỗ trợ giao hàng tiêu chuẩn toàn quốc Việt Nam xuất phát từ 1 **Warehouse** mặc định. |
| Đồng bộ & lưu cache danh mục địa giới hành chính GHN (Tỉnh/Thành → Quận/Huyện → Phường/Xã) | `[Confirmed]` In-scope V1.0 | Dùng thống nhất cho sổ địa chỉ **Customer**, Checkout và gọi API GHN. |
| Tính phí vận chuyển động theo địa chỉ nhận + khối lượng/kích thước quy đổi | `[Confirmed]` In-scope V1.0 | Có cơ chế fallback bảng phí nội bộ khi GHN Sandbox gián đoạn. |
| Tạo **Shipment** khi `ORDER_STAFF` xác nhận đóng gói | `[Confirmed]` In-scope V1.0 | Sinh mã vận đơn (`tracking_code`), hỗ trợ in tem nhãn/phiếu đóng gói. |
| Nhận Webhook GHN cập nhật `shipment_status` & Xử lý giao thất bại (tối đa 3 lần → `RETURNING` → `RETURNED` → hoàn kho) | `[Confirmed]` In-scope V1.0 | Tự động đồng bộ tiến độ giao hàng cho **Customer** và kích hoạt hoàn kho khi nhận hàng hoàn. |
| Quy định đổi địa chỉ & hủy đơn trước/sau khi tạo **Shipment** | `[Confirmed]` In-scope V1.0 | Phân định rõ các mốc trạng thái cho phép tự xử lý vs liên hệ CSKH/kho. |
| Tích hợp **GHTK, Viettel Post, giao hàng hỏa tốc (Grab/Ahamove)** | `[Confirmed]` Out-of-scope V1.0 | Mở rộng qua Adapter ở giai đoạn sau. |
| Giao hàng quốc tế & Tách nhiều **Shipment** cho 1 **Order** (Split Shipment) | `[Confirmed]` Out-of-scope V1.0 | V1.0 vận hành 1 **Warehouse** mặc định → 1 **Order** tương ứng tối đa 1 **Shipment** hoạt động tại một thời điểm. |

---

## 2. Actors & Ma trận phân quyền (Module 8)

| Chức năng / Hành động | `SUPER_ADMIN` | `ADMIN` | `WAREHOUSE_MANAGER` | `ORDER_STAFF` | `CS_STAFF` | `CUSTOMER` | `SYSTEM / GHN` |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Xem danh sách Tỉnh/Quận/Phường & Tính phí vận chuyển khi Checkout | - | - | - | - | - | Có | - |
| Theo dõi mã vận đơn & hành trình **Shipment** của đơn mình | - | - | - | - | - | Có | - |
| Yêu cầu đổi địa chỉ / hủy đơn (trước khi tạo **Shipment**) | - | - | - | - | - | Có | - |
| Tạo **Shipment** (đẩy đơn sang GHN) & In phiếu giao hàng | Có | Có | Có | Có | Không | - | - |
| Hủy **Shipment** trên GHN (khi chưa bàn giao shipper) | Có | Có | Có | Có | Không | - | - |
| Sửa địa chỉ giao hàng trên **Order** (khi chưa bàn giao shipper) | Có | Có | Không | Có | Có | - | - |
| Xác nhận đã nhận lại hàng hoàn vật lý (`RETURNED`) & nhập lại kho | Có | Có | Có | Không | Không | - | - |
| Nhận Webhook cập nhật trạng thái từ GHN | - | - | - | - | - | - | Có (GHN → System) |
| Chạy Job đồng bộ địa giới hành chính GHN & đối chiếu vận đơn | Có (chạy tay) | Có (chạy tay) | Không | Không | Không | - | Có (Cron) |
| Cấu hình địa chỉ **Warehouse** lấy hàng & thông tin kết nối GHN | Có | Có (chỉ thông tin kho) | Không | Không | Không | - | - |

---

## 3. Danh sách Functional Requirements (Module 8)

| Mã FR | Tên yêu cầu | Phân loại | Mô tả chi tiết |
|---|---|---|---|
| **FR-08-01** | Quản lý lớp `ShippingCarrierAdapter` | `[Confirmed]` | Định nghĩa interface `ShippingCarrierAdapter` gồm: `syncLocations()`, `calculateFee()`, `createShipment()`, `cancelShipment()`, `updateShipmentAddress()`, `getShipmentDetail()`, `getPrintLabelUrl()`, `parseWebhookPayload()`. V1.0 cài đặt `GhnSandboxAdapter`. |
| **FR-08-02** | Đồng bộ danh mục địa giới hành chính GHN | `[Confirmed]` | Đồng bộ danh mục địa chỉ GHN vào bảng nội bộ (`shipping_provinces`, `shipping_wards`; tùy mode có thêm `shipping_districts` legacy). V1.0 ưu tiên **2 cấp mới** (`province_id`, `ward_code`) theo GHN API mới; nếu sandbox/endpoint thực tế chưa ổn định thì fallback legacy 3 cấp. Sync best-effort theo lịch + admin trigger thủ công; không dùng cache dịch vụ ngoài bắt buộc. |
| **FR-08-03** | Tính phí vận chuyển động (Dynamic Shipping Fee) | `[Confirmed]` | Tại bước Checkout (khi **Customer** chọn địa chỉ nhận hàng), hệ thống tính tổng khối lượng (`total_weight_gram`, mặc định 300g/áo, 500g/quần hoặc lấy từ thuộc tính `weight_gram` của **SKU`) và kích thước hộp ước tính, gọi `GhnSandboxAdapter.calculateFee()` từ kho (`warehouse.province_id/ward_code`, kèm `district_id` legacy nếu mode 3 cấp) đến địa chỉ nhận để trả về phí vận chuyển chính xác (VND) và thời gian giao dự kiến (`expected_delivery_time`). |
| **FR-08-04** | Cơ chế dự phòng tính phí khi GHN API gián đoạn | `[Proposal]` | Nếu GHN API timeout (> 5 giây) hoặc trả lỗi 5xx tại bước Checkout, hệ thống không chặn khách đặt hàng mà tự động áp dụng bảng phí dự phòng nội bộ (ví dụ: nội tỉnh 25.000đ, liên tỉnh 35.000đ, miễn phí nếu đơn thỏa **Coupon** freeship) và gắn cờ `fee_source = FALLBACK` để `ORDER_STAFF` kiểm tra khi tạo vận đơn. |
| **FR-08-05** | Tạo vận đơn (**Shipment**) khi đóng gói | `[Confirmed]` | Khi **Order** ở trạng thái `CONFIRMED` / `PACKING`, `ORDER_STAFF` xác nhận đóng gói và bấm "Tạo vận đơn GHN". Hệ thống gọi `GhnSandboxAdapter.createShipment()` với thông tin snapshot địa chỉ, danh sách **SKU**, khối lượng thực tế, số tiền thu hộ (`cod_amount = order.grand_total` nếu COD, ngược lại `0`), lưu bản ghi **Shipment** với `tracking_code`, `shipment_status = READY_TO_PICK`, `carrier_fee`. |
| **FR-08-06** | In phiếu đóng gói & Tem vận đơn | `[Proposal]` | Cho phép `ORDER_STAFF` / `WAREHOUSE_MANAGER` lấy đường dẫn in tem vận đơn chuẩn GHN (A5/80x80) hoặc phiếu nhặt hàng nội bộ (Packing Slip) ngay sau khi tạo **Shipment**. |
| **FR-08-07** | Nhận Webhook cập nhật trạng thái giao hàng từ GHN | `[Confirmed]` | Cung cấp endpoint `/api/v1/webhooks/ghn` nhận sự kiện thay đổi trạng thái từ GHN, xác thực token/secret cấu hình trên header hoặc IP/ShopID, ánh xạ trạng thái GHN sang `shipment_status` chuẩn của hệ thống, lưu lịch sử `shipment_tracking_events`, và cập nhật đồng bộ `order_status` / `payment_status` tương ứng. |
| **FR-08-08** | Theo dõi hành trình **Shipment** (Order Tracking) | `[Confirmed]` | **Customer** xem được mã vận đơn, đơn vị vận chuyển (GHN), ngày giao dự kiến và timeline chi tiết từng mốc giao hàng (từ bảng `shipment_tracking_events`) trên trang chi tiết **Order**. |
| **FR-08-09** | Xử lý giao hàng thất bại & Chuyển hoàn (`RETURNING → RETURNED`) | `[Confirmed]` | Ghi nhận mỗi lần giao thất bại (`DELIVERY_FAILED`) kèm lý do từ GHN (khách không nghe máy, sai địa chỉ, khách từ chối nhận) và tăng bộ đếm `delivery_attempt_count`. Sau tối đa **3 lần giao thất bại** (hoặc khách từ chối nhận thẳng), GHN chuyển trạng thái sang `RETURNING` (đang hoàn về kho) và sau đó `RETURNED` (đã hoàn về kho). Khi `WAREHOUSE_MANAGER` kiểm nhận hàng hoàn vật lý, hệ thống thực hiện nhập lại kho (`On-hand Quantity`) cho các **SKU** còn nguyên vẹn và kích hoạt luồng hoàn tiền nếu đơn đã trả trước (trừ phí ship theo chính sách nếu áp dụng). |
| **FR-08-10** | Quản lý Đổi địa chỉ giao hàng (Trước & Sau tạo **Shipment**) | `[Confirmed]` | Áp dụng chính sách phân tầng rõ ràng theo trạng thái **Shipment**: (1) Chưa tạo **Shipment** (`NOT_CREATED`) → cho phép đổi trực tiếp; (2) Đã tạo **Shipment** nhưng shipper chưa lấy hàng (`READY_TO_PICK`) → hủy **Shipment** cũ, cập nhật địa chỉ và tạo **Shipment** mới; (3) Đã bàn giao shipper (`PICKED_UP` trở đi) → chặn đổi trực tiếp trên hệ thống, chỉ hỗ trợ yêu cầu qua `CS_STAFF` làm việc với GHN (nếu cùng tuyến) hoặc xử lý hủy/hoàn. |
| **FR-08-11** | Quản lý Hủy đơn & Hủy **Shipment** (Trước & Sau bàn giao) | `[Confirmed]` | (1) Trước khi tạo **Shipment**: **Customer** tự hủy trực tiếp. (2) Đã tạo **Shipment** nhưng chưa bàn giao (`READY_TO_PICK` / `PICKING`): chỉ nhân viên (`ORDER_STAFF`/`ADMIN`) hủy sau khi gọi thành công `GhnSandboxAdapter.cancelShipment()`. (3) Đã bàn giao shipper (`PICKED_UP` / `IN_TRANSIT` / `OUT_FOR_DELIVERY`): **không cho phép hủy đơn trực tiếp**; nếu khách từ chối nhận sẽ đi theo luồng giao thất bại → chuyển hoàn (`RETURNING → RETURNED`) → hoàn kho → hoàn tiền (nếu đã trả online). |
| **FR-08-12** | Background Job đồng bộ dự phòng trạng thái vận đơn | `[Proposal]` | Scheduled job best-effort (mục tiêu mỗi 30 phút khi app awake) quét các **Shipment** đang ở trạng thái trung gian (`READY_TO_PICK` đến `RETURNING`) chưa có cập nhật mới quá 6 giờ để gọi `getShipmentDetail()` từ GHN, phòng trường hợp Webhook GHN bị thất lạc. |

---

## 4. State Machine — Vòng đời `shipment_status` & Ánh xạ GHN

```mermaid
stateDiagram-v2
    [*] --> NOT_CREATED : "Order mới tạo"

    NOT_CREATED --> READY_TO_PICK : "ORDER_STAFF tạo vận đơn GHN"
    NOT_CREATED --> CANCELLED : "Order bị hủy trước khi tạo vận đơn"

    READY_TO_PICK --> PICKING : "GHN: picking (Shipper đang đến kho lấy)"
    READY_TO_PICK --> CANCELLED : "ORDER_STAFF hủy vận đơn trên GHN"

    PICKING --> PICKED_UP : "GHN: picked (Shipper đã nhận kiện hàng)"
    PICKING --> CANCELLED : "Hủy vận đơn thành công trước khi lấy"

    PICKED_UP --> IN_TRANSIT : "GHN: storing / transporting / sorting"
    IN_TRANSIT --> OUT_FOR_DELIVERY : "GHN: delivering (Shipper đang giao khách)"

    OUT_FOR_DELIVERY --> DELIVERED : "GHN: delivered (Giao thành công)"
    OUT_FOR_DELIVERY --> DELIVERY_FAILED : "GHN: delivery_fail (Lần 1, 2)"

    DELIVERY_FAILED --> OUT_FOR_DELIVERY : "GHN giao lại (attempt < 3)"
    DELIVERY_FAILED --> RETURNING : "Giao thất bại lần 3 HOẶC khách từ chối nhận (GHN: waiting_to_return / return)"

    RETURNING --> RETURNED : "GHN: returned (Hàng về tới kho)"
```

### Bảng ánh xạ trạng thái GHN → Hệ thống (`shipment_status` & tác động sang `order_status` / `payment_status`)

| Trạng thái GHN (`Status`) | `shipment_status` hệ thống | Tác động sang `order_status` | Tác động sang `payment_status` & Kho |
|---|---|---|---|
| `ready_to_pick` | `READY_TO_PICK` | `PACKING` (đã có vận đơn) | Không đổi |
| `picking` | `PICKING` | `PACKING` | Không đổi |
| `picked` | `PICKED_UP` | `PACKING` (không tách trạng thái shipped riêng ở order) | **Xuất kho thực tế:** giảm `On-hand Quantity` & giảm `Reserved Quantity`, ghi `inventory_transactions` (`OUTBOUND_ORDER`) |
| `storing`, `transporting`, `sorting` | `IN_TRANSIT` | `PACKING` | Không đổi |
| `delivering` | `OUT_FOR_DELIVERY` | `PACKING` | Đẩy thông báo "Đơn hàng đang giao hôm nay" |
| `delivered` | `DELIVERED` | `DELIVERED` (mở cửa sổ 7 ngày Return Request & 30 ngày Review) | Nếu COD: cập nhật `payment_status = PAID` (`cod_collected = true`). Đẩy thông báo "Giao hàng thành công". |
| `delivery_fail` | `DELIVERY_FAILED` | Giữ `PACKING` | Tăng `delivery_attempt_count`. Đẩy thông báo cho **Customer** & cảnh báo cho `CS_STAFF`. |
| `waiting_to_return`, `return`, `return_transporting`, `returning` | `RETURNING` | Giữ `PACKING`/trạng thái đang xử lý hoàn (gắn nhãn đang chuyển hoàn) | Đẩy thông báo cho `WAREHOUSE_MANAGER` & `CS_STAFF`. |
| `returned` | `RETURNED` | `CANCELLED` (lý do `DELIVERY_FAILED_RETURNED`) | Tạo phiếu chờ kiểm nhận hàng hoàn tại kho (`WAREHOUSE_MANAGER` xác nhận → cộng lại `On-hand Quantity`). Nếu đơn đã trả trước (`PAID`) → tạo yêu cầu hoàn tiền (`REFUND_PENDING`). |
| `cancel` | `CANCELLED` | Giữ hoặc chuyển `CANCELLED` (tùy ngữ cảnh hủy đơn hay hủy để tạo lại vận đơn) | Không xuất kho (nếu chưa `PICKED_UP`). |
| `lost`, `damage` | `DELIVERY_FAILED` (gắn cờ `CARRIER_INCIDENT`) | Giữ nguyên, chuyển xử lý sự cố | Tạo cảnh báo mức Critical cho `ADMIN` & `CS_STAFF` để khiếu nại đền bù GHN và hoàn tiền/gửi bù cho **Customer**. |

---

## 5. Use Case Specifications (Module 8)

### UC-08-01: Đồng bộ danh mục địa giới hành chính GHN
- **ID:** `UC-08-01`
- **Actor:** `SYSTEM` (scheduled best-effort khi app awake) hoặc `SUPER_ADMIN`
- **Preconditions:** Cấu hình GHN token hợp lệ.
- **Trigger:** Lịch sync định kỳ khi app awake (best-effort) hoặc `SUPER_ADMIN` bấm "Đồng bộ địa chỉ GHN" (manual trigger).
- **Main Flow:**
  1. Hệ thống xác định `GHN_ADDRESS_MODE` (`NEW_2_LEVEL` mặc định, `LEGACY_3_LEVEL` fallback).
  2. Mode `NEW_2_LEVEL`: gọi GHN Master Data API lấy `Provinces` và `Wards` (theo province). Upsert vào `shipping_provinces`, `shipping_wards`.
  3. Mode `LEGACY_3_LEVEL` (fallback): lấy `Provinces` -> `Districts` -> `Wards`; upsert thêm `shipping_districts` và liên kết ward theo district.
  4. Đơn vị bị GHN ngừng hỗ trợ được đánh dấu `is_active = false` (không xóa cứng để bảo toàn lịch sử **Order** cũ). Áp rate-limit nhẹ để tránh bị GHN chặn.
  5. Cập nhật dấu thời gian sync/version cấu hình địa chỉ; ghi log kết quả (thêm mới/cập nhật/ẩn, mode).
- **Exception Flows:**
  - **EF-1 (GHN API lỗi giữa chừng):** Giữ nguyên dữ liệu hiện có, ghi log lỗi và cảnh báo `SUPER_ADMIN`; cho phép chạy lại thủ công.
- **Postconditions:** Danh mục địa chỉ nội bộ đồng bộ mã GHN dùng cho checkout/shipment; mode 2 cấp là mặc định V1.0, fallback 3 cấp chỉ bật khi sandbox/endpoint thực tế cần.

### UC-08-02: Tính phí vận chuyển động tại Checkout
- **ID:** `UC-08-02`
- **Actor:** `CUSTOMER`
- **Preconditions:** **Customer** đang ở trang Checkout với ít nhất 1 **SKU** hợp lệ trong **Cart** và đã chọn/nhập địa chỉ nhận hàng hợp lệ theo mode địa chỉ đang bật (`province_id` + `ward_code` cho 2 cấp; thêm `district_id` cho legacy 3 cấp).
- **Trigger:** **Customer** chọn hoặc thay đổi địa chỉ nhận hàng tại trang Checkout.
- **Main Flow:**
  1. Hệ thống tính tổng khối lượng `total_weight = SUM(sku.weight_gram * quantity)` (nếu **SKU** chưa thiết lập khối lượng thì lấy mặc định `300g`), kích thước hộp chuẩn hóa theo số lượng sản phẩm.
  2. Hệ thống kiểm tra tuyến GHN khả dụng theo mode địa chỉ (`warehouse -> customer` dùng `province_id/ward_code`; kèm `district_id` nếu legacy 3 cấp), mặc định gói Hàng nhẹ/Chuẩn.
  3. Hệ thống gọi `GhnSandboxAdapter.calculateFee()` kèm giá trị bảo hiểm (`insurance_value = subtotal`).
  4. GHN trả về `total_fee` (VND) và `leadtime` (ngày giao dự kiến).
  5. Nếu có **Coupon** freeship hợp lệ: tính `shipping_discount = min(total_fee, coupon.max_shipping_discount)`.
  6. Trả về Frontend: `original_shipping_fee`, `shipping_discount`, `final_shipping_fee`, `expected_delivery_date`, `fee_source=GHN`.
- **Alternative Flows:**
  - **AF-1 (GHN Sandbox lỗi hoặc timeout > 5s):** Áp dụng `FR-08-04` — tính phí theo bảng phí dự phòng nội bộ (nội tỉnh 25.000đ, liên tỉnh 35.000đ; hai mức này cấu hình trong bảng `settings`, không hard-code, và ghi chú "tạm tính" cho staff chỉnh trước khi tạo vận đơn), dự kiến giao 3–5 ngày, gắn cờ `fee_source = FALLBACK`.
- **Exception Flows:**
  - **EF-1 (Địa chỉ thuộc khu vực GHN không hỗ trợ giao hàng):** Trả thông báo "Khu vực bạn chọn hiện chưa hỗ trợ giao hàng tiêu chuẩn, vui lòng chọn địa chỉ khác." và không cho phép đặt hàng.
- **Postconditions:** Phí vận chuyển được tính minh bạch và snapshot vào **Order** khi khách bấm đặt hàng.

### UC-08-03: Tạo vận đơn (**Shipment**) trên GHN khi đóng gói
- **ID:** `UC-08-03`
- **Actor:** `ORDER_STAFF` (hoặc `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`)
- **Preconditions:**
  - **Order** ở trạng thái `CONFIRMED` hoặc `PACKING`.
  - Nếu là đơn online: `payment_status` bắt buộc là `PAID`.
  - **Order** chưa có **Shipment** nào đang hoạt động (`shipment_status` là `NOT_CREATED` hoặc **Shipment** cũ đã `CANCELLED`).
- **Trigger:** `ORDER_STAFF` kiểm tra gói hàng đã đóng xong, xác nhận khối lượng thực tế và bấm "Tạo vận đơn GHN".
- **Main Flow:**
  1. Hệ thống hiển thị form xác nhận thông tin gửi đi: Địa chỉ lấy hàng (**Warehouse** mặc định), Địa chỉ nhận hàng (snapshot từ **Order**), Khối lượng gói hàng (gram), Kích thước (Dài x Rộng x Cao cm), Số tiền thu hộ (`cod_amount`), Ghi chú giao hàng (`required_note`: mặc định `CHOXEMHANGKHONGTHU` — Cho xem hàng không thử, phù hợp ngành thời trang online).
  2. `ORDER_STAFF` xác nhận (có thể điều chỉnh khối lượng/kích thước thực tế sau khi đóng hộp) và bấm "Xác nhận tạo vận đơn".
  3. Hệ thống gọi `GhnSandboxAdapter.createShipment()`.
  4. GHN trả về `order_code` (`tracking_code`), `expected_delivery_time`, `total_fee` (phí thực tế GHN thu cửa hàng).
  5. Trong DB Transaction:
     - Tạo bản ghi `Shipment` (`carrier = GHN`, `tracking_code`, `shipment_status = READY_TO_PICK`, `actual_carrier_fee`, `cod_amount`, `weight_gram`).
     - Cập nhật `order_status = PACKING` (nếu đang là `CONFIRMED`), ghi lịch sử `shipment_tracking_events`.
  6. Hệ thống trả về thông tin vận đơn kèm nút "In phiếu giao hàng".
- **Exception Flows:**
  - **EF-1 (GHN API từ chối do địa chỉ lỗi hoặc thiếu thông tin):** Hiển thị mã lỗi chi tiết từ GHN để `ORDER_STAFF` phối hợp `CS_STAFF` kiểm tra lại địa chỉ với **Customer**; không tạo bản ghi **Shipment** lỗi.
  - **EF-2 (Nhân viên bấm đúp nút Tạo vận đơn):** Backend kiểm tra khóa duy nhất (1 **Order** chỉ có tối đa 1 **Shipment** không ở trạng thái `CANCELLED`), chặn request thứ hai để tránh tạo 2 vận đơn trùng trên GHN.
- **Postconditions:** **Order** có mã vận đơn GHN hợp lệ, sẵn sàng bàn giao shipper.

### UC-08-04: Tiếp nhận Webhook trạng thái giao hàng từ GHN & Xử lý giao thất bại
- **ID:** `UC-08-04`
- **Actor:** `GHN Webhook` (External System)
- **Preconditions:** **Shipment** đã tồn tại trong DB với `tracking_code` khớp `OrderCode` trong payload GHN.
- **Trigger:** GHN gửi HTTP POST sự kiện thay đổi trạng thái tới `/api/v1/webhooks/ghn`.
- **Main Flow:**
  1. Hệ thống ghi nhận payload gốc vào `shipping_webhook_logs` và xác thực tính hợp lệ của Webhook (kiểm tra secret token / `ShopID` khớp cấu hình).
  2. Hệ thống tìm **Shipment** theo `tracking_code` và kiểm tra **Idempotency** (nếu sự kiện trùng `status` + `time` hoặc trạng thái đã đi qua bước này rồi thì bỏ qua cập nhật trùng, trả HTTP 200).
  3. Hệ thống ánh xạ `GHN Status` → `shipment_status` theo bảng ánh xạ ở Mục 4.
  4. Mở DB Transaction:
     - Cập nhật `Shipment.shipment_status` và thêm bản ghi vào `shipment_tracking_events` (thời gian, trạng thái, mô tả, lý do nếu có).
     - **Nếu chuyển sang `PICKED_UP`:** giữ `order_status = PACKING` (vận chuyển theo dõi ở `shipment_status`), thực hiện trừ kho vật lý (`On-hand Quantity -= qty`, `Reserved Quantity -= qty`) và ghi `inventory_transactions` (`OUTBOUND_ORDER`).
     - **Nếu chuyển sang `DELIVERED`:** cập nhật `order_status = DELIVERED`, ghi `delivered_at = now`. Nếu là đơn COD → cập nhật `payment_status = PAID`.
     - **Nếu chuyển sang `DELIVERY_FAILED`:** tăng `delivery_attempt_count += 1`, lưu `fail_reason`.
     - **Nếu chuyển sang `RETURNING`:** đánh dấu đơn đang chuyển hoàn.
     - **Nếu chuyển sang `RETURNED`:** cập nhật `order_status = CANCELLED` (`cancel_reason = DELIVERY_FAILED_RETURNED`), tạo nhiệm vụ chờ kho kiểm nhận hàng hoàn (`pending_warehouse_restock = true`). Nếu `payment_status == PAID` → tạo bản ghi yêu cầu hoàn tiền (`REFUND_PENDING`) cho `ADMIN` xử lý.
  5. `enqueue()` các event shipment tương ứng (`shipment.picked_up`, `shipment.out_for_delivery`, `shipment.delivered`, `shipment.delivery_failed`, `shipment.returned`) để Module 13 gửi thông báo (in-app + email theo policy).
  6. Trả HTTP 200 cho GHN.
- **Exception Flows:**
  - **EF-1 (Nhận `tracking_code` không tồn tại trong DB):** Ghi log cảnh báo, trả HTTP 200 để GHN không retry vô ích (hoặc 404 tùy cấu hình GHN).
  - **EF-2 (Webhook đến ngược thứ tự — Out-of-order, ví dụ nhận `DELIVERED` trước rồi mới nhận `OUT_FOR_DELIVERY`):** Hệ thống vẫn lưu mốc lịch sử vào `shipment_tracking_events` theo timestamp thực tế, nhưng **không** lùi `shipment_status` hiện tại từ trạng thái tiến cao hơn về trạng thái thấp hơn.
- **Postconditions:** Trạng thái vận đơn, đơn hàng, thanh toán COD và tồn kho được cập nhật nhất quán; có thể reconcile thủ công khi webhook miss.

### UC-08-05: Xác nhận nhập lại kho khi hàng giao thất bại hoàn về (`RETURNED`)
- **ID:** `UC-08-05`
- **Actor:** `WAREHOUSE_MANAGER` (hoặc `ADMIN`, `SUPER_ADMIN`)
- **Preconditions:** **Shipment** đã ở trạng thái `RETURNED` và `pending_warehouse_restock = true`.
- **Trigger:** Kiện hàng hoàn thực tế về tới **Warehouse**, `WAREHOUSE_MANAGER` mở kiểm tra hàng và thao tác trên hệ thống.
- **Main Flow:**
  1. `WAREHOUSE_MANAGER` mở danh sách "Hàng giao thất bại chờ nhập lại kho", chọn **Shipment** tương ứng.
  2. Với từng **SKU** trong **Order**, `WAREHOUSE_MANAGER` kiểm tra tình trạng thực tế và nhập:
     - `restock_qty`: số lượng còn nguyên vẹn, nhập lại vào `On-hand Quantity` (bán tiếp được).
     - `damaged_qty`: số lượng bị hư hỏng/mất mát trong quá trình vận chuyển (ghi nhận hao hụt để khiếu nại GHN, không cộng lại vào tồn bán được).
     - Ghi chú tình trạng gói hàng + ảnh chụp (nếu hư hỏng).
  3. Hệ thống kiểm tra `restock_qty + damaged_qty === ordered_qty`.
  4. Trong DB Transaction: cộng `On-hand Quantity += restock_qty` cho từng **SKU**, ghi `inventory_transactions` (`RETURN_RESTOCK`), đánh dấu `pending_warehouse_restock = false`, ghi `restocked_at` và `restocked_by`.
- **Postconditions:** Tồn kho vật lý phản ánh đúng hàng thực tế bán được, không tự động cộng lại hàng bị rách/hỏng.

### UC-08-06: Đổi địa chỉ giao hàng (Trước & Sau khi tạo **Shipment**)
- **ID:** `UC-08-06`
- **Actor:** `CUSTOMER`, `ORDER_STAFF`, `CS_STAFF`
- **Preconditions:** **Order** chưa ở trạng thái `DELIVERED`, `COMPLETED` hoặc `CANCELLED`.
- **Trigger:** **Customer** yêu cầu đổi địa chỉ giao hàng (tự thao tác trên web hoặc liên hệ CSKH).
- **Main Flow (Phân nhánh theo trạng thái **Shipment**):**
  - **Trường hợp 1 — Chưa tạo **Shipment** (`shipment_status == NOT_CREATED`):**
    1. **Customer** (hoặc `CS_STAFF`/`ORDER_STAFF`) chọn địa chỉ mới trên trang chi tiết **Order**.
    2. Hệ thống tính lại phí vận chuyển cho địa chỉ mới.
    3. **Nếu không phát sinh tăng phí ship** (hoặc đơn đã thanh toán online và chênh lệch phí `<= 0`): hệ thống cập nhật trực tiếp địa chỉ snapshot trên **Order**, ghi Audit Log.
    4. **Nếu đơn online đã `PAID` và địa chỉ mới làm tăng phí ship:** Hệ thống không tự động sửa tổng tiền đã thu; với V1.0, áp dụng chính sách: (a) nếu cùng tỉnh/thành và chênh lệch nhỏ hoặc không đổi phí thì cho phép sửa trực tiếp; (b) nếu khác tỉnh làm tăng phí ship, hệ thống thông báo **Customer** hủy đơn hiện tại (hoàn tiền) và đặt đơn mới để đảm bảo toàn vẹn kế toán `[Proposal]`.
    5. **Nếu đơn COD và thay đổi phí ship:** Hệ thống hiển thị tổng tiền COD mới, yêu cầu **Customer** xác nhận lại trước khi lưu.
  - **Trường hợp 2 — Đã tạo **Shipment** nhưng chưa bàn giao shipper (`shipment_status == READY_TO_PICK`):**
    1. **Customer** không được tự sửa trực tiếp (nút "Đổi địa chỉ" trên web hiển thị hướng dẫn liên hệ CSKH).
    2. `CS_STAFF` / `ORDER_STAFF` kiểm tra thực tế kiện hàng vẫn còn tại **Warehouse**.
    3. `ORDER_STAFF` bấm "Hủy vận đơn & Cập nhật địa chỉ": hệ thống gọi `GhnSandboxAdapter.cancelShipment()` cho vận đơn cũ, cập nhật địa chỉ mới trên **Order** (áp dụng cùng quy tắc phí ship ở Trường hợp 1), sau đó gọi `createShipment()` tạo mã vận đơn GHN mới và thông báo cho **Customer**.
  - **Trường hợp 3 — Đã bàn giao shipper (`PICKED_UP`, `IN_TRANSIT`, `OUT_FOR_DELIVERY`):**
    1. Hệ thống **khóa hoàn toàn** thao tác đổi địa chỉ trên **Order** và **Shipment** để tránh sai lệch phí và vận hành với GHN.
    2. `CS_STAFF` tư vấn **Customer**: nếu địa chỉ mới ở rất gần (cùng quận/phường), khách có thể trao đổi trực tiếp với bưu tá GHN khi bưu tá gọi điện; nếu khác khu vực hoàn toàn, không thể chuyển hướng vận đơn — cần chờ chuyển hoàn hoặc khách nhận và đặt lại.
- **Postconditions:** Địa chỉ giao hàng luôn đồng nhất giữa **Order** nội bộ và vận đơn trên hệ thống GHN.

### UC-08-07: Hủy **Order** & Hủy **Shipment** (Trước & Sau khi tạo vận đơn)
- **ID:** `UC-08-07`
- **Actor:** `CUSTOMER`, `ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN`
- **Preconditions:** **Order** chưa ở trạng thái `DELIVERED`, `COMPLETED`, `CANCELLED`.
- **Trigger:** **Customer** bấm "Hủy đơn hàng" hoặc nhân viên thực hiện hủy theo yêu cầu.
- **Main Flow (Phân nhánh theo trạng thái **Shipment**):**
  - **Trường hợp 1 — Chưa tạo **Shipment** (`shipment_status == NOT_CREATED`, `order_status` là `PENDING_PAYMENT`, `PENDING_CONFIRMATION`, `CONFIRMED`):**
    1. **Customer** chọn lý do hủy và xác nhận.
    2. Hệ thống chuyển `order_status = CANCELLED`, giải phóng `Reserved Quantity` về `Available Quantity`, hoàn lại **Coupon** (nếu có).
    3. Nếu `payment_status == PAID` (đơn ZaloPay đã trả tiền): hệ thống tự động tạo yêu cầu hoàn tiền (`REFUND_PENDING`) cho `ADMIN` thực hiện ở `UC-07-06`.
  - **Trường hợp 2 — Đã tạo **Shipment** nhưng chưa bàn giao shipper (`READY_TO_PICK` / `PICKING`):**
    1. **Customer** không tự hủy tức thì (tránh trường hợp bưu tá vừa cầm kiện hàng ra khỏi kho), thay vào đó gửi yêu cầu hủy hoặc liên hệ `CS_STAFF` / `ORDER_STAFF`.
    2. `ORDER_STAFF` xác minh kiện hàng vẫn còn tại **Warehouse**, bấm "Hủy vận đơn & Hủy đơn".
    3. Hệ thống gọi `GhnSandboxAdapter.cancelShipment(tracking_code)`.
    4. Chỉ khi GHN trả về hủy thành công: hệ thống mới cập nhật `shipment_status = CANCELLED`, `order_status = CANCELLED`, giải phóng `Reserved Quantity`, và tạo `REFUND_PENDING` (nếu đã `PAID`).
  - **Trường hợp 3 — Đã bàn giao shipper (`PICKED_UP` trở đi):**
    1. Hệ thống **từ chối hủy đơn trực tiếp** (theo ADR-002: chỉ hủy trước khi bàn giao vận chuyển).
    2. Thông báo cho **Customer**: "Đơn hàng đã được bàn giao cho đơn vị vận chuyển nên không thể hủy trực tiếp." Nếu khách vẫn không nhận hàng, đơn sẽ đi qua quy trình giao thất bại → chuyển hoàn (`RETURNING → RETURNED`) và hoàn tiền (nếu đã trả online) sau khi kho nhận lại hàng.
- **Exception Flows:**
  - **EF-1 (GHN từ chối hủy ở Trường hợp 2 vì bưu tá vừa quét mã `picked`):** Hệ thống dừng thao tác hủy, đồng bộ lại trạng thái `PICKED_UP` và thông báo cho `ORDER_STAFF` rằng kiện hàng đã bàn giao, không thể hủy.
- **Postconditions:** Không xảy ra tình trạng đơn bị hủy trên web nhưng kiện hàng vẫn đang đi giao ngoài thực tế.

---

## 6. Business Rules (Module 8)

| Mã BR | Quy tắc nghiệp vụ | Phân loại |
|---|---|---|
| **BR-08-01** | **Tách biệt trạng thái vận chuyển:** `shipment_status` là trục trạng thái độc lập với `order_status` và `payment_status`. Một **Order** ở V1.0 có tối đa **1 Shipment đang hoạt động** (khác `CANCELLED`). | `[Confirmed]` |
| **BR-08-02** | **Thời điểm trừ tồn kho vật lý (`On-hand Quantity`):** Tồn kho chỉ giữ chỗ (`Reserved Quantity`) khi đặt hàng và xác nhận thanh toán; chỉ thực sự trừ `On-hand Quantity` và giải phóng `Reserved Quantity` khi **Shipment** đạt trạng thái `PICKED_UP` (đã bàn giao vật lý cho đơn vị vận chuyển). | `[Confirmed]` |
| **BR-08-03** | **Điều kiện tạo vận đơn:** Không cho phép tạo **Shipment** cho **Order** thanh toán trực tuyến nếu `payment_status != PAID`, hoặc cho **Order** đã `CANCELLED`. | `[Confirmed]` |
| **BR-08-04** | **Quy tắc 3 lần giao thất bại:** Mỗi **Shipment** được GHN giao tối đa **3 lần**. Sau lần thất bại thứ 3 (hoặc khách từ chối nhận), kiện hàng chuyển sang `RETURNING → RETURNED`. | `[Confirmed]` |
| **BR-08-05** | **Không tự động cộng kho khi nhận Webhook `RETURNED`:** Khi GHN báo `RETURNED`, hệ thống chỉ đánh dấu chờ kiểm nhận (`pending_warehouse_restock = true`). Bắt buộc `WAREHOUSE_MANAGER` kiểm tra thực tế và xác nhận (`UC-08-05`) thì mới cộng `restock_qty` vào `On-hand Quantity`, tránh cộng lại hàng bị rách/hư hỏng. | `[Proposal]` |
| **BR-08-06** | **Quy tắc hủy sau khi bàn giao:** Tuyệt đối không cho phép hủy **Order** khi `shipment_status` đã đạt `PICKED_UP`, `IN_TRANSIT` hoặc `OUT_FOR_DELIVERY` (ADR-002). | `[Confirmed]` |
| **BR-08-07** | **Quy tắc chống lùi trạng thái (Monotonic State Progression):** Webhook đến trễ/ngược thứ tự không bao giờ được phép đưa `shipment_status` từ trạng thái tiến cao hơn (ví dụ `DELIVERED`) quay ngược về trạng thái thấp hơn (ví dụ `OUT_FOR_DELIVERY`), nhưng vẫn lưu mốc sự kiện vào lịch sử tracking. | `[Confirmed]` |
| **BR-08-08** | **Chính sách kiểm hàng thời trang:** V1.0 mặc định gửi tham số `required_note = CHOXEMHANGKHONGTHU` (Cho xem hàng, không cho thử) sang GHN để giảm tỷ lệ hư hại quần áo/lệch size tại cửa giao. | `[Assumption]` |
| **BR-08-09** | **Lưu giữ địa chỉ lịch sử:** Khi đồng bộ danh mục địa chỉ GHN, không xóa cứng tỉnh/quận/phường ngừng hoạt động; chỉ cập nhật `is_active = false` để không làm gãy dữ liệu hiển thị các **Order** lịch sử. | `[Confirmed]` |
| **BR-08-10** | **Cảnh báo chênh lệch phí vận chuyển:** Nếu phí thực tế GHN thu khi tạo vận đơn (`actual_carrier_fee`) cao hơn phí đã thu của khách trên **Order** quá 30%, hệ thống ghi nhận cờ cảnh báo cho `ADMIN` kiểm tra lại cấu hình khối lượng **SKU** (không tự ý thu thêm tiền của khách sau khi đã chốt đơn). | `[Proposal]` |

---

## 7. Validation Rules (Module 8)

| Trường dữ liệu | Kiểu | Bắt buộc | Giới hạn / Định dạng | Thông báo lỗi chuẩn |
|---|---|:---:|---|---|
| `recipient_name` | String | Có | 2–100 ký tự, không chứa ký tự điều khiển | "Vui lòng nhập họ tên người nhận từ 2 đến 100 ký tự." |
| `recipient_phone` | String | Có | Số điện thoại Việt Nam hợp lệ (10 chữ số, bắt đầu bằng `03, 05, 07, 08, 09`) | "Số điện thoại người nhận không hợp lệ (gồm 10 chữ số Việt Nam)." |
| `province_id`, `district_id`, `ward_code` | Int / String | Có theo mode | `province_id` + `ward_code` bắt buộc ở mode 2 cấp (mặc định). `district_id` bắt buộc khi `GHN_ADDRESS_MODE=LEGACY_3_LEVEL`. Tất cả mã phải tồn tại, `is_active = true`, và khớp quan hệ cha–con. | "Địa chỉ Tỉnh/Phường (hoặc Quận/Huyện nếu mode legacy) không hợp lệ hoặc không khớp nhau." |
| `street_address` | String | Có | 5–255 ký tự | "Vui lòng nhập địa chỉ chi tiết (số nhà, tên đường) từ 5 đến 255 ký tự." |
| `weight_gram` | Integer | Có (Tạo vận đơn) | `>= 50` và `<= 30000` (tối đa 30kg cho gói chuẩn GHN) | "Khối lượng gói hàng phải từ 50g đến 30.000g." |
| `length_cm`, `width_cm`, `height_cm` | Integer | Có (Tạo vận đơn) | Mỗi chiều `>= 1` và `<= 150` cm | "Kích thước kiện hàng phải từ 1cm đến 150cm mỗi chiều." |
| `cod_amount` | BigInt | Có (Tạo vận đơn) | `0` (nếu đơn đã trả online) hoặc `=== order.grand_total` (nếu COD), tối đa theo trần GHN | "Số tiền thu hộ COD không khớp với đơn hàng." |
| `restock_qty`, `damaged_qty` | Integer | Có (Nhập hoàn) | `>= 0` và `restock_qty + damaged_qty === ordered_qty` | "Tổng số lượng nhập lại kho và hàng hư hỏng phải bằng đúng số lượng đã giao." |

---

## 8. Edge Cases & Cách xử lý (Module 8)

| Mã EC | Tình huống Edge Case | Cách xử lý chuẩn |
|---|---|---|
| **EC-08-01** | **GHN Sandbox gián đoạn / timeout khi Customer đang Checkout** | Kích hoạt `FR-08-04`: hệ thống tự động chuyển sang bảng phí dự phòng nội bộ để **Customer** vẫn hoàn tất đặt hàng mượt mà, không mất chuyển đổi doanh thu; gắn cờ `fee_source = FALLBACK` để `ORDER_STAFF` biết khi tạo vận đơn. |
| **EC-08-02** | **Customer đặt đơn COD thành công nhưng sau đó đổi địa chỉ sang tỉnh khác làm tăng phí ship** | Ở trạng thái `NOT_CREATED`, hệ thống tính lại phí ship mới, hiển thị rõ số tiền COD chênh lệch và yêu cầu **Customer** xác nhận lại. Nếu đơn đã `PAID` qua ZaloPay mà phát sinh tăng phí ship khác tỉnh, yêu cầu hủy đơn hoàn tiền và đặt đơn mới để không phải thu phụ phí lẻ thủ công. |
| **EC-08-03** | **ORDER_STAFF bấm hủy vận đơn trên hệ thống đúng lúc bưu tá GHN vừa quét mã `picked` ngoài kho** | API `cancelShipment()` trả lỗi từ GHN vì đơn đã lấy hàng. Hệ thống lập tức dừng hủy **Order**, gọi `getShipmentDetail()` cập nhật trạng thái thực tế `PICKED_UP` và cảnh báo nhân viên liên hệ bưu tá/GHN. |
| **EC-08-04** | **Webhook GHN gửi trùng lặp nhiều lần hoặc gửi ngược thứ tự (`delivered` đến trước `delivering`)** | Áp dụng kiểm tra Idempotency và quy tắc chống lùi trạng thái (`BR-08-07`): luôn lưu đủ log sự kiện nhưng không lùi `shipment_status`, không trừ kho 2 lần khi nhận 2 webhook `picked/PICKED_UP`, và không gửi trùng thông báo `delivered` (dedupe theo event key). |
| **EC-08-05** | **Đơn hàng COD bị giao thất bại 3 lần và hoàn về kho nhưng 1 áo bị rách bao bì/bẩn do vận chuyển** | `WAREHOUSE_MANAGER` thực hiện `UC-08-05`: nhập `restock_qty = 0`, `damaged_qty = 1` kèm ảnh chụp. Hệ thống không cộng lại áo hỏng vào tồn bán được, ghi nhận phiếu hao hụt để khiếu nại đền bù với GHN. |
| **EC-08-06** | **Kiện hàng bị GHN báo `lost` (thất lạc) hoặc `damage` (hư hỏng toàn bộ) trên đường vận chuyển** | Hệ thống gắn cờ `CARRIER_INCIDENT`, cảnh báo Critical cho `ADMIN`/`CS_STAFF`. Không tự động chuyển `DELIVERED` hay `RETURNED`; `ADMIN` xử lý hoàn tiền 100% cho **Customer** (nếu đã trả online) hoặc hủy đơn (nếu COD) và làm việc bồi thường với GHN. |
| **EC-08-07** | **Khách mua số lượng lớn (tổng khối lượng > 30kg vượt trần gói tiêu chuẩn GHN)** | Tại bước Checkout, hệ thống kiểm tra tổng khối lượng; nếu vượt `30.000g`, hiển thị thông báo "Đơn hàng vượt khối lượng tiêu chuẩn giao nhanh (30kg), vui lòng tách thành nhiều đơn hàng nhỏ hơn hoặc liên hệ CSKH." |

---

## 9. Acceptance Criteria — Given / When / Then (Module 8)

- **AC-08-01 (Tính phí vận chuyển động & Fallback):**
  - **Given** **Customer** chọn địa chỉ nhận hàng tại Quận 1, TP.HCM với giỏ hàng có tổng khối lượng 600g.
  - **When** hệ thống gọi `GhnSandboxAdapter.calculateFee()`.
  - **Then** hệ thống hiển thị phí vận chuyển chính xác từ GHN và ngày giao dự kiến; nếu GHN API timeout > 5 giây, hệ thống tự động hiển thị phí từ bảng phí dự phòng nội bộ mà không chặn nút đặt hàng.
- **AC-08-02 (Tạo vận đơn & Chống trùng lặp):**
  - **Given** một **Order** thanh toán ZaloPay đã ở trạng thái `CONFIRMED` và `payment_status = PAID`.
  - **When** `ORDER_STAFF` bấm "Tạo vận đơn GHN" 2 lần liên tiếp trong 1 giây.
  - **Then** hệ thống chỉ tạo đúng 1 **Shipment** trên GHN với `shipment_status = READY_TO_PICK` và trả lỗi ngăn tạo trùng cho thao tác thứ hai.
- **AC-08-03 (Trừ kho vật lý đúng thời điểm `PICKED_UP`):**
  - **Given** một **Order** mua 2 **SKU** A (`On-hand = 10`, `Reserved = 2`, `Available = 8`) đã có **Shipment** ở trạng thái `READY_TO_PICK`.
  - **When** hệ thống nhận Webhook GHN với trạng thái `picked`.
  - **Then** `shipment_status` chuyển thành `PICKED_UP`, `order_status` vẫn `PACKING`, `On-hand Quantity` giảm xuống `8`, `Reserved Quantity` giảm xuống `0`, và `Available Quantity` giữ nguyên `8`.
- **AC-08-04 (Giao thất bại 3 lần → Chuyển hoàn → Nhập lại kho có kiểm định):**
  - **Given** một **Shipment** COD đã giao thất bại 3 lần, nhận Webhook GHN `returning` rồi `returned`.
  - **When** `WAREHOUSE_MANAGER` mở phiếu kiểm nhận hàng hoàn, nhập `restock_qty = 2`, `damaged_qty = 0` và xác nhận.
  - **Then** `order_status` là `CANCELLED`, `On-hand Quantity` của **SKU** tăng thêm `2` kèm bản ghi `inventory_transactions` loại `RETURN_RESTOCK`.
- **AC-08-05 (Chặn hủy đơn & đổi địa chỉ sau khi đã bàn giao shipper):**
  - **Given** một **Order** có `shipment_status = IN_TRANSIT`.
  - **When** **Customer** hoặc `ORDER_STAFF` cố gắng gọi thao tác hủy đơn hoặc đổi địa chỉ giao hàng.
  - **Then** hệ thống từ chối thao tác và hiển thị thông báo rõ ràng rằng đơn hàng đã bàn giao cho đơn vị vận chuyển.
