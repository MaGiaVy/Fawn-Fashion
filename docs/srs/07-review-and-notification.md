# SRS CHI TIẾT — MODULE 11 (REVIEW) & MODULE 13 (NOTIFICATION)

- **Phiên bản tài liệu:** 1.0 (Baseline V1.0 — Gói 2 Professional Fashion E-commerce)
- **Tài liệu tham chiếu bắt buộc:**
  - `docs/GLOSSARY.md` (Thuật ngữ domain chuẩn)
  - `docs/adr/0001-online-store-scope-and-phased-ai.md`
  - `docs/adr/0002-core-domain-policies.md`
  - `docs/adr/0003-tech-stack-architecture-and-paas-deployment.md`
- **Quy ước phân loại yêu cầu:**
  - `[Confirmed]` Yêu cầu đã được chốt trong ADR hoặc yêu cầu gốc.
  - `[Assumption]` Giả định nghiệp vụ/kỹ thuật hợp lý cho V1.0 cần giữ nhất quán khi triển khai.
  - `[Proposal]` Đề xuất bổ sung giúp vận hành an toàn và sẵn sàng mở rộng.

---

# PHẦN A: MODULE 11 — REVIEW (ĐÁNH GIÁ SẢN PHẨM)

## 1. Mục tiêu & Phạm vi Module 11

### 1.1. Mục tiêu
Xây dựng hệ thống đánh giá **Product** minh bạch, đáng tin cậy dành riêng cho **Verified Buyer**, cung cấp thông tin thực tế về hình ảnh, màu sắc và kích thước (**Variant**) giúp **Customer** mới tham khảo form dáng thời trang trước khi mua, đồng thời hỗ trợ kiểm duyệt nội dung vi phạm và chuẩn bị sẵn chân cắm dữ liệu nhẹ cho pipeline phân tích cảm xúc theo khía cạnh (ABSA) ở Phase 12.

### 1.2. Phạm vi In-scope (V1.0) vs Out-of-scope (Phase 12)

| Hạng mục | Trạng thái | Ghi chú |
|---|---|---|
| Đánh giá chỉ dành cho **Verified Buyer** (1 lần / **SKU** / **Order**, trong vòng 30 ngày sau giao) | `[Confirmed]` In-scope V1.0 | Theo ADR-002; ngăn chặn triệt để đánh giá ảo / seeding rác. |
| Đánh giá 1–5 sao, viết nhận xét văn bản, tải tối đa 5 hình ảnh đánh giá (Cloudinary qua `StorageProvider`) | `[Confirmed]` In-scope V1.0 | Có kiểm tra định dạng, dung lượng và chuẩn hóa ảnh. |
| Hiển thị snapshot thông tin **Variant** đã mua (Màu sắc, Kích thước) kèm huy hiệu "Đã mua hàng" | `[Confirmed]` In-scope V1.0 | Giúp người mua sau tham khảo form dáng, độ chuẩn size. |
| Cho phép **Customer** chỉnh sửa đánh giá tối đa **1 lần trong vòng 24 giờ** | `[Confirmed]` In-scope V1.0 | Lưu dấu thời gian chỉnh sửa (`edited_at`) và gắn nhãn "Đã chỉnh sửa". |
| Kiểm duyệt (Ẩn / Hiện lại đánh giá vi phạm) và Phản hồi chính thức của cửa hàng | `[Confirmed]` In-scope V1.0 | Thực hiện bởi `CS_STAFF`, `ADMIN`, `SUPER_ADMIN`. |
| Tính toán & đồng bộ nhất quán `avg_rating` và `review_count` trên **Product** | `[Confirmed]` In-scope V1.0 | Cập nhật nguyên tử mỗi khi thêm, sửa sao, ẩn, hiện lại hoặc xóa mềm review. |
| Lọc & sắp xếp đánh giá trên trang chi tiết **Product** (theo số sao, có hình ảnh, mới nhất) | `[Proposal]` In-scope V1.0 | Tăng trải nghiệm tham khảo của người mua thời trang. |
| Lưu sẵn metadata nhẹ `analysis_status` (`PENDING_AI`, `SKIPPED`, `ANALYZED`) | `[Confirmed]` In-scope V1.0 | Chân cắm cho Phase 12 (ABSA Review) theo ADR-001 mà không cần sửa bảng sau này. |
| Phân tích cảm xúc theo khía cạnh (**ABSA**: Chất liệu, Form dáng, Đường may, Giao hàng) & tóm tắt AI | `[Confirmed]` Out-of-scope V1.0 | Triển khai ở Phase 12 (`docs/ai_ml_spec.md`). |
| Upload video đánh giá & Thưởng điểm/Coupon tự động khi viết review | `[Confirmed]` Out-of-scope V1.0 | Giảm chi phí băng thông/lưu trữ và tránh lạm dụng spam ở V1.0. |

---

## 2. Actors & Ma trận phân quyền (Module 11)

| Chức năng / Hành động | `SUPER_ADMIN` | `ADMIN` | `WAREHOUSE_MANAGER` | `ORDER_STAFF` | `CS_STAFF` | `CUSTOMER` | `GUEST (Chưa đăng nhập)` |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Xem danh sách đánh giá công khai (`VISIBLE`) & điểm trung bình **Product** | Có | Có | Có | Có | Có | Có | Có |
| Gửi đánh giá mới (1–5 sao, nhận xét, tối đa 5 ảnh) | - | - | - | - | - | Có (**Verified Buyer** đủ điều kiện) | Không |
| Sửa đánh giá của bản thân (1 lần trong 24h) | - | - | - | - | - | Có (chỉ review của mình) | Không |
| Xem danh sách sản phẩm chờ đánh giá từ các **Order** đã giao | - | - | - | - | - | Có | Không |
| Trả lời công khai đánh giá (Shop Reply) | Có | Có | Không | Không | Có | Không | Không |
| Ẩn (`HIDDEN`) / Hiện lại (`VISIBLE`) đánh giá vi phạm | Có | Có | Không | Không | Có | Không | Không |
| Xóa mềm đánh giá (`DELETED`) trong trường hợp pháp lý/spam nghiêm trọng | Có | Có | Không | Không | Không | Không | Không |
| Xem danh sách toàn bộ đánh giá & lọc theo trạng thái kiểm duyệt trên Admin | Có | Có | Không | Không | Có | Không | Không |

---

## 3. Danh sách Functional Requirements (Module 11)

| Mã FR | Tên yêu cầu | Phân loại | Mô tả chi tiết |
|---|---|---|---|
| **FR-11-01** | Xác thực điều kiện **Verified Buyer** | `[Confirmed]` | Hệ thống chỉ cho phép **Customer** tạo đánh giá khi sở hữu một **Order** chứa đúng **SKU** đó với `order_status` là `DELIVERED` hoặc `COMPLETED`, thời điểm hiện tại nằm trong vòng **30 ngày** kể từ `order.delivered_at`, **Order** chưa bị hoàn trả toàn bộ **SKU** đó (`return_status != COMPLETED` cho dòng sản phẩm tương ứng), và chưa tồn tại bản ghi đánh giá nào cho cặp `(order_id, sku_id)`. |
| **FR-11-02** | Tạo đánh giá mới (Sao, Nhận xét, Tối đa 5 ảnh) | `[Confirmed]` | **Customer** chọn mức đánh giá từ `1` đến `5` sao, nhập nội dung nhận xét, và tùy chọn tải lên tối đa **5 hình ảnh** (upload qua Cloudinary signed/direct upload theo `StorageProvider`, có kiểm duyệt định dạng & dung lượng). Hệ thống tự động snapshot tên **Variant** (Màu sắc, Kích thước) từ dòng **Order** vào bản ghi đánh giá. |
| **FR-11-03** | Danh sách sản phẩm chờ đánh giá | `[Proposal]` | Trong trang tài khoản **Customer**, hiển thị tab "Chờ đánh giá" liệt kê các **SKU** thuộc các **Order** đã giao trong vòng 30 ngày chưa được đánh giá, kèm số ngày còn lại để khuyến khích đánh giá. |
| **FR-11-04** | Chỉnh sửa đánh giá (1 lần trong 24 giờ) | `[Confirmed]` | Cho phép **Customer** chỉnh sửa số sao, nội dung nhận xét và hình ảnh của đánh giá mình đã viết đúng **1 lần duy nhất** trong vòng **24 giờ** kể từ `created_at` (chỉ khi đánh giá chưa bị `HIDDEN`/`DELETED` bởi quản trị viên). Sau khi sửa, tăng `edit_count = 1`, ghi `edited_at = now` và hiển thị nhãn "Đã chỉnh sửa". |
| **FR-11-05** | Tính toán & đồng bộ nhất quán `avg_rating` và `review_count` | `[Confirmed]` | Mỗi **Product** lưu trường tổng hợp `avg_rating` (kiểu `DECIMAL(3,2)`, làm tròn 2 chữ số thập phân, ví dụ `4.65`) và `review_count` (số nguyên `INT`). Các giá trị này **chỉ tính trên các đánh giá có `status = VISIBLE`** và bắt buộc được tính lại nguyên tử (atomic trong DB Transaction) mỗi khi: thêm review mới, **Customer** sửa số sao, hoặc nhân viên ẩn/hiện lại/xóa mềm review. |
| **FR-11-06** | Hiển thị & Lọc đánh giá trên trang chi tiết **Product** | `[Confirmed]` | Trang chi tiết **Product** hiển thị: điểm trung bình (`avg_rating`), tổng số đánh giá (`review_count`), phân bổ số lượng theo từng mức 5★ → 1★, bộ lọc ("Tất cả", "5 sao"…"1 sao", "Có hình ảnh"), sắp xếp ("Mới nhất", "Sao cao đến thấp", "Sao thấp đến cao"), phân trang 10 đánh giá/trang. Mỗi đánh giá hiển thị: tên hiển thị (hoặc tên che một phần nếu khách chọn ẩn danh), huy hiệu **Verified Buyer**, thông tin **Variant** (Màu / Size), số sao, ngày tạo, nội dung, bộ ảnh (có lightbox phóng to) và phản hồi của cửa hàng (nếu có). |
| **FR-11-07** | Kiểm duyệt đánh giá (Ẩn / Hiện lại / Xóa mềm) | `[Confirmed]` | Cho phép `CS_STAFF`, `ADMIN`, `SUPER_ADMIN` chuyển trạng thái đánh giá vi phạm tiêu chuẩn cộng đồng (ngôn từ xúc phạm, hình ảnh phản cảm, quảng cáo spam, tiết lộ thông tin cá nhân) từ `VISIBLE` sang `HIDDEN` kèm lý do bắt buộc (`moderation_reason`), hoặc khôi phục lại `VISIBLE`. `ADMIN`/`SUPER_ADMIN` có thêm quyền xóa mềm (`DELETED`). Mọi thao tác đều ghi Audit Log và cập nhật lại `avg_rating` / `review_count`. |
| **FR-11-08** | Phản hồi chính thức từ cửa hàng (Shop Reply) | `[Proposal]` | Cho phép `CS_STAFF`, `ADMIN`, `SUPER_ADMIN` viết (và chỉnh sửa) 1 phản hồi chính thức bên dưới mỗi đánh giá công khai để cảm ơn hoặc giải đáp khiếu nại của **Customer**. |
| **FR-11-09** | Lưu metadata chuẩn bị cho AI ABSA (Phase 12) | `[Confirmed]` | Bảng `reviews` lưu sẵn cột `analysis_status` (mặc định `PENDING_AI` với review có nội dung chữ `>= 10` ký tự, hoặc `SKIPPED` nếu chỉ chấm sao không có chữ) và `analyzed_at` (nullable). V1.0 không chạy model AI nhưng đảm bảo dữ liệu review sạch, chuẩn cấu trúc để Phase 12 cắm pipeline ABSA mà không phải migrate lại cấu trúc bảng lõi. |

---

## 4. State Machine — Vòng đời `review_status`

```mermaid
stateDiagram-v2
    [*] --> VISIBLE : "Verified Buyer gửi đánh giá hợp lệ"

    VISIBLE --> VISIBLE : "Customer sửa đánh giá (edit_count = 0 & trong 24h)"
    VISIBLE --> HIDDEN : "CS_STAFF / ADMIN ẩn đánh giá vi phạm (có lý do)"
    VISIBLE --> DELETED : "ADMIN / SUPER_ADMIN xóa mềm (vi phạm nghiêm trọng)"

    HIDDEN --> VISIBLE : "CS_STAFF / ADMIN khôi phục hiển thị"
    HIDDEN --> DELETED : "ADMIN / SUPER_ADMIN xóa mềm"

    DELETED --> [*]
```

---

## 5. Use Case Specifications (Module 11)

### UC-11-01: Verified Buyer gửi đánh giá sản phẩm kèm hình ảnh
- **ID:** `UC-11-01`
- **Actor:** `CUSTOMER` (**Verified Buyer**)
- **Preconditions:**
  - **Customer** đã đăng nhập.
  - Sở hữu **Order** ở trạng thái `DELIVERED` hoặc `COMPLETED` chứa **SKU** mục tiêu.
  - `now <= order.delivered_at + 30 ngày`.
  - Chưa có đánh giá nào tồn tại cho cặp `(order_id, sku_id)`.
- **Trigger:** **Customer** bấm nút "Viết đánh giá" trên chi tiết **Order** hoặc tab "Chờ đánh giá".
- **Main Flow:**
  1. Hệ thống hiển thị form đánh giá với thông tin cố định (read-only) của **Product** và **Variant** đã mua (Ảnh đại diện, Tên **Product**, Màu sắc, Kích thước).
  2. **Customer** chọn số sao (1–5), nhập nội dung nhận xét (tùy chọn hoặc bắt buộc theo cấu hình — V1.0 cho phép tối thiểu 0 ký tự nếu chỉ chấm sao, hoặc 10–1000 ký tự nếu có viết chữ), và tải lên tối đa 5 ảnh.
  3. Với mỗi ảnh, Frontend kiểm tra định dạng (`JPG`, `PNG`, `WEBP`) và dung lượng (`<= 5MB`), sau đó tải lên Cloudinary qua signed/direct upload params do Backend cấp (`StorageProvider`).
  4. **Customer** bấm "Gửi đánh giá".
  5. Backend kiểm tra toàn bộ điều kiện `FR-11-01` (quyền sở hữu **Order**, trạng thái `DELIVERED`/`COMPLETED`, còn trong 30 ngày, chưa đánh giá trùng, **SKU** chưa bị trả hoàn toàn).
  6. Backend làm sạch chuỗi đầu vào (chống XSS/HTML injection), xác nhận danh sách URL ảnh thuộc bucket hợp lệ của hệ thống.
  7. Mở DB Transaction:
     - Chèn bản ghi `reviews` (`status = VISIBLE`, `edit_count = 0`, `variant_snapshot`, `analysis_status = PENDING_AI` nếu `length(comment) >= 10` ngược lại `SKIPPED`).
     - Chèn danh sách ảnh vào `review_images` (theo `sort_order`).
     - Tính lại nguyên tử `products.avg_rating` và `products.review_count` (và bảng phân bổ sao nếu lưu cache) cho **Product** tương ứng.
  8. Commit Transaction và trả về bản ghi đánh giá vừa tạo.
- **Alternative Flows:**
  - **AF-1 (Customer chọn đánh giá ẩn tên hiển thị):** Hệ thống lưu cờ `is_anonymous = true`; khi hiển thị công khai trên trang **Product**, tên **Customer** được che dạng `N***n V*** A` thay vì hiển thị đầy đủ.
- **Exception Flows:**
  - **EF-1 (Đánh giá trùng lặp do bấm đúp hoặc mở 2 tab):** Ràng buộc `UNIQUE(order_id, sku_id)` ở PostgreSQL chặn bản ghi thứ hai; hệ thống trả HTTP 409 với thông báo "Bạn đã đánh giá sản phẩm này cho đơn hàng này rồi."
  - **EF-2 (Quá hạn 30 ngày kể từ ngày giao):** Hệ thống trả HTTP 400 "Thời hạn gửi đánh giá (30 ngày sau khi giao hàng) đã kết thúc."
  - **EF-3 (Upload ảnh quá 5MB hoặc sai định dạng, ví dụ `.exe`, `.gif`):** Từ chối ngay tại bước cấp presigned URL / validation với thông báo lỗi rõ ràng.
- **Postconditions:** Đánh giá hiển thị ngay trên trang chi tiết **Product**; `avg_rating` và `review_count` được cập nhật chính xác.

### UC-11-02: Customer chỉnh sửa đánh giá trong vòng 24 giờ
- **ID:** `UC-11-02`
- **Actor:** `CUSTOMER`
- **Preconditions:**
  - Bản ghi đánh giá thuộc về **Customer** hiện tại.
  - `status == VISIBLE`.
  - `edit_count == 0` và `now <= review.created_at + 24 giờ`.
- **Trigger:** **Customer** bấm "Chỉnh sửa đánh giá" trên đánh giá đã gửi.
- **Main Flow:**
  1. Hệ thống hiển thị form điền sẵn số sao, nội dung và ảnh hiện tại cùng thông báo: "Bạn chỉ được chỉnh sửa đánh giá này 1 lần duy nhất trong vòng 24 giờ."
  2. **Customer** thay đổi số sao, nội dung hoặc thêm/bớt ảnh (tổng ảnh sau chỉnh sửa `<= 5`) và bấm "Lưu thay đổi".
  3. Backend kiểm tra lại điều kiện `edit_count == 0`, `status == VISIBLE`, và trong hạn 24 giờ.
  4. Mở DB Transaction:
     - Cập nhật `rating`, `comment`, `review_images`, `edit_count = 1`, `edited_at = now`.
     - Reset `analysis_status = PENDING_AI` (nếu có nội dung chữ mới `>= 10` ký tự).
     - Nếu `rating` thay đổi, tính lại nguyên tử `products.avg_rating`.
  5. Nếu có ảnh bị gỡ, xóa bất đồng bộ qua `StorageProvider` (Postgres-backed job best-effort; có thể cleanup thủ công ở V1.0).
- **Exception Flows:**
  - **EF-1 (Đã quá 24 giờ hoặc `edit_count >= 1`):** Hệ thống từ chối sửa và trả HTTP 403 "Đánh giá này đã hết quyền chỉnh sửa."
  - **EF-2 (Đánh giá đã bị CSKH ẩn trước khi khách kịp lưu):** Từ chối sửa với thông báo "Đánh giá đang bị ẩn do vi phạm chính sách nên không thể chỉnh sửa."
- **Postconditions:** Đánh giá được cập nhật, hiển thị nhãn "Đã chỉnh sửa", điểm trung bình **Product** nhất quán.

### UC-11-03: Kiểm duyệt (Ẩn / Hiện lại) & Phản hồi đánh giá
- **ID:** `UC-11-03`
- **Actor:** `CS_STAFF`, `ADMIN`, `SUPER_ADMIN`
- **Preconditions:** Người dùng đã đăng nhập Admin Dashboard với vai trò phù hợp.
- **Trigger:** Quản trị viên kiểm duyệt đánh giá mới hoặc xử lý báo cáo đánh giá vi phạm.
- **Main Flow (Ẩn đánh giá):**
  1. Nhân viên lọc danh sách đánh giá theo **Product**, số sao (ví dụ 1–2 sao), có ảnh, hoặc trạng thái (`VISIBLE`/`HIDDEN`).
  2. Nhân viên chọn đánh giá vi phạm, bấm "Ẩn đánh giá" và nhập `moderation_reason` (ví dụ: "Chứa ngôn từ thô tục / Hình ảnh không liên quan sản phẩm").
  3. Mở DB Transaction:
     - Cập nhật `reviews.status = HIDDEN`, `moderated_by`, `moderated_at = now`, `moderation_reason`.
     - Tính lại nguyên tử `products.avg_rating` và `products.review_count` (loại trừ đánh giá vừa ẩn).
     - Ghi Audit Log.
- **Alternative Flows:**
  - **AF-1 (Khôi phục đánh giá):** Chuyển `status` từ `HIDDEN` về `VISIBLE`, tính lại `products.avg_rating` và `products.review_count` (tính gộp lại đánh giá này).
  - **AF-2 (Phản hồi đánh giá — Shop Reply):** Nhân viên nhập nội dung phản hồi (`reply_content`, 5–1000 ký tự) và bấm "Gửi phản hồi". Hệ thống lưu `shop_reply`, `replied_by`, `replied_at` và đẩy thông báo In-app cho **Customer** biết cửa hàng đã phản hồi đánh giá của họ.
- **Postconditions:** Đánh giá vi phạm không còn hiển thị với người mua và không làm sai lệch điểm trung bình của **Product**.

---

## 6. Business Rules (Module 11)

| Mã BR | Quy tắc nghiệp vụ | Phân loại |
|---|---|---|
| **BR-11-01** | **Nguyên tắc Verified Buyer tuyệt đối:** Chỉ **Customer** sở hữu **Order** ở trạng thái `DELIVERED` hoặc `COMPLETED` chứa **SKU** tương ứng mới được đánh giá. Khách chưa đăng nhập hoặc đã đặt đơn nhưng hủy/chưa giao tuyệt đối không được gửi đánh giá. | `[Confirmed]` |
| **BR-11-02** | **Định mức 1 đánh giá / SKU / Order:** Cặp `(order_id, sku_id)` phải có ràng buộc `UNIQUE` trong bảng `reviews`. Nếu **Customer** mua cùng **SKU** đó trong 2 **Order** khác nhau ở 2 thời điểm khác nhau thì được đánh giá 1 lần cho mỗi **Order**. Nếu trong cùng 1 **Order** khách mua số lượng `qty = 3` của cùng 1 **SKU** thì vẫn chỉ đánh giá 1 lần. | `[Confirmed]` |
| **BR-11-03** | **Cửa sổ thời gian đánh giá 30 ngày:** Quyền tạo đánh giá mở ngay khi `order_status` chuyển sang `DELIVERED` và tự động đóng sau đúng **30 ngày** (720 giờ) kể từ `order.delivered_at`. | `[Confirmed]` |
| **BR-11-04** | **Tương tác với Return Request:** Nếu **SKU** trong **Order** đã được duyệt trả hàng hoàn tiền toàn bộ (`return_status = COMPLETED` cho dòng đó) trước khi khách đánh giá thì đóng quyền đánh giá cho dòng đó (tránh đánh giá ác ý trên sản phẩm đã trả lại tiền). Nếu khách đã đánh giá trước khi trả hàng thì giữ nguyên đánh giá (hoặc để `CS_STAFF` kiểm duyệt theo thực tế). | `[Assumption]` |
| **BR-11-05** | **Quy tắc chỉnh sửa 1 lần trong 24 giờ:** **Customer** chỉ được chỉnh sửa đánh giá tối đa **1 lần** (`edit_count <= 1`) trong vòng **24 giờ** kể từ lúc tạo. Không cho phép **Customer** tự xóa đánh giá sau khi đã đăng để bảo vệ tính minh bạch và chống thao túng điểm số. | `[Confirmed]` |
| **BR-11-06** | **Nhất quán điểm trung bình (`avg_rating`, `review_count`):** `avg_rating` và `review_count` trên **Product** chỉ tính từ các bản ghi có `status = VISIBLE`. Khi không còn đánh giá `VISIBLE` nào (`review_count = 0`), `avg_rating` phải trả về `0.00`. Bắt buộc tính lại trong cùng DB Transaction (hoặc khóa bản ghi `products`) để tránh sai lệch khi nhiều người đánh giá đồng thời. | `[Confirmed]` |
| **BR-11-07** | **Giới hạn hình ảnh đánh giá:** Tối đa **5 ảnh/đánh giá**; chỉ chấp nhận `image/jpeg`, `image/png`, `image/webp`; dung lượng tối đa **5MB/ảnh**. File được kiểm tra MIME type thực tế (magic bytes) chứ không chỉ dựa vào đuôi file. | `[Confirmed]` |
| **BR-11-08** | **Bất biến thông tin Variant hiển thị:** Thông tin **Variant** (Màu sắc, Kích thước) hiển thị trên đánh giá phải đọc từ snapshot của **Order** tại thời điểm mua, không bị mất hoặc sai lệch kể cả khi quản trị viên sau này đổi tên hoặc ẩn **Variant** đó trong Catalog. | `[Confirmed]` |
| **BR-11-09** | **Chân cắm ABSA (Phase 12):** Mọi đánh giá mới có nội dung văn bản `>= 10` ký tự đều gắn `analysis_status = PENDING_AI`; đánh giá chỉ có sao (không có văn bản) gắn `SKIPPED`. Khi chỉnh sửa nội dung văn bản, reset `analysis_status = PENDING_AI`. | `[Confirmed]` |

---

## 7. Validation Rules (Module 11)

| Trường dữ liệu | Kiểu | Bắt buộc | Giới hạn / Định dạng | Thông báo lỗi chuẩn |
|---|---|:---:|---|---|
| `rating` | Integer | Có | Số nguyên từ `1` đến `5` | "Vui lòng chọn mức đánh giá từ 1 đến 5 sao." |
| `comment` | String | Không | Nếu có nhập: tối thiểu `5` ký tự, tối đa `1.000` ký tự; tự động loại bỏ thẻ HTML/script | "Nội dung nhận xét phải từ 5 đến 1.000 ký tự." |
| `images` | Array of URL | Không | Tối đa `5` ảnh; định dạng `JPG`, `PNG`, `WEBP`; mỗi ảnh `<= 5MB` | "Chỉ được tải lên tối đa 5 hình ảnh (JPG, PNG, WEBP), dung lượng tối đa 5MB mỗi ảnh." |
| `is_anonymous` | Boolean | Không | Mặc định `false` | - |
| `moderation_reason` | String | Có (khi Ẩn/Xóa) | `10`–`500` ký tự | "Vui lòng nhập lý do ẩn/xóa đánh giá từ 10 đến 500 ký tự." |
| `shop_reply` | String | Có (khi Trả lời) | `5`–`1.000` ký tự | "Nội dung phản hồi cửa hàng phải từ 5 đến 1.000 ký tự." |

---

## 8. Edge Cases & Cách xử lý (Module 11)

| Mã EC | Tình huống Edge Case | Cách xử lý chuẩn |
|---|---|---|
| **EC-11-01** | **Hai Verified Buyer gửi đánh giá cho cùng 1 Product trong cùng 1 thời điểm (Race Condition tính `avg_rating`)** | Trong DB Transaction cập nhật `products.avg_rating` và `review_count`, thực hiện tính toán trực tiếp từ câu lệnh tổng hợp SQL (`AVG(rating)`, `COUNT(*)`) trên tập `reviews WHERE product_id = ? AND status = 'VISIBLE'` kết hợp khóa hàng `products` ngắn, đảm bảo không bao giờ bị lệch cộng dồn (lost update). |
| **EC-11-02** | **Customer upload 5 ảnh review lên Cloudinary nhưng đóng trình duyệt trước khi bấm gửi (Orphan Images)** | Upload vào thư mục tạm (`reviews/tmp/...`) hoặc đánh dấu metadata `TEMP`; khi bấm "Gửi đánh giá" mới chuyển `ATTACHED`. Scheduled cleanup job best-effort (hoặc admin/manual cleanup) xóa file `TEMP` quá hạn qua `StorageProvider`. |
| **EC-11-03** | **Customer mua 2 Variant khác nhau của cùng 1 Product (Áo Đen-M và Áo Trắng-L) trong cùng 1 Order** | Vì khóa duy nhất là `(order_id, sku_id)`, **Customer** được phép đánh giá riêng cho từng **SKU** (1 đánh giá cho Đen-M và 1 đánh giá cho Trắng-L) để phản ánh đúng màu sắc và form size của từng **Variant**. |
| **EC-11-04** | **Admin ẩn đánh giá cuối cùng của 1 Product (từ 1 review xuống 0 review)** | Hệ thống xử lý trường hợp `COUNT(*) = 0` → cập nhật `review_count = 0` và `avg_rating = 0.00` (tránh lỗi chia cho 0 / `NULL`). |
| **EC-11-05** | **Customer nhập mã độc XSS (`<script>...`) hoặc spam link độc hại trong nội dung đánh giá** | Backend thực hiện sanitize/strip toàn bộ thẻ HTML trước khi lưu và Frontend render dưới dạng plain text (React escape mặc định); chặn các URL ngoài tên miền cho phép nếu phát hiện spam link. |
| **EC-11-06** | **Product bị ngừng kinh doanh hoặc Variant bị ẩn khỏi Catalog nhưng vẫn có đánh giá cũ** | Đánh giá vẫn được lưu toàn vẹn trong lịch sử của **Customer** và hệ thống Admin; không xóa cứng đánh giá khi **Product** chuyển sang `INACTIVE`. |

---

## 9. Acceptance Criteria — Given / When / Then (Module 11)

- **AC-11-01 (Chặn người chưa mua / đơn chưa giao gửi đánh giá):**
  - **Given** một **Customer** có **Order** chứa **SKU** X nhưng đang ở `shipment_status` chưa `DELIVERED`/`order_status` chưa `DELIVERED` (ví dụ đang `PACKING`/`IN_TRANSIT`).
  - **When** **Customer** gửi yêu cầu tạo đánh giá cho **SKU** X.
  - **Then** hệ thống từ chối với mã lỗi HTTP 403 và thông báo chỉ cho phép đánh giá sau khi đơn hàng đã giao thành công.
- **AC-11-02 (Gửi đánh giá thành công & Cập nhật `avg_rating`):**
  - **Given** **Product** P hiện có `review_count = 1`, `avg_rating = 4.00`, và một **Verified Buyer** có **Order** `DELIVERED` cách đây 5 ngày chứa **SKU** của P.
  - **When** **Verified Buyer** gửi đánh giá 5 sao kèm 3 ảnh JPG hợp lệ.
  - **Then** hệ thống lưu đánh giá với `status = VISIBLE`, `analysis_status = PENDING_AI` (nếu có chữ >= 10 ký tự), hiển thị snapshot Màu/Size đã mua, và cập nhật `Product` P thành `review_count = 2`, `avg_rating = 4.50`.
- **AC-11-03 (Chỉnh sửa 1 lần trong 24 giờ):**
  - **Given** **Customer** vừa tạo đánh giá cách đây 2 giờ (`edit_count = 0`).
  - **When** **Customer** chỉnh sửa từ 4 sao thành 5 sao lần 1, sau đó cố gắng sửa tiếp lần 2.
  - **Then** lần 1 thành công (`edit_count = 1`, `edited_at` được ghi, `avg_rating` cập nhật lại); lần 2 bị từ chối với HTTP 403.
- **AC-11-04 (Ẩn đánh giá vi phạm & Đồng bộ điểm trung bình):**
  - **Given** **Product** P có 2 đánh giá `VISIBLE` (1 đánh giá 5 sao và 1 đánh giá 1 sao → `avg_rating = 3.00`).
  - **When** `CS_STAFF` ẩn đánh giá 1 sao kèm lý do vi phạm tiêu chuẩn cộng đồng.
  - **Then** đánh giá 1 sao chuyển sang `HIDDEN`, biến mất khỏi trang sản phẩm công khai, và `Product` P cập nhật ngay thành `review_count = 1`, `avg_rating = 5.00`.

---
---

# PHẦN B: MODULE 13 — NOTIFICATION (THÔNG BÁO)

## 1. Mục tiêu & Phạm vi Module 13

### 1.1. Mục tiêu
Xây dựng hệ thống thông báo tin cậy, tách rời khỏi các luồng nghiệp vụ lõi (**Order**, **Payment**, **Shipping**, **Inventory**, **Auth**) bằng **Postgres-backed queue** (`enqueue()` abstraction, worker cùng NestJS process). V1.0 đảm bảo **In-app Notification** và email giao dịch quan trọng qua Brevo; job best-effort trên Render Free (có thể trễ khi app sleep).

### 1.2. Phạm vi In-scope (V1.0) vs Out-of-scope (Phase sau)

| Hạng mục | Trạng thái | Ghi chú |
|---|---|---|
| Kênh **Email** giao dịch bất đồng bộ qua **Postgres-backed queue** (`enqueue()`) | `[Confirmed]` In-scope V1.0 | Sử dụng Brevo (SMTP/API). Best-effort khi app awake; có retry/DLQ logic trong DB. |
| Kênh **In-app Notification** (Trung tâm thông báo trên Web & Admin Dashboard) | `[Confirmed]` In-scope V1.0 | Xem danh sách, đếm chưa đọc (`unread_count`), đánh dấu đã đọc 1 / tất cả, click điều hướng tới chi tiết đối tượng. |
| Cơ chế **Retry Exponential Backoff** & **Dead Letter Queue (DLQ)** | `[Confirmed]` In-scope V1.0 | Xử lý tự động khi nhà cung cấp Email lỗi/rate-limit và cho phép `SUPER_ADMIN` xem/retry job lỗi. |
| Quản lý mẫu thông báo (Templates) chuẩn hóa theo từng sự kiện nghiệp vụ | `[Confirmed]` In-scope V1.0 | Hỗ trợ tiếng Việt chuẩn, bố cục nhất quán cho mọi email giao dịch. |
| Kênh **SMS** trả phí | `[Confirmed]` Out-of-scope V1.0 | Loại khỏi V1.0 để tối ưu ngân sách SME ($30–$100/tháng theo ADR-001 & ADR-003). |
| **Web Push / Mobile Push Notification** (FCM/APNs) | `[Confirmed]` Out-of-scope V1.0 | Đẩy sang phiên bản sau khi mở rộng trải nghiệm mobile/PWA. |
| **Email Marketing Campaign hàng loạt** (Newsletter / Broadcast khuyến mãi tới 50.000 user) | `[Confirmed]` Out-of-scope V1.0 | V1.0 tập trung 100% vào Transactional & Operational Notifications; chiến dịch marketing hàng loạt nên dùng dịch vụ chuyên biệt ở phase sau. |

---

## 2. Phân tích Kiến trúc: Đồng bộ vs Bất đồng bộ & Cơ chế Chịu lỗi

### 2.1. Phân định tác vụ Đồng bộ (Synchronous) vs Bất đồng bộ (Asynchronous)

| Tiêu chí / Tác vụ | Chế độ xử lý | Lý do kỹ thuật & nghiệp vụ |
|---|---|---|
| **Ghi bản ghi `in_app_notifications` vào DB** | Đồng bộ nhẹ trong transaction hoặc `enqueue()` job nhẹ | In-app là kênh bắt buộc cho event quan trọng; không phụ thuộc provider ngoài. Độ trễ nhỏ chấp nhận được. |
| **Gửi Email giao dịch** (Xác thực, Quên mật khẩu, Tạo đơn, Thanh toán thành công/thất bại, Giao hàng thành công/thất bại, Hoàn tiền, Return updates; các mốc vận chuyển trung gian chỉ in-app) | **Bất đồng bộ qua Postgres-backed queue** `[Confirmed]` | Tách khỏi request/webhook để tránh timeout. Trên Render Free job có thể trễ khi sleep, nhưng event được lưu DB và xử lý khi app awake/reconcile/manual trigger. V1.0 không gửi email cho "order confirmed" và không gửi email digest low-stock. |
| **Đọc danh sách thông báo, đếm chưa đọc (`unread_count`), đánh dấu đã đọc** | **Đồng bộ (HTTP API + polling)** | Đọc/ghi trực tiếp PostgreSQL (index `(recipient_id, is_read, created_at)`). V1.0 dùng polling ngắn khi tab mở (không WebSocket/SSE bắt buộc). |

### 2.2. Cơ chế Retry Exponential Backoff & Dead Letter Queue (DLQ) `[Confirmed]`
1. **Phân loại mức ưu tiên hàng đợi (Priority):**
   - `HIGH`: Email xác thực tài khoản, quên mật khẩu/reset, thanh toán thành công.
   - `NORMAL`: Đặt hàng thành công (`order.created` cho cả COD/ZaloPay), trạng thái giao hàng, hủy đơn, hoàn tiền, return updates.
   - `LOW`: thông báo phản hồi review. (Low-stock V1.0 chỉ In-app, không email.)
2. **Chiến lược Retry (Exponential Backoff):** Khi Worker gọi SMTP/Email Provider thất bại (lỗi mạng, timeout, HTTP 429/5xx):
   - Thử lại tối đa **5 lần** với khoảng trễ tăng theo hàm mũ: **Lần 1 sau 10s → Lần 2 sau 30s → Lần 3 sau 2 phút → Lần 4 sau 10 phút → Lần 5 sau 30 phút**.
   - Ngoại lệ **Không retry (Permanent Failure):** Nếu provider trả lỗi địa chỉ email không tồn tại (`Hard Bounce` / 4xx định dạng sai), dừng retry ngay và đánh dấu `FAILED_PERMANENT`.
3. **Dead Letter Queue (DLQ):** Sau khi hết 5 lần retry vẫn thất bại, Job được chuyển sang trạng thái `DEAD_LETTER` (lưu bản ghi lỗi trong bảng `notification_delivery_logs` kèm `error_message` và `payload`), kích hoạt cảnh báo kỹ thuật cho `SUPER_ADMIN` và cho phép quản trị viên bấm "Gửi lại (Retry)" thủ công sau khi khắc phục sự cố Email Provider.

---

## 3. Actors & Ma trận phân quyền (Module 13)

| Chức năng / Hành động | `SUPER_ADMIN` | `ADMIN` | `WAREHOUSE_MANAGER` | `ORDER_STAFF` | `CS_STAFF` | `CUSTOMER` | `SYSTEM (Worker)` |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Xem danh sách In-app Notification của bản thân | Có | Có | Có | Có | Có | Có | - |
| Xem số lượng thông báo chưa đọc (`unread_count`) | Có | Có | Có | Có | Có | Có | - |
| Đánh dấu đã đọc 1 thông báo / Đánh dấu tất cả đã đọc | Có | Có | Có | Có | Có | Có | - |
| Nhận Email giao dịch tự động theo sự kiện | Có | Có | Có (Cảnh báo kho) | - | - | Có | - |
| Tiêu thụ event từ Postgres-backed queue, render template & gửi Email/In-app | - | - | - | - | - | - | Có |
| Xem lịch sử gửi thông báo (`notification_delivery_logs`) & danh sách DLQ | Có | Có (chỉ xem) | Không | Không | Chỉ xem log gửi cho khách | Không | - |
| Bấm "Gửi lại (Retry)" cho Job nằm trong Dead Letter Queue | Có | Có | Không | Không | Không | Không | - |
| Cấu hình ngưỡng cảnh báo tồn kho thấp & thông số SMTP/Email Provider | Có | Có (ngưỡng kho) | Không | Không | Không | Không | - |

---

## 4. Danh mục Sự kiện Kích hoạt Thông báo (Notification Event Catalog) `[Confirmed]`

| Mã sự kiện | Tên sự kiện nghiệp vụ | Đối tượng nhận | Kênh Email | Kênh In-app | Mức ưu tiên | Dữ liệu chính hiển thị |
|---|---|---|:---:|:---:|:---:|---|
| `auth.email_verification` | Đăng ký / Xác thực Email | `CUSTOMER` | **Có** | Không | `HIGH` | Tên khách, Link/OTP xác thực, thời hạn hiệu lực |
| `auth.password_reset` | Yêu cầu Quên mật khẩu | `CUSTOMER` / Nhân viên | **Có** | Không | `HIGH` | Link đặt lại mật khẩu (hạn 15 phút), cảnh báo bảo mật |
| `order.created` | Đặt hàng thành công (COD & ZaloPay) | `CUSTOMER` | **Có** | **Có** | `NORMAL` | Mã **Order**, danh sách **SKU** (Màu/Size/SL), tổng tiền, phương thức thanh toán, địa chỉ giao |
| `payment.succeeded` | Thanh toán online thành công | `CUSTOMER` | **Có** | **Có** | `HIGH` | Mã **Order**, số tiền đã thanh toán, mã giao dịch ZaloPay, thời gian thanh toán |
| `payment.failed` | Thanh toán thất bại / Hết hạn 15 phút | `CUSTOMER` | **Có** | **Có** | `NORMAL` | Mã **Order**, lý do (thất bại hoặc hết hạn giữ kho 15 phút), hướng dẫn thử lại hoặc đặt lại |
| `shipment.picked_up` | Đơn hàng đã bàn giao vận chuyển (`PICKED_UP`) | `CUSTOMER` | Không | **Có** | `NORMAL` | Mã **Order**, mã vận đơn GHN (`tracking_code`), ngày giao dự kiến, link theo dõi |
| `shipment.out_for_delivery` | Đơn hàng đang giao hôm nay (`OUT_FOR_DELIVERY`) | `CUSTOMER` | Không | **Có** | `NORMAL` | Mã **Order**, mã vận đơn, nhắc chú ý điện thoại nhận hàng & chuẩn bị tiền COD (nếu có) |
| `shipment.delivered` | Đơn hàng đã giao thành công (`DELIVERED`) | `CUSTOMER` | **Có** | **Có** | `NORMAL` | Mã **Order**, thời gian giao, nhắc quyền **Return Request** trong 7 ngày & mời đánh giá trong 30 ngày |
| `shipment.delivery_failed` | Giao hàng thất bại (`DELIVERY_FAILED`) | `CUSTOMER` & `CS_STAFF` | **Có** (Khách) | **Có** (Cả hai) | `NORMAL` | Mã **Order**, lần giao thất bại (1/2/3), lý do từ GHN, hướng dẫn giữ liên lạc |
| `order.cancelled` | Hủy **Order** thành công | `CUSTOMER` | **Có** | **Có** | `NORMAL` | Mã **Order**, lý do hủy, thông tin hoàn tiền (nếu đơn đã thanh toán trước) |
| `payment.refunded` | Hoàn tiền thành công | `CUSTOMER` | **Có** | **Có** | `HIGH` | Mã **Order**, số tiền hoàn, kênh hoàn (ZaloPay / Chuyển khoản), mã tham chiếu hoàn |
| `return.approved` | **Return Request** được phê duyệt | `CUSTOMER` | **Có** | **Có** | `NORMAL` | Mã **Return Request**, mã **Order**, hướng dẫn đóng gói & địa chỉ **Warehouse** gửi trả hàng |
| `return.rejected` | **Return Request** bị từ chối | `CUSTOMER` | **Có** | **Có** | `NORMAL` | Mã **Return Request**, mã **Order**, lý do từ chối cụ thể từ `CS_STAFF` |
| `review.shop_replied` | Cửa hàng phản hồi đánh giá | `CUSTOMER` | Không | **Có** | `LOW` | Tên **Product**, trích đoạn phản hồi của cửa hàng |
| `inventory.low_stock` | Cảnh báo tồn kho thấp (`Available Quantity <= threshold`) | `WAREHOUSE_MANAGER` & `ADMIN` | Không (V1.0) | **Có** | `LOW` | Mã **SKU**, Tên **Product** & **Variant**, `Available Quantity` hiện tại, ngưỡng cảnh báo, thời gian phát hiện |

---

## 5. Danh sách Functional Requirements (Module 13)

| Mã FR | Tên yêu cầu | Phân loại | Mô tả chi tiết |
|---|---|---|---|
| **FR-13-01** | Phát hành sự kiện thông báo qua `enqueue()` (Postgres-backed queue) | `[Confirmed]` | Các module nguồn (Auth, Order, Payment, Shipping, Inventory, Return, Review) gọi `NotificationService.dispatch/enqueue(eventType, payload, dedupKey)` sau khi DB transaction commit. Worker cùng process xử lý best-effort. |
| **FR-13-02** | Chống gửi trùng thông báo (Notification Deduplication) | `[Confirmed]` | Mỗi sự kiện thông báo phải kèm `dedup_key` (ví dụ `payment.succeeded:order_12345`). Trước khi tạo In-app hoặc gửi Email, Worker kiểm tra `dedup_key` đã hoàn tất chưa để đảm bảo không gửi trùng 2 email cho cùng 1 sự kiện (kể cả khi job bị retry hoặc webhook gọi lại). |
| **FR-13-03** | Gửi Email giao dịch qua worker bất đồng bộ | `[Confirmed]` | Worker tiêu thụ job email, render template HTML/Text theo `event_type`, gửi qua Brevo (SMTP/API adapter), lưu kết quả vào `notification_delivery_logs` (`QUEUED/SENT/RETRYING/DEAD_LETTER/FAILED_PERMANENT`). |
| **FR-13-04** | Cơ chế Retry Exponential Backoff & Dead Letter Queue | `[Confirmed]` | Tự động retry tối đa 5 lần (10s → 30s → 2m → 10m → 30m) khi lỗi tạm thời; chuyển sang `DEAD_LETTER` sau 5 lần thất bại để `SUPER_ADMIN`/`ADMIN` kiểm tra và kích hoạt gửi lại thủ công. |
| **FR-13-05** | Tạo & Lưu trữ In-app Notification | `[Confirmed]` | Worker ghi bản ghi vào bảng `in_app_notifications` gồm: `recipient_id`, `type`, `title`, `body`, `action_url` (đường dẫn mở nhanh trang chi tiết đơn/kho), `is_read = false`, `created_at`, đồng thời tăng bộ đếm cache `unread_count` của người nhận. |
| **FR-13-06** | Xem danh sách In-app Notification & Bộ lọc | `[Confirmed]` | Người dùng (cả **Customer** trên Storefront và Nhân viên trên Admin Dashboard) mở biểu tượng chuông thông báo hoặc trang "Thông báo của tôi" để xem danh sách sắp xếp mới nhất trước, phân trang (20 mục/trang), lọc theo "Tất cả" / "Chưa đọc". |
| **FR-13-07** | Hiển thị bộ đếm thông báo chưa đọc (`unread_count`) | `[Confirmed]` | Hiển thị badge unread (`99+` nếu lớn). V1.0 dùng polling ngắn khi tab đang mở hoặc refresh khi chuyển trang; không WebSocket/SSE bắt buộc. |
| **FR-13-08** | Đánh dấu đã đọc 1 thông báo & Đánh dấu tất cả đã đọc | `[Confirmed]` | Khi người dùng click vào 1 thông báo: đánh dấu `is_read = true`, `read_at = now`, giảm `unread_count` và điều hướng tới `action_url`. Cung cấp nút "Đánh dấu tất cả đã đọc" để cập nhật toàn bộ thông báo chưa đọc của người dùng về `is_read = true` trong 1 thao tác. |
| **FR-13-09** | Chống spam cảnh báo tồn kho thấp (`inventory.low_stock`) | `[Confirmed]` | Khi nhiều đơn hàng liên tiếp trừ tồn kho của cùng 1 **SKU** đang dưới ngưỡng cảnh báo, hệ thống áp dụng cooldown DB 24 giờ/SKU: chỉ tạo 1 in-app notification cho mỗi **SKU** trong vòng 24 giờ. V1.0 không gửi email digest low-stock. |
| **FR-13-10** | Quản trị lịch sử gửi & Xử lý Dead Letter Queue | `[Proposal]` | Trang Admin cho `SUPER_ADMIN`/`ADMIN` xem log gửi Email (lọc theo trạng thái, sự kiện, email người nhận), xem lý do lỗi của các bản ghi `DEAD_LETTER`, và bấm nút "Thử gửi lại". |

---

## 6. State Machine — Vòng đời Giao hàng Thông báo Email (`delivery_status`)

```mermaid
stateDiagram-v2
    [*] --> QUEUED : "Module nghiệp vụ enqueue() job vào DB"

    QUEUED --> PROCESSING : "Worker nhận job"
    PROCESSING --> SENT : "Email Provider trả về thành công (2xx)"
    PROCESSING --> RETRYING : "Lỗi mạng / Timeout / 5xx (attempt < 5)"
    PROCESSING --> FAILED_PERMANENT : "Lỗi địa chỉ email không hợp lệ / Hard bounce"

    RETRYING --> PROCESSING : "Hết thời gian Exponential Backoff"
    RETRYING --> DEAD_LETTER : "Thất bại đủ 5 lần (attempt = 5)"

    DEAD_LETTER --> QUEUED : "SUPER_ADMIN / ADMIN bấm Retry thủ công"

    SENT --> [*]
    FAILED_PERMANENT --> [*]
```

---

## 7. Use Case Specifications (Module 13)

### UC-13-01: Gửi thông báo đa kênh (Email + In-app) khi phát sinh sự kiện nghiệp vụ
- **ID:** `UC-13-01`
- **Actor:** `SYSTEM` (Module nguồn + Postgres-backed worker trong NestJS)
- **Preconditions:** Sự kiện nghiệp vụ đã commit thành công vào PostgreSQL (ví dụ: `payment.succeeded` sau `UC-07-02`).
- **Trigger:** Module nguồn gọi `NotificationService.dispatch(eventType, payload, dedupKey)`.
- **Main Flow:**
  1. `NotificationService.enqueue()` tạo job DB (`dedup_key`, payload, priority) sau khi transaction nghiệp vụ commit, rồi trả quyền điều khiển ngay cho module nguồn.
  2. Worker (cùng NestJS process) lấy job `QUEUED/RETRYING` theo `available_at` và lock.
  3. Worker kiểm tra `dedup_key` trong bảng `notification_delivery_logs`; xác nhận chưa gửi trước đó.
  4. **Nhánh In-app (nếu sự kiện bật In-app):**
     - Render `title`, `body`, `action_url` từ template.
     - Chèn bản ghi vào `in_app_notifications` (`is_read = false`).
     - Cập nhật `unread_count` (tính từ DB hoặc cache in-process ngắn hạn; không dùng cache dịch vụ ngoài bắt buộc).
  5. **Nhánh Email (nếu sự kiện bật Email):**
     - Lấy địa chỉ email hợp lệ của người nhận và render HTML/Text template.
     - Gọi Email Provider API gửi mail.
     - Nhận phản hồi thành công (2xx + `provider_message_id`), lưu `notification_delivery_logs` với `delivery_status = SENT`, `sent_at = now`.
- **Alternative Flows:**
  - **AF-1 (Job trùng `dedupKey`):** unique constraint/idempotency check khiến job trùng bị bỏ qua an toàn.
- **Exception Flows:**
  - **EF-1 (Email Provider timeout hoặc trả lỗi 503/429):** Worker ghi nhận `attempt_count += 1`, `delivery_status = RETRYING`, trả job về hàng đợi với độ trễ Exponential Backoff (10s → 30s → 2m → 10m → 30m).
  - **EF-2 (Thất bại đủ 5 lần):** Chuyển `delivery_status = DEAD_LETTER`, lưu stack trace/error message vào `notification_delivery_logs`, ghi cảnh báo hệ thống cho `SUPER_ADMIN`.
  - **EF-3 (Email sai định dạng / Hard Bounce):** Đánh dấu `FAILED_PERMANENT`, không retry.
- **Postconditions:** Người dùng nhận được thông báo chính xác đúng 1 lần; giao dịch gốc hoàn toàn không bị ảnh hưởng bởi độ trễ/lỗi của Email Provider.

### UC-13-02: Quản lý In-app Notification (Xem danh sách, Đếm chưa đọc, Đánh dấu đã đọc)
- **ID:** `UC-13-02`
- **Actor:** `CUSTOMER` hoặc Nhân viên nội bộ (`ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`, `SUPER_ADMIN`)
- **Preconditions:** Người dùng đã đăng nhập.
- **Trigger:** Người dùng mở ứng dụng web / bấm biểu tượng chuông thông báo.
- **Main Flow:**
  1. Khi tải trang, Frontend gọi `GET /api/v1/notifications/unread-count` để hiển thị huy hiệu số thông báo chưa đọc trên thanh điều hướng.
  2. Người dùng bấm biểu tượng chuông: Frontend gọi `GET /api/v1/notifications?page=1&limit=20&filter=all`.
  3. Hệ thống trả về danh sách thông báo của chính người dùng đó (sắp xếp `created_at DESC`), phân biệt rõ trạng thái chưa đọc (nền nổi bật / chấm màu) và đã đọc.
  4. Người dùng bấm vào một thông báo cụ thể (ví dụ: "Đơn hàng #ORD2026001 đang được giao"):
     - Nếu `is_read == false`: Frontend gọi `PATCH /api/v1/notifications/{id}/read`, hệ thống cập nhật `is_read = true`, `read_at = now`, giảm `unread_count` đi 1.
     - Frontend điều hướng người dùng tới `action_url` (`/orders/ORD2026001`).
- **Alternative Flows:**
  - **AF-1 (Đánh dấu tất cả đã đọc):** Người dùng bấm "Đánh dấu tất cả đã đọc". Frontend gọi `PATCH /api/v1/notifications/read-all`. Hệ thống cập nhật toàn bộ bản ghi `WHERE recipient_id = currentUser.id AND is_read = false` thành `is_read = true`, `read_at = now` và đặt `unread_count = 0`.
  - **AF-2 (Lọc chỉ xem chưa đọc):** Người dùng chọn tab "Chưa đọc" → gọi API với `filter=unread`.
- **Postconditions:** Trạng thái đọc và bộ đếm `unread_count` luôn đồng bộ chính xác.

### UC-13-03: Quản trị viên kiểm tra & gửi lại Email lỗi từ Dead Letter Queue (DLQ)
- **ID:** `UC-13-03`
- **Actor:** `SUPER_ADMIN` hoặc `ADMIN`
- **Preconditions:** Có ít nhất 1 job gửi Email rơi vào trạng thái `DEAD_LETTER`.
- **Trigger:** Quản trị viên truy cập mục "Nhật ký Thông báo & Hàng đợi lỗi" trên Admin Dashboard.
- **Main Flow:**
  1. Quản trị viên lọc danh sách theo `delivery_status = DEAD_LETTER`.
  2. Xem chi tiết sự kiện, email người nhận, số lần đã thử và thông báo lỗi từ nhà cung cấp Email (ví dụ: hết hạn mức gửi ngày, sai API key).
  3. Sau khi khắc phục nguyên nhân (ví dụ gia hạn quota / cập nhật key), quản trị viên chọn 1 hoặc nhiều bản ghi và bấm "Gửi lại (Retry)".
  4. Hệ thống tạo job mới (hoặc reset job DLQ) trong DB với `attempt_count = 0`, `status = QUEUED`, `available_at = now()`, và ghi Audit Log.
- **Postconditions:** Các Email quan trọng bị gián đoạn được gửi bù thành công tới **Customer**.

---

## 8. Business Rules (Module 13)

| Mã BR | Quy tắc nghiệp vụ | Phân loại |
|---|---|---|
| **BR-13-01** | **Tách rời hoàn toàn khỏi giao dịch chính:** Không gọi provider email đồng bộ trong request checkout/webhook. Email phải đi qua `enqueue()` + worker. In-app có thể ghi DB trực tiếp trong transaction khi an toàn. | `[Confirmed]` |
| **BR-13-02** | **Đảm bảo gửi sau khi Commit DB:** Chỉ `enqueue()`/emit event sau khi transaction nghiệp vụ commit (hoặc dùng outbox pattern). Tránh gửi thông báo cho dữ liệu đã rollback. | `[Confirmed]` |
| **BR-13-03** | **Chống gửi trùng bằng `dedup_key`:** Mỗi sự kiện nghiệp vụ phát sinh chỉ được gửi tối đa 1 Email và tạo tối đa 1 In-app Notification cho mỗi người nhận thông qua `dedup_key` duy nhất. | `[Confirmed]` |
| **BR-13-04** | **Giới hạn Retry & DLQ:** Email lỗi tạm thời được retry tối đa **5 lần** theo Exponential Backoff (10s, 30s, 2m, 10m, 30m) trước khi chuyển sang `DEAD_LETTER`. Lỗi `Hard Bounce` không retry. | `[Confirmed]` |
| **BR-13-05** | **Cô lập dữ liệu In-app Notification:** Người dùng chỉ được phép đọc và đánh dấu đã đọc các thông báo có `recipient_id === current_user.id`. Mọi request truy cập `notification_id` của người khác phải trả HTTP 403/404. | `[Confirmed]` |
| **BR-13-06** | **Cửa sổ chống spam cảnh báo tồn kho thấp:** `inventory.low_stock` cho cùng 1 **SKU** chỉ tạo tối đa 1 thông báo trong 24 giờ (DB cooldown/cột `low_stock_alert_sent_at` hoặc bảng cooldown). V1.0 chỉ In-app cho `WAREHOUSE_MANAGER/ADMIN`. | `[Confirmed]` |
| **BR-13-07** | **Không gửi Email nhạy cảm chứa mật khẩu thô:** Email quên mật khẩu chỉ chứa đường dẫn đặt lại mật khẩu có token ngẫu nhiên một lần (hiệu lực 15 phút), tuyệt đối không gửi mật khẩu dạng văn bản thuần. | `[Confirmed]` |
| **BR-13-08** | **Chính sách lưu trữ & Dọn dẹp:** Giữ `in_app_notifications` tối thiểu 90 ngày và `notification_delivery_logs` tối thiểu 180 ngày; cleanup job best-effort (hoặc manual) khi app awake. | `[Assumption]` |

---

## 9. Validation Rules (Module 13)

| Trường dữ liệu | Kiểu | Bắt buộc | Giới hạn / Định dạng | Thông báo lỗi chuẩn |
|---|---|:---:|---|---|
| `event_type` | Enum | Có | Thuộc danh mục sự kiện hợp lệ ở Mục 4 | (Lỗi nội bộ — không nhận sự kiện ngoài danh mục) |
| `recipient_email` | String (Email) | Có (Email) | Định dạng email RFC 5322 hợp lệ, tối đa 255 ký tự | (Ghi `FAILED_PERMANENT` trong log) |
| `dedup_key` | String | Có | 5–150 ký tự, duy nhất theo `(event_type, channel, recipient_id, dedup_key)` | (Bỏ qua do trùng lặp — không báo lỗi cho user) |
| `title` (In-app) | String | Có | 1–150 ký tự | (Lỗi nội bộ template) |
| `body` (In-app) | String | Có | 1–500 ký tự | (Lỗi nội bộ template) |
| `action_url` | String (Relative Path) | Không | Phải là đường dẫn nội bộ bắt đầu bằng `/` (chống Open Redirect) | (Chặn URL ngoài tên miền hệ thống) |
| `page`, `limit` (API danh sách) | Integer | Không | `page >= 1`, `limit` từ `1` đến `50` (mặc định `20`) | "Tham số phân trang không hợp lệ." |

---

## 10. Edge Cases & Cách xử lý (Module 13)

| Mã EC | Tình huống Edge Case | Cách xử lý chuẩn |
|---|---|---|
| **EC-13-01** | **Render sleep/restart khi có job notification đang chờ** | Job đã nằm trong DB (`QUEUED/RETRYING`) nên không mất khi process chết. Khi app thức lại, worker quét bù các job đến hạn. Checkout/order không được fail vì gửi email; chỉ cần ghi in-app/notification job thành công trong DB. |
| **EC-13-02** | **Email reset bị kẹt sau nhiều job low priority** | Dùng priority trong DB queue (`HIGH/NORMAL/LOW`) và worker lấy `HIGH` trước. Low-stock V1.0 chỉ in-app nên không tạo backlog email lớn. |
| **EC-13-03** | **Khách bấm "Gửi lại email xác thực" liên tục** | Rate-limit ở API (DB/in-process V1.0) trước khi enqueue để tránh tốn quota Brevo và spam. |
| **EC-13-04** | **Nhiều đơn liên tiếp khiến SKU dưới ngưỡng** | Cooldown DB 24h theo `sku_id` đảm bảo chỉ tạo 1 in-app low-stock notification trong cửa sổ cooldown. |
| **EC-13-05** | **Customer mở 2 tab web: tab 1 bấm "Đánh dấu tất cả đã đọc", tab 2 sau đó bấm vào 1 thông báo cũ** | API `PATCH /notifications/{id}/read` được thiết kế **Idempotent**: nếu bản ghi đã có `is_read = true`, vẫn trả HTTP 200 thành công mà không trừ âm `unread_count` (tính lại hoặc dùng `GREATEST(unread_count - 1, 0)`). |
| **EC-13-06** | **Provider đã nhận email nhưng worker crash trước khi cập nhật DB** | Lưu `provider_message_id`/response khi có; dùng lock + idempotent dedup key. Mô hình at-least-once hiếm gặp được chấp nhận cho V1.0 demo. |

---

## 11. Acceptance Criteria — Given / When / Then (Module 13)

- **AC-13-01 (Gửi Email bất đồng bộ không làm chậm Checkout):**
  - **Given** Email Provider đang phản hồi chậm 5 giây hoặc đang bảo trì (trả lỗi 503).
  - **When** **Customer** đặt **Order** thành công.
  - **Then** API tạo **Order** vẫn trả về thành công, event `order.created` được lưu/`enqueue()` trong DB, worker xử lý khi app awake và retry theo backoff đến khi `SENT` hoặc `DEAD_LETTER`.
- **AC-13-02 (Chống gửi trùng Email khi Webhook gọi lặp):**
  - **Given** sự kiện `payment.succeeded` của **Order** #1001 đã được gửi thành công với `dedup_key = payment.succeeded:order_1001`.
  - **When** hệ thống nhận yêu cầu phát lại cùng sự kiện và `dedup_key` đó.
  - **Then** hệ thống bỏ qua an toàn; **Customer** chỉ nhận đúng 1 Email và 1 In-app Notification.
- **AC-13-03 (Quản lý In-app Notification & Đếm chưa đọc):**
  - **Given** **Customer** hiện có 3 thông báo chưa đọc (`unread_count = 3`).
  - **When** **Customer** bấm xem 1 thông báo chưa đọc, sau đó bấm "Đánh dấu tất cả đã đọc".
  - **Then** sau thao tác đầu `unread_count` giảm còn `2` và thông báo đó chuyển `is_read = true`; sau thao tác thứ hai `unread_count` giảm về `0` và toàn bộ 3 thông báo đều có `is_read = true`.
- **AC-13-04 (Chống spam cảnh báo tồn kho thấp):**
  - **Given** **SKU** `TSHIRT-BLK-M` có ngưỡng cảnh báo là `5` và hiện đang có `Available Quantity = 5`.
  - **When** 3 **Order** liên tiếp đặt mua **SKU** này làm `Available Quantity` giảm lần lượt xuống `4`, `3`, `2` trong vòng 10 phút.
  - **Then** `WAREHOUSE_MANAGER` chỉ nhận đúng **1** in-app notification `inventory.low_stock` trong chu kỳ 24 giờ đó (không email).
- **AC-13-05 (Xử lý Dead Letter Queue):**
  - **Given** một Email xác nhận hoàn tiền thất bại liên tiếp 5 lần do lỗi cấu hình SMTP và nằm trong `DEAD_LETTER`.
  - **When** `SUPER_ADMIN` khắc phục cấu hình SMTP và bấm "Gửi lại (Retry)" trên màn hình quản trị DLQ.
  - **Then** job được đưa lại queue DB (`QUEUED`), gửi thành công tới **Customer**, và trạng thái cập nhật từ `DEAD_LETTER` sang `SENT`.

---

- **Ghi chú V1.0:** Email xác thực/quên mật khẩu bắt buộc hoạt động đầy đủ (`SRS-01`). V1.0 no-card dùng Postgres-backed queue (`enqueue()`), Brevo, In-app polling; không dùng queue/cache/push dịch vụ ngoài. Webhook có thể miss do Render Free nên phải có manual reconcile ở Payment/Shipping; notification chỉ phản ánh trạng thái đã được hệ thống ghi nhận. `/health` dùng truy vấn DB thật, nhẹ cho UptimeRobot.
