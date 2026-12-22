# Database Design, ERD & Data Dictionary (PostgreSQL 16 — Supabase)
# Nền tảng Fashion E-commerce (Online Store V1.0)

| Thuộc tính | Giá trị |
| :--- | :--- |
| **Tên dự án** | Fashion E-commerce Platform (Online Store — Gói 2 Professional) |
| **Phiên bản tài liệu** | `1.0.0` (Baseline V1.0 — sẵn sàng triển khai Migration) |
| **Hệ quản trị CSDL** | PostgreSQL 16 (Managed trên **Supabase**) |
| **Thuật ngữ chuẩn** | Tuân thủ 100% [GLOSSARY.md](file:///d:/DoAnCaNhan/docs/GLOSSARY.md) |
| **Quyết định kiến trúc** | [ADR-0001](file:///d:/DoAnCaNhan/docs/adr/0001-online-store-scope-and-phased-ai.md), [ADR-0002](file:///d:/DoAnCaNhan/docs/adr/0002-core-domain-policies.md), [ADR-0003](file:///d:/DoAnCaNhan/docs/adr/0003-tech-stack-architecture-and-paas-deployment.md) |
| **Tài liệu SRS tham chiếu** | [spec.md](file:///d:/DoAnCaNhan/docs/spec.md) và toàn bộ 7 tài liệu trong `docs/srs/` |
| **Yêu cầu gốc** | [file.md](file:///d:/DoAnCaNhan/file.md) — Giai đoạn 6 (Mục VIII) |

> **Quy ước phân loại thiết kế trong tài liệu:**
> - `[Confirmed]` — Yêu cầu/ràng buộc đã chốt chính thức trong ADR, GLOSSARY hoặc SRS.
> - `[Assumption]` — Giả định kỹ thuật/nghiệp vụ hợp lý cho V1.0, có thể tinh chỉnh trước Go-Live.
> - `[Proposal]` — Đề xuất tối ưu từ Database Architect nhằm đảm bảo tính toàn vẹn, hiệu năng và khả năng mở rộng mà không gây overengineering.

---

## 1. Tổng quan Thiết kế Database & Quy ước Chuẩn

### 1.1 Môi trường & PostgreSQL Extensions
Hệ thống sử dụng **PostgreSQL 16** trên nền tảng **Supabase** (`[Confirmed]` — ADR-0003), phục vụ quy mô từ 300–1.000 **Product** (~2.000–8.000 **SKU**), 20–100 **Order**/ngày ở Giai đoạn 1 và sẵn sàng mở rộng tới 50.000 tài khoản **Customer** (~1.500 **Order**/ngày cao điểm).

Các PostgreSQL Extensions sử dụng:
- `unaccent` `[Confirmed]`: Chuẩn hóa loại bỏ dấu tiếng Việt phục vụ tìm kiếm không dấu trên tên **Product** và **Category**.
- `pg_trgm` `[Confirmed]`: Hỗ trợ tìm kiếm mờ (fuzzy/trigram similarity) và truy vấn `ILIKE '%keyword%'` có dùng GIN Index cho tên sản phẩm và mã **SKU**.
- `pgvector` *(cài sẵn trên Supabase, kích hoạt cột ở Phase 12)* `[Confirmed]`: Phục vụ bài toán **AI Visual Search** (Phase 12 — `docs/ai_ml_spec.md`) mà không cần chuyển đổi CSDL.

### 1.2 Quy ước Khóa chính (Primary Key Strategy) `[Proposal]`
| Phương án | Ưu điểm | Nhược điểm | Quyết định |
| :--- | :--- | :--- | :--- |
| `BIGINT GENERATED ALWAYS AS IDENTITY` | Nhỏ gọn (8 bytes), B-Tree tuần tự cực nhanh. | Lộ quy mô kinh doanh (số thứ tự user/order) nếu phơi bày ra API/URL; cần sinh thêm public ID. | Dùng cho các bảng **append-only log khối lượng lớn** (`audit_logs`, `inventory_transactions`, `order_status_history`, `shipment_tracking_events`, `payment_webhook_logs`, `shipping_webhook_logs`, `notification_delivery_logs`). |
| `UUIDv4` (ngẫu nhiên) | Không lộ thứ tự, sinh độc lập ở app. | Ngẫu nhiên hoàn toàn gây phân mảnh B-Tree index (page split) khi bảng lớn. | Không dùng làm PK (chỉ dùng cho token/idempotency key). |
| **`UUIDv7` (time-ordered UUID)** | Không lộ số lượng bản ghi qua API, có thể sinh ở tầng NestJS trước khi insert, **sắp xếp tăng dần theo thời gian** nên thân thiện với B-Tree index và Cursor Pagination. | Tốn 16 bytes (chấp nhận được với quy mô 50.000 tài khoản & vài trăm nghìn đơn/năm). | **CHỌN** làm chuẩn PK cho toàn bộ thực thể nghiệp vụ chính (`users`, `products`, `product_variants`, `orders`, `payments`, `shipments`, `coupons`, `reviews`...). |
| Mã chuẩn GHN (`INTEGER` / `VARCHAR`) | Khớp 1-1 với Master Data của GHN khi tính phí & tạo vận đơn. | Phụ thuộc mã đối tác. | Dùng cho 3 bảng địa giới hành chính (`shipping_provinces`, `shipping_districts`, `shipping_wards`). |

### 1.3 Quy ước Đặt tên & Kiểu dữ liệu Bắt buộc
1. **Đặt tên (`Naming Convention`)** `[Confirmed]`:
   - Tên bảng: `snake_case`, danh từ số nhiều (`users`, `product_variants`, `order_items`).
   - Tên cột: `snake_case` (`on_hand_qty`, `created_at`, `deleted_at`).
   - Tên ràng buộc & Index:
     - Primary Key: `pk_<table>`
     - Foreign Key: `fk_<table>_<ref_table>`
     - Unique: `uq_<table>_<columns>`
     - Check: `chk_<table>_<rule>`
     - Index: `idx_<table>_<columns>`
2. **Tiền tệ (`GBR-01`)** `[Confirmed]`:
   - Toàn bộ giá bán, giá gốc, phí vận chuyển, số tiền giảm giá, tổng đơn và số tiền hoàn lưu bằng kiểu **`BIGINT`** (đơn vị **VNĐ**, số nguyên không phần thập phân). Tuyệt đối không dùng `FLOAT` / `DOUBLE PRECISION`.
3. **Thời gian & Múi giờ (`GBR-02`)** `[Confirmed]`:
   - Toàn bộ cột thời gian dùng **`TIMESTAMPTZ`** (lưu chuẩn **UTC** trong PostgreSQL).
   - Mọi nghiệp vụ theo ngày (hiệu lực Coupon, báo cáo doanh thu, mốc 7 ngày Return Request, mốc 30 ngày Review) quy đổi theo `Asia/Ho_Chi_Minh` (UTC+7) tại tầng ứng dụng hoặc hàm `AT TIME ZONE 'Asia/Ho_Chi_Minh'`.
   - Mọi bảng thực thể chính đều có `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` và `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
4. **Trạng thái (`Status Columns`)** `[Proposal]`:
   - Sử dụng `VARCHAR(30)` kết hợp `CHECK (col IN (...))` thay vì PostgreSQL native `ENUM`. Lý do: dễ dàng bổ sung trạng thái mới trong quá trình phát triển/mở rộng mà không gặp rủi ro lock bảng hoặc giới hạn rollback của `ALTER TYPE ... ADD VALUE`.
   - **Tách biệt 4 trục trạng thái trên bảng `orders` (`GBR-06`)** `[Confirmed]`:
     - `order_status`: `PENDING_PAYMENT`, `PENDING_CONFIRMATION`, `CONFIRMED`, `PACKING`, `DELIVERED`, `COMPLETED`, `CANCELLED`
     - `payment_status`: `UNPAID`, `PENDING`, `PAID`, `FAILED`, `EXPIRED`, `REFUND_PENDING`, `PARTIALLY_REFUNDED`, `REFUNDED` (không có `CANCELLED`)
     - `shipment_status` (shipping axis): `NOT_CREATED`, `READY_TO_PICK`, `PICKING`, `PICKED_UP`, `IN_TRANSIT`, `OUT_FOR_DELIVERY`, `DELIVERED`, `DELIVERY_FAILED`, `RETURNING`, `RETURNED`, `CANCELLED`
     - `return_status`: `NONE`, `REQUESTED`, `APPROVED`, `REJECTED`, `RETURN_SHIPPING`, `ITEM_RECEIVED`, `REFUND_PENDING`, `REFUNDED`, `CANCELLED_BY_CUSTOMER`
5. **Soft Delete (`GBR-13`)** `[Proposal]`:
   - Các thực thể lõi có liên kết lịch sử (`users`, `categories`, `brands`, `products`, `product_variants`, `warehouses`, `coupons`, `reviews`) sử dụng `deleted_at TIMESTAMPTZ NULL`.
   - Các ràng buộc duy nhất (ví dụ `slug`, `code`, `email`) áp dụng **Partial Unique Index** (`WHERE deleted_at IS NULL`) để dữ liệu đang hoạt động luôn duy nhất trong khi không bị xung đột với bản ghi đã xóa mềm.

### 1.4 Chân cắm dữ liệu nhẹ cho Phase 12 (DA/DS/AI — ADR-0001) `[Confirmed]`
Để sẵn sàng cho Phase 12 (`docs/ai_ml_spec.md`) mà **không làm phình hoặc phức tạp hóa V1.0**:
1. **Visual Search (`pgvector`)**: Bảng `product_images` lưu sẵn metadata nhẹ (`width`, `height`, `mime_type`, `file_size_bytes`, `is_embedding_indexed BOOLEAN NOT NULL DEFAULT FALSE`). Đến Phase 12 chỉ cần chạy 1 migration thêm cột `embedding vector(512)` và tạo HNSW Index trên Supabase `pgvector`, không cần sửa cấu trúc ảnh hay quy trình upload V1.0.
2. **ABSA Review (Phân tích cảm xúc theo khía cạnh)**: Bảng `reviews` có sẵn 2 cột nhẹ: `analysis_status VARCHAR(20) NOT NULL DEFAULT 'PENDING_AI'` (`PENDING_AI` | `SKIPPED` | `ANALYZED`) và `analyzed_at TIMESTAMPTZ NULL`.
3. **Anonymous Purchase Intent (Dự đoán ý định mua ẩn danh)**: Bảng `carts` lưu sẵn `anonymous_session_id UUID NULL` gắn với cookie phiên ẩn danh của khách. Bảng thu thập clickstream chi tiết (`user_events`) **không tạo ở V1.0** để tránh phình dung lượng DB sớm; sẽ được bổ sung độc lập ở Phase 12.

### 1.5 Quyết định tinh gọn bảng so với danh sách gợi ý ở Mục VIII (`file.md`) `[Proposal]`
| Bảng gợi ý trong `file.md` | Quyết định thiết kế V1.0 | Lý do thực tế (tránh overengineering) |
| :--- | :--- | :--- |
| `user_profiles` | **Gộp vào `users`** | Quan hệ 1-1 chặt và chỉ gồm 5 cột nhẹ (`full_name`, `phone`, `avatar_url`, `date_of_birth`, `gender`). Gộp giúp tránh JOIN thừa ở hầu hết mọi API. |
| `product_categories` | **Dùng `products.category_id` (1-N)** | V1.0 mỗi Product thuộc 1 Primary Category để giữ Breadcrumb SEO và báo cáo doanh thu theo danh mục rõ ràng (SRS Module 3). Nếu sau này cần đa danh mục, bổ sung bảng phụ sau không ảnh hưởng schema lõi. |
| `wishlists` + `wishlist_items` | **Gộp thành `wishlist_items`** | Mỗi Customer ở V1.0 chỉ có đúng 1 danh sách yêu thích (tối đa 200 Product). Tạo thêm bảng header `wishlists` là dư thừa. |
| `promotions` | **Chưa tạo ở V1.0** | ADR-0002 chốt V1.0 chỉ triển khai **Coupon** chuẩn (chưa làm Flash Sale / Auto-applied Promotion). Dùng `coupons` + `coupon_scopes` + `coupon_usages` là đủ sạch. |
| Bổ sung thiết yếu từ SRS | Thêm `user_sessions`, `auth_tokens`, `role_permissions`, `size_guides`, `variant_attribute_values`, `stocktakes`/`stocktake_items`, `return_requests`/`return_request_items`, `payment_webhook_logs`, `shipping_provinces`/`districts`/`wards`, `shipping_webhook_logs`, `notification_delivery_logs`, `banners`, `static_pages`. | Đáp ứng 100% các yêu cầu Refresh Token Rotation, địa giới GHN, Kiểm kê, Trả hàng 7 ngày, Webhook audit & CMS cơ bản đã chốt trong 7 file SRS. |

---

## 2. Sơ đồ ERD (Entity-Relationship Diagrams)

Để đảm bảo dễ đọc, không bị chồng chéo đường nối, ERD được trình bày qua **1 sơ đồ tổng quan toàn hệ thống** và **2 sơ đồ chi tiết** theo cụm nghiệp vụ.

### 2.1 ERD Tổng quan Hệ thống (10 Nhóm bảng)

```mermaid
erDiagram
    USERS ||--o{ USER_ROLES : "has (N-N via user_roles)"
    ROLES ||--o{ USER_ROLES : "assigned"
    ROLES ||--o{ ROLE_PERMISSIONS : "has (N-N via role_permissions)"
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : "granted"
    USERS ||--o{ USER_ADDRESSES : "owns (1-N)"
    USERS ||--o| CARTS : "has active (1-1)"
    USERS ||--o{ WISHLIST_ITEMS : "saves (1-N)"
    USERS ||--o{ ORDERS : "places (1-N)"
    USERS ||--o{ REVIEWS : "writes (1-N)"
    USERS ||--o{ NOTIFICATIONS : "receives (1-N)"
    USERS ||--o{ AUDIT_LOGS : "performs (1-N)"

    CATEGORIES ||--o{ CATEGORIES : "parent-child (1-N)"
    CATEGORIES ||--o{ PRODUCTS : "contains (1-N)"
    BRANDS ||--o{ PRODUCTS : "owns (1-N)"
    PRODUCTS ||--o{ PRODUCT_VARIANTS : "has SKUs (1-N)"
    PRODUCTS ||--o{ PRODUCT_IMAGES : "has media (1-N)"
    PRODUCTS ||--o{ WISHLIST_ITEMS : "saved in"
    PRODUCTS ||--o{ REVIEWS : "reviewed in"

    WAREHOUSES ||--o{ INVENTORY_ITEMS : "stores (1-N)"
    PRODUCT_VARIANTS ||--o{ INVENTORY_ITEMS : "tracked by (1-N)"
    PRODUCT_VARIANTS ||--o{ CART_ITEMS : "added to"
    PRODUCT_VARIANTS ||--o{ ORDER_ITEMS : "ordered in"

    CARTS ||--o{ CART_ITEMS : "contains (1-N)"
    ORDERS ||--|{ ORDER_ITEMS : "contains (1-N)"
    ORDERS ||--|| PAYMENTS : "paid via (1-1)"
    ORDERS ||--o{ SHIPMENTS : "has shipment (1-N history)"
    ORDERS ||--o| RETURN_REQUESTS : "may have (1-0..1)"
    ORDERS ||--o{ COUPON_USAGES : "applies (1-N)"
    COUPONS ||--o{ COUPON_USAGES : "consumed in (1-N)"
```

### 2.2 ERD Chi tiết — Nhóm Catalog, Attributes, Inventory & Cart

```mermaid
erDiagram
    CATEGORIES {
        uuid id PK
        uuid parent_id FK
        varchar name
        varchar slug UK
        int level
        int sort_order
    }
    BRANDS {
        uuid id PK
        varchar name
        varchar slug UK
    }
    SIZE_GUIDES {
        uuid id PK
        varchar name
        jsonb chart_data
    }
    PRODUCTS {
        uuid id PK
        uuid category_id FK
        uuid brand_id FK
        uuid size_guide_id FK
        varchar style_code UK
        varchar name
        varchar slug UK
        bigint base_price
        varchar status
        numeric avg_rating
        int review_count
    }
    ATTRIBUTES {
        uuid id PK
        varchar code UK
        varchar name
        varchar display_type
    }
    ATTRIBUTE_VALUES {
        uuid id PK
        uuid attribute_id FK
        varchar value
        varchar slug
        varchar hex_color
        int sort_order
    }
    PRODUCT_VARIANTS {
        uuid id PK
        uuid product_id FK
        varchar sku UK
        varchar attribute_signature
        bigint price_override
        int weight_grams
        boolean is_default
        boolean is_active
    }
    VARIANT_ATTRIBUTE_VALUES {
        uuid variant_id PK,FK
        uuid attribute_value_id PK,FK
    }
    PRODUCT_IMAGES {
        uuid id PK
        uuid product_id FK
        uuid color_attribute_value_id FK
        varchar image_url
        boolean is_primary
        boolean is_embedding_indexed
    }
    WAREHOUSES {
        uuid id PK
        varchar code UK
        varchar name
        boolean is_default
        int ghn_district_id
        varchar ghn_ward_code
    }
    INVENTORY_ITEMS {
        uuid id PK
        uuid warehouse_id FK
        uuid variant_id FK
        int on_hand_qty
        int reserved_qty
        int sold_qty
        int available_qty
        int version
    }
    STOCK_RESERVATIONS {
        uuid id PK
        uuid order_id FK
        uuid warehouse_id FK
        uuid variant_id FK
        int qty
        varchar status
        timestamptz expires_at
    }
    INVENTORY_TRANSACTIONS {
        bigint id PK
        uuid warehouse_id FK
        uuid variant_id FK
        varchar type
        int qty_change
        int on_hand_after
        int reserved_after
    }
    CARTS {
        uuid id PK
        uuid user_id FK
        uuid anonymous_session_id UK
        varchar status
    }
    CART_ITEMS {
        uuid id PK
        uuid cart_id FK
        uuid variant_id FK
        int quantity
        bigint unit_price_at_added
        boolean is_selected
    }

    CATEGORIES ||--o{ CATEGORIES : "parent"
    CATEGORIES ||--o{ PRODUCTS : "has"
    BRANDS ||--o{ PRODUCTS : "has"
    SIZE_GUIDES ||--o{ PRODUCTS : "guides"
    PRODUCTS ||--|{ PRODUCT_VARIANTS : "has"
    PRODUCTS ||--o{ PRODUCT_IMAGES : "has"
    ATTRIBUTES ||--|{ ATTRIBUTE_VALUES : "defines"
    ATTRIBUTE_VALUES ||--o{ PRODUCT_IMAGES : "color media"
    PRODUCT_VARIANTS ||--o{ VARIANT_ATTRIBUTE_VALUES : "N-N"
    ATTRIBUTE_VALUES ||--o{ VARIANT_ATTRIBUTE_VALUES : "N-N"
    WAREHOUSES ||--o{ INVENTORY_ITEMS : "holds"
    PRODUCT_VARIANTS ||--o{ INVENTORY_ITEMS : "stocked in"
    WAREHOUSES ||--o{ STOCK_RESERVATIONS : "reserves"
    PRODUCT_VARIANTS ||--o{ STOCK_RESERVATIONS : "reserved"
    WAREHOUSES ||--o{ INVENTORY_TRANSACTIONS : "ledger"
    PRODUCT_VARIANTS ||--o{ INVENTORY_TRANSACTIONS : "ledger"
    CARTS ||--o{ CART_ITEMS : "contains"
    PRODUCT_VARIANTS ||--o{ CART_ITEMS : "in cart"
```

### 2.3 ERD Chi tiết — Nhóm Order, Payment, Shipping, Return, Coupon & Review

```mermaid
erDiagram
    ORDERS {
        uuid id PK
        varchar order_code UK
        uuid user_id FK
        uuid warehouse_id FK
        varchar order_status
        varchar payment_status
        varchar shipment_status
        varchar return_status
        bigint grand_total
        uuid idempotency_key UK
        jsonb shipping_address_snapshot
    }
    ORDER_ITEMS {
        uuid id PK
        uuid order_id FK
        uuid product_id FK
        uuid variant_id FK
        varchar sku_snapshot
        varchar product_name_snapshot
        varchar variant_label_snapshot
        bigint unit_price_snapshot
        int quantity
        bigint allocated_discount
    }
    ORDER_STATUS_HISTORY {
        bigint id PK
        uuid order_id FK
        varchar axis
        varchar from_status
        varchar to_status
        uuid actor_id FK
    }
    RETURN_REQUESTS {
        uuid id PK
        varchar return_code UK
        uuid order_id FK
        uuid user_id FK
        varchar status
        bigint calculated_refund_amount
    }
    RETURN_REQUEST_ITEMS {
        uuid id PK
        uuid return_request_id FK
        uuid order_item_id FK
        int return_qty
        varchar inspection_result
    }
    PAYMENTS {
        uuid id PK
        uuid order_id PK,FK
        varchar method
        varchar status
        bigint amount
        bigint total_refunded_amount
        varchar reconciliation_status
    }
    PAYMENT_TRANSACTIONS {
        uuid id PK
        uuid payment_id FK
        varchar gateway
        varchar app_trans_id UK
        varchar gateway_transaction_id
        varchar status
        bigint amount
    }
    REFUNDS {
        uuid id PK
        uuid payment_id FK
        uuid return_request_id FK
        uuid idempotency_key UK
        varchar channel
        bigint amount
        varchar status
    }
    SHIPMENTS {
        uuid id PK
        uuid order_id FK
        varchar carrier
        varchar tracking_code UK
        varchar status
        bigint cod_amount
        bigint actual_carrier_fee
    }
    SHIPMENT_TRACKING_EVENTS {
        bigint id PK
        uuid shipment_id FK
        varchar carrier_status
        varchar mapped_status
        timestamptz occurred_at
    }
    COUPONS {
        uuid id PK
        varchar code UK
        varchar discount_type
        bigint discount_value
        int max_uses
        int used_count
    }
    COUPON_SCOPES {
        uuid id PK
        uuid coupon_id FK
        varchar target_type
        uuid target_id
    }
    COUPON_USAGES {
        uuid id PK
        uuid coupon_id FK
        uuid user_id FK
        uuid order_id FK
        varchar status
        bigint discount_amount
    }
    REVIEWS {
        uuid id PK
        uuid product_id FK
        uuid variant_id FK
        uuid order_id FK
        uuid user_id FK
        smallint rating
        varchar status
        varchar analysis_status
    }
    REVIEW_IMAGES {
        uuid id PK
        uuid review_id FK
        varchar image_url
        smallint sort_order
    }

    ORDERS ||--|{ ORDER_ITEMS : "has lines"
    ORDERS ||--o{ ORDER_STATUS_HISTORY : "audit trail"
    ORDERS ||--o| RETURN_REQUESTS : "1-0..1"
    RETURN_REQUESTS ||--|{ RETURN_REQUEST_ITEMS : "items"
    ORDER_ITEMS ||--o{ RETURN_REQUEST_ITEMS : "references"
    ORDERS ||--|| PAYMENTS : "1-1"
    PAYMENTS ||--o{ PAYMENT_TRANSACTIONS : "attempts"
    PAYMENTS ||--o{ REFUNDS : "refunds"
    RETURN_REQUESTS ||--o| REFUNDS : "triggers"
    ORDERS ||--o{ SHIPMENTS : "fulfilled by"
    SHIPMENTS ||--o{ SHIPMENT_TRACKING_EVENTS : "timeline"
    COUPONS ||--o{ COUPON_SCOPES : "targets"
    COUPONS ||--o{ COUPON_USAGES : "usages"
    ORDERS ||--o{ COUPON_USAGES : "applied"
    ORDERS ||--o{ REVIEWS : "verified by"
    REVIEWS ||--o{ REVIEW_IMAGES : "attachments"
```

---

## 3. Data Dictionary Chi tiết (10 Nhóm Bảng)

Mỗi bảng trình bày đầy đủ 11 thuộc tính yêu cầu theo Mục VIII của `file.md`: Tên bảng, Mục đích, Trường dữ liệu, Kiểu dữ liệu, PK, FK, Unique, Not Null, Default, Index (kèm lý do truy vấn thực tế), và Quan hệ.

---

### NHÓM 1: NGƯỜI DÙNG & PHÂN QUYỀN (USERS & RBAC)

#### 1.1 Bảng `users`
- **Mục đích:** Lưu trữ thông tin định danh, xác thực (Email/Password & Google OAuth2) và hồ sơ cơ bản cho cả **Customer** và 5 vai trò Nhân viên quản trị.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` sinh từ ứng dụng |
| `email` | `VARCHAR(255)` | — | Partial* | Yes | — | Chuẩn hóa lowercase; Unique khi `deleted_at IS NULL` |
| `password_hash` | `VARCHAR(255)` | — | No | No | `NULL` | Argon2id/bcrypt; `NULL` nếu tạo từ Google OAuth2 chưa đặt MK |
| `google_id` | `VARCHAR(128)` | — | Partial* | No | `NULL` | Google `sub` ID; Unique khi `google_id IS NOT NULL AND deleted_at IS NULL` |
| `full_name` | `VARCHAR(120)` | — | No | Yes | — | Họ tên hiển thị |
| `phone` | `VARCHAR(20)` | — | No | No | `NULL` | SĐT VN chuẩn `0xxxxxxxxx` |
| `avatar_url` | `VARCHAR(500)` | — | No | No | `NULL` | URL ảnh đại diện trên Cloudinary (`StorageProvider`) hoặc Google |
| `date_of_birth` | `DATE` | — | No | No | `NULL` | Ngày sinh (tùy chọn) |
| `gender` | `VARCHAR(15)` | — | No | No | `NULL` | `CHECK (gender IN ('MALE','FEMALE','OTHER'))` |
| `status` | `VARCHAR(30)` | — | No | Yes | `'PENDING_VERIFICATION'` | `CHECK (status IN ('PENDING_VERIFICATION','ACTIVE','LOCKED'))` |
| `lock_reason` | `VARCHAR(500)` | — | No | No | `NULL` | Lý do khóa tài khoản (bắt buộc khi Admin khóa) |
| `email_verified_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm xác thực Email |
| `token_version` | `INTEGER` | — | No | Yes | `1` | Tăng +1 khi đổi MK / đăng xuất tất cả thiết bị / khóa TK |
| `last_login_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm đăng nhập gần nhất |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `deleted_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Soft Delete |

- **Indexes:**
  - `uq_users_email_active`: `UNIQUE (email) WHERE deleted_at IS NULL` — Tra cứu nhanh khi đăng nhập, chống trùng Email đang hoạt động.
  - `uq_users_google_id_active`: `UNIQUE (google_id) WHERE google_id IS NOT NULL AND deleted_at IS NULL` — Tra cứu OAuth2 callback tức thời.
  - `idx_users_status_created`: `BTREE (status, created_at DESC) WHERE deleted_at IS NULL` — Phục vụ trang Admin lọc danh sách tài khoản theo trạng thái & sắp xếp mới nhất.
  - `idx_users_phone`: `BTREE (phone) WHERE phone IS NOT NULL AND deleted_at IS NULL` — Phục vụ CSKH tìm Customer theo SĐT.
- **Quan hệ:** 1-N với `user_sessions`, `auth_tokens`, `user_addresses`, `wishlist_items`, `orders`, `reviews`, `notifications`, `audit_logs`, `coupon_usages`; 1-0..1 với `carts`; N-N với `roles` qua `user_roles`.

---

#### 1.2 Bảng `user_sessions`
- **Mục đích:** Quản lý phiên đăng nhập theo thiết bị, hỗ trợ **Refresh Token Rotation**, **Reuse Detection** (phát hiện đánh cắp token theo `family_id`) và đăng xuất 1 / tất cả thiết bị (`UC-01-05`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `session_id` nhúng trong JWT payload |
| `user_id` | `UUID` | FK (`users.id`) | No | Yes | — | `ON DELETE CASCADE` |
| `family_id` | `UUID` | — | No | Yes | — | Gom nhóm chuỗi rotation cùng 1 lần login |
| `refresh_token_hash` | `CHAR(64)` | — | Yes | Yes | — | Hash SHA-256 của Refresh Token |
| `status` | `VARCHAR(20)` | — | No | Yes | `'ACTIVE'` | `CHECK (status IN ('ACTIVE','ROTATED','REVOKED','COMPROMISED'))` |
| `rotated_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Hỗ trợ grace period 5s cho race condition mạng |
| `ip_address` | `INET` | — | No | No | `NULL` | IP tạo phiên |
| `user_agent` | `VARCHAR(500)` | — | No | No | `NULL` | Trình duyệt / thiết bị |
| `expires_at` | `TIMESTAMPTZ` | — | No | Yes | — | +7 ngày hoặc +30 ngày (Remember me) |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_user_sessions_token_hash`: `UNIQUE (refresh_token_hash)` — Tra cứu O(log N) khi gọi `POST /auth/refresh`.
  - `idx_user_sessions_user_status`: `BTREE (user_id, status)` — Thu hồi toàn bộ phiên khi đổi MK / khóa tài khoản / logout all.
  - `idx_user_sessions_family_id`: `BTREE (family_id)` — Thu hồi toàn bộ chuỗi phiên khi phát hiện Reuse Detection.
- **Quan hệ:** N-1 với `users`.

---

#### 1.3 Bảng `auth_tokens`
- **Mục đích:** Lưu token dùng 1 lần (hash SHA-256) cho xác thực Email (`EMAIL_VERIFY`, 24h) và đặt lại mật khẩu (`PASSWORD_RESET`, 15 phút).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `user_id` | `UUID` | FK (`users.id`) | No | Yes | — | `ON DELETE CASCADE` |
| `token_type` | `VARCHAR(30)` | — | No | Yes | — | `CHECK (token_type IN ('EMAIL_VERIFY','PASSWORD_RESET'))` |
| `token_hash` | `CHAR(64)` | — | Yes | Yes | — | SHA-256 của raw token 256-bit |
| `expires_at` | `TIMESTAMPTZ` | — | No | Yes | — | Hạn sử dụng token |
| `used_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Khác `NULL` nghĩa là đã tiêu thụ hoặc bị vô hiệu hóa |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_auth_tokens_hash`: `UNIQUE (token_hash)` — Xác minh token khi user bấm link.
  - `idx_auth_tokens_user_type`: `BTREE (user_id, token_type) WHERE used_at IS NULL` — Vô hiệu hóa token cũ khi user yêu cầu gửi lại.
- **Quan hệ:** N-1 với `users`.

---

#### 1.4 Bảng `user_addresses`
- **Mục đích:** Sổ địa chỉ giao hàng của **Customer** (tối đa 10 địa chỉ/user), khớp GHN theo mode địa chỉ. V1.0 mặc định 2 cấp (`province_id`, `ward_code`); legacy 3 cấp có thể lưu thêm `district_id` khi fallback.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `user_id` | `UUID` | FK (`users.id`) | No | Yes | — | `ON DELETE CASCADE` |
| `recipient_name` | `VARCHAR(120)` | — | No | Yes | — | Tên người nhận hàng |
| `recipient_phone` | `VARCHAR(20)` | — | No | Yes | — | SĐT người nhận |
| `province_id` | `INTEGER` | FK (`shipping_provinces.id`) | No | Yes | — | Mã Tỉnh/TP GHN |
| `district_id` | `INTEGER` | FK (`shipping_districts.id`) | No | No | `NULL` | Mã Quận/Huyện GHN (chỉ mode legacy 3 cấp) |
| `ward_code` | `VARCHAR(20)` | FK (`shipping_wards.code`) | No | Yes | — | Mã Phường/Xã GHN (mode 2 cấp dùng trực tiếp với province) |
| `street_address` | `VARCHAR(255)` | — | No | Yes | — | Số nhà, tên đường, tòa nhà |
| `address_type` | `VARCHAR(20)` | — | No | Yes | `'HOME'` | `CHECK (address_type IN ('HOME','OFFICE'))` |
| `is_default` | `BOOLEAN` | — | No | Yes | `FALSE` | Tối đa 1 địa chỉ mặc định/Customer |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_user_addresses_user_id`: `BTREE (user_id, is_default DESC, updated_at DESC)` — Tải sổ địa chỉ tại trang Tài khoản & Checkout.
  - `uq_user_addresses_default_per_user`: `UNIQUE (user_id) WHERE is_default = TRUE` — Đảm bảo cứng ở tầng DB mỗi Customer chỉ có tối đa 1 địa chỉ mặc định.
- **Quan hệ:** N-1 với `users`, `shipping_provinces`, `shipping_wards` (và `shipping_districts` khi legacy 3 cấp).

---

#### 1.5 Bảng `roles`, `permissions`, `role_permissions`, `user_roles` (Cụm RBAC)
- **Mục đích:** Triển khai phân quyền 6 vai trò gốc (`SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`, `CUSTOMER`) và tập quyền hạt mịn (Permission Key) theo `spec.md`.

**Bảng `roles`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `code` | `VARCHAR(50)` | — | Yes | Yes | — | Ví dụ: `SUPER_ADMIN`, `ADMIN`, `CUSTOMER` |
| `name` | `VARCHAR(100)` | — | No | Yes | — | Tên hiển thị tiếng Việt |
| `description` | `VARCHAR(300)` | — | No | No | `NULL` | Mô tả trách nhiệm |
| `is_system` | `BOOLEAN` | — | No | Yes | `FALSE` | `TRUE` với 6 role gốc (cấm xóa) |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

**Bảng `permissions`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `key` | `VARCHAR(100)` | — | Yes | Yes | — | Ví dụ: `orders.confirm`, `inventory.adjust`, `audit_logs.export` |
| `module` | `VARCHAR(50)` | — | No | Yes | — | Nhóm module (`users`, `catalog`, `orders`, `inventory`...) |
| `description` | `VARCHAR(300)` | — | No | No | `NULL` | Mô tả quyền |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

**Bảng `role_permissions` (N-N giữa `roles` và `permissions`):**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `role_id` | `UUID` | PK, FK (`roles.id`) | Composite PK | Yes | — | `ON DELETE CASCADE` |
| `permission_id` | `UUID` | PK, FK (`permissions.id`) | Composite PK | Yes | — | `ON DELETE CASCADE` |

**Bảng `user_roles` (N-N giữa `users` và `roles`):**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `user_id` | `UUID` | PK, FK (`users.id`) | Composite PK | Yes | — | `ON DELETE CASCADE` |
| `role_id` | `UUID` | PK, FK (`roles.id`) | Composite PK | Yes | — | `ON DELETE RESTRICT` |
| `assigned_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | Người gán quyền |
| `assigned_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_roles_code`: `UNIQUE (code)` — Kiểm tra role theo code.
  - `uq_permissions_key`: `UNIQUE (key)` — Nạp permission vào cache in-process (và dùng cho `PermissionsGuard`).
  - `idx_user_roles_role_id`: `BTREE (role_id)` — Đếm/liệt kê nhân viên theo vai trò trên màn hình Admin.
- **Quan hệ:** `users` N-N `roles` (qua `user_roles`); `roles` N-N `permissions` (qua `role_permissions`).

---

### NHÓM 2: DANH MỤC, SẢN PHẨM, BIẾN THỂ & THUỘC TÍNH (CATALOG)

#### 2.1 Bảng `categories`
- **Mục đích:** Cây danh mục **Category** cha–con đa cấp không hard-code, dùng cho điều hướng, Breadcrumb SEO, lọc sản phẩm và phạm vi Coupon.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `parent_id` | `UUID` | FK (`categories.id`) | No | No | `NULL` | `NULL` = danh mục gốc (Root); `ON DELETE RESTRICT` |
| `name` | `VARCHAR(120)` | — | No | Yes | — | Tên danh mục (vd: "Thời trang nam", "Áo thun") |
| `slug` | `VARCHAR(150)` | — | Partial* | Yes | — | Unique khi `deleted_at IS NULL` |
| `description` | `TEXT` | — | No | No | `NULL` | Mô tả SEO danh mục |
| `image_url` | `VARCHAR(500)` | — | No | No | `NULL` | Ảnh đại diện danh mục trên Cloudinary (`StorageProvider`) |
| `level` | `SMALLINT` | — | No | Yes | `0` | Cấp độ cây (`0`, `1`, `2`...); `CHECK (level >= 0)` |
| `materialized_path` | `VARCHAR(500)` | — | No | Yes | `'/'` | Đường dẫn ID dạng `/root_id/child_id/` giúp query toàn bộ cây con cực nhanh bằng `LIKE` |
| `sort_order` | `INTEGER` | — | No | Yes | `0` | Thứ tự hiển thị trên menu |
| `is_active` | `BOOLEAN` | — | No | Yes | `TRUE` | Ẩn/hiện trên Storefront |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `deleted_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Soft Delete |

- **Indexes:**
  - `uq_categories_slug_active`: `UNIQUE (slug) WHERE deleted_at IS NULL` — Truy cập `/categories/[slug]`.
  - `idx_categories_parent_sort`: `BTREE (parent_id, sort_order) WHERE deleted_at IS NULL` — Dựng cây menu Storefront.
  - `idx_categories_path_pattern`: `BTREE (materialized_path text_pattern_ops) WHERE deleted_at IS NULL` — Truy vấn nhanh toàn bộ Category con khi lọc sản phẩm theo danh mục cha hoặc áp Coupon `SPECIFIC_CATEGORIES`.
- **Quan hệ:** Tự tham chiếu 1-N (`parent_id` → `id`); 1-N với `products`.

---

#### 2.2 Bảng `brands`
- **Mục đích:** Quản lý danh mục Thương hiệu gán cho **Product** và phục vụ bộ lọc Storefront.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `name` | `VARCHAR(120)` | — | Partial* | Yes | — | Tên thương hiệu |
| `slug` | `VARCHAR(150)` | — | Partial* | Yes | — | Slug SEO |
| `logo_url` | `VARCHAR(500)` | — | No | No | `NULL` | Logo trên Cloudinary (`StorageProvider`) |
| `is_active` | `BOOLEAN` | — | No | Yes | `TRUE` | Ẩn/hiện |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `deleted_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Soft Delete |

- **Indexes:**
  - `uq_brands_slug_active`: `UNIQUE (slug) WHERE deleted_at IS NULL` — Chống trùng slug & lọc theo thương hiệu.
- **Quan hệ:** 1-N với `products`.

---

#### 2.3 Bảng `size_guides`
- **Mục đích:** Lưu mẫu bảng hướng dẫn chọn size tái sử dụng (bảng thông số chiều cao/cân nặng/số đo hoặc ảnh minh họa) để gán cho **Product** (`FR-PRD-07`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `name` | `VARCHAR(150)` | — | No | Yes | — | Ví dụ: "Bảng size Áo thun Unisex Form rộng" |
| `chart_data` | `JSONB` | — | No | No | `NULL` | Cấu trúc cột & dòng thông số đo |
| `image_url` | `VARCHAR(500)` | — | No | No | `NULL` | Ảnh hướng dẫn đo size (tùy chọn) |
| `notes` | `TEXT` | — | No | No | `NULL` | Ghi chú độ co giãn / cách chọn |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:** PK trên `id` (bảng nhỏ vài chục mẫu, không cần index phụ).
- **Quan hệ:** 1-N với `products`.

---

#### 2.4 Bảng `products`
- **Mục đích:** Lưu thực thể **Product** ở mức khái niệm (mẫu thiết kế thời trang), chứa thông tin chung, giá cơ sở, trường tìm kiếm tiếng Việt và chỉ số tổng hợp đánh giá (denormalized có kiểm soát).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `category_id` | `UUID` | FK (`categories.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `brand_id` | `UUID` | FK (`brands.id`) | No | No | `NULL` | `ON DELETE SET NULL` |
| `size_guide_id` | `UUID` | FK (`size_guides.id`) | No | No | `NULL` | `ON DELETE SET NULL` |
| `style_code` | `VARCHAR(50)` | — | Partial* | Yes | — | Mã mẫu chuẩn IN HOA `[A-Z0-9-_]`, Unique khi `deleted_at IS NULL` |
| `name` | `VARCHAR(200)` | — | No | Yes | — | Tên sản phẩm |
| `slug` | `VARCHAR(220)` | — | Partial* | Yes | — | Đường dẫn SEO `/products/[slug]`, Unique khi `deleted_at IS NULL` |
| `description` | `TEXT` | — | No | No | `NULL` | Mô tả chi tiết (HTML/MD đã sanitize) |
| `material` | `VARCHAR(150)` | — | No | No | `NULL` | Chất liệu (vd: "100% Cotton 250gsm") — dùng cho bộ lọc |
| `fit_style` | `VARCHAR(100)` | — | No | No | `NULL` | Kiểu dáng (Regular, Oversize, Slim Fit...) |
| `care_instructions` | `TEXT` | — | No | No | `NULL` | Hướng dẫn giặt ủi / bảo quản |
| `video_url` | `VARCHAR(500)` | — | No | No | `NULL` | Video ngắn (tùy chọn) |
| `base_price` | `BIGINT` | — | No | Yes | — | Giá bán cơ sở (VND); `CHECK (base_price >= 1000)` |
| `base_compare_at_price` | `BIGINT` | — | No | No | `NULL` | Giá gốc niêm yết; `CHECK (base_compare_at_price IS NULL OR base_compare_at_price >= base_price)` |
| `min_price` | `BIGINT` | — | No | Yes | `0` | Denormalized: giá thấp nhất trong các Variant `is_active` (phục vụ filter/sort giá PLP) |
| `max_price` | `BIGINT` | — | No | Yes | `0` | Denormalized: giá cao nhất trong các Variant `is_active` |
| `total_sold` | `INTEGER` | — | No | Yes | `0` | Denormalized: tổng lượt bán (phục vụ sort "Bán chạy") |
| `avg_rating` | `NUMERIC(3,2)` | — | No | Yes | `0.00` | Denormalized: điểm trung bình review `VISIBLE`; `CHECK (avg_rating >= 0 AND avg_rating <= 5)` |
| `review_count` | `INTEGER` | — | No | Yes | `0` | Denormalized: số lượng review `VISIBLE`; `CHECK (review_count >= 0)` |
| `status` | `VARCHAR(20)` | — | No | Yes | `'DRAFT'` | `CHECK (status IN ('DRAFT','ACTIVE','HIDDEN','ARCHIVED'))` |
| `search_text` | `TEXT` | — | No | Yes | `''` | Chuỗi không dấu (`unaccent(lower(name || ' ' || style_code || ' ' || coalesce(material,'')))`) đồng bộ khi lưu |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `deleted_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Soft Delete |

- **Indexes:**
  - `uq_products_slug_active`: `UNIQUE (slug) WHERE deleted_at IS NULL` — Tải trang chi tiết `/products/[slug]`.
  - `uq_products_style_code_active`: `UNIQUE (style_code) WHERE deleted_at IS NULL` — Chống trùng mã mẫu.
  - `idx_products_cat_status_created`: `BTREE (category_id, status, created_at DESC) WHERE deleted_at IS NULL` — Danh sách sản phẩm theo Category sắp xếp mới nhất.
  - `idx_products_status_min_price`: `BTREE (status, min_price) WHERE deleted_at IS NULL` — Lọc theo khoảng giá & sắp xếp giá tăng/giảm trên PLP.
  - `idx_products_status_sold`: `BTREE (status, total_sold DESC) WHERE deleted_at IS NULL` — Sắp xếp "Bán chạy nhất" trên Trang chủ & PLP.
  - `idx_products_brand_status`: `BTREE (brand_id, status) WHERE brand_id IS NOT NULL AND deleted_at IS NULL` — Lọc theo Thương hiệu.
  - `idx_products_search_trgm`: `GIN (search_text gin_trgm_ops) WHERE status = 'ACTIVE' AND deleted_at IS NULL` — Tìm kiếm tiếng Việt không dấu & gõ sai nhẹ (`pg_trgm`) trên toàn Catalog.
- **Quan hệ:** N-1 với `categories`, `brands`, `size_guides`; 1-N với `product_variants`, `product_images`, `wishlist_items`, `reviews`, `order_items`.

---

#### 2.5 Bảng `attributes` & `attribute_values`
- **Mục đích:** Định nghĩa thuộc tính động (Màu sắc, Kích thước...) không hard-code trong mã nguồn (`FR-PRD-04`).

**Bảng `attributes`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `code` | `VARCHAR(50)` | — | Yes | Yes | — | Ví dụ: `color`, `size` |
| `name` | `VARCHAR(100)` | — | No | Yes | — | Ví dụ: "Màu sắc", "Kích thước" |
| `display_type` | `VARCHAR(30)` | — | No | Yes | `'TEXT_PILL'` | `CHECK (display_type IN ('COLOR_SWATCH','TEXT_PILL'))` |
| `is_filterable` | `BOOLEAN` | — | No | Yes | `TRUE` | Hiển thị ở bộ lọc Storefront |
| `sort_order` | `INTEGER` | — | No | Yes | `0` | Thứ tự hiển thị |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

**Bảng `attribute_values`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `attribute_id` | `UUID` | FK (`attributes.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `value` | `VARCHAR(100)` | — | Composite* | Yes | — | Ví dụ: "Đen", "Xanh Navy", "M", "XXL" |
| `slug` | `VARCHAR(100)` | — | Composite* | Yes | — | Dùng làm query param filter `?color=den&size=m` |
| `code` | `VARCHAR(20)` | — | No | Yes | — | Mã viết tắt sinh SKU tự động (vd: `DEN`, `TRG`, `M`, `XL`) |
| `hex_color` | `CHAR(7)` | — | No | No | `NULL` | Mã màu HEX `#000000` (cho `COLOR_SWATCH`) |
| `sort_order` | `INTEGER` | — | No | Yes | `0` | Sắp xếp `XS → S → M → L → XL → XXL` |
| `is_active` | `BOOLEAN` | — | No | Yes | `TRUE` | Ngừng dùng cho SP mới nhưng giữ lịch sử SP cũ |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_attribute_values_attr_slug`: `UNIQUE (attribute_id, slug)` — Chống trùng giá trị trong cùng thuộc tính & tra cứu filter nhanh.
  - `idx_attribute_values_attr_sort`: `BTREE (attribute_id, sort_order)` — Hiển thị danh sách màu/size đúng thứ tự chuẩn.
- **Quan hệ:** `attributes` 1-N `attribute_values`; `attribute_values` N-N `product_variants` (qua `variant_attribute_values`); `attribute_values` 1-N `product_images` (theo màu).

---

#### 2.6 Bảng `product_variants` & `variant_attribute_values`
- **Mục đích:** Biểu diễn từng **Variant / SKU** cụ thể có thể định giá, đặt mua và quản lý tồn kho độc lập. Mọi **Product** bắt buộc có tối thiểu 1 **Variant** (`GBR-03`).

**Bảng `product_variants`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` (được tham chiếu như `variant_id` / `sku_id`) |
| `product_id` | `UUID` | FK (`products.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `sku` | `VARCHAR(64)` | — | Partial* | Yes | — | Mã **SKU** IN HOA `[A-Z0-9-_]`, Unique toàn cục khi `deleted_at IS NULL` |
| `variant_label` | `VARCHAR(150)` | — | No | Yes | `'Mặc định'` | Nhãn hiển thị ghép sẵn (vd: `"Đen / M"`, `"Be"`, `"Mặc định"`) |
| `attribute_signature` | `VARCHAR(255)` | — | Composite* | Yes | `'DEFAULT'` | Chuỗi canonical các `attribute_value_id` đã sort (vd: `uuid1|uuid2` hoặc `'DEFAULT'`) để đảm bảo không trùng tổ hợp thuộc tính trong cùng Product (`BR-PRD-02`) |
| `price_override` | `BIGINT` | — | No | No | `NULL` | Giá bán riêng (VND); `NULL` = kế thừa `products.base_price`; `CHECK (price_override IS NULL OR price_override >= 1000)` |
| `compare_at_price_override` | `BIGINT` | — | No | No | `NULL` | Giá gốc riêng (VND); `NULL` = kế thừa `products.base_compare_at_price` |
| `weight_grams` | `INTEGER` | — | No | Yes | `300` | Khối lượng đóng gói tính phí GHN; `CHECK (weight_grams BETWEEN 10 AND 30000)` |
| `is_default` | `BOOLEAN` | — | No | Yes | `FALSE` | Đánh dấu biến thể mặc định hiển thị đầu tiên |
| `is_active` | `BOOLEAN` | — | No | Yes | `TRUE` | Bật/tắt kinh doanh độc lập theo SKU |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `deleted_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Soft Delete |

**Bảng `variant_attribute_values` (N-N):**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `variant_id` | `UUID` | PK, FK (`product_variants.id`) | Composite PK | Yes | — | `ON DELETE CASCADE` |
| `attribute_value_id` | `UUID` | PK, FK (`attribute_values.id`) | Composite PK | Yes | — | `ON DELETE RESTRICT` |

- **Indexes:**
  - `uq_product_variants_sku_active`: `UNIQUE (sku) WHERE deleted_at IS NULL` — Đảm bảo tính duy nhất toàn cục của SKU & tìm kiếm chính xác theo mã SKU.
  - `uq_product_variants_prod_sig`: `UNIQUE (product_id, attribute_signature) WHERE deleted_at IS NULL` — Chặn tạo trùng 2 Variant cùng tổ hợp thuộc tính trong 1 Product.
  - `idx_product_variants_product_active`: `BTREE (product_id, is_active) WHERE deleted_at IS NULL` — Tải danh sách Variant trên trang PDP.
  - `idx_product_variants_sku_trgm`: `GIN (sku gin_trgm_ops) WHERE deleted_at IS NULL` — Tìm kiếm theo tiền tố/một phần mã SKU.
  - `idx_vav_attr_value_variant`: `BTREE (attribute_value_id, variant_id)` — Tối ưu bộ lọc Storefront theo Màu sắc / Kích thước (`WHERE attribute_value_id IN (...)`).
- **Quan hệ:** N-1 với `products`; N-N với `attribute_values`; 1-N với `inventory_items`, `stock_reservations`, `inventory_transactions`, `cart_items`, `order_items`, `reviews`.

---

#### 2.7 Bảng `product_images`
- **Mục đích:** Quản lý thư viện ảnh của **Product** qua `StorageProvider` (Cloudinary ở V1.0), hỗ trợ gắn ảnh theo màu sắc và chứa chân cắm metadata nhẹ cho **Phase 12 AI Visual Search (`pgvector`)**.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `product_id` | `UUID` | FK (`products.id`) | No | Yes | — | `ON DELETE CASCADE` |
| `color_attribute_value_id` | `UUID` | FK (`attribute_values.id`) | No | No | `NULL` | Gắn ảnh theo màu (`NULL` = ảnh chung của Product) |
| `object_key` | `VARCHAR(500)` | — | No | Yes | — | Public ID/object key trên Cloudinary (phục vụ xóa file khi dọn rác qua `StorageProvider`) |
| `image_url` | `VARCHAR(500)` | — | No | Yes | — | URL CDN công khai |
| `alt_text` | `VARCHAR(255)` | — | No | No | `NULL` | Mô tả SEO & Accessibility |
| `sort_order` | `SMALLINT` | — | No | Yes | `0` | Thứ tự hiển thị trong gallery |
| `is_primary` | `BOOLEAN` | — | No | Yes | `FALSE` | Ảnh đại diện chính của Product |
| `width` | `INTEGER` | — | No | No | `NULL` | Metadata nhẹ (Phase 12 & CLS optimization) |
| `height` | `INTEGER` | — | No | No | `NULL` | Metadata nhẹ |
| `mime_type` | `VARCHAR(50)` | — | No | No | `NULL` | `image/webp`, `image/jpeg`, `image/png` |
| `file_size_bytes` | `INTEGER` | — | No | No | `NULL` | Dung lượng file (bytes) |
| `is_embedding_indexed` | `BOOLEAN` | — | No | Yes | `FALSE` | Chân cắm Phase 12 (`pgvector` batch job) |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_product_images_product_sort`: `BTREE (product_id, is_primary DESC, sort_order ASC)` — Tải gallery ảnh trên PDP & ảnh đại diện trên PLP.
  - `uq_product_images_primary_per_product`: `UNIQUE (product_id) WHERE is_primary = TRUE` — Đảm bảo mỗi Product chỉ có tối đa 1 ảnh chính (`BR-PRD-06`).
- **Quan hệ:** N-1 với `products`, `attribute_values`.

---

### NHÓM 3: KHO HÀNG & TỒN KHO (INVENTORY & WAREHOUSE)

#### 3.1 Bảng `warehouses`
- **Mục đích:** Quản lý địa điểm vật lý lưu trữ **SKU** và điểm lấy hàng cho **GHN**. V1.0 vận hành 1 kho mặc định (`is_default = TRUE`), schema sẵn sàng mở rộng đa kho (`BR-INV-12`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `code` | `VARCHAR(30)` | — | Partial* | Yes | — | Ví dụ: `WH-HCM-01` |
| `name` | `VARCHAR(150)` | — | No | Yes | — | Tên kho (vd: "Kho Trung Tâm TP.HCM") |
| `contact_name` | `VARCHAR(120)` | — | No | Yes | — | Người phụ trách giao nhận |
| `contact_phone` | `VARCHAR(20)` | — | No | Yes | — | SĐT liên hệ cho shipper GHN |
| `province_id` | `INTEGER` | FK (`shipping_provinces.id`) | No | Yes | — | Mã Tỉnh/TP GHN |
| `district_id` | `INTEGER` | FK (`shipping_districts.id`) | No | No | `NULL` | Mã Quận/Huyện GHN (chỉ mode legacy 3 cấp; nullable ở mode 2 cấp default) |
| `ward_code` | `VARCHAR(20)` | FK (`shipping_wards.code`) | No | Yes | — | Mã Phường/Xã GHN (mode 2 cấp default) |
| `street_address` | `VARCHAR(255)` | — | No | Yes | — | Địa chỉ chi tiết kho |
| `is_default` | `BOOLEAN` | — | No | Yes | `FALSE` | Kho mặc định V1.0 |
| `is_active` | `BOOLEAN` | — | No | Yes | `TRUE` | Trạng thái hoạt động |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `deleted_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Soft Delete |

- **Indexes:**
  - `uq_warehouses_code_active`: `UNIQUE (code) WHERE deleted_at IS NULL` — Chống trùng mã kho.
  - `uq_warehouses_single_default`: `UNIQUE (is_default) WHERE is_default = TRUE AND deleted_at IS NULL` — Đảm bảo chỉ có đúng 1 Warehouse mặc định.
- **Quan hệ:** 1-N với `inventory_items`, `stock_reservations`, `inventory_transactions`, `stocktakes`, `orders`.

---

#### 3.2 Bảng `inventory_items`
- **Mục đích:** Lưu trạng thái tồn kho thời gian thực theo từng cặp `(warehouse_id, variant_id)` với 3 lớp bảo vệ chống bán âm (`Atomic Conditional Update` + `Optimistic Locking version` + DB `CHECK`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `warehouse_id` | `UUID` | FK (`warehouses.id`) | Composite* | Yes | — | `ON DELETE RESTRICT` |
| `variant_id` | `UUID` | FK (`product_variants.id`) | Composite* | Yes | — | `ON DELETE RESTRICT` |
| `on_hand_qty` | `INTEGER` | — | No | Yes | `0` | **On-hand Quantity**; `CHECK (on_hand_qty >= 0)` |
| `reserved_qty` | `INTEGER` | — | No | Yes | `0` | **Reserved Quantity**; `CHECK (reserved_qty >= 0 AND reserved_qty <= on_hand_qty)` |
| `available_qty` | `INTEGER` | — | No | Yes | Generated | `GENERATED ALWAYS AS (on_hand_qty - reserved_qty) STORED` — **Available Quantity** luôn nhất quán 100% |
| `sold_qty` | `INTEGER` | — | No | Yes | `0` | Tổng số lượng đã xuất bán thực tế (`CHECK (sold_qty >= 0)`) phục vụ thống kê nhanh |
| `low_stock_threshold` | `INTEGER` | — | No | Yes | `5` | Ngưỡng cảnh báo sắp hết hàng (`CHECK (low_stock_threshold >= 0)`) |
| `low_stock_alert_sent` | `BOOLEAN` | — | No | Yes | `FALSE` | Chống spam cảnh báo (`BR-INV-09`) |
| `version` | `INTEGER` | — | No | Yes | `0` | **Optimistic Locking** cho Điều chỉnh / Kiểm kê kho |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_inventory_wh_variant`: `UNIQUE (warehouse_id, variant_id)` — Khóa chính nghiệp vụ cho mọi câu `UPDATE` giữ hàng/nhập/xuất kho.
  - `idx_inventory_low_stock`: `BTREE (warehouse_id, available_qty) WHERE available_qty <= low_stock_threshold` — Widget Dashboard cảnh báo SKU sắp hết hàng / hết hàng.
- **Quan hệ:** N-1 với `warehouses`, `product_variants`.

---

#### 3.3 Bảng `stock_reservations`
- **Mục đích:** Theo dõi từng khoản giữ tồn kho gắn với **Order** (giữ 15 phút cho thanh toán ZaloPay, giữ xác nhận cho COD) để job best-effort/lazy sweep/manual reconcile giải phóng sạch sẽ khi hết hạn (`UC-INV-03`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `order_id` | `UUID` | FK (`orders.id`) | Composite* | Yes | — | `ON DELETE RESTRICT` |
| `warehouse_id` | `UUID` | FK (`warehouses.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `variant_id` | `UUID` | FK (`product_variants.id`) | Composite* | Yes | — | `ON DELETE RESTRICT` |
| `qty` | `INTEGER` | — | No | Yes | — | Số lượng giữ; `CHECK (qty > 0)` |
| `status` | `reservation_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'ACTIVE'` | `ACTIVE`,`CONFIRMED`,`EXPIRED`,`RELEASED`,`CANCELLED` |
| `expires_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | `created_at + 15 minutes` với ZaloPay; `NULL` với COD (`CONFIRMED`) |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_stock_res_order_variant`: `UNIQUE (order_id, variant_id)` — Đảm bảo 1 Order chỉ giữ 1 bản ghi cho mỗi SKU (chống giữ trùng).
  - `idx_stock_res_active_expires`: `BTREE (expires_at) WHERE status = 'ACTIVE'` — Partial Index siêu nhẹ cho scheduler/lazy sweep/manual trigger quét reservation quá hạn (`WHERE status = 'ACTIVE' AND expires_at <= NOW()`).
- **Quan hệ:** N-1 với `orders`, `warehouses`, `product_variants`.

---

#### 3.4 Bảng `inventory_transactions`
- **Mục đích:** Sổ cái bất biến (**append-only**) ghi nhận 100% biến động tồn kho để kiểm toán và đối soát (`BR-INV-05`). Cấm `UPDATE`/`DELETE`.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | Yes | Yes | `IDENTITY` | `GENERATED ALWAYS AS IDENTITY` |
| `warehouse_id` | `UUID` | FK (`warehouses.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `variant_id` | `UUID` | FK (`product_variants.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `type` | `VARCHAR(30)` | — | No | Yes | — | `CHECK (type IN ('STOCK_IN','RESERVE','RELEASE_EXPIRED','RELEASE_CANCELLED','STOCK_OUT','RETURN_RESTOCK','ADJUSTMENT','STOCKTAKE_ADJUST'))` |
| `qty_change` | `INTEGER` | — | No | Yes | — | Biến động số lượng (`!= 0`) |
| `on_hand_before` | `INTEGER` | — | No | Yes | — | Snapshot `on_hand_qty` trước giao dịch |
| `on_hand_after` | `INTEGER` | — | No | Yes | — | Snapshot `on_hand_qty` sau giao dịch |
| `reserved_before` | `INTEGER` | — | No | Yes | — | Snapshot `reserved_qty` trước giao dịch |
| `reserved_after` | `INTEGER` | — | No | Yes | — | Snapshot `reserved_qty` sau giao dịch |
| `reference_type` | `VARCHAR(30)` | — | No | No | `NULL` | `ORDER`, `RETURN_REQUEST`, `STOCKTAKE`, `PURCHASE_RECEIPT`, `MANUAL` |
| `reference_id` | `UUID` | — | No | No | `NULL` | ID của chứng từ tham chiếu (Order/Return/Stocktake) |
| `reference_code` | `VARCHAR(64)` | — | No | No | `NULL` | Mã phiếu nhập / `order_code` hiển thị nhanh |
| `reason_code` | `VARCHAR(30)` | — | No | No | `NULL` | Bắt buộc với `ADJUSTMENT`: `DAMAGED`, `LOST`, `FOUND`, `SAMPLE_GIFT`, `DATA_CORRECTION` |
| `note` | `VARCHAR(500)` | — | No | No | `NULL` | Diễn giải chi tiết |
| `actor_id` | `UUID` | FK (`users.id`) | No | No | `NULL` | `NULL` nếu do System/Cron/Webhook thực hiện |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_inv_tx_wh_variant_created`: `BTREE (warehouse_id, variant_id, created_at DESC)` — Tra cứu thẻ kho (lịch sử nhập xuất) của 1 SKU.
  - `idx_inv_tx_ref`: `BTREE (reference_type, reference_id) WHERE reference_id IS NOT NULL` — Đối soát toàn bộ bút toán kho của 1 Order / Phiếu kiểm kê.
  - `idx_inv_tx_type_created`: `BTREE (type, created_at DESC)` — Báo cáo xuất nhập tồn theo khoảng thời gian.
- **Quan hệ:** N-1 với `warehouses`, `product_variants`, `users`.

---

#### 3.5 Bảng `stocktakes` & `stocktake_items`
- **Mục đích:** Quản lý phiên kiểm kê kho định kỳ (`UC-INV-06`), lưu số đếm thực tế và chênh lệch trước khi phê duyệt cân bằng kho.

**Bảng `stocktakes`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `code` | `VARCHAR(40)` | — | Yes | Yes | — | Mã phiếu kiểm kê (vd: `KK-202612-001`) |
| `warehouse_id` | `UUID` | FK (`warehouses.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `status` | `stocktake_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'DRAFT'` | `DRAFT`,`IN_PROGRESS`,`COMPLETED`,`CANCELLED` |
| `note` | `VARCHAR(500)` | — | No | No | `NULL` | Ghi chú đợt kiểm kê |
| `created_by` | `UUID` | FK (`users.id`) | No | Yes | — | Người lập phiếu |
| `approved_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | Người duyệt cân bằng kho |
| `approved_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm chốt |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

**Bảng `stocktake_items`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `stocktake_id` | `UUID` | FK (`stocktakes.id`) | Composite* | Yes | — | `ON DELETE CASCADE` |
| `variant_id` | `UUID` | FK (`product_variants.id`) | Composite* | Yes | — | `ON DELETE RESTRICT` |
| `system_on_hand_qty` | `INTEGER` | — | No | Yes | — | Số tồn chụp lúc mở phiên |
| `snapshot_version` | `INTEGER` | — | No | Yes | — | `inventory_items.version` lúc chụp để phát hiện biến động xen ngang |
| `counted_qty` | `INTEGER` | — | No | No | `NULL` | Số đếm thực tế (`CHECK (counted_qty IS NULL OR counted_qty >= 0)`) |
| `variance_qty` | `INTEGER` | — | No | No | `NULL` | Chênh lệch (`counted_qty - system_on_hand_qty`) chốt khi duyệt |
| `note` | `VARCHAR(300)` | — | No | No | `NULL` | Giải trình chênh lệch |

- **Indexes:**
  - `uq_stocktake_items_pair`: `UNIQUE (stocktake_id, variant_id)` — Mỗi SKU xuất hiện tối đa 1 dòng trong 1 phiếu kiểm kê.
  - `idx_stocktakes_wh_status`: `BTREE (warehouse_id, status, created_at DESC)` — Danh sách phiếu kiểm kê tại Admin.
- **Quan hệ:** `warehouses` 1-N `stocktakes` 1-N `stocktake_items` N-1 `product_variants`.

---

### NHÓM 4: GIỎ HÀNG & YÊU THÍCH (CART & WISHLIST)

#### 4.1 Bảng `carts`
- **Mục đích:** Lưu **Cart** bền vững cho **Customer** đã đăng nhập (`user_id`) và **Cart** ẩn danh cho khách vãng lai (`anonymous_session_id` — chân cắm cho Phase 12 Anonymous Purchase Intent).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `user_id` | `UUID` | FK (`users.id`) | Partial* | No | `NULL` | `ON DELETE CASCADE`; Unique khi `user_id IS NOT NULL AND status = 'ACTIVE'` |
| `anonymous_session_id` | `UUID` | — | Partial* | No | `NULL` | Khớp HttpOnly Cookie; Unique khi `anonymous_session_id IS NOT NULL AND status = 'ACTIVE'` |
| `status` | `VARCHAR(20)` | — | No | Yes | `'ACTIVE'` | `CHECK (status IN ('ACTIVE','MERGED','ABANDONED'))` |
| `expires_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | +30 ngày trượt cho Anonymous Cart (best-effort cleanup/manual trigger; config) |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Ràng buộc bảng:** `CHECK ((user_id IS NOT NULL) OR (anonymous_session_id IS NOT NULL))`.
- **Indexes:**
  - `uq_carts_active_user`: `UNIQUE (user_id) WHERE user_id IS NOT NULL AND status = 'ACTIVE'` — Mỗi Customer có đúng 1 Cart hoạt động.
  - `uq_carts_active_anon`: `UNIQUE (anonymous_session_id) WHERE anonymous_session_id IS NOT NULL AND status = 'ACTIVE'` — Tra cứu tức thời Anonymous Cart theo cookie.
  - `idx_carts_anon_expires`: `BTREE (expires_at) WHERE user_id IS NULL AND status = 'ACTIVE'` — Scheduled cleanup best-effort dọn Anonymous Cart quá hạn 30 ngày (có manual trigger).
- **Quan hệ:** 1-0..1 với `users`; 1-N với `cart_items`.

---

#### 4.2 Bảng `cart_items`
- **Mục đích:** Chi tiết từng dòng **SKU** trong **Cart**. Lưu `unit_price_at_added` để phát hiện biến động giá và `is_selected` cho Partial Checkout (`FR-CART-11`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `cart_id` | `UUID` | FK (`carts.id`) | Composite* | Yes | — | `ON DELETE CASCADE` |
| `variant_id` | `UUID` | FK (`product_variants.id`) | Composite* | Yes | — | `ON DELETE CASCADE` |
| `quantity` | `INTEGER` | — | No | Yes | `1` | `CHECK (quantity BETWEEN 1 AND 20)` (`BR-CART-05`) |
| `unit_price_at_added` | `BIGINT` | — | No | Yes | — | Giá bán (VND) tại lúc thêm để so sánh cảnh báo đổi giá |
| `is_selected` | `BOOLEAN` | — | No | Yes | `TRUE` | Tích chọn để Checkout |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_cart_items_cart_variant`: `UNIQUE (cart_id, variant_id)` — Chống trùng 2 dòng cùng SKU trong 1 Cart & phục vụ `UPSERT` khi cộng dồn số lượng / Merge Cart.
- **Quan hệ:** N-1 với `carts`, `product_variants`.

---

#### 4.3 Bảng `wishlist_items`
- **Mục đích:** Danh sách **Product** yêu thích của **Customer** (tối đa 200 Product/Customer — `REQ-12`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `user_id` | `UUID` | PK, FK (`users.id`) | Composite PK | Yes | — | `ON DELETE CASCADE` |
| `product_id` | `UUID` | PK, FK (`products.id`) | Composite PK | Yes | — | `ON DELETE CASCADE` |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC (sắp xếp mới yêu thích lên đầu) |

- **Indexes:**
  - `idx_wishlist_user_created`: `BTREE (user_id, created_at DESC)` — Phân trang trang `/account/wishlist`.
- **Quan hệ:** Bảng liên kết N-N giữa `users` và `products`.

---

### NHÓM 5: ĐƠN HÀNG & TRẢ HÀNG (ORDERS & RETURN REQUESTS)

#### 5.1 Bảng `orders`
- **Mục đích:** Thực thể trung tâm lưu cam kết mua hàng của **Customer**, tách biệt **4 trục trạng thái độc lập** (`GBR-06`), hỗ trợ **Idempotency** khi đặt đơn (`GBR-11`) và đóng băng snapshot địa chỉ/Coupon (`GBR-05`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `order_code` | `VARCHAR(32)` | — | Yes | Yes | — | Mã hiển thị cho khách (vd: `ORD-20261218-8A3F21`) |
| `user_id` | `UUID` | FK (`users.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `warehouse_id` | `UUID` | FK (`warehouses.id`) | No | Yes | — | Kho xuất hàng (mặc định kho chính ở V1.0) |
| `idempotency_key` | `UUID` | — | Yes | Yes | — | Chống tạo đơn trùng khi bấm đúp / retry mạng |
| `order_status` | `order_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | — | Trục 1: `PENDING_PAYMENT`,`PENDING_CONFIRMATION`,`CONFIRMED`,`PACKING`,`DELIVERED`,`COMPLETED`,`CANCELLED` |
| `payment_status` | `payment_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | — | Trục 2: `UNPAID`,`PENDING`,`PAID`,`FAILED`,`EXPIRED`,`REFUND_PENDING`,`PARTIALLY_REFUNDED`,`REFUNDED` |
| `shipment_status` | `shipment_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'NOT_CREATED'` | Trục 3 (shipment): `NOT_CREATED`,`READY_TO_PICK`,`PICKING`,`PICKED_UP`,`IN_TRANSIT`,`OUT_FOR_DELIVERY`,`DELIVERED`,`DELIVERY_FAILED`,`RETURNING`,`RETURNED`,`CANCELLED` |
| `return_status` | `return_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'NONE'` | Trục 4: `NONE`,`REQUESTED`,`APPROVED`,`REJECTED`,`RETURN_SHIPPING`,`ITEM_RECEIVED`,`REFUND_PENDING`,`REFUNDED`,`CANCELLED_BY_CUSTOMER` |
| `payment_method` | `VARCHAR(20)` | — | No | Yes | — | `CHECK (payment_method IN ('COD','ZALOPAY','ZERO_AMOUNT'))` |
| `subtotal_amount` | `BIGINT` | — | No | Yes | — | Tổng tiền hàng trước giảm giá (VND); `CHECK (subtotal_amount >= 0)` |
| `product_discount_amount` | `BIGINT` | — | No | Yes | `0` | Số tiền giảm giá hàng từ Coupon (VND); `CHECK (product_discount_amount >= 0)` |
| `shipping_fee` | `BIGINT` | — | No | Yes | `0` | Phí vận chuyển gốc (VND); `CHECK (shipping_fee >= 0)` |
| `shipping_discount_amount` | `BIGINT` | — | No | Yes | `0` | Số tiền giảm phí ship từ Coupon Freeship; `CHECK (shipping_discount_amount >= 0)` |
| `shipping_fee_source` | `VARCHAR(20)` | — | No | Yes | `'CARRIER'` | `CHECK (shipping_fee_source IN ('CARRIER','FALLBACK'))` |
| `grand_total` | `BIGINT` | — | No | Yes | — | Tổng thanh toán cuối cùng = `subtotal - product_discount + shipping_fee - shipping_discount`; `CHECK (grand_total >= 0)` |
| `shipping_address_snapshot` | `JSONB` | — | No | Yes | — | Snapshot bất biến địa chỉ người nhận + mã GHN (mặc định 2 cấp `province_id/ward_code`; có thể kèm `district_id` legacy khi mode 3 cấp) |
| `coupon_snapshots` | `JSONB` | — | No | Yes | `'[]'::jsonb` | Snapshot danh sách Coupon đã áp (mã, loại, giá trị giảm) |
| `customer_note` | `VARCHAR(500)` | — | No | No | `NULL` | Ghi chú của Customer |
| `internal_note` | `VARCHAR(500)` | — | No | No | `NULL` | Ghi chú nội bộ của CS/Order Staff |
| `cancel_reason` | `VARCHAR(500)` | — | No | No | `NULL` | Lý do hủy đơn (nếu `CANCELLED`) |
| `cancelled_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | `NULL` nếu System tự hủy quá hạn 15 phút |
| `payment_expires_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Mốc hết hạn 15 phút cho đơn thanh toán Online |
| `confirmed_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm xác nhận đơn |
| `picked_up_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm shipper lấy hàng / bàn giao vận chuyển (`PICKED_UP`) |
| `delivered_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Mốc tính cửa sổ 7 ngày Return Request & 30 ngày Review |
| `completed_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm hoàn tất vĩnh viễn |
| `cancelled_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm hủy |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_orders_order_code`: `UNIQUE (order_code)` — Tra cứu chi tiết đơn `/account/orders/[code]` và tìm kiếm ở Admin.
  - `uq_orders_idempotency_key`: `UNIQUE (idempotency_key)` — Chặn tạo đơn trùng.
  - `idx_orders_user_created`: `BTREE (user_id, created_at DESC)` — Lịch sử đơn hàng của Customer.
  - `idx_orders_status_created`: `BTREE (order_status, created_at DESC)` — Màn hình Admin lọc đơn theo trạng thái xử lý.
  - `idx_orders_payment_shipment`: `BTREE (payment_status, shipment_status, created_at DESC)` — Lọc kết hợp trên Backoffice (vd: đơn đã `PAID` nhưng chưa tạo vận đơn).
  - `idx_orders_auto_complete`: `BTREE (delivered_at) WHERE order_status = 'DELIVERED' AND return_status IN ('NONE','REJECTED')` — Scheduled job best-effort (và manual trigger) tự động chuyển `DELIVERED → COMPLETED` sau `return_window_days` (mặc định 7).
- **Quan hệ:** N-1 với `users`, `warehouses`; 1-N với `order_items`, `order_status_history`, `shipments`, `stock_reservations`, `coupon_usages`, `reviews`; 1-1 với `payments`; 1-0..1 với `return_requests`.

---

#### 5.2 Bảng `order_items`
- **Mục đích:** Lưu chi tiết từng dòng **SKU** trong **Order** kèm đầy đủ các cột **Snapshot bất biến** (`GBR-05`) và số tiền giảm giá phân bổ (`allocated_discount`) để tính chính xác tiền hoàn khi trả hàng một phần.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `order_id` | `UUID` | FK (`orders.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `product_id` | `UUID` | FK (`products.id`) | No | Yes | — | Tham chiếu phục vụ thống kê/review (`ON DELETE RESTRICT`) |
| `variant_id` | `UUID` | FK (`product_variants.id`) | No | Yes | — | Tham chiếu phục vụ kho/review (`ON DELETE RESTRICT`) |
| `product_name_snapshot` | `VARCHAR(200)` | — | No | Yes | — | Tên Product tại thời điểm mua |
| `variant_label_snapshot` | `VARCHAR(150)` | — | No | Yes | — | Nhãn Màu/Size tại thời điểm mua (vd: `"Đen / M"`) |
| `sku_snapshot` | `VARCHAR(64)` | — | No | Yes | — | Mã SKU tại thời điểm mua |
| `image_url_snapshot` | `VARCHAR(500)` | — | No | Yes | — | URL ảnh đại diện của màu/sản phẩm lúc mua |
| `original_price_snapshot` | `BIGINT` | — | No | No | `NULL` | Giá gốc niêm yết lúc mua (VND) |
| `unit_price_snapshot` | `BIGINT` | — | No | Yes | — | Đơn giá bán thực tế lúc mua (VND); `CHECK (unit_price_snapshot >= 0)` |
| `weight_grams_snapshot` | `INTEGER` | — | No | Yes | `300` | Khối lượng/sp lúc mua phục vụ tạo vận đơn GHN |
| `quantity` | `INTEGER` | — | No | Yes | — | Số lượng đặt; `CHECK (quantity > 0)` |
| `line_subtotal` | `BIGINT` | — | No | Yes | — | `unit_price_snapshot * quantity` |
| `allocated_discount` | `BIGINT` | — | No | Yes | `0` | Phần giảm giá Coupon phân bổ pro-rata cho dòng này (dùng tính tiền hoàn khi Return từng phần) |
| `line_total` | `BIGINT` | — | No | Yes | — | `line_subtotal - allocated_discount`; `CHECK (line_total >= 0)` |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_order_items_order_id`: `BTREE (order_id)` — Tải chi tiết dòng hàng của 1 Order.
  - `idx_order_items_product_created`: `BTREE (product_id, created_at DESC)` — Báo cáo Top Product bán chạy theo khoảng thời gian.
- **Quan hệ:** N-1 với `orders`, `products`, `product_variants`; 1-N với `return_request_items`.

---

#### 5.3 Bảng `order_status_history`
- **Mục đích:** Nhật ký bất biến (**append-only**) ghi lại mọi lần chuyển đổi trên bất kỳ trục nào trong 4 trục trạng thái của **Order** (`FR-ORD-12`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | Yes | Yes | `IDENTITY` | `GENERATED ALWAYS AS IDENTITY` |
| `order_id` | `UUID` | FK (`orders.id`) | No | Yes | — | `ON DELETE CASCADE` |
| `axis` | `VARCHAR(20)` | — | No | Yes | — | `CHECK (axis IN ('ORDER','PAYMENT','SHIPPING','RETURN'))` |
| `from_status` | `VARCHAR(30)` | — | No | No | `NULL` | `NULL` cho trạng thái khởi tạo |
| `to_status` | `VARCHAR(30)` | — | No | Yes | — | Trạng thái mới |
| `actor_type` | `VARCHAR(20)` | — | No | Yes | — | `CHECK (actor_type IN ('CUSTOMER','STAFF','SYSTEM','WEBHOOK'))` |
| `actor_id` | `UUID` | FK (`users.id`) | No | No | `NULL` | `NULL` nếu `SYSTEM`/`WEBHOOK` |
| `reason` | `VARCHAR(500)` | — | No | No | `NULL` | Lý do chuyển trạng thái |
| `metadata` | `JSONB` | — | No | No | `NULL` | Thông tin bổ sung (vd: mã webhook, mã vận đơn) |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_order_status_hist_order_created`: `BTREE (order_id, created_at ASC)` — Dựng timeline chi tiết 4 trục trạng thái trên trang Order Detail.
- **Quan hệ:** N-1 với `orders`, `users`.

---

#### 5.4 Bảng `return_requests` & `return_request_items`
- **Mục đích:** Quản lý yêu cầu trả hàng hoàn tiền trong vòng **7 ngày** kể từ `orders.delivered_at`, hỗ trợ trả toàn phần hoặc một phần **SKU**, đính kèm bằng chứng ảnh và kết quả kiểm định tại kho (`FR-ORD-15` → `FR-ORD-18`).

**Bảng `return_requests`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `return_code` | `VARCHAR(32)` | — | Yes | Yes | — | Mã yêu cầu (vd: `RET-20261225-0012`) |
| `order_id` | `UUID` | FK (`orders.id`) | Yes | Yes | — | V1.0 tối đa 1 Return Request / Order (`ON DELETE RESTRICT`) |
| `user_id` | `UUID` | FK (`users.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `status` | `return_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'REQUESTED'` | `REQUESTED`,`APPROVED`,`REJECTED`,`RETURN_SHIPPING`,`ITEM_RECEIVED`,`REFUND_PENDING`,`REFUNDED`,`CANCELLED_BY_CUSTOMER` |
| `reason_code` | `VARCHAR(40)` | — | No | Yes | — | `WRONG_SIZE`, `DEFECTIVE`, `WRONG_ITEM`, `NOT_AS_DESCRIBED`, `OTHER` |
| `description` | `TEXT` | — | No | Yes | — | Mô tả chi tiết của khách |
| `evidence_urls` | `JSONB` | — | No | Yes | `'[]'::jsonb` | Danh sách 1–5 URL ảnh/video minh chứng trên Cloudinary (`StorageProvider`) |
| `refund_bank_info` | `JSONB` | — | No | No | `NULL` | Thông tin TK ngân hàng nhận hoàn tiền (bắt buộc nếu đơn COD) |
| `calculated_refund_amount` | `BIGINT` | — | No | Yes | `0` | Tổng tiền hoàn tính theo pro-rata (`CHECK (calculated_refund_amount >= 0)`) |
| `rejection_reason` | `VARCHAR(500)` | — | No | No | `NULL` | Lý do từ chối (bắt buộc khi `REJECTED`) |
| `reviewed_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | `CS_STAFF` / `ADMIN` thẩm định |
| `reviewed_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm duyệt/từ chối |
| `return_ship_deadline` | `TIMESTAMPTZ` | — | No | No | `NULL` | Hạn khách gửi hàng hoàn (+7 ngày sau `APPROVED`) |
| `received_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | `WAREHOUSE_MANAGER` nhận & kiểm định hàng hoàn |
| `received_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm kho xác nhận `ITEM_RECEIVED` |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

**Bảng `return_request_items`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `return_request_id` | `UUID` | FK (`return_requests.id`) | Composite* | Yes | — | `ON DELETE CASCADE` |
| `order_item_id` | `UUID` | FK (`order_items.id`) | Composite* | Yes | — | `ON DELETE RESTRICT` |
| `return_qty` | `INTEGER` | — | No | Yes | — | Số lượng trả (`CHECK (return_qty > 0)` và `<= order_items.quantity` ở tầng app) |
| `refund_amount` | `BIGINT` | — | No | Yes | — | Tiền hoàn của dòng này (sau trừ `allocated_discount` pro-rata) |
| `inspection_result` | `VARCHAR(20)` | — | No | No | `NULL` | `CHECK (inspection_result IN ('RESELLABLE','DAMAGED'))` — điền bởi kho |
| `restocked_qty` | `INTEGER` | — | No | Yes | `0` | Số lượng đạt chuẩn đã cộng lại vào `On-hand Quantity` |
| `inspection_note` | `VARCHAR(300)` | — | No | No | `NULL` | Ghi chú kiểm định |

- **Indexes:**
  - `uq_return_requests_order_id`: `UNIQUE (order_id)` — Đảm bảo 1 Order chỉ tạo tối đa 1 Return Request.
  - `idx_return_requests_status_created`: `BTREE (status, created_at DESC)` — Danh sách xử lý Return Request cho `CS_STAFF` / `WAREHOUSE_MANAGER`.
  - `uq_return_items_req_order_item`: `UNIQUE (return_request_id, order_item_id)` — Không trùng dòng Order Item trong 1 Return Request.
- **Quan hệ:** `orders` 1-0..1 `return_requests` 1-N `return_request_items` N-1 `order_items`; `return_requests` 1-0..1 `refunds`.

---

### NHÓM 6: THANH TOÁN & HOÀN TIỀN (PAYMENTS & REFUNDS)

#### 6.1 Bảng `payments`
- **Mục đích:** Quản lý nghĩa vụ và kết quả thu tiền tách biệt cho mỗi **Order** (1-1 ở V1.0), hỗ trợ COD, ZaloPay Sandbox, đối soát tài chính (`reconciliation_status`) và xử lý hoàn tiền (`total_refunded_amount`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `order_id` | `UUID` | FK (`orders.id`) | Yes | Yes | — | Quan hệ 1-1 với Order (`ON DELETE RESTRICT`) |
| `method` | `VARCHAR(20)` | — | No | Yes | — | `CHECK (method IN ('COD','ZALOPAY','ZERO_AMOUNT'))` |
| `status` | `payment_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | — | `UNPAID`,`PENDING`,`PAID`,`FAILED`,`EXPIRED`,`REFUND_PENDING`,`PARTIALLY_REFUNDED`,`REFUNDED` |
| `amount` | `BIGINT` | — | No | Yes | — | Tổng tiền cần thu (VND, khớp `orders.grand_total`); `CHECK (amount >= 0)` |
| `total_refunded_amount` | `BIGINT` | — | No | Yes | `0` | Tổng tiền đã hoàn thành công; `CHECK (total_refunded_amount >= 0 AND total_refunded_amount <= amount)` (`BR-07-09`) |
| `currency` | `CHAR(3)` | — | No | Yes | `'VND'` | Cố định `VND` ở V1.0 |
| `cod_collected` | `BOOLEAN` | — | No | Yes | `FALSE` | `TRUE` khi shipper thu hộ COD thành công |
| `late_payment_flag` | `BOOLEAN` | — | No | Yes | `FALSE` | `TRUE` nếu webhook/reconcile phát hiện thanh toán đến sau khi đơn đã bị timeout/cancel; không reopen order, tạo case `REFUND_PENDING` (`BR-07-08`) |
| `overpayment_flag` | `BOOLEAN` | — | No | Yes | `FALSE` | `TRUE` nếu phát hiện Double Charge trên 2 `app_trans_id` |
| `reconciliation_status` | `VARCHAR(20)` | — | No | Yes | `'UNRECONCILED'` | `CHECK (reconciliation_status IN ('UNRECONCILED','MATCHED','DISCREPANCY'))` |
| `reconciliation_note` | `VARCHAR(500)` | — | No | No | `NULL` | Ghi chú đợt đối soát kế toán |
| `reconciled_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | Admin đối soát |
| `reconciled_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm đối soát |
| `expires_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Đồng bộ mốc 15 phút giữ kho |
| `paid_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm xác nhận `PAID` |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_payments_order_id`: `UNIQUE (order_id)` — Đảm bảo 1-1 với Order & tra cứu tức thời.
  - `idx_payments_reconcile`: `BTREE (reconciliation_status, method, paid_at DESC)` — Màn hình đối soát tài chính Admin (`UC-07-07`).
  - `idx_payments_pending_expires`: `BTREE (expires_at) WHERE status = 'PENDING' AND method = 'ZALOPAY'` — Scheduled best-effort/manual reconcile cho timeout 15 phút & active query.
- **Quan hệ:** 1-1 với `orders`; 1-N với `payment_transactions`, `refunds`.

---

#### 6.2 Bảng `payment_transactions`
- **Mục đích:** Lưu từng lần thử thanh toán (**Payment Attempt**) và lịch sử giao dịch với cổng thanh toán (ZaloPay Sandbox), đảm bảo **Webhook Idempotency** tuyệt đối (`BR-07-05`) và hỗ trợ Retry Payment tối đa 3 lần trong 15 phút.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `payment_id` | `UUID` | FK (`payments.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `attempt_no` | `SMALLINT` | — | Composite* | Yes | `1` | Số lần thử (1, 2, 3); `CHECK (attempt_no BETWEEN 1 AND 5)` |
| `gateway` | `VARCHAR(30)` | — | Composite* | Yes | — | `ZALOPAY`, `COD`, `ZERO_AMOUNT` |
| `app_trans_id` | `VARCHAR(64)` | — | Yes | Yes | — | Mã giao dịch phía merchant gửi sang cổng (vd: `261218_ORD001_1`) |
| `gateway_transaction_id` | `VARCHAR(100)` | — | Partial* | No | `NULL` | Mã giao dịch phía cổng (vd: `zp_trans_id`). **Partial Unique `(gateway, gateway_transaction_id)`** |
| `idempotency_key` | `UUID` | — | Yes | Yes | — | Khóa lũy đẳng khi khởi tạo giao dịch |
| `amount` | `BIGINT` | — | No | Yes | — | Số tiền yêu cầu (VND) |
| `status` | `VARCHAR(20)` | — | No | Yes | `'PENDING'` | `CHECK (status IN ('PENDING','SUCCEEDED','FAILED','EXPIRED'))` |
| `zp_trans_token` | `VARCHAR(255)` | — | No | No | `NULL` | Token giao dịch ZaloPay |
| `payment_url` | `VARCHAR(1000)` | — | No | No | `NULL` | Link redirect/QR trả cho Frontend |
| `source` | `VARCHAR(30)` | — | No | No | `NULL` | Nguồn chốt kết quả: `WEBHOOK`, `ACTIVE_QUERY`, `ADMIN_MANUAL`, `SCHEDULER_EXPIRE`, `MANUAL_RECONCILE` |
| `gateway_response` | `JSONB` | — | No | No | `NULL` | Phản hồi đã che secret (tuyệt đối không lưu thẻ/CVV/key) |
| `query_retry_count` | `SMALLINT` | — | No | Yes | `0` | Số lần Active Query Job đã kiểm tra |
| `completed_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm hoàn tất |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_pay_tx_app_trans_id`: `UNIQUE (app_trans_id)` — Tra cứu nhanh khi nhận Webhook ZaloPay.
  - `uq_pay_tx_gateway_tx_id`: `UNIQUE (gateway, gateway_transaction_id) WHERE gateway_transaction_id IS NOT NULL` — **Chốt chặn chống ghi trùng giao dịch khi ZaloPay gọi lặp Webhook**.
  - `uq_pay_tx_payment_attempt`: `UNIQUE (payment_id, attempt_no)` — Chống race condition tạo 2 attempt cùng số thứ tự.
  - `idx_pay_tx_active_query`: `BTREE (created_at) WHERE status = 'PENDING' AND gateway = 'ZALOPAY'` — Active Query/Reconcile job quét giao dịch quá 3 phút chưa có webhook (best-effort + manual trigger).
- **Quan hệ:** N-1 với `payments`.

---

#### 6.3 Bảng `refunds`
- **Mục đích:** Quản lý lệnh hoàn tiền (toàn phần hoặc một phần) qua ZaloPay Refund API hoặc chuyển khoản ngân hàng thủ công kèm chứng từ (`UC-07-06`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `payment_id` | `UUID` | FK (`payments.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `return_request_id` | `UUID` | FK (`return_requests.id`) | No | No | `NULL` | `NULL` nếu hoàn do hủy đơn / late payment |
| `idempotency_key` | `UUID` | — | Yes | Yes | — | Chống gọi API hoàn tiền đúp |
| `channel` | `VARCHAR(30)` | — | No | Yes | — | `CHECK (channel IN ('ZALOPAY_API','MANUAL_BANK_TRANSFER'))` |
| `amount` | `BIGINT` | — | No | Yes | — | Số tiền hoàn (VND); `CHECK (amount >= 1000)` |
| `status` | `refund_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'REFUND_PENDING'` | `REFUND_PENDING`,`SUCCEEDED`,`FAILED` |
| `reason` | `VARCHAR(500)` | — | No | Yes | — | Lý do hoàn tiền |
| `gateway_refund_id` | `VARCHAR(100)` | — | Partial* | No | `NULL` | `m_refund_id` / mã hoàn từ ZaloPay |
| `bank_transfer_ref` | `VARCHAR(100)` | — | No | No | `NULL` | Mã giao dịch ngân hàng (bắt buộc nếu thủ công) |
| `refund_proof_url` | `VARCHAR(500)` | — | No | No | `NULL` | Ảnh biên lai/chứng từ hoàn tiền (Cloudinary qua `StorageProvider`) |
| `processed_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | Admin thực hiện hoàn tiền |
| `refunded_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm hoàn thành công |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_refunds_idempotency`: `UNIQUE (idempotency_key)` — Đảm bảo không gọi hoàn tiền 2 lần.
  - `idx_refunds_payment_id`: `BTREE (payment_id, created_at DESC)` — Kiểm tra tổng tiền đã/đang hoàn cho Payment.
- **Quan hệ:** N-1 với `payments`, `users`; N-0..1 với `return_requests`.

---

#### 6.4 Bảng `payment_webhook_logs`
- **Mục đích:** Ghi log **append-only** mọi Webhook/Callback từ cổng thanh toán để phục vụ điều tra bảo mật (sai chữ ký HMAC), đối soát lệch tiền và debug (`UC-07-02`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | Yes | Yes | `IDENTITY` | `GENERATED ALWAYS AS IDENTITY` |
| `gateway` | `VARCHAR(30)` | — | No | Yes | — | `ZALOPAY` |
| `app_trans_id` | `VARCHAR(64)` | — | No | No | `NULL` | Parse từ payload (nếu parse được) |
| `gateway_transaction_id` | `VARCHAR(100)` | — | No | No | `NULL` | `zp_trans_id` |
| `signature_valid` | `BOOLEAN` | — | No | Yes | `FALSE` | Kết quả kiểm tra HMAC-SHA256 |
| `duplicate_ignored` | `BOOLEAN` | — | No | Yes | `FALSE` | `TRUE` nếu bị chặn bởi Idempotency |
| `http_status_returned` | `SMALLINT` | — | No | No | `NULL` | HTTP code trả về cổng |
| `raw_payload` | `JSONB` | — | No | Yes | — | Payload gốc đã loại bỏ secret nếu có |
| `headers` | `JSONB` | — | No | No | `NULL` | Headers request (lược bỏ auth nhạy cảm) |
| `error_message` | `VARCHAR(500)` | — | No | No | `NULL` | Thông báo lỗi nếu xử lý thất bại |
| `received_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_pay_webhook_app_trans`: `BTREE (app_trans_id, received_at DESC)` — Tra cứu lịch sử webhook của 1 giao dịch khi đối soát.
- **Quan hệ:** Độc lập (log audit).

---

### NHÓM 7: VẬN CHUYỂN & ĐỊA GIỚI HÀNH CHÍNH (SHIPMENTS & LOCATIONS)

#### 7.1 Bảng `shipping_provinces`, `shipping_districts`, `shipping_wards`
- **Mục đích:** Lưu Master Data địa giới GHN (`FR-08-02`) dùng chung cho `user_addresses`, `warehouses`, checkout và tạo vận đơn. V1.0 mặc định **2 cấp mới** (`province_id`, `ward_code`); `shipping_districts` chỉ bật ở mode legacy 3 cấp khi fallback.

**Bảng `shipping_provinces`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `INTEGER` | PK | Yes | Yes | — | `ProvinceID` chuẩn GHN |
| `name` | `VARCHAR(120)` | — | No | Yes | — | Tên Tỉnh/Thành phố |
| `code` | `VARCHAR(20)` | — | No | No | `NULL` | Mã tỉnh GHN |
| `is_active` | `BOOLEAN` | — | No | Yes | `TRUE` | `FALSE` nếu GHN ngừng hỗ trợ (không xóa cứng) |
| `synced_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | Lần đồng bộ gần nhất |

**Bảng `shipping_districts` (legacy/fallback only):**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `INTEGER` | PK | Yes | Yes | — | `DistrictID` chuẩn GHN |
| `province_id` | `INTEGER` | FK (`shipping_provinces.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `name` | `VARCHAR(120)` | — | No | Yes | — | Tên Quận/Huyện |
| `is_active` | `BOOLEAN` | — | No | Yes | `TRUE` | Hỗ trợ giao hàng |
| `synced_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

**Bảng `shipping_wards`:**
> V1.0 default: `ward` liên kết trực tiếp `province_id` (mode 2 cấp). Khi bật legacy 3 cấp, bổ sung/ dùng `district_id` và giữ tương thích dữ liệu cũ.
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `code` | `VARCHAR(20)` | PK | Yes | Yes | — | `WardCode` chuẩn GHN |
| `province_id` | `INTEGER` | FK (`shipping_provinces.id`) | No | Yes | — | Bắt buộc ở mode 2 cấp (default) |
| `district_id` | `INTEGER` | FK (`shipping_districts.id`) | No | No | `NULL` | Chỉ bắt buộc ở mode legacy 3 cấp; `NULL` ở mode 2 cấp |
| `name` | `VARCHAR(120)` | — | No | Yes | — | Tên Phường/Xã |
| `is_active` | `BOOLEAN` | — | No | Yes | `TRUE` | Hỗ trợ giao hàng |
| `synced_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_shipping_districts_province`: `BTREE (province_id) WHERE is_active = TRUE` — Dropdown chọn Quận theo Tỉnh.
  - `idx_shipping_wards_province`: `BTREE (province_id) WHERE is_active = TRUE` — Dropdown chọn Phường/Xã theo Tỉnh (mode 2 cấp default).
  - `idx_shipping_wards_district`: `BTREE (district_id) WHERE is_active = TRUE` — Dropdown chọn Phường theo Quận (legacy 3 cấp).
- **Quan hệ:** mode 2 cấp: `shipping_provinces` 1-N `shipping_wards`. Mode legacy 3 cấp: `shipping_provinces` 1-N `shipping_districts` 1-N `shipping_wards`. Được tham chiếu bởi `user_addresses`, `warehouses`.

---

#### 7.2 Bảng `shipments`
- **Mục đích:** Quản lý vận đơn giao hàng thực tế gắn với **Order** qua `ShippingCarrierAdapter` (**GHN Sandbox** ở V1.0). Một **Order** có thể có nhiều bản ghi `shipments` trong lịch sử (nếu hủy vận đơn cũ tạo lại vận đơn mới khi đổi địa chỉ), nhưng chỉ được có **tối đa 1 vận đơn đang hoạt động** (`status != 'CANCELLED'`) tại cùng thời điểm (`UC-08-03`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `order_id` | `UUID` | FK (`orders.id`) | Partial* | Yes | — | `ON DELETE RESTRICT` |
| `carrier` | `VARCHAR(30)` | — | No | Yes | `'GHN'` | `CHECK (carrier IN ('GHN','GHTK','VIETTEL_POST'))` |
| `tracking_code` | `VARCHAR(64)` | — | Yes | Yes | — | Mã vận đơn GHN (`order_code` từ GHN) |
| `status` | `shipment_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'READY_TO_PICK'` | `READY_TO_PICK`,`PICKING`,`PICKED_UP`,`IN_TRANSIT`,`OUT_FOR_DELIVERY`,`DELIVERED`,`DELIVERY_FAILED`,`RETURNING`,`RETURNED`,`CANCELLED` |
| `weight_grams` | `INTEGER` | — | No | Yes | — | Khối lượng thực tế đóng gói (`CHECK (weight_grams > 0)`) |
| `cod_amount` | `BIGINT` | — | No | Yes | `0` | Tiền thu hộ COD (VND); `CHECK (cod_amount >= 0)` |
| `actual_carrier_fee` | `BIGINT` | — | No | Yes | `0` | Phí vận chuyển thực tế GHN tính cho shop (đối soát) |
| `required_note` | `VARCHAR(40)` | — | No | Yes | `'CHOXEMHANGKHONGTHU'` | Quy định giao hàng GHN |
| `delivery_attempt_count` | `SMALLINT` | — | No | Yes | `0` | Đếm số lần giao thất bại (tối đa 3 lần) |
| `carrier_incident_flag` | `BOOLEAN` | — | No | Yes | `FALSE` | `TRUE` nếu GHN báo `lost` / `damage` |
| `expected_delivery_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Ngày giao dự kiến từ GHN |
| `picked_up_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm shipper lấy hàng |
| `delivered_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm giao thành công |
| `last_synced_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | Dùng cho scheduled/manual reconcile đồng bộ dự phòng (`FR-08-12`, best-effort) |
| `created_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | `ORDER_STAFF` tạo vận đơn |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_shipments_tracking_code`: `UNIQUE (tracking_code)` — Tra cứu tức thời khi nhận Webhook GHN.
  - `uq_shipments_one_active_per_order`: `UNIQUE (order_id) WHERE status != 'CANCELLED'` — **Chặn bấm đúp tạo 2 vận đơn song song cho 1 Order** (`UC-08-03 EF-2`).
  - `idx_shipments_stale_sync`: `BTREE (last_synced_at) WHERE status IN ('READY_TO_PICK','PICKING','PICKED_UP','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERY_FAILED','RETURNING')` — Scheduled/manual reconcile đồng bộ dự phòng (best-effort khi app awake).
- **Quan hệ:** N-1 với `orders`, `users`; 1-N với `shipment_tracking_events`.

---

#### 7.3 Bảng `shipment_tracking_events` & `shipping_webhook_logs`
- **Mục đích:** Lưu timeline hành trình giao hàng chi tiết (chống trùng sự kiện webhook) và nhật ký raw webhook từ GHN.

**Bảng `shipment_tracking_events`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | Yes | Yes | `IDENTITY` | `GENERATED ALWAYS AS IDENTITY` |
| `shipment_id` | `UUID` | FK (`shipments.id`) | Composite* | Yes | — | `ON DELETE CASCADE` |
| `event_dedup_key` | `VARCHAR(128)` | — | Composite* | Yes | — | Hash/khóa `(tracking_code + carrier_status + occurred_at)` chống xử lý lặp Webhook |
| `carrier_status` | `VARCHAR(50)` | — | No | Yes | — | Trạng thái gốc từ GHN (vd: `delivering`, `delivery_fail`) |
| `mapped_status` | `VARCHAR(30)` | — | No | Yes | — | Trạng thái chuẩn hệ thống |
| `description` | `VARCHAR(500)` | — | No | No | `NULL` | Mô tả/lý do giao thất bại hiển thị cho Customer |
| `location` | `VARCHAR(255)` | — | No | No | `NULL` | Bưu cục / địa điểm |
| `occurred_at` | `TIMESTAMPTZ` | — | No | Yes | — | Thời điểm sự kiện từ ĐVVC |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

**Bảng `shipping_webhook_logs`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | Yes | Yes | `IDENTITY` | `GENERATED ALWAYS AS IDENTITY` |
| `carrier` | `VARCHAR(30)` | — | No | Yes | `'GHN'` | Đơn vị vận chuyển |
| `tracking_code` | `VARCHAR(64)` | — | No | No | `NULL` | Mã vận đơn |
| `signature_valid` | `BOOLEAN` | — | No | Yes | `FALSE` | Kết quả xác thực token/ShopID |
| `duplicate_ignored` | `BOOLEAN` | — | No | Yes | `FALSE` | `TRUE` nếu trùng sự kiện |
| `raw_payload` | `JSONB` | — | No | Yes | — | Payload gốc |
| `error_message` | `VARCHAR(500)` | — | No | No | `NULL` | Lỗi xử lý nếu có |
| `received_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_ship_track_dedup`: `UNIQUE (shipment_id, event_dedup_key)` — Đảm bảo Idempotency cho Webhook GHN.
  - `idx_ship_track_shipment_time`: `BTREE (shipment_id, occurred_at ASC)` — Dựng timeline giao hàng cho Customer.
- **Quan hệ:** `shipments` 1-N `shipment_tracking_events`.

---

### NHÓM 8: KHUYẾN MÃI (COUPONS)

#### 8.1 Bảng `coupons`
- **Mục đích:** Quản lý mã khuyến mãi **Coupon** V1.0 (`PERCENTAGE`, `FIXED_AMOUNT`, `FREE_SHIPPING`), kiểm soát điều kiện áp dụng và tổng lượt dùng chống race condition (`FR-PROMO-01` → `FR-PROMO-11`).

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `code` | `VARCHAR(40)` | — | Partial* | Yes | — | Chuẩn hóa IN HOA, trim; Unique khi `deleted_at IS NULL` |
| `name` | `VARCHAR(150)` | — | No | Yes | — | Tên chương trình (vd: "Giảm 15% khai trương") |
| `description` | `VARCHAR(500)` | — | No | No | `NULL` | Mô tả điều kiện hiển thị cho Customer |
| `discount_type` | `VARCHAR(20)` | — | No | Yes | — | `CHECK (discount_type IN ('PERCENTAGE','FIXED_AMOUNT','FREE_SHIPPING'))` |
| `discount_value` | `BIGINT` | — | No | Yes | — | Phần trăm (`1..100`) hoặc VND (`>= 1000`); `0` nếu `FREE_SHIPPING` toàn phần |
| `max_discount_amount` | `BIGINT` | — | No | No | `NULL` | Trần giảm tối đa (VND) — bắt buộc với `PERCENTAGE`, tùy chọn với `FREE_SHIPPING` |
| `min_order_amount` | `BIGINT` | — | No | Yes | `0` | Giá trị đơn hàng tối thiểu (VND); `CHECK (min_order_amount >= 0)` |
| `scope_type` | `VARCHAR(30)` | — | No | Yes | `'ALL_SHOP'` | `CHECK (scope_type IN ('ALL_SHOP','SPECIFIC_CATEGORIES','SPECIFIC_PRODUCTS'))` |
| `max_uses` | `INTEGER` | — | No | No | `NULL` | Tổng lượt dùng toàn hệ thống (`NULL` = không giới hạn); `CHECK (max_uses IS NULL OR max_uses > 0)` |
| `used_count` | `INTEGER` | — | No | Yes | `0` | Số lượt đã tiêu thụ; `CHECK (used_count >= 0 AND (max_uses IS NULL OR used_count <= max_uses))` |
| `max_uses_per_customer` | `INTEGER` | — | No | Yes | `1` | Giới hạn mỗi Customer (`CHECK (max_uses_per_customer >= 1)`) |
| `is_public` | `BOOLEAN` | — | No | Yes | `TRUE` | Hiển thị trong danh sách mã khả dụng tại Cart/Checkout |
| `status` | `coupon_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'DRAFT'` | `DRAFT`,`SCHEDULED`,`ACTIVE`,`PAUSED`,`EXPIRED`,`CANCELLED` |
| `starts_at` | `TIMESTAMPTZ` | — | No | Yes | — | Thời điểm bắt đầu hiệu lực |
| `ends_at` | `TIMESTAMPTZ` | — | No | Yes | — | Thời điểm kết thúc (`CHECK (ends_at > starts_at)`) |
| `created_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | Admin tạo |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `deleted_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Soft Delete |

- **Indexes:**
  - `uq_coupons_code_active`: `UNIQUE (code) WHERE deleted_at IS NULL` — Tra cứu khi Customer nhập mã tại Cart/Checkout.
  - `idx_coupons_public_active`: `BTREE (status, is_public, starts_at, ends_at) WHERE deleted_at IS NULL` — Lấy danh sách Coupon công khai khả dụng.
- **Quan hệ:** 1-N với `coupon_scopes`, `coupon_usages`.

---

#### 8.2 Bảng `coupon_scopes` & `coupon_usages`
- **Mục đích:** Lưu danh sách **Category** hoặc **Product** được áp dụng cho Coupon và lịch sử tiêu thụ/hoàn lượt của từng **Customer** theo **Order**.

**Bảng `coupon_scopes`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `coupon_id` | `UUID` | FK (`coupons.id`) | Composite* | Yes | — | `ON DELETE CASCADE` |
| `target_type` | `VARCHAR(20)` | — | Composite* | Yes | — | `CHECK (target_type IN ('CATEGORY','PRODUCT'))` |
| `target_id` | `UUID` | — | Composite* | Yes | — | ID của Category hoặc Product tương ứng |

**Bảng `coupon_usages`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `coupon_id` | `UUID` | FK (`coupons.id`) | Composite* | Yes | — | `ON DELETE RESTRICT` |
| `user_id` | `UUID` | FK (`users.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `order_id` | `UUID` | FK (`orders.id`) | Composite* | Yes | — | `ON DELETE RESTRICT` |
| `discount_amount` | `BIGINT` | — | No | Yes | — | Số tiền thực tế đã giảm (VND) |
| `status` | `VARCHAR(20)` | — | No | Yes | `'APPLIED'` | `CHECK (status IN ('APPLIED','RELEASED'))` — `RELEASED` khi đơn hủy/hết hạn 15 phút |
| `used_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `released_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm hoàn lượt |

- **Indexes:**
  - `uq_coupon_scopes_target`: `UNIQUE (coupon_id, target_type, target_id)` — Không gắn trùng Category/Product.
  - `uq_coupon_usages_coupon_order`: `UNIQUE (coupon_id, order_id)` — Mỗi mã chỉ áp tối đa 1 lần trên 1 Order.
  - `idx_coupon_usages_coupon_user`: `BTREE (coupon_id, user_id) WHERE status = 'APPLIED'` — Đếm siêu nhanh số lượt đã dùng của 1 Customer để kiểm tra `max_uses_per_customer`.
- **Quan hệ:** `coupons` 1-N `coupon_scopes`; `coupons` 1-N `coupon_usages` N-1 `users` & `orders`.

---

### NHÓM 9: ĐÁNH GIÁ SẢN PHẨM (REVIEWS)

#### 9.1 Bảng `reviews` & `review_images`
- **Mục đích:** Lưu đánh giá từ **Verified Buyer** (tối đa 1 lần / SKU / Order trong vòng 30 ngày sau giao), hỗ trợ sửa 1 lần trong 24h, kiểm duyệt, phản hồi của shop và chân cắm `analysis_status` cho **Phase 12 AI ABSA**.

**Bảng `reviews`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `product_id` | `UUID` | FK (`products.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `variant_id` | `UUID` | FK (`product_variants.id`) | Composite* | Yes | — | `ON DELETE RESTRICT` |
| `order_id` | `UUID` | FK (`orders.id`) | Composite* | Yes | — | Bằng chứng **Verified Buyer** (`ON DELETE RESTRICT`) |
| `user_id` | `UUID` | FK (`users.id`) | No | Yes | — | `ON DELETE RESTRICT` |
| `variant_label_snapshot` | `VARCHAR(150)` | — | No | Yes | — | Snapshot Màu/Size đã mua (`BR-11-08`) |
| `rating` | `SMALLINT` | — | No | Yes | — | `CHECK (rating BETWEEN 1 AND 5)` |
| `comment` | `TEXT` | — | No | No | `NULL` | Nội dung nhận xét (tối đa 1.000 ký tự, đã strip HTML) |
| `is_anonymous` | `BOOLEAN` | — | No | Yes | `FALSE` | Che tên hiển thị trên Storefront nếu `TRUE` |
| `has_images` | `BOOLEAN` | — | No | Yes | `FALSE` | Cờ hỗ trợ bộ lọc "Có hình ảnh" nhanh trên PDP |
| `edit_count` | `SMALLINT` | — | No | Yes | `0` | `CHECK (edit_count BETWEEN 0 AND 1)` — sửa tối đa 1 lần trong 24h |
| `edited_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm chỉnh sửa |
| `status` | `VARCHAR(20)` | — | No | Yes | `'VISIBLE'` | `CHECK (status IN ('VISIBLE','HIDDEN','DELETED'))` |
| `moderation_reason` | `VARCHAR(500)` | — | No | No | `NULL` | Lý do ẩn/xóa vi phạm |
| `moderated_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | `CS_STAFF`/`ADMIN` kiểm duyệt |
| `moderated_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm kiểm duyệt |
| `shop_reply` | `TEXT` | — | No | No | `NULL` | Phản hồi chính thức của cửa hàng |
| `replied_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | Nhân viên phản hồi |
| `replied_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm phản hồi |
| `analysis_status` | `VARCHAR(20)` | — | No | Yes | `'PENDING_AI'` | **Chân cắm Phase 12 ABSA:** `CHECK (analysis_status IN ('PENDING_AI','SKIPPED','ANALYZED'))` |
| `analyzed_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm pipeline ABSA xử lý (Phase 12) |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `deleted_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Soft Delete |

**Bảng `review_images`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `review_id` | `UUID` | FK (`reviews.id`) | No | Yes | — | `ON DELETE CASCADE` |
| `object_key` | `VARCHAR(500)` | — | No | Yes | — | Public ID/object key trên Cloudinary (`StorageProvider`) |
| `image_url` | `VARCHAR(500)` | — | No | Yes | — | URL CDN |
| `sort_order` | `SMALLINT` | — | No | Yes | `0` | Thứ tự ảnh (0..4, tối đa 5 ảnh/review) |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_reviews_order_variant`: `UNIQUE (order_id, variant_id)` — **Ràng buộc cứng 1 đánh giá / SKU / Order** (`BR-11-02`).
  - `idx_reviews_product_visible`: `BTREE (product_id, rating, created_at DESC) WHERE status = 'VISIBLE' AND deleted_at IS NULL` — Tải, lọc theo số sao & phân trang đánh giá trên PDP, đồng thời tăng tốc tính lại `avg_rating`.
  - `idx_reviews_product_has_img`: `BTREE (product_id, created_at DESC) WHERE status = 'VISIBLE' AND has_images = TRUE AND deleted_at IS NULL` — Bộ lọc "Có hình ảnh" trên PDP.
  - `idx_reviews_user_created`: `BTREE (user_id, created_at DESC)` — Trang `/account/reviews` của Customer.
  - `idx_reviews_pending_ai`: `BTREE (created_at) WHERE analysis_status = 'PENDING_AI' AND status = 'VISIBLE'` — Sẵn sàng cho batch worker ABSA ở Phase 12.
- **Quan hệ:** N-1 với `products`, `product_variants`, `orders`, `users`; 1-N với `review_images`.

---


### NHÓM 9B: JOB QUEUE & IDEMPOTENCY (V1.0 DEMO NO-CARD)

#### 9B.1 Bảng `job_queue`
- **Mục đích:** Postgres-backed queue cho `enqueue()` abstraction (email, reservation expiry sweep, payment reconcile, GHN sync, cleanup). Worker/scheduler chạy trong cùng NestJS process; delayed job là best-effort khi app awake.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `job_type` | `VARCHAR(80)` | — | No | Yes | — | Ví dụ: `email.send`, `reservation.expire_sweep`, `payment.reconcile`, `shipping.sync`, `cart.cleanup` (business type, dùng `VARCHAR`) |
| `dedupe_key` | `VARCHAR(200)` | — | Partial* | No | `NULL` | Chống enqueue trùng cho job idempotent (nullable) |
| `payload` | `JSONB` | — | No | Yes | `'{}'::jsonb` | Input đã sanitize/không chứa secret thô |
| `status` | `job_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'QUEUED'` | `QUEUED`,`PROCESSING`,`RETRY_WAITING`,`SUCCEEDED`,`FAILED`,`DEAD_LETTER`,`CANCELLED` |
| `priority` | `SMALLINT` | — | No | Yes | `5` | Số nhỏ = ưu tiên cao hơn (quy ước app) |
| `attempts` | `SMALLINT` | — | No | Yes | `0` | Số lần đã chạy |
| `max_attempts` | `SMALLINT` | — | No | Yes | `5` | `CHECK (max_attempts >= 1)` |
| `run_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | Thời điểm sớm nhất được xử lý (delayed job) |
| `locked_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Worker claim time |
| `locked_by` | `VARCHAR(100)` | — | No | No | `NULL` | Instance/process id |
| `last_error` | `TEXT` | — | No | No | `NULL` | Lỗi lần chạy gần nhất (đã redact) |
| `completed_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm xong |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_job_queue_claim`: `BTREE (status, run_at, priority, created_at) WHERE status IN ('QUEUED','RETRY_WAITING')` — worker claim batch nhỏ.
  - `uq_job_queue_dedupe_active`: `UNIQUE (job_type, dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('QUEUED','PROCESSING','RETRY_WAITING')` — chống job trùng.
  - `idx_job_queue_dead_letter`: `BTREE (created_at DESC) WHERE status = 'DEAD_LETTER'` — màn admin/DLQ.

#### 9B.2 Bảng `idempotency_keys`
- **Mục đích:** Lưu khóa idempotency cho endpoint nhạy cảm (`POST /orders`, payment init/retry, refund, admin actions có header `Idempotency-Key`). DB-first.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `user_id` | `UUID` | FK (`users.id`) | Composite* | No | `NULL` | `NULL` cho webhook/system contexts nếu dùng chung pattern |
| `endpoint` | `VARCHAR(120)` | — | Composite* | Yes | — | Ví dụ: `POST:/api/v1/orders` |
| `idempotency_key` | `UUID` | — | Composite* | Yes | — | Header `Idempotency-Key` |
| `request_hash` | `CHAR(64)` | — | No | Yes | — | SHA-256 hash payload normalize |
| `status` | `idempotency_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'PROCESSING'` | `PROCESSING`,`COMPLETED`,`FAILED_RETRYABLE` |
| `response_status_code` | `INTEGER` | — | No | No | `NULL` | HTTP status đã trả |
| `response_body` | `JSONB` | — | No | No | `NULL` | Response snapshot (không chứa secret) |
| `resource_type` | `VARCHAR(40)` | — | No | No | `NULL` | `ORDER`,`PAYMENT`,`REFUND`,... |
| `resource_id` | `UUID` | — | No | No | `NULL` | ID tài nguyên kết quả |
| `expires_at` | `TIMESTAMPTZ` | — | No | Yes | — | TTL 24h |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `uq_idempotency_scope`: `UNIQUE (user_id, endpoint, idempotency_key)` — chống trùng request.
  - `idx_idempotency_expires`: `BTREE (expires_at)` — cleanup best-effort/manual.

---
### NHÓM 10: HỆ THỐNG, THÔNG BÁO, AUDIT LOGS & CMS

#### 10.1 Bảng `notifications` & `notification_delivery_logs`
- **Mục đích:** Lưu thông báo In-app cho **Customer** & Nhân viên và nhật ký gửi Email bất đồng bộ qua Postgres-backed queue (`enqueue()` abstraction) kèm theo dõi DLQ (`Module 13`).

**Bảng `notifications`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `recipient_id` | `UUID` | FK (`users.id`) | No | Yes | — | `ON DELETE CASCADE` |
| `event_code` | `VARCHAR(60)` | — | No | Yes | — | Ví dụ: `order.created`, `payment.succeeded`, `inventory.low_stock` |
| `title` | `VARCHAR(200)` | — | No | Yes | — | Tiêu đề thông báo |
| `body` | `TEXT` | — | No | Yes | — | Nội dung ngắn gọn |
| `action_url` | `VARCHAR(500)` | — | No | No | `NULL` | Link điều hướng khi click (vd: `/account/orders/ORD-...`) |
| `metadata` | `JSONB` | — | No | No | `NULL` | Dữ liệu bổ sung (mã đơn, mã SKU) |
| `is_read` | `BOOLEAN` | — | No | Yes | `FALSE` | Trạng thái đã đọc |
| `read_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm đọc |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

**Bảng `notification_delivery_logs`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | Yes | Yes | `IDENTITY` | `GENERATED ALWAYS AS IDENTITY` |
| `recipient_id` | `UUID` | FK (`users.id`) | No | No | `NULL` | User nhận (nếu có) |
| `recipient_email` | `VARCHAR(255)` | — | No | No | `NULL` | Email đích |
| `channel` | `VARCHAR(20)` | — | No | Yes | — | `CHECK (channel IN ('EMAIL','IN_APP'))` |
| `event_code` | `VARCHAR(60)` | — | No | Yes | — | Mã sự kiện nghiệp vụ |
| `priority` | `VARCHAR(10)` | — | No | Yes | `'NORMAL'` | `CHECK (priority IN ('HIGH','NORMAL','LOW'))` |
| `status` | `notification_delivery_status_enum` (Prisma/Postgres ENUM) | — | No | Yes | `'QUEUED'` | `QUEUED`,`PROCESSING`,`SENT`,`RETRYING`,`FAILED_PERMANENT`,`DEAD_LETTER` |
| `attempt_count` | `SMALLINT` | — | No | Yes | `0` | Số lần đã retry (tối đa 5) |
| `provider_message_id` | `VARCHAR(150)` | — | No | No | `NULL` | ID trả về từ Brevo/provider adapter |
| `error_message` | `TEXT` | — | No | No | `NULL` | Lỗi chi tiết khi fail/DLQ |
| `payload` | `JSONB` | — | No | No | `NULL` | Dữ liệu render/retry (đã che secret) để admin retry từ DLQ |
| `sent_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Thời điểm gửi thành công |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_notifications_recipient_unread`: `BTREE (recipient_id, is_read, created_at DESC)` — Đếm `unread_count` & tải hộp thư thông báo < 100ms.
  - `idx_notif_logs_dlq`: `BTREE (status, created_at DESC) WHERE status IN ('DEAD_LETTER','FAILED_PERMANENT')` — Màn hình giám sát & Retry DLQ cho `SUPER_ADMIN`.
- **Quan hệ:** N-1 với `users`.

---

#### 10.2 Bảng `audit_logs`
- **Mục đích:** Nhật ký bất biến (**append-only**, lưu tối thiểu 12 tháng — `GBR-14`, `REQ-14`) ghi nhận mọi thao tác nhạy cảm của nhân viên quản trị.

| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `BIGINT` | PK | Yes | Yes | `IDENTITY` | `GENERATED ALWAYS AS IDENTITY` |
| `actor_id` | `UUID` | FK (`users.id`) | No | No | `NULL` | Nhân viên thực hiện (`NULL` nếu System) |
| `actor_role` | `VARCHAR(50)` | — | No | Yes | — | Snapshot vai trò tại thời điểm thao tác |
| `action` | `VARCHAR(80)` | — | No | Yes | — | Ví dụ: `PRODUCT_PRICE_UPDATED`, `USER_LOCKED`, `REFUND_APPROVED` |
| `entity_type` | `VARCHAR(50)` | — | No | Yes | — | `USER`, `PRODUCT`, `INVENTORY`, `ORDER`, `COUPON`, `REVIEW`, `ROLE` |
| `entity_id` | `VARCHAR(64)` | — | No | Yes | — | ID đối tượng bị tác động |
| `old_values` | `JSONB` | — | No | No | `NULL` | Giá trị trước thay đổi (đã che trường mật khẩu/secret) |
| `new_values` | `JSONB` | — | No | No | `NULL` | Giá trị sau thay đổi |
| `request_id` | `UUID` | — | No | No | `NULL` | Correlation ID khớp với Structured JSON Log |
| `ip_address` | `INET` | — | No | No | `NULL` | IP thực hiện |
| `user_agent` | `VARCHAR(500)` | — | No | No | `NULL` | Trình duyệt |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_audit_logs_entity`: `BTREE (entity_type, entity_id, created_at DESC)` — Xem lịch sử thay đổi của 1 Product/Order/User cụ thể.
  - `idx_audit_logs_actor_created`: `BTREE (actor_id, created_at DESC)` — Tra cứu hoạt động của 1 nhân viên.
  - `idx_audit_logs_created`: `BTREE (created_at DESC)` — Phân trang & xuất CSV theo khoảng thời gian.
- **Quan hệ:** N-1 với `users`.

---

#### 10.3 Bảng `banners` & `static_pages` (CMS cơ bản)
- **Mục đích:** Quản lý Banner chiến dịch trang chủ/danh mục (`FR-12-05`) và các trang nội dung tĩnh như Chính sách đổi trả 7 ngày, Hướng dẫn chọn size (`FR-12-06`).

**Bảng `banners`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `title` | `VARCHAR(150)` | — | No | Yes | — | Tiêu đề banner |
| `position` | `VARCHAR(40)` | — | No | Yes | `'HOME_HERO'` | `CHECK (position IN ('HOME_HERO','HOME_PROMO','CATEGORY_TOP'))` |
| `desktop_image_url` | `VARCHAR(500)` | — | No | Yes | — | Ảnh desktop trên Cloudinary (`StorageProvider`) |
| `mobile_image_url` | `VARCHAR(500)` | — | No | No | `NULL` | Ảnh mobile tối ưu Web Vitals |
| `target_url` | `VARCHAR(500)` | — | No | No | `NULL` | Link đích khi click |
| `sort_order` | `INTEGER` | — | No | Yes | `0` | Thứ tự ưu tiên |
| `is_active` | `BOOLEAN` | — | No | Yes | `TRUE` | Bật/tắt |
| `starts_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Lịch bắt đầu hiển thị |
| `ends_at` | `TIMESTAMPTZ` | — | No | No | `NULL` | Lịch kết thúc hiển thị |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

**Bảng `static_pages`:**
| Tên trường | Kiểu dữ liệu | PK/FK | Unique | Not Null | Default | Ghi chú & Ràng buộc |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `id` | `UUID` | PK | Yes | Yes | — | `UUIDv7` |
| `slug` | `VARCHAR(150)` | — | Yes | Yes | — | Route `/pages/[slug]` (vd: `chinh-sach-doi-tra`) |
| `title` | `VARCHAR(200)` | — | No | Yes | — | Tiêu đề trang |
| `content` | `TEXT` | — | No | Yes | — | Rich-text / Markdown đã sanitize XSS |
| `status` | `VARCHAR(20)` | — | No | Yes | `'DRAFT'` | `CHECK (status IN ('DRAFT','PUBLISHED'))` |
| `updated_by` | `UUID` | FK (`users.id`) | No | No | `NULL` | Người cập nhật gần nhất |
| `created_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |
| `updated_at` | `TIMESTAMPTZ` | — | No | Yes | `NOW()` | UTC |

- **Indexes:**
  - `idx_banners_active_pos`: `BTREE (position, sort_order) WHERE is_active = TRUE` — Truy vấn hiển thị Banner trang chủ (có thể cache in-process/HTTP).
  - `uq_static_pages_slug`: `UNIQUE (slug)` — Truy cập `/pages/[slug]`.
- **Quan hệ:** `static_pages` N-1 với `users`.

---

## 4. Thiết kế Chuyên sâu 6 Bài toán Cốt lõi (Mục VIII A–F)

### 4.1 [Mục A] Quản lý Biến thể Sản phẩm (`Product → Variant / SKU` & Thuộc tính động) `[Confirmed]`

#### Kiến trúc mô hình
Hệ thống tách bạch **Product** (mẫu thiết kế) và **Variant / SKU** (đơn vị bán & quản lý tồn kho) qua 4 bảng: `products`, `product_variants`, `attributes`, `attribute_values` và bảng liên kết N-N `variant_attribute_values`.
- Không tạo cột cứng `color`, `size` trên `product_variants` để khi thêm màu mới (vd: "Xanh bơ `#8DA256`") hay size mới (`3XL`, `29`, `30`) hay thuộc tính mới (chất liệu dây, độ dài), `ADMIN` chỉ cần thêm bản ghi vào `attribute_values` mà không cần `ALTER TABLE` hay sửa code.
- Để ngăn trùng lặp tổ hợp thuộc tính trong cùng 1 Product (ví dụ tạo 2 biến thể cùng là `Đen - M`), cột `attribute_signature` lưu chuỗi các `attribute_value_id` đã sắp xếp tăng dần nối bằng dấu `|` (hoặc `'DEFAULT'` nếu không có thuộc tính) kèm ràng buộc `UNIQUE (product_id, attribute_signature) WHERE deleted_at IS NULL`.

#### Chứng minh xử lý mượt cả 3 kịch bản thời trang
| Kịch bản | Dữ liệu trong `product_variants` | Dữ liệu trong `variant_attribute_values` | Hành vi Cart / Inventory / Order |
| :--- | :--- | :--- | :--- |
| **(1) Quần áo đủ Màu + Size** (Áo thun Basic: Đen/Trắng × S/M/L) | 6 dòng (`ATB01-DEN-S` … `ATB01-TRG-L`), `attribute_signature = '<id_den>|<id_m>'` | 12 dòng (mỗi Variant gắn 2 dòng: 1 `color`, 1 `size`) | Tham chiếu `variant_id` thống nhất |
| **(2) Phụ kiện chỉ có Màu** (Túi tote Canvas: Đen, Be, Rêu) | 3 dòng (`TOTE01-DEN`, `TOTE01-BE`, `TOTE01-REU`), `attribute_signature = '<id_den>'` | 3 dòng (mỗi Variant gắn 1 dòng `color`, không có `size`) | Tham chiếu `variant_id` thống nhất; Storefront tự ẩn bộ chọn Size |
| **(3) Sản phẩm 1 Variant mặc định** (Thắt lưng da Classic Freesize) | Đúng 1 dòng (`TL01-DEF`), `is_default = TRUE`, `attribute_signature = 'DEFAULT'`, `variant_label = 'Mặc định'` | **0 dòng** | Tham chiếu `variant_id` thống nhất; Storefront ẩn hoàn toàn bộ chọn phân loại, nút "Thêm vào giỏ" trỏ thẳng `variant_id` mặc định |

#### SQL minh họa: Truy vấn ma trận Variant + Tồn kho cho trang chi tiết Product (PDP)
```sql
SELECT
  pv.id AS variant_id,
  pv.sku,
  pv.variant_label,
  COALESCE(pv.price_override, p.base_price) AS effective_price,
  COALESCE(pv.compare_at_price_override, p.base_compare_at_price) AS effective_compare_at_price,
  pv.is_default,
  inv.available_qty,
  COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'attribute_code', a.code,
        'attribute_name', a.name,
        'value_id', av.id,
        'value', av.value,
        'hex_color', av.hex_color,
        'sort_order', av.sort_order
      ) ORDER BY a.sort_order, av.sort_order
    ) FILTER (WHERE av.id IS NOT NULL),
    '[]'::jsonb
  ) AS attributes
FROM products p
JOIN product_variants pv ON pv.product_id = p.id
  AND pv.is_active = TRUE AND pv.deleted_at IS NULL
JOIN inventory_items inv ON inv.variant_id = pv.id
  AND inv.warehouse_id = :default_warehouse_id
LEFT JOIN variant_attribute_values vav ON vav.variant_id = pv.id
LEFT JOIN attribute_values av ON av.id = vav.attribute_value_id
LEFT JOIN attributes a ON a.id = av.attribute_id
WHERE p.slug = :slug
  AND p.status = 'ACTIVE'
  AND p.deleted_at IS NULL
GROUP BY pv.id, p.base_price, p.base_compare_at_price, inv.available_qty;
```

---

### 4.2 [Mục B] Quản lý Tồn kho & Chống bán âm tuyệt đối `[Confirmed]`

#### Phân tích 4 chỉ số tồn kho trên `inventory_items`
- `on_hand_qty` (**On-hand Quantity**): Số lượng vật lý đang nằm trong **Warehouse**.
- `reserved_qty` (**Reserved Quantity**): Số lượng đang tạm giữ cho các **Order** chờ thanh toán Online (15 phút) hoặc đã xác nhận chờ xuất kho.
- `available_qty` (**Available Quantity**): Khai báo dưới dạng **Generated Stored Column**:
  ```sql
  available_qty INTEGER GENERATED ALWAYS AS (on_hand_qty - reserved_qty) STORED
  ```
  kết hợp ràng buộc chốt chặn tầng DB:
  ```sql
  CONSTRAINT chk_inventory_non_negative CHECK (
    on_hand_qty >= 0 AND reserved_qty >= 0 AND on_hand_qty >= reserved_qty
  )
  ```
- `sold_qty`: Bộ đếm denormalized cộng dồn khi xuất kho (`STOCK_OUT`), phục vụ thống kê nhanh; số liệu đối soát kế toán chuẩn vẫn luôn truy xuất được từ sổ cái `inventory_transactions`.

#### SQL minh họa 1: Giữ hàng 15 phút tại Checkout — Atomic Conditional Update (Chống bán âm & Deadlock)
> **Quy tắc bắt buộc (`BR-INV-04`):** Trước khi lặp qua các dòng hàng trong Order, tầng ứng dụng **phải sort mảng items theo `variant_id ASC`** để mọi transaction đồng thời luôn lấy row-level lock theo cùng một thứ tự, triệt tiêu hoàn toàn nguy cơ Deadlock.

```sql
-- Chạy bên trong DB Transaction (READ COMMITTED) tạo Order
-- 1. Giữ hàng nguyên tử (Atomic Conditional Update) cho từng SKU theo thứ tự variant_id ASC
UPDATE inventory_items
SET
  reserved_qty = reserved_qty + :requested_qty,
  version      = version + 1,
  updated_at   = NOW()
WHERE warehouse_id = :default_warehouse_id
  AND variant_id   = :variant_id
  AND (on_hand_qty - reserved_qty) >= :requested_qty
RETURNING on_hand_qty, reserved_qty, available_qty, low_stock_threshold, low_stock_alert_sent;

-- Nếu RETURNING trả về 0 dòng => Rollback toàn bộ Transaction, báo lỗi 409 INSUFFICIENT_STOCK.

-- 2. Ghi nhận bản ghi giữ hàng (15 phút cho ZaloPay, NULL expires_at & CONFIRMED cho COD)
INSERT INTO stock_reservations (id, order_id, warehouse_id, variant_id, qty, status, expires_at)
VALUES (:res_id, :order_id, :default_warehouse_id, :variant_id, :requested_qty, 'ACTIVE', NOW() + INTERVAL '15 minutes');

-- 3. Ghi sổ cái append-only
INSERT INTO inventory_transactions (
  warehouse_id, variant_id, type, qty_change,
  on_hand_before, on_hand_after, reserved_before, reserved_after,
  reference_type, reference_id, reference_code
) VALUES (
  :default_warehouse_id, :variant_id, 'RESERVE', :requested_qty,
  :on_hand_after, :on_hand_after, :reserved_after - :requested_qty, :reserved_after,
  'ORDER', :order_id, :order_code
);
```

#### SQL minh họa 2: Kiểm kê / Điều chỉnh tồn kho — Optimistic Locking (`version`)
```sql
-- Nhân viên kho gửi kèm :expected_version đọc từ màn hình trước đó
UPDATE inventory_items
SET
  on_hand_qty = on_hand_qty + :delta_qty,
  version     = version + 1,
  updated_at  = NOW()
WHERE warehouse_id = :warehouse_id
  AND variant_id   = :variant_id
  AND version      = :expected_version
  AND (on_hand_qty + :delta_qty) >= reserved_qty
RETURNING on_hand_qty, reserved_qty, version;

-- Nếu 0 dòng: kiểm tra lại bản ghi để phân biệt:
--   + version đã thay đổi => trả 409 Conflict ("Tồn kho vừa thay đổi bởi giao dịch khác, vui lòng tải lại")
--   + on_hand + delta < reserved => trả 400 Bad Request ("Tồn kho sau điều chỉnh nhỏ hơn số đang giữ cho đơn hàng")
```

#### SQL minh họa 3: Scheduled/manual reconciliation giải phóng hết hạn 15 phút (An toàn với Webhook/Reconcile)
```sql
-- Chạy trong Transaction độc lập cho từng order_id quá hạn (batch nhỏ, scheduler best-effort khi app awake; có thể chạy thủ công khi demo)
-- Bước 1: Chỉ chuyển trạng thái nếu reservation VẪN đang ACTIVE (chống race với Webhook vừa chuyển CONFIRMED)
UPDATE stock_reservations
SET status = 'EXPIRED', updated_at = NOW()
WHERE order_id = :order_id
  AND status = 'ACTIVE'
  AND expires_at <= NOW()
RETURNING warehouse_id, variant_id, qty;

-- Nếu 0 dòng => Webhook ZaloPay vừa kịp xác nhận thanh toán, bỏ qua không hoàn kho!
-- Nếu >= 1 dòng => Giảm reserved_qty tương ứng (sort variant_id ASC), ghi sổ cái RELEASE_EXPIRED,
--                  chuyển orders.order_status = 'CANCELLED', payments.status = 'EXPIRED', và hoàn lượt Coupon.
```

---

### 4.3 [Mục C] Snapshot Đơn hàng Bất biến (`orders` & `order_items`) `[Confirmed]`

Để mọi thao tác sửa tên **Product**, đổi giá bán, đổi ảnh đại diện, ẩn **Variant** hay **Customer** sửa/xóa địa chỉ sau thời điểm đặt hàng **tuyệt đối không làm biến dạng lịch sử Order** (`GBR-05`):
1. **Trên `order_items`**: Lưu cứng 7 cột snapshot dạng cột phẳng (`product_name_snapshot`, `variant_label_snapshot`, `sku_snapshot`, `image_url_snapshot`, `original_price_snapshot`, `unit_price_snapshot`, `weight_grams_snapshot`) kết hợp `allocated_discount` (phân bổ giảm giá pro-rata).
2. **Trên `orders`**: Lưu cứng 2 cột JSONB có lược đồ chuẩn hóa:
   - `shipping_address_snapshot`:
     ```json
     {
       "recipient_name": "Nguyễn Văn An",
       "recipient_phone": "0901234567",
       "province_id": 202,
       "province_name": "TP. Hồ Chí Minh",
       "district_id": 1442,
       "district_name": "Quận 1",
       "ward_code": "20101",
       "ward_name": "Phường Bến Nghé",
       "street_address": "123 Lê Lợi"
     }
     ```
   - `coupon_snapshots`:
     ```json
     [
       {
         "coupon_id": "01941a2b-...",
         "code": "WELCOME15",
         "discount_type": "PERCENTAGE",
         "discount_value": 15,
         "max_discount_amount": 100000,
         "applied_discount_amount": 67500
       }
     ]
     ```
3. **Bảo toàn Khóa ngoại**: Vẫn giữ `product_id` và `variant_id` trên `order_items` với `ON DELETE RESTRICT` kết hợp chính sách **Soft Delete (`deleted_at`)** trên Catalog, giúp hệ thống vừa hiển thị lịch sử bất biến 100%, vừa liên kết được cho báo cáo Top bán chạy và xác thực **Verified Buyer** khi đánh giá.

---

### 4.4 [Mục D] Thanh toán & Webhook Idempotency `[Confirmed]`

Khi cổng thanh toán **ZaloPay Sandbox** gửi lặp cùng 1 Webhook (2–5 lần do timeout mạng) hoặc Webhook đến song song với **Active Query Job**:
1. **Tầng DB Constraint (Chốt chặn cứng)**:
   - Partial Unique Index `uq_pay_tx_gateway_tx_id` trên `payment_transactions(gateway, gateway_transaction_id) WHERE gateway_transaction_id IS NOT NULL`.
   - Unique Index `uq_pay_tx_app_trans_id` trên `payment_transactions(app_trans_id)` và `uq_refunds_idempotency` trên `refunds(idempotency_key)`.
2. **Tầng Transaction Lock ngắn (`SELECT ... FOR UPDATE`)**:
   ```sql
   -- 1. Đã verify chữ ký HMAC-SHA256 hợp lệ và ghi payment_webhook_logs
   BEGIN;

   -- 2. Khóa hàng payments theo app_trans_id để tuần tự hóa các webhook đến cùng 100ms
   SELECT p.id, p.order_id, p.status, p.amount, pt.id AS tx_id, pt.status AS tx_status
   FROM payment_transactions pt
   JOIN payments p ON p.id = pt.payment_id
   WHERE pt.app_trans_id = :app_trans_id
   FOR UPDATE OF p;

   -- 3. Kiểm tra Idempotency:
   --    Nếu p.status = 'PAID' (và trùng zp_trans_id) => COMMIT, cập nhật webhook_log.duplicate_ignored = TRUE,
   --    trả HTTP 200 { return_code: 1 } cho ZaloPay ngừng retry (KHÔNG gửi lại Email, KHÔNG đổi kho).

   -- 4. Đối chiếu số tiền (BR-07-06): nếu :callback_amount != p.amount => gắn DISCREPANCY, cảnh báo Admin.

   -- 5. Cập nhật nguyên tử Payment + PaymentTransaction + Order + StockReservation:
   UPDATE payment_transactions
   SET status = 'SUCCEEDED', gateway_transaction_id = :zp_trans_id, source = 'WEBHOOK', completed_at = NOW()
   WHERE id = :tx_id;

   UPDATE payments
   SET status = 'PAID', paid_at = NOW(), updated_at = NOW()
   WHERE id = :payment_id;

   UPDATE orders
   SET payment_status = 'PAID', order_status = 'CONFIRMED', confirmed_at = NOW(), updated_at = NOW()
   WHERE id = :order_id AND order_status = 'PENDING_PAYMENT';

   UPDATE stock_reservations
   SET status = 'CONFIRMED', expires_at = NULL, updated_at = NOW()
   WHERE order_id = :order_id AND status = 'ACTIVE';

   COMMIT;
   ```

---

### 4.5 [Mục E] Khuyến mãi chống vượt lượt dùng (Coupon Concurrency Control) `[Confirmed]`

Để chặn đồng thời 2 kịch bản race condition: (1) nhiều **Customer** tranh nhau suất cuối cùng của `max_uses`, và (2) cùng 1 **Customer** mở 2 tab bấm đặt hàng cùng mili-giây để vượt `max_uses_per_customer = 1`:

```sql
-- Chạy trong cùng DB Transaction tạo Order
-- 1. Khóa nhẹ theo cặp (coupon_id, user_id) ở mức Transaction để chặn 1 Customer bấm 2 tab song song
SELECT pg_advisory_xact_lock(hashtext(:coupon_id::text || ':' || :user_id::text));

-- 2. Kiểm tra số lượt đã dùng của chính Customer này
SELECT COUNT(*) AS user_used_count
FROM coupon_usages
WHERE coupon_id = :coupon_id
  AND user_id   = :user_id
  AND status    = 'APPLIED';
-- Nếu user_used_count >= coupon.max_uses_per_customer => Rollback & báo lỗi 409 COUPON_USER_LIMIT_EXCEEDED

-- 3. Tăng tổng lượt dùng nguyên tử (Atomic Conditional Update)
UPDATE coupons
SET used_count = used_count + 1, updated_at = NOW()
WHERE id = :coupon_id
  AND status = 'ACTIVE'
  AND deleted_at IS NULL
  AND NOW() >= starts_at
  AND NOW() <= ends_at
  AND (max_uses IS NULL OR used_count < max_uses)
RETURNING id, used_count, max_uses;
-- Nếu 0 dòng => Rollback & báo lỗi 409 COUPON_EXHAUSTED_OR_INACTIVE

-- 4. Ghi nhận lịch sử tiêu thụ
INSERT INTO coupon_usages (id, coupon_id, user_id, order_id, discount_amount, status)
VALUES (:usage_id, :coupon_id, :user_id, :order_id, :discount_amount, 'APPLIED');
```

**Hoàn lượt dùng khi hủy Order / hết hạn 15 phút (`FR-PROMO-11`):**
```sql
-- Chỉ hoàn khi bản ghi usage vẫn đang ở trạng thái APPLIED (chống hoàn trùng)
WITH released AS (
  UPDATE coupon_usages
  SET status = 'RELEASED', released_at = NOW()
  WHERE order_id = :order_id AND status = 'APPLIED'
  RETURNING coupon_id
)
UPDATE coupons c
SET used_count = GREATEST(c.used_count - 1, 0), updated_at = NOW()
FROM released r
WHERE c.id = r.coupon_id;
```

---

### 4.6 [Mục F] Tối ưu Database & Vận hành Production

#### 1. Normalization (3NF) vs Denormalization có chủ đích `[Proposal]`
- **Giữ chuẩn 3NF** cho toàn bộ dữ liệu giao dịch lõi (RBAC, Catalog Attributes, Inventory Ledger, Payment Transactions, Coupon Scopes) để đảm bảo không có dị thường cập nhật (update anomaly).
- **Denormalization có kiểm soát (chỉ ở 5 điểm có lý do hiệu năng/nghiệp vụ rõ ràng):**
  1. `products.avg_rating` & `products.review_count`: Tránh chạy `AVG()`/`COUNT()` trên hàng chục nghìn review mỗi lần tải trang PLP/PDP; đồng bộ nguyên tử trong Transaction khi tạo/sửa/ẩn review (`EC-11-01`).
  2. `products.min_price`, `products.max_price`, `products.total_sold`: Phục vụ lọc khoảng giá và sắp xếp "Giá tăng/giảm", "Bán chạy" trên PLP có dùng B-Tree Index mà không phải `GROUP BY` toàn bảng `product_variants` / `order_items`.
  3. `products.search_text`: Lưu sẵn chuỗi đã `unaccent(lower(...))` để GIN Index `pg_trgm` hoạt động trực tiếp, không gọi hàm trong mệnh đề `WHERE`.
  4. `orders` & `order_items` snapshots: Bắt buộc theo nghiệp vụ kế toán & lịch sử (`GBR-05`).
  5. `orders.payment_status`, `orders.shipment_status`, `orders.return_status`: Đồng bộ với trạng thái mới nhất của `payments`/`shipments`/`return_requests` để màn hình Admin lọc chéo 4 trục trực tiếp trên bảng `orders` mà không phải JOIN 3 bảng lớn.

#### 2. Bảng tổng hợp Chiến lược Index & Composite Index (Mọi Index đều gắn truy vấn thực tế)
> **Nguyên tắc:** Không tạo index trên các cột selectivity thấp đứng độc lập (như `gender`, `is_active` một mình) để tránh làm chậm thao tác `INSERT`/`UPDATE` và phình bộ nhớ RAM.

| Bảng | Tên Index | Loại & Định nghĩa | Truy vấn thực tế phục vụ |
| :--- | :--- | :--- | :--- |
| `products` | `idx_products_search_trgm` | `GIN (search_text gin_trgm_ops) WHERE status='ACTIVE' AND deleted_at IS NULL` | Tìm kiếm tiếng Việt không dấu / gõ sai nhẹ (`ILIKE`, `%`) |
| `products` | `idx_products_cat_status_created` | `BTREE (category_id, status, created_at DESC) WHERE deleted_at IS NULL` | Trang `/categories/[slug]` mặc định mới nhất |
| `products` | `idx_products_status_min_price` | `BTREE (status, min_price) WHERE deleted_at IS NULL` | Lọc khoảng giá & sắp xếp giá trên `/products` |
| `product_variants` | `uq_product_variants_sku_active` | `UNIQUE (sku) WHERE deleted_at IS NULL` | Chống trùng SKU & tra cứu mã SKU |
| `variant_attribute_values` | `idx_vav_attr_value_variant` | `BTREE (attribute_value_id, variant_id)` | Lọc sản phẩm theo Màu sắc / Kích thước trên Storefront |
| `inventory_items` | `uq_inventory_wh_variant` | `UNIQUE (warehouse_id, variant_id)` | Atomic Conditional Update giữ hàng tại Checkout |
| `stock_reservations` | `idx_stock_res_active_expires` | `BTREE (expires_at) WHERE status='ACTIVE'` | Scheduler best-effort + lazy sweep/manual reconcile quét giữ hàng hết hạn 15 phút |
| `orders` | `idx_orders_user_created` | `BTREE (user_id, created_at DESC)` | Trang lịch sử đơn hàng `/account/orders` |
| `orders` | `idx_orders_payment_shipment` | `BTREE (payment_status, shipment_status, created_at DESC)` | Bộ lọc đa trục trên Admin Portal |
| `payment_transactions` | `uq_pay_tx_gateway_tx_id` | `UNIQUE (gateway, gateway_transaction_id) WHERE gateway_transaction_id IS NOT NULL` | Chống ghi trùng giao dịch khi ZaloPay gọi lặp Webhook |
| `shipments` | `uq_shipments_one_active_per_order` | `UNIQUE (order_id) WHERE status != 'CANCELLED'` | Chống tạo 2 vận đơn GHN đang chạy cho cùng 1 Order |
| `coupon_usages` | `idx_coupon_usages_coupon_user` | `BTREE (coupon_id, user_id) WHERE status='APPLIED'` | Kiểm tra `max_uses_per_customer` trong Checkout |
| `reviews` | `uq_reviews_order_variant` | `UNIQUE (order_id, variant_id)` | Ràng buộc cứng 1 đánh giá / SKU / Order (`Verified Buyer`) |
| `notifications` | `idx_notifications_recipient_unread` | `BTREE (recipient_id, is_read, created_at DESC)` | Đếm `unread_count` & tải danh sách thông báo In-app |

#### 3. Tìm kiếm tiếng Việt không dấu (`unaccent` + `pg_trgm`)
```sql
-- Truy vấn tìm kiếm chuẩn V1.0 (tên sản phẩm không dấu, gần đúng hoặc mã SKU)
WITH q AS (SELECT unaccent(lower(trim(:keyword))) AS term)
SELECT p.id, p.name, p.slug, p.min_price, p.avg_rating,
       similarity(p.search_text, q.term) AS score
FROM products p, q
WHERE p.status = 'ACTIVE'
  AND p.deleted_at IS NULL
  AND (
    p.search_text % q.term
    OR p.search_text ILIKE '%' || q.term || '%'
    OR EXISTS (
      SELECT 1 FROM product_variants pv
      WHERE pv.product_id = p.id AND pv.deleted_at IS NULL
        AND pv.sku ILIKE '%' || upper(trim(:keyword)) || '%'
    )
  )
ORDER BY score DESC, p.total_sold DESC
LIMIT 20;
```

#### 4. Transaction & Isolation Level `[Confirmed]`
- **Chọn `READ COMMITTED`** (mặc định của PostgreSQL) cho toàn bộ hệ thống.
- **Lý do kỹ thuật:** Trong PostgreSQL `READ COMMITTED`, khi 2 giao dịch cùng chạy câu `UPDATE inventory_items ... WHERE (on_hand_qty - reserved_qty) >= :qty`, giao dịch đến sau sẽ chờ row-level lock của giao dịch trước kết thúc rồi **tự động đánh giá lại mệnh đề `WHERE` trên phiên bản dữ liệu mới nhất vừa commit**. Nhờ đó chống bán âm 100% mà không phải gánh chi phí retry lỗi `40001 serialization_failure` như khi dùng `SERIALIZABLE`.
- **Nguyên tắc giữ Transaction ngắn:** Tuyệt đối **không** gọi API mạng bên ngoài (ZaloPay, GHN, gửi Email SMTP) bên trong `BEGIN ... COMMIT` của PostgreSQL; mọi lời gọi HTTP ngoài phải chạy trước/sau Transaction hoặc đẩy qua Postgres-backed queue (`enqueue()`) để worker xử lý sau commit.

#### 5. Connection Pooling (Supabase Supavisor) `[Confirmed]`
- **Application Traffic (NestJS trên Render Free, 1 web service):** Kết nối qua **Supavisor Transaction/Pooler** phù hợp Prisma + Supabase Free. Giới hạn connection nhỏ (ví dụ 3-5/process) vì chỉ 1 instance và worker chạy cùng process.
- **Database Migration (CI/CD):** Kết nối qua **Supavisor Session Mode (port `5432`)** hoặc Direct Connection để chạy DDL migration an toàn (hỗ trợ advisory lock của Prisma/TypeORM Migrate).

#### 6. Chiến lược Pagination `[Proposal]`
| Màn hình / API | Kiểu Pagination | Lý do thực tế |
| :--- | :--- | :--- |
| Danh sách **Order** (Customer & Admin), **Audit Logs**, **Inventory Transactions**, **Notifications**, **Reviews** | **Keyset / Cursor Pagination** (`WHERE (created_at, id) < (:cursor_ts, :cursor_id) ORDER BY created_at DESC, id DESC LIMIT :limit`) | Tốc độ ổn định $O(\log N)$ kể cả ở trang sâu (tránh `OFFSET 10000` quét bỏ hàng nghìn dòng) và không bị nhảy/trùng dòng khi có đơn mới phát sinh. |
| Storefront **Product Listing** (`/products`, `/categories/[slug]`, `/search`) & Bảng Admin ít trang (Coupons, Users, Categories) | **Offset Pagination** (`LIMIT / OFFSET` kèm tổng số trang) | Cần hỗ trợ SEO (`?page=2`), nhảy trang trực tiếp và tổng quy mô Catalog V1.0 chỉ 300–5.000 Product nên Offset hoàn toàn đáp ứng P95 ≤ 300ms. |

#### 7. Soft Delete Strategy `[Proposal]`
- Áp dụng `deleted_at TIMESTAMPTZ NULL` trên 8 bảng thực thể lõi (`users`, `categories`, `brands`, `products`, `product_variants`, `warehouses`, `coupons`, `reviews`).
- Mọi ràng buộc `UNIQUE` trên các bảng này đều dùng **Partial Unique Index** (`WHERE deleted_at IS NULL`).
- Tầng Repository / Prisma Client Extension tự động gắn điều kiện `deleted_at IS NULL` cho truy vấn thường, chỉ cho phép bypass khi Admin xem dữ liệu lưu trữ / đối chiếu Order cũ.

#### 8. Backup & Restore `[Confirmed]`
- **V1.0 demo (Supabase Free):** không phụ thuộc PITR trả phí. Dùng `pg_dump` backup theo lịch (GitHub Actions/manual) + export artifacts; mục tiêu thực nghiệm `RPO <= 24h`, `RTO <= 4h` (`NFR-AVAIL-03`).
- **Phase sau (paid):** có thể nâng cấp Supabase/PITR khi có budget và nhu cầu RPO thấp hơn.
- **Quy trình diễn tập:** Thực hiện restore thử nghiệm sang môi trường Staging định kỳ hàng quý để xác nhận tính toàn vẹn của bản sao lưu.

#### 9. Database Migration Workflow `[Proposal]`
- **Công cụ đề xuất:** **Prisma Migrate** (hoặc TypeORM Migrations — khuyến nghị Prisma Migrate vì đồng bộ schema-first TypeScript với NestJS và tự động sinh lịch sử SQL migration rõ ràng trong `prisma/migrations/`).
- **Quy tắc bắt buộc (`NFR-MAINT-02`):**
  1. Mọi thay đổi schema (kể cả `CHECK` constraint, Generated column, Partial Index, `pg_trgm` GIN Index) đều phải viết trong file SQL migration quản lý bằng Git — cấm sửa tay trực tiếp trên Supabase Dashboard ở Staging/Production.
  2. Không bao giờ chỉnh sửa file migration đã được chạy lên Staging/Production; mọi điều chỉnh phải tạo migration mới.
  3. Áp dụng nguyên tắc **Expand-and-Contract** cho các thay đổi phá vỡ (ví dụ đổi tên cột): thêm cột mới → backfill & ghi song song → chuyển đọc sang cột mới → xóa cột cũ ở đợt release sau (Zero-Downtime).
  4. Luôn chụp snapshot backup DB trước khi chạy `prisma migrate deploy` trong pipeline CI/CD Production.
