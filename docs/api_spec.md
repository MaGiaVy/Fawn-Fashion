# RESTful API Specification — Fashion E-commerce Platform (V1.0)

| Thuộc tính | Giá trị |
| :--- | :--- |
| **Tên dự án** | Fashion E-commerce Platform (Online Store — Gói 2 Professional) |
| **Phiên bản tài liệu** | `1.1.0` (Baseline V1.0 demo no-card — NestJS Modular Monolith) |
| **Base URL (Production)** | `https://api.<domain>/api/v1` *(Render Free web service / Docker local)* |
| **Base URL (Local Dev)** | `http://localhost:4000/api/v1` |
| **Thuật ngữ chuẩn** | Tuân thủ 100% [GLOSSARY.md](file:///d:/DoAnCaNhan/docs/GLOSSARY.md) |
| **Kiến trúc & Chính sách** | [ADR-0001](file:///d:/DoAnCaNhan/docs/adr/0001-online-store-scope-and-phased-ai.md), [ADR-0002](file:///d:/DoAnCaNhan/docs/adr/0002-core-domain-policies.md), [ADR-0003](file:///d:/DoAnCaNhan/docs/adr/0003-tech-stack-architecture-and-paas-deployment.md) |
| **Tài liệu nghiệp vụ gốc** | [spec.md](file:///d:/DoAnCaNhan/docs/spec.md) và 7 tài liệu SRS chi tiết trong `docs/srs/` |

> **Quy ước gắn nhãn xuyên suốt tài liệu:**
> - `[Confirmed]` — Chốt chính thức theo ADR, GLOSSARY và bộ SRS.
> - `[Assumption]` — Giả định thiết kế hợp lý cho V1.0 (giới hạn kích thước, TTL, cấu trúc response).
> - `[Proposal]` — Đề xuất tối ưu bảo mật, idempotency và trải nghiệm tích hợp Frontend/Mobile.

---

## PHẦN 1: CHUẨN THIẾT KẾ API CHUNG (GLOBAL API STANDARDS)

### 1.1 Base URL, Versioning & Content-Type `[Confirmed]`
- **URI Versioning:** Mọi endpoint nghiệp vụ đặt dưới tiền tố `/api/v1/...` (cấu hình `app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' })` trong NestJS). Riêng `GET /health` không gắn version để tương thích với Render Health Check.
- **Content-Type:** Mặc định `application/json; charset=utf-8` cho cả Request và Response.
- **Upload Media (Ảnh sản phẩm, đánh giá, trả hàng, avatar, chứng từ hoàn tiền):** Dùng mô hình **signed/direct upload** qua `StorageProvider` (V1.0: Cloudinary). Backend cấp chữ ký/params ngắn hạn sau khi kiểm tra MIME/size; client upload trực tiếp lên provider rồi gửi `public_id`/`secure_url`/metadata về API nghiệp vụ. Không stream file lớn qua NestJS. `[Confirmed]`
- **Tiền tệ & Thời gian:**
  - Mọi trường tiền tệ (`price`, `amount`, `shipping_fee`, `discount_amount`, `grand_total`) là số nguyên `integer` (đơn vị **VND**, không thập phân — `GBR-01`).
  - Mọi trường thời gian sử dụng chuẩn **ISO-8601 UTC** (`2026-12-18T08:30:00.000Z`). Khi lọc theo ngày nghiệp vụ (báo cáo, Coupon), quy đổi theo `Asia/Ho_Chi_Minh` (`UTC+7` — `GBR-02`).

### 1.2 Authentication & Session Headers `[Confirmed]`
| Cơ chế | Vị trí & Định dạng | Thời hạn / Cấu hình | Mục đích |
| :--- | :--- | :--- | :--- |
| **Access Token (JWT)** | Header `Authorization: Bearer <jwt>` | **15 phút**; payload chứa `sub` (`user_id`), `roles[]`, `sid` (`session_id`), `tv` (`token_version`) | Xác thực mọi API yêu cầu đăng nhập; kiểm tra trạng thái session/token_version trong DB để vô hiệu hóa khi khóa tài khoản / đổi mật khẩu (`BR-12-05`). |
| **Refresh Token** | Cookie `refresh_token=<opaque_token>` | `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth; Max-Age=604800` (7 ngày, hoặc 30 ngày nếu `remember_me=true`) | Xoay vòng phiên (**Refresh Token Rotation** + **Reuse Detection** theo `family_id`, grace period 5s — `BR-01-07`). |
| **Anonymous Session** | Cookie `anonymous_session_id=<uuid-v4>` *(hoặc Header `X-Anonymous-Session-Id`)* | `HttpOnly; Secure; SameSite=Lax; Max-Age=1209600` (14 ngày trượt, theo `guest_cart_ttl_days`) | Định danh **Cart** ẩn danh trước khi đăng nhập và làm chân cắm nhẹ cho Phase 12 (Anonymous Purchase Intent — `BR-CART-08`). |
| **Correlation ID** | Header `X-Request-Id: <uuid>` *(tùy chọn từ Client; Server tự sinh nếu thiếu)* | Xuyên suốt 1 request | Truy vết log cấu trúc (Structured JSON Logging) và trả lại trong `request_id` của Response. |

### 1.3 Idempotency Header (`Idempotency-Key`) `[Confirmed]`
Theo `GBR-11`, các endpoint ghi có tác động tài chính hoặc tồn kho **BẮT BUỘC** gửi Header:
```http
Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000
```
- **Endpoint áp dụng bắt buộc:**
  1. `POST /api/v1/orders` (Tạo **Order** + giữ kho 15 phút + áp **Coupon**).
  2. `POST /api/v1/payments/init` và `POST /api/v1/orders/:orderCode/payments/retry` (Khởi tạo giao dịch ZaloPay).
  3. `POST /api/v1/admin/refunds` (Khởi tạo hoàn tiền).
- **Cơ chế xử lý phía Server (DB-first; optional in-process cache chỉ là tối ưu, không phải source of truth; TTL 24 giờ):**
  - Khóa lưu trữ trong DB theo bộ `(user_id, endpoint, idempotency_key)` kèm `request_body_hash` (SHA-256) (unique/index).
  - **Đang xử lý song song** (cùng key đến khi request đầu chưa xong): trả `409 Conflict` (`IDEMPOTENCY_IN_PROGRESS`).
  - **Đã xử lý xong & cùng payload:** trả lại nguyên trạng HTTP Status Code và Response Body cũ kèm header `Idempotent-Replayed: true`.
  - **Đã xử lý xong nhưng khác payload:** trả `422 Unprocessable Entity` (`IDEMPOTENCY_KEY_MISMATCH`).
  - **Thiếu header hoặc không đúng định dạng UUIDv4:** trả `400 Bad Request` (`IDEMPOTENCY_KEY_REQUIRED`).

### 1.4 Chuẩn hóa Response Envelope & Error Envelope `[Confirmed]`

#### A. Success Response (Đơn lẻ)
```json
{
  "success": true,
  "data": {
    "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "order_code": "ORD-20261218-000142"
  },
  "request_id": "req_01JFC9A8K2M3N4P5Q6R7S8T9",
  "timestamp": "2026-12-18T08:30:00.123Z"
}
```

#### B. Success Response (Danh sách có Pagination)
```json
{
  "success": true,
  "data": [
    { "id": "...", "name": "Áo thun Basic Cotton" }
  ],
  "meta": {
    "page": 1,
    "limit": 24,
    "total_items": 138,
    "total_pages": 6,
    "has_next": true,
    "has_prev": false
  },
  "request_id": "req_01JFC9A8K2M3N4P5Q6R7S8T9",
  "timestamp": "2026-12-18T08:30:00.123Z"
}
```

#### C. Error Response Envelope
```json
{
  "success": false,
  "error": {
    "code": "INVENTORY_INSUFFICIENT_STOCK",
    "message": "Một số sản phẩm trong giỏ hàng không đủ tồn kho khả dụng.",
    "details": [
      {
        "field": "items[0].quantity",
        "sku_id": "c7a1f2e0-1234-4567-89ab-cdef01234567",
        "sku": "ATB01-DEN-M",
        "requested_qty": 3,
        "available_qty": 1,
        "reason": "Kho chỉ còn 1 sản phẩm."
      }
    ]
  },
  "request_id": "req_01JFC9A8K2M3N4P5Q6R7S8T9",
  "timestamp": "2026-12-18T08:30:00.456Z"
}
```
> **Ngoại lệ cho External Webhooks:** Endpoint `POST /api/v1/webhooks/zalopay` trả về định dạng JSON riêng theo hợp đồng của ZaloPay (`{ "return_code": 1, "return_message": "success" }`) để cổng thanh toán nhận diện đúng trạng thái ACK/Retry.

### 1.5 Danh mục chuẩn Mã lỗi HTTP & Business Error Codes `[Confirmed]`

| Nhóm | Business Error Code | HTTP Status | Mô tả nghiệp vụ chuẩn |
| :--- | :--- | :---: | :--- |
| **Chung / Validation** | `VALIDATION_ERROR` | `400` | Dữ liệu đầu vào sai định dạng / thiếu trường bắt buộc (chi tiết trong `details[]`). |
| | `RESOURCE_NOT_FOUND` | `404` | Không tìm thấy tài nguyên hoặc tài nguyên không thuộc quyền sở hữu (chống IDOR). |
| | `IDEMPOTENCY_KEY_REQUIRED` | `400` | Thiếu header `Idempotency-Key` hợp lệ (UUIDv4). |
| | `IDEMPOTENCY_IN_PROGRESS` | `409` | Request cùng `Idempotency-Key` đang được xử lý. |
| | `IDEMPOTENCY_KEY_MISMATCH` | `422` | Tái sử dụng `Idempotency-Key` với nội dung payload khác. |
| | `RATE_LIMITED` | `429` | Vượt quá giới hạn tần suất request; đọc `Retry-After`. |
| | `INTERNAL_SERVER_ERROR` | `500` | Lỗi hệ thống không mong muốn (không lộ stack trace ra client). |
| **Auth & RBAC** | `AUTH_INVALID_CREDENTIALS` | `401` | Sai Email hoặc Mật khẩu (thông báo chung chống Account Enumeration). |
| | `AUTH_TOKEN_EXPIRED` | `401` | Access Token đã hết hạn; Client gọi `POST /auth/refresh`. |
| | `AUTH_TOKEN_INVALID` | `401` | Token sai chữ ký, đã bị thu hồi hoặc `token_version` không khớp. |
| | `AUTH_REFRESH_REUSE_DETECTED` | `401` | Phát hiện dùng lại Refresh Token cũ → đã thu hồi toàn bộ `family_id`. |
| | `AUTH_EMAIL_NOT_VERIFIED` | `403` | Tài khoản đang ở `PENDING_VERIFICATION`, chưa xác thực Email. |
| | `AUTH_ACCOUNT_LOCKED` | `403` | Tài khoản bị khóa bởi quản trị viên (`LOCKED`). |
| | `AUTH_BRUTE_FORCE_LOCKED` | `429` | Nhập sai mật khẩu 5 lần liên tiếp → khóa tạm 15 phút. |
| | `AUTH_EMAIL_ALREADY_EXISTS` | `409` | Email đã tồn tại trong hệ thống. |
| | `AUTH_OAUTH_STAFF_LINK_DENIED` | `403` | Cấm tự động liên kết Google OAuth vào tài khoản nhân viên (`BR-01-05`). |
| | `AUTH_FORBIDDEN` | `403` | Không có Role hoặc Permission Key phù hợp. |
| | `RBAC_PRIVILEGE_ESCALATION` | `403` | Cố gắng gán Role/Permission vượt quyền hoặc tác động tài khoản ngang/cao cấp hơn (`BR-12-02`). |
| **User & Address** | `ADDRESS_LIMIT_EXCEEDED` | `400` | Đã đạt giới hạn tối đa 10 địa chỉ giao hàng (`BR-01-09`). |
| | `ADDRESS_INVALID_LOCATION` | `400` | Bộ ba `(province_id, district_id, ward_code)` không khớp Master Data GHN. |
| | `WISHLIST_LIMIT_EXCEEDED` | `400` | Đã đạt giới hạn tối đa 200 **Product** trong Wishlist (`BR-01-11`). |
| **Catalog & Category** | `PRODUCT_PUBLISH_PRECONDITION_FAILED` | `400` | Chưa đủ điều kiện chuyển `ACTIVE` (thiếu ảnh chính, thiếu Variant active, Category ẩn hoặc giá ≤ 0). |
| | `SKU_IMMUTABLE_HAS_HISTORY` | `409` | Không được sửa mã **SKU** hoặc xóa cứng Variant đã có lịch sử Order/Kho (`BR-PRD-04`). |
| | `SKU_ALREADY_EXISTS` | `409` | Trùng mã **SKU** hoặc trùng tổ hợp thuộc tính trong cùng Product. |
| | `CATEGORY_CYCLE_DETECTED` | `400` | Di chuyển Category tạo vòng lặp hoặc vượt độ sâu tối đa 3 cấp (`BR-CAT-01`, `BR-CAT-02`). |
| | `CATEGORY_HAS_DEPENDENCIES` | `409` | Không thể xóa Category đang chứa Category con hoặc Product (`BR-CAT-05`). |
| **Cart** | `CART_SKU_UNAVAILABLE` | `400` | Product bị ẩn/ngừng bán hoặc Variant `is_active = false`. |
| | `CART_LIMIT_EXCEEDED` | `400` | Vượt quá 50 dòng SKU/Cart hoặc 20 đơn vị/SKU (`BR-CART-05`). |
| | `CART_INVALID_VARIANT_SWITCH` | `400` | `target_sku_id` không thuộc cùng `product_id` (`BR-CART-07`). |
| | `CART_STALE` | `409` | Dữ liệu Cart đã thay đổi từ thiết bị khác; cần tải lại Cart. |
| **Inventory** | `INVENTORY_INSUFFICIENT_STOCK` | `409` | `Available Quantity < requested_qty` (chặn bán âm tuyệt đối). |
| | `INVENTORY_VERSION_CONFLICT` | `409` | Optimistic Locking thất bại (`expected_version` không khớp `inventory_items.version`). |
| | `INVENTORY_BELOW_RESERVED` | `400` | Điều chỉnh/Kiểm kê làm `on_hand_qty < reserved_qty` (vi phạm `BR-INV-01`). |
| **Coupon** | `COUPON_NOT_FOUND` | `404` | Mã **Coupon** không tồn tại. |
| | `COUPON_EXPIRED_OR_INACTIVE` | `400` | **Coupon** chưa tới giờ chạy, đã hết hạn, đang `PAUSED` hoặc `CANCELLED`. |
| | `COUPON_EXHAUSTED` | `409` | **Coupon** đã hết tổng lượt dùng (`used_count >= max_uses`) hoặc hết lượt của **Customer**. |
| | `COUPON_MIN_ORDER_NOT_MET` | `400` | Giá trị dòng hàng đủ điều kiện nhỏ hơn `min_order_amount`. |
| | `COUPON_SCOPE_NOT_APPLICABLE` | `400` | Không có SKU nào trong đơn thuộc Category/Product áp dụng của **Coupon**. |
| | `COUPON_STACKING_NOT_ALLOWED` | `400` | Áp dụng quá 1 mã giảm giá hàng hoặc quá 1 mã freeship (`FR-PROMO-09`). |
| **Order & Return** | `PRICE_CHANGED` | `409` | Tổng tiền tính từ Server khác `expected_total` của Client (`FR-ORD-02`); trả bảng giá mới trong `details`. |
| | `ORDER_INVALID_TRANSITION` | `409` | Chuyển trạng thái vi phạm State Machine 4 trục (`order_status` / `return_status`). |
| | `ORDER_CANCEL_NOT_ALLOWED` | `409` | Đơn đã bàn giao vận chuyển (`PICKED_UP` trở đi) nên không thể hủy (`GBR-09`). |
| | `ORDER_COD_LIMIT_EXCEEDED` | `400` | Đơn vượt ngưỡng COD tối đa (5.000.000đ), yêu cầu thanh toán ZaloPay (`BR-07-11`). |
| | `RETURN_WINDOW_EXPIRED` | `400` | Quá hạn 7 ngày (168 giờ) kể từ `delivered_at` (`GBR-09`). |
| | `RETURN_ALREADY_EXISTS` | `409` | **Order** đã có **Return Request** trước đó. |
| **Payment & Shipping** | `PAYMENT_SIGNATURE_INVALID` | `401` | Sai chữ ký HMAC-SHA256 trên Webhook ZaloPay (`NFR-SEC-05`). |
| | `PAYMENT_RETRY_NOT_ALLOWED` | `409` | Hết hạn 15 phút (hoặc còn < 60s), vượt 3 lần thử, hoặc đơn đã `PAID` (`BR-07-07`). |
| | `REFUND_AMOUNT_EXCEEDED` | `400` | Số tiền hoàn vượt quá `payment.amount - total_refunded_amount` (`BR-07-09`). |
| | `SHIPMENT_ALREADY_EXISTS` | `409` | **Order** đã có **Shipment** đang hoạt động (`BR-08-01`). |
| | `SHIPMENT_ALREADY_PICKED_UP` | `409` | GHN xác nhận bưu tá đã lấy hàng, không thể hủy vận đơn / đổi địa chỉ (`EC-08-03`). |
| | `SHIPPING_WEIGHT_EXCEEDED` | `400` | Tổng khối lượng đơn > 30.000g (vượt trần gói tiêu chuẩn GHN — `EC-08-07`). |
| **Review** | `REVIEW_NOT_VERIFIED_BUYER` | `403` | Khách chưa mua SKU này hoặc **Order** chưa ở `DELIVERED`/`COMPLETED` (`BR-11-01`). |
| | `REVIEW_WINDOW_EXPIRED` | `400` | Quá hạn 30 ngày kể từ `delivered_at` (`BR-11-03`). |
| | `REVIEW_ALREADY_EXISTS` | `409` | Đã đánh giá cặp `(order_id, sku_id)` này rồi (`BR-11-02`). |
| | `REVIEW_EDIT_NOT_ALLOWED` | `403` | Đã sửa 1 lần (`edit_count >= 1`), quá 24 giờ, hoặc đánh giá đang bị `HIDDEN` (`BR-11-05`). |

### 1.6 Quy ước Pagination, Sorting, Filtering & Rate Limiting `[Confirmed]`
- **Pagination:** Offset-based chuẩn (`?page=1&limit=20`).
  - Storefront Catalog/Search: `limit` mặc định `24`, tối đa `60`.
  - Admin Lists & Audit Logs: `limit` mặc định `20`, tối đa `100`.
  - Mọi câu lệnh `ORDER BY` bắt buộc có khóa phụ ổn định `id DESC` để chống trùng/nhảy dòng (`BR-SRC-08`).
- **Sorting:** Dùng query param `sort` theo enum tường minh (ví dụ `newest`, `best_selling`, `price_asc`, `price_desc`, `created_at:desc`). Không truyền trực tiếp tên cột SQL từ client để chống SQLi.
- **Filtering:** Giá trị đa lựa chọn phân cách bằng dấu phẩy (CSV), ví dụ `?color=den,trang&size=m,l`. Logic **OR** trong cùng nhóm, **AND** giữa các nhóm (`BR-SRC-04`).
- **Rate Limiting Headers (DB/in-process sliding window or token bucket — `NFR-SEC-04`):**
  ```http
  X-RateLimit-Limit: 100
  X-RateLimit-Remaining: 87
  X-RateLimit-Reset: 1766047200
  Retry-After: 60
  ```
  | Nhóm Endpoint | Chính sách Rate Limit | Khóa đếm |
  | :--- | :--- | :--- |
  | `POST /auth/login` | 5 lần thất bại / 15 phút | `IP + email` |
  | `POST /auth/forgot-password`, `/resend-verification` | 3 lần / 15 phút (cooldown 60s cho resend) | `IP + email` |
  | `POST /orders`, `POST /payments/init`, `POST /orders/:code/payments/retry` | 10 req / phút (Retry: 1 req / 30s / order) | `user_id` (`order_id`) |
  | Public Storefront APIs (`/products`, `/search`, `/categories`) | 100 req / phút | `IP` |
  | Admin APIs (`/admin/*`) | 200 req / phút | `user_id` |
  | Webhooks (`/webhooks/zalopay`, `/webhooks/ghn`) | Không chặn theo IP chặt; xác thực chữ ký HMAC / Token | Signature + `ShopID` |

### 1.7 Nguyên tắc Bảo mật Nghiệp vụ API `[Confirmed]`
1. **Zero-Trust Client Pricing (`GBR-04`):** Không nhận `unit_price`, `subtotal`, `discount_amount`, `shipping_fee`, `grand_total` làm nguồn tin cậy từ Client. `POST /orders` chỉ nhận `expected_total` để đối chiếu; nếu lệch giá Server → trả `409 PRICE_CHANGED`.
2. **Chống IDOR (`NFR-SEC-03`):** Mọi API tài nguyên cá nhân (`/addresses/:id`, `/orders/:code`, `/returns/:id`, `/reviews/:id`, `/notifications/:id`) bắt buộc lọc `WHERE user_id = currentUser.id`. Nếu không thuộc sở hữu → trả `404 RESOURCE_NOT_FOUND` (tránh lộ sự tồn tại của ID người khác).
3. **Phân tách tuyệt đối Admin API (`BR-12-01`):** Mọi route `/api/v1/admin/*` áp dụng `JwtAuthGuard` + `ActiveUserGuard` + `PermissionsGuard` (`@RequirePermissions(...)`). Tài khoản `CUSTOMER` nhận ngay `403 AUTH_FORBIDDEN`.
4. **Sanitization & Upload Security (`NFR-SEC-07`):** Sanitize HTML đầu vào cho mô tả sản phẩm/CMS; strip hoàn toàn thẻ HTML cho Review/Note; kiểm tra magic bytes + giới hạn ≤ 5MB (`JPG`/`PNG`/`WEBP`) khi cấp Presigned URL.

---

## PHẦN 2: ĐẶC TẢ CHI TIẾT ENDPOINTS THEO 13 MODULE

---

### Module 1: Authentication API (`/api/v1/auth/*`)

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | Đăng ký tài khoản `CUSTOMER` mới & gửi email xác thực (24h) | Public | `GUEST` | `full_name` (2–100), `email` hợp lệ, `password` (≥10 ký tự, không trùng email, không thuộc danh sách mật khẩu phổ biến), `accept_terms: true` | `400 VALIDATION_ERROR`, `409 AUTH_EMAIL_ALREADY_EXISTS` |
| `POST` | `/api/v1/auth/verify-email` | Xác thực Email bằng token 256-bit (chuyển `ACTIVE`) | Public | `GUEST` | `token` (bắt buộc, chuỗi hex) | `400 VALIDATION_ERROR` (token hết hạn/đã dùng) |
| `POST` | `/api/v1/auth/resend-verification` | Gửi lại email xác thực (cooldown 60s, tối đa 5 lần/24h) | Public | `GUEST` | `email` hợp lệ | `429 RATE_LIMITED` |
| `POST` | `/api/v1/auth/login` | Đăng nhập Email/Password + cấp Access Token + Set-Cookie Refresh Token + tự động Merge Cart ẩn danh | Public | `GUEST` | `email`, `password`, `remember_me` (boolean, optional) | `401 AUTH_INVALID_CREDENTIALS`, `403 AUTH_EMAIL_NOT_VERIFIED`, `403 AUTH_ACCOUNT_LOCKED`, `429 AUTH_BRUTE_FORCE_LOCKED` |
| `GET` | `/api/v1/auth/google` | Khởi tạo luồng Google OAuth2 (sinh `state` + PKCE `code_challenge`, lưu tạm server-side 5 phút) | Public | `GUEST` | Query `return_url` (bắt buộc tương đối bắt đầu bằng `/`, không `//` — `BR-01-12`) | `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/auth/google/callback` | Đổi `code` + `state` từ Google, liên kết/tạo `CUSTOMER`, cấp phiên & Merge Cart | Public | `GUEST` | `code`, `state` (bắt buộc) | `400 VALIDATION_ERROR`, `403 AUTH_OAUTH_STAFF_LINK_DENIED`, `403 AUTH_ACCOUNT_LOCKED` |
| `POST` | `/api/v1/auth/refresh` | Xoay vòng Refresh Token (đọc từ `HttpOnly` Cookie) + cấp Access Token mới | Cookie | Authenticated Session | Cookie `refresh_token` hợp lệ | `401 AUTH_TOKEN_INVALID`, `401 AUTH_REFRESH_REUSE_DETECTED`, `403 AUTH_ACCOUNT_LOCKED` |
| `POST` | `/api/v1/auth/logout` | Đăng xuất thiết bị hiện tại (thu hồi `session_id` + xóa Cookie) | Bearer | Any Authenticated | — | `401 AUTH_TOKEN_INVALID` |
| `POST` | `/api/v1/auth/logout-all` | Đăng xuất tất cả thiết bị (thu hồi toàn bộ phiên + tăng `token_version`) | Bearer | Any Authenticated | — | `401 AUTH_TOKEN_INVALID` |
| `POST` | `/api/v1/auth/forgot-password` | Gửi email đặt lại mật khẩu (token 15 phút); luôn trả `200` chống dò email | Public | `GUEST` | `email` hợp lệ | `429 RATE_LIMITED` |
| `POST` | `/api/v1/auth/reset-password` | Đặt lại mật khẩu bằng `token`, tăng `token_version` & thu hồi mọi phiên cũ | Public | `GUEST` | `token`, `new_password` (đủ độ mạnh), `confirm_password` khớp | `400 VALIDATION_ERROR`, `403 AUTH_ACCOUNT_LOCKED` |
| `POST` | `/api/v1/auth/change-password` | Đổi mật khẩu (hoặc đặt mật khẩu lần đầu cho TK Google); thu hồi các phiên khác | Bearer | Any Authenticated (`Own`) | `current_password` (bắt buộc nếu đã có `password_hash`), `new_password !== current_password` | `400 VALIDATION_ERROR`, `401 AUTH_INVALID_CREDENTIALS` |

#### Ví dụ JSON — `POST /api/v1/auth/login`
**Request:**
```json
{
  "email": "nguyen.van.a@example.com",
  "password": "Password123",
  "remember_me": true
}
```
**Response (`200 OK` + `Set-Cookie: refresh_token=...; HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`):**
```json
{
  "success": true,
  "data": {
    "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "expires_in": 900,
    "user": {
      "id": "u_01JFC8...",
      "email": "nguyen.van.a@example.com",
      "full_name": "Nguyễn Văn A",
      "roles": ["CUSTOMER"],
      "avatar_url": "https://cdn.example.com/avatars/u_01JFC8.webp"
    },
    "cart_merge_result": {
      "merged": true,
      "merged_items_count": 2,
      "warnings": [
        {
          "sku": "ATB01-DEN-M",
          "code": "QTY_CAPPED_TO_STOCK",
          "message": "Số lượng Áo thun Basic (Đen - M) đã được điều chỉnh về 3 theo tồn kho hiện tại."
        }
      ]
    }
  },
  "request_id": "req_01JFC9B1...",
  "timestamp": "2026-12-18T08:31:00.000Z"
}
```

---

### Module 2: User, Address & Wishlist API (`/api/v1/users/me`, `/api/v1/addresses/*`, `/api/v1/wishlists/*`)

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/users/me` | Xem hồ sơ cá nhân & danh sách Permission (nếu là nhân viên) | Bearer | Any Authenticated (`Own`) | — | `401 AUTH_TOKEN_EXPIRED` |
| `PATCH` | `/api/v1/users/me` | Cập nhật `full_name`, `phone`, `date_of_birth`, `gender`, `avatar_key` *(không cho đổi `email`)* | Bearer | Any Authenticated (`Own`) | `full_name` (2–100), `phone` (SĐT VN 10 số `03/05/07/08/09`), `gender` (`MALE`/`FEMALE`/`OTHER`) | `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/users/me/avatar/upload-signature` | Cấp signed upload params cho ảnh đại diện (Cloudinary qua `StorageProvider`) | Bearer | Any Authenticated (`Own`) | `content_type` (`image/jpeg`, `image/png`, `image/webp`), `file_size_bytes <= 5242880` | `400 VALIDATION_ERROR` |
| `GET` | `/api/v1/addresses` | Danh sách sổ địa chỉ của **Customer** (địa chỉ mặc định lên đầu) | Bearer | `CUSTOMER` (`customer.self.read`) | — | `401`, `403` |
| `POST` | `/api/v1/addresses` | Thêm địa chỉ mới (tối đa 10 địa chỉ; khớp mã GHN; tự đặt `is_default=true` nếu là địa chỉ đầu tiên) | Bearer | `CUSTOMER` (`customer.self.write`) | `recipient_name` (2–100), `recipient_phone` (10 số VN), `province_id`, `ward_code` (bắt buộc ở mode 2 cấp default); `district_id` chỉ khi legacy 3 cấp, `street_address` (5–255), `address_type` (`HOME`/`OFFICE`) | `400 ADDRESS_LIMIT_EXCEEDED`, `400 ADDRESS_INVALID_LOCATION` |
| `PATCH` | `/api/v1/addresses/:id` | Cập nhật địa chỉ (không ảnh hưởng snapshot **Order** cũ — `GBR-05`) | Bearer | `CUSTOMER` (`Own`) | Kiểm tra ownership + khớp mode GHN hiện hành (`province_id/ward_code` default; `district_id` khi legacy) | `404 RESOURCE_NOT_FOUND`, `400 ADDRESS_INVALID_LOCATION` |
| `PATCH` | `/api/v1/addresses/:id/default` | Đặt 1 địa chỉ làm mặc định (gỡ mặc định cũ trong 1 Transaction) | Bearer | `CUSTOMER` (`Own`) | Kiểm tra ownership | `404 RESOURCE_NOT_FOUND` |
| `DELETE` | `/api/v1/addresses/:id` | Xóa địa chỉ (nếu đang là mặc định thì tự gán mặc định cho địa chỉ gần nhất còn lại) | Bearer | `CUSTOMER` (`Own`) | Kiểm tra ownership | `404 RESOURCE_NOT_FOUND` |
| `GET` | `/api/v1/wishlists` | Xem danh sách **Product** yêu thích (phân trang, kèm giá thấp nhất & cờ còn/hết hàng) | Bearer | `CUSTOMER` (`Own`) | `page >= 1`, `limit <= 50` | `401` |
| `POST` | `/api/v1/wishlists` | Thêm **Product** vào Wishlist (idempotent; tối đa 200 Product) | Bearer | `CUSTOMER` (`Own`) | `product_id` (UUID, phải ở trạng thái `ACTIVE`) | `400 WISHLIST_LIMIT_EXCEEDED`, `404 RESOURCE_NOT_FOUND` |
| `DELETE` | `/api/v1/wishlists/:productId` | Bỏ **Product** khỏi Wishlist | Bearer | `CUSTOMER` (`Own`) | `productId` (UUID) | `404 RESOURCE_NOT_FOUND` |

#### Ví dụ JSON — `POST /api/v1/addresses`
**Request:**
```json
{
  "recipient_name": "Nguyễn Văn A",
  "recipient_phone": "0901234567",
  "province_id": 202,
  "ward_code": "20101",
  "street_address": "123 Lê Lợi, Phường Bến Nghé",
  "address_type": "OFFICE",
  "is_default": true
}
```
**Response (`201 Created`):**
```json
{
  "success": true,
  "data": {
    "id": "addr_01JFC9...",
    "recipient_name": "Nguyễn Văn A",
    "recipient_phone": "0901234567",
    "province_id": 202,
    "province_name": "TP. Hồ Chí Minh",
    "address_mode": "NEW_2_LEVEL",
    "ward_code": "20101",
    "ward_name": "Phường Bến Nghé",
    "street_address": "123 Lê Lợi, Phường Bến Nghé",
    "address_type": "OFFICE",
    "is_default": true
  },
  "request_id": "req_01JFC9C2...",
  "timestamp": "2026-12-18T08:32:00.000Z"
}
```

---

### Module 3: Product & Variant API (`/api/v1/products/*`, `/api/v1/admin/products/*`)

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/products` | Danh sách **Product** `ACTIVE` trên Storefront (kết hợp lọc/tìm kiếm/sắp xếp — xem chi tiết ở Module 5) | Public | `GUEST`, `CUSTOMER` | `page`, `limit <= 60`, `min_price <= max_price`, `sort` | `400 VALIDATION_ERROR` |
| `GET` | `/api/v1/products/:slug` | Chi tiết **Product** (PDP): thông tin chung, ảnh theo màu, danh sách **Variant/SKU** kèm `effective_price` & `available_qty` thực tế, Size Guide, `avg_rating`, breadcrumb | Public | `GUEST`, `CUSTOMER` | Chỉ trả về Product `ACTIVE` thuộc Category đang hiển thị | `404 RESOURCE_NOT_FOUND` |
| `GET` | `/api/v1/brands` | Danh sách Thương hiệu đang `is_active = true` | Public | Public | — | — |
| `GET` | `/api/v1/admin/products` | Danh sách **Product** quản trị (lọc theo `status`, `category_id`, `sku`, `stock_status`) | Bearer | `catalog.read` (`SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`) | `page`, `limit <= 100` | `403 AUTH_FORBIDDEN` |
| `GET` | `/api/v1/admin/products/:id` | Chi tiết **Product** quản trị (gồm cả `DRAFT`/`HIDDEN`/`ARCHIVED` và toàn bộ Variant) | Bearer | `catalog.read` | `id` (UUID) | `404 RESOURCE_NOT_FOUND` |
| `POST` | `/api/v1/admin/products` | Tạo mới **Product** + ma trận **Variant/SKU** (hoặc 1 Variant mặc định) + tự khởi tạo tồn kho `0/0` tại Warehouse mặc định | Bearer | `catalog.manage` (`SUPER_ADMIN`, `ADMIN`) | `name` (3–200), `style_code` (`[A-Z0-9-_]`, unique), `base_price` (`1000..100000000`), `variants[]` (≥1 Variant, `sku` unique toàn cục, `weight_grams` `10..30000`) | `400 VALIDATION_ERROR`, `409 SKU_ALREADY_EXISTS` |
| `PATCH` | `/api/v1/admin/products/:id` | Cập nhật thông tin **Product** (không ảnh hưởng Order snapshot cũ; ghi Audit Log; invalidate cache nếu có) | Bearer | `catalog.manage` | `compare_at_price >= base_price` (nếu có) | `400 VALIDATION_ERROR`, `404 RESOURCE_NOT_FOUND` |
| `PATCH` | `/api/v1/admin/products/:id/status` | Chuyển trạng thái **Product** theo State Machine (`DRAFT`/`ACTIVE`/`HIDDEN`/`ARCHIVED`) | Bearer | `catalog.manage` | Kiểm tra điều kiện tiên quyết khi sang `ACTIVE` (`BR-PRD-07`); cấm `ARCHIVED → ACTIVE` trực tiếp | `400 PRODUCT_PUBLISH_PRECONDITION_FAILED`, `409 ORDER_INVALID_TRANSITION` |
| `DELETE` | `/api/v1/admin/products/:id` | Xóa cứng **Product** *(chỉ khi chưa từng phát sinh Order hoặc giao dịch kho)* | Bearer | `catalog.hard_delete` (`SUPER_ADMIN` only) | Kiểm tra không có `order_items` / `inventory_transactions` | `409 SKU_IMMUTABLE_HAS_HISTORY` |
| `POST` | `/api/v1/admin/products/:id/variants` | Thêm **Variant/SKU** mới cho Product (tự khởi tạo tồn kho `0/0`) | Bearer | `catalog.manage` | Tổ hợp `attribute_value_ids[]` chưa tồn tại; `sku` unique | `409 SKU_ALREADY_EXISTS` |
| `PATCH` | `/api/v1/admin/products/:id/variants/:variantId` | Sửa `price_override`, `compare_at_price_override`, `weight_grams`, `is_active` *(cấm sửa `sku` nếu đã có lịch sử kho/Order)* | Bearer | `catalog.manage` | Không cho sửa tồn kho trực tiếp từ đây (`BR-INV-06`) | `409 SKU_IMMUTABLE_HAS_HISTORY`, `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/admin/products/:id/media/upload-signature` | Cấp signed upload params cho Cloudinary (`StorageProvider`) | Bearer | `catalog.manage` | Ảnh: `JPG`/`PNG`/`WEBP` ≤ 5MB, tối đa 15 ảnh/Product | `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/admin/products/:id/media` | Gắn metadata ảnh đã upload (`public_id/object_key`, `secure_url`, `color_attribute_value_id`, `is_primary`, `sort_order`, `width`, `height`, `mime_type`, `file_size_bytes`) — sẵn sàng Phase 12 Visual Search (`FR-PRD-14`) | Bearer | `catalog.manage` | `is_embedding_indexed` tự gán `false` | `400 VALIDATION_ERROR` |
| `DELETE` | `/api/v1/admin/products/:id/media/:mediaId` | Xóa ảnh sản phẩm (nếu xóa `is_primary` thì tự gán ảnh `sort_order` nhỏ nhất còn lại) | Bearer | `catalog.manage` | — | `404 RESOURCE_NOT_FOUND` |
| `GET/POST/PATCH` | `/api/v1/admin/brands` & `/api/v1/admin/size-guides` | CRUD Thương hiệu (`Brand`) và Bảng hướng dẫn chọn size (`Size Guide`) | Bearer | `catalog.manage` | `name` unique | `409 VALIDATION_ERROR` |

#### Ví dụ JSON — `POST /api/v1/admin/products`
**Request:**
```json
{
  "name": "Áo thun Basic Cotton 240gsm",
  "style_code": "ATB01",
  "slug": "ao-thun-basic-cotton-240gsm",
  "category_id": "cat_ao_thun_nam",
  "brand_id": "brand_local_01",
  "description": "Chất liệu 100% Cotton 2 chiều dày dặn, thoáng mát.",
  "material": "100% Cotton 240gsm",
  "fit_style": "Regular Fit",
  "care_instructions": "Giặt máy nước lạnh, không dùng thuốc tẩy.",
  "size_guide_id": "sg_ao_thun_unisex",
  "base_price": 290000,
  "base_compare_at_price": 350000,
  "status": "DRAFT",
  "variants": [
    {
      "sku": "ATB01-DEN-M",
      "attribute_value_ids": ["attrval_color_den", "attrval_size_m"],
      "price_override": null,
      "weight_grams": 280,
      "is_default": true,
      "is_active": true
    },
    {
      "sku": "ATB01-DEN-XXL",
      "attribute_value_ids": ["attrval_color_den", "attrval_size_xxl"],
      "price_override": 320000,
      "weight_grams": 320,
      "is_default": false,
      "is_active": true
    }
  ]
}
```
**Response (`201 Created`):**
```json
{
  "success": true,
  "data": {
    "id": "prod_01JFC9...",
    "style_code": "ATB01",
    "slug": "ao-thun-basic-cotton-240gsm",
    "status": "DRAFT",
    "variants": [
      {
        "id": "var_01...",
        "sku": "ATB01-DEN-M",
        "effective_price": 290000,
        "inventory": { "on_hand_qty": 0, "reserved_qty": 0, "available_qty": 0 }
      },
      {
        "id": "var_02...",
        "sku": "ATB01-DEN-XXL",
        "effective_price": 320000,
        "inventory": { "on_hand_qty": 0, "reserved_qty": 0, "available_qty": 0 }
      }
    ]
  },
  "request_id": "req_01JFC9D3...",
  "timestamp": "2026-12-18T08:35:00.000Z"
}
```

---

### Module 4: Category & Attribute API (`/api/v1/categories/*`, `/api/v1/admin/categories/*`, `/api/v1/admin/attributes/*`)

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/categories` | Lấy cây **Category** đang hiển thị (`is_active = true` toàn bộ chuỗi tổ tiên, có thể cache in-process/HTTP) | Public | Public | — | — |
| `GET` | `/api/v1/categories/:slug` | Chi tiết **Category** + Breadcrumb + danh sách Category con trực tiếp | Public | Public | Trả `404` nếu Category hoặc cha đang ẩn | `404 RESOURCE_NOT_FOUND` |
| `GET` | `/api/v1/attributes` | Danh sách Thuộc tính động có `is_filterable = true` (Màu sắc kèm HEX, Kích thước theo `sort_order`) | Public | Public | — | — |
| `GET` | `/api/v1/admin/categories` | Toàn bộ cây **Category** (gồm cả ẩn) kèm `direct_product_count` & `total_product_count` | Bearer | `catalog.read` | — | `403 AUTH_FORBIDDEN` |
| `POST` | `/api/v1/admin/categories` | Tạo **Category** mới (kiểm tra `depth <= 3`, tự sinh materialized `path`) | Bearer | `catalog.manage` (`SUPER_ADMIN`, `ADMIN`) | `name` (2–100, unique cùng cấp), `slug` (`[a-z0-9-]`, unique toàn cục), `sort_order` (`0..9999`) | `400 CATEGORY_CYCLE_DETECTED`, `409 VALIDATION_ERROR` |
| `PATCH` | `/api/v1/admin/categories/:id` | Sửa / di chuyển cha / ẩn hiện **Category** (cập nhật đồng bộ `path` nhánh con + xóa cache menu) | Bearer | `catalog.manage` | Chống vòng lặp & `depth <= 3` (`BR-CAT-01`, `BR-CAT-02`) | `400 CATEGORY_CYCLE_DETECTED` |
| `PATCH` | `/api/v1/admin/categories/reorder` | Cập nhật hàng loạt `sort_order` cho các Category cùng cấp | Bearer | `catalog.manage` | `items: [{ id, sort_order }]` | `400 VALIDATION_ERROR` |
| `DELETE` | `/api/v1/admin/categories/:id` | Xóa **Category** an toàn *(chỉ cho phép khi `child_count == 0` VÀ `product_count == 0`)* | Bearer | `catalog.manage` | Kiểm tra ràng buộc (`BR-CAT-05`) | `409 CATEGORY_HAS_DEPENDENCIES` |
| `GET/POST/PATCH` | `/api/v1/admin/attributes` | Quản lý nhóm thuộc tính động (`color`, `size`...) | Bearer | `catalog.manage` | `code` unique, `display_type` (`COLOR_SWATCH`/`TEXT_PILL`) | `409 VALIDATION_ERROR` |
| `POST/PATCH` | `/api/v1/admin/attributes/:id/values` | Thêm / sửa / vô hiệu hóa giá trị thuộc tính (ví dụ thêm màu mới kèm `hex_color: ^#[0-9A-Fa-f]{6}$`) | Bearer | `catalog.manage` | Không cho xóa cứng nếu đã gắn vào Variant (`is_active = false`) | `400 VALIDATION_ERROR` |

---

### Module 5: Search & Filter API (`/api/v1/search/*`, `/api/v1/products?...`)

> **Kiến trúc (`ADR-0003`):** Dùng **PostgreSQL Full-Text Search + `unaccent` + `pg_trgm`** trên cột `search_text` / `search_vector` (GIN index), không dùng Elasticsearch ở V1.0.

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/search/suggest` | Gợi ý nhanh khi gõ (Autocomplete): tối đa 6 **Product** + 3 **Category** khớp | Public | Public | `q` (2–100 ký tự, trim) | `400 VALIDATION_ERROR` |
| `GET` | `/api/v1/search` *(alias của `GET /api/v1/products` có `q`)* | Tìm kiếm theo tên / `style_code` / mã **SKU** (tiếng Việt có dấu, không dấu, gõ sai nhẹ) + lọc đa tiêu chí + trả về Facets động | Public | Public | `q` (1–100), `category` (slug), `brand` (CSV ≤20), `color` (CSV ≤20), `size` (CSV ≤20), `material` (CSV ≤20), `min_price`, `max_price` (`min <= max`), `in_stock_only` (bool), `sort` (`relevance`/`newest`/`best_selling`/`price_asc`/`price_desc`), `page >= 1`, `limit` (`1..60`, mặc định 24) | `400 VALIDATION_ERROR` |

#### Ví dụ JSON — `GET /api/v1/products?q=ao+thun&category=thoi-trang-nam&color=den,trang&size=m&min_price=200000&max_price=500000&in_stock_only=true&sort=relevance&page=1&limit=24`
**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "prod_01JFC9...",
        "name": "Áo thun Basic Cotton 240gsm",
        "slug": "ao-thun-basic-cotton-240gsm",
        "style_code": "ATB01",
        "primary_image_url": "https://cdn.example.com/products/atb01-den-1.webp",
        "min_price": 290000,
        "max_price": 320000,
        "compare_at_price": 350000,
        "discount_percent": 17,
        "avg_rating": 4.8,
        "review_count": 42,
        "in_stock": true,
        "available_colors": [
          { "slug": "den", "name": "Đen", "hex": "#000000" },
          { "slug": "trang", "name": "Trắng", "hex": "#FFFFFF" }
        ]
      }
    ],
    "facets": {
      "price_range": { "min": 220000, "max": 480000 },
      "colors": [{ "slug": "den", "name": "Đen", "hex": "#000000", "count": 14 }],
      "sizes": [{ "slug": "m", "name": "M", "count": 14 }],
      "brands": [{ "slug": "local-basic", "name": "Local Basic", "count": 8 }]
    }
  },
  "meta": {
    "page": 1,
    "limit": 24,
    "total_items": 14,
    "total_pages": 1,
    "has_next": false,
    "has_prev": false
  },
  "request_id": "req_01JFC9E4...",
  "timestamp": "2026-12-18T08:36:00.000Z"
}
```
> **Quy tắc nghiệp vụ bắt buộc (`BR-SRC-05`):** Lọc đồng thời `color=den&size=m` phải khớp trên **cùng một Variant** `is_active = true` (và `available_qty > 0` nếu `in_stock_only=true`).

---

### Module 6: Cart API (`/api/v1/cart/*`)

> **Quy tắc cốt lõi (`BR-CART-01`, `GBR-04`):** Mọi thao tác **Cart** KHÔNG giữ tồn kho (`Reserved Quantity` không đổi) và KHÔNG tin giá từ Client; `GET /cart` luôn đối soát giá & `Available Quantity` thời gian thực từ PostgreSQL.

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/cart` | Xem **Cart** kèm đối soát thời gian thực (`AVAILABLE`, `OUT_OF_STOCK`, `INSUFFICIENT_STOCK`, `UNAVAILABLE`, cờ `price_changed`) & tạm tính | Optional Bearer / Anonymous Cookie | `GUEST`, `CUSTOMER` (`Own`) | Nếu chưa có auth & chưa có `anonymous_session_id` → trả Cart rỗng | — |
| `POST` | `/api/v1/cart/items` | Thêm **SKU** vào **Cart** (cộng dồn nếu đã có; sinh `anonymous_session_id` cookie nếu là `GUEST`) | Optional Bearer / Anonymous Cookie | `GUEST`, `CUSTOMER` (`Own`) | `sku_id` (UUID), `quantity` (`1..20`); kiểm tra `target_qty <= available_qty` và tổng dòng `<= 50` | `400 CART_SKU_UNAVAILABLE`, `400 CART_LIMIT_EXCEEDED`, `409 INVENTORY_INSUFFICIENT_STOCK` |
| `PATCH` | `/api/v1/cart/items/:itemId` | Cập nhật `quantity` (`0..20`, `0` = xóa) hoặc `is_selected` (Partial Checkout) | Optional Bearer / Anonymous Cookie | `GUEST`, `CUSTOMER` (`Own`) | Kiểm tra ownership Cart; `quantity <= available_qty` | `404 RESOURCE_NOT_FOUND`, `409 INVENTORY_INSUFFICIENT_STOCK` |
| `PATCH` | `/api/v1/cart/items/:itemId/variant` | Đổi Màu/Size (`target_sku_id`) trực tiếp trong **Cart** (tự gộp dòng nếu `target_sku_id` đã tồn tại) | Optional Bearer / Anonymous Cookie | `GUEST`, `CUSTOMER` (`Own`) | `target_sku_id` phải cùng `product_id`, `is_active = true`, `available_qty > 0` | `400 CART_INVALID_VARIANT_SWITCH`, `409 INVENTORY_INSUFFICIENT_STOCK` |
| `DELETE` | `/api/v1/cart/items/:itemId` | Xóa 1 dòng **SKU** khỏi **Cart** | Optional Bearer / Anonymous Cookie | `GUEST`, `CUSTOMER` (`Own`) | Kiểm tra ownership Cart | `404 RESOURCE_NOT_FOUND` |
| `DELETE` | `/api/v1/cart/items` | Xóa nhiều dòng (`?ids=id1,id2`) hoặc dọn sạch dòng lỗi (`?invalid_only=true`) | Optional Bearer / Anonymous Cookie | `GUEST`, `CUSTOMER` (`Own`) | — | `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/cart/merge` | Hợp nhất (Merge) Anonymous Cart vào Customer Cart *(được gọi tự động khi login hoặc chủ động từ Client sau OAuth)* | Bearer + Anonymous Cookie | `CUSTOMER` (`Own`) | Cộng dồn & cắt trần `min(available_qty, 20)`, giữ tối đa 50 dòng | `401 AUTH_TOKEN_EXPIRED` |
| `POST` | `/api/v1/cart/validate` | Kiểm tra toàn bộ dòng `is_selected = true` trước khi mở trang `/checkout` (trả lỗi/cảnh báo đổi giá, thiếu hàng) | Bearer | `CUSTOMER` (`Own`) | Phải có ≥1 dòng hợp lệ được chọn | `400 CART_SKU_UNAVAILABLE`, `409 INVENTORY_INSUFFICIENT_STOCK` |

#### Ví dụ JSON — `GET /api/v1/cart`
**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "cart_id": "cart_01JFC9...",
    "items": [
      {
        "id": "ci_01...",
        "product_id": "prod_01...",
        "product_name": "Áo thun Basic Cotton 240gsm",
        "product_slug": "ao-thun-basic-cotton-240gsm",
        "sku_id": "var_01...",
        "sku": "ATB01-DEN-M",
        "variant_label": "Đen / M",
        "thumbnail_url": "https://cdn.example.com/products/atb01-den-1.webp",
        "quantity": 2,
        "available_qty": 15,
        "unit_price_at_added": 250000,
        "current_price": 290000,
        "compare_at_price": 350000,
        "line_total": 580000,
        "is_selected": true,
        "line_status": "AVAILABLE",
        "price_changed": true,
        "price_change_note": "Giá đã thay đổi từ 250.000đ thành 290.000đ."
      }
    ],
    "summary": {
      "selected_items_count": 1,
      "selected_total_qty": 2,
      "subtotal": 580000,
      "has_blocking_issues": false,
      "has_price_changes": true
    }
  },
  "request_id": "req_01JFC9F5...",
  "timestamp": "2026-12-18T08:38:00.000Z"
}
```

---

### Module 7: Order & Return Request API (`/api/v1/orders/*`, `/api/v1/returns/*`, `/api/v1/admin/orders/*`, `/api/v1/admin/returns/*`)

> **Quy tắc cốt lõi (`GBR-04`, `GBR-05`, `GBR-06`, `GBR-07`, `ADR-0002`):**
> - **Bắt buộc đăng nhập (`CUSTOMER`)** — không có Guest Checkout.
> - **Bắt buộc `Idempotency-Key` header** cho `POST /api/v1/orders`.
> - **Zero-Trust Pricing:** Server đọc giá mới nhất từ DB, gọi `ShippingCarrierAdapter.calculateFee()` và `Coupon` engine; so khớp với `expected_total` (nếu lệch → `409 PRICE_CHANGED`).
> - **Atomic Stock Reserve:** Sắp xếp `sku_id ASC` chống deadlock, thực thi Atomic Conditional Update giữ hàng 15 phút (`ACTIVE` với ZaloPay; `CONFIRMED` với COD) trong cùng DB Transaction tạo **Order Snapshot** bất biến.
> - **4 trục trạng thái độc lập:** `order_status`, `payment_status`, `shipment_status`, `return_status`.

#### Bảng Endpoints — Customer
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `POST` | `/api/v1/orders` | Tạo **Order** mới (Checkout COD hoặc ZaloPay) + giữ kho 15 phút + áp Coupon nguyên tử + xóa dòng đã mua khỏi Cart | Bearer + `Idempotency-Key` | `CUSTOMER` (`Own`) | `address_id` (thuộc Customer), `payment_method` (`COD`/`ZALOPAY`), `items[]` (≥1, `sku_id`, `quantity`), `coupon_codes[]` (tối đa 2: 1 giảm hàng + 1 freeship), `expected_total` (int ≥ 0), `note` (≤500) | `400 IDEMPOTENCY_KEY_REQUIRED`, `400 ORDER_COD_LIMIT_EXCEEDED`, `409 PRICE_CHANGED`, `409 INVENTORY_INSUFFICIENT_STOCK`, `409 COUPON_EXHAUSTED`, `409 CART_STALE` |
| `GET` | `/api/v1/orders` | Lịch sử **Order** của bản thân (phân trang, lọc `order_status`, tìm theo `order_code`) | Bearer | `CUSTOMER` (`Own`) | Lọc cứng `user_id = currentUser.id` (chống IDOR) | `401` |
| `GET` | `/api/v1/orders/:orderCode` | Chi tiết **Order** gồm Snapshot dòng hàng, Snapshot địa chỉ, 4 trục trạng thái, timeline tracking & thông tin hoàn tiền | Bearer | `CUSTOMER` (`Own`) | Kiểm tra ownership | `404 RESOURCE_NOT_FOUND` |
| `POST` | `/api/v1/orders/:orderCode/cancel` | **Customer** tự hủy **Order** trước khi bàn giao vận chuyển (`order_status` ∈ `{PENDING_PAYMENT, PENDING_CONFIRMATION, CONFIRMED}` & `shipment_status` chưa `PICKED_UP`) | Bearer | `CUSTOMER` (`Own`) | `reason` (bắt buộc, 5–500 ký tự); nếu đã `READY_TO_PICK` hướng dẫn liên hệ CSKH (`UC-08-07`) | `404`, `409 ORDER_CANCEL_NOT_ALLOWED`, `409 ORDER_INVALID_TRANSITION` |
| `PATCH` | `/api/v1/orders/:orderCode/address` | Đổi địa chỉ giao hàng khi chưa tạo vận đơn (`shipment_status == NOT_CREATED`) | Bearer | `CUSTOMER` (`Own`) | `address_id` (thuộc Customer); kiểm tra quy tắc chênh lệch phí ship (`UC-08-06`) | `409 SHIPMENT_ALREADY_PICKED_UP`, `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/orders/:orderCode/confirm-received` | **Customer** xác nhận đã nhận hàng (`DELIVERED → COMPLETED`, đóng cửa sổ trả hàng) | Bearer | `CUSTOMER` (`Own`) | `order_status == DELIVERED` & `return_status ∈ {NONE, REJECTED}` | `409 ORDER_INVALID_TRANSITION` |
| `POST` | `/api/v1/orders/:orderCode/returns` | Tạo **Return Request** trong vòng 7 ngày kể từ `delivered_at` (toàn phần hoặc một phần) | Bearer | `CUSTOMER` (`Own`) | `items[]` (`order_line_id`, `quantity <= ordered_qty`), `reason_code`, `description` (10–1000), `evidence_media[]` (1–5 ảnh Cloudinary), `bank_info` (bắt buộc nếu đơn gốc là COD) | `400 RETURN_WINDOW_EXPIRED`, `409 RETURN_ALREADY_EXISTS`, `409 ORDER_INVALID_TRANSITION` |
| `GET` | `/api/v1/returns` & `GET /api/v1/returns/:id` | Xem danh sách & chi tiết **Return Request** của bản thân | Bearer | `CUSTOMER` (`Own`) | Kiểm tra ownership | `404 RESOURCE_NOT_FOUND` |
| `PATCH` | `/api/v1/returns/:id/tracking` | **Customer** cập nhật mã vận đơn gửi hàng hoàn về kho (khi `return_status == APPROVED`) | Bearer | `CUSTOMER` (`Own`) | `carrier_name`, `tracking_code` (3–64 ký tự) | `409 ORDER_INVALID_TRANSITION` |

#### Bảng Endpoints — Admin / Operations
| Method | Endpoint | Chức năng | Auth | Authorization (Permission Key) | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/orders` | Danh sách **Order** toàn hệ thống (lọc theo 4 trục trạng thái, ngày UTC+7, `payment_method`, `order_code`/SĐT) | Bearer | `orders.read` (`SUPER_ADMIN`, `ADMIN`, `ORDER_STAFF`, `CS_STAFF`, `WAREHOUSE_MANAGER`) | `page`, `limit <= 100` | `403 AUTH_FORBIDDEN` |
| `GET` | `/api/v1/admin/orders/:id` | Chi tiết **Order** quản trị + lịch sử `order_status_histories` + ghi chú nội bộ | Bearer | `orders.read` | `id` (UUID) | `404 RESOURCE_NOT_FOUND` |
| `POST` | `/api/v1/admin/orders/:id/confirm` | Xác nhận **Order** COD (`PENDING_CONFIRMATION → CONFIRMED`) | Bearer | `orders.confirm` (`ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN`) | `order_status == PENDING_CONFIRMATION`; ghi Audit Log | `409 ORDER_INVALID_TRANSITION` |
| `POST` | `/api/v1/admin/orders/:id/pack` | Chuyển **Order** sang đang đóng gói (`CONFIRMED → PACKING`) | Bearer | `orders.process` (`ORDER_STAFF`, `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | Online bắt buộc `payment_status == PAID` | `409 ORDER_INVALID_TRANSITION` |
| `POST` | `/api/v1/admin/orders/:id/cancel` | Backoffice hủy **Order** trước `PICKED_UP` (tự hủy vận đơn GHN nếu `READY_TO_PICK` + hoàn kho + hoàn Coupon + tạo `REFUND_PENDING` nếu đã `PAID`) | Bearer | `orders.cancel` (`ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN`) | `reason` (bắt buộc 10–500 ký tự) | `409 ORDER_CANCEL_NOT_ALLOWED`, `409 SHIPMENT_ALREADY_PICKED_UP` |
| `PATCH` | `/api/v1/admin/orders/:id/notes` | Thêm ghi chú nội bộ CSKH/vận hành trên **Order** | Bearer | `orders.note` (`CS_STAFF`, `ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN`) | `internal_note` (1–1000) | `400 VALIDATION_ERROR` |
| `GET` | `/api/v1/admin/returns` & `GET /api/v1/admin/returns/:id` | Danh sách & chi tiết **Return Request** cần thẩm định / kiểm nhận | Bearer | `returns.read` (`CS_STAFF`, `ORDER_STAFF`, `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | Lọc `return_status`, khoảng ngày | `403 AUTH_FORBIDDEN` |
| `POST` | `/api/v1/admin/returns/:id/approve` | Duyệt **Return Request** (`REQUESTED → APPROVED`), gửi hướng dẫn & địa chỉ kho hoàn hàng | Bearer | `returns.review` (`CS_STAFF`, `ADMIN`, `SUPER_ADMIN`) | `return_status == REQUESTED` | `409 ORDER_INVALID_TRANSITION` |
| `POST` | `/api/v1/admin/returns/:id/reject` | Từ chối **Return Request** (`REQUESTED`/`APPROVED → REJECTED`) kèm lý do bắt buộc | Bearer | `returns.review` (`CS_STAFF`, `ADMIN`, `SUPER_ADMIN`) | `rejection_reason` (10–500 ký tự) | `400 VALIDATION_ERROR`, `409 ORDER_INVALID_TRANSITION` |
| `POST` | `/api/v1/admin/returns/:id/receive-inspect` | Kho xác nhận nhận hàng hoàn & kiểm định (`APPROVED → ITEM_RECEIVED`), phân loại `RESELLABLE` (cộng `On-hand`) vs `DAMAGED` (không cộng) và chuyển `payment_status → REFUND_PENDING` | Bearer | `returns.inspect` (`WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | Mỗi dòng: `resellable_qty + damaged_qty === returned_qty` | `400 VALIDATION_ERROR`, `409 ORDER_INVALID_TRANSITION` |

#### Ví dụ JSON — `POST /api/v1/orders`
**Headers:**
```http
Authorization: Bearer <access_token>
Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000
```
**Request:**
```json
{
  "address_id": "addr_01JFC9...",
  "payment_method": "ZALOPAY",
  "items": [
    { "sku_id": "var_01...", "quantity": 2 }
  ],
  "coupon_codes": ["SUMMER10", "FREESHIP30K"],
  "expected_total": 522000,
  "note": "Giao giờ hành chính, gọi trước 15 phút."
}
```
**Response (`201 Created`):**
```json
{
  "success": true,
  "data": {
    "id": "ord_01JFC9...",
    "order_code": "ORD-20261218-000142",
    "order_status": "PENDING_PAYMENT",
    "payment_status": "PENDING",
    "shipment_status": "NOT_CREATED",
    "return_status": "NONE",
    "pricing": {
      "subtotal": 580000,
      "product_discount": 58000,
      "shipping_fee": 30000,
      "shipping_discount": 30000,
      "grand_total": 522000
    },
    "reservation_expires_at": "2026-12-18T08:55:00.000Z",
    "payment": {
      "method": "ZALOPAY",
      "payment_url": "https://sb-openapi.zalopay.vn/v2/...",
      "qr_code": "000201010212...",
      "expires_at": "2026-12-18T08:55:00.000Z"
    }
  },
  "request_id": "req_01JFC9G6...",
  "timestamp": "2026-12-18T08:40:00.000Z"
}
```

---

### Module 8: Payment API (`/api/v1/payments/*`, `/api/v1/webhooks/zalopay`, `/api/v1/admin/payments/*`, `/api/v1/admin/refunds`)

> **Kiến trúc (`ADR-0002`, `GBR-12`):** Đi qua `PaymentGatewayAdapter` (`CodPaymentAdapter`, `ZaloPaySandboxAdapter`). Tuyệt đối không lưu PAN/CVV/PIN (`NFR-SEC-06`). Không dùng Return URL phía trình duyệt để tự chốt `PAID`.

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `POST` | `/api/v1/payments/init` | Khởi tạo giao dịch ZaloPay Sandbox cho **Order** đang `PENDING_PAYMENT` (trả `order_url` / `qr_code`) | Bearer + `Idempotency-Key` | `CUSTOMER` (`Own`) | `order_code`, `payment_method: "ZALOPAY"`; `order.grand_total >= 1000` | `400 IDEMPOTENCY_KEY_REQUIRED`, `409 ORDER_INVALID_TRANSITION` |
| `GET` | `/api/v1/orders/:orderCode/payment-status` | Truy vấn trạng thái **Payment** thực tế từ DB (dùng cho trang Return URL polling 2–3s tối đa 15s; có thể trigger query đồng bộ nếu >15s vẫn `PENDING`) | Bearer | `CUSTOMER` (`Own`) | Kiểm tra ownership **Order** | `404 RESOURCE_NOT_FOUND` |
| `POST` | `/api/v1/orders/:orderCode/payments/retry` | Thanh toán lại (tạo `PaymentAttempt` & `app_trans_id` mới) trong khung 15 phút (còn ≥ 60s, tối đa 3 lần; query lần trước để chống double charge) | Bearer + `Idempotency-Key` | `CUSTOMER` (`Own`) | Rate-limit 1 lần/30s/`order_id`; kiểm tra `expires_at - now >= 60s` & `attempt_count < 3` | `409 PAYMENT_RETRY_NOT_ALLOWED`, `429 RATE_LIMITED` |
| `POST` | `/api/v1/webhooks/zalopay` | Nhận Server-to-Server Callback từ **ZaloPay Sandbox** (`UC-07-02`): xác thực `HMAC-SHA256(data, key2)`, kiểm tra Idempotency `zp_trans_id`, đối chiếu `amount === payment.amount`, cập nhật `PAID` + chốt kho | HMAC-SHA256 (`mac`) | External Gateway (ZaloPay) | Lưu `payment_webhook_logs` trước khi xử lý; xử lý Late Payment theo `BR-07-08` | Response chuẩn ZaloPay: `{ return_code: 1 \| 0 \| -1, return_message }` |
| `GET` | `/api/v1/admin/payments` | Danh sách giao dịch **Payment** & tổng hợp đối soát (lọc theo ngày, phương thức, `payment_status`, `reconciliation_status`) | Bearer | `payments.read` (`SUPER_ADMIN`, `ADMIN`, `ORDER_STAFF`, `CS_STAFF`) | `page`, `limit <= 100` | `403 AUTH_FORBIDDEN` |
| `POST` | `/api/v1/admin/payments/:id/confirm-cod` | Xác nhận đã thu tiền COD thủ công khi đối soát thực tế (`UNPAID → PAID`) | Bearer | `payments.reconcile` (`ADMIN`, `SUPER_ADMIN`) | `method == COD`, `order_status == DELIVERED`, ghi Audit Log | `409 ORDER_INVALID_TRANSITION` |
| `POST` | `/api/v1/admin/refunds` | Khởi tạo / Thực hiện hoàn tiền (ZaloPay Refund sandbox API nếu khả dụng; nếu không thì manual bank transfer + `bank_transfer_ref` + proof) | Bearer + `Idempotency-Key` | `payments.refund` (`ADMIN`, `SUPER_ADMIN`) | `payment_id`, `refund_amount` (`1000 <= amt <= refundable`), `channel` (`ZALOPAY_API`/`BANK_TRANSFER`), `reason` (10–500) | `400 REFUND_AMOUNT_EXCEEDED`, `400 IDEMPOTENCY_KEY_REQUIRED`, `409 ORDER_INVALID_TRANSITION` |
| `PATCH` | `/api/v1/admin/payments/reconcile` | Đánh dấu hàng loạt giao dịch đã đối soát (`MATCHED`) hoặc ghi chú xử lý lệch (`DISCREPANCY`) | Bearer | `payments.reconcile` (`ADMIN`, `SUPER_ADMIN`) | `payment_ids[]`, `reconciliation_status`, `batch_note` | `400 VALIDATION_ERROR` |
| `GET` | `/api/v1/admin/payments/export` | Xuất báo cáo giao dịch & đối soát dạng CSV cho kế toán | Bearer | `payments.export` (`ADMIN`, `SUPER_ADMIN`) | `from_date`, `to_date` (tối đa 90 ngày/lần) | `400 VALIDATION_ERROR` |

| `POST` | `/api/v1/admin/payments/:id/reconcile` | Reconcile thủ công 1 giao dịch (khi webhook miss/cold start). Backend có thể gọi active query provider (nếu có) rồi cập nhật trạng thái/idempotent | Bearer | `payments.reconcile` (`ADMIN`, `SUPER_ADMIN`) | `note` (bắt buộc), không reopen order đã timeout/cancel | `409 ORDER_INVALID_TRANSITION` |
| `POST` | `/api/v1/admin/jobs/:jobType/run` | Trigger thủ công job best-effort (reservation expiry sweep, payment reconcile, GHN sync/reconcile, cleanup) cho demo/ops | Bearer | `system.jobs.manage` (`ADMIN`, `SUPER_ADMIN`) | `jobType` allowlist; chạy async qua `enqueue()`/inline safe mode | `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/admin/orders/:id/reconcile-shipment` | Reconcile thủ công trạng thái GHN cho đơn/vận đơn (fallback khi webhook miss) | Bearer | `shipments.manage` (`ORDER_STAFF`, `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | `shipment_id` hoặc infer active shipment | `404 RESOURCE_NOT_FOUND`, `502` |

#### Ví dụ JSON — `POST /api/v1/webhooks/zalopay`
**Request (từ ZaloPay Gateway):**
```json
{
  "data": "{\"app_id\":2554,\"app_trans_id\":\"261218_ORD000142_1\",\"app_time\":1766047200000,\"app_user\":\"u_01JFC8\",\"amount\":522000,\"zp_trans_id\":261218000000999,\"server_time\":1766047235000,\"channel\":38}",
  "mac": "a1b2c3d4e5f6...64_hex_chars...",
  "type": 1
}
```
**Response (`200 OK` — Hợp lệ hoặc Idempotent Duplicate):**
```json
{
  "return_code": 1,
  "return_message": "success"
}
```
**Response (`200 OK` — Sai chữ ký HMAC, ghi cảnh báo bảo mật):**
```json
{
  "return_code": -1,
  "return_message": "mac not equal"
}
```

#### Ví dụ JSON — `POST /api/v1/admin/refunds`
**Headers:** `Authorization: Bearer <admin_jwt>`, `Idempotency-Key: 9f8e7d6c-...`
**Request:**
```json
{
  "payment_id": "pay_01JFC9...",
  "return_request_id": "ret_01JFD2...",
  "refund_amount": 261000,
  "channel": "BANK_TRANSFER",
  "reason": "Hoàn tiền 1 sản phẩm Áo thun Basic Đen-M khách trả hàng đạt chuẩn kiểm định.",
  "bank_transfer_ref": "VCB261220987654",
  "refund_proof_key": "refunds/2026/12/proof-001.webp"
}
```

---

### Module 9: Shipping API (`/api/v1/shipping/*`, `/api/v1/webhooks/ghn`, `/api/v1/admin/shipments/*`)

> **Kiến trúc (`ADR-0002`, `GBR-12`):** Đi qua `ShippingCarrierAdapter` (`GhnSandboxAdapter`). Địa giới GHN mặc định 2 cấp (`province/ward`, legacy 3 cấp fallback) lưu DB; sync best-effort/manual. Có endpoint manual sync/reconcile và webhook simulation (non-prod guarded). Áp dụng bảng phí dự phòng (`fee_source = FALLBACK`) nếu GHN timeout > 5s (`FR-08-04`).

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/shipping/provinces` | Danh sách Tỉnh/Thành phố `is_active = true` (DB source, có thể cache in-process) | Public | Public | — | — |
| `GET` | `/api/v1/shipping/locations` | Danh sách địa giới GHN theo mode hiện hành. Default mode mới 2 cấp: `?level=province` hoặc `?level=ward&province_id=`. Legacy 3 cấp (khi bật fallback): hỗ trợ thêm `?level=district&province_id=` và `?level=ward&district_id=` | Public | Public | `level` hợp lệ theo mode | `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/shipping/fee` | Tính phí vận chuyển GHN + ngày giao dự kiến (fallback fee table nếu GHN lỗi/timeout) | Bearer | `CUSTOMER` (`Own`) | `address_id` (ưu tiên) hoặc location theo mode (`province_id+ward_code` default; legacy có thể cần `district_id`), `items[]`; tổng khối lượng `<= 30000g` | `400 SHIPPING_WEIGHT_EXCEEDED`, `400 ADDRESS_INVALID_LOCATION` |
| `POST` | `/api/v1/admin/shipping/locations/sync` | Kích hoạt đồng bộ thủ công/best-effort địa giới GHN Master Data vào DB | Bearer | `shipping.config` (`ADMIN`, `SUPER_ADMIN`) | Upsert không xóa cứng; mode-aware (`NEW_2_LEVEL` default, legacy 3 cấp fallback) | `502` (GHN lỗi, giữ nguyên dữ liệu cũ) |
| `POST` | `/api/v1/admin/webhooks/:provider/simulate` | Simulate webhook payload (dev/staging only, guarded) để demo khi sandbox/webhook miss | Bearer + env guard | `system.webhooks.simulate` (`ADMIN`, `SUPER_ADMIN`) | Chỉ bật khi `ENABLE_WEBHOOK_SIMULATION=true`; payload phải pass signature/mock verification rules; ghi audit log | `403 AUTH_FORBIDDEN`, `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/admin/shipments` | Tạo vận đơn (**Shipment**) trên GHN Sandbox cho **Order** đã `CONFIRMED`/`PACKING` (mặc định `required_note = CHOXEMHANGKHONGTHU`) | Bearer | `shipments.manage` (`ORDER_STAFF`, `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | `order_id`, `weight_gram` (`50..30000`), kích thước optional; Online phải `PAID`; mỗi Order tối đa 1 Shipment active | `409 SHIPMENT_ALREADY_EXISTS`, `409 ORDER_INVALID_TRANSITION` |
| `POST` | `/api/v1/admin/shipments/:id/cancel` | Hủy vận đơn trên GHN *(chỉ khi chưa `PICKED_UP`: `READY_TO_PICK`/`PICKING`)* | Bearer | `shipments.manage` (`ORDER_STAFF`, `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | Gọi `GhnSandboxAdapter.cancelShipment()` trước khi cập nhật DB | `409 SHIPMENT_ALREADY_PICKED_UP` |
| `GET` | `/api/v1/admin/shipments/:id/label` | Lấy URL in tem vận đơn GHN (A5 / 80x80) hoặc Packing Slip | Bearer | `shipments.read` (`ORDER_STAFF`, `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | `format` (`A5` \| `80x80`) | `404 RESOURCE_NOT_FOUND` |
| `POST` | `/api/v1/admin/shipments/:id/restock-returned` | Kho xác nhận kiểm nhận & nhập lại kho hàng giao thất bại hoàn về (`shipment_status == RETURNED`, `UC-08-05`) | Bearer | `inventory.restock` (`WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | Mỗi SKU: `restock_qty + damaged_qty === ordered_qty`; cộng `On-hand` chỉ cho `restock_qty` | `400 VALIDATION_ERROR`, `409 ORDER_INVALID_TRANSITION` |
| `POST` | `/api/v1/webhooks/ghn` | Nhận Webhook hành trình vận đơn từ **GHN Sandbox** (`UC-08-04`): xác thực Token/`ShopID`, chống lặp & chống lùi trạng thái (`BR-08-07`), tự xuất kho khi `picked`, tự chốt COD `PAID` khi `delivered` | Secret Header / `ShopID` | External Carrier (GHN) | Lưu `shipping_webhook_logs`; idempotent theo `(tracking_code, status, time)` | `401 PAYMENT_SIGNATURE_INVALID` (token sai), `200 OK` |

#### Ví dụ JSON — `POST /api/v1/shipping/fee`
**Request:**
```json
{
  "address_id": "addr_01JFC9...",
  "items": [
    { "sku_id": "var_01...", "quantity": 2 }
  ]
}
```
**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "carrier": "GHN",
    "service_name": "Hàng nhẹ (Tiêu chuẩn)",
    "total_weight_gram": 560,
    "shipping_fee": 28500,
    "fee_source": "GHN_LIVE",
    "expected_delivery_date": "2026-12-21T10:00:00.000Z"
  },
  "request_id": "req_01JFC9H7...",
  "timestamp": "2026-12-18T08:42:00.000Z"
}
```

---

### Module 10: Inventory API (`/api/v1/admin/inventory/*`)

> **Quy tắc cốt lõi (`ADR-0002`, `BR-INV-01`..`BR-INV-12`):**
> - Mọi thao tác thủ công (`ADJUSTMENT`, `STOCKTAKE`, cập nhật ngưỡng) bắt buộc gửi `expected_version` (Optimistic Locking → `409 INVENTORY_VERSION_CONFLICT`).
> - Bảng `inventory_transactions` là **append-only** (không có `PUT`/`PATCH`/`DELETE`).
> - Luôn đảm bảo `on_hand_qty >= reserved_qty >= 0`.

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization (Permission Key) | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/inventory` | Tổng quan tồn kho theo `SKU × Warehouse` (`on_hand_qty`, `reserved_qty`, `available_qty`, `version`, `stock_status`: `IN_STOCK`/`LOW_STOCK`/`OUT_OF_STOCK`) | Bearer | `inventory.read` (`WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`, `ADMIN`, `SUPER_ADMIN`) | Lọc `warehouse_id`, `sku`, `stock_status`, `category_id` | `403 AUTH_FORBIDDEN` |
| `GET` | `/api/v1/admin/inventory/low-stock` | Danh sách **SKU** đang chạm/dưới ngưỡng cảnh báo (`available_qty <= low_stock_threshold`) | Bearer | `inventory.read` | `page`, `limit <= 100` | `403 AUTH_FORBIDDEN` |
| `POST` | `/api/v1/admin/inventory/stock-in` | Tạo phiếu nhập kho (`STOCK_IN`) cho 1 hoặc nhiều **SKU** (sắp xếp `sku_id ASC`, cộng `On-hand`, ghi sổ cái, reset `low_stock_alert_sent` nếu vượt ngưỡng) | Bearer | `inventory.manage` (`WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | `warehouse_id` (mặc định kho chính), `reference_code` (optional), `note`, `items: [{ sku_id, qty (1..100000) }]` | `400 VALIDATION_ERROR`, `404 RESOURCE_NOT_FOUND` |
| `POST` | `/api/v1/admin/inventory/adjustments` | Điều chỉnh tồn kho thủ công (`ADJUSTMENT`) có lý do & Optimistic Locking (`expected_version`) | Bearer | `inventory.manage` (`WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | `sku_id`, `delta_qty != 0` (`|delta| <= 100000`), `reason_code` (`DAMAGED`/`LOST`/`FOUND`/`SAMPLE_GIFT`/`DATA_CORRECTION`), `note` (5–500), `expected_version >= 0` | `400 INVENTORY_BELOW_RESERVED`, `409 INVENTORY_VERSION_CONFLICT` |
| `PATCH` | `/api/v1/admin/inventory/:inventoryItemId/threshold` | Cấu hình `low_stock_threshold` cho từng **SKU** (có kiểm tra `expected_version`) | Bearer | `inventory.manage` | `low_stock_threshold` (`0..10000`), `expected_version` | `409 INVENTORY_VERSION_CONFLICT` |
| `POST` | `/api/v1/admin/inventory/stocktakes` | Khởi tạo phiên kiểm kê kho (`IN_PROGRESS`), chụp `system_on_hand_qty` & `snapshot_version` | Bearer | `inventory.stocktake` (`WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | Không trùng phạm vi SKU với phiên `IN_PROGRESS` khác | `409 VALIDATION_ERROR` |
| `PATCH` | `/api/v1/admin/inventory/stocktakes/:id/counts` | Lưu nháp kết quả đếm thực tế (`counted_qty >= 0`) cho các dòng kiểm kê | Bearer | `inventory.stocktake` | `items: [{ sku_id, counted_qty, note }]` | `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/admin/inventory/stocktakes/:id/approve` | Phê duyệt & cân bằng kho (`STOCKTAKE_ADJUST`), kiểm tra `counted_qty >= current_reserved_qty` và cảnh báo nếu `version` đổi trong lúc đếm | Bearer | `inventory.stocktake.approve` (`WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) | `confirm_version_drift` (boolean, khi đã xác nhận lại các dòng có giao dịch xen ngang) | `400 INVENTORY_BELOW_RESERVED`, `409 INVENTORY_VERSION_CONFLICT` |
| `GET` | `/api/v1/admin/inventory/transactions` | Tra cứu sổ cái biến động kho bất biến (`inventory_transactions`) & hỗ trợ `?export=csv` | Bearer | `inventory.read` (Export: `inventory.export`) | Lọc `sku_id`, `type`, `reference_id`, `actor_id`, `from_date`, `to_date` | `403 AUTH_FORBIDDEN` |
| `GET/POST/PATCH` | `/api/v1/admin/warehouses` | Xem/cấu hình thông tin **Warehouse** (địa chỉ lấy hàng GHN); chỉ `SUPER_ADMIN` được tạo kho mới | Bearer | Read: `inventory.read`; Manage: `warehouse.manage` (`SUPER_ADMIN`) | Khớp mã địa giới GHN | `403 AUTH_FORBIDDEN` |

#### Ví dụ JSON — `POST /api/v1/admin/inventory/adjustments`
**Request:**
```json
{
  "warehouse_id": "wh_default_hcm",
  "sku_id": "var_01...",
  "delta_qty": -2,
  "reason_code": "DAMAGED",
  "note": "Phát hiện 2 áo bị rách cổ do lỗi lưu kho lô tháng 12.",
  "expected_version": 14
}
```
**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "inventory_item_id": "inv_01...",
    "sku": "ATB01-DEN-M",
    "on_hand_qty": 18,
    "reserved_qty": 3,
    "available_qty": 15,
    "version": 15,
    "transaction_id": "invtx_01JFC9..."
  },
  "request_id": "req_01JFC9J8...",
  "timestamp": "2026-12-18T08:45:00.000Z"
}
```

---

### Module 11: Promotion / Coupon API (`/api/v1/coupons/*`, `/api/v1/admin/coupons/*`)

> **Quy tắc cốt lõi (`FR-PROMO-01`..`12`):** Hỗ trợ 3 loại (`PERCENTAGE` có `max_discount_amount`, `FIXED_AMOUNT`, `FREE_SHIPPING`). Tối đa 1 mã giảm hàng + 1 mã freeship trên 1 **Order**. Tiêu thụ nguyên tử diễn ra trong `POST /api/v1/orders`; `POST /api/v1/coupons/preview` chỉ tính toán dự kiến.

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/coupons/available` | Danh sách **Coupon** công khai (`is_public = true`, `status = ACTIVE`, còn lượt) kèm gợi ý số tiền cần mua thêm | Optional Bearer | `GUEST`, `CUSTOMER` | — | — |
| `POST` | `/api/v1/coupons/preview` | Kiểm tra 7 điều kiện hợp lệ & tính thử số tiền giảm cho danh sách SKU đang chọn (chưa trừ lượt) | Bearer | `CUSTOMER` (`Own`) | `codes[]` (tối đa 2 mã khác nhóm), `items: [{ sku_id, quantity }]`, `shipping_fee` (int ≥ 0) | `404 COUPON_NOT_FOUND`, `400 COUPON_EXPIRED_OR_INACTIVE`, `409 COUPON_EXHAUSTED`, `400 COUPON_MIN_ORDER_NOT_MET`, `400 COUPON_SCOPE_NOT_APPLICABLE`, `400 COUPON_STACKING_NOT_ALLOWED` |
| `GET` | `/api/v1/admin/coupons` & `GET /api/v1/admin/coupons/:id` | Danh sách & chi tiết **Coupon** quản trị (lọc `status`, `type`, thời gian) | Bearer | `coupons.read` (`CS_STAFF`, `ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN`) | `page`, `limit <= 100` | `403 AUTH_FORBIDDEN` |
| `POST` | `/api/v1/admin/coupons` | Tạo **Coupon** mới (`DRAFT` hoặc xuất bản `SCHEDULED`/`ACTIVE`) | Bearer | `coupons.manage` (`ADMIN`, `SUPER_ADMIN`) | `code` (`UPPERCASE`, unique, 3–32 ký tự `[A-Z0-9_-]`), `type`, `value > 0`, `PERCENTAGE` bắt buộc `max_discount_amount > 0` & `value <= 100`, `ends_at > starts_at` | `400 VALIDATION_ERROR`, `409 VALIDATION_ERROR` (`COUPON_CODE_EXISTS`) |
| `PATCH` | `/api/v1/admin/coupons/:id` | Chỉnh sửa **Coupon** *(nếu `used_count > 0` khóa sửa `code`/`type`/`value`/`scope_type`; chỉ cho sửa `name`, `description`, `is_public`, gia hạn `ends_at`, tăng `max_uses >= used_count`)* | Bearer | `coupons.manage` | Kiểm tra quy tắc `UC-PROMO-02` + ghi Audit Log | `400 VALIDATION_ERROR`, `409 ORDER_INVALID_TRANSITION` |
| `PATCH` | `/api/v1/admin/coupons/:id/status` | Tạm ngưng (`PAUSED`), kích hoạt lại (`ACTIVE`) hoặc kết thúc sớm (`CANCELLED`) | Bearer | `coupons.manage` | Tuân thủ Coupon State Machine | `409 ORDER_INVALID_TRANSITION` |
| `GET` | `/api/v1/admin/coupons/:id/usages` | Báo cáo thống kê & danh sách **Order** / **Customer** đã dùng **Coupon** (`?export=csv` cho Admin) | Bearer | `coupons.read` (`CS_STAFF`, `ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN`) | `page`, `limit <= 100` | `404 RESOURCE_NOT_FOUND` |

#### Ví dụ JSON — `POST /api/v1/coupons/preview`
**Request:**
```json
{
  "codes": ["SUMMER10", "FREESHIP30K"],
  "items": [
    { "sku_id": "var_01...", "quantity": 2 }
  ],
  "shipping_fee": 28500
}
```
**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "subtotal": 580000,
    "applied_coupons": [
      { "code": "SUMMER10", "type": "PERCENTAGE", "discount_amount": 58000 },
      { "code": "FREESHIP30K", "type": "FREE_SHIPPING", "discount_amount": 28500 }
    ],
    "total_product_discount": 58000,
    "total_shipping_discount": 28500,
    "estimated_grand_total": 522000
  },
  "request_id": "req_01JFC9K9...",
  "timestamp": "2026-12-18T08:46:00.000Z"
}
```

---

### Module 12: Review API (`/api/v1/products/:slug/reviews`, `/api/v1/reviews/*`, `/api/v1/admin/reviews/*`)

> **Quy tắc cốt lõi (`BR-11-01`..`09`):** Chỉ **Verified Buyer** (`DELIVERED`/`COMPLETED` trong 30 ngày, 1 lần / SKU / Order, không cho Customer tự xóa). Sửa tối đa 1 lần trong 24 giờ. Tự động tính lại nguyên tử `products.avg_rating` & `review_count` chỉ trên bản ghi `VISIBLE`. Lưu sẵn `analysis_status` (`PENDING_AI`/`SKIPPED`) cho Phase 12 ABSA.

#### Bảng Endpoints
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/products/:slug/reviews` | Danh sách đánh giá `VISIBLE` của **Product** + thống kê `avg_rating`, `review_count`, phân bổ 5★→1★ | Public | Public | Lọc `?rating=1..5`, `?has_images=true`, `sort` (`newest`/`rating_desc`/`rating_asc`), `page`, `limit` (mặc định 10, tối đa 50) | `404 RESOURCE_NOT_FOUND` |
| `GET` | `/api/v1/reviews/pending` | Danh sách các **SKU** từ **Order** đã giao trong 30 ngày đang chờ **Customer** đánh giá | Bearer | `CUSTOMER` (`Own`) | — | `401` |
| `POST` | `/api/v1/reviews/upload-signature` | Cấp signed upload params cho ảnh đánh giá (Cloudinary qua `StorageProvider`) | Bearer | `CUSTOMER` (`Own`) | `JPG`/`PNG`/`WEBP`, `<= 5MB` | `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/reviews` | Tạo đánh giá mới (**Verified Buyer**), gắn metadata ảnh đã upload, cập nhật `avg_rating` nguyên tử | Bearer | `CUSTOMER` (`Own Verified Buyer`) | `order_id`, `sku_id`, `rating` (`1..5`), `comment` (optional; nếu nhập thì `5..1000` ký tự, strip HTML), `media[]` (`public_id/secure_url`, ≤5), `is_anonymous` (bool) | `403 REVIEW_NOT_VERIFIED_BUYER`, `400 REVIEW_WINDOW_EXPIRED`, `409 REVIEW_ALREADY_EXISTS` |
| `PATCH` | `/api/v1/reviews/:id` | Chỉnh sửa đánh giá của bản thân *(tối đa 1 lần trong vòng 24 giờ, khi `status == VISIBLE`)* | Bearer | `CUSTOMER` (`Own`) | Kiểm tra `edit_count == 0`, `now <= created_at + 24h`, `status == VISIBLE`; reset `analysis_status = PENDING_AI` nếu có chữ ≥10 ký tự | `403 REVIEW_EDIT_NOT_ALLOWED`, `404 RESOURCE_NOT_FOUND` |
| `GET` | `/api/v1/admin/reviews` | Danh sách toàn bộ đánh giá cho CSKH/Admin (lọc `status`, `rating`, `product_id`, `has_reply`) | Bearer | `reviews.read` (`CS_STAFF`, `ADMIN`, `SUPER_ADMIN`) | `page`, `limit <= 100` | `403 AUTH_FORBIDDEN` |
| `PATCH` | `/api/v1/admin/reviews/:id/moderate` | Ẩn (`HIDDEN`) hoặc khôi phục hiển thị (`VISIBLE`) đánh giá + tính lại `avg_rating` nguyên tử + ghi Audit Log | Bearer | `reviews.moderate` (`CS_STAFF`, `ADMIN`, `SUPER_ADMIN`) | `status` (`HIDDEN` \| `VISIBLE`), `moderation_reason` (bắt buộc 10–500 khi `HIDDEN`) | `400 VALIDATION_ERROR`, `404 RESOURCE_NOT_FOUND` |
| `POST` | `/api/v1/admin/reviews/:id/reply` | Gửi / sửa phản hồi chính thức của cửa hàng (`shop_reply`) & đẩy In-app Notification cho Customer | Bearer | `reviews.moderate` (`CS_STAFF`, `ADMIN`, `SUPER_ADMIN`) | `reply_content` (5–1000 ký tự, strip HTML) | `400 VALIDATION_ERROR` |
| `DELETE` | `/api/v1/admin/reviews/:id` | Xóa mềm đánh giá (`status = DELETED`) cho trường hợp vi phạm pháp lý/spam nghiêm trọng | Bearer | `reviews.delete` (`ADMIN`, `SUPER_ADMIN`) | `moderation_reason` (10–500 ký tự) | `403 AUTH_FORBIDDEN` |

#### Ví dụ JSON — `POST /api/v1/reviews`
**Request:**
```json
{
  "order_id": "ord_01JFC9...",
  "sku_id": "var_01...",
  "rating": 5,
  "comment": "Vải cotton dày dặn, đường may chắc chắn, form Regular mặc rất vừa người.",
  "media": [{ "public_id": "reviews/u_01JFC8/img1", "secure_url": "https://res.cloudinary.com/demo/image/upload/v1/reviews/u_01JFC8/img1.webp" }],
  "is_anonymous": false
}
```
**Response (`201 Created`):**
```json
{
  "success": true,
  "data": {
    "id": "rev_01JFD5...",
    "rating": 5,
    "comment": "Vải cotton dày dặn, đường may chắc chắn, form Regular mặc rất vừa người.",
    "variant_snapshot": "Đen / M",
    "verified_buyer": true,
    "status": "VISIBLE",
    "edit_count": 0,
    "analysis_status": "PENDING_AI",
    "created_at": "2026-12-22T09:00:00.000Z"
  },
  "request_id": "req_01JFD5A1...",
  "timestamp": "2026-12-22T09:00:00.000Z"
}
```

---

### Module 13: Notification & Admin Dashboard / RBAC / CMS / Audit API

#### A. Notification API (`/api/v1/notifications/*`, `/api/v1/admin/notifications/*`)
| Method | Endpoint | Chức năng | Auth | Authorization | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/notifications` | Danh sách In-app Notification của người dùng hiện tại (`?is_read=false`, mặc định 20 mục/trang) | Bearer | Any Authenticated (`Own`) | Lọc `recipient_id = currentUser.id` | `401` |
| `GET` | `/api/v1/notifications/unread-count` | Đếm số thông báo chưa đọc (DB/in-process, phục vụ polling ngắn khi tab mở) | Bearer | Any Authenticated (`Own`) | Trả `{ unread_count, display_badge }` (`"99+"` nếu >99) | `401` |
| `PATCH` | `/api/v1/notifications/:id/read` | Đánh dấu đã đọc 1 thông báo (`is_read = true`, `read_at = now`) | Bearer | Any Authenticated (`Own`) | Kiểm tra ownership | `404 RESOURCE_NOT_FOUND` |
| `PATCH` | `/api/v1/notifications/read-all` | Đánh dấu tất cả thông báo của bản thân là đã đọc | Bearer | Any Authenticated (`Own`) | — | `401` |
| `GET` | `/api/v1/admin/notifications/delivery-logs` | Xem lịch sử gửi Email (`SENT`, `RETRYING`, `DEAD_LETTER`, `FAILED_PERMANENT`) | Bearer | `notifications.logs.read` (`SUPER_ADMIN`, `ADMIN`, `CS_STAFF` *(chỉ log khách)*) | Lọc `delivery_status`, `event_type`, `recipient_email` | `403 AUTH_FORBIDDEN` |
| `POST` | `/api/v1/admin/notifications/dlq/:logId/retry` | Kích hoạt gửi lại (Retry) thủ công cho Job nằm trong Dead Letter Queue (`DEAD_LETTER → QUEUED`) | Bearer | `notifications.dlq.retry` (`SUPER_ADMIN`, `ADMIN`) | Bản ghi phải đang ở `DEAD_LETTER` | `409 ORDER_INVALID_TRANSITION` |

#### B. Admin Dashboard, Users, RBAC, CMS, Audit Logs & Health
| Method | Endpoint | Chức năng | Auth | Authorization (Permission Key) | Validation chính | Error Codes chính |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/dashboard/overview` | Trả về các khối widget KPI theo đúng quyền của Actor (`sales`, `orders`, `inventory`), cache in-process ngắn hạn (`?refresh=true` để bỏ qua cache) | Bearer | `dashboard.sales.read` / `dashboard.orders.read` / `dashboard.inventory.read` | `from_date`, `to_date` (quy đổi UTC+7, mặc định 30 ngày) | `400 VALIDATION_ERROR`, `403` |
| `GET` | `/api/v1/admin/reports/revenue` & `/top-products` & `/inventory` | Báo cáo chi tiết doanh thu theo ngày/phương thức thanh toán, top bán chạy, giá trị tồn kho (`?export=csv`) | Bearer | `dashboard.sales.read` / `dashboard.inventory.read` | `from_date <= to_date` (tối đa 365 ngày) | `400 VALIDATION_ERROR` |
| `GET` | `/api/v1/admin/customers` & `GET /api/v1/admin/customers/:id` | Danh sách & chi tiết **Customer** kèm lịch sử **Order** | Bearer | `users.customer.read` (`CS_STAFF`, `ORDER_STAFF` *(cơ bản)*, `ADMIN`, `SUPER_ADMIN`) | Tìm theo `q` (email/SĐT/tên), lọc `status` | `403 AUTH_FORBIDDEN` |
| `PATCH` | `/api/v1/admin/customers/:id/lock` & `/unlock` | Khóa / Mở khóa tài khoản **Customer** (thu hồi ngay toàn bộ phiên + tăng `token_version` + ghi Audit Log) | Bearer | `users.customer.lock` (`ADMIN`, `SUPER_ADMIN`) | Khi khóa bắt buộc `reason` (10–500 ký tự) | `400 VALIDATION_ERROR`, `404` |
| `GET/POST/PATCH` | `/api/v1/admin/staff` & `PATCH /api/v1/admin/staff/:id/lock` | Quản lý tài khoản nhân viên (`ADMIN` quản lý cấp dưới; `SUPER_ADMIN` quản lý tất cả kể cả `ADMIN`) | Bearer | `users.staff.read`, `users.staff.manage`, `users.admin.manage` | Kiểm tra cấp bậc (`BR-12-02`), chống tự khóa, cấm khóa `SUPER_ADMIN` cuối cùng (`BR-12-04`) | `403 RBAC_PRIVILEGE_ESCALATION`, `409 AUTH_EMAIL_ALREADY_EXISTS` |
| `GET` | `/api/v1/admin/roles` & `GET /api/v1/admin/permissions` | Xem danh sách 6 Role hệ thống & danh mục Permission Keys | Bearer | `rbac.read` (`ADMIN`, `SUPER_ADMIN`) | — | `403 AUTH_FORBIDDEN` |
| `PUT` | `/api/v1/admin/roles/:id/permissions` | Cập nhật tập Permission của một Role (invalidate RBAC cache in-process + ghi Audit Log) | Bearer | `rbac.manage` (`SUPER_ADMIN` only) | Cấm gỡ quyền cốt lõi của `SUPER_ADMIN` hoặc xóa 6 Role gốc | `403 RBAC_PRIVILEGE_ESCALATION` |
| `GET` | `/api/v1/banners` & `GET /api/v1/pages/:slug` | API công khai lấy Banner đang hoạt động (theo `position` & khung giờ) và Trang nội dung tĩnh `PUBLISHED` (Chính sách đổi trả, Size Guide...) | Public | Public | Cache in-process/HTTP optional | `404 RESOURCE_NOT_FOUND` |
| `GET/POST/PATCH/DELETE` | `/api/v1/admin/banners/*` & `/api/v1/admin/pages/*` | CRUD Banner & Trang nội dung tĩnh (sanitize XSS HTML, validate `end_at > start_at`, xóa cache Storefront, ghi Audit Log) | Bearer | `cms.manage` (`ADMIN`, `SUPER_ADMIN`) | `slug` unique cho pages; ảnh ≤ 5MB | `400 VALIDATION_ERROR`, `409` |
| `GET` | `/api/v1/admin/audit-logs` | Tra cứu nhật ký thao tác nhân viên bất biến (`ADMIN` chỉ thấy cấp dưới; `SUPER_ADMIN` thấy toàn hệ thống) | Bearer | `audit_logs.read` (`ADMIN`, `SUPER_ADMIN`) | Lọc `actor_id`, `action`, `entity_type`, `entity_id`, `from_date`, `to_date` | `403 AUTH_FORBIDDEN` |
| `GET` | `/api/v1/admin/audit-logs/export` | Xuất Audit Logs dạng CSV (tối đa 50.000 dòng/lần) | Bearer | `audit_logs.export` (`SUPER_ADMIN` only) | `from_date`, `to_date` | `403 AUTH_FORBIDDEN` |
| `GET` | `/health` | Health Check kiểm tra app và kết nối PostgreSQL (Supabase) bằng truy vấn DB thật, nhẹ; dùng cho UptimeRobot (5 phút) | Public | Public | Trả `200 OK` (`{ status: "ok", db: "up" }`) hoặc `503 Service Unavailable` | `503` |

#### Ví dụ JSON — `GET /api/v1/admin/dashboard/overview?from_date=2026-12-01&to_date=2026-12-18`
**Response (`200 OK` — với tài khoản `ADMIN` / `SUPER_ADMIN`):**
```json
{
  "success": true,
  "data": {
    "period": { "from": "2026-12-01", "to": "2026-12-18", "timezone": "Asia/Ho_Chi_Minh" },
    "sales": {
      "net_revenue": 148500000,
      "total_refunded": 4200000,
      "avg_order_value": 540000,
      "daily_series": [
        { "date": "2026-12-17", "revenue": 9800000, "orders": 18 },
        { "date": "2026-12-18", "revenue": 6420000, "orders": 12 }
      ]
    },
    "orders": {
      "total": 275,
      "pending_payment": 10,
      "pending_confirmation": 8,
      "confirmed": 15,
      "packing": 14,
      "delivered": 205,
      "completed": 190,
      "cancelled": 16,
      "pending_returns": 3
    },
    "inventory": {
      "total_on_hand": 4820,
      "total_reserved": 95,
      "total_available": 4725,
      "low_stock_sku_count": 11,
      "out_of_stock_sku_count": 4
    }
  },
  "request_id": "req_01JFD6B2...",
  "timestamp": "2026-12-18T09:05:00.000Z"
}
```

---

## PHẦN 3: BẢNG TỔNG HỢP PERMISSION KEYS CHUẨN HÓA (NESTJS `@RequirePermissions()`) `[Confirmed]`

Bảng ánh xạ chuẩn để đồng bộ 100% giữa [spec.md](file:///d:/DoAnCaNhan/docs/spec.md), [01-customer-and-rbac.md](file:///d:/DoAnCaNhan/docs/srs/01-customer-and-rbac.md) và bảng `permissions` trong PostgreSQL:

| Nhóm Module | Permission Keys chuẩn | Role mặc định được cấp |
| :--- | :--- | :--- |
| **Customer Self** | `customer.self.read`, `customer.self.write` | `CUSTOMER` |
| **User & Staff** | `users.customer.read`, `users.customer.lock`, `users.staff.read`, `users.staff.manage`, `users.admin.manage` | `CS_STAFF` (`customer.read`), `ORDER_STAFF` (`customer.read`), `ADMIN` (trừ `admin.manage`), `SUPER_ADMIN` (tất cả) |
| **RBAC** | `rbac.read`, `rbac.manage` | `ADMIN` (`read`), `SUPER_ADMIN` (tất cả) |
| **Catalog** | `catalog.read`, `catalog.manage`, `catalog.hard_delete` | `CS_STAFF`/`ORDER_STAFF`/`WAREHOUSE_MANAGER` (`read`), `ADMIN` (`read`, `manage`), `SUPER_ADMIN` (tất cả) |
| **Inventory** | `inventory.read`, `inventory.manage`, `inventory.restock`, `inventory.stocktake`, `inventory.stocktake.approve`, `inventory.export`, `warehouse.manage` | `CS_STAFF`/`ORDER_STAFF` (`read`), `WAREHOUSE_MANAGER`/`ADMIN` (trừ `warehouse.manage`), `SUPER_ADMIN` (tất cả) |
| **Orders & Returns** | `orders.read`, `orders.confirm`, `orders.process`, `orders.cancel`, `orders.note`, `returns.read`, `returns.review`, `returns.inspect` | `CS_STAFF` (`orders.read`, `orders.note`, `returns.read`, `returns.review`), `ORDER_STAFF` (`orders.*`, `returns.read`), `WAREHOUSE_MANAGER` (`orders.read`, `orders.process`, `returns.read`, `returns.inspect`), `ADMIN`/`SUPER_ADMIN` (tất cả) |
| **Payments** | `payments.read`, `payments.refund`, `payments.reconcile`, `payments.export` | `CS_STAFF`/`ORDER_STAFF` (`read`), `ADMIN`/`SUPER_ADMIN` (tất cả) |
| **Shipping** | `shipments.read`, `shipments.manage`, `shipping.config` | `ORDER_STAFF`/`WAREHOUSE_MANAGER` (`read`, `manage`), `ADMIN`/`SUPER_ADMIN` (tất cả) |
| **Coupons** | `coupons.read`, `coupons.manage` | `CS_STAFF`/`ORDER_STAFF` (`read`), `ADMIN`/`SUPER_ADMIN` (tất cả) |
| **Reviews** | `reviews.read`, `reviews.moderate`, `reviews.delete` | `CS_STAFF` (`read`, `moderate`), `ADMIN`/`SUPER_ADMIN` (tất cả) |
| **CMS & Dashboard** | `cms.manage`, `dashboard.sales.read`, `dashboard.orders.read`, `dashboard.inventory.read` | `CS_STAFF`/`ORDER_STAFF` (`dashboard.orders.read`), `WAREHOUSE_MANAGER` (`dashboard.inventory.read`), `ADMIN`/`SUPER_ADMIN` (tất cả) |
| **Notifications & Audit** | `notifications.logs.read`, `notifications.dlq.retry`, `audit_logs.read`, `audit_logs.export` | `CS_STAFF` (`notifications.logs.read`), `ADMIN` (`notifications.*`, `audit_logs.read`), `SUPER_ADMIN` (tất cả) |
