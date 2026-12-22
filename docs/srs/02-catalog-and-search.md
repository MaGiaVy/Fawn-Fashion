# SRS CHI TIẾT: MODULE 2 (PRODUCT), MODULE 3 (CATEGORY) & MODULE 4 (SEARCH & FILTER)

| Thông tin tài liệu | Chi tiết |
| :--- | :--- |
| **Mã tài liệu** | `SRS-CAT-SRC-V1.0` |
| **Phiên bản** | `1.0` |
| **Phạm vi** | Module 2 (Product / Variant / SKU), Module 3 (Category), Module 4 (Search & Filter) |
| **Tài liệu tham chiếu bắt buộc** | `docs/GLOSSARY.md`, `docs/adr/0001-online-store-scope-and-phased-ai.md`, `docs/adr/0002-core-domain-policies.md`, `docs/adr/0003-tech-stack-architecture-and-paas-deployment.md` |
| **Đối tượng sử dụng** | Product Owner, Backend/Frontend Developer, Database Architect, QA Engineer |

### Quy ước nhãn yêu cầu
- **`[Confirmed]`**: Yêu cầu hoặc chính sách đã được chốt chính thức trong yêu cầu gốc và các file ADR.
- **`[Assumption]`**: Giả định nghiệp vụ hợp lý nhằm khép kín logic hệ thống, cần xác nhận nhanh nếu có thay đổi.
- **`[Proposal]`**: Đề xuất thiết kế tối ưu cho khả năng mở rộng (ví dụ: chân cắm dữ liệu cho Phase 12 AI).

---

## PHẦN 1: TỔNG QUAN PHẠM VI & MA TRẬN PHÂN QUYỀN

### 1.1 Mục tiêu & Phạm vi (In-scope V1.0 vs Out-of-scope / Phase 12)

| Hạng mục | In-scope V1.0 | Out-of-scope V1.0 / Phase 12 |
| :--- | :--- | :--- |
| **Mô hình bán hàng** | `[Confirmed]` Online Store (1 cửa hàng sở hữu toàn bộ hàng hóa), chỉ bán hàng có sẵn (In-stock), thời trang Nam/Nữ/Unisex & phụ kiện, phân khúc ~200.000đ–1.500.000đ, quy mô 300–1.000 **Product**. | Multi-vendor Marketplace, Pre-order (đặt trước), hàng số hóa (digital goods). |
| **Catalog & Biến thể** | `[Confirmed]` Mô hình thống nhất `Product → Variant → SKU`; thuộc tính động (Màu sắc, Kích thước và mở rộng thuộc tính khác); Size Guide; chất liệu, kiểu dáng, hướng dẫn bảo quản; thương hiệu (Brand); ảnh chuẩn hóa gắn theo màu. | Bộ sưu tập thời trang (Lookbook / Drop Campaign CMS phức tạp), tùy biến in/thêu theo yêu cầu (Made-to-order), Combo/Bundle sản phẩm ghép nhiều SKU. |
| **Danh mục (Category)** | `[Confirmed]` Cây **Category** đa cấp cha–con không hard-code, ảnh đại diện, slug SEO, thứ tự hiển thị, trạng thái ẩn/hiện. | Gắn nhiều Category phụ cho 1 Product (V1.0 ưu tiên 1 Primary Category để giữ breadcrumb và báo cáo đơn giản; `[Proposal]` giữ bảng liên kết nếu cần mở rộng đa danh mục sau này). |
| **Tìm kiếm & Lọc** | `[Confirmed]` Tìm kiếm tiếng Việt (có dấu/không dấu, gõ sai nhẹ) bằng PostgreSQL Full-Text Search + `unaccent` + `pg_trgm`; lọc đa tiêu chí (Category, Brand, khoảng giá, màu sắc, kích thước, chất liệu); sắp xếp (mới nhất, bán chạy, giá tăng/giảm); phân trang ổn định. | Elasticsearch / OpenSearch; Tìm kiếm bằng hình ảnh (Visual Search dùng `pgvector` — **Phase 12**); Gợi ý cá nhân hóa bằng AI/ML (**Phase 12**). |

### 1.2 Actors & Ma trận phân quyền (RBAC)

Hệ thống áp dụng đúng 6 vai trò định danh kèm nhóm khách vãng lai (chưa đăng nhập) trên Storefront:

| Chức năng / Tài nguyên | `SUPER_ADMIN` | `ADMIN` | `WAREHOUSE_MANAGER` | `ORDER_STAFF` | `CS_STAFF` | `CUSTOMER` | Khách vãng lai (Guest) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Xem Product `ACTIVE`, Category hiển thị, Tìm kiếm & Lọc (Storefront) | Xem | Xem | Xem | Xem | Xem | Xem | Xem |
| Xem danh sách & chi tiết mọi Product (kể cả `DRAFT`/`HIDDEN`/`ARCHIVED`) ở Admin | Toàn quyền | Toàn quyền | Xem (để đối chiếu SKU/Kho) | Xem (để xử lý Order) | Xem (để tư vấn) | Không | Không |
| Tạo / Sửa Product, Variant, SKU, Giá bán, Media, Size Guide | Toàn quyền | Toàn quyền | Không | Không | Không | Không | Không |
| Đổi trạng thái Product (`DRAFT`/`ACTIVE`/`HIDDEN`/`ARCHIVED`) | Toàn quyền | Toàn quyền | Không | Không | Không | Không | Không |
| Xóa cứng Product (chỉ khi chưa từng phát sinh Order/Kho) | Toàn quyền | Không | Không | Không | Không | Không | Không |
| Quản lý Thuộc tính động (Attributes & Attribute Values), Brand | Toàn quyền | Toàn quyền | Xem | Xem | Xem | Không | Không |
| Tạo / Sửa / Sắp xếp / Ẩn / Xóa Category | Toàn quyền | Toàn quyền | Xem | Xem | Xem | Không | Không |

---

## PHẦN 2: MODULE 2 — QUẢN LÝ SẢN PHẨM (PRODUCT / VARIANT / SKU)

### 2.1 Kiến trúc mô hình nghiệp vụ `Product → Variant → SKU`

`[Confirmed]` Theo `GLOSSARY.md` và `ADR-001`, mọi hàng hóa trong cửa hàng đều tuân thủ cấu trúc 3 tầng thống nhất nhằm triệt tiêu hoàn toàn việc rẽ nhánh logic ở **Cart**, **Order** và **Warehouse**:

1. **Product** (Mức khái niệm / Mẫu thiết kế):
   - Chứa thông tin dùng chung: Tên Product, Mã mẫu tham chiếu (`style_code`), Slug SEO, Mô tả chi tiết, **Category**, Thương hiệu (`brand`), Chất liệu (`material`), Kiểu dáng (`fit_style`), Hướng dẫn bảo quản (`care_instructions`), Hướng dẫn chọn size (`size_guide`), Giá bán cơ sở (`base_price`), Giá gốc niêm yết (`compare_at_price`), Trạng thái hiển thị (`status`).
   - **Product** KHÔNG trực tiếp được thêm vào **Cart**, KHÔNG trực tiếp xuất hiện trong dòng hàng **Order** và KHÔNG trực tiếp giữ tồn kho.
2. **Variant** (Phiên bản cụ thể của Product):
   - Được định nghĩa bởi một tổ hợp duy nhất các giá trị thuộc tính (Attribute Values) thuộc **Product** đó (ví dụ: `{Màu: Đen, Size: M}`).
   - Chứa giá bán riêng (nếu ghi đè giá cơ sở của Product), giá gốc riêng (tùy chọn), khối lượng đóng gói (gram — phục vụ tính phí **Shipment** GHN), trạng thái kích hoạt riêng (`is_active`), cờ đánh dấu biến thể mặc định (`is_default`).
3. **SKU** (Stock Keeping Unit — Mã định danh bán & quản lý tồn kho):
   - Gắn 1–1 với mỗi **Variant** (`variants.sku` là `UNIQUE` trên toàn hệ thống).
   - Là thực thể duy nhất được tham chiếu bởi **Cart**, **Order**, **Warehouse** (tồn kho) và đánh giá của **Verified Buyer**.

#### Xử lý thống nhất 3 kịch bản sản phẩm thời trang `[Confirmed]`

| Kịch bản | Ví dụ thực tế | Cấu trúc Variant / Attribute Values | Hiển thị trên Storefront |
| :--- | :--- | :--- | :--- |
| **(a) Quần áo đủ Màu + Size** | Áo thun Basic (Đen/Trắng × S/M/L) | Tạo 6 **Variant** (6 **SKU** riêng biệt). Mỗi Variant liên kết với 2 Attribute Values: `color` và `size`. | Hiển thị cả bộ chọn Màu (color swatch/tên màu) và bộ chọn Size. Đổi màu sẽ đổi bộ ảnh tương ứng và cập nhật danh sách Size còn hàng. |
| **(b) Phụ kiện chỉ có Màu, không có Size** | Túi tote Canvas (Đen, Be, Xanh rêu) | Tạo 3 **Variant** (3 **SKU** riêng biệt). Mỗi Variant chỉ liên kết với 1 Attribute Value: `color` (không gắn thuộc tính `size`). | Chỉ hiển thị bộ chọn Màu; ẩn hoàn toàn khối chọn Size và nút xem Size Guide (nếu không cấu hình). |
| **(c) Sản phẩm chỉ có 1 Variant mặc định** | Thắt lưng da Classic Freesize / Khăn choàng 1 phiên bản | Vẫn bắt buộc sinh đúng **1 Variant mặc định** (`is_default = true`, danh sách Attribute Values rỗng) kèm 1 **SKU** duy nhất. | Ẩn hoàn toàn khu vực chọn phân loại (Màu/Size); hiển thị trực tiếp giá, tình trạng tồn kho và nút "Thêm vào giỏ" trỏ thẳng vào **SKU** mặc định đó. |

### 2.2 Quản lý Thuộc tính động (Attributes & Attribute Values)

`[Confirmed]` Không hard-code danh sách Màu sắc hay Kích thước trong mã nguồn hoặc kiểu `ENUM` cứng của cơ sở dữ liệu.
- **Attribute** (Nhóm thuộc tính): gồm `code` (ví dụ: `color`, `size`), `name` (ví dụ: "Màu sắc", "Kích thước"), `display_type` (`COLOR_SWATCH` | `TEXT_PILL`), `is_filterable` (có hiển thị ở bộ lọc Storefront không), `sort_order`.
- **Attribute Value** (Giá trị thuộc tính): thuộc về một Attribute, gồm `value` (ví dụ: "Xanh Navy", "XXL"), `slug`, `metadata` (ví dụ: mã màu HEX `#1B2A4A` đối với `COLOR_SWATCH`), `sort_order` (đảm bảo Size hiển thị đúng thứ tự logic `XS → S → M → L → XL → XXL` thay vì xếp theo bảng chữ cái).
- Khi `ADMIN` hoặc `SUPER_ADMIN` thêm màu mới (ví dụ: "Xanh rêu `#4A5D23`") hoặc size mới (ví dụ: "3XL", "29", "30"), giá trị này lập tức sẵn sàng để gán cho **Variant** và tự động xuất hiện trong bộ lọc **Search & Filter** mà không cần sửa code hay deploy lại.

### 2.3 Quản lý Media (Ảnh & Video) & Sẵn sàng Phase 12 Visual Search

- **Chuẩn hóa ảnh sản phẩm `[Confirmed]`**:
  - Ảnh lưu trên Cloudinary qua `StorageProvider` (V1.0), cơ sở dữ liệu chỉ lưu `image_url`/`public_id`, `alt_text`, `sort_order`, `is_primary` (ảnh đại diện chính của Product). Upload dùng signed/direct upload; có thể đổi provider ở phase sau qua abstraction (không hardcode provider).
  - **Gắn ảnh theo màu (`color_attribute_value_id`)**: Mỗi ảnh có thể gắn với một giá trị Màu sắc cụ thể (ví dụ: ảnh áo Đen gắn với màu Đen) hoặc để `NULL` (ảnh chung của Product như ảnh chụp toàn bộ bảng màu/chất liệu). Khi khách chọn màu Đen trên Storefront, gallery ưu tiên hiển thị các ảnh gắn màu Đen trước theo `sort_order`.
- **Chân cắm cho Phase 12 (Visual Search `pgvector`) `[Proposal]`**:
  - Bảng lưu ảnh sản phẩm (`product_images`) dự phòng sẵn các trường metadata nhẹ: `width`, `height`, `mime_type`, `file_size_bytes`, `is_embedding_indexed` (mặc định `false` ở V1.0) để Phase 12 có thể chạy batch job sinh vector embedding lưu vào `pgvector` mà không cần sửa cấu trúc upload ảnh của V1.0.
- **Video sản phẩm `[Assumption]`**:
  - Hỗ trợ tối đa 1 trường `video_url` (URL media Cloudinary hoặc link nhúng HTTPS hợp lệ) ở mức Product, không bắt buộc.

### 2.4 Chính sách Giá (Giá gốc vs Giá bán)

- **`selling_price` (Giá bán thực tế)**: Giá **Customer** phải trả (đơn vị VND, số nguyên dương).
- **`compare_at_price` (Giá gốc / Giá niêm yết trước giảm)**: Tùy chọn. Nếu có giá trị và lớn hơn `selling_price`, Storefront hiển thị giá gốc gạch ngang kèm phần trăm giảm (`round((1 - selling_price / compare_at_price) * 100)%`).
- **Cơ chế kế thừa & ghi đè giá theo Variant `[Confirmed]`**:
  - **Product** có `base_price` và `base_compare_at_price`.
  - Mỗi **Variant** có thể dùng giá kế thừa từ **Product** (`price_override = NULL`) hoặc thiết lập giá riêng (`price_override` khác `NULL`, ví dụ size XXL hoặc phiên bản chất liệu đặc biệt đắt hơn 30.000đ).
  - Giá bán hiệu lực của một **SKU** luôn được tính bằng: `effective_price = COALESCE(variant.price_override, product.base_price)`.
  - Trên danh sách sản phẩm (PLP), nếu các Variant của một Product có giá bán khác nhau, Storefront hiển thị khoảng giá `min_price – max_price` (hoặc `Từ min_price`).

### 2.5 Danh sách Functional Requirements (Module 2)

| Mã FR | Tên yêu cầu | Mô tả chi tiết | Nhãn |
| :--- | :--- | :--- | :---: |
| `FR-PRD-01` | Tạo mới Product | Cho phép `ADMIN`/`SUPER_ADMIN` tạo mới **Product** với đầy đủ thông tin chung (tên, mã mẫu, slug, mô tả, Category, Brand, chất liệu, kiểu dáng, hướng dẫn bảo quản, giá cơ sở, giá gốc). Mặc định trạng thái là `DRAFT`. | `[Confirmed]` |
| `FR-PRD-02` | Sinh ma trận Variant & SKU | Cho phép tạo thủ công hoặc tự động sinh ma trận tổ hợp **Variant** từ các Attribute Values đã chọn (hỗ trợ cả 3 kịch bản: Màu+Size, chỉ Màu, hoặc 1 Variant mặc định). Tự động gợi ý mã **SKU** theo quy tắc và cho phép chỉnh sửa trước khi lưu. | `[Confirmed]` |
| `FR-PRD-03` | Quản lý giá & thông số riêng của Variant | Cho phép thiết lập/cập nhật giá bán ghi đè, giá gốc ghi đè, khối lượng đóng gói (gram) và trạng thái bật/tắt (`is_active`) cho từng **Variant/SKU** độc lập. | `[Confirmed]` |
| `FR-PRD-04` | Quản lý Thuộc tính động | Cho phép `ADMIN`/`SUPER_ADMIN` thêm, sửa, sắp xếp, vô hiệu hóa các Attribute và Attribute Values (kèm mã HEX cho màu sắc) mà không cần can thiệp mã nguồn. | `[Confirmed]` |
| `FR-PRD-05` | Quản lý Thương hiệu (Brand) | Cho phép tạo, sửa, ẩn/hiện danh sách thương hiệu để gán cho **Product** và phục vụ lọc sản phẩm. | `[Confirmed]` |
| `FR-PRD-06` | Quản lý Media & Gắn ảnh theo màu | Cho phép tải lên nhiều ảnh cho Product (định dạng JPG/PNG/WebP), chọn 1 ảnh chính (`is_primary`), kéo thả thứ tự hiển thị (`sort_order`), gắn ảnh với giá trị màu sắc cụ thể và nhập `alt_text`. | `[Confirmed]` |
| `FR-PRD-07` | Quản lý Hướng dẫn chọn size (Size Guide) | Cho phép tạo các mẫu bảng hướng dẫn chọn size tái sử dụng (theo dạng bảng thông số chiều cao/cân nặng/số đo hoặc ảnh minh họa) và gán cho **Product** (hoặc theo Category). | `[Confirmed]` |
| `FR-PRD-08` | Chuyển đổi trạng thái hiển thị Product | Cho phép chuyển trạng thái **Product** theo đúng vòng đời `DRAFT`, `ACTIVE`, `HIDDEN`, `ARCHIVED` có kiểm tra điều kiện tiên quyết (ví dụ: phải có ảnh chính và ít nhất 1 Variant `is_active` mới được chuyển sang `ACTIVE`). | `[Confirmed]` |
| `FR-PRD-09` | Chỉnh sửa thông tin Product | Cho phép cập nhật thông tin Product, thêm/tắt Variant. Việc đổi giá hoặc sửa tên KHÔNG làm thay đổi dữ liệu snapshot của các **Order** đã tạo trước đó. | `[Confirmed]` |
| `FR-PRD-10` | Lưu trữ / Xóa Product | Cho phép chuyển Product sang `ARCHIVED` (ngừng kinh doanh, ẩn khỏi Storefront nhưng vẫn giữ dữ liệu tra cứu cho Order cũ). Chỉ `SUPER_ADMIN` mới được xóa cứng khi Product chưa từng có **Order** hoặc giao dịch kho. | `[Assumption]` |
| `FR-PRD-11` | Xem chi tiết Product trên Storefront (PDP) | Hiển thị đầy đủ thông tin, gallery ảnh (tự lọc/cuộn theo màu đang chọn), giá bán & giá gốc, bộ chọn Variant linh hoạt theo 3 kịch bản, bảng Size Guide, trạng thái còn hàng/hết hàng theo **Available Quantity** thực tế của **SKU**. | `[Confirmed]` |
| `FR-PRD-12` | Hiển thị chéo tình trạng tồn kho giữa các thuộc tính | Khi khách chọn 1 Màu (ví dụ: Đen), hệ thống lập tức cập nhật trạng thái các Size tương ứng (Size nào có `Available Quantity = 0` hoặc `is_active = false` sẽ hiển thị mờ/gạch chéo và không cho bấm "Thêm vào giỏ"). | `[Confirmed]` |
| `FR-PRD-13` | Ghi nhận Audit Log thay đổi Catalog | Mọi thao tác tạo/sửa giá, đổi trạng thái Product/Variant đều ghi nhận người thực hiện (`actor_id`), thời điểm và giá trị trước/sau. | `[Assumption]` |
| `FR-PRD-14` | Lưu metadata ảnh cho Phase 12 | Khi upload ảnh thành công lên Object Storage, hệ thống tự động lưu kích thước ảnh (`width`, `height`, `mime_type`, `file_size_bytes`) và cờ `is_embedding_indexed = false`. | `[Proposal]` |

### 2.6 Use Case Specifications chi tiết (Module 2)

#### `UC-PRD-01`: Tạo mới Product và sinh ma trận Variant/SKU
- **Actor**: `ADMIN`, `SUPER_ADMIN`
- **Preconditions**:
  - Actor đã đăng nhập vào trang Quản trị với quyền hợp lệ.
  - Đã tồn tại ít nhất 1 **Category** đang hoạt động và các Attribute Values cần thiết (nếu là sản phẩm nhiều biến thể).
- **Trigger**: Actor nhấn nút "Thêm sản phẩm mới".
- **Main Flow**:
  1. Actor nhập thông tin cơ bản của **Product**: Tên, Mã mẫu (`style_code`), mô tả, chọn **Category**, chọn Thương hiệu, Chất liệu, Kiểu dáng, Hướng dẫn bảo quản, chọn Size Guide (nếu có), nhập Giá bán cơ sở (`base_price`) và Giá gốc (`compare_at_price`, tùy chọn).
  2. Hệ thống tự động sinh `slug` chuẩn SEO từ Tên Product (cho phép Actor chỉnh sửa) và kiểm tra tính duy nhất của `slug` và `style_code`.
  3. Actor chọn chế độ phân loại biến thể:
     - **Chế độ có biến thể**: Actor chọn 1 hoặc nhiều Attribute (ví dụ: Màu sắc + Kích thước, hoặc chỉ Màu sắc) và tích chọn các Attribute Values mong muốn. Hệ thống sinh bảng ma trận tổ hợp (Cartesian product) các **Variant** dự kiến.
     - **Chế độ đơn lẻ (không phân loại)**: Hệ thống tự tạo đúng 1 dòng **Variant** mặc định (`is_default = true`).
  4. Với mỗi dòng **Variant**, hệ thống tự động gợi ý mã **SKU** theo định dạng `{STYLE_CODE}-{COLOR_CODE}-{SIZE_CODE}` (hoặc `{STYLE_CODE}-DEF` cho biến thể mặc định). Actor có thể chỉnh sửa mã **SKU**, nhập giá ghi đè (nếu khác giá cơ sở) và khối lượng đóng gói (gram).
  5. Actor tải lên bộ ảnh sản phẩm (ít nhất 1 ảnh nếu muốn xuất bản ngay), chọn 1 ảnh làm ảnh chính (`is_primary`), sắp xếp thứ tự và gắn màu cho từng ảnh (nếu có thuộc tính màu).
  6. Actor chọn "Lưu nháp" (`DRAFT`) hoặc "Lưu & Xuất bản" (`ACTIVE`).
  7. Hệ thống validate toàn bộ dữ liệu trong một database transaction: lưu `products`, `product_variants`, `variant_attribute_values`, `product_images` và tự động khởi tạo bản ghi tồn kho ban đầu (`On-hand Quantity = 0`, `Reserved Quantity = 0`) cho từng **SKU** tại **Warehouse** mặc định.
  8. Hệ thống thông báo tạo thành công và chuyển hướng về trang chi tiết Product vừa tạo.
- **Alternative Flows**:
  - **A1 (Xóa bớt tổ hợp không kinh doanh)**: Tại bước 3, sau khi sinh ma trận 6 tổ hợp (2 màu × 3 size), nếu cửa hàng không nhập màu Trắng size S, Actor xóa dòng `Trắng - S` khỏi bảng trước khi lưu.
  - **A2 (Tạo nhanh Attribute Value)**: Tại bước 3, nếu chưa có màu "Xanh bơ", Actor mở modal thêm nhanh giá trị thuộc tính ngay trong màn hình tạo Product.
- **Exception Flows**:
  - **E1 (Trùng mã SKU hoặc Slug)**: Hệ thống báo lỗi chi tiết tại dòng bị trùng, không lưu dữ liệu (rollback transaction).
  - **E2 (Xuất bản khi thiếu điều kiện)**: Nếu Actor chọn "Lưu & Xuất bản" (`ACTIVE`) nhưng chưa upload ảnh chính hoặc không có Variant nào ở trạng thái `is_active = true`, hệ thống chặn xuất bản và đề xuất lưu ở trạng thái `DRAFT`.
- **Postconditions**:
  - Bản ghi Product, các Variant/SKU và bản ghi tồn kho khởi tạo (`0/0`) được tạo đồng bộ trong CSDL.

#### `UC-PRD-02`: Cập nhật Product, Giá và Trạng thái hiển thị
- **Actor**: `ADMIN`, `SUPER_ADMIN`
- **Preconditions**: Product tồn tại và chưa bị xóa cứng.
- **Trigger**: Actor mở trang chỉnh sửa một Product và nhấn "Lưu thay đổi".
- **Main Flow**:
  1. Actor sửa đổi thông tin chung (mô tả, giá cơ sở, Size Guide...) hoặc bật/tắt `is_active` của một Variant, hoặc thêm Variant mới cho tổ hợp chưa tồn tại.
  2. Nếu Actor đổi `status` của Product, hệ thống kiểm tra tính hợp lệ của bước chuyển theo State Machine (`BR-PRD-09`).
  3. Hệ thống lưu thay đổi vào CSDL, cập nhật cột `updated_at`, đồng bộ lại chỉ mục tìm kiếm (search vector) của Product và ghi nhận Audit Log.
  4. Hệ thống vô hiệu hóa cache in-process liên quan đến chi tiết Product đó (nếu có, best-effort 1 instance).
- **Alternative Flows**:
  - **A1 (Đổi giá bán)**: Giá mới có hiệu lực ngay với các lượt xem mới và **Cart** hiện tại (sẽ được re-validate khi Checkout), nhưng KHÔNG ảnh hưởng đến các **Order** đã tạo trước đó.
- **Exception Flows**:
  - **E1 (Sửa mã SKU đã phát sinh giao dịch)**: Nếu Actor cố sửa mã `sku` của một Variant đã từng xuất hiện trong `inventory_transactions` hoặc `order_items`, hệ thống từ chối và thông báo không được đổi mã SKU đã có lịch sử phát sinh (`BR-PRD-05`).
  - **E2 (Chuyển Product từ `ARCHIVED` sang `ACTIVE` trực tiếp)**: Hệ thống từ chối, yêu cầu khôi phục về `DRAFT` hoặc `HIDDEN` để rà soát lại thông tin trước khi xuất bản.
- **Postconditions**: Dữ liệu Product cập nhật thành công và nhất quán với Search index.

#### `UC-PRD-03`: Quản lý Thuộc tính động (Attributes & Attribute Values)
- **Actor**: `ADMIN`, `SUPER_ADMIN`
- **Preconditions**: Actor đã đăng nhập quyền quản trị.
- **Trigger**: Actor truy cập mục "Cấu hình Thuộc tính".
- **Main Flow**:
  1. Actor xem danh sách các Attribute hiện có (mặc định có `Màu sắc` và `Kích thước`).
  2. Actor chọn một Attribute để thêm mới/chỉnh sửa Attribute Value (nhập tên hiển thị, mã HEX nếu là màu, thứ tự hiển thị `sort_order`).
  3. Hệ thống kiểm tra không trùng tên/slug trong cùng một Attribute, lưu vào CSDL và cập nhật ngay cho các form tạo Product và bộ lọc Storefront.
- **Exception Flows**:
  - **E1 (Xóa Attribute Value đang được gán cho Variant)**: Hệ thống không cho phép xóa cứng; chỉ cho phép chuyển sang trạng thái `is_active = false` (ngừng dùng cho sản phẩm mới nhưng vẫn giữ nguyên hiển thị cho các Product/Order cũ).
- **Postconditions**: Giá trị thuộc tính mới sẵn sàng sử dụng trên toàn hệ thống.

#### `UC-PRD-04`: Xem chi tiết Product trên Storefront và Chọn Variant (PDP)
- **Actor**: `CUSTOMER`, Khách vãng lai (Guest)
- **Preconditions**: Product đang ở trạng thái `ACTIVE` và thuộc Category đang hiển thị.
- **Trigger**: Người dùng truy cập đường dẫn `/products/{slug}`.
- **Main Flow**:
  1. Hệ thống tải thông tin **Product**, danh sách **Variant** đang `is_active = true`, tổng hợp **Available Quantity** theo từng **SKU** từ Module Inventory, danh sách ảnh, bảng Size Guide và điểm đánh giá trung bình.
  2. Hệ thống tự động chọn sẵn một **Variant** mặc định để hiển thị giá và ảnh (ưu tiên Variant `is_default = true` còn hàng; nếu hết hàng thì chọn Variant còn hàng đầu tiên; nếu toàn bộ hết hàng thì hiển thị Variant đầu tiên kèm nhãn "Hết hàng").
  3. Người dùng chọn Màu sắc khác → Gallery ảnh tự động lọc/chuyển về ảnh gắn với màu vừa chọn; danh sách Size cập nhật lại trạng thái còn hàng/hết hàng tương ứng với màu đó.
  4. Người dùng chọn Size → Hệ thống xác định duy nhất 1 **SKU**, cập nhật `effective_price`, `compare_at_price`, hiển thị số lượng còn lại (hoặc trạng thái "Còn hàng" / "Chỉ còn X sản phẩm" nếu sắp hết) và kích hoạt nút "Thêm vào giỏ".
- **Alternative Flows**:
  - **A1 (Product không có Size — kịch bản b)**: Bước 3 chỉ hiển thị bộ chọn Màu, chọn Màu là xác định ngay **SKU**.
  - **A2 (Product 1 Variant mặc định — kịch bản c)**: Ẩn hoàn toàn bộ chọn Màu/Size, xác định ngay **SKU** duy nhất.
  - **A3 (Xem Size Guide)**: Người dùng bấm "Hướng dẫn chọn size" → mở modal hiển thị bảng thông số đo.
- **Exception Flows**:
  - **E1 (Product ở trạng thái `DRAFT`, `HIDDEN` hoặc `ARCHIVED`)**: Trả về HTTP `404 Not Found` và giao diện gợi ý sản phẩm tương tự (không lộ thông tin sản phẩm ẩn).
- **Postconditions**: Người dùng xác định được chính xác `sku_id` và số lượng hợp lệ để thực hiện thêm vào **Cart**.

### 2.7 Business Rules (Module 2)

| Mã BR | Quy tắc nghiệp vụ | Nhãn |
| :--- | :--- | :---: |
| `BR-PRD-01` | **Bắt buộc có tối thiểu 1 Variant/SKU**: Mọi **Product** khi tồn tại trong CSDL đều phải có ít nhất 1 **Variant** gắn 1 mã **SKU** duy nhất (kể cả phụ kiện không có size hay sản phẩm không phân loại). | `[Confirmed]` |
| `BR-PRD-02` | **Tính duy nhất của tổ hợp thuộc tính**: Trong cùng một **Product**, không được phép tồn tại 2 **Variant** có cùng tập hợp Attribute Values (ví dụ: không thể có 2 Variant cùng là `Đen - M`). | `[Confirmed]` |
| `BR-PRD-03` | **Tính duy nhất toàn cục của SKU**: Mã **SKU** phải là duy nhất trên toàn hệ thống (không phân biệt hoa/thường — chuẩn hóa lưu chữ IN HOA, bỏ khoảng trắng thừa). | `[Confirmed]` |
| `BR-PRD-04` | **Bất biến của SKU đã phát sinh giao dịch**: Không cho phép sửa mã **SKU** hoặc xóa cứng **Variant** nếu SKU đó đã từng xuất hiện trong bất kỳ **Order** hoặc bản ghi `inventory_transactions` nào. Chỉ được chuyển `is_active = false`. | `[Confirmed]` |
| `BR-PRD-05` | **Tính hợp lệ của Giá**: `selling_price` (và `base_price`, `price_override`) phải là số nguyên dương lớn hơn 0 (VND). Nếu có `compare_at_price` thì bắt buộc `compare_at_price >= selling_price` (khuyến nghị `>` để hiển thị giảm giá). | `[Confirmed]` |
| `BR-PRD-06` | **Quy tắc Ảnh chính (Primary Image)**: Mỗi **Product** chỉ có tối đa 1 ảnh được đánh dấu `is_primary = true`. Khi xóa ảnh đang là `is_primary`, hệ thống tự động chọn ảnh có `sort_order` nhỏ nhất còn lại làm ảnh chính (nếu còn ảnh). | `[Assumption]` |
| `BR-PRD-07` | **Điều kiện xuất bản (`ACTIVE`)**: Một **Product** chỉ được chuyển sang trạng thái `ACTIVE` khi thỏa mãn đồng thời: (1) Có ít nhất 1 ảnh chính (`is_primary = true`), (2) Có ít nhất 1 **Variant** đang `is_active = true`, (3) Thuộc một **Category** đang hoạt động (`is_active = true`), (4) Giá bán hợp lệ (`> 0`). | `[Confirmed]` |
| `BR-PRD-08` | **Trạng thái hết hàng vẫn hiển thị**: Một **Product** đang `ACTIVE` nhưng toàn bộ **SKU** có `Available Quantity = 0` VẪN hiển thị trên Storefront (kèm nhãn "Hết hàng" và vô hiệu hóa nút "Thêm vào giỏ") để giữ URL SEO và nhu cầu xem lại của khách, nhưng bị đẩy xuống cuối kết quả tìm kiếm mặc định. | `[Assumption]` |
| `BR-PRD-09` | **Chuyển đổi trạng thái hợp lệ**: Chỉ cho phép chuyển trạng thái theo State Machine chuẩn (`DRAFT ↔ ACTIVE`, `ACTIVE ↔ HIDDEN`, `DRAFT/ACTIVE/HIDDEN → ARCHIVED`, `ARCHIVED → DRAFT`). | `[Confirmed]` |
| `BR-PRD-10` | **Khởi tạo tồn kho 0 khi tạo SKU**: Ngay khi tạo mới **SKU**, Module Product phát sự kiện/gọi đồng bộ để Module Inventory khởi tạo bản ghi tồn kho với `On-hand Quantity = 0`, `Reserved Quantity = 0` tại **Warehouse** mặc định. Không cho phép nhập số tồn kho trực tiếp từ form sửa thông tin Product (phải qua nghiệp vụ Nhập kho của Module Inventory để có lịch sử `inventory_transactions`). | `[Confirmed]` |
| `BR-PRD-11` | **Bất biến Snapshot cho Order cũ**: Mọi chỉnh sửa tên Product, thuộc tính, giá bán hay ảnh ở Module Product tuyệt đối không làm thay đổi dữ liệu đã chụp (snapshot) trong các **Order** đã tạo trước đó. | `[Confirmed]` |
| `BR-PRD-12` | **Đổi Category cha bị ẩn**: Nếu **Category** chứa Product bị ẩn (`is_active = false`), các Product thuộc Category đó tự động bị loại khỏi kết quả tìm kiếm/hiển thị Storefront (nhưng trạng thái nội bộ của Product không bị ghi đè, để khi bật lại Category thì Product hiển thị lại bình thường). | `[Assumption]` |

### 2.8 Validation Rules (Module 2)

| Đối tượng | Tên trường | Kiểu dữ liệu | Bắt buộc | Giới hạn / Định dạng | Thông báo lỗi chuẩn |
| :--- | :--- | :--- | :---: | :--- | :--- |
| Product | `name` | String | Có | 3–200 ký tự, trim khoảng trắng | "Tên sản phẩm phải từ 3 đến 200 ký tự." |
| Product | `style_code` | String | Có | 2–50 ký tự, `[A-Z0-9-_]`, Unique | "Mã mẫu sản phẩm không hợp lệ hoặc đã tồn tại." |
| Product | `slug` | String | Có | 3–220 ký tự, `[a-z0-9-]`, Unique | "Đường dẫn (slug) đã tồn tại, vui lòng chọn slug khác." |
| Product | `category_id` | UUID | Có | Phải tồn tại trong bảng Category | "Danh mục sản phẩm không hợp lệ." |
| Product | `brand_id` | UUID | Không | Phải tồn tại nếu có nhập | "Thương hiệu không tồn tại." |
| Product | `base_price` | Integer (VND) | Có | `>= 1.000` và `<= 100.000.000` | "Giá bán cơ sở phải từ 1.000đ đến 100.000.000đ." |
| Product | `base_compare_at_price` | Integer (VND) | Không | `>= base_price` nếu có nhập | "Giá gốc phải lớn hơn hoặc bằng giá bán." |
| Product | `description` | Text (HTML/MD) | Có (khi `ACTIVE`) | Tối đa 20.000 ký tự, đã sanitize XSS | "Mô tả sản phẩm không được vượt quá 20.000 ký tự." |
| Product | `material` | String | Không | Tối đa 150 ký tự | "Thông tin chất liệu tối đa 150 ký tự." |
| Variant | `sku` | String | Có | 3–64 ký tự, `[A-Z0-9-_]`, Unique toàn cục | "Mã SKU phải từ 3–64 ký tự (A-Z, 0-9, -, _) và không được trùng lặp." |
| Variant | `price_override` | Integer (VND) | Không | `>= 1.000` và `<= 100.000.000` | "Giá bán biến thể không hợp lệ." |
| Variant | `weight_grams` | Integer | Có | `>= 10` và `<= 30.000` (mặc định 300g) | "Khối lượng đóng gói phải từ 10g đến 30.000g." |
| Image | `file` | File | Có (khi upload) | `image/jpeg`, `image/png`, `image/webp`; tối đa 5MB/ảnh; tối đa 15 ảnh/Product | "Ảnh phải có định dạng JPG/PNG/WebP và dung lượng tối đa 5MB." |
| AttributeValue | `hex_color` | String | Có (nếu là `COLOR_SWATCH`) | Regex `^#[0-9A-Fa-f]{6}$` | "Mã màu phải theo định dạng HEX chuẩn (ví dụ: #000000)." |

### 2.9 State Machine — Vòng đời hiển thị Product

```mermaid
stateDiagram-v2
    [*] --> DRAFT : Tạo mới Product
    DRAFT --> ACTIVE : Xuất bản (đủ ảnh chính, >=1 Variant active, Category active, giá > 0)
    DRAFT --> ARCHIVED : Hủy bản nháp / Ngừng kế hoạch bán
    ACTIVE --> HIDDEN : Tạm ẩn khỏi Storefront (bảo trì, sửa thông tin, hết mùa)
    HIDDEN --> ACTIVE : Mở bán lại (vẫn đủ điều kiện xuất bản)
    ACTIVE --> ARCHIVED : Ngừng kinh doanh vĩnh viễn
    HIDDEN --> ARCHIVED : Ngừng kinh doanh vĩnh viễn
    ARCHIVED --> DRAFT : Khôi phục để rà soát trước khi bán lại
```

*Ghi chú về trạng thái Variant*: Mỗi **Variant** có cờ độc lập `is_active` (`true` / `false`). Nếu tắt toàn bộ Variant của một Product đang `ACTIVE`, hệ thống tự động cảnh báo và chuyển Product sang `HIDDEN` (hoặc chặn thao tác tắt Variant `is_active` cuối cùng khi Product đang `ACTIVE`).

### 2.10 Edge Cases & Cách xử lý (Module 2)

1. **Tắt Variant đang nằm trong Cart của khách**:
   - *Xử lý*: Cho phép `ADMIN` tắt `is_active = false` của Variant. Khi **Customer** mở **Cart** hoặc bấm Checkout, Module Cart/Order kiểm tra lại `variant.is_active` và `product.status = ACTIVE`; nếu không hợp lệ sẽ đánh dấu dòng hàng "Ngừng kinh doanh" và chặn Checkout cho đến khi khách xóa/đổi phân loại khác.
2. **Đổi loại sản phẩm từ đơn lẻ (1 Variant mặc định) sang có nhiều Màu/Size**:
   - *Xử lý*: Nếu Variant mặc định chưa có giao dịch kho/Order, cho phép thay thế bằng ma trận Variant mới. Nếu Variant mặc định ĐÃ có lịch sử giao dịch kho/Order, hệ thống giữ nguyên bản ghi Variant mặc định đó ở trạng thái `is_active = false` (bảo toàn khóa ngoại) và sinh các Variant mới có gắn Attribute Values.
3. **Upload ảnh lỗi giữa chừng hoặc xóa Product sau khi đã upload media lên Cloudinary**:
   - *Xử lý*: Ảnh upload qua signed/direct upload theo provider abstraction (Cloudinary ở V1.0); các file media mồ côi (orphan objects không gắn vào Product nào sau 24 giờ) được dọn định kỳ bởi scheduled job qua Postgres-backed queue/scheduler (`enqueue()` abstraction). Trên Render Free, job có thể trễ khi service sleep (best-effort demo).
4. **Product có nhiều Màu nhưng 1 Màu chưa được gắn ảnh riêng**:
   - *Xử lý*: Khi khách chọn màu chưa gắn ảnh riêng, Storefront fallback hiển thị danh sách ảnh chung của Product (ảnh có `color_attribute_value_id = NULL` hoặc ảnh chính `is_primary = true`), không để trắng gallery.

### 2.11 Acceptance Criteria (Module 2)

- **AC-PRD-01 (Tạo Product đủ Màu + Size)**:
  - **Given** `ADMIN` tạo Product "Áo thun Basic" (`style_code = ATB01`) và chọn Màu `{Đen, Trắng}` cùng Size `{S, M, L}`,
  - **When** `ADMIN` nhấn "Sinh ma trận biến thể" và lưu bản nháp,
  - **Then** hệ thống tạo đúng 1 bản ghi Product (`DRAFT`), 6 bản ghi Variant với 6 mã **SKU** duy nhất, và 6 bản ghi tồn kho ban đầu có `On-hand Quantity = 0, Reserved Quantity = 0` tại **Warehouse** mặc định.
- **AC-PRD-02 (Tạo Product đơn lẻ không phân loại)**:
  - **Given** `ADMIN` tạo Product "Thắt lưng da Classic" ở chế độ không phân loại,
  - **When** lưu thành công và xuất bản (`ACTIVE`),
  - **Then** CSDL vẫn có đúng 1 Variant mặc định (`is_default = true`) với 1 mã **SKU**; trên Storefront không hiển thị bộ chọn Màu/Size và khách có thể thêm trực tiếp **SKU** đó vào **Cart**.
- **AC-PRD-03 (Chặn xuất bản thiếu điều kiện)**:
  - **Given** `ADMIN` tạo Product chưa tải lên ảnh nào,
  - **When** `ADMIN` bấm "Xuất bản (`ACTIVE`)",
  - **Then** hệ thống từ chối với lỗi `400 Bad Request` kèm thông báo "Sản phẩm cần có ít nhất 1 ảnh chính trước khi xuất bản".
- **AC-PRD-04 (Chặn đổi mã SKU đã có lịch sử)**:
  - **Given** mã SKU `ATB01-DEN-M` đã từng được nhập kho 10 chiếc trong `inventory_transactions`,
  - **When** `ADMIN` cố sửa mã SKU này thành `ATB01-BLACK-M`,
  - **Then** hệ thống từ chối và giữ nguyên mã SKU cũ.

---

## PHẦN 3: MODULE 3 — QUẢN LÝ DANH MỤC (CATEGORY)

### 3.1 Cấu trúc cây Category đa cấp cha–con

`[Confirmed]` Không cố định danh mục trong code. Sử dụng cấu trúc cây linh hoạt trong PostgreSQL (`parent_id` tự tham chiếu + `path` materialized path dạng `/nam/ao/ao-thun/` hoặc `depth` để truy vấn nhanh toàn bộ cây con):
- Hỗ trợ tối đa **3 cấp** ở V1.0 `[Assumption]` (Cấp 1: Thời trang Nam / Nữ / Unisex / Phụ kiện → Cấp 2: Áo / Quần / Váy / Túi → Cấp 3: Áo thun / Áo sơ mi / Quần jean) để đảm bảo menu điều hướng Storefront gọn gàng, thân thiện mobile, trong khi schema vẫn không giới hạn cứng.
- Mỗi **Category** gồm: `name`, `slug` (SEO, unique), `parent_id` (nullable cho danh mục gốc), `description`, `image_url` (ảnh banner/thumbnail danh mục), `sort_order` (số nguyên sắp xếp trong cùng cấp cha), `is_active` (ẩn/hiện).

### 3.2 Danh sách Functional Requirements (Module 3)

| Mã FR | Tên yêu cầu | Mô tả chi tiết | Nhãn |
| :--- | :--- | :--- | :---: |
| `FR-CAT-01` | Tạo mới Category | Cho phép `ADMIN`/`SUPER_ADMIN` tạo Category gốc hoặc Category con trực thuộc một Category cha, kèm tên, slug, ảnh đại diện, mô tả và thứ tự hiển thị. | `[Confirmed]` |
| `FR-CAT-02` | Xem cây Category (Admin & Storefront) | Admin xem toàn bộ cây (kể cả đang ẩn) kèm số lượng Product trực tiếp và tổng số Product cả nhánh con. Storefront chỉ nhận cây các Category có `is_active = true`, sắp xếp theo `sort_order ASC, name ASC`. | `[Confirmed]` |
| `FR-CAT-03` | Chỉnh sửa & Di chuyển Category | Cho phép đổi tên, ảnh, slug, thứ tự hiển thị hoặc di chuyển sang Category cha khác (có kiểm tra chống vòng lặp và giới hạn độ sâu tối đa 3 cấp). | `[Confirmed]` |
| `FR-CAT-04` | Sắp xếp thứ tự hiển thị | Cho phép cập nhật nhanh `sort_order` (kéo thả hoặc nhập số) cho các Category cùng cấp. | `[Confirmed]` |
| `FR-CAT-05` | Ẩn / Hiện Category (`is_active`) | Cho phép bật/tắt hiển thị Category trên Storefront. Khi ẩn Category cha, toàn bộ nhánh Category con và Product thuộc nhánh đó tự động ẩn khỏi điều hướng và kết quả lọc Storefront. | `[Confirmed]` |
| `FR-CAT-06` | Xóa Category an toàn | Chỉ cho phép xóa cứng Category khi thỏa mãn: không có Category con nào VÀ không có Product nào đang gắn trực tiếp vào Category đó. Nếu đang có Product, hệ thống yêu cầu chuyển Product sang Category khác trước hoặc chỉ cho phép Ẩn (`is_active = false`). | `[Confirmed]` |
| `FR-CAT-07` | Lọc Product theo nhánh Category | Khi khách chọn một Category cha trên Storefront (ví dụ: "Thời trang Nam"), hệ thống trả về tất cả Product `ACTIVE` thuộc chính Category đó VÀ tất cả Category con/cháu đang `is_active = true` của nó. | `[Confirmed]` |
| `FR-CAT-08` | Sinh Breadcrumb điều hướng | Tự động trả về đường dẫn phân cấp từ Category gốc đến Category hiện tại (ví dụ: `Trang chủ > Thời trang Nam > Áo > Áo thun`) cho cả trang danh mục (PLP) và trang chi tiết sản phẩm (PDP). | `[Assumption]` |

### 3.3 Use Case Specifications chi tiết (Module 3)

#### `UC-CAT-01`: Tạo mới và sắp xếp cây Category
- **Actor**: `ADMIN`, `SUPER_ADMIN`
- **Preconditions**: Đã đăng nhập quyền quản trị.
- **Trigger**: Actor nhấn "Thêm danh mục" trong màn hình Quản lý Category.
- **Main Flow**:
  1. Actor nhập Tên danh mục (ví dụ: "Áo sơ mi"), chọn Danh mục cha (ví dụ: "Thời trang Nam → Áo", hoặc để trống nếu là danh mục gốc).
  2. Hệ thống tự động sinh `slug` (ví dụ: `ao-so-mi-nam` hoặc `ao-so-mi`), kiểm tra độ sâu cây (`depth <= 3`).
  3. Actor tải ảnh đại diện (tùy chọn), nhập `sort_order` (mặc định bằng max hiện tại + 10) và chọn trạng thái hiển thị `is_active`.
  4. Hệ thống validate, lưu bản ghi mới, tính toán `path` và vô hiệu hóa cache cây menu Storefront.
- **Exception Flows**:
  - **E1 (Vượt quá độ sâu tối đa 3 cấp)**: Hệ thống báo lỗi "Danh mục chỉ hỗ trợ tối đa 3 cấp phân cấp."
  - **E2 (Trùng `slug`)**: Hệ thống báo lỗi và gợi ý thêm hậu tố (ví dụ: `ao-so-mi-nu`).
- **Postconditions**: Category mới xuất hiện đúng vị trí trong cây danh mục.

#### `UC-CAT-02`: Ẩn hoặc Xóa Category đang có Product / Category con
- **Actor**: `ADMIN`, `SUPER_ADMIN`
- **Preconditions**: Category tồn tại trong hệ thống.
- **Trigger**: Actor nhấn nút "Ẩn" hoặc "Xóa" trên một Category.
- **Main Flow (Xóa)**:
  1. Hệ thống kiểm tra số lượng Category con trực tiếp (`child_count`) và số lượng Product gắn vào Category này (`product_count`, kể cả Product `DRAFT`/`HIDDEN`/`ARCHIVED`).
  2. Nếu `child_count == 0` VÀ `product_count == 0`: Hệ thống yêu cầu xác nhận và thực hiện xóa Category, xóa cache cây menu.
- **Alternative Flows**:
  - **A1 (Ẩn Category thay vì xóa)**: Actor chọn "Ẩn danh mục" (`is_active = false`). Hệ thống hiển thị cảnh báo: "Ẩn danh mục này sẽ đồng thời ẩn X danh mục con và Y sản phẩm thuộc nhánh trên Storefront. Bạn có chắc chắn?" → Actor xác nhận → Hệ thống cập nhật `is_active = false` cho Category được chọn (không ghi đè cờ `is_active` riêng của các Category con để dễ khôi phục, nhưng truy vấn Storefront luôn lọc theo chuỗi tổ tiên đều phải `is_active = true`).
- **Exception Flows**:
  - **E1 (Xóa khi còn Category con hoặc Product)**: Hệ thống chặn xóa với mã lỗi `409 Conflict` và thông báo rõ: "Không thể xóa danh mục đang chứa X danh mục con và Y sản phẩm. Vui lòng di chuyển sản phẩm/danh mục con sang danh mục khác trước khi xóa, hoặc chọn Ẩn danh mục."
- **Postconditions**: Toàn vẹn tham chiếu giữa Category và Product được bảo vệ tuyệt đối, không sinh Product mồ côi.

### 3.4 Business Rules (Module 3)

| Mã BR | Quy tắc nghiệp vụ | Nhãn |
| :--- | :--- | :---: |
| `BR-CAT-01` | **Không vòng lặp cây (Acyclic Tree)**: Một Category không thể chọn chính nó hoặc bất kỳ hậu duệ (con, cháu) nào của nó làm `parent_id`. | `[Confirmed]` |
| `BR-CAT-02` | **Giới hạn độ sâu cây**: Độ sâu tối đa của cây Category ở V1.0 là 3 cấp (`depth` ∈ `{1, 2, 3}`). Khi di chuyển một nhánh có con sang cha mới, tổng độ sâu mới của toàn nhánh không được vượt quá 3. | `[Assumption]` |
| `BR-CAT-03` | **Slug duy nhất toàn cục**: Mỗi Category có `slug` duy nhất trên toàn hệ thống để URL ngắn gọn chuẩn SEO (`/categories/{slug}`). | `[Confirmed]` |
| `BR-CAT-04` | **Quy tắc kế thừa ẩn theo nhánh**: Trên Storefront, một Category chỉ hiển thị khi bản thân nó VÀ tất cả Category cha/ông của nó đều có `is_active = true`. | `[Confirmed]` |
| `BR-CAT-05` | **Cấm xóa Category có ràng buộc**: Tuyệt đối không xóa cứng hoặc `ON DELETE CASCADE` đối với Category đang có Category con hoặc đang chứa bất kỳ Product nào (kể cả `ARCHIVED`). | `[Confirmed]` |
| `BR-CAT-06` | **Đồng bộ Materialized Path**: Khi di chuyển một Category sang cha mới hoặc đổi slug, hệ thống phải cập nhật đồng bộ trường `path` của Category đó và toàn bộ Category con cháu trong cùng một database transaction. | `[Assumption]` |

### 3.5 Validation Rules (Module 3)

| Tên trường | Kiểu dữ liệu | Bắt buộc | Giới hạn / Định dạng | Thông báo lỗi chuẩn |
| :--- | :--- | :---: | :--- | :--- |
| `name` | String | Có | 2–100 ký tự, không trùng tên trong cùng một `parent_id` | "Tên danh mục phải từ 2–100 ký tự và không trùng trong cùng cấp." |
| `slug` | String | Có | 2–120 ký tự, `[a-z0-9-]`, Unique toàn cục | "Slug danh mục không hợp lệ hoặc đã tồn tại." |
| `parent_id` | UUID | Không | Phải tồn tại; không phải chính nó hoặc hậu duệ | "Danh mục cha không hợp lệ hoặc tạo vòng lặp phân cấp." |
| `sort_order` | Integer | Có | `0` đến `9999` (mặc định `0`) | "Thứ tự hiển thị phải từ 0 đến 9999." |
| `image_url` | String/File | Không | JPG/PNG/WebP, tối đa 3MB | "Ảnh danh mục tối đa 3MB (JPG/PNG/WebP)." |

### 3.6 Edge Cases & Cách xử lý (Module 3)

1. **Khách truy cập trực tiếp URL `/categories/{slug}` của một Category đã bị ẩn (hoặc có cha bị ẩn)**:
   - *Xử lý*: Trả về HTTP `404 Not Found` (không trả danh sách rỗng gây hiểu nhầm lỗi dữ liệu).
2. **Đổi `slug` của Category đã được Google index**:
   - *Xử lý*: Admin có cảnh báo khi sửa `slug` của Category đang hoạt động ("Thay đổi slug có thể ảnh hưởng đến đường dẫn cũ"). `[Proposal]` Có thể ghi nhận bảng redirect đơn giản ở giai đoạn sau nếu cần SEO nâng cao.
3. **Category cha có cả Product gắn trực tiếp lẫn Category con**:
   - *Xử lý*: Cho phép linh hoạt; khi lọc theo Category cha, hệ thống lấy hợp (UNION) các Product gắn trực tiếp vào cha và các Product gắn vào các con đang hoạt động.

### 3.7 Acceptance Criteria (Module 3)

- **AC-CAT-01 (Chặn tạo vòng lặp cha–con)**:
  - **Given** cây danh mục `Thời trang Nam (A) → Áo (B) → Áo thun (C)`,
  - **When** `ADMIN` sửa danh mục `A` và chọn `parent_id = C`,
  - **Then** hệ thống từ chối với lỗi `400 Bad Request` và thông báo không được tạo vòng lặp phân cấp.
- **AC-CAT-02 (Chặn xóa Category đang có Product)**:
  - **Given** Category "Áo thun" đang chứa 1 Product ở trạng thái `ARCHIVED`,
  - **When** `ADMIN` thực hiện xóa Category "Áo thun",
  - **Then** hệ thống từ chối với lỗi `409 Conflict` và yêu cầu chuyển Product sang Category khác hoặc dùng chức năng Ẩn.
- **AC-CAT-03 (Lọc Product theo Category cha bao gồm cả nhánh con)**:
  - **Given** Category "Thời trang Nam" có 2 con là "Áo" (5 Product `ACTIVE`) và "Quần" (3 Product `ACTIVE`, 1 Product `HIDDEN`),
  - **When** khách truy cập `/categories/thoi-trang-nam`,
  - **Then** hệ thống trả về đúng 8 Product `ACTIVE`.

---

## PHẦN 4: MODULE 4 — TÌM KIẾM & LỌC SẢN PHẨM (SEARCH & FILTER)

### 4.1 Kiến trúc Tìm kiếm & Lọc trên PostgreSQL

`[Confirmed]` Theo `ADR-003`, V1.0 sử dụng **PostgreSQL Full-Text Search kết hợp `unaccent` và `pg_trgm`** (không dùng Elasticsearch/OpenSearch vì quy mô 300–1.000 Product, tối ưu chi phí vận hành SME):
- **Chuẩn hóa tiếng Việt không dấu**: Mỗi Product duy trì cột tìm kiếm chuẩn hóa (ví dụ: `search_text` không dấu chữ thường từ `name`, `style_code`, danh sách mã `sku`, tên `brand`, tên `category`, `material`) và cột `search_vector` (`tsvector` đánh chỉ mục `GIN`).
- **Hỗ trợ gõ sai nhẹ (Fuzzy / Typo tolerance)**: Cài extension `pg_trgm` và tạo `GIN (search_text gin_trgm_ops)` để bắt các trường hợp gõ thiếu dấu hoặc sai chính tả nhẹ (ví dụ: `"ao tun"` → `"Áo thun"`, `"so mi trang"` → `"Áo sơ mi trắng"`).
- **Tìm chính xác theo mã**: Ưu tiên khớp chính xác (exact match) hoặc tiền tố (prefix match) khi người dùng nhập `style_code` hoặc mã **SKU** (ví dụ: `ATB01` hoặc `ATB01-DEN-M`).

### 4.2 Danh sách Functional Requirements (Module 4)

| Mã FR | Tên yêu cầu | Mô tả chi tiết | Nhãn |
| :--- | :--- | :--- | :---: |
| `FR-SRC-01` | Tìm kiếm theo từ khóa | Cho phép khách tìm kiếm theo Tên Product, Mã mẫu (`style_code`), Mã **SKU**, Tên thương hiệu và Chất liệu. Hỗ trợ cả tiếng Việt có dấu, không dấu và gõ sai chính tả nhẹ. | `[Confirmed]` |
| `FR-SRC-02` | Gợi ý nhanh khi gõ (Autocomplete) | Khi khách gõ từ 2 ký tự trở lên vào ô tìm kiếm (debounce 300ms), hiển thị dropdown tối đa 6 Product khớp nhất (ảnh chính, tên, giá bán) và tối đa 3 Category khớp. | `[Assumption]` |
| `FR-SRC-03` | Lọc theo Category | Lọc Product thuộc một Category cụ thể (bao gồm tự động toàn bộ nhánh Category con đang hoạt động). | `[Confirmed]` |
| `FR-SRC-04` | Lọc đa tiêu chí kết hợp | Cho phép kết hợp đồng thời nhiều bộ lọc: **Category**, **Brand** (chọn nhiều), **Khoảng giá** (`min_price` – `max_price`), **Màu sắc** (chọn nhiều), **Kích thước** (chọn nhiều), **Chất liệu** (chọn nhiều), và tùy chọn "Chỉ hiện sản phẩm còn hàng". | `[Confirmed]` |
| `FR-SRC-05` | Bộ đếm Facet động | Trả về danh sách các giá trị bộ lọc khả dụng (Màu, Size, Brand, khoảng giá min/max thực tế) tương ứng với tập kết quả hiện tại để người dùng biết tiêu chí nào còn sản phẩm. | `[Proposal]` |
| `FR-SRC-06` | Sắp xếp kết quả | Hỗ trợ 5 chế độ sắp xếp: (1) Phù hợp nhất (mặc định khi có từ khóa tìm kiếm), (2) Mới nhất (`newest`, mặc định khi duyệt Category), (3) Bán chạy nhất (`best_selling`), (4) Giá tăng dần (`price_asc`), (5) Giá giảm dần (`price_desc`). | `[Confirmed]` |
| `FR-SRC-07` | Phân trang ổn định | Trả về kết quả phân trang (`page`, `limit`, `total_items`, `total_pages`) với khóa phụ cố định (`id DESC`) để đảm bảo không bị trùng lặp hay nhảy mất Product giữa các trang. | `[Confirmed]` |
| `FR-SRC-08` | Đồng bộ bộ lọc trên URL | Toàn bộ từ khóa, bộ lọc, chế độ sắp xếp và số trang được phản ánh trên URL Query Parameters để khách có thể chia sẻ link hoặc nhấn Back trình duyệt mà không mất trạng thái lọc. | `[Assumption]` |
| `FR-SRC-09` | Tìm kiếm quản trị (Admin Search) | Ở trang Admin, cho phép tìm kiếm và lọc bổ sung theo trạng thái Product (`DRAFT`/`ACTIVE`/`HIDDEN`/`ARCHIVED`), theo mã **SKU** chính xác và trạng thái hết hàng/sắp hết hàng. | `[Confirmed]` |

### 4.3 Use Case Specifications chi tiết (Module 4)

#### `UC-SRC-01`: Tìm kiếm theo từ khóa & Gợi ý nhanh (Autocomplete)
- **Actor**: `CUSTOMER`, Khách vãng lai (Guest)
- **Preconditions**: Hệ thống đã đồng bộ chỉ mục tìm kiếm cho các Product `ACTIVE`.
- **Trigger**: Người dùng nhập từ khóa vào thanh tìm kiếm trên Storefront.
- **Main Flow**:
  1. Người dùng nhập tối thiểu 2 ký tự (ví dụ: `"ao so mi"` hoặc `"ATB01"`). Frontend debounce 300ms rồi gọi API gợi ý nhanh.
  2. Backend chuẩn hóa từ khóa (trim, lowercase, bỏ dấu bằng `unaccent`, loại bỏ ký tự đặc biệt gây lỗi cú pháp tsquery).
  3. Hệ thống truy vấn các Product `ACTIVE` (thuộc Category `is_active = true`), xếp hạng ưu tiên:
     - Mức 1: Khớp chính xác `style_code` hoặc mã `sku`.
     - Mức 2: Khớp Full-Text Search trên `name` (`ts_rank`).
     - Mức 3: Khớp mờ `pg_trgm` (`similarity >= 0.25`) trên `search_text`.
  4. Trả về tối đa 6 Product + 3 Category cho dropdown gợi ý.
  5. Khi người dùng nhấn Enter (hoặc nút Tìm kiếm), chuyển sang trang kết quả `/search?q=...` hiển thị đầy đủ kết quả phân trang kèm thanh bộ lọc đa tiêu chí.
- **Alternative Flows**:
  - **A1 (Không tìm thấy kết quả)**: Hiển thị thông báo "Không tìm thấy sản phẩm phù hợp với từ khóa '...'", nút "Xóa bộ lọc" và gợi ý 8 sản phẩm bán chạy nhất hiện tại.
- **Exception Flows**:
  - **E1 (Từ khóa chỉ chứa ký tự đặc biệt hoặc khoảng trắng)**: Bỏ qua tìm kiếm rỗng, hiển thị thông báo yêu cầu nhập từ khóa hợp lệ hoặc chuyển về danh sách sản phẩm mới nhất.
- **Postconditions**: Người dùng nhận được danh sách Product liên quan nhanh và chính xác.

#### `UC-SRC-02`: Lọc kết hợp đa tiêu chí, Sắp xếp và Phân trang
- **Actor**: `CUSTOMER`, Khách vãng lai (Guest)
- **Preconditions**: Người dùng đang ở trang Danh mục (PLP) hoặc trang Kết quả tìm kiếm.
- **Trigger**: Người dùng tích chọn các tiêu chí lọc (ví dụ: Category = "Áo", Màu = `Đen` HOẶC `Trắng`, Size = `M`, Giá = `200.000đ – 500.000đ`) và chọn sắp xếp `Giá tăng dần`.
- **Main Flow**:
  1. Frontend cập nhật URL query params (ví dụ: `?category=ao&color=den,trang&size=m&min_price=200000&max_price=500000&sort=price_asc&page=1`) và gửi request tới Backend.
  2. Backend validate các tham số lọc (`min_price <= max_price`, `limit <= 60`, giá trị `sort` hợp lệ).
  3. Backend thực thi truy vấn kết hợp theo quy tắc `BR-SRC-04` và `BR-SRC-05`:
     - Tìm các Product `ACTIVE` thuộc nhánh Category `"ao"` có ít nhất 1 **Variant** `is_active = true` thỏa mãn ĐỒNG THỜI: màu thuộc `{Đen, Trắng}` VÀ size là `M` VÀ `effective_price` nằm trong `[200.000, 500.000]`.
  4. Áp dụng sắp xếp theo `sort` đã chọn kèm tie-breaker ổn định (`BR-SRC-08`).
  5. Trả về danh sách Product cho trang hiện tại (mỗi card gồm: ảnh chính — ưu tiên ảnh theo màu đang lọc nếu khách lọc đúng 1 màu, tên, khoảng giá, danh sách chấm màu khả dụng, nhãn giảm giá/hết hàng) cùng metadata phân trang.
- **Alternative Flows**:
  - **A1 (Đổi bộ lọc khi đang ở trang 3)**: Hệ thống tự động reset `page = 1` để tránh hiển thị trang trống.
- **Exception Flows**:
  - **E1 (`min_price > max_price`)**: Trả lỗi `400 Bad Request` trên API; Frontend chủ động chặn nhập hoặc tự hoán đổi min/max trước khi gọi.
- **Postconditions**: Danh sách Product khớp chính xác mọi điều kiện lọc và phân trang ổn định.

### 4.4 Business Rules (Module 4)

| Mã BR | Quy tắc nghiệp vụ | Nhãn |
| :--- | :--- | :---: |
| `BR-SRC-01` | **Phạm vi hiển thị Storefront**: Tìm kiếm và lọc trên Storefront CHỈ được phép trả về các Product có `status = ACTIVE`, thuộc nhánh Category có toàn bộ chuỗi cha–con `is_active = true`, và có ít nhất 1 Variant `is_active = true`. | `[Confirmed]` |
| `BR-SRC-02` | **Tìm kiếm không phân biệt dấu và chữ hoa/thường**: Truy vấn `"ao thun den"` và `"Áo Thun Đen"` phải trả về cùng một tập kết quả và thứ tự xếp hạng tương đương. | `[Confirmed]` |
| `BR-SRC-03` | **Xếp hạng độ liên quan (Relevance Ranking)**: Khi tìm theo từ khóa, độ ưu tiên giảm dần: (1) Khớp chính xác `style_code` hoặc `sku` → (2) Khớp toàn bộ từ trong `name` → (3) Khớp trong `brand`/`material`/`category` → (4) Khớp mờ `pg_trgm`. | `[Confirmed]` |
| `BR-SRC-04` | **Logic kết hợp bộ lọc (AND giữa nhóm, OR trong nhóm)**: Chọn nhiều giá trị trong CÙNG một nhóm (ví dụ: Màu = Đen, Trắng) áp dụng logic **OR** (Đen HOẶC Trắng). Kết hợp NHIỀU nhóm khác nhau (Màu + Size + Giá + Brand) áp dụng logic **AND**. | `[Confirmed]` |
| `BR-SRC-05` | **Khớp đồng thời trên cùng một Variant (Cross-attribute Variant Match)**: Khi khách lọc ĐỒNG THỜI Màu = `Đen` VÀ Size = `M`, Product chỉ được trả về nếu tồn tại ít nhất một **Variant** `is_active = true` có ĐỒNG THỜI cả `Màu = Đen` và `Size = M` (tránh lỗi hiển thị Product có Đen-S và Trắng-M nhưng không có Đen-M). Nếu khách bật "Chỉ hiện còn hàng", chính Variant khớp đó phải có `Available Quantity > 0`. | `[Confirmed]` |
| `BR-SRC-06` | **Lọc theo khoảng giá dựa trên giá hiệu lực**: Bộ lọc `min_price` – `max_price` kiểm tra trên `effective_price` (`COALESCE(variant.price_override, product.base_price)`) của các Variant `is_active = true`. | `[Confirmed]` |
| `BR-SRC-07` | **Định nghĩa "Bán chạy nhất" (`best_selling`)**: Tính theo tổng số lượng **SKU** đã bán thành công của Product đó trong **30 ngày gần nhất** (chỉ tính các **Order** không bị `CANCELLED` và không `RETURNED`, được tổng hợp định kỳ vào cột `sold_count_30d` trên bảng `products` bởi scheduled job qua Postgres-backed queue/scheduler để truy vấn nhanh; trên Render Free job có thể trễ). | `[Assumption]` |
| `BR-SRC-08` | **Phân trang ổn định (Deterministic Tie-breaker)**: Mọi chế độ sắp xếp bắt buộc gắn thêm khóa phụ `products.id DESC` ở cuối mệnh đề `ORDER BY` để tránh trùng lặp hoặc sót Product khi có nhiều Product cùng giá hoặc cùng `sold_count_30d`. | `[Confirmed]` |
| `BR-SRC-09` | **Đẩy sản phẩm hết hàng xuống cuối (mặc định)**: Ở chế độ sắp xếp mặc định (`newest` hoặc `relevance`), các Product có tổng `Available Quantity == 0` trên mọi SKU bị đẩy xuống sau các Product còn hàng (`in_stock_flag DESC`). Khi khách chủ động chọn `price_asc` hoặc `price_desc`, tôn trọng tuyệt đối thứ tự giá. | `[Assumption]` |
| `BR-SRC-10` | **Hiển thị ảnh theo màu đang lọc**: Nếu khách chỉ lọc đúng 1 màu sắc (ví dụ: `color=den`), card sản phẩm ưu tiên hiển thị ảnh đầu tiên gắn với màu `Đen` của Product đó (fallback về ảnh chính nếu màu đó không có ảnh riêng). | `[Proposal]` |

### 4.5 Validation Rules (Module 4)

| Tham số (Query Param) | Kiểu dữ liệu | Bắt buộc | Giới hạn / Định dạng | Xử lý khi vi phạm |
| :--- | :--- | :---: | :--- | :--- |
| `q` | String | Không | 1–100 ký tự (trim, loại bỏ ký tự điều khiển) | Cắt ngắn 100 ký tự; nếu rỗng thì bỏ qua tiêu chí keyword. |
| `category` | String (slug) | Không | Slug hợp lệ `[a-z0-9-]` | Nếu không tồn tại hoặc đang ẩn → trả danh sách rỗng `items: []`. |
| `brand` | String (CSV slugs) | Không | Tối đa 20 giá trị | Lỗi `400` nếu vượt quá 20 giá trị. |
| `color` / `size` / `material` | String (CSV slugs) | Không | Tối đa 20 giá trị mỗi nhóm | Lỗi `400` nếu vượt quá 20 giá trị. |
| `min_price` / `max_price` | Integer (VND) | Không | `>= 0`; nếu có cả hai thì `min_price <= max_price` | Lỗi `400`: "Khoảng giá không hợp lệ." |
| `in_stock_only` | Boolean | Không | `true` / `false` (mặc định `false`) | Mặc định `false` nếu sai kiểu. |
| `sort` | Enum | Không | `relevance`, `newest`, `best_selling`, `price_asc`, `price_desc` | Lỗi `400` hoặc fallback về `newest` (khi không có `q`) / `relevance` (khi có `q`). |
| `page` | Integer | Không | `>= 1` (mặc định `1`) | Lỗi `400` nếu `< 1`. |
| `limit` | Integer | Không | `1` đến `60` (mặc định `24`) | Giới hạn trần ở `60` để chống scrape/quá tải DB. |

### 4.6 Edge Cases & Cách xử lý (Module 4)

1. **Từ khóa chứa ký tự đặc biệt của PostgreSQL `tsquery` (`&`, `|`, `!`, `'`, `(`, `)`)**:
   - *Xử lý*: Sử dụng `websearch_to_tsquery` hoặc `plainto_tsquery` kết hợp parameterized query (tuyệt đối không nối chuỗi SQL thô), ngăn chặn cả lỗi cú pháp lẫn SQL Injection.
2. **Product có 2 Variant giá khác nhau (250.000đ và 320.000đ) khi sắp xếp `price_asc` vs `price_desc`**:
   - *Xử lý*: Lưu/tính `min_effective_price` và `max_effective_price` của các Variant `is_active = true`. Khi `price_asc` sắp xếp theo `min_effective_price ASC`; khi `price_desc` sắp xếp theo `min_effective_price DESC` (thống nhất giá hiển thị đại diện trên card để khách không thấy giá nhảy lộn xộn).
3. **Khách gõ từ khóa quá ngắn (1 ký tự) hoặc toàn dấu cách**:
   - *Xử lý*: API Autocomplete chỉ kích hoạt từ 2 ký tự trở lên. Trang Search chính nếu nhận `q` có 1 ký tự chỉ khớp theo tiền tố từ (prefix match), không chạy `pg_trgm` để tránh trả về toàn bộ catalog.
4. **Cập nhật giá/tồn kho khi khách đang chuyển trang**:
   - *Xử lý*: Nhờ khóa phụ `id DESC` và dữ liệu giá/tồn kho đọc gần thời gian thực, thứ tự phân trang ổn định; nếu một Product vừa bị chuyển sang `HIDDEN` đúng lúc khách qua trang 2, hệ thống tự động loại bỏ khỏi trang 2 mà không gây lỗi.

### 4.7 Acceptance Criteria (Module 4)

- **AC-SRC-01 (Tìm tiếng Việt không dấu & gõ sai nhẹ)**:
  - **Given** hệ thống có Product `ACTIVE` tên "Áo sơ mi Linen Trắng",
  - **When** khách tìm với từ khóa `"ao so mi trang"` hoặc `"ao somi trang"`,
  - **Then** Product "Áo sơ mi Linen Trắng" xuất hiện trong top kết quả trả về.
- **AC-SRC-02 (Tìm chính xác theo mã SKU)**:
  - **Given** Product "Áo thun Basic" có Variant với mã **SKU** `ATB01-DEN-M`,
  - **When** khách gõ `atb01-den-m` vào thanh tìm kiếm,
  - **Then** Product "Áo thun Basic" xuất hiện ở vị trí số 1.
- **AC-SRC-03 (Khớp đồng thời Màu + Size trên cùng một Variant)**:
  - **Given** Product A chỉ có 2 Variant là `Đen - S` (còn 5 cái) và `Trắng - M` (còn 5 cái), KHÔNG có Variant `Đen - M`,
  - **When** khách lọc đồng thời `color=den` VÀ `size=m`,
  - **Then** Product A KHÔNG xuất hiện trong kết quả lọc.
- **AC-SRC-04 (Phân trang ổn định không trùng lặp)**:
  - **Given** có 30 Product `ACTIVE` có cùng giá bán `299.000đ`,
  - **When** khách lọc với `sort=price_asc&limit=12` và duyệt lần lượt `page=1`, `page=2`, `page=3`,
  - **Then** tổng 3 trang trả về đúng 30 Product khác nhau, không có bất kỳ Product ID nào bị lặp lại hoặc bị thiếu.
