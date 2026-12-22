# SRS CHI TIẾT: MODULE 9 — QUẢN LÝ KHO & TỒN KHO (INVENTORY)

| Thông tin tài liệu | Chi tiết |
| :--- | :--- |
| **Mã tài liệu** | `SRS-INV-V1.0` |
| **Phiên bản** | `1.0` |
| **Phạm vi** | Module 9 — Inventory (Quản lý kho, Tồn kho theo SKU × Warehouse, Giữ hàng & Chống bán âm) |
| **Tài liệu tham chiếu bắt buộc** | `docs/GLOSSARY.md`, `docs/adr/0001-online-store-scope-and-phased-ai.md`, `docs/adr/0002-core-domain-policies.md`, `docs/adr/0003-tech-stack-architecture-and-paas-deployment.md` |
| **Đối tượng sử dụng** | Product Owner, Backend/Frontend Developer, Database Architect, QA Engineer |

### Quy ước nhãn yêu cầu
- **`[Confirmed]`**: Yêu cầu hoặc chính sách đã được chốt chính thức trong yêu cầu gốc và các file ADR.
- **`[Assumption]`**: Giả định nghiệp vụ hợp lý nhằm khép kín logic hệ thống.
- **`[Proposal]`**: Đề xuất thiết kế tối ưu an toàn dữ liệu và mở rộng về sau.

---

## 1. MỤC TIÊU & PHẠM VI MODULE

### 1.1 Mục tiêu
Xây dựng hệ thống quản lý tồn kho chính xác tuyệt đối theo từng **SKU** tại từng **Warehouse**, đảm bảo:
1. **Tuyệt đối không bán âm** (`Available Quantity >= 0` trong mọi tình huống tranh chấp đồng thời).
2. **Truy vết minh bạch 100%** mọi biến động tăng/giảm tồn kho thông qua sổ cái bất biến (`inventory_transactions`).
3. **Đồng bộ chặt chẽ** với vòng đời **Order**, **Payment**, **Shipment** và **Return Request** theo đúng `ADR-002`.

### 1.2 Phạm vi (In-scope V1.0 vs Out-of-scope)

| Hạng mục | In-scope V1.0 | Out-of-scope V1.0 (Giai đoạn sau) |
| :--- | :--- | :--- |
| **Cấu trúc Kho (`Warehouse`)** | `[Confirmed]` Vận hành với **1 Warehouse mặc định** (`is_default = true`), nhưng schema quản lý tồn kho theo cặp khóa `(warehouse_id, sku_id)` sẵn sàng mở rộng đa kho. | Điều chuyển tồn kho giữa nhiều kho (Inter-warehouse Transfer), thuật toán tự động định tuyến kho gần khách nhất (Multi-warehouse Order Splitting). |
| **Chỉ số tồn kho** | `[Confirmed]` Chuẩn hóa 3 chỉ số: **On-hand Quantity**, **Reserved Quantity**, **Available Quantity** (`On-hand - Reserved`). | Hàng đặt trước (Pre-order), hàng đang về từ xưởng (Incoming PO tracking phức tạp), quản lý vị trí kệ/ô (Bin/Shelf WMS). |
| **Nghiệp vụ kho** | `[Confirmed]` Nhập kho (`STOCK_IN`), Xuất kho theo đơn (`STOCK_OUT`), Điều chỉnh tồn kho có lý do (`ADJUSTMENT`), Kiểm kê kho (`STOCKTAKE`), Hoàn kho (`RETURN_RESTOCK`), Cảnh báo hàng sắp hết theo ngưỡng SKU, Sổ cái lịch sử biến động. | Quản lý giá vốn FIFO/LIFO kế toán phức tạp, quét mã vạch cầm tay chuyên dụng (Handheld RF Scanner). |
| **Chống bán âm & Đồng thời** | `[Confirmed]` Giữ hàng 15 phút tại bước Checkout bằng **Atomic Conditional Update + Optimistic Locking (`version`) + DB `CHECK` constraint** + job/scheduler giải phóng hết hạn (Postgres-backed queue/scheduler, best-effort trên Render Free). | Phân tán khóa bằng Distributed Lock cluster cho Flash Sale nghìn đơn/giây (Flash Sale nằm ngoài V1.0 theo `ADR-002`). |

---

## 2. ACTORS & MA TRẬN PHÂN QUYỀN (RBAC)

| Chức năng / Nghiệp vụ | `SUPER_ADMIN` | `ADMIN` | `WAREHOUSE_MANAGER` | `ORDER_STAFF` | `CS_STAFF` | `CUSTOMER` | System (Scheduler/Webhook) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Xem tổng quan tồn kho, danh sách SKU sắp hết hàng | Toàn quyền | Toàn quyền | Toàn quyền | Xem | Xem | Không (chỉ thấy trạng thái/số lượng khả dụng trên PDP) | Đọc |
| Nhập kho (`STOCK_IN`) | Toàn quyền | Toàn quyền | Toàn quyền | Không | Không | Không | Không |
| Xuất kho theo **Order** (`STOCK_OUT`) | Toàn quyền | Toàn quyền | Toàn quyền | Thực hiện khi bàn giao vận chuyển | Không | Không | Tự động khi xác nhận bàn giao GHN |
| Điều chỉnh tồn kho (`ADJUSTMENT`) có lý do | Toàn quyền | Toàn quyền | Toàn quyền | Không | Không | Không | Không |
| Tạo & Đếm phiên Kiểm kê (`STOCKTAKE`) | Toàn quyền | Toàn quyền | Toàn quyền | Không | Không | Không | Không |
| Phê duyệt phiên Kiểm kê (chốt lệch tồn kho) | Toàn quyền | Toàn quyền | Toàn quyền | Không | Không | Không | Không |
| Cấu hình ngưỡng cảnh báo sắp hết hàng (`low_stock_threshold`) | Toàn quyền | Toàn quyền | Toàn quyền | Không | Không | Không | Không |
| Xem lịch sử biến động kho (`inventory_transactions`) | Toàn quyền | Toàn quyền | Toàn quyền | Xem | Xem | Không | Ghi (Append-only) |
| Quản lý thông tin **Warehouse** (tạo/sửa kho) | Toàn quyền | Xem | Xem | Không | Không | Không | Không |
| Giữ hàng / Xác nhận / Giải phóng Reservation | Không thủ công | Không thủ công | Không thủ công | Gián tiếp qua Hủy đơn | Không | Gián tiếp qua Checkout/Hủy đơn | Thực thi tự động |

---

## 3. MÔ HÌNH CHỈ SỐ & CƠ CHẾ CHỐNG BÁN ÂM

### 3.1 Định nghĩa 3 chỉ số chuẩn hóa (theo `GLOSSARY.md`)

Mỗi cặp `(warehouse_id, sku_id)` duy trì một bản ghi trạng thái tồn kho (`inventory_items`) gồm:
1. **`On-hand Quantity` (`on_hand_qty`)**: Tổng số lượng vật lý thực tế của **SKU** đang nằm trong **Warehouse** (bao gồm cả hàng đang tạm giữ chờ xuất cho các **Order**).
2. **`Reserved Quantity` (`reserved_qty`)**: Số lượng **SKU** đang được giữ chỗ cho các **Order** đang chờ thanh toán Online (trong hạn 15 phút) hoặc đã xác nhận và đang chờ xuất kho bàn giao vận chuyển.
3. **`Available Quantity` (`available_qty`)**: Số lượng thực tế có thể bán mới tại thời điểm hiện tại, được tính toán/ràng buộc nghiêm ngặt:
   $$\text{Available Quantity} = \text{On-hand Quantity} - \text{Reserved Quantity} \ge 0$$

### 3.1A Quy tắc tính Available Quantity dùng chung (lazy sweep) `[Confirmed]`

- Hệ thống phải có **một hàm/view/service dùng chung** (ví dụ `InventoryAvailabilityService.getAvailableQty()` / view DB tương đương) để tính tồn kho khả dụng. Checkout, Cart validation, API đọc tồn kho, admin và test **phải dùng chung hàm/view này**.
- Reservation chỉ được coi là đang giữ hàng khi `status = 'ACTIVE'` hoặc `CONFIRMED` **và** (`expires_at IS NULL` hoặc `expires_at > NOW()`). Reservation `ACTIVE` đã quá hạn nhưng job chưa quét **không được** làm giảm `Available Quantity`.
- Khi checkout giữ hàng, transaction phải kiểm tra lại điều kiện trên bằng dữ liệu DB hiện tại; nếu gặp reservation quá hạn chưa quét thì có thể đánh dấu `EXPIRED`/release trong cùng transaction (lazy sweep) trước hoặc trong bước tính/lock.
- Job hết hạn (FR-INV-05) là best-effort cleanup để cập nhật sớm trạng thái/bút toán/notification; không phải nguồn sự thật duy nhất.

### 3.2 Ma trận biến đổi 3 chỉ số theo từng sự kiện nghiệp vụ

| Sự kiện nghiệp vụ | Loại bút toán (`inventory_transactions.type`) | `On-hand Qty` | `Reserved Qty` | `Available Qty` | Ghi chú |
| :--- | :--- | :---: | :---: | :---: | :--- |
| Khởi tạo **SKU** mới | *(Không sinh bút toán)* | `0` | `0` | `0` | Tạo bản ghi `inventory_items` mặc định. |
| Nhập kho từ xưởng/NCC (+Q) | `STOCK_IN` | `+Q` | `0` | `+Q` | Có mã phiếu nhập / ghi chú. |
| **Customer** bấm Đặt hàng (Checkout) — Giữ hàng (Q) | `RESERVE` | `0` | `+Q` | `-Q` | Tạo `stock_reservations` (`ACTIVE` với ZaloPay; `CONFIRMED` với COD). |
| Webhook ZaloPay báo thanh toán thành công | *(Không đổi số lượng)* | `0` | `0` | `0` | Chuyển `stock_reservations`: `ACTIVE → CONFIRMED` (ngừng đếm ngược 15 phút). |
| Quá 15 phút chưa thanh toán Online (Scheduler/Job) | `RELEASE_EXPIRED` | `0` | `-Q` | `+Q` | Chuyển `stock_reservations`: `ACTIVE → EXPIRED`. |
| Hủy **Order** trước khi bàn giao vận chuyển | `RELEASE_CANCELLED` | `0` | `-Q` | `+Q` | Chuyển `stock_reservations`: `ACTIVE/CONFIRMED → RELEASED`. |
| Xuất kho bàn giao đơn vị vận chuyển GHN | `STOCK_OUT` | `-Q` | `-Q` | `0` | Hàng rời kho vật lý; `Available` giữ nguyên vì đã trừ từ bước giữ hàng. |
| Giao hàng thất bại (hoàn về kho) — hàng nguyên vẹn | `RETURN_RESTOCK` | `+Q` | `0` | `+Q` | Chỉ cộng khi kho xác nhận đã nhận lại hàng vật lý nguyên vẹn. |
| **Return Request** (trong 7 ngày) — hàng đạt chuẩn bán lại | `RETURN_RESTOCK` | `+Q` | `0` | `+Q` | Hàng lỗi/hư hỏng ghi nhận ở luồng hủy/hàng lỗi, không cộng vào bán mới. |
| Điều chỉnh tăng (+Q) / giảm (-Q) có lý do | `ADJUSTMENT` | `±Q` | `0` | `±Q` | Bắt buộc đảm bảo `on_hand_qty_after >= reserved_qty`. |
| Duyệt Kiểm kê kho (`variance = counted - on_hand`) | `STOCKTAKE_ADJUST` | `+variance` | `0` | `+variance` | Bắt buộc đảm bảo `counted_qty >= reserved_qty`. |

### 3.3 Cơ chế Xử lý đồng thời (Concurrency Control theo `ADR-002`)

`[Confirmed]` Không sử dụng Pessimistic Lock (`SELECT ... FOR UPDATE`) kéo dài xuyên suốt các cuộc gọi mạng bên ngoài. Hệ thống kết hợp **3 lớp bảo vệ**:
1. **Lớp 1 — Atomic Conditional Update (cho luồng Checkout / Giữ hàng)**:
   - Thực hiện câu cập nhật nguyên tử có điều kiện ngay trong Database Transaction ngắn: chỉ cộng `reserved_qty` khi `(on_hand_qty - reserved_qty) >= requested_qty`, đồng thời tăng `version = version + 1`.
   - PostgreSQL tự động khóa mức hàng (row-level lock) tức thời trong vài mili-giây thực thi câu `UPDATE`, đảm bảo nếu 2 người cùng mua chiếc cuối cùng thì chỉ đúng 1 transaction có `affected_rows = 1`, người còn lại nhận `affected_rows = 0` và thất bại sạch sẽ.
   - **Chống Deadlock cho Order nhiều SKU**: Trước khi thực thi vòng lặp `UPDATE` giữ hàng cho một **Order** chứa nhiều **SKU**, hệ thống BẮT BUỘC sắp xếp danh sách dòng hàng theo thứ tự `sku_id ASC` để mọi transaction luôn chiếm khóa hàng theo cùng một thứ tự cố định.
2. **Lớp 2 — Database `CHECK` Constraints (Chốt chặn cuối ở tầng CSDL)**:
   - Ràng buộc cứng trên bảng `inventory_items`: `CHECK (on_hand_qty >= 0 AND reserved_qty >= 0 AND on_hand_qty >= reserved_qty)`. Ngay cả khi có lỗi ở tầng ứng dụng, PostgreSQL vẫn từ chối mọi thao tác gây bán âm.
3. **Lớp 3 — Optimistic Locking (`version`) (cho thao tác Nhân viên kho)**:
   - Mọi thao tác Điều chỉnh tồn kho (`ADJUSTMENT`), duyệt Kiểm kê (`STOCKTAKE`) hoặc sửa ngưỡng cảnh báo từ giao diện Admin đều gửi kèm `expected_version`. Nếu dữ liệu đã bị thay đổi bởi nhân viên khác hoặc bởi một **Order** vừa phát sinh, câu `UPDATE ... WHERE version = expected_version` trả về 0 dòng → hệ thống báo `409 Conflict` yêu cầu tải lại số liệu mới nhất trước khi xác nhận lại.

---

## 4. DANH SÁCH FUNCTIONAL REQUIREMENTS (MODULE 9)

| Mã FR | Tên yêu cầu | Mô tả chi tiết | Nhãn |
| :--- | :--- | :--- | :---: |
| `FR-INV-01` | Theo dõi tồn kho theo `SKU × Warehouse` | Hiển thị bảng quản lý tồn kho gồm: Mã **SKU**, Tên Product, Phân loại (Màu/Size), **Warehouse**, **On-hand Quantity**, **Reserved Quantity**, **Available Quantity**, Ngưỡng cảnh báo và Trạng thái tồn kho (`IN_STOCK`, `LOW_STOCK`, `OUT_OF_STOCK`). | `[Confirmed]` |
| `FR-INV-02` | Nhập kho (`STOCK_IN`) | Cho phép `WAREHOUSE_MANAGER`/`ADMIN`/`SUPER_ADMIN` tạo phiếu nhập kho (nhập 1 hoặc nhiều **SKU** cùng lúc), ghi nhận số lượng nhập, mã chứng từ/nhà cung cấp (tùy chọn), ghi chú và tự động cộng `On-hand Quantity` kèm ghi sổ cái `inventory_transactions`. | `[Confirmed]` |
| `FR-INV-03` | Giữ hàng tại bước Checkout (`RESERVE`) | Khi **Customer** bấm đặt hàng, hệ thống kiểm tra và giữ tồn kho nguyên tử (Atomic Conditional Update) cho toàn bộ **SKU** trong đơn. Đối với thanh toán Online (ZaloPay), thiết lập hạn giữ hàng đúng **15 phút** (`expires_at`). | `[Confirmed]` |
| `FR-INV-04` | Xác nhận giữ hàng khi thanh toán thành công | Khi nhận Webhook ZaloPay hợp lệ (hoặc khi tạo đơn COD thành công), chuyển trạng thái `stock_reservations` từ `ACTIVE` sang `CONFIRMED` để không bị job quét hết hạn thu hồi. | `[Confirmed]` |
| `FR-INV-05` | Tự động giải phóng hàng hết hạn 15 phút | Scheduled job (Postgres-backed queue/scheduler, `enqueue()` abstraction, worker cùng process NestJS) chạy mục tiêu mỗi **1 phút** khi app đang chạy để quét `stock_reservations` có `status = ACTIVE` và `expires_at <= NOW()`, hoàn trả `Reserved Quantity` về `Available Quantity`, đổi trạng thái sang `EXPIRED` và kích hoạt **Order Cancellation** do quá hạn thanh toán. Trên Render Free (sleep/cold start) job có thể trễ; khi app thức lại phải quét bù các reservation quá hạn. **Lazy sweep bắt buộc:** khi đọc/ghi availability, reservation quá hạn chưa quét phải được coi là không còn giữ hàng. | `[Confirmed]` |
| `FR-INV-06` | Giải phóng hàng khi hủy **Order** | Khi **Order** bị hủy trước lúc bàn giao vận chuyển (do **Customer** tự hủy hoặc nhân viên hủy), chuyển `stock_reservations` sang `RELEASED`, giảm `Reserved Quantity` và ghi sổ cái `RELEASE_CANCELLED`. | `[Confirmed]` |
| `FR-INV-07` | Xuất kho theo **Order** (`STOCK_OUT`) | Khi **Order** được đóng gói và xác nhận bàn giao cho đơn vị vận chuyển (GHN), thực hiện xuất kho: giảm đồng thời `On-hand Quantity` và `Reserved Quantity`, ghi sổ cái `STOCK_OUT` gắn `reference_id = order_id`. | `[Confirmed]` |
| `FR-INV-08` | Hoàn kho sau khi đã xuất (`RETURN_RESTOCK`) | Khi **Shipment** giao thất bại và hàng đã hoàn về kho vật lý, hoặc khi **Return Request** (trong 7 ngày) được duyệt và hàng trả về đạt chuẩn bán lại, nhân viên kho xác nhận nhập hoàn kho để cộng lại `On-hand Quantity` kèm ghi sổ cái `RETURN_RESTOCK`. | `[Confirmed]` |
| `FR-INV-09` | Điều chỉnh tồn kho (`ADJUSTMENT`) | Cho phép điều chỉnh tăng/giảm `On-hand Quantity` thủ công (hàng hỏng, thất lạc, hàng mẫu...) có lý do bắt buộc (`reason_code` + `note`) và kiểm tra Optimistic Locking (`version`). | `[Confirmed]` |
| `FR-INV-10` | Kiểm kê kho (`STOCKTAKE`) | Cho phép tạo phiên kiểm kê (theo nhóm SKU hoặc toàn bộ **Warehouse**), nhập số lượng đếm thực tế (`counted_qty`), tự động tính chênh lệch (`variance`), và phê duyệt để sinh bút toán `STOCKTAKE_ADJUST` cân bằng tồn kho. | `[Confirmed]` |
| `FR-INV-11` | Cảnh báo hàng sắp hết (Low-stock Alert) | Cho phép cấu hình `low_stock_threshold` theo từng **SKU** (mặc định `5`). Khi `Available Quantity` giảm xuống chạm hoặc thấp hơn ngưỡng (`<= low_stock_threshold`), đẩy job qua Postgres-backed queue (`enqueue()`) để tạo In-app notification (DB) cho `WAREHOUSE_MANAGER` và `ADMIN` (V1.0 không gửi email low-stock; chống spam bằng cooldown DB 24 giờ/SKU theo `FR-13-09`). | `[Confirmed]` |
| `FR-INV-12` | Sổ cái lịch sử nhập xuất bất biến | Cung cấp màn hình tra cứu lịch sử `inventory_transactions` lọc theo **SKU**, **Warehouse**, loại giao dịch, mã tham chiếu (`order_code`/mã phiếu), người thực hiện và khoảng thời gian. Hỗ trợ xuất CSV. | `[Confirmed]` |
| `FR-INV-13` | Kiểm tra tồn kho thời gian thực cho Storefront & Cart | Cung cấp truy vấn nhanh `Available Quantity` theo danh sách `sku_id` cho trang PDP, **Cart** và bước tiền-Checkout (không giữ hàng khi chỉ xem hoặc thêm vào **Cart**). Phải dùng hàm/view availability dùng chung và áp dụng lazy sweep (`expires_at > NOW()` cho reservation ACTIVE). | `[Confirmed]` |
| `FR-INV-14` | Quản trị thông tin **Warehouse** | Lưu thông tin **Warehouse** mặc định (tên kho, địa chỉ lấy hàng GHN, mã quận/huyện/phường GHN, người liên hệ, số điện thoại) làm điểm lấy hàng cho Module Shipping và sẵn sàng thêm **Warehouse** thứ 2 ở phiên bản sau. | `[Confirmed]` |

---

## 5. USE CASE SPECIFICATIONS CHI TIẾT

### `UC-INV-01`: Nhập kho hàng mới (`STOCK_IN`)
- **Actor**: `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`
- **Preconditions**: Các **SKU** cần nhập đã tồn tại trong Module Product; **Warehouse** mặc định đang hoạt động.
- **Trigger**: Actor truy cập màn hình Kho hàng → chọn "Tạo phiếu nhập kho".
- **Main Flow**:
  1. Actor chọn **Warehouse** (mặc định chọn sẵn kho chính), nhập mã chứng từ tham chiếu (ví dụ: `PN-202612-001`, tùy chọn) và ghi chú (ví dụ: "Nhập lô áo thun Cotton đợt 2").
  2. Actor tìm kiếm và thêm một hoặc nhiều dòng **SKU** kèm số lượng nhập (`qty > 0`).
  3. Actor nhấn "Xác nhận nhập kho".
  4. Hệ thống mở Database Transaction, sắp xếp các dòng theo `sku_id ASC`:
     - Với từng **SKU**, thực hiện `UPDATE inventory_items SET on_hand_qty = on_hand_qty + qty, version = version + 1`.
     - Ghi 1 bản ghi vào `inventory_transactions` với `type = 'STOCK_IN'`, `qty_change = +qty`, lưu đầy đủ `on_hand_before`, `on_hand_after`, `reserved_before`, `reserved_after`, `actor_id`.
     - Nếu `Available Quantity` sau nhập vượt lên trên `low_stock_threshold`, reset cờ `low_stock_alert_sent = false` để sẵn sàng cảnh báo cho chu kỳ sau.
  5. Commit transaction và thông báo nhập kho thành công.
- **Exception Flows**:
  - **E1 (Số lượng nhập `<= 0` hoặc SKU không tồn tại)**: Rollback và báo lỗi chi tiết tại dòng vi phạm.
- **Postconditions**: `On-hand Quantity` và `Available Quantity` tăng tương ứng; sổ cái lưu vết đầy đủ.

### `UC-INV-02`: Giữ tồn kho tại bước Checkout (`RESERVE`)
- **Actor**: System (được gọi đồng bộ từ Module Order khi **Customer** bấm "Đặt hàng")
- **Preconditions**: **Customer** đã đăng nhập (theo `ADR-002`); **Order** chứa danh sách `[(sku_id, qty)]` hợp lệ.
- **Trigger**: Module Order khởi tạo quy trình tạo đơn hàng mới.
- **Main Flow**:
  1. Hệ thống sắp xếp danh sách dòng hàng theo `sku_id ASC` để loại trừ nguy cơ deadlock.
  2. Trong cùng Database Transaction tạo **Order**, với từng **SKU**:
     - Thực thi Atomic Conditional Update: cộng `reserved_qty = reserved_qty + qty`, `version = version + 1` với điều kiện `warehouse_id = default_wh AND sku_id = :sku AND (on_hand_qty - reserved_qty) >= :qty`.
     - Nếu `affected_rows == 0`: lập tức ghi nhận **SKU** thiếu hàng, rollback toàn bộ transaction và trả về lỗi `INSUFFICIENT_STOCK` kèm số `Available Quantity` thực tế hiện tại cho Module Order/Frontend hiển thị.
  3. Tạo bản ghi `stock_reservations` cho từng dòng **SKU** gắn với `order_id`:
     - Nếu phương thức là **ZaloPay**: `status = ACTIVE`, `expires_at = NOW() + 15 minutes`.
     - Nếu phương thức là **COD**: `status = CONFIRMED`, `expires_at = NULL`.
  4. Ghi bút toán `inventory_transactions` (`type = 'RESERVE'`, `reference_type = 'ORDER'`, `reference_id = order_id`).
  5. Sau khi commit thành công, kiểm tra bất đồng bộ (qua Postgres-backed queue `enqueue()`): nếu `Available Quantity <= low_stock_threshold` và `low_stock_alert_sent == false`, kích hoạt tạo **In-app notification** (DB) cho `WAREHOUSE_MANAGER`/`ADMIN` và đặt `low_stock_alert_sent = true`, đồng thời áp dụng cooldown DB 24 giờ/SKU theo `FR-13-09`. V1.0 không gửi email digest low-stock.
- **Exception Flows**:
  - **E1 (Hết hàng đúng mili-giây đặt hàng)**: Transaction rollback hoàn toàn (không tạo Order rỗng, không trừ kho lệch), thông báo rõ **SKU** nào chỉ còn X sản phẩm để **Customer** điều chỉnh **Cart**.
- **Postconditions**: Tồn kho được giữ chắc chắn cho **Order**; tuyệt đối không xảy ra bán âm.

### `UC-INV-03`: Tự động giải phóng hàng hết hạn 15 phút (Scheduled Job)
- **Actor**: System (Postgres-backed scheduler/worker, cùng process NestJS)
- **Preconditions**: Có các bản ghi `stock_reservations` đang ở trạng thái `ACTIVE` với `expires_at <= NOW()`.
- **Trigger**: Scheduled job chạy mục tiêu mỗi 1 phút khi app đang chạy; trên Render Free có thể trễ do sleep/cold start, nên khi app thức lại (HTTP request, webhook, UptimeRobot ping tới `/health` hoặc admin manual trigger) scheduler phải quét bù các reservation quá hạn. Job chỉ là cơ chế dọn dẹp/bù trễ; tính đúng đắn phải dựa vào lazy sweep khi đọc/ghi tồn kho.
- **Main Flow**:
  1. Job truy vấn danh sách `order_id` có `stock_reservations` ở trạng thái `ACTIVE` và `expires_at <= NOW()` (xử lý theo batch tối đa 100 đơn/lượt để tránh nghẽn DB).
  2. Với từng `order_id`, mở một Database Transaction độc lập:
     - Cập nhật có điều kiện `stock_reservations`: chuyển `status = 'EXPIRED'` với điều kiện `WHERE order_id = :id AND status = 'ACTIVE'`.
     - Nếu không có bản ghi nào được cập nhật (ví dụ Webhook ZaloPay vừa kịp xác nhận `CONFIRMED` ở mili-giây trước): bỏ qua đơn này, không hoàn kho.
     - Nếu cập nhật thành công: với từng **SKU** (sắp xếp `sku_id ASC`), giảm `reserved_qty = reserved_qty - qty`, tăng `version = version + 1`.
     - Ghi bút toán `inventory_transactions` (`type = 'RELEASE_EXPIRED'`, `reference_id = order_id`).
     - Gọi/phát sự kiện tới Module Order để chuyển **Order** sang `CANCELLED` (lý do: "Quá hạn thanh toán 15 phút", **Order Cancellation** hệ thống) và cập nhật **Payment** sang `EXPIRED`.
  3. Commit transaction và ghi log số lượng đơn đã giải phóng.
- **Postconditions**: `Reserved Quantity` được trả lại thành `Available Quantity` cho khách khác mua.

### `UC-INV-04`: Xuất kho bàn giao vận chuyển (`STOCK_OUT`)
- **Actor**: `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN` (hoặc System qua Webhook GHN)
- **Preconditions**: **Order** đã ở trạng thái `CONFIRMED`/`PROCESSING` và có các bản ghi `stock_reservations` ở trạng thái `CONFIRMED`.
- **Trigger**: Nhân viên xác nhận đã bàn giao kiện hàng cho đơn vị vận chuyển GHN (hoặc nhận Webhook GHN xác nhận trạng thái đã lấy hàng `picked`).
- **Main Flow**:
  1. Hệ thống kiểm tra tính lũy đẳng (idempotency): nếu `stock_reservations` của `order_id` đã đánh dấu `FULFILLED` (đã xuất kho) thì bỏ qua, không trừ kho lần 2.
  2. Mở Database Transaction, sắp xếp các dòng theo `sku_id ASC`:
     - Chuyển `stock_reservations.status` từ `CONFIRMED` sang `FULFILLED`.
     - Thực thi `UPDATE inventory_items SET on_hand_qty = on_hand_qty - qty, reserved_qty = reserved_qty - qty, version = version + 1 WHERE warehouse_id = :wh AND sku_id = :sku AND on_hand_qty >= :qty AND reserved_qty >= :qty`.
     - Ghi bút toán `inventory_transactions` (`type = 'STOCK_OUT'`, `qty_change = -qty`, `reference_type = 'ORDER'`, `reference_id = order_id`).
  3. Commit transaction.
- **Exception Flows**:
  - **E1 (Reservation không ở trạng thái `CONFIRMED`)**: Chặn xuất kho và báo lỗi trạng thái đơn hàng không hợp lệ.
- **Postconditions**: Tồn kho vật lý (`On-hand`) và `Reserved` cùng giảm tương ứng; `Available Quantity` không đổi.

### `UC-INV-05`: Điều chỉnh tồn kho thủ công (`ADJUSTMENT`)
- **Actor**: `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`
- **Preconditions**: Bản ghi `inventory_items` tồn tại; Actor đã tải dữ liệu mới nhất kèm `expected_version`.
- **Trigger**: Actor chọn chức năng "Điều chỉnh tồn kho" cho một **SKU**.
- **Main Flow**:
  1. Actor chọn loại điều chỉnh (Tăng hoặc Giảm), nhập số lượng thay đổi (`delta_qty != 0`), chọn mã lý do bắt buộc (`DAMAGED`, `LOST`, `FOUND`, `SAMPLE_GIFT`, `DATA_CORRECTION`) và nhập ghi chú chi tiết.
  2. Hệ thống mở Database Transaction, kiểm tra `on_hand_qty + delta_qty >= reserved_qty` và thực hiện Optimistic Locking:
     `UPDATE inventory_items SET on_hand_qty = on_hand_qty + :delta, version = version + 1 WHERE id = :id AND version = :expected_version AND (on_hand_qty + :delta) >= reserved_qty`.
  3. Nếu `affected_rows == 0`: kiểm tra nguyên nhân để trả lỗi chính xác (`409 Conflict` do dữ liệu đã thay đổi bởi tác vụ khác, hoặc `400 Bad Request` do số lượng sau giảm nhỏ hơn `Reserved Quantity`).
  4. Ghi bút toán `inventory_transactions` (`type = 'ADJUSTMENT'`, lưu `reason_code`, `note`, `actor_id`).
  5. Kiểm tra ngưỡng `low_stock_threshold` để gửi cảnh báo nếu cần.
- **Postconditions**: `On-hand Quantity` cập nhật đúng và có đầy đủ lý do kiểm toán.

### `UC-INV-06`: Kiểm kê kho (`STOCKTAKE`)
- **Actor**: `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`
- **Preconditions**: Không có phiên kiểm kê nào khác đang ở trạng thái `IN_PROGRESS` trùng phạm vi **SKU** trong cùng **Warehouse**.
- **Trigger**: Actor tạo phiên Kiểm kê kho mới.
- **Main Flow**:
  1. Actor tạo phiên kiểm kê (`status = DRAFT`), chọn phạm vi (toàn bộ kho hoặc lọc theo Category/danh sách SKU). Hệ thống chụp số liệu hệ thống hiện tại (`system_on_hand_qty`, `snapshot_version`) làm cơ sở đối chiếu và chuyển phiên sang `IN_PROGRESS`.
  2. Nhân viên kho đếm thực tế và nhập `counted_qty` cho từng **SKU** (hỗ trợ lưu nháp nhiều lần). Hệ thống hiển thị cột chênh lệch `variance = counted_qty - current_on_hand_qty`.
  3. Actor rà soát các dòng có `variance != 0`, nhập ghi chú giải trình cho các dòng lệch và nhấn "Phê duyệt & Cân bằng kho".
  4. Hệ thống mở Database Transaction:
     - Với từng **SKU** có `variance != 0` (sắp xếp `sku_id ASC`): kiểm tra `counted_qty >= current_reserved_qty` và cập nhật `on_hand_qty = counted_qty`, `version = version + 1` (so khớp `version` mới nhất tại bước duyệt).
     - Ghi bút toán `inventory_transactions` (`type = 'STOCKTAKE_ADJUST'`, `reference_type = 'STOCKTAKE'`, `reference_id = stocktake_id`).
  5. Chuyển phiên kiểm kê sang `COMPLETED`, khóa chỉnh sửa vĩnh viễn.
- **Exception Flows**:
  - **E1 (Phát hiện `counted_qty < current_reserved_qty`)**: Chặn duyệt dòng đó, đánh dấu cảnh báo đỏ "Số đếm thực tế nhỏ hơn số lượng đang giữ cho đơn hàng (X chiếc). Cần kiểm tra lại hoặc xử lý đơn hàng liên quan trước khi cân bằng."
  - **E2 (Có giao dịch xuất/nhập xen ngang trong lúc kiểm kê)**: Hệ thống cảnh báo những **SKU** đã thay đổi `version` kể từ lúc chụp phiếu kiểm kê, yêu cầu Actor xác nhận lại `counted_qty` thực tế mới nhất trước khi chốt.
- **Postconditions**: Tồn kho hệ thống khớp với tồn kho vật lý; mọi chênh lệch đều có bút toán giải trình.

### `UC-INV-07`: Hoàn kho khi Giao hàng thất bại hoặc Trả hàng (`RETURN_RESTOCK`)
- **Actor**: `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN`
- **Preconditions**: **Shipment** đã về trạng thái hoàn trả thành công về kho (`returned_to_sender`), HOẶC **Return Request** của **Order** đã được nhận lại hàng vật lý tại kho.
- **Trigger**: Nhân viên kho kiểm tra tình trạng kiện hàng hoàn về và xác nhận kết quả kiểm tra.
- **Main Flow**:
  1. Nhân viên kho đối chiếu từng **SKU** và số lượng trả về, phân loại tình trạng:
     - **Đạt chuẩn bán lại (`RESTOCKABLE`)**: nguyên tem mác, chưa qua sử dụng, không rách bẩn.
     - **Hư hỏng / Không thể bán lại (`DAMAGED`)**: rách, bẩn, mất phụ kiện.
  2. Với số lượng `RESTOCKABLE > 0`: hệ thống cộng `on_hand_qty = on_hand_qty + restock_qty`, `version = version + 1` và ghi bút toán `inventory_transactions` (`type = 'RETURN_RESTOCK'`, `reference_type = 'ORDER'` hoặc `'RETURN_REQUEST'`).
  3. Với số lượng `DAMAGED > 0`: ghi nhận vào bản ghi kiểm tra hàng lỗi (KHÔNG cộng vào `On-hand Quantity` / `Available Quantity` để tránh bán hàng lỗi cho khách tiếp theo).
- **Postconditions**: Chỉ hàng đạt chuẩn mới quay lại `Available Quantity`; có đầy đủ bằng chứng cho bước hoàn tiền (nếu là **Return Request**).

---

## 6. BUSINESS RULES (MODULE 9)

| Mã BR | Quy tắc nghiệp vụ | Nhãn |
| :--- | :--- | :---: |
| `BR-INV-01` | **Bất biến không bán âm**: Trong mọi thời điểm, hệ thống phải đảm bảo đồng thời 3 bất đẳng thức ở cả tầng ứng dụng và tầng DB (`CHECK` constraint): `on_hand_qty >= 0`, `reserved_qty >= 0`, và `on_hand_qty >= reserved_qty`. | `[Confirmed]` |
| `BR-INV-02` | **Không giữ hàng trong Cart**: Thêm **SKU** vào **Cart** tuyệt đối KHÔNG cộng `Reserved Quantity`. Chỉ thực hiện giữ hàng khi **Customer** bấm "Đặt hàng" (tạo **Order**). | `[Confirmed]` |
| `BR-INV-03` | **Thời hạn giữ hàng thanh toán Online = 15 phút**: Mọi bản ghi `stock_reservations` tạo cho đơn thanh toán trực tuyến (ZaloPay) đều có `expires_at = created_at + 15 minutes`. Hết 15 phút chưa có xác nhận thanh toán thì tự động thu hồi. | `[Confirmed]` |
| `BR-INV-04` | **Thứ tự khóa chống Deadlock**: Mọi transaction cập nhật từ 2 **SKU** trở lên (Checkout, Xuất kho, Nhập kho hàng loạt, Kiểm kê) BẮT BUỘC sắp xếp danh sách theo `sku_id ASC` trước khi thực thi câu `UPDATE`. | `[Confirmed]` |
| `BR-INV-05` | **Tính bất biến của Sổ cái (`inventory_transactions`)**: Bảng `inventory_transactions` là **append-only**. Tuyệt đối không có API `UPDATE` hay `DELETE` dòng lịch sử kho. Mọi sai sót nhập liệu phải được sửa bằng một bút toán `ADJUSTMENT` bù trừ mới. | `[Confirmed]` |
| `BR-INV-06` | **Cấm sửa trực tiếp số tồn kho từ Catalog**: Không cho phép sửa trực tiếp con số `on_hand_qty` ở màn hình quản lý Product/Variant; mọi thay đổi số lượng phải đi qua nghiệp vụ kho (`STOCK_IN`, `ADJUSTMENT`, `STOCKTAKE`) để sinh bút toán sổ cái. | `[Confirmed]` |
| `BR-INV-07` | **Idempotency theo Reference**: Không được phép thực hiện `RESERVE`, `STOCK_OUT`, `RELEASE_EXPIRED`, `RELEASE_CANCELLED` hay `RETURN_RESTOCK` quá 1 lần cho cùng một `order_id` / `return_request_id` và cùng một bước chuyển trạng thái (chống trừ kho/hoàn kho kép khi webhook hoặc scheduler/job chạy lặp). | `[Confirmed]` |
| `BR-INV-08` | **Ràng buộc lý do khi Điều chỉnh**: Mọi bút toán `ADJUSTMENT` bắt buộc có `reason_code` thuộc danh mục chuẩn và ghi chú tối thiểu 5 ký tự. | `[Confirmed]` |
| `BR-INV-09` | **Chống spam cảnh báo sắp hết hàng**: Khi `Available Quantity <= low_stock_threshold`, chỉ gửi thông báo cảnh báo **1 lần** (`low_stock_alert_sent = true`). Chỉ reset cờ này về `false` khi `Available Quantity` tăng vượt lên trên `low_stock_threshold` (do nhập kho, hoàn kho hoặc hủy đơn). | `[Assumption]` |
| `BR-INV-10` | **Phân quyền kiểm kê & Không chặn bán hàng toàn kho**: Phiên Kiểm kê không khóa đóng băng toàn bộ cửa hàng; thay vào đó sử dụng Optimistic Locking (`version`) để cảnh báo nếu có đơn hàng phát sinh đúng trên **SKU** đang kiểm kê trước lúc phê duyệt. | `[Assumption]` |
| `BR-INV-11` | **Hàng hoàn hư hỏng không quay lại Available**: Hàng trả về từ giao thất bại hoặc **Return Request** chỉ được cộng vào `On-hand Quantity` sau khi nhân viên kho kiểm tra và xác nhận đạt chuẩn bán lại (`RESTOCKABLE`). | `[Confirmed]` |
| `BR-INV-12` | **Sẵn sàng đa kho (V1.0 dùng 1 kho mặc định)**: Mọi bảng `inventory_items`, `stock_reservations`, `inventory_transactions` đều chứa cột `warehouse_id NOT NULL`. Ở V1.0, mọi thao tác mặc định trỏ tới `Warehouse` có `is_default = true`. | `[Confirmed]` |

---

## 7. VALIDATION RULES (MODULE 9)

| Nghiệp vụ / Trường | Kiểu dữ liệu | Bắt buộc | Giới hạn / Định dạng | Thông báo lỗi chuẩn |
| :--- | :--- | :---: | :--- | :--- |
| `warehouse_id` | UUID | Có | Phải tồn tại và `is_active = true` | "Kho hàng không tồn tại hoặc đang ngừng hoạt động." |
| `sku_id` | UUID | Có | Phải tồn tại trong bảng `product_variants` | "Mã SKU không tồn tại." |
| `STOCK_IN.qty` | Integer | Có | `>= 1` và `<= 100.000` | "Số lượng nhập kho phải từ 1 đến 100.000." |
| `ADJUSTMENT.delta_qty` | Integer | Có | `!= 0`, trị tuyệt đối `<= 100.000`; `on_hand + delta >= reserved` | "Số lượng điều chỉnh không hợp lệ hoặc làm tồn kho nhỏ hơn số lượng đang giữ cho đơn hàng." |
| `ADJUSTMENT.reason_code` | Enum | Có | `DAMAGED`, `LOST`, `FOUND`, `SAMPLE_GIFT`, `DATA_CORRECTION` | "Vui lòng chọn lý do điều chỉnh hợp lệ." |
| `ADJUSTMENT.note` | String | Có | 5–500 ký tự | "Ghi chú điều chỉnh phải từ 5 đến 500 ký tự." |
| `STOCKTAKE.counted_qty` | Integer | Có | `>= 0` và `<= 1.000.000` | "Số lượng kiểm đếm phải là số nguyên không âm." |
| `low_stock_threshold` | Integer | Có | `>= 0` và `<= 10.000` (mặc định `5`) | "Ngưỡng cảnh báo sắp hết hàng phải từ 0 đến 10.000." |
| `expected_version` | Integer | Có (khi sửa thủ công) | `>= 0`, khớp với `inventory_items.version` | "Dữ liệu tồn kho vừa được cập nhật bởi thao tác khác. Vui lòng tải lại trước khi lưu." |

---

## 8. STATE MACHINE — VÒNG ĐỜI GIỮ HÀNG (`stock_reservations`)

```mermaid
stateDiagram-v2
    [*] --> ACTIVE : Checkout Thanh toán Online (ZaloPay) — expires_at = NOW + 15m (+Reserved)
    [*] --> CONFIRMED : Checkout COD thành công (+Reserved)

    ACTIVE --> CONFIRMED : Webhook ZaloPay thanh toán thành công (giữ nguyên Reserved)
    ACTIVE --> EXPIRED : Scheduled job quét quá 15 phút chưa thanh toán (-Reserved, best-effort trên Render Free)
    ACTIVE --> RELEASED : Customer/Admin hủy đơn trước khi thanh toán (-Reserved)

    CONFIRMED --> FULFILLED : Xuất kho bàn giao vận chuyển GHN (-On-hand, -Reserved)
    CONFIRMED --> RELEASED : Hủy đơn trước khi bàn giao vận chuyển (-Reserved)

    EXPIRED --> [*]
    RELEASED --> [*]
    FULFILLED --> [*]
```

*Ghi chú*: Sau trạng thái `FULFILLED` (hàng đã rời kho), nếu phát sinh giao hàng thất bại hoàn về kho hoặc **Return Request** trong 7 ngày đạt chuẩn, hệ thống không đảo ngược bản ghi `stock_reservations` cũ mà tạo bút toán độc lập `RETURN_RESTOCK` (`+On-hand`) trên sổ cái `inventory_transactions`.

---

## 9. EDGE CASES & CÁCH XỬ LÝ CHI TIẾT

### EC-INV-01: Hai Customer bấm đặt mua chiếc cuối cùng vào cùng 1 mili-giây
- **Tình huống**: SKU `ATB01-DEN-M` có `On-hand = 1, Reserved = 0, Available = 1`. Customer A và Customer B cùng nhấn "Đặt hàng" tại thời điểm $t_0$.
- **Cách xử lý**:
  - Cả hai request đều chạy câu `UPDATE inventory_items SET reserved_qty = reserved_qty + 1, version = version + 1 WHERE sku_id = ... AND (on_hand_qty - reserved_qty) >= 1`.
  - PostgreSQL cấp khóa mức hàng (row-level lock) tuần tự cho từng câu `UPDATE`: giả sử Transaction A lấy khóa trước, cập nhật `reserved_qty = 1`, trả về `1 row affected` và commit thành công.
  - Ngay khi A giải phóng khóa, Transaction B đánh giá lại điều kiện `(1 - 1) >= 1` → **FALSE**, trả về `0 rows affected`.
  - Transaction B rollback toàn bộ việc tạo Order và trả mã lỗi `409 Conflict (INSUFFICIENT_STOCK)` kèm thông báo thân thiện: "Sản phẩm Áo thun Basic (Đen - M) vừa hết hàng. Vui lòng kiểm tra lại giỏ hàng."

### EC-INV-02: Thanh toán ZaloPay thành công đúng giây thứ 15 phút 01 khi Reservation vừa bị Scheduled Job chuyển sang `EXPIRED` (Late Payment Race Condition)
- **Tình huống**: Customer mở QR ZaloPay ở phút 14:55, bấm xác nhận thanh toán ở phút 15:00. Đúng phút 15:01, scheduled job vừa quét chuyển `stock_reservations` sang `EXPIRED` và hủy **Order**; 2 giây sau Webhook ZaloPay báo thanh toán thành công (`PAID`). (Trên Render Free, job có thể chạy trễ hơn; kịch bản race condition vẫn áp dụng.)
- **Cách xử lý**:
  1. Webhook handler kiểm tra trạng thái **Order** và `stock_reservations`. Thấy đang là `EXPIRED`/`CANCELLED` nhưng tiền thực tế đã thu thành công.
  2. **Nhánh 1 (Còn hàng để giữ lại)**: Hệ thống thử thực thi lại Atomic Conditional Update giữ hàng cho các **SKU** của đơn này. Nếu thành công (`Available Quantity` vẫn đủ), tạo lại/kích hoạt lại reservation ở trạng thái `CONFIRMED`, khôi phục **Order** sang `CONFIRMED`, gắn **Payment = PAID** và thông báo thành công cho khách.
  3. **Nhánh 2 (Chiếc cuối đã bị khách khác mua mất trong 2 giây đó)**: Tuyệt đối KHÔNG bán âm. Hệ thống vẫn ghi nhận **Payment = PAID** (bảo toàn đối soát tiền thật), giữ **Order = CANCELLED**, gắn cờ cảnh báo khẩn cấp `OVERSOLD_REFUND_REQUIRED` (tạo ticket/thông báo cho `ADMIN` và `CS_STAFF` thực hiện hoàn tiền thủ công có đối soát) + đẩy job `enqueue()` gửi email xin lỗi tự động cho **Customer** qua Brevo và tạo in-app notification.

### EC-INV-03: Hai Order nhiều SKU chồng chéo nhau gây nguy cơ Deadlock
- **Tình huống**: Order 1 mua `{SKU_A, SKU_B}` và Order 2 mua `{SKU_B, SKU_A}` đồng thời.
- **Cách xử lý**: Tuân thủ `BR-INV-04`, luôn sắp xếp danh sách `sku_id` tăng dần (`SKU_A` rồi mới tới `SKU_B`) trước khi chạy `UPDATE` trong transaction. Cả hai đơn cùng xin khóa `SKU_A` trước, loại bỏ 100% nguy cơ circular deadlock.

### EC-INV-04: Hủy đơn, Giao thất bại và Trả hàng (Phân biệt 3 điểm hoàn kho)
- **Hủy đơn trước khi bàn giao vận chuyển** (`Order` chưa `PICKED_UP`, reservation đang `ACTIVE`/`CONFIRMED`): Chỉ giảm `Reserved Quantity` (`RELEASE_CANCELLED`), không đụng vào `On-hand Quantity` vì hàng vẫn đang nằm trong kho.
- **Giao hàng thất bại (khách không nhận / bom hàng)**: Hàng đã từng chạy `STOCK_OUT` (`-On-hand`, `-Reserved`). KHÔNG tự động cộng lại `On-hand` ngay khi GHN báo "giao thất bại" (vì hàng vẫn đang trên xe shipper); chỉ cộng `RETURN_RESTOCK` (`+On-hand`) khi kiện hàng đã thực sự về tới kho và nhân viên kho xác nhận kiểm tra đạt chuẩn.
- **Return Request trong 7 ngày**: Tương tự, chỉ cộng `RETURN_RESTOCK` cho phần số lượng được kho kiểm duyệt đạt chuẩn bán lại (`RESTOCKABLE`); phần hư hỏng ghi nhận riêng, không đưa về `Available Quantity`.

### EC-INV-05: Kiểm kê phát hiện mất hàng khi đang có đơn chờ xuất (`counted_qty < reserved_qty`)
- **Tình huống**: Hệ thống ghi `On-hand = 5, Reserved = 3` (đang có 3 đơn chờ xuất), nhưng nhân viên đếm thực tế trong kho chỉ còn `2` chiếc.
- **Cách xử lý**: Hệ thống chặn không cho duyệt `on_hand_qty = 2` vì vi phạm `on_hand_qty >= reserved_qty` (`BR-INV-01`). Hiển thị cảnh báo rõ danh sách các **Order** đang giữ hàng cho **SKU** đó để `WAREHOUSE_MANAGER` phối hợp với `ORDER_STAFF`/`CS_STAFF` hủy hoặc điều chỉnh tối thiểu 1 đơn hàng trước (hoặc nhập bổ sung hàng) rồi mới chốt kiểm kê.

### EC-INV-06: Hai nhân viên kho cùng điều chỉnh 1 SKU đồng thời
- **Tình huống**: Nhân viên A và Nhân viên B cùng mở màn hình điều chỉnh SKU X lúc `On-hand = 20, version = 10`. A nhập giảm `-2` (hư hỏng) lưu trước → `On-hand = 18, version = 11`. B nhập giảm `-3` (hàng mẫu) bấm lưu sau với `expected_version = 10`.
- **Cách xử lý**: Câu `UPDATE ... WHERE version = 10` của B trả về 0 dòng. Hệ thống trả lỗi `409 Conflict` kèm thông báo số tồn kho vừa thay đổi thành `18` và yêu cầu B xác nhận lại (tránh việc B ghi đè nhầm số cũ).

### EC-INV-07: Scheduled job hết hạn chạy chồng lấn hoặc Webhook GHN gửi trùng lặp
- **Tình huống**: Hai lần chạy scheduler/job hết hạn bị chồng lấn (hoặc retry/duplicate trigger), hoặc GHN gửi Webhook `picked` 2 lần liên tiếp.
- **Cách xử lý**: Mọi bước chuyển trạng thái trên `stock_reservations` đều dùng điều kiện trạng thái cũ (`WHERE status = 'ACTIVE'` khi expire; `WHERE status = 'CONFIRMED'` khi stock-out). Chỉ tác vụ đầu tiên đổi được trạng thái mới được phép cộng/trừ `inventory_items` và ghi `inventory_transactions`; tác vụ thứ hai thấy `0 rows affected` và bỏ qua an toàn.

---

## 10. ACCEPTANCE CRITERIA (GIVEN / WHEN / THEN)

- **AC-INV-01 (Chống bán âm khi 2 người mua chiếc cuối cùng)**:
  - **Given** SKU `ATB01-DEN-M` tại **Warehouse** mặc định có `On-hand = 1, Reserved = 0, Available = 1`,
  - **When** Customer A và Customer B gửi đồng thời 2 yêu cầu đặt mua 1 chiếc SKU `ATB01-DEN-M`,
  - **Then** đúng 1 đơn hàng đặt thành công (`On-hand = 1, Reserved = 1, Available = 0`, có 1 bút toán `RESERVE`), đơn hàng còn lại thất bại với lỗi `INSUFFICIENT_STOCK`, và `Available Quantity` không bao giờ nhỏ hơn `0`.

- **AC-INV-02 (Tự động giải phóng giữ hàng sau 15 phút quá hạn thanh toán ZaloPay)**:
  - **Given** Customer tạo đơn ZaloPay cho 2 chiếc SKU `ATB01-DEN-M` lúc 10:00:00 (`Reserved` tăng thêm 2, `stock_reservations.status = ACTIVE`, `expires_at = 10:15:00`) và không thanh toán,
  - **When** đồng hồ hệ thống sang 10:15:05 và scheduled job giải phóng hết hạn chạy (hoặc chạy bù ngay khi app thức lại trên Render Free),
  - **Then** `stock_reservations.status` chuyển sang `EXPIRED`, `Reserved Quantity` giảm 2, `Available Quantity` tăng lại 2, sổ cái ghi nhận bút toán `RELEASE_EXPIRED`, và **Order** chuyển sang `CANCELLED`.

- **AC-INV-02A (Lazy sweep khi reservation hết hạn nhưng job chưa quét)**:
  - **Given** SKU `ATB01-DEN-M` có `On-hand = 1, Reserved = 1, Available = 0` do reservation `ACTIVE` đã `expires_at < NOW()` nhưng scheduled job chưa chạy,
  - **When** Customer khác gọi API kiểm tra availability/checkout cho SKU này,
  - **Then** hàm/view availability dùng chung phải coi reservation đó là không còn hiệu lực (không chặn availability), cho phép checkout tiếp tục theo rule giữ hàng hiện hành; job cleanup chạy sau đó không được làm sai lệch kết quả.

- **AC-INV-03 (Xuất kho bàn giao vận chuyển không làm sai lệch Available Quantity)**:
  - **Given** SKU `ATB01-DEN-M` có `On-hand = 10, Reserved = 2, Available = 8` (do 1 đơn COD 2 chiếc đang ở `CONFIRMED`),
  - **When** `WAREHOUSE_MANAGER` xác nhận xuất kho bàn giao vận chuyển cho đơn hàng đó,
  - **Then** chỉ số cập nhật thành `On-hand = 8, Reserved = 0, Available = 8`, `stock_reservations.status = FULFILLED`, và sổ cái ghi 1 bút toán `STOCK_OUT` với `qty_change = -2`.

- **AC-INV-04 (Xử lý thanh toán muộn sau khi Reservation hết hạn — hết hàng)**:
  - **Given** đơn ZaloPay cho chiếc cuối cùng vừa bị scheduled job chuyển sang `EXPIRED`, và một khách khác đã kịp mua chiếc cuối đó (`Available = 0`),
  - **When** hệ thống nhận Webhook ZaloPay báo thanh toán thành công cho đơn đã hết hạn,
  - **Then** hệ thống KHÔNG trừ kho âm (`On-hand >= Reserved` vẫn đúng), ghi nhận **Payment = PAID**, giữ **Order = CANCELLED**, gắn cờ `OVERSOLD_REFUND_REQUIRED` và tạo thông báo khẩn cho `ADMIN`/`CS_STAFF` hoàn tiền.

- **AC-INV-05 (Bắt buộc lý do khi Điều chỉnh & Optimistic Locking)**:
  - **Given** `WAREHOUSE_MANAGER` mở màn hình điều chỉnh SKU `ATB01-DEN-M` (`On-hand = 10, version = 4`),
  - **When** `WAREHOUSE_MANAGER` nhập `delta_qty = -1` nhưng để trống `reason_code`,
  - **Then** hệ thống từ chối với lỗi `400 Bad Request`.
  - **And When** trong lúc đó có 1 đơn hàng mới làm tăng `version = 5`, sau đó `WAREHOUSE_MANAGER` nhập đủ lý do và gửi request với `expected_version = 4`,
  - **Then** hệ thống trả về `409 Conflict` yêu cầu tải lại tồn kho mới nhất trước khi xác nhận.

- **AC-INV-06 (Cảnh báo sắp hết hàng không bị spam)**:
  - **Given** SKU `ATB01-DEN-M` có `low_stock_threshold = 5`, `Available = 6`, `low_stock_alert_sent = false`,
  - **When** có đơn hàng đặt mua 2 chiếc làm `Available` giảm xuống `4`,
  - **Then** hệ thống đẩy job gửi đúng 1 cảnh báo cho `WAREHOUSE_MANAGER`/`ADMIN` và đặt `low_stock_alert_sent = true`.
  - **And When** tiếp tục có đơn mua 1 chiếc làm `Available` giảm xuống `3`,
  - **Then** hệ thống KHÔNG gửi thêm email/in-app cảnh báo trùng lặp cho đến khi tồn kho được nhập bổ sung vượt quá `5`.
