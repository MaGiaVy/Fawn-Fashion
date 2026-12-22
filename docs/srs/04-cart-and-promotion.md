# SRS Chi tiết: Module 5 (Cart) & Module 10 (Promotion / Coupon)

- **Mã tài liệu**: `SRS-04-CART-PROMO`
- **Phiên bản**: `1.1`
- **Ngày cập nhật**: `2026-12-20`
- **Trạng thái**: `Draft for Review`
- **Tài liệu tham chiếu bắt buộc**:
  - [GLOSSARY.md](../GLOSSARY.md) — Chuẩn thuật ngữ domain
  - [ADR-0001](../adr/0001-online-store-scope-and-phased-ai.md) — Mô hình Online Store (In-stock, nội địa VN) & tách AI sang Phase 12
  - [ADR-0002](../adr/0002-core-domain-policies.md) — Chính sách nghiệp vụ lõi V1.0 (Auth bắt buộc khi đặt Order, Kho lai Optimistic/Atomic, Coupon chuẩn)
  - [ADR-0003](../adr/0003-tech-stack-architecture-and-paas-deployment.md) — Kiến trúc Modular Monolith V1.0 demo no-card: Next.js + NestJS + PostgreSQL (Supabase) + Postgres-backed queue (`enqueue()`), không external cache/queue service ở V1.0 demo
  - [spec.md](../spec.md) — Master SRS baseline
  - [03-inventory.md](./03-inventory.md) — Quy tắc tồn kho/availability dùng chung (lazy sweep)

> **Quy ước đánh dấu yêu cầu trong tài liệu**:
> - `[Confirmed]` Yêu cầu đã được chốt qua khảo sát và ADR.
> - `[Assumption]` Giả định nghiệp vụ hợp lý nhằm hoàn thiện đặc tả, cần xác nhận khi triển khai.
> - `[Proposal]` Đề xuất thiết kế tối ưu trải nghiệm/bảo mật cho V1.0.

---

## 1. Tổng quan & Phạm vi (Scope)

### 1.1. Mục tiêu
- **Module 5 (Cart)**: Cung cấp giỏ hàng linh hoạt, cho phép khách vãng lai (chưa đăng nhập) và **Customer** (đã đăng nhập) chọn mua các **SKU**, thay đổi số lượng hoặc chuyển đổi **Variant** (màu sắc/kích thước) trực tiếp trong **Cart**, kiểm tra `Available Quantity` và giá bán thời gian thực, đồng bộ đa thiết bị cho **Customer**, và hợp nhất (merge) mượt mà khi đăng nhập.
- **Module 10 (Promotion / Coupon)**: Cung cấp công cụ quản trị và áp dụng **Coupon** chuẩn cho cửa hàng thời trang V1.0 (giảm theo phần trăm có trần tối đa, giảm số tiền cố định, miễn phí vận chuyển), kiểm soát chặt chẽ điều kiện hiệu lực, phạm vi áp dụng, quy tắc chống cộng dồn trái phép và chống vượt lượt dùng trong điều kiện truy cập đồng thời (concurrency).

### 1.2. Phân định Phạm vi (In-Scope V1.0 vs Out-of-Scope / Phase sau)

| Hạng mục | Phạm vi V1.0 | Giai đoạn sau (V2 / Phase 12) | Phân loại |
| --- | --- | --- | --- |
| Quản lý **Cart** cơ bản (thêm, sửa số lượng, đổi **Variant** cùng **Product**, xóa dòng, xóa tất cả) | **In-Scope** | — | `[Confirmed]` |
| **Cart** ẩn danh gắn `anonymous_session_id` (HttpOnly cookie) & Merge khi đăng nhập | **In-Scope** | Tận dụng `anonymous_session_id` làm đầu vào cho bài toán AI Anonymous Purchase Intent (Phase 12) | `[Confirmed]` |
| Lưu **Cart** bền vững & đồng bộ đa thiết bị cho **Customer** | **In-Scope** | — | `[Confirmed]` |
| Đối soát thời gian thực `Available Quantity`, trạng thái bán và biến động giá trong **Cart** (qua hàm/view availability dùng chung, lazy sweep) | **In-Scope** | — | `[Confirmed]` |
| Chọn/bỏ chọn từng dòng **SKU** trong **Cart** để đặt **Order** (Partial Checkout) | **In-Scope** | — | `[Proposal]` |
| 3 loại **Coupon**: `PERCENTAGE` (có `max_discount_amount`), `FIXED_AMOUNT`, `FREE_SHIPPING` | **In-Scope** | — | `[Confirmed]` |
| Phạm vi áp dụng **Coupon**: toàn cửa hàng (`ALL_SHOP`), theo **Category**, theo **Product** | **In-Scope** | Áp dụng theo phân hạng **Customer** (VIP/Loyalty Tier) | `[Confirmed]` |
| Giới hạn thời gian, giá trị **Order** tối thiểu, `max_uses`, `max_uses_per_customer`, Atomic Increment & hoàn lượt | **In-Scope** | — | `[Confirmed]` |
| Lưu mã **Coupon** đang áp dụng của **Cart** trong DB (revalidate khi xem/checkout) | **In-Scope** | — | `[Confirmed]` |
| Flash Sale (đếm ngược, giới hạn suất theo khung giờ high-contention) | **Out-of-Scope** | **V2** (theo ADR-002) | `[Confirmed]` |
| Mua nhiều giảm nhiều (Buy-more-save-more / Tiered Quantity Discount / Combo) | **Out-of-Scope** | **V2** | `[Confirmed]` |
| Khuyến mãi tự động không cần nhập mã (Auto-applied Promotion) & Quà tặng kèm (Gift with Purchase) | **Out-of-Scope** | **V2** | `[Confirmed]` |
| Nhắc nhở **Cart** bỏ quên tự động cá nhân hóa bằng AI (Abandoned Cart AI) | **Out-of-Scope** | **Phase 12** | `[Confirmed]` |

---

## 2. Actors & Ma trận phân quyền (RBAC Matrix)

Hệ thống sử dụng đúng 6 role nội bộ chuẩn (`SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`, `CUSTOMER`) và **Guest** (khách chưa đăng nhập; runtime identity `ANONYMOUS`, không phải role trong DB).

| Chức năng / Thao tác | `ANONYMOUS` | `CUSTOMER` | `CS_STAFF` | `ORDER_STAFF` | `WAREHOUSE_MANAGER` | `ADMIN` | `SUPER_ADMIN` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Thêm / Sửa số lượng / Đổi **Variant** / Xóa **SKU** trong **Cart** của mình | Có | Có | Không | Không | Không | Không | Không |
| Xem **Cart** & kiểm tra `Available Quantity`, giá mới nhất | Có | Có | Không | Không | Không | Không | Không |
| Hợp nhất (Merge) **Cart** ẩn danh vào tài khoản khi đăng nhập | Không | Có (tự động) | Không | Không | Không | Không | Không |
| Xem danh sách **Coupon** công khai khả dụng | Có (xem) | Có | Có | Có | Không | Có | Có |
| Áp dụng / Gỡ **Coupon** (Preview) trong **Cart** | Không\* | Có | Không | Không | Không | Không | Không |
| Tạo mới / Chỉnh sửa / Tạm ngưng / Hủy **Coupon** | Không | Không | Không | Không | Không | Có | Có |
| Xem danh sách, chi tiết & báo cáo lượt dùng **Coupon** | Không | Không | Chỉ xem | Chỉ xem | Không | Có | Có |
| Tra cứu lịch sử áp dụng **Coupon** của một **Customer** (hỗ trợ CSKH) | Không | Chỉ của mình | Có | Chỉ xem | Không | Có | Có |

> \* **Ghi chú**: Khách `ANONYMOUS` có thể xem danh sách **Coupon** công khai nhưng khi nhập mã để áp dụng cần đăng nhập **Customer** để hệ thống kiểm tra chính xác giới hạn `max_uses_per_customer` (phù hợp với chính sách bắt buộc đăng nhập khi đặt **Order** trong ADR-002) `[Assumption]`.

---

## PHẦN A: MODULE 5 — CART (GIỎ HÀNG)

### A.1. Danh sách Functional Requirements (FR-CART)

| Mã FR | Tên yêu cầu | Mô tả chi tiết | Phân loại |
| --- | --- | --- | --- |
| `FR-CART-01` | Thêm **SKU** vào **Cart** | Cho phép thêm một **SKU** cụ thể với số lượng nguyên dương vào **Cart** của **Customer** hoặc **Cart** ẩn danh. Nếu **SKU** đã tồn tại trong **Cart**, cộng dồn số lượng và kiểm tra không vượt quá `Available Quantity` và ngưỡng tối đa mỗi **SKU**. | `[Confirmed]` |
| `FR-CART-02` | Xem **Cart** & Đối soát thời gian thực | Khi mở **Cart**, hệ thống truy vấn dữ liệu mới nhất từ Server cho từng **SKU**: `Available Quantity` (qua hàm/view availability dùng chung, lazy sweep reservation hết hạn), `sale_price`, `original_price`, trạng thái hiển thị của **Product** và **Variant**. Không tin dữ liệu cache cũ ở phía trình duyệt. | `[Confirmed]` |
| `FR-CART-03` | Cập nhật số lượng **SKU** | Cho phép tăng/giảm (`+` / `-`) hoặc nhập trực tiếp số lượng cho từng dòng **SKU**. Nếu nhập `0`, hiển thị xác nhận xóa dòng **SKU** khỏi **Cart**. | `[Confirmed]` |
| `FR-CART-04` | Đổi **Variant** trực tiếp trong **Cart** | Cho phép thay đổi màu sắc hoặc kích thước của một dòng **Cart** sang một **SKU** khác thuộc cùng **Product** ngay tại giao diện **Cart** mà không phải quay lại trang chi tiết **Product**. | `[Confirmed]` |
| `FR-CART-05` | Xóa dòng **SKU** / Xóa toàn bộ **Cart** | Cho phép xóa từng dòng **SKU**, xóa hàng loạt các dòng đã chọn, hoặc dọn sạch các dòng **SKU** đã hết hàng/ngừng bán bằng 1 thao tác. | `[Confirmed]` |
| `FR-CART-06` | Tạm tính tổng tiền **Cart** | Tự động tính `subtotal` (tổng `sale_price * quantity` của các dòng hợp lệ được chọn), số tiền giảm giá dự kiến từ **Coupon** (nếu đã chọn) và `estimated_total` (chưa bao gồm phí vận chuyển cuối cùng theo địa chỉ). | `[Confirmed]` |
| `FR-CART-07` | Lưu **Cart** bền vững & Đồng bộ đa thiết bị | **Cart** của **Customer** được lưu trên PostgreSQL gắn với `customer_id`. Khi đăng xuất rồi đăng nhập lại hoặc mở trên thiết bị khác (web desktop / mobile web), **Cart** luôn đồng bộ nhất quán. | `[Confirmed]` |
| `FR-CART-08` | **Cart** ẩn danh (Anonymous Cart) | **Guest** chưa đăng nhập được cấp `anonymous_session_id` (UUIDv4, lưu trong HttpOnly cookie). Bản ghi `carts` DB chỉ được tạo khi **Guest** thêm **SKU** đầu tiên (không tạo cart rỗng khi chỉ vào trang). **Cart** ẩn danh lưu DB với `customer_id = NULL`, `session_id = anonymous_session_id` để hỗ trợ merge sau login. | `[Confirmed]` |
| `FR-CART-09` | Hợp nhất (Merge) **Cart** khi đăng nhập | Ngay khi khách đăng nhập hoặc đăng ký tài khoản **Customer**, hệ thống tự động hợp nhất các dòng **SKU** từ Anonymous Cart (nếu có) vào Customer Cart, xử lý trùng **SKU** và giới hạn tồn kho, sau đó xóa/vô hiệu hóa Anonymous Cart cũ. | `[Confirmed]` |
| `FR-CART-10` | Cảnh báo biến động tồn kho, trạng thái bán & giá | Phát hiện và gắn cờ cảnh báo rõ ràng cho từng dòng **Cart** khi: (1) `Available Quantity = 0`, (2) `quantity > Available Quantity`, (3) **Product**/**Variant** bị ẩn hoặc ngừng kinh doanh, (4) `current_sale_price != unit_price_at_added`. Chặn tiến hành đặt **Order** với các dòng không hợp lệ. | `[Confirmed]` |
| `FR-CART-11` | Chọn/bỏ chọn dòng **SKU** để đặt **Order** | Cho phép **Customer** tích chọn một phần hoặc toàn bộ các dòng **SKU** hợp lệ trong **Cart** để chuyển sang bước đặt **Order**; các dòng không chọn vẫn được giữ nguyên trong **Cart**. | `[Proposal]` |
| `FR-CART-13` | Lưu **Coupon** áp dụng của **Cart** | Lưu mã **Coupon** đang áp dụng trong DB gắn với **Cart** của **Customer** (2 slot: `applied_discount_code` và `applied_freeship_code`, nullable). Khi xem **Cart**/checkout phải revalidate; nếu không còn hợp lệ thì tự gỡ và trả lý do. | `[Confirmed]` |
| `FR-CART-12` | Dọn dẹp **Cart** tự động | (1) Xóa các dòng **SKU** đã được chuyển thành **Order** thành công ngay sau khi tạo **Order**. (2) Scheduled cleanup job (Postgres-backed scheduler, best-effort khi app awake; có thể chạy bù khi có request/health/admin trigger) xóa các Anonymous Cart không hoạt động quá `guest_cart_ttl_days` (mặc định **14 ngày**, cấu hình trong settings, không hard-code). | `[Confirmed]` |

---

### A.2. Use Case Specifications (Module 5 — Cart)

#### UC-CART-01: Thêm SKU vào Cart
- **Actor**: `ANONYMOUS` hoặc `CUSTOMER`.
- **Preconditions**:
  - **Product** đang ở trạng thái hiển thị (`PUBLISHED`/`ACTIVE`).
  - **Variant** và **SKU** tương ứng đang hoạt động (`is_active = true`).
- **Trigger**: Người dùng chọn màu sắc, kích thước, số lượng trên trang chi tiết **Product** (hoặc Quick-Add) và nhấn "Thêm vào giỏ".
- **Main Flow**:
  1. Client gửi yêu cầu `add_to_cart(sku_id, quantity)`.
  2. Hệ thống xác định danh tính **Cart**:
     - Nếu đã đăng nhập (`CUSTOMER`): lấy hoặc khởi tạo **Cart** gắn với `customer_id`.
     - Nếu chưa đăng nhập (`ANONYMOUS`): đọc `anonymous_session_id` từ cookie; nếu chưa có, sinh UUIDv4 mới, thiết lập HTTP-only cookie và khởi tạo **Cart** gắn `session_id`.
  3. Hệ thống truy vấn **SKU** trong DB: kiểm tra **Product** đang mở bán, **SKU** đang hoạt động, và lấy `Available Quantity` hiện tại cùng `sale_price` mới nhất.
  4. Hệ thống kiểm tra dòng **SKU** này đã có trong **Cart** chưa:
     - Chưa có: tính `target_qty = quantity`.
     - Đã có: tính `target_qty = existing_qty + quantity`.
  5. Hệ thống kiểm tra `target_qty <= Available Quantity` và `target_qty <= MAX_QTY_PER_SKU` (20) và tổng số dòng **SKU** trong **Cart** `<= MAX_LINES_PER_CART` (50).
  6. Hệ thống lưu/cập nhật dòng **Cart** với `quantity = target_qty`, `unit_price_at_added = current_sale_price`, `is_selected = true`, cập nhật `updated_at`.
  7. Hệ thống trả về thông tin **Cart** cập nhật (tổng số lượng biểu tượng giỏ hàng và chi tiết dòng vừa thêm).
- **Alternative Flows**:
  - **AF-1 (SKU đã có trong Cart và cộng dồn vượt tồn kho)**: Nếu `existing_qty + quantity > Available Quantity`, hệ thống từ chối thêm mới, giữ nguyên `existing_qty` và trả về thông báo: *"Bạn đã có {existing_qty} sản phẩm này trong giỏ. Kho chỉ còn {available_qty} sản phẩm."*
- **Exception Flows**:
  - **EF-1 (Hết hàng)**: `Available Quantity = 0` → trả lỗi `OUT_OF_STOCK` ("Sản phẩm này vừa hết hàng").
  - **EF-2 (Product/SKU ngừng bán)**: **Product** bị ẩn hoặc **SKU** bị vô hiệu hóa → trả lỗi `SKU_UNAVAILABLE` ("Phiên bản sản phẩm hiện không còn kinh doanh").
  - **EF-3 (Vượt giới hạn số dòng Cart)**: **Cart** đã đạt 50 dòng **SKU** khác nhau → trả lỗi `CART_LIMIT_EXCEEDED`.
- **Postconditions**: Dòng **SKU** được lưu bền vững trong DB; **KHÔNG** thay đổi `Reserved Quantity` hay `On-hand Quantity` trong kho.

---

#### UC-CART-02: Xem Cart & Đối soát thời gian thực
- **Actor**: `ANONYMOUS` hoặc `CUSTOMER`.
- **Preconditions**: Người dùng truy cập trang **Cart** hoặc mở Mini-Cart drawer.
- **Trigger**: Người dùng mở trang **Cart** hoặc nhấn tải lại.
- **Main Flow**:
  1. Hệ thống tải toàn bộ các dòng **SKU** trong **Cart** của người dùng, join trực tiếp với dữ liệu **Product**, **Variant**, **SKU** và dữ liệu tồn kho (**Warehouse** mặc định) theo thời gian thực. `Available Quantity` phải được tính qua hàm/view availability dùng chung (SRS-03), có lazy sweep reservation hết hạn.
  2. Với từng dòng **SKU**, hệ thống thực hiện đối soát 4 điều kiện theo thứ tự ưu tiên:
     - **Kiểm tra trạng thái bán**: Nếu **Product** không còn `ACTIVE` hoặc **SKU** không còn `is_active` → gắn cờ `line_status = UNAVAILABLE`, tự động đặt `is_selected = false`.
     - **Kiểm tra hết hàng**: Nếu `Available Quantity = 0` → gắn cờ `line_status = OUT_OF_STOCK`, tự động đặt `is_selected = false`.
     - **Kiểm tra thiếu tồn kho**: Nếu `0 < Available Quantity < quantity` → gắn cờ `line_status = INSUFFICIENT_STOCK`, đính kèm `max_available = Available Quantity`, hiển thị nút gợi ý "Cập nhật về {Available Quantity}".
     - **Kiểm tra biến động giá**: So sánh `current_sale_price` với `unit_price_at_added`. Nếu khác nhau → gắn cờ `price_changed = true`, trả về cả `old_price` (`unit_price_at_added`) và `current_price` (`current_sale_price`) để UI hiển thị cảnh báo tăng/giảm giá rõ ràng.
  3. Hệ thống tính `subtotal` dựa trên `current_sale_price` (tuyệt đối không dùng `unit_price_at_added`) của các dòng có `is_selected = true` và `line_status = AVAILABLE`.
  4. Nếu có **Coupon** đang được áp dụng trong DB của **Cart** (chỉ với `CUSTOMER`), hệ thống chạy lại kiểm tra điều kiện **Coupon** trên `subtotal`/phạm vi mới nhất; nếu không còn đủ điều kiện thì tự động gỡ **Coupon**, cập nhật DB và trả về lý do rõ ràng.
  5. Hệ thống trả về danh sách dòng **Cart** kèm cờ cảnh báo, danh sách **Variant** thay thế khả dụng (để phục vụ đổi màu/size), mã coupon đang áp dụng (nếu còn hợp lệ) và bảng tạm tính tiền.
- **Alternative Flows**:
  - **AF-1 (Cart trống)**: Trả về danh sách rỗng và gợi ý tiếp tục mua sắm.
- **Exception Flows**:
  - **EF-1 (Lỗi kết nối DB)**: Trả lỗi hệ thống `503` và yêu cầu thử lại, không hiển thị giá/tồn kho sai lệch.
- **Postconditions**: Người dùng nhìn thấy trạng thái tồn kho và giá bán chính xác tại thời điểm hiện tại.

---

#### UC-CART-03: Cập nhật số lượng SKU trong Cart
- **Actor**: `ANONYMOUS` hoặc `CUSTOMER`.
- **Preconditions**: Dòng **SKU** đang tồn tại trong **Cart**.
- **Trigger**: Người dùng nhấn `+`, `-`, hoặc nhập số lượng mới `new_quantity`.
- **Main Flow**:
  1. Client gửi yêu cầu `update_cart_line_quantity(cart_line_id, new_quantity)`.
  2. Nếu `new_quantity = 0`: hệ thống chuyển sang luồng xóa dòng **SKU** (`UC-CART-05`).
  3. Hệ thống kiểm tra `new_quantity` là số nguyên dương trong `[1, MAX_QTY_PER_SKU]`.
  4. Hệ thống kiểm tra `Available Quantity` thời gian thực của **SKU**.
  5. Nếu `new_quantity <= Available Quantity`: cập nhật `quantity = new_quantity`, cập nhật `unit_price_at_added = current_sale_price` (nếu người dùng đã xác nhận tiếp tục mua ở mức giá mới), tính lại tạm tính **Cart** và **Coupon** (nếu có).
  6. Trả về trạng thái **Cart** mới.
- **Alternative Flows**:
  - **AF-1 (Giảm số lượng về mức tồn kho còn lại)**: Khi dòng đang bị cờ `INSUFFICIENT_STOCK` và người dùng giảm `new_quantity <= Available Quantity`, cờ cảnh báo được xóa và dòng trở lại trạng thái `AVAILABLE`.
- **Exception Flows**:
  - **EF-1 (Vượt tồn kho)**: `new_quantity > Available Quantity` → từ chối cập nhật và trả về `Available Quantity` tối đa có thể đặt.
- **Postconditions**: Số lượng mới được lưu và tạm tính tổng tiền được cập nhật.

---

#### UC-CART-04: Đổi màu sắc / kích thước (chuyển SKU) trực tiếp trong Cart
- **Actor**: `ANONYMOUS` hoặc `CUSTOMER`.
- **Preconditions**: Dòng **SKU** gốc (`source_cart_line_id`) đang có trong **Cart** và **Product** cha có ít nhất 2 **Variant**.
- **Trigger**: Người dùng nhấn vào bộ chọn Màu sắc / Kích thước ngay trên dòng **Cart** và chọn tổ hợp mới tương ứng với `target_sku_id`.
- **Main Flow**:
  1. Hệ thống tải danh sách các **Variant** thuộc cùng `product_id` của dòng **Cart**, đánh dấu rõ những **SKU** nào đang còn hàng (`Available Quantity > 0`) và những **SKU** nào hết hàng.
  2. Người dùng chọn `target_sku_id` mới (phải thuộc cùng `product_id` với `source_sku_id`).
  3. Hệ thống kiểm tra `target_sku_id` đang hoạt động và có `Available Quantity > 0`.
  4. Hệ thống kiểm tra xem `target_sku_id` đã tồn tại ở một dòng khác trong cùng **Cart** chưa:
     - **Trường hợp 1 (Chưa tồn tại)**: Cập nhật trực tiếp `sku_id = target_sku_id`, cập nhật `unit_price_at_added = target_sku.sale_price`. Nếu `source_quantity > target_sku.available_quantity`, tự động điều chỉnh `quantity = target_sku.available_quantity` kèm thông báo cảnh báo.
     - **Trường hợp 2 (Đã tồn tại ở dòng khác `existing_line`)**: Gộp 2 dòng thành 1 dòng duy nhất tại `existing_line` với `merged_qty = min(existing_line.quantity + source_quantity, target_sku.available_quantity, MAX_QTY_PER_SKU)`, xóa dòng `source_cart_line_id`, và thông báo rõ nếu số lượng bị cắt trần theo tồn kho.
  5. Tính lại tạm tính **Cart** (vì **Variant** khác nhau có thể có `sale_price` khác nhau) và kiểm tra lại **Coupon** đang áp dụng.
  6. Trả về **Cart** cập nhật.
- **Exception Flows**:
  - **EF-1 (Target SKU khác Product)**: Từ chối với lỗi `INVALID_VARIANT_SWITCH` (chống thao túng API đổi sang **Product** khác).
  - **EF-2 (Target SKU hết hàng)**: Từ chối đổi và báo "Phân loại màu/size này hiện đã hết hàng".
- **Postconditions**: Dòng **Cart** phản ánh đúng `target_sku_id`, giá bán và số lượng hợp lệ.

---

#### UC-CART-05: Xóa dòng SKU khỏi Cart
- **Actor**: `ANONYMOUS` hoặc `CUSTOMER`.
- **Preconditions**: **Cart** có ít nhất 1 dòng **SKU**.
- **Trigger**: Người dùng nhấn nút xóa trên 1 dòng **SKU**, hoặc nhấn "Xóa các sản phẩm đã chọn", hoặc nhấn "Xóa sản phẩm hết hàng".
- **Main Flow**:
  1. Hệ thống xóa cứng các bản ghi `cart_lines` tương ứng thuộc quyền sở hữu của **Cart** hiện tại.
  2. Tính lại `subtotal` và kiểm tra lại điều kiện **Coupon** đang gắn tạm (nếu không còn đạt `min_order_amount` hoặc không còn **SKU** thuộc phạm vi **Coupon** thì gỡ **Coupon**).
  3. Trả về **Cart** cập nhật.
- **Postconditions**: Các dòng **SKU** bị xóa khỏi DB; nếu không còn dòng nào, **Cart** ở trạng thái rỗng.

---

#### UC-CART-06: Hợp nhất (Merge) Anonymous Cart vào Customer Cart khi đăng nhập
- **Actor**: `CUSTOMER` (hệ thống tự động kích hoạt sau khi xác thực thành công).
- **Preconditions**: Trình duyệt có cookie `anonymous_session_id` gắn với một Anonymous Cart chứa ít nhất 1 dòng **SKU**.
- **Trigger**: Người dùng hoàn tất đăng nhập (Email/Password hoặc Google OAuth) hoặc đăng ký tài khoản mới.
- **Main Flow**:
  1. Trong cùng luồng hậu đăng nhập, hệ thống đọc Anonymous Cart theo `anonymous_session_id` và Customer Cart theo `customer_id` (tạo mới Customer Cart nếu chưa có).
  2. Trong một database transaction, hệ thống duyệt từng dòng `anon_line` trong Anonymous Cart:
     - Nếu `sku_id` chưa có trong Customer Cart: thêm dòng mới (nếu tổng số dòng chưa vượt 50) với `quantity = min(anon_line.quantity, current_available_qty, MAX_QTY_PER_SKU)` (nếu `current_available_qty = 0`, vẫn giữ nguyên số lượng gốc để hiển thị cảnh báo hết hàng).
     - Nếu `sku_id` đã có trong Customer Cart (`cust_line`): cộng dồn `new_qty = min(cust_line.quantity + anon_line.quantity, current_available_qty, MAX_QTY_PER_SKU)`. Nếu `cust_line.quantity + anon_line.quantity` bị cắt trần, ghi cờ thông báo để UI hiển thị toast nhẹ cho **Customer**.
  3. Nếu Customer Cart chưa có coupon áp dụng nhưng có dữ liệu coupon đã chọn hợp lệ ở ngữ cảnh checkout trước login (nếu có), hệ thống chỉ giữ lại sau khi revalidate; coupon không hợp lệ thì bỏ và trả lý do.
  4. Đánh dấu Anonymous Cart đã hợp nhất (hoặc xóa bản ghi Anonymous Cart) và xóa/rotate cookie `anonymous_session_id` khỏi luồng cart hiện hành.
  5. Trả về Customer Cart đã hợp nhất.
- **Exception Flows**:
  - **EF-1 (Anonymous Cart đã hết TTL hoặc không tồn tại)**: Bỏ qua merge, trả về Customer Cart hiện có.
- **Alternative Flows**:
  - **AF-1 (Anonymous Cart rỗng hoặc không tồn tại)**: Bỏ qua bước merge, trả về Customer Cart hiện có.
- **Postconditions**: Toàn bộ sản phẩm người dùng chọn trước khi đăng nhập đều hiện diện trong Customer Cart và đồng bộ trên mọi thiết bị.

---

### A.3. Business Rules (Module 5 — Cart)

| Mã BR | Tên quy tắc | Nội dung chi tiết | Phân loại |
| --- | --- | --- | --- |
| `BR-CART-01` | **Cart** không khóa tồn kho | Việc thêm hoặc giữ **SKU** trong **Cart** **KHÔNG** làm tăng `Reserved Quantity` và **KHÔNG** làm giảm `Available Quantity`. Tồn kho chỉ được giữ (15 phút) tại thời điểm tạo **Order** (Module 6). | `[Confirmed]` |
| `BR-CART-02` | Công thức tồn kho khả dụng | Mọi kiểm tra tồn kho trong **Cart** đều dựa trên hàm/view availability dùng chung (SRS-03): `Available Quantity = On-hand Quantity - Reserved Quantity` (chỉ tính reservation còn hiệu lực, `expires_at > NOW()` hoặc NULL; lazy sweep). | `[Confirmed]` |
| `BR-CART-03` | Nguồn sự thật duy nhất về giá | Mỗi dòng **Cart** lưu `unit_price_at_added` chỉ để so sánh và cảnh báo người dùng nếu giá đã đổi. Mọi phép tính tạm tính và chuyển sang đặt **Order** BẮT BUỘC lấy `sale_price` mới nhất từ Server/DB. | `[Confirmed]` |
| `BR-CART-04` | Chặn đặt **Order** với dòng lỗi | Hệ thống chỉ cho phép chuyển sang màn hình đặt **Order** khi có ít nhất 1 dòng được chọn (`is_selected = true`) VÀ tất cả các dòng được chọn đều ở trạng thái `AVAILABLE` (`Product` đang bán, `SKU` đang hoạt động, `quantity <= Available Quantity`). Nếu có dòng bị thay đổi giá hoặc coupon bị gỡ do không còn hợp lệ, UI phải hiển thị cảnh báo rõ và yêu cầu **Customer** xác nhận tiếp tục. | `[Confirmed]` |
| `BR-CART-05` | Giới hạn dung lượng **Cart** | Mỗi **Cart** chứa tối đa **50 dòng SKU khác nhau** (`MAX_LINES_PER_CART = 50`) và mỗi dòng **SKU** có số lượng tối đa **20 đơn vị** (`MAX_QTY_PER_SKU = 20`) nhằm ngăn chặn spam giỏ hàng hoặc gom hàng bất thường. | `[Assumption]` |
| `BR-CART-06` | Quy tắc Merge khi đăng nhập | Khi hợp nhất Anonymous Cart vào Customer Cart: trùng **SKU** thì cộng dồn và cắt trần theo `min(Available Quantity, 20)`. Không ghi đè mất các **SKU** cũ đã lưu trong Customer Cart. | `[Confirmed]` |
| `BR-CART-07` | Quy tắc đổi **Variant** cùng **Product** | Thao tác đổi màu/size trong **Cart** chỉ hợp lệ khi `target_sku` thuộc cùng `product_id` với `source_sku`. Nếu `target_sku` đã tồn tại trong **Cart**, tự động gộp thành 1 dòng và cộng dồn số lượng có kiểm tra trần tồn kho. | `[Confirmed]` |
| `BR-CART-08` | Bảo mật Anonymous Session | `anonymous_session_id` sử dụng UUIDv4 ngẫu nhiên (128-bit entropy), lưu qua cookie có cờ `HttpOnly`, `Secure` (production), `SameSite=Lax`. TTL guest cart/anonymous session là `guest_cart_ttl_days` (mặc định **14 ngày**, cấu hình trong settings). Không lưu PII trong cookie. | `[Confirmed]` |
| `BR-CART-09` | Đơn vị tiền tệ | Toàn bộ giá trị tiền tệ tính bằng **VND** (số nguyên không thập phân, không âm). | `[Confirmed]` |
| `BR-CART-10` | Đồng bộ sau khi tạo **Order** | Chỉ xóa khỏi **Cart** những dòng **SKU** đã được đưa vào **Order** vừa tạo thành công; giữ nguyên các dòng **SKU** không được chọn (`is_selected = false`) hoặc không thuộc **Order** đó. | `[Confirmed]` |

---

### A.4. Validation Rules (Module 5 — Cart)

| Tên trường | Kiểu dữ liệu | Bắt buộc | Giới hạn / Định dạng | Thông báo lỗi chuẩn |
| --- | --- | :---: | --- | --- |
| `sku_id` | UUID | Có | Phải tồn tại trong DB, thuộc **Product** đang mở bán | `"Phiên bản sản phẩm không tồn tại hoặc đã ngừng kinh doanh."` |
| `quantity` | Integer | Có | `1 <= quantity <= 20` (khi cập nhật cho phép `0` để xóa) | `"Số lượng phải là số nguyên từ 1 đến 20."` |
| `target_sku_id` | UUID | Có (khi đổi Variant) | Phải tồn tại, `is_active = true`, cùng `product_id` với dòng hiện tại | `"Phân loại màu sắc/kích thước không hợp lệ cho sản phẩm này."` |
| `is_selected` | Boolean | Không | `true` / `false` (mặc định `true` khi thêm mới) | `"Trạng thái chọn sản phẩm không hợp lệ."` |
| `anonymous_session_id` | String (UUIDv4) | Có (nếu chưa đăng nhập) | Đúng định dạng UUIDv4 hợp lệ | *(Hệ thống tự sinh mới nếu cookie không hợp lệ)* |

---

### A.5. Edge Cases & Cách xử lý (Module 5 — Cart)

| Mã EC | Kịch bản Edge Case | Cách xử lý hệ thống |
| --- | --- | --- |
| `EC-CART-01` | **Product** hoặc **SKU** còn hàng lúc thêm vào **Cart**, nhưng hết sạch (`Available Quantity = 0`) lúc **Customer** mở **Cart** | Gắn nhãn "Hết hàng" (`OUT_OF_STOCK`), tự động bỏ tích chọn (`is_selected = false`), làm mờ nút tăng số lượng, vẫn giữ dòng trong **Cart** để khách có thể đổi sang **Variant** (màu/size) khác còn hàng hoặc xóa. |
| `EC-CART-02` | Khách thêm 3 chiếc Áo thun Đen size M, sau đó người khác mua mất, kho chỉ còn 1 chiếc | Gắn cảnh báo `INSUFFICIENT_STOCK`: *"Chỉ còn 1 sản phẩm trong kho"*, chặn tiến hành đặt **Order** nếu chưa điều chỉnh, cung cấp nút 1-click "Giảm về 1". |
| `EC-CART-03` | Admin tăng giá hoặc kết thúc đợt giảm giá của **SKU** sau khi khách đã thêm vào **Cart** | So sánh `current_sale_price != unit_price_at_added`. Hiển thị banner cảnh báo ngay trên dòng **SKU** (ví dụ: *"Giá đã thay đổi từ 250.000đ thành 290.000đ"*), tính tổng tiền theo giá mới `290.000đ`. Khi khách nhấn "Tiến hành đặt hàng", yêu cầu xác nhận giá mới. |
| `EC-CART-04` | Admin ẩn **Product** (`ARCHIVED`/`HIDDEN`) hoặc vô hiệu hóa **SKU** khi nó đang nằm trong **Cart** của 100 người | Không xóa âm thầm gây hoang mang; hiển thị nhãn "Ngừng kinh doanh" (`UNAVAILABLE`), tự động `is_selected = false`, cung cấp nút xóa nhanh. |
| `EC-CART-05` | **Customer** mở **Cart** trên cả điện thoại và máy tính cùng lúc, xóa 1 **SKU** ở điện thoại rồi nhấn "Đặt hàng" ở máy tính | API tạo **Order** luôn đọc trạng thái **Cart** / danh sách **SKU** mới nhất từ DB và re-validate; nếu dòng không còn tồn tại hoặc số lượng lệch, trả mã lỗi `CART_STALE` và yêu cầu client tải lại **Cart**. |
| `EC-CART-06` | Khách đổi size S → M trong **Cart**, nhưng size M đã nằm sẵn ở một dòng khác trong **Cart** với số lượng 15, còn size S là 8 | Gộp 2 dòng thành 1 dòng size M; vì `15 + 8 = 23 > MAX_QTY_PER_SKU (20)`, cắt trần về `min(20, Available Quantity)` và hiển thị thông báo rõ lý do điều chỉnh số lượng. |
| `EC-CART-07` | Merge Anonymous Cart (40 dòng) vào Customer Cart (20 dòng) khiến tổng vượt 50 dòng | Ưu tiên giữ toàn bộ 20 dòng cũ của Customer Cart và gộp các **SKU** trùng trước; với các **SKU** mới chỉ thêm đến đủ trần 50 dòng (ưu tiên các dòng thêm gần nhất `updated_at DESC`), hiển thị cảnh báo các dòng vượt giới hạn không thể hợp nhất. |
| `EC-CART-08` | Reservation 15 phút đã hết hạn nhưng scheduled cleanup job chưa quét | Khi xem **Cart**/checkout, hệ thống dùng availability dùng chung (lazy sweep) nên **SKU** không bị coi là đang bị giữ nữa nếu reservation đã hết hạn; job cleanup chạy sau không được làm sai kết quả. |
| `EC-CART-09` | Khách tắt cookie hoặc dùng chế độ ẩn danh hoàn toàn | Hệ thống thông báo cần bật cookie để lưu **Cart** ẩn danh, hoặc gợi ý đăng nhập tài khoản **Customer** để lưu **Cart**. |

---

### A.6. Acceptance Criteria (Module 5 — Cart)

- **AC-CART-01 (Thêm SKU & Không giữ kho)**:
  - **Given** **SKU** `AT-DEN-M` có `On-hand Quantity = 5`, `Reserved Quantity = 0` (`Available Quantity = 5`).
  - **When** **Customer** thêm 2 chiếc `AT-DEN-M` vào **Cart**.
  - **Then** **Cart** ghi nhận 2 chiếc `AT-DEN-M`, đồng thời trong kho `Reserved Quantity` vẫn bằng `0` và `Available Quantity` vẫn bằng `5`.
- **AC-CART-02 (Cảnh báo biến động giá)**:
  - **Given** **Customer** đã thêm `AT-DEN-M` vào **Cart** lúc giá `250.000đ` (`unit_price_at_added = 250000`). Sau đó Admin đổi giá bán `AT-DEN-M` lên `290.000đ`.
  - **When** **Customer** mở lại trang **Cart**.
  - **Then** hệ thống hiển thị cảnh báo thay đổi giá từ `250.000đ` sang `290.000đ` và `subtotal` của dòng này được tính theo `290.000đ`.
- **AC-CART-03 (Đổi Variant bị trùng dòng)**:
  - **Given** **Cart** đang có 2 chiếc `AT-DEN-S` và 3 chiếc `AT-DEN-M`, kho của `AT-DEN-M` có `Available Quantity = 10`.
  - **When** **Customer** đổi kích thước dòng `AT-DEN-S` sang size `M`.
  - **Then** dòng `AT-DEN-S` bị xóa, dòng `AT-DEN-M` được gộp thành số lượng `5` và tổng tiền tính lại chính xác theo giá `AT-DEN-M`.
- **AC-CART-04 (Merge Anonymous Cart khi đăng nhập)**:
  - **Given** khách chưa đăng nhập có 1 chiếc `AT-DEN-M` trong Anonymous Cart; tài khoản **Customer** trước đó có 2 chiếc `AT-DEN-M` và 1 chiếc `QJ-XANH-30` trong Customer Cart; `Available Quantity` của `AT-DEN-M` là 5.
  - **When** khách đăng nhập vào tài khoản **Customer**.
  - **Then** Customer Cart chứa 3 chiếc `AT-DEN-M` và 1 chiếc `QJ-XANH-30`, đồng thời Anonymous Cart cũ được dọn sạch.

---

## PHẦN B: MODULE 10 — PROMOTION / COUPON (KHUYẾN MÃI & MÃ GIẢM GIÁ)

### B.1. Danh sách Functional Requirements (FR-PROMO)

| Mã FR | Tên yêu cầu | Mô tả chi tiết | Phân loại |
| --- | --- | --- | --- |
| `FR-PROMO-01` | Tạo **Coupon** theo 3 loại V1.0 | Cho phép `ADMIN`/`SUPER_ADMIN` tạo **Coupon** thuộc 1 trong 3 loại: (1) `PERCENTAGE` (giảm % kèm mức giảm trần bắt buộc `max_discount_amount`), (2) `FIXED_AMOUNT` (giảm số tiền VND cố định), (3) `FREE_SHIPPING` (miễn phí vận chuyển có mức hỗ trợ tối đa `max_discount_amount` tùy chọn). | `[Confirmed]` |
| `FR-PROMO-02` | Cấu hình phạm vi áp dụng **Coupon** | Hỗ trợ 3 phạm vi (`scope_type`): `ALL_SHOP` (toàn bộ **Product**), `SPECIFIC_CATEGORIES` (chọn 1 hoặc nhiều **Category**, tự động bao gồm các **Category** con), `SPECIFIC_PRODUCTS` (chọn 1 hoặc nhiều **Product**). | `[Confirmed]` |
| `FR-PROMO-03` | Cấu hình điều kiện & giới hạn lượt dùng | Cấu hình: mã **Coupon** (`code`, duy nhất, không phân biệt hoa thường), thời gian hiệu lực (`starts_at`, `ends_at`), giá trị đơn tối thiểu (`min_order_amount`), tổng lượt dùng tối đa (`max_uses`, có thể để trống = không giới hạn), giới hạn mỗi **Customer** (`max_uses_per_customer`, mặc định 1), cờ hiển thị công khai (`is_public`). | `[Confirmed]` |
| `FR-PROMO-04` | Quản lý vòng đời **Coupon** | Cho phép chuyển trạng thái: lưu nháp (`DRAFT`), kích hoạt (`SCHEDULED`/`ACTIVE`), tạm ngưng khẩn cấp (`PAUSED`), tiếp tục chạy (`ACTIVE`), hoặc kết thúc sớm (`CANCELLED`). | `[Confirmed]` |
| `FR-PROMO-05` | Theo dõi & Thống kê **Coupon** | Trang quản trị hiển thị danh sách **Coupon**, lọc theo trạng thái/loại/thời gian, xem `used_count / max_uses`, tổng tiền đã giảm và danh sách **Order** đã sử dụng mã đó. | `[Confirmed]` |
| `FR-PROMO-06` | Danh sách **Coupon** khả dụng cho **Customer** | Hiển thị các **Coupon** có `is_public = true` đang `ACTIVE` và chưa hết lượt tại trang **Cart**/đặt **Order**, đánh dấu rõ mã nào đủ điều kiện áp dụng ngay và mã nào còn thiếu bao nhiêu tiền để đạt `min_order_amount`. Không lộ dữ liệu nhạy cảm nội bộ (tổng lượt toàn hệ thống nội bộ không cần thiết). | `[Confirmed]` |
| `FR-PROMO-07` | Kiểm tra & Áp dụng tạm (Preview) **Coupon** | Cho phép **Customer** nhập mã **Coupon** (hoặc chọn từ danh sách) để xem trước số tiền được giảm tại **Cart** hoặc trang đặt **Order**. Chỉ mang tính dự toán, chưa trừ lượt dùng. | `[Confirmed]` |
| `FR-PROMO-08` | Gỡ bỏ **Coupon** | Cho phép **Customer** gỡ **Coupon** đã chọn hoặc thay thế bằng **Coupon** khác cùng nhóm trước khi bấm đặt **Order**. | `[Confirmed]` |
| `FR-PROMO-09` | Chính sách chống cộng dồn trái phép (Stacking) | Chặn áp dụng nhiều mã giảm giá hàng cùng lúc. Chỉ cho phép tối đa **1 Coupon giảm giá hàng** (`PERCENTAGE` hoặc `FIXED_AMOUNT`) kết hợp tối đa **1 Coupon miễn phí vận chuyển** (`FREE_SHIPPING`) trên một **Order**. | `[Confirmed]` |
| `FR-PROMO-10` | Tiêu thụ **Coupon** nguyên tử (Atomic Consume) | Tại bước tạo **Order** (Module 6), thực hiện tăng `used_count` nguyên tử trong DB transaction kèm kiểm tra đồng thời `max_uses`, `max_uses_per_customer`, thời gian hiệu lực và trạng thái `ACTIVE`, đồng thời ghi nhận bản ghi vào bảng `coupon_usages`. | `[Confirmed]` |
| `FR-PROMO-11` | Hoàn lượt dùng **Coupon** tự động | Khi **Order** bị hủy trước khi giao hàng hoặc bị hệ thống tự hủy do hết hạn giữ hàng 15 phút (thanh toán online thất bại/quá hạn), tự động giảm `used_count` đi 1 và chuyển `coupon_usages.status = RELEASED` để **Customer** có thể dùng lại mã (nếu mã vẫn còn hạn). | `[Confirmed]` |
| `FR-PROMO-12` | Audit Log quản trị **Coupon** | Ghi nhận đầy đủ lịch sử ai đã tạo, sửa, tạm ngưng hoặc hủy **Coupon** kèm giá trị trước/sau và thời điểm thao tác. | `[Proposal]` |

---

### B.2. State Machine của Coupon

```mermaid
stateDiagram-v2
    [*] --> DRAFT : Admin tạo nháp
    DRAFT --> SCHEDULED : Xuất bản (now < starts_at)
    DRAFT --> ACTIVE : Xuất bản (starts_at <= now < ends_at)
    DRAFT --> CANCELLED : Hủy bản nháp

    SCHEDULED --> ACTIVE : Hệ thống tự kích hoạt khi đến starts_at
    SCHEDULED --> CANCELLED : Admin hủy trước khi chạy

    ACTIVE --> PAUSED : Admin tạm ngưng khẩn cấp
    PAUSED --> ACTIVE : Admin kích hoạt lại (còn hạn & còn lượt)
    PAUSED --> CANCELLED : Admin kết thúc hẳn

    ACTIVE --> DEPLETED : used_count đạt max_uses
    DEPLETED --> ACTIVE : Có Order hủy hoàn lượt (used_count < max_uses và còn hạn)

    ACTIVE --> EXPIRED : Hệ thống tự đóng khi now >= ends_at
    PAUSED --> EXPIRED : now >= ends_at
    DEPLETED --> EXPIRED : now >= ends_at

    ACTIVE --> CANCELLED : Admin kết thúc sớm
    EXPIRED --> [*]
    CANCELLED --> [*]
```

---

### B.3. Use Case Specifications (Module 10 — Promotion / Coupon)

#### UC-PROMO-01: Admin tạo và xuất bản Coupon mới
- **Actor**: `ADMIN` hoặc `SUPER_ADMIN`.
- **Preconditions**: Actor đã đăng nhập trang quản trị.
- **Trigger**: Actor mở mục Quản lý Khuyến mãi và chọn "Tạo Coupon mới".
- **Main Flow**:
  1. Actor nhập thông tin: `code`, `name`, `description`, `type` (`PERCENTAGE` / `FIXED_AMOUNT` / `FREE_SHIPPING`), `value`, `max_discount_amount`, `scope_type`, danh sách `category_ids` hoặc `product_ids` (nếu có), `min_order_amount`, `starts_at`, `ends_at`, `max_uses`, `max_uses_per_customer`, `is_public`.
  2. Hệ thống chuẩn hóa `code` (trim khoảng trắng, chuyển chữ HOA `UPPERCASE`) và kiểm tra trùng lặp trong DB.
  3. Hệ thống kiểm tra toàn bộ Validation Rules và Business Rules (ví dụ: `PERCENTAGE` bắt buộc có `max_discount_amount > 0`; `ends_at > starts_at`).
  4. Actor chọn "Lưu nháp" (`DRAFT`) hoặc "Xuất bản":
     - Nếu xuất bản và `now < starts_at`: lưu trạng thái `SCHEDULED`.
     - Nếu xuất bản và `starts_at <= now < ends_at`: lưu trạng thái `ACTIVE`.
  5. Hệ thống ghi Audit Log và trả về chi tiết **Coupon** vừa tạo.
- **Exception Flows**:
  - **EF-1 (Trùng mã Coupon)**: Trả lỗi `COUPON_CODE_EXISTS` ("Mã Coupon này đã tồn tại trong hệ thống").
  - **EF-2 (Cấu hình giảm giá bất hợp lý)**: Ví dụ `FIXED_AMOUNT` có `value > min_order_amount` (khi `min_order_amount > 0`) → hiển thị cảnh báo xác nhận hoặc chặn tùy quy tắc `BR-PROMO-03`.
- **Postconditions**: **Coupon** được lưu trong DB với `used_count = 0`.

---

#### UC-PROMO-02: Admin chỉnh sửa hoặc tạm ngưng Coupon đang chạy
- **Actor**: `ADMIN` hoặc `SUPER_ADMIN`.
- **Preconditions**: **Coupon** tồn tại và chưa ở trạng thái kết thúc (`EXPIRED`, `CANCELLED`).
- **Trigger**: Actor nhấn "Chỉnh sửa" hoặc "Tạm ngưng" trên một **Coupon**.
- **Main Flow**:
  1. Nếu **Coupon** đang ở `DRAFT` hoặc `SCHEDULED` (và `used_count = 0`): cho phép sửa mọi trường thông tin.
  2. Nếu **Coupon** đã phát sinh lượt dùng (`used_count > 0`): hệ thống khóa không cho sửa các trường bản chất tài chính (`code`, `type`, `value`, `max_discount_amount`, `scope_type`, danh sách **Category**/**Product** áp dụng). Chỉ cho phép:
     - Sửa `name`, `description`, `is_public`.
     - Gia hạn `ends_at` (hoặc rút ngắn `ends_at` nhưng không nhỏ hơn thời điểm hiện tại).
     - Tăng `max_uses` (phải `>= used_count`).
     - Chuyển trạng thái sang `PAUSED` hoặc `CANCELLED`.
  3. Hệ thống lưu thay đổi và ghi Audit Log.
- **Postconditions**: Các **Order** đã tạo trước đó vẫn giữ nguyên **Order Snapshot** không bị ảnh hưởng; các lượt áp dụng mới tuân theo cấu hình mới.

---

#### UC-PROMO-03: Customer áp dụng tạm (Preview) Coupon tại Cart / Đặt Order
- **Actor**: `CUSTOMER`.
- **Preconditions**: **Customer** đã đăng nhập và có ít nhất 1 dòng **SKU** hợp lệ được chọn mua.
- **Trigger**: **Customer** nhập mã **Coupon** hoặc chọn từ danh sách **Coupon** khả dụng.
- **Main Flow**:
  1. Client gửi yêu cầu `preview_coupon(code, selected_cart_lines, shipping_fee)`.
  2. Hệ thống chuẩn hóa `code` (`UPPERCASE`, trim) và tìm **Coupon** trong DB.
  3. Hệ thống kiểm tra tuần tự 7 điều kiện hợp lệ:
     - **Điều kiện 1 (Tồn tại & Trạng thái)**: **Coupon** tồn tại và ở trạng thái `ACTIVE`.
     - **Điều kiện 2 (Thời gian)**: `starts_at <= now() <= ends_at` (theo múi giờ `Asia/Ho_Chi_Minh`).
     - **Điều kiện 3 (Tổng lượt dùng)**: `max_uses IS NULL` hoặc `used_count < max_uses`.
     - **Điều kiện 4 (Lượt dùng cá nhân)**: Số bản ghi `coupon_usages` của `customer_id` với `coupon_id` này có `status IN ('RESERVED', 'USED')` phải `< max_uses_per_customer`.
     - **Điều kiện 5 (Quy tắc Stacking)**: Kiểm tra nhóm **Coupon** (giảm giá hàng vs miễn phí vận chuyển). Nếu đã có mã cùng nhóm đang chọn, thay thế mã cũ cùng nhóm bằng mã mới (không cộng dồn).
     - **Điều kiện 6 (Phạm vi áp dụng)**: Tính `eligible_subtotal` = tổng tiền các dòng **SKU** được chọn thuộc phạm vi `scope_type` (`ALL_SHOP`, `SPECIFIC_CATEGORIES` bao gồm danh mục con, hoặc `SPECIFIC_PRODUCTS`). Yêu cầu `eligible_subtotal > 0`.
     - **Điều kiện 7 (Giá trị đơn tối thiểu)**: Yêu cầu `eligible_subtotal >= min_order_amount` (với `FREE_SHIPPING` có `scope_type = ALL_SHOP`, kiểm tra trên tổng `subtotal` của toàn bộ dòng được chọn).
  4. Hệ thống tính `discount_amount` theo đúng công thức tại `BR-PROMO-02`.
  5. Trả về chi tiết số tiền giảm, số tiền tạm tính mới và danh sách mã đang áp dụng.
- **Exception Flows**:
  - **EF-1**: Bất kỳ điều kiện nào ở bước 3 thất bại → trả về mã lỗi cụ thể và thông báo rõ ràng (ví dụ: *"Đơn hàng cần tối thiểu 500.000đ cho nhóm sản phẩm áp dụng. Bạn cần mua thêm 120.000đ."*).
- **Postconditions**: Chưa ghi tăng `used_count`; kết quả chỉ hiển thị tạm trên phiên làm việc.

---

#### UC-PROMO-04: Hệ thống tiêu thụ Coupon nguyên tử khi tạo Order
- **Actor**: `SYSTEM` (được gọi bên trong Transaction tạo **Order** của Module 6).
- **Preconditions**: **Customer** bấm "Đặt hàng" với 1 hoặc 2 mã **Coupon** hợp lệ (tối đa 1 giảm giá hàng + 1 freeship).
- **Trigger**: Luồng tạo **Order** (`UC-ORD-01`) thực thi bước xác nhận **Coupon**.
- **Main Flow**:
  1. Trong cùng Database Transaction tạo **Order**, với mỗi **Coupon** áp dụng, hệ thống chạy lại toàn bộ 7 bước kiểm tra của `UC-PROMO-03` dựa trên giá mới nhất từ DB.
  2. Thực hiện câu lệnh cập nhật nguyên tử (Atomic Conditional Update):
     - Tăng `used_count = used_count + 1` với điều kiện `status = 'ACTIVE'`, `starts_at <= now() <= ends_at`, và `(max_uses IS NULL OR used_count < max_uses)`.
     - Nếu số bản ghi bị ảnh hưởng `affected_rows == 0` → Rollback toàn bộ Transaction tạo **Order** và trả lỗi `COUPON_DEPLETED_OR_EXPIRED`.
  3. Chèn bản ghi vào bảng `coupon_usages(coupon_id, customer_id, order_id, status = 'USED', discount_amount)` kết hợp khóa kiểm soát `max_uses_per_customer` (kiểm tra lại số lượt của `customer_id` sau khi khóa mức hàng/tài khoản hoặc ràng buộc đếm trong transaction) để chặn cùng 1 **Customer** gửi 2 request song song vượt `max_uses_per_customer`.
  4. Nếu `used_count == max_uses`, tự động cập nhật `coupons.status = 'DEPLETED'`.
  5. Tính phân bổ `allocated_discount` cho từng dòng **Order** (pro-rata) và lưu **Coupon Snapshot** vào **Order**.
- **Postconditions**: Lượt dùng **Coupon** được ghi nhận an toàn, tuyệt đối không vượt `max_uses` hay `max_uses_per_customer`.

---

#### UC-PROMO-05: Hoàn lượt dùng Coupon khi Order hủy / hết hạn thanh toán
- **Actor**: `SYSTEM` (kích hoạt từ luồng hủy **Order** hoặc scheduled job hết hạn 15 phút; best-effort trên Render Free, có quét bù khi app thức lại/manual trigger).
- **Preconditions**: **Order** có gắn bản ghi `coupon_usages` ở trạng thái `USED`, và **Order** vừa chuyển sang `CANCELLED` (trước khi giao hàng thành công).
- **Trigger**: Sự kiện `OrderCancelled` (từ khách hủy, nhân viên hủy, hoặc hết hạn thanh toán online 15 phút).
- **Main Flow**:
  1. Trong cùng Database Transaction hủy **Order**, tìm tất cả bản ghi `coupon_usages` của `order_id` có `status = 'USED'`.
  2. Với mỗi bản ghi, cập nhật `coupon_usages.status = 'RELEASED'`, ghi `released_at = now()`.
  3. Cập nhật nguyên tử `coupons.used_count = GREATEST(used_count - 1, 0)`.
  4. Nếu **Coupon** đó đang ở trạng thái `DEPLETED` và `now() <= ends_at` và `used_count < max_uses` → tự động chuyển lại trạng thái `ACTIVE`.
- **Postconditions**: Lượt dùng được hoàn về kho mã và trả lại hạn mức cho **Customer**.

---

### B.4. Business Rules (Module 10 — Promotion / Coupon)

| Mã BR | Tên quy tắc | Nội dung chi tiết | Phân loại |
| --- | --- | --- | --- |
| `BR-PROMO-01` | 3 loại **Coupon** chuẩn V1.0 | Hệ thống hỗ trợ đúng 3 loại: `PERCENTAGE`, `FIXED_AMOUNT`, `FREE_SHIPPING`. Không triển khai Flash Sale hay Buy-more-save-more ở V1.0. | `[Confirmed]` |
| `BR-PROMO-02` | Công thức tính tiền giảm giá | - `PERCENTAGE`: `raw = FLOOR(eligible_subtotal * value / 100)`; `discount = MIN(raw, max_discount_amount, eligible_subtotal)`.<br>- `FIXED_AMOUNT`: `discount = MIN(value, eligible_subtotal)` (không làm tiền hàng âm).<br>- `FREE_SHIPPING`: Nếu `max_discount_amount IS NOT NULL`, `shipping_discount = MIN(shipping_fee, max_discount_amount)`; ngược lại `shipping_discount = shipping_fee`. | `[Confirmed]` |
| `BR-PROMO-03` | Ràng buộc trần giảm giá | **Coupon** loại `PERCENTAGE` **bắt buộc** khai báo `max_discount_amount > 0` để tránh rủi ro lỗ nặng trên **Order** giá trị lớn. `value` của `PERCENTAGE` nằm trong khoảng `1` đến `90` (%) `[Assumption]`. | `[Confirmed]` |
| `BR-PROMO-04` | Quy tắc phạm vi **Category** phân cấp | Khi **Coupon** áp dụng cho một **Category** cha (ví dụ: "Thời trang nam → Áo"), mọi **Product** thuộc **Category** cha đó và toàn bộ **Category** con trực thuộc (ví dụ: "Áo thun", "Áo sơ mi") đều được tính vào `eligible_subtotal`. | `[Confirmed]` |
| `BR-PROMO-05` | Quy tắc chống cộng dồn (Stacking Policy) | Mỗi **Order** được áp dụng tối đa **1 Coupon giảm giá hàng** (`PERCENTAGE` hoặc `FIXED_AMOUNT`) **VÀ** tối đa **1 Coupon miễn phí vận chuyển** (`FREE_SHIPPING`). Tuyệt đối không cho phép cộng dồn 2 mã giảm giá hàng hoặc 2 mã miễn phí vận chuyển trên cùng một **Order**. *(Ghi chú: Nếu chủ cửa hàng muốn siết chặt hơn nữa, có thể cấu hình cờ hệ thống `allow_freeship_stacking = false` để chỉ cho phép duy nhất 1 mã/đơn)* | `[Proposal]` |
| `BR-PROMO-06` | Tính `min_order_amount` trên giá trị hợp lệ | Với mã giảm giá hàng có phạm vi `SPECIFIC_CATEGORIES` hoặc `SPECIFIC_PRODUCTS`, điều kiện `min_order_amount` được kiểm tra trên `eligible_subtotal` (tổng tiền các sản phẩm thuộc phạm vi mã), **không** tính các sản phẩm ngoài phạm vi. Với `FREE_SHIPPING`, kiểm tra trên tổng tiền hàng trước giảm giá (trừ khi mã freeship giới hạn riêng theo **Category**/**Product**). | `[Confirmed]` |
| `BR-PROMO-07` | Thứ tự tính toán khi kết hợp 2 mã | Mã giảm giá hàng được áp dụng trước vào tiền hàng; mã `FREE_SHIPPING` áp dụng độc lập vào `shipping_fee`. Điều kiện `min_order_amount` của mã `FREE_SHIPPING` tính trên tiền hàng **trước** khi trừ mã giảm giá hàng. | `[Confirmed]` |
| `BR-PROMO-08` | Chống vượt `max_uses` đồng thời | Sử dụng Atomic Conditional Update trong PostgreSQL (`WHERE used_count < max_uses`) để đảm bảo kể cả 100 **Customer** bấm đặt hàng cùng mili-giây cho suất cuối cùng, chỉ đúng 1 **Order** thành công. | `[Confirmed]` |
| `BR-PROMO-09` | Chống vượt `max_uses_per_customer` đồng thời | Thực hiện kiểm tra số lần sử dụng của `customer_id` trong transaction có khóa mức hàng/tài khoản (hoặc advisory lock theo `(coupon_id, customer_id)`) trước khi ghi `coupon_usages`, ngăn chặn 1 **Customer** gửi đồng thời nhiều request đặt hàng để lách giới hạn 1 lượt/người. | `[Confirmed]` |
| `BR-PROMO-10` | Chính sách hoàn lượt dùng | **Hoàn lượt** khi **Order** bị hủy trước khi giao hàng (`CANCELLED`) hoặc hết hạn thanh toán online 15 phút. **KHÔNG hoàn lượt** khi **Order** đã giao thành công (`DELIVERED`) rồi sau đó **Customer** gửi **Return Request** (tránh lợi dụng hoàn trả để quay vòng mã). | `[Confirmed]` |
| `BR-PROMO-11` | Bất biến của **Coupon** đã sử dụng | Khi `used_count > 0`, cấm sửa `code`, `type`, `value`, `max_discount_amount`, `scope_type` và danh sách đối tượng áp dụng để bảo toàn dữ liệu đối soát kế toán. | `[Confirmed]` |
| `BR-PROMO-12` | Phân bổ tiền giảm giá theo dòng (Pro-rata Allocation) | Khi **Order** có nhiều dòng **SKU** cùng hưởng 1 **Coupon** giảm giá hàng, số tiền giảm `discount_amount` phải được phân bổ theo tỷ trọng giá trị của từng dòng hợp lệ (phần dư làm tròn VND dồn vào dòng hợp lệ cuối cùng) và lưu vào `order_lines.allocated_discount` để làm căn cứ tính tiền hoàn trả chính xác nếu phát sinh **Return Request** một phần ở Module 6. | `[Confirmed]` |
| `BR-PROMO-13` | Chuẩn hóa mã **Coupon** | Mã **Coupon** không phân biệt chữ hoa/thường khi nhập, tự động trim khoảng trắng đầu cuối và lưu trữ dạng `UPPERCASE` (`[A-Z0-9_-]`). | `[Confirmed]` |
| `BR-PROMO-14` | Múi giờ hiệu lực | Thời gian `starts_at` và `ends_at` được lưu UTC trong DB nhưng hiển thị và đối chiếu nghiệp vụ theo múi giờ chuẩn Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7). | `[Confirmed]` |

---

### B.5. Validation Rules (Module 10 — Promotion / Coupon)

| Tên trường | Kiểu dữ liệu | Bắt buộc | Giới hạn / Định dạng | Thông báo lỗi chuẩn |
| --- | --- | :---: | --- | --- |
| `code` | String | Có | 4–32 ký tự, chỉ gồm `A-Z`, `0-9`, `-`, `_`; duy nhất | `"Mã Coupon từ 4–32 ký tự, chỉ chứa chữ, số, dấu gạch ngang hoặc gạch dưới."` |
| `name` | String | Có | 3–150 ký tự | `"Tên chương trình khuyến mãi từ 3 đến 150 ký tự."` |
| `type` | Enum | Có | `PERCENTAGE`, `FIXED_AMOUNT`, `FREE_SHIPPING` | `"Loại Coupon không hợp lệ."` |
| `value` | Integer | Có (trừ `FREE_SHIPPING` = 0) | `PERCENTAGE`: `1..90`; `FIXED_AMOUNT`: `1000..100000000` (VND) | `"Giá trị giảm không hợp lệ (Phần trăm: 1–90%; Số tiền: tối thiểu 1.000đ)."` |
| `max_discount_amount` | Integer | Bắt buộc nếu `PERCENTAGE`, tùy chọn nếu `FREE_SHIPPING` | `>= 1000` (VND) | `"Mức giảm tối đa phải lớn hơn hoặc bằng 1.000đ."` |
| `min_order_amount` | Integer | Có | `>= 0` (VND), mặc định `0` | `"Giá trị đơn hàng tối thiểu không được âm."` |
| `scope_type` | Enum | Có | `ALL_SHOP`, `SPECIFIC_CATEGORIES`, `SPECIFIC_PRODUCTS` | `"Phạm vi áp dụng Coupon không hợp lệ."` |
| `target_ids` | UUID[] | Có nếu `scope_type != ALL_SHOP` | Tối thiểu 1 ID hợp lệ tồn tại trong DB | `"Vui lòng chọn ít nhất một danh mục hoặc sản phẩm áp dụng."` |
| `starts_at` | Timestamp | Có | Hợp lệ ISO-8601 | `"Thời gian bắt đầu không hợp lệ."` |
| `ends_at` | Timestamp | Có | `ends_at > starts_at` | `"Thời gian kết thúc phải sau thời gian bắt đầu."` |
| `max_uses` | Integer | Không | `NULL` hoặc `>= 1` (khi sửa: `>= used_count`) | `"Tổng lượt sử dụng phải lớn hơn hoặc bằng 1 (và không nhỏ hơn số lượt đã dùng)."` |
| `max_uses_per_customer` | Integer | Có | `>= 1` (và `<= max_uses` nếu `max_uses` có giá trị), mặc định `1` | `"Giới hạn lượt dùng mỗi khách hàng phải tối thiểu là 1."` |

---

### B.6. Edge Cases & Cách xử lý (Module 10 — Promotion / Coupon)

| Mã EC | Kịch bản Edge Case | Cách xử lý hệ thống |
| --- | --- | --- |
| `EC-PROMO-01` | 20 **Customer** cùng bấm "Đặt hàng" với mã `SALE50` khi chỉ còn đúng 1 lượt (`used_count = 99, max_uses = 100`) | Câu lệnh Atomic Conditional Update chỉ cho phép duy nhất 1 Transaction thành công (`affected_rows = 1`). 19 request còn lại nhận `affected_rows = 0`, rollback đặt **Order** (không khóa tồn kho) và báo: *"Mã giảm giá SALE50 vừa hết lượt sử dụng. Vui lòng gỡ mã hoặc chọn mã khác."* |
| `EC-PROMO-02` | 1 **Customer** mở 2 tab trình duyệt và bấm "Đặt hàng" cùng lúc để lách `max_uses_per_customer = 1` | Transaction thứ nhất giữ khóa advisory lock `(coupon_id, customer_id)` và chèn `coupon_usages`; Transaction thứ hai chờ khóa nhả ra, đếm lại thấy đã dùng 1/1 → rollback và báo lỗi vượt giới hạn cá nhân. |
| `EC-PROMO-03` | **Customer** áp mã `SALE20` lúc 23:59:50 (Preview thành công), nhưng đến 00:00:05 (mã đã hết hạn `ends_at`) mới bấm "Đặt hàng" | Bước Atomic Consume trong tạo **Order** luôn kiểm tra `now() <= ends_at` tại server → từ chối tạo **Order** và thông báo mã đã hết hạn. |
| `EC-PROMO-04` | **Coupon** đạt `DEPLETED` lúc 10:00; đến 10:15 có 1 **Order** thanh toán online hết hạn giữ hàng bị hệ thống tự hủy | Luồng hủy tự động hoàn lượt dùng (`used_count` giảm từ 100 về 99) và tự động đổi trạng thái **Coupon** từ `DEPLETED` về `ACTIVE` (nếu vẫn còn trong `ends_at`). |
| `EC-PROMO-05` | **Order** có tiền hàng `200.000đ`, áp mã `FIXED_AMOUNT` giảm `250.000đ` (với `min_order_amount = 0`) | Áp dụng công thức `MIN(250000, 200000) = 200.000đ`. Tiền hàng sau giảm bằng `0đ`, tuyệt đối không bị âm `-50.000đ` và không lấy phần dư `-50.000đ` bù sang `shipping_fee`. |
| `EC-PROMO-06` | **Customer** áp mã `FREESHIP30K` (hỗ trợ tối đa `30.000đ`) cho **Order** có phí vận chuyển GHN là `22.000đ` | Tiền giảm phí vận chuyển là `MIN(22000, 30000) = 22.000đ`, phí vận chuyển thực trả bằng `0đ`; phần chênh `8.000đ` không được khấu trừ vào tiền hàng. |
| `EC-PROMO-07` | Admin bấm `PAUSED` một **Coupon** đúng lúc **Customer** đang ở trang đặt **Order** (đã Preview trước đó) | Khi **Customer** bấm "Đặt hàng", server kiểm tra `status = 'ACTIVE'` thất bại → từ chối dùng mã và báo mã hiện đang tạm ngưng. |
| `EC-PROMO-08` | **Customer** áp mã giảm giá theo **Category** "Áo thun", sau đó bỏ chọn dòng "Áo thun" trong **Cart** và chỉ giữ lại "Quần Jeans" | Hệ thống tự động kiểm tra lại phạm vi **Coupon** khi thay đổi lựa chọn **Cart**, tự gỡ mã và hiển thị thông báo: *"Mã đã được gỡ vì không có sản phẩm phù hợp trong giỏ."* |

---

### B.7. Acceptance Criteria (Module 10 — Promotion / Coupon)

- **AC-PROMO-01 (Tính giảm giá PERCENTAGE có trần)**:
  - **Given** **Coupon** `GIFT20` loại `PERCENTAGE`, `value = 20`, `max_discount_amount = 100000`, `min_order_amount = 300000`, `scope_type = ALL_SHOP`, đang `ACTIVE`.
  - **When** **Customer** áp `GIFT20` cho **Cart** có `subtotal = 800.000đ`.
  - **Then** số tiền giảm hiển thị là `100.000đ` (thay vì `160.000đ` vì chạm trần `max_discount_amount`) và tiền hàng sau giảm là `700.000đ`.
- **AC-PROMO-02 (Quy tắc Stacking)**:
  - **Given** **Customer** đã áp mã `GIFT20` (`PERCENTAGE`) và mã `FREESHIP` (`FREE_SHIPPING`).
  - **When** **Customer** nhập thêm mã `GIAM50K` (`FIXED_AMOUNT`).
  - **Then** hệ thống thay thế `GIFT20` bằng `GIAM50K` và vẫn giữ `FREESHIP` (tổng cộng chỉ 1 mã giảm giá hàng + 1 mã miễn phí vận chuyển).
- **AC-PROMO-03 (Chống vượt lượt dùng đồng thời)**:
  - **Given** **Coupon** `LAST1` có `max_uses = 10`, `used_count = 9`.
  - **When** 2 **Customer** khác nhau đồng thời gửi yêu cầu tạo **Order** dùng mã `LAST1`.
  - **Then** chỉ đúng 1 **Order** tạo thành công với `used_count = 10` (`status = DEPLETED`), **Order** còn lại bị từ chối với lỗi `COUPON_DEPLETED_OR_EXPIRED`.
- **AC-PROMO-04 (Hoàn lượt dùng khi hủy Order)**:
  - **Given** **Customer** A đã dùng mã `WELCOME50` (`max_uses_per_customer = 1`, `used_count = 1/10`) cho **Order** `#ORD-001`.
  - **When** **Order** `#ORD-001` bị hủy trước khi bàn giao vận chuyển (hoặc hết hạn thanh toán 15 phút).
  - **Then** `used_count` giảm về `0`, bản ghi `coupon_usages` chuyển sang `RELEASED`, và **Customer** A có thể sử dụng lại mã `WELCOME50` cho **Order** mới.
