# SRS Chi tiết: Module 6 (Order & Return Request)

- **Mã tài liệu**: `SRS-05-ORDER-RETURN`
- **Phiên bản**: `1.1`
- **Ngày cập nhật**: `2026-12-20`
- **Trạng thái**: `Draft for Review`
- **Tài liệu tham chiếu bắt buộc**:
  - [GLOSSARY.md](../GLOSSARY.md) — Chuẩn thuật ngữ domain
  - [ADR-0001](../adr/0001-online-store-scope-and-phased-ai.md) — Online Store In-stock nội địa VN
  - [ADR-0002](../adr/0002-core-domain-policies.md) — Auth bắt buộc khi tạo Order, Kho lai Optimistic/Atomic, giữ hàng 15 phút, ZaloPay/GHN Sandbox qua Adapter, hủy đơn trước bàn giao, trả hàng 7 ngày
  - [ADR-0003](../adr/0003-tech-stack-architecture-and-paas-deployment.md) — Modular Monolith V1.0 demo no-card: Next.js + NestJS + PostgreSQL (Supabase) + Postgres-backed queue (`enqueue()`), Cloudinary, Brevo
  - [spec.md](../spec.md) — Master SRS baseline
  - [03-inventory.md](./03-inventory.md) — Inventory reservation/lazy sweep/availability dùng chung
  - [04-cart-and-promotion.md](./04-cart-and-promotion.md) — Module 5 (Cart) & Module 10 (Promotion / Coupon)

> **Quy ước đánh dấu yêu cầu trong tài liệu**:
> - `[Confirmed]` Yêu cầu đã được chốt qua khảo sát và ADR.
> - `[Assumption]` Giả định nghiệp vụ hợp lý nhằm hoàn thiện đặc tả, cần xác nhận khi triển khai.
> - `[Proposal]` Đề xuất thiết kế tối ưu tính nhất quán dữ liệu và vận hành cho V1.0.

---

## 1. Tổng quan & Phạm vi (Scope)

### 1.1. Mục tiêu
Module 6 là trái tim vận hành của nền tảng Fashion E-commerce, chịu trách nhiệm điều phối toàn bộ vòng đời của **Order** và **Return Request**:
- Tạo **Order** an toàn tuyệt đối (không tin dữ liệu giá/tồn kho từ client, chống bán âm bằng Atomic Conditional Update + Optimistic Locking `version` + DB `CHECK` constraint, giữ hàng 15 phút, áp **Coupon** nguyên tử, đóng băng **Order Snapshot** bất biến).
- Quản lý vòng đời **Order** theo **4 trục trạng thái độc lập** (`order_status`, `payment_status`, `shipment_status`/shipping, `return_status`), tuyệt đối không gộp chung vào 1 cột `status`.
- Xử lý nhất quán luồng hủy **Order** (phân biệt COD vs Thanh toán trực tuyến đã thu tiền) và quy trình **Return Request** trong vòng 7 ngày kể từ khi giao thành công.
- Mọi job nền (hết hạn 15 phút, auto-complete, reconcile) là **best-effort** khi app awake (Render Free); tính đúng đắn dựa trên kiểm tra tại thời điểm đọc/ghi (lazy sweep) và có manual reconcile/admin trigger.

### 1.2. Phân định Phạm vi (In-Scope V1.0 vs Out-of-Scope / V2)

| Hạng mục | Phạm vi V1.0 | Giai đoạn sau (V2) | Phân loại |
| --- | --- | --- | --- |
| Bắt buộc đăng nhập **Customer** khi đặt **Order** (không có Guest Checkout) | **In-Scope** | — | `[Confirmed]` |
| Tạo **Order** từ **Cart** (1 **Warehouse** mặc định, 1 địa chỉ nhận hàng tại Việt Nam) | **In-Scope** | Tách **Order** theo nhiều **Warehouse** (Split Fulfillment) | `[Confirmed]` |
| Giữ tồn kho 15 phút (`stock_reservations`) + scheduled job giải phóng tự động (best-effort) + lazy sweep | **In-Scope** | — | `[Confirmed]` |
| Lưu **Order Snapshot** bất biến (Product/Variant/SKU/ảnh/giá/địa chỉ/Coupon) | **In-Scope** | — | `[Confirmed]` |
| Quản lý **4 trục trạng thái độc lập** + Audit Trail chuyển trạng thái | **In-Scope** | — | `[Confirmed]` |
| Thanh toán COD & ZaloPay Sandbox qua `PaymentGatewayAdapter` | **In-Scope** | VNPay, MoMo, chuyển khoản VietQR tự động | `[Confirmed]` |
| Vận chuyển GHN Sandbox qua `ShippingCarrierAdapter` & Webhook idempotent | **In-Scope** | GHTK, Viettel Post | `[Confirmed]` |
| Hủy **Order** trước khi bàn giao vận chuyển (`PICKED_UP`) + hoàn kho + hoàn lượt **Coupon** + kích hoạt hoàn tiền/refund flow | **In-Scope** | — | `[Confirmed]` |
| **Return Request** trong vòng 7 ngày sau `DELIVERED` (trả hàng hoàn tiền toàn phần hoặc một phần) | **In-Scope** | Đổi size 2 chiều tự động (tạo **Order** đối ứng) | `[Confirmed]` |
| Pre-order / Đặt hàng trước khi chưa có tồn kho | **Out-of-Scope** | V2+ | `[Confirmed]` |

---

## 2. Actors & Ma trận phân quyền (RBAC Matrix)

| Chức năng / Thao tác | `CUSTOMER` | `CS_STAFF` | `ORDER_STAFF` | `WAREHOUSE_MANAGER` | `ADMIN` | `SUPER_ADMIN` | `SYSTEM` (Job/Webhook) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Tạo **Order** mới (Checkout) | Có | Không | Không | Không | Không | Không | Không |
| Xem danh sách & chi tiết **Order** | Chỉ của mình | Tất cả | Tất cả | Đơn cần xuất/nhập | Tất cả | Tất cả | — |
| Xác nhận **Order** (`PENDING_CONFIRMATION` → `CONFIRMED`) | Không | Không | Có | Không | Có | Có | Có (auto khi Online `PAID`) |
| Chuyển đóng gói (`CONFIRMED` → `PACKING`) | Không | Không | Có | Có | Có | Có | Không |
| Tạo **Shipment** (vận đơn GHN) & đánh dấu bàn giao (`PICKED_UP`) | Không | Không | Có (tạo vận đơn) | Có (bàn giao & xuất kho) | Có | Có | Có (Webhook GHN/reconcile) |
| Cập nhật trạng thái giao hàng từ đơn vị vận chuyển | Không | Không | Xem | Xem | Có (ghi đè khẩn cấp) | Có | Có (Webhook GHN/reconcile) |
| Chuyển `DELIVERED` → `COMPLETED` | Không | Không | Không | Không | Không | Không | Có (scheduler best-effort sau `return_window_days`) |
| Tự hủy **Order** trước khi đóng gói/bàn giao | Có (đơn của mình, chỉ đến `CONFIRMED`) | Không | Không | Không | Không | Không | Có (hết hạn 15 phút) |
| Hủy **Order** từ Backoffice (có lý do bắt buộc) | Không | Không | Có (trước `PICKED_UP`, kể cả `PACKING`) | Không | Có | Có | Không |
| Gửi **Return Request** trong 7 ngày sau `DELIVERED` | Có (đơn của mình) | Không | Không | Không | Không | Không | Không |
| Duyệt (`APPROVED`) / Từ chối (`REJECTED`) **Return Request** | Không | Có | Không | Không | Có | Có | Không |
| Xác nhận nhận hàng hoàn (`ITEM_RECEIVED`) & Kiểm định nhập kho | Không | Không | Không | Có | Có | Có | Không |
| Xác nhận hoàn tiền (`REFUND_PENDING` → `REFUNDED`/`PARTIALLY_REFUNDED`) | Không | Không | Không | Không | Có | Có | Có (Webhook Refund) |

---

## 3. Kiến trúc 4 trục trạng thái độc lập (4-Axis State Model)

Hệ thống **tuyệt đối không gộp** toàn bộ trạng thái vào một cột `status` duy nhất. Mỗi **Order** sở hữu đồng thời 4 trục trạng thái độc lập, phản ánh chính xác 4 khía cạnh nghiệp vụ:

1. **`order_status`** — Vòng đời xử lý tổng thể của **Order**
2. **`payment_status`** — Nghĩa vụ và kết quả thu/hoàn tiền của **Payment**
3. **`shipment_status`** (shipping) — Hành trình vật lý của **Shipment**
4. **`return_status`** — Vòng đời xử lý **Return Request** sau giao hàng

---

### 3.1. Trục 1: `order_status` (Trạng thái xử lý Order)

- `PENDING_PAYMENT`: **Order** chọn thanh toán trực tuyến đã tạo và giữ kho 15 phút, đang chờ cổng thanh toán xác nhận.
- `PENDING_CONFIRMATION`: **Order** COD vừa tạo (hoặc **Order** Online cần kiểm duyệt thủ công), đang chờ `ORDER_STAFF` xác nhận.
- `CONFIRMED`: **Order** đã được xác nhận hợp lệ (tự động với Online đã `PAID`, hoặc nhân viên xác nhận với COD), sẵn sàng đưa vào kho đóng gói.
- `PACKING`: Kho đang lấy hàng, kiểm đếm, đóng gói và chuẩn bị bàn giao cho đơn vị vận chuyển.
- `DELIVERED`: Đơn vị vận chuyển xác nhận giao hàng thành công cho **Customer** (bắt đầu tính mốc 7 ngày cho **Return Request**).
- `COMPLETED`: **Order** hoàn tất vĩnh viễn (sau `return_window_days` ngày từ `DELIVERED` không có **Return Request** đang mở, hoặc **Return Request** bị đóng từ chối/quá hạn hợp lệ).
- `CANCELLED`: **Order** đã bị hủy (hết hạn thanh toán 15 phút, khách hủy, nhân viên hủy, hoặc giao thất bại hoàn hàng về kho).

> **Quy ước V1.0:** Không dùng `SHIPPED` trong `order_status`. Trạng thái vận chuyển dùng `shipment_status`. `order_status=DELIVERED` chỉ được set bởi event shipment delivered (webhook/reconcile/admin có audit).

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT : Tạo Order Online (ZaloPay)
    [*] --> PENDING_CONFIRMATION : Tạo Order COD

    PENDING_PAYMENT --> CONFIRMED : Payment PAID (Webhook/Reconcile)
    PENDING_PAYMENT --> CANCELLED : Hết hạn 15 phút / Khách hủy / Payment EXPIRED|FAILED

    PENDING_CONFIRMATION --> CONFIRMED : ORDER_STAFF xác nhận
    PENDING_CONFIRMATION --> CANCELLED : Khách hủy / Nhân viên hủy

    CONFIRMED --> PACKING : Bắt đầu đóng gói
    CONFIRMED --> CANCELLED : Khách hủy (chưa PICKED_UP) / Nhân viên hủy

    PACKING --> CANCELLED : Staff hủy trước PICKED_UP (sau khi hủy vận đơn nếu có)
    PACKING --> DELIVERED : Shipment DELIVERED

    DELIVERED --> COMPLETED : Qua return_window_days và không có Return Request mở
    COMPLETED --> [*]
    CANCELLED --> [*]
```

---

### 3.2. Trục 2: `payment_status` (Trạng thái Payment)

- `UNPAID`: Chưa thanh toán (mặc định với **Order** COD trước khi thu tiền COD thành công).
- `PENDING`: Đã khởi tạo giao dịch tại cổng thanh toán (ZaloPay) và đang chờ kết quả.
- `PAID`: Đã thu đủ 100% giá trị **Order** (qua Webhook/Reconcile ZaloPay thành công; hoặc COD khi `shipment_status = DELIVERED` và đã xác nhận thu hộ COD).
- `FAILED`: Giao dịch thanh toán trực tuyến thất bại do cổng thanh toán / người dùng hủy tại cổng / lỗi kỹ thuật xác minh.
- `EXPIRED`: Giao dịch thanh toán trực tuyến quá hạn 15 phút chưa `PAID`.
- `REFUND_PENDING`: Đã phát sinh nghĩa vụ hoàn tiền (hủy **Order** đã `PAID` trước bàn giao, giao thất bại hoàn kho đơn đã `PAID`, late payment sau khi order đã hủy, hoặc **Return Request** đã chốt hoàn tiền) và đang chờ xử lý.
- `REFUNDED`: Đã hoàn trả toàn bộ 100% số tiền phải hoàn.
- `PARTIALLY_REFUNDED`: Đã hoàn trả một phần giá trị **Order**.

```mermaid
stateDiagram-v2
    [*] --> UNPAID : Tạo Order COD
    [*] --> PENDING : Tạo Order Online (ZaloPay)

    UNPAID --> PAID : COD DELIVERED và xác nhận thu hộ
    UNPAID --> [*] : Order COD bị hủy trước khi giao

    PENDING --> PAID : Webhook/Reconcile thành công
    PENDING --> FAILED : Cổng báo thất bại / user cancel
    PENDING --> EXPIRED : Quá 15 phút + chưa PAID (query lần cuối)

    PAID --> REFUND_PENDING : Hủy sau PAID / giao thất bại hoàn kho / late payment / return refund
    REFUND_PENDING --> REFUNDED : Hoàn toàn bộ thành công
    REFUND_PENDING --> PARTIALLY_REFUNDED : Hoàn một phần thành công
    REFUND_PENDING --> PAID : Refund thất bại (giữ để retry/manual)

    FAILED --> [*]
    EXPIRED --> [*]
    REFUNDED --> [*]
    PARTIALLY_REFUNDED --> [*]
```

---

### 3.3. Trục 3: `shipment_status` (Trạng thái vận chuyển Shipment)

- `NOT_CREATED`: Chưa tạo vận đơn trên đơn vị vận chuyển (GHN).
- `READY_TO_PICK`: Đã tạo vận đơn thành công, đang chờ shipper đến **Warehouse** lấy hàng.
- `PICKED_UP`: Shipper đã lấy kiện hàng khỏi **Warehouse** (mốc khóa customer self-cancel; từ thời điểm này chỉ xử lý qua vận hành/return flow).
- `IN_TRANSIT`: Kiện hàng đang luân chuyển qua các bưu cục/trung tâm khai thác.
- `OUT_FOR_DELIVERY`: Shipper đang đi giao hàng cho **Customer**.
- `DELIVERED`: Giao hàng thành công cho **Customer**.
- `DELIVERY_FAILED`: Giao hàng thất bại (khách không nghe máy, sai địa chỉ, từ chối nhận hàng).
- `RETURNING`: Đơn vị vận chuyển đang hoàn kiện hàng về lại **Warehouse**.
- `RETURNED`: **Warehouse** đã nhận lại kiện hàng hoàn từ đơn vị vận chuyển.

```mermaid
stateDiagram-v2
    [*] --> NOT_CREATED : Tạo Order

    NOT_CREATED --> READY_TO_PICK : Tạo vận đơn GHN
    READY_TO_PICK --> NOT_CREATED : Hủy vận đơn trước khi lấy hàng
    READY_TO_PICK --> PICKED_UP : Shipper đã lấy hàng

    PICKED_UP --> IN_TRANSIT : Kiện hàng rời kho phân loại
    IN_TRANSIT --> OUT_FOR_DELIVERY : Shipper đang đi giao
    OUT_FOR_DELIVERY --> DELIVERED : Giao thành công

    OUT_FOR_DELIVERY --> DELIVERY_FAILED : Giao thất bại
    DELIVERY_FAILED --> OUT_FOR_DELIVERY : Giao lại (tối đa 3 lần)
    DELIVERY_FAILED --> RETURNING : Hết lượt giao / Khách từ chối nhận

    RETURNING --> RETURNED : Warehouse nhận lại kiện hàng hoàn

    DELIVERED --> [*]
    RETURNED --> [*]
```

---

### 3.4. Trục 4: `return_status` (Trạng thái Return Request)

- `NONE`: **Order** chưa có **Return Request** nào.
- `REQUESTED`: **Customer** đã gửi **Return Request** (trong `return_window_days` sau `DELIVERED`), chờ `CS_STAFF`/`ADMIN` thẩm định.
- `APPROVED`: `CS_STAFF`/`ADMIN` đã duyệt yêu cầu, gửi hướng dẫn gửi hàng hoàn về **Warehouse**.
- `RETURN_SHIPPING`: **Customer** đã gửi hàng hoàn (tracking optional).
- `REJECTED`: Yêu cầu bị từ chối (lý do bắt buộc) hoặc quá hạn gửi hàng hoàn.
- `ITEM_RECEIVED`: `WAREHOUSE_MANAGER` đã nhận và kiểm định (RESELLABLE/DAMAGED).
- `REFUND_PENDING`: Đã chốt số tiền hoàn, chờ refund xử lý.
- `REFUNDED`: Đã hoàn tiền xong (toàn phần hoặc một phần ở trục payment).
- `CANCELLED_BY_CUSTOMER`: **Customer** hủy request trước khi được duyệt.

```mermaid
stateDiagram-v2
    [*] --> NONE : Tạo Order
    NONE --> REQUESTED : Customer gửi Return Request (trong return_window_days sau DELIVERED)
    REQUESTED --> APPROVED : CS_STAFF / ADMIN duyệt
    REQUESTED --> REJECTED : CS_STAFF / ADMIN từ chối
    REQUESTED --> CANCELLED_BY_CUSTOMER : Customer hủy request
    APPROVED --> RETURN_SHIPPING : Customer gửi hàng hoàn
    APPROVED --> ITEM_RECEIVED : Kho nhận trực tiếp
    APPROVED --> REJECTED : Quá hạn gửi hàng hoàn / hàng không hợp lệ
    RETURN_SHIPPING --> ITEM_RECEIVED : Kho nhận & kiểm định
    ITEM_RECEIVED --> REFUND_PENDING : Chốt số tiền hoàn
    REFUND_PENDING --> REFUNDED : Hoàn tiền thành công
    REFUND_PENDING --> ITEM_RECEIVED : Refund thất bại (retry/manual)
    CANCELLED_BY_CUSTOMER --> [*]
    REJECTED --> [*]
    REFUNDED --> [*]
```

---

### 3.5. Bảng Ma trận chuyển trạng thái hợp lệ (Transition Matrix) & Đồng bộ chéo 4 trục

#### A. Transition Matrix cho `order_status`

| Từ trạng thái | Sang trạng thái | Actor được phép | Điều kiện tiên quyết | Tác động chéo (Trục khác / Kho / Coupon) |
| --- | --- | --- | --- | --- |
| `PENDING_PAYMENT` | `CONFIRMED` | `SYSTEM` (Webhook/Reconcile/Admin) | `payment_status` → `PAID`, reservation còn hiệu lực/chưa bị hủy | Giữ nguyên `Reserved Quantity` chờ xuất kho; `stock_reservations.status = CONFIRMED` |
| `PENDING_PAYMENT` | `CANCELLED` | `CUSTOMER`, `SYSTEM` (scheduler timeout best-effort/manual), `ADMIN` | Chưa `PAID` | `payment_status` → `EXPIRED`/`FAILED` theo nguyên nhân; giải phóng reservation; hoàn lượt **Coupon** |
| `PENDING_CONFIRMATION` | `CONFIRMED` | `ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN` | Đơn COD hợp lệ | Giữ nguyên reservation `CONFIRMED`; tạo in-app cho customer (không email riêng) |
| `PENDING_CONFIRMATION` | `CANCELLED` | `CUSTOMER`, `ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN` | `shipment_status = NOT_CREATED` | Giải phóng reservation; hoàn lượt **Coupon** |
| `CONFIRMED` | `PACKING` | `ORDER_STAFF`, `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN` | Đã xác nhận | Chuẩn bị đóng gói/tạo vận đơn |
| `CONFIRMED` | `CANCELLED` | `CUSTOMER` (self-cancel), `ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN` | `shipment_status` ∈ `{NOT_CREATED, READY_TO_PICK}` và chưa `PICKED_UP` | Hủy vận đơn GHN nếu `READY_TO_PICK`; giải phóng reservation; hoàn lượt **Coupon**; nếu `PAID` -> `REFUND_PENDING` |
| `PACKING` | `CANCELLED` | `ORDER_STAFF`, `ADMIN`, `SUPER_ADMIN` | `shipment_status` ∈ `{NOT_CREATED, READY_TO_PICK}` và chưa `PICKED_UP` | Chỉ staff được hủy; hủy vận đơn GHN nếu có; giải phóng reservation; hoàn lượt **Coupon**; nếu `PAID` -> `REFUND_PENDING` |
| `PACKING` | `DELIVERED` | `SYSTEM` (Webhook/Reconcile/Admin có audit) | `shipment_status = DELIVERED` | Ghi `delivered_at`; COD chuyển `payment_status=PAID` khi thu hộ xác nhận; mở review/return window |
| `DELIVERED` | `COMPLETED` | `SYSTEM` (scheduler best-effort/manual trigger) | `now() > delivered_at + return_window_days` và không có Return Request đang mở | Đóng quyền tạo Return Request mới; giữ snapshot/audit |

#### B. Transition Matrix tóm tắt cho `return_status`

| Từ trạng thái | Sang trạng thái | Actor được phép | Điều kiện tiên quyết | Tác động chéo |
| --- | --- | --- | --- | --- |
| `NONE` | `REQUESTED` | `CUSTOMER` | `order_status = DELIVERED` và `now() <= delivered_at + return_window_days` | Tạm chặn auto-complete; tạo request trả hàng |
| `REQUESTED` | `APPROVED` | `CS_STAFF`, `ADMIN`, `SUPER_ADMIN` | Lý do & minh chứng đạt chính sách | Gửi hướng dẫn gửi hàng hoàn (hạn gửi cấu hình `return_ship_back_days`, mặc định 7) |
| `REQUESTED` | `REJECTED` | `CS_STAFF`, `ADMIN`, `SUPER_ADMIN` | Phải nhập `rejection_reason` rõ ràng | Thông báo từ chối; nếu quá `return_window_days` và không còn request mở thì eligible auto-complete |
| `REQUESTED` | `CANCELLED_BY_CUSTOMER` | `CUSTOMER` | Request chưa được duyệt | Đóng request; order quay lại điều kiện auto-complete |
| `APPROVED` | `RETURN_SHIPPING` | `CUSTOMER`/`SYSTEM` (ghi nhận) | Khách đã gửi hàng hoàn | Theo dõi kiện hoàn (optional tracking) |
| `APPROVED` | `REJECTED` | `ADMIN`, `SUPER_ADMIN`, `SYSTEM` | Quá hạn gửi hàng hoàn / hàng không hợp lệ | Ghi lý do, không hoàn tiền |
| `RETURN_SHIPPING` | `ITEM_RECEIVED` | `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN` | Kho nhận hàng và kiểm định từng dòng | `RESELLABLE` -> nhập lại kho; `DAMAGED` -> không nhập bán lại |
| `APPROVED` | `ITEM_RECEIVED` | `WAREHOUSE_MANAGER`, `ADMIN`, `SUPER_ADMIN` | Kho nhận hàng trực tiếp | Tương tự kiểm định |
| `ITEM_RECEIVED` | `REFUND_PENDING` | `SYSTEM`/`ADMIN` | Đã chốt số tiền hoàn | Tạo/cập nhật refund record |
| `REFUND_PENDING` | `REFUNDED` | `ADMIN`, `SUPER_ADMIN`, `SYSTEM` (nếu có webhook/refund API) | Hoàn tiền thành công | Cập nhật `payment_status` -> `REFUNDED` hoặc `PARTIALLY_REFUNDED` |
| `REFUND_PENDING` | `ITEM_RECEIVED` | `ADMIN` | Refund thất bại cần retry | Giữ audit, cho retry/manual |
| `CANCELLED_BY_CUSTOMER` | [*] | - | - | Terminal cho request |
| `REJECTED` | [*] | - | - | Terminal cho request |
| `REFUNDED` | [*] | - | - | Terminal cho request |

---

## 4. Danh sách Functional Requirements (FR-ORD)

### 4.1. Nhóm Tạo Order (Checkout)
| Mã FR | Tên yêu cầu | Mô tả chi tiết | Phân loại |
| --- | --- | --- | --- |
| `FR-ORD-01` | Khởi tạo phiên đặt **Order** & Tính phí vận chuyển | Yêu cầu **Customer** đã đăng nhập (chuyển hướng đăng nhập nếu chưa xác thực). **Customer** chọn địa chỉ giao hàng (tỉnh/thành, quận/huyện, phường/xã chuẩn GHN), phương thức thanh toán (`COD` hoặc `ZALOPAY`), **Coupon** (tùy chọn) và ghi chú. Hệ thống gọi `ShippingCarrierAdapter.calculateFee()` để tính `shipping_fee` thời gian thực. | `[Confirmed]` |
| `FR-ORD-02` | Re-validate toàn bộ dữ liệu phía Server | Khi **Customer** bấm "Đặt hàng", Server **tuyệt đối không tin** `price`, `discount`, `shipping_fee`, `total` gửi từ client. Server đọc trực tiếp từ DB để kiểm tra: **Product** đang mở bán, **SKU** đang hoạt động, `sale_price` mới nhất, `Available Quantity >= quantity`, và tính lại `shipping_fee` + **Coupon**. Nếu giá thay đổi so với giá hiển thị trên màn hình Checkout của khách (`expected_total != server_total`), từ chối tạo đơn kèm dữ liệu giá mới để khách xác nhận lại. | `[Confirmed]` |
| `FR-ORD-03` | Khóa tồn kho 15 phút (Atomic Reservation) | Trong DB Transaction tạo **Order**, kiểm tra availability bằng hàm/view dùng chung (lazy sweep reservation hết hạn), rồi khóa tồn kho cho từng **SKU** bằng **Atomic Conditional Update** (`UPDATE inventory_items SET reserved_quantity = reserved_quantity + :qty, version = version + 1 WHERE warehouse_id = :wh AND sku_id = :sku AND (on_hand_quantity - reserved_quantity) >= :qty`) kết hợp DB `CHECK` + Optimistic Locking. Tạo `stock_reservations` có `expires_at = now() + 15 minutes` cho online pending-payment; COD tạo reservation `CONFIRMED` (không hết hạn 15 phút bởi timeout thanh toán). | `[Confirmed]` |
| `FR-ORD-04` | Áp **Coupon** nguyên tử & Lưu **Order Snapshot** bất biến | Gọi `UC-PROMO-04` (Atomic Consume **Coupon**) trong cùng DB Transaction. Đồng thời lưu cố định **Order Snapshot** gồm: `order_lines` (`product_id`, `product_name`, `variant_name`, `sku_code`, `thumbnail_url`, `original_price`, `sale_price`, `quantity`, `allocated_discount`), `shipping_address_snapshot` (họ tên, SĐT, địa chỉ đầy đủ, mã địa giới GHN), `coupon_snapshots` (mã, loại, giá trị giảm) để mọi thay đổi Catalog/địa chỉ sau này không làm biến dạng lịch sử **Order**. | `[Confirmed]` |
| `FR-ORD-05` | Khởi tạo thanh toán COD vs ZaloPay Sandbox | - Nếu chọn `COD`: tạo **Order** với `order_status = PENDING_CONFIRMATION`, `payment_status = UNPAID`, `shipment_status = NOT_CREATED`, `return_status = NONE`; reservation `CONFIRMED`.<br>- Nếu chọn `ZALOPAY`: tạo **Order** với `order_status = PENDING_PAYMENT`, `payment_status = PENDING`, `shipment_status = NOT_CREATED`, `return_status = NONE`, gọi `PaymentGatewayAdapter.createPaymentIntent()`/URL, reservation `ACTIVE` hết hạn 15 phút. Cả 2 phương thức đều gửi email `order.created` sau commit. | `[Confirmed]` |
| `FR-ORD-06` | Tự động hủy & giải phóng kho sau 15 phút (best-effort + lazy sweep) | Scheduled job Postgres-backed (mục tiêu mỗi 1 phút khi app awake) quét `stock_reservations` `ACTIVE` quá hạn gắn **Order** `PENDING_PAYMENT`. Trước khi hủy, gọi `PaymentGatewayAdapter.queryStatus()` lần cuối; nếu chưa thanh toán thì chuyển `order_status = CANCELLED`, `payment_status = EXPIRED`, release reservation, hoàn lượt **Coupon** qua event/transaction. Khi app ngủ (Render Free) job có thể trễ; khi có request/reconcile/health/manual trigger phải quét bù. Lazy sweep tại checkout/read availability vẫn phải coi reservation quá hạn là không còn hiệu lực. | `[Confirmed]` |

### 4.2. Nhóm Vận hành & Theo dõi Order
| Mã FR | Tên yêu cầu | Mô tả chi tiết | Phân loại |
| --- | --- | --- | --- |
| `FR-ORD-07` | Tra cứu, lọc & Xem chi tiết **Order** | **Customer** xem danh sách **Order** của mình (lọc theo trạng thái, tìm theo mã đơn/`order_code`), xem đầy đủ 4 trạng thái, timeline vận chuyển và **Order Snapshot**. Backoffice lọc theo `order_status`, `payment_status`, `shipment_status`, `return_status`, khoảng ngày, phương thức thanh toán, SĐT/mã đơn. | `[Confirmed]` |
| `FR-ORD-08` | Xác nhận & Đóng gói **Order** | `ORDER_STAFF`/`ADMIN` xác nhận **Order** COD (`PENDING_CONFIRMATION` → `CONFIRMED`) và chuyển sang đóng gói (`CONFIRMED` → `PACKING`), hỗ trợ in phiếu đóng gói (Packing Slip). Bước xác nhận chỉ hiện in-app/audit, không gửi email riêng "order confirmed" ở V1.0. | `[Confirmed]` |
| `FR-ORD-09` | Tạo **Shipment** (vận đơn GHN) & Xuất kho khi bàn giao | Gọi `ShippingCarrierAdapter.createShipment()` để tạo vận đơn GHN (`shipment_status = READY_TO_PICK`), lưu `tracking_code`. Khi shipper lấy hàng (`PICKED_UP` từ Webhook GHN hoặc reconcile/admin action có audit), thực hiện xuất kho nguyên tử: giảm `On-hand Quantity` và giảm `Reserved Quantity` tương ứng, ghi stock movement `SALE_OUT`. `order_status` giữ `PACKING` (không có `SHIPPED`) cho đến khi `shipment_status=DELIVERED`. | `[Confirmed]` |
| `FR-ORD-10` | Đồng bộ Webhook vận chuyển & Xử lý giao thất bại | Nhận Webhook từ GHN (xác thực token/chữ ký theo cấu hình + idempotency theo provider+event/dedupe key), cập nhật `shipment_status` (`IN_TRANSIT` → `OUT_FOR_DELIVERY` → `DELIVERED` hoặc `DELIVERY_FAILED` → `RETURNING` → `RETURNED`). Khi `DELIVERED`: set `order_status=DELIVERED`, `delivered_at`, nếu COD thì `payment_status=PAID` khi thu hộ thành công. Khi `RETURNED`: đánh dấu cần kiểm kho hoàn; không tự cộng bán lại khi chưa kiểm định. Webhook có thể miss trên Render Free nên phải có manual sync/reconcile. | `[Confirmed]` |
| `FR-ORD-11` | Hoàn tất **Order** tự động sau cửa sổ trả hàng | Scheduled job best-effort (và manual trigger) chuyển các **Order** có `order_status = DELIVERED`, không có **Return Request** đang mở (`return_status` là `NONE`/`REJECTED`/`CANCELLED_BY_CUSTOMER` theo rule), và `now() > delivered_at + return_window_days` sang `COMPLETED`. `return_window_days` mặc định 7, cấu hình trong settings và dùng chung cho rule tạo Return Request. | `[Confirmed]` |
| `FR-ORD-12` | Lịch sử trạng thái (Order Audit Trail) | Mọi lần thay đổi trên bất kỳ trục nào trong 4 trục trạng thái đều ghi vào bảng `order_status_histories` gồm: `axis`, `from_status`, `to_status`, `actor_type/id/role`, `reason`, `metadata`, `created_at`. Bao gồm cả action manual reconcile/admin override. | `[Confirmed]` |

### 4.3. Nhóm Hủy Order
| Mã FR | Tên yêu cầu | Mô tả chi tiết | Phân loại |
| --- | --- | --- | --- |
| `FR-ORD-13` | **Customer** tự hủy **Order** | Cho phép **Customer** tự hủy **Order** của mình kèm lý do hủy khi `order_status` ∈ `{PENDING_PAYMENT, PENDING_CONFIRMATION, CONFIRMED}` VÀ `shipment_status = NOT_CREATED`. Khi đã tạo vận đơn (`READY_TO_PICK` trở đi) hoặc đã `PACKING`, customer không tự hủy (phải liên hệ staff; staff chỉ hủy khi chưa `PICKED_UP` và gọi hủy vận đơn GHN thành công). | `[Confirmed]` |
| `FR-ORD-14` | Backoffice hủy **Order** & Chuỗi bồi hoàn | Cho phép `ORDER_STAFF`/`ADMIN`/`SUPER_ADMIN` hủy **Order** trước khi `PICKED_UP` (kể cả `PACKING`, có lý do bắt buộc). Chuỗi bồi hoàn nguyên tử/best-effort có kiểm soát: (1) hủy vận đơn GHN nếu `READY_TO_PICK`, (2) giải phóng reservation chưa fulfill, (3) hoàn lượt **Coupon**, (4) nếu `payment_status = PAID` -> `REFUND_PENDING` + tạo refund record/workflow. Nếu hủy GHN fail do đã picked thì dừng và đồng bộ trạng thái thực tế. | `[Confirmed]` |

### 4.4. Nhóm Trả hàng hoàn tiền (Return Request)
| Mã FR | Tên yêu cầu | Mô tả chi tiết | Phân loại |
| --- | --- | --- | --- |
| `FR-ORD-15` | Tạo **Return Request** trong vòng 7 ngày | Trong vòng 7 ngày kể từ `delivered_at`, **Customer** được tạo tối đa 1 **Return Request** cho **Order** (trả toàn bộ hoặc chọn từng dòng **SKU** và số lượng trả `<= quantity`), bắt buộc chọn lý do, mô tả chi tiết, tải lên 1–5 ảnh (hoặc video ngắn) minh chứng tình trạng hàng, và cung cấp thông tin nhận hoàn tiền (nếu **Order** gốc là COD). | `[Confirmed]` |
| `FR-ORD-16` | Thẩm định & Phê duyệt **Return Request** | `CS_STAFF`/`ADMIN` xem hồ sơ minh chứng, đối chiếu **Order Snapshot** và lịch sử giao hàng, sau đó chọn `APPROVED` (kèm địa chỉ **Warehouse** nhận hàng hoàn và hạn gửi 7 ngày) hoặc `REJECTED` (kèm lý do bắt buộc). | `[Confirmed]` |
| `FR-ORD-17` | Tiếp nhận & Kiểm định hàng hoàn tại **Warehouse** | Khi kiện hàng hoàn về tới **Warehouse**, `WAREHOUSE_MANAGER` mở **Return Request** đang `APPROVED`, kiểm tra từng **SKU** trả về và phân loại tình trạng: `RESELLABLE` (nguyên vẹn, đủ tem mác → cộng lại `On-hand Quantity` qua stock movement `RETURN_IN`) hoặc `DAMAGED` (lỗi sản xuất/hư hỏng → ghi nhận kho lỗi, **không** cộng lại `Available Quantity`). Chuyển `return_status = ITEM_RECEIVED`. | `[Confirmed]` |
| `FR-ORD-18` | Kích hoạt & Xác nhận hoàn tiền | Ngay khi `return_status = ITEM_RECEIVED`, hệ thống tự động tính `refund_amount` dựa trên giá trị thực trả (sau khi trừ `allocated_discount` pro-rata), chuyển `payment_status = REFUND_PENDING`. `ADMIN`/`SUPER_ADMIN` thực hiện hoàn tiền (qua `PaymentGatewayAdapter.refund()` cho ZaloPay hoặc chuyển khoản ngân hàng cho COD) và xác nhận `return_status = REFUNDED`, đồng thời cập nhật `payment_status` thành `REFUNDED` (hoặc `PARTIALLY_REFUNDED`). | `[Confirmed]` |

---

## 5. Use Case Specifications (Module 6 — Order & Return Request)

### UC-ORD-01: Tạo Order mới (Checkout — COD & ZaloPay Online)
- **Actor**: `CUSTOMER`.
- **Preconditions**:
  - **Customer** đã đăng nhập hợp lệ.
  - Có ít nhất 1 dòng **SKU** hợp lệ được chọn từ **Cart**.
  - **Customer** có ít nhất 1 địa chỉ giao hàng hợp lệ tại Việt Nam.
- **Trigger**: **Customer** điền đủ thông tin tại trang đặt **Order** và nhấn "Đặt hàng".
- **Main Flow**:
  1. Client gửi yêu cầu tạo **Order** kèm `idempotency_key` (UUIDv4 sinh cho phiên bấm nút), danh sách `(sku_id, quantity)`, `expected_total`, `address_id`, `payment_method` (`COD` | `ZALOPAY`), `coupon_codes[]`, `note`.
  2. Hệ thống kiểm tra `idempotency_key` trong DB (bảng idempotency key / unique constraint theo scope customer+key): nếu đã xử lý thành công trước đó, trả về chính **Order** đã tạo (chống tạo đơn trùng).
  3. Hệ thống đọc dữ liệu mới nhất từ DB cho toàn bộ **SKU** được chọn và địa chỉ nhận hàng; gọi `ShippingCarrierAdapter.calculateFee()` lấy `shipping_fee` thực tế.
  4. Hệ thống kiểm tra trạng thái bán của từng **Product**/**SKU** và tính lại `subtotal`, `discount_amount`, `shipping_discount`, `grand_total`. Nếu `grand_total != expected_total` → dừng và trả về mã lỗi `PRICE_CHANGED` kèm bảng giá mới để **Customer** xác nhận lại.
  5. Hệ thống mở **Database Transaction**:
     - **Bước 5a (Khóa tồn kho nguyên tử)**: Sắp xếp các `sku_id` theo thứ tự tăng dần (tránh deadlock khi nhiều đơn cùng mua nhiều SKU giao nhau), thực thi Atomic Conditional Update tăng `reserved_quantity` kèm kiểm tra `(on_hand_quantity - reserved_quantity) >= qty` và tạo `stock_reservations` (`expires_at = now() + 15m`). Nếu bất kỳ **SKU** nào có `affected_rows == 0` → Rollback toàn bộ Transaction và trả lỗi `INSUFFICIENT_STOCK` kèm danh sách **SKU** thiếu hàng.
     - **Bước 5b (Áp Coupon nguyên tử)**: Nếu có **Coupon**, gọi `UC-PROMO-04` tăng `used_count` nguyên tử và ghi `coupon_usages`. Nếu thất bại → Rollback toàn bộ Transaction.
     - **Bước 5c (Lưu Order & Order Snapshot)**: Tạo bản ghi `orders` (sinh `order_code` duy nhất dạng `ORD-YYYYMMDD-XXXXXX`), lưu `order_lines` với đầy đủ snapshot và `allocated_discount`, lưu `shipping_address_snapshot` và `coupon_snapshots`, ghi `order_status_histories` khởi tạo.
     - **Bước 5d (Dọn Cart)**: Xóa các dòng **SKU** vừa đặt khỏi **Cart** của **Customer**.
  6. Commit Transaction.
  7. Xử lý nhánh thanh toán:
     - **Nhánh COD**: Sau khi commit DB, gọi `enqueue()` để gửi event `order.created` (in-app + email "Đơn đã tạo" cho cả COD/ZaloPay); trả về thông tin **Order** (`PENDING_CONFIRMATION`, `UNPAID`).
     - **Nhánh ZALOPAY**: Gọi `PaymentGatewayAdapter.createPaymentUrl(order)` lấy `payment_url` (hết hạn sau 15 phút); lưu bản ghi `payments` ở trạng thái `PENDING`; sau commit DB gọi `enqueue()` event `order.created` (in-app + email "Đơn đã tạo"); trả về `order` + `payment_url` để Frontend chuyển hướng **Customer** sang cổng ZaloPay.
- **Exception Flows**:
  - **EF-1 (ZaloPay Gateway lỗi khi tạo link thanh toán ở bước 7)**: Chuyển `order_status = CANCELLED`, `payment_status = FAILED`, giải phóng `Reserved Quantity`, hoàn lượt **Coupon**, và báo **Customer** thử lại hoặc chuyển sang COD.
  - **EF-2 (GHN API timeout khi tính phí ship ở bước 3)**: Áp dụng bảng phí dự phòng nội bộ (fallback flat-rate theo vùng, `fee_source=FALLBACK`, cấu hình trong settings) và hiển thị rõ cho **Customer** trước khi đặt; nếu không có cấu hình fallback hợp lệ thì báo thử lại.
- **Postconditions**: **Order** được tạo an toàn với **Order Snapshot** bất biến, `Reserved Quantity` tăng đúng số lượng đặt, **Coupon** được ghi nhận nguyên tử. Cả COD và ZaloPay đều gửi event `order.created` (in-app + email) sau khi commit.

---

### UC-ORD-02: Background Job giải phóng tồn kho & hủy Order hết hạn thanh toán 15 phút
- **Actor**: `SYSTEM` (Scheduler Postgres-backed, worker cùng process NestJS).
- **Preconditions**: Có bản ghi `stock_reservations` với `status = ACTIVE` và `expires_at < now()` gắn với **Order** có `order_status = PENDING_PAYMENT`.
- **Trigger**: Scheduler mục tiêu mỗi 1 phút khi app đang chạy; trên Render Free có thể trễ do sleep/cold start. Khi có request liên quan, `/health` wake, webhook, hoặc admin manual trigger thì phải chạy quét bù (best-effort).
- **Main Flow**:
  1. Lấy danh sách các **Order** quá hạn 15 phút (giới hạn batch 50 đơn/lượt, khóa mức hàng `FOR UPDATE SKIP LOCKED` để tránh 2 worker xử lý trùng).
  2. Với mỗi **Order**, gọi `PaymentGatewayAdapter.queryStatus(order_id/payment_ref)` kiểm tra lần cuối với ZaloPay để tránh trường hợp khách đã trả tiền nhưng Webhook bị trễ/miss:
     - **Nếu ZaloPay báo đã thanh toán thành công**: kích hoạt luồng xác nhận `PAID` idempotent → chuyển `payment_status = PAID`, `order_status = CONFIRMED`, reservation `CONFIRMED`, phát event `order.confirmed` (in-app).
     - **Nếu ZaloPay báo chưa thanh toán / thất bại / hết hạn**: mở Transaction chuyển `order_status = CANCELLED`, `payment_status = EXPIRED` (hoặc `FAILED` nếu gateway báo thất bại rõ ràng), đánh dấu `stock_reservations.status = EXPIRED`, giảm `Reserved Quantity`, gọi luồng hoàn lượt **Coupon** (`enqueue()`/transactional outbox), ghi `order_status_histories` (lý do timeout/failed).
  3. Nếu job chạy trễ sau khi reservation đã hết hạn nhưng chưa bị quét, hệ thống vẫn phải coi reservation là hết hiệu lực nhờ lazy sweep (FR/BR inventory/order liên quan).
  4. `enqueue()` thông báo cho **Customer** (in-app + email theo event hỗ trợ) về việc hủy do quá hạn thanh toán.
- **Postconditions**: Tồn kho `Reserved Quantity` được trả về `Available Quantity` kịp thời khi job chạy; ngay cả khi job trễ, availability/read path không bị chặn sai bởi reservation quá hạn.

---

### UC-ORD-03: Xác nhận, Đóng gói & Bàn giao vận chuyển Order
- **Actor**: `ORDER_STAFF`, `WAREHOUSE_MANAGER`.
- **Preconditions**: **Order** ở trạng thái `PENDING_CONFIRMATION` (COD) hoặc `CONFIRMED` (Online đã `PAID`).
- **Trigger**: Nhân viên xử lý **Order** trên Backoffice.
- **Main Flow**:
  1. (Với COD) `ORDER_STAFF` kiểm tra thông tin đơn, nhấn "Xác nhận đơn" → `order_status` chuyển `CONFIRMED`; tạo in-app notification `order.confirmed` (không gửi email riêng "đã xác nhận" ở V1.0).
  2. `ORDER_STAFF`/`WAREHOUSE_MANAGER` nhấn "Bắt đầu đóng gói" → `order_status` chuyển `PACKING`.
  3. Nhân viên nhấn "Tạo vận đơn GHN" → hệ thống gọi `ShippingCarrierAdapter.createShipment()`, lưu `tracking_code`, chuyển `shipment_status` từ `NOT_CREATED` → `READY_TO_PICK`.
  4. Kho hoàn tất đóng gói, dán nhãn vận chuyển và bàn giao kiện hàng cho shipper GHN.
  5. Khi Webhook GHN bắn sự kiện `PICKED_UP` (hoặc `WAREHOUSE_MANAGER`/admin thao tác reconcile có audit khi webhook miss):
     - Trong DB Transaction: chuyển `shipment_status = PICKED_UP`; `order_status` vẫn là `PACKING`.
     - Thực hiện xuất kho nguyên tử cho từng **SKU**: `on_hand_quantity = on_hand_quantity - qty`, `reserved_quantity = reserved_quantity - qty`, ghi `stock_movements(type = 'SALE_OUT')`, đánh dấu reservation `FULFILLED`.
  6. `enqueue()` gửi thông báo in-app (và email nếu template sau này) kèm `tracking_code` cho **Customer**.
- **Postconditions**: Tồn kho vật lý `On-hand Quantity` giảm đúng số lượng xuất khi `PICKED_UP`; **Customer** không còn quyền tự hủy **Order** sau `PICKED_UP`.

---

### UC-ORD-04: Hủy Order (Customer tự hủy hoặc Backoffice hủy)
- **Actor**: `CUSTOMER` hoặc `ORDER_STAFF` / `ADMIN` / `SUPER_ADMIN`.
- **Preconditions**:
  - **Customer**: `order_status` ∈ `{PENDING_PAYMENT, PENDING_CONFIRMATION, CONFIRMED}` VÀ `shipment_status` ∈ `{NOT_CREATED, READY_TO_PICK}` VÀ chưa `PICKED_UP`.
  - **Backoffice**: `order_status` ∈ `{PENDING_PAYMENT, PENDING_CONFIRMATION, CONFIRMED, PACKING}` VÀ `shipment_status` ∈ `{NOT_CREATED, READY_TO_PICK}` VÀ chưa `PICKED_UP`.
- **Trigger**: Actor nhấn "Hủy đơn hàng" và chọn/nhập lý do hủy.
- **Main Flow**:
  1. Hệ thống kiểm tra khóa điều kiện: xác nhận `shipment_status` chưa chuyển sang `PICKED_UP` (tránh xung đột thời điểm bàn giao). Nếu đơn đã `PACKING`, chỉ Backoffice được phép hủy.
  2. Nếu `shipment_status == READY_TO_PICK`: gọi `ShippingCarrierAdapter.cancelShipment(tracking_code)` để hủy vận đơn trên GHN. Nếu GHN báo shipper đã lấy hàng rồi → dừng hủy, đồng bộ trạng thái thực tế và trả lỗi `ALREADY_PICKED_UP`.
  3. Mở DB Transaction:
     - Cập nhật `order_status = CANCELLED`, ghi `cancelled_at`, `cancel_reason`, `cancelled_by`.
     - Giải phóng `Reserved Quantity` chưa fulfill (`reserved_quantity` giảm tương ứng, `stock_reservations.status = RELEASED/CANCELLED`).
     - Phát event/hoàn lượt **Coupon** nếu có (idempotent).
     - Kiểm tra `payment_status`:
       - Nếu `UNPAID` (COD chưa thu): giữ nguyên `UNPAID`.
       - Nếu `PENDING` (Online chưa trả): chuyển `EXPIRED` hoặc `FAILED` theo ngữ cảnh hủy.
       - Nếu `PAID` (đã thu tiền): chuyển `payment_status = REFUND_PENDING` và tạo bản ghi refund workflow (`refund_amount = order.grand_total` hoặc số tiền phải hoàn tương ứng).
     - Ghi `order_status_histories` cho các trục bị ảnh hưởng.
  4. Commit Transaction và `enqueue()` thông báo hủy (kèm thông tin hoàn tiền nếu đã `PAID`) cho **Customer**.
- **Postconditions**: **Order** ở trạng thái `CANCELLED`, kho/coupon được hoàn nguyên vẹn, nghĩa vụ hoàn tiền được khởi tạo nếu đã thu tiền.

---

### UC-ORD-05: Xử lý giao hàng thất bại & Hoàn hàng về kho
- **Actor**: `SYSTEM` (Webhook GHN/reconcile) và `WAREHOUSE_MANAGER`.
- **Preconditions**: **Order** đã `PICKED_UP` (đang giao) hoặc có shipment đang ở trạng thái giao thất bại/hoàn.
- **Trigger**: GHN gửi Webhook `DELIVERY_FAILED` → `RETURNING` → `RETURNED`, hoặc admin/staff reconcile trạng thái thực tế khi webhook miss.
- **Main Flow**:
  1. Hệ thống cập nhật tuần tự `shipment_status`: `DELIVERY_FAILED` (ghi log lý do), `RETURNING`, rồi `RETURNED` (idempotent theo provider event/dedupe key).
  2. Khi `RETURNED`, hệ thống tạo thông báo/in-app task cho `WAREHOUSE_MANAGER` kiểm tra kiện hàng hoàn; **không tự cộng lại tồn kho bán được** ngay.
  3. `WAREHOUSE_MANAGER` nhận kiện hàng vật lý, kiểm định từng **SKU**:
     - `RESELLABLE`: cộng lại `On-hand Quantity` qua `RETURN_IN`.
     - `DAMAGED`: ghi nhận `RETURN_DAMAGED`/hàng lỗi, **không** cộng lại `Available Quantity`.
  4. Sau khi kho xác nhận đã nhận hoàn, hệ thống chuyển `order_status = CANCELLED` (lý do giao thất bại/hoàn hàng), hoàn lượt **Coupon** nếu policy cho phép.
  5. Nếu `payment_status == PAID` (đơn online đã thu tiền): chuyển `payment_status = REFUND_PENDING` và tạo refund workflow. Phí vận chuyển chiều đi không hoàn mặc định ở V1.0 trừ khi admin cấu hình/chấp thuận ngoại lệ (ghi audit).
- **Postconditions**: Tồn kho khớp thực tế theo kiểm định, nghĩa vụ hoàn tiền (nếu có) được kích hoạt, trạng thái shipment/order đồng bộ.

---

### UC-ORD-06: Customer gửi Return Request trong vòng return window sau DELIVERED
- **Actor**: `CUSTOMER`.
- **Preconditions**:
  - **Order** thuộc về **Customer** đang đăng nhập.
  - `order_status == DELIVERED`.
  - Chưa có **Return Request** đang mở cho **Order** (`return_status` không phải `REQUESTED/APPROVED/RETURN_SHIPPING/ITEM_RECEIVED/REFUND_PENDING`).
  - `now() <= delivered_at + return_window_days` (mặc định 7 ngày, cấu hình shared; timezone `Asia/Ho_Chi_Minh`).
- **Trigger**: **Customer** mở chi tiết **Order** đã giao và nhấn "Yêu cầu trả hàng / Hoàn tiền".
- **Main Flow**:
  1. Hệ thống kiểm tra lại điều kiện cửa sổ trả hàng (`return_window_days`).
  2. **Customer** chọn các dòng `order_lines` muốn trả và nhập `return_quantity` cho từng dòng (`1 <= return_quantity <= remaining_returnable_quantity`). V1.0 cho phép 1 Return Request/order nhưng request có thể chứa nhiều item.
  3. **Customer** chọn `reason_code` (ví dụ: `WRONG_SIZE_COLOR`, `DEFECTIVE_PRODUCT`, `NOT_AS_DESCRIBED`, `CHANGE_OF_MIND`), nhập mô tả chi tiết, tải lên 1–5 ảnh minh chứng (Cloudinary).
  4. Nếu **Order** gốc thanh toán bằng `COD`, **Customer** bắt buộc nhập thông tin tài khoản ngân hàng nhận hoàn tiền. Nếu thanh toán bằng `ZALOPAY`, mặc định hoàn về nguồn thanh toán gốc; nếu refund API sandbox không khả dụng thì admin xử lý manual theo refund workflow.
  5. Hệ thống tính dự kiến `estimated_refund_amount` theo **pro-rata allocated discount by line**: `(item_subtotal_after_line_discount / order_items_total_after_discount) * order_discount_total` phân bổ theo dòng; refund dòng = giá trị dòng sau phân bổ - phần đã hoàn trước đó.
  6. **Customer** nhấn "Gửi yêu cầu".
  7. Hệ thống tạo bản ghi `return_requests` + `return_request_items`, cập nhật `orders.return_status = REQUESTED`, ghi `order_status_histories` và `enqueue()` thông báo cho `CS_STAFF`/`ADMIN`.
- **Exception Flows**:
  - **EF-1 (Quá hạn return window)**: Trả lỗi `RETURN_WINDOW_EXPIRED`.
  - **EF-2 (Đã có request đang mở)**: Trả lỗi `RETURN_ALREADY_EXISTS`.
- **Postconditions**: **Return Request** được tạo ở trạng thái `REQUESTED`; auto-complete job không chuyển Order sang `COMPLETED` khi request còn mở.

---

### UC-ORD-07: Phê duyệt Return Request, Kiểm định nhập kho hoàn & Hoàn tiền
- **Actor**: `CS_STAFF`, `WAREHOUSE_MANAGER`, `ADMIN` / `SUPER_ADMIN`.
- **Preconditions**: **Order** có `return_status = REQUESTED` hoặc `RETURN_SHIPPING`/`APPROVED` tùy bước.
- **Trigger**: `CS_STAFF`/`ADMIN` tiếp nhận xử lý **Return Request** trên Backoffice.
- **Main Flow**:
  1. **Bước 1 — Thẩm định (`CS_STAFF`/`ADMIN`)**:
     - Xem danh sách **SKU** yêu cầu trả, lý do, ảnh minh chứng.
     - Chọn "Duyệt yêu cầu" (`REQUESTED` → `APPROVED`), hệ thống gửi thông báo cho **Customer** kèm địa chỉ **Warehouse** nhận hàng hoàn và hạn gửi hàng (`return_ship_back_days`, mặc định 7).
     - *(Nhánh từ chối)*: Chọn "Từ chối" (`REQUESTED` → `REJECTED`), bắt buộc nhập lý do từ chối và thông báo cho **Customer**.
  2. **Bước 2 — Gửi hàng hoàn (`CUSTOMER`)**:
     - **Customer** đóng gói hàng hoàn gửi về **Warehouse** và có thể cập nhật mã vận đơn gửi trả (tùy chọn). Trạng thái có thể chuyển `APPROVED` → `RETURN_SHIPPING`.
  3. **Bước 3 — Nhận & Kiểm định tại kho (`WAREHOUSE_MANAGER`)**:
     - Khi nhận kiện hàng hoàn, `WAREHOUSE_MANAGER` kiểm tra thực tế từng **SKU** và nhập kết quả kiểm định:
       - `RESELLABLE` (nguyên tem mác, chưa giặt/mặc): cộng lại `On-hand Quantity` (`stock_movements.type = 'RETURN_IN'`).
       - `DAMAGED` (hư hỏng/không đạt): ghi nhận `RETURN_DAMAGED`, **KHÔNG** cộng lại `Available Quantity`.
     - Xác nhận hoàn tất kiểm định → `return_status` chuyển `ITEM_RECEIVED`, sau đó `REFUND_PENDING`; chốt `final_refund_amount` theo pro-rata allocated discount by line.
  4. **Bước 4 — Hoàn tiền (`ADMIN`/`SUPER_ADMIN` hoặc `SYSTEM`)**:
     - Nếu đơn gốc là `ZALOPAY`: gọi `PaymentGatewayAdapter.refund(...)` nếu sandbox/API hỗ trợ; nếu không khả dụng ở V1.0 demo thì xử lý manual refund và lưu `refund_reference_code`, phương thức, bằng chứng/note.
     - Nếu đơn gốc là `COD`: `ADMIN` chuyển khoản thủ công và nhập `refund_reference_code` + chứng từ (metadata/link Cloudinary).
     - Xác nhận hoàn tiền thành công → `return_status` chuyển `REFUNDED`; `payment_status` chuyển `REFUNDED` (nếu trả toàn bộ) hoặc `PARTIALLY_REFUNDED` (nếu trả một phần); ghi audit/history và gửi thông báo cho **Customer**.
- **Postconditions**: Tồn kho được cập nhật chính xác theo tình trạng vật lý, tiền hoàn được xử lý minh bạch (API hoặc manual có audit), 4 trục trạng thái đồng bộ.

---

## 6. Business Rules (Module 6 — Order & Return Request)

| Mã BR | Tên quy tắc | Nội dung chi tiết | Phân loại |
| --- | --- | --- | --- |
| `BR-ORD-01` | Bắt buộc xác thực **Customer** | Mọi thao tác tạo **Order** đều yêu cầu tài khoản **Customer** đã đăng nhập (Email hoặc Google OAuth). Không hỗ trợ Guest Checkout ở V1.0. | `[Confirmed]` |
| `BR-ORD-02` | Không tin dữ liệu tiền từ Client | Mọi giá trị `sale_price`, `original_price`, `discount_amount`, `shipping_fee`, `grand_total` đều do Server tự tính lại từ DB và Adapter tại thời điểm đặt **Order**. | `[Confirmed]` |
| `BR-ORD-03` | Cơ chế khóa kho lai Optimistic/Atomic | Giữ tồn kho 15 phút dùng **Atomic Conditional Update** (`(on_hand_quantity - reserved_quantity) >= qty`) + **Optimistic Locking (`version`)** + DB `CHECK (reserved_quantity <= on_hand_quantity AND on_hand_quantity >= 0)`. Tuyệt đối không dùng Pessimistic Lock giữ lâu xuyên suốt lệnh gọi API ngoài. | `[Confirmed]` |
| `BR-ORD-04` | Chống Deadlock khi đặt nhiều **SKU** | Trước khi chạy vòng lặp cập nhật tồn kho cho nhiều **SKU** trong 1 **Order**, luôn sắp xếp danh sách `sku_id` theo thứ tự tăng dần cố định. | `[Confirmed]` |
| `BR-ORD-05` | Bất biến của **Order Snapshot** | `order_lines`, `shipping_address_snapshot` và `coupon_snapshots` là dữ liệu bất biến (immutable) sau khi tạo **Order**. Mọi màn hình lịch sử đơn, hóa đơn tạm, báo cáo doanh thu phải đọc từ Snapshot, không join ngược giá/tên hiện tại của **Product**. | `[Confirmed]` |
| `BR-ORD-06` | Chống tạo **Order** trùng lặp | API tạo **Order** bắt buộc nhận `Idempotency-Key` (header hoặc payload), lưu idempotency record trong DB theo scope `(customer_id, idempotency_key)` để chống double-click/retry tạo 2 **Order** giống nhau. | `[Confirmed]` |
| `BR-ORD-07` | Tách biệt 4 trục trạng thái | Mọi nghiệp vụ, API và DB schema bắt buộc dùng 4 cột riêng biệt: `order_status`, `payment_status`, `shipment_status`, `return_status`. Cấm gộp thành 1 cột `status`. | `[Confirmed]` |
| `BR-ORD-08` | Mốc khóa quyền tự hủy **Order** | **Customer** chỉ được tự hủy **Order** khi `order_status` ∈ `{PENDING_PAYMENT, PENDING_CONFIRMATION, CONFIRMED}` và `shipment_status = NOT_CREATED`. Khi đã tạo vận đơn, đã `PACKING` hoặc đã `PICKED_UP`, customer không tự hủy (từ `READY_TO_PICK` đến trước `PICKED_UP` chỉ staff hủy được, sau khi hủy vận đơn GHN thành công). | `[Confirmed]` |
| `BR-ORD-09` | Quy tắc đổi địa chỉ giao hàng | **Customer** hoặc `CS_STAFF` chỉ được sửa địa chỉ nhận hàng khi `shipment_status == NOT_CREATED` (và nếu thay đổi làm phí vận chuyển thay đổi thì phải hủy **Order** đặt lại). Sau khi đã tạo vận đơn (`READY_TO_PICK` trở đi), không cho sửa địa chỉ trực tiếp. | `[Confirmed]` |
| `BR-ORD-10` | Quy tắc hoàn tiền khi hủy **Order** | Hủy **Order** COD (`UNPAID`): không hoàn tiền. Hủy **Order** Online đã `PAID`: bắt buộc chuyển `payment_status = REFUND_PENDING` và hoàn lại 100% số tiền khách đã thanh toán. | `[Confirmed]` |
| `BR-ORD-11` | Cửa sổ Return Request | Chỉ cho phép tạo **Return Request** khi `order_status == DELIVERED`, chưa có request đang mở, và `now() <= delivered_at + return_window_days` (`Asia/Ho_Chi_Minh`, mặc định 7 ngày, setting shared). Mỗi **Order** chỉ được có 1 request đang mở ở V1.0. | `[Confirmed]` |
| `BR-ORD-12` | Công thức tính tiền hoàn trả (Refund Amount) | Tính theo **pro-rata allocated discount by line** dựa trên snapshot order lines/coupon. Tổng refund = tổng phần giá trị dòng đủ điều kiện hoàn sau phân bổ discount, trừ phần đã hoàn trước đó. Phí ship gốc không hoàn mặc định V1.0; ngoại lệ do Admin có audit. | `[Confirmed]` |
| `BR-ORD-13` | Phân loại tồn kho khi nhận hàng hoàn | Chỉ các sản phẩm đạt kiểm định `RESELLABLE` mới được cộng lại vào `On-hand Quantity` (và qua đó tăng `Available Quantity`). Sản phẩm `DAMAGED` chỉ ghi nhận sổ kho lỗi/hao hụt, tuyệt đối không đưa lại lên kệ bán. | `[Confirmed]` |
| `BR-ORD-14` | Không hoàn lượt **Coupon** cho **Return Request** | Khi **Order** đã `DELIVERED` rồi mới phát sinh **Return Request**, lượt dùng **Coupon** sẽ **KHÔNG** được hoàn lại (khác với hủy **Order** trước khi giao). | `[Confirmed]` |
| `BR-ORD-15` | Webhook Idempotency & Ordering | Mọi Webhook từ ZaloPay và GHN phải xác thực chữ ký HMAC/Token, kiểm tra khóa idempotency (`provider + event_id`) để chống xử lý trùng lặp, và bỏ qua các sự kiện có thứ tự trạng thái cũ hơn trạng thái hiện tại của **Order** (tránh out-of-order webhook làm lùi trạng thái). | `[Confirmed]` |
| `BR-ORD-16` | Mã **Order** thân thiện | Mỗi **Order** có `id` (UUID nội bộ) và `order_code` duy nhất định dạng `ORD-YYYYMMDD-XXXXXX` (base32 không ký tự gây nhầm), dùng cho UI/CSKH/vận đơn/đối soát. | `[Confirmed]` |

---

## 7. Validation Rules (Module 6 — Order & Return Request)

| Nhóm | Tên trường | Kiểu dữ liệu | Bắt buộc | Giới hạn / Định dạng | Thông báo lỗi chuẩn |
| --- | --- | --- | :---: | --- | --- |
| Checkout | `idempotency_key` | UUIDv4 | Có | Đúng định dạng UUIDv4 | `"Thiếu mã định danh chống trùng lặp giao dịch."` |
| Checkout | `address_id` | UUID | Có | Thuộc về `customer_id`, có đủ mã Tỉnh/Quận/Phường hợp lệ GHN | `"Địa chỉ giao hàng không hợp lệ."` |
| Checkout | `payment_method` | Enum | Có | `COD`, `ZALOPAY` | `"Phương thức thanh toán không được hỗ trợ."` |
| Checkout | `items` (danh sách đặt) | Array | Có | `1..50` dòng; mỗi `quantity` từ `1..20` | `"Danh sách sản phẩm đặt mua không hợp lệ."` |
| Checkout | `note` | String | Không | Tối đa 500 ký tự | `"Ghi chú đơn hàng không vượt quá 500 ký tự."` |
| Hủy Order | `cancel_reason` | String | Có | 5–500 ký tự | `"Vui lòng cung cấp lý do hủy đơn hàng (từ 5 đến 500 ký tự)."` |
| Return | `return_items` | Array | Có | Tối thiểu 1 dòng thuộc **Order**; `1 <= return_quantity <= order_line.quantity` | `"Số lượng sản phẩm yêu cầu trả không hợp lệ."` |
| Return | `reason_code` | Enum | Có | `WRONG_SIZE_COLOR`, `DEFECTIVE_PRODUCT`, `NOT_AS_DESCRIBED`, `CHANGE_OF_MIND` | `"Vui lòng chọn lý do trả hàng."` |
| Return | `description` | String | Có | 10–1000 ký tự | `"Vui lòng mô tả chi tiết tình trạng sản phẩm (10–1000 ký tự)."` |
| Return | `evidence_urls` | String[] | Có | 1–5 URL ảnh/video hợp lệ (JPG/PNG/WEBP ≤ 5MB/ảnh) | `"Vui lòng tải lên từ 1 đến 5 hình ảnh minh chứng."` |
| Return | `bank_account_info` | Object | Có nếu đơn gốc `COD` | Đủ `bank_name`, `account_number` (6–20 số), `account_holder` | `"Vui lòng nhập đầy đủ thông tin tài khoản ngân hàng để nhận hoàn tiền."` |
| Kiểm định | `inspection_condition` | Enum | Có | `RESELLABLE`, `DAMAGED` cho từng dòng trả | `"Vui lòng chọn kết quả kiểm định cho từng sản phẩm hoàn."` |
| Hoàn tiền | `refund_reference_code` | String | Có | 3–100 ký tự (mã giao dịch ngân hàng/ZaloPay) | `"Vui lòng nhập mã tham chiếu giao dịch hoàn tiền."` |

---

## 8. Edge Cases & Cách xử lý (Module 6 — Order & Return Request)

| Mã EC | Kịch bản Edge Case | Cách xử lý hệ thống |
| --- | --- | --- |
| `EC-ORD-01` | **2 Customer cùng mua SKU cuối cùng** (`Available Quantity = 1`) trong cùng mili-giây | Câu lệnh Atomic Conditional Update khóa mức hàng tức thời trong PostgreSQL: người đầu tiên nhận `affected_rows = 1` và tạo **Order** thành công; người thứ hai nhận `affected_rows = 0`, Transaction rollback sạch sẽ (không trừ **Coupon**, không tạo **Order**) và nhận thông báo sản phẩm vừa hết hàng. |
| `EC-ORD-02` | **Late Payment Webhook/Query**: timeout job vừa hủy order, sau đó gateway báo đã thanh toán | Job timeout phải query lần cuối trước khi hủy. Nếu kết quả thanh toán thành công đến sau khi order đã `CANCELLED/EXPIRED`: không mở lại order; ghi payment event, đánh dấu conflict, chuyển `REFUND_PENDING`/manual reconcile và tạo audit cho admin xử lý hoàn tiền. |
| `EC-ORD-03` | **Giá sản phẩm thay đổi đúng lúc Customer đang mở trang Checkout** | Khi bấm "Đặt hàng", Server đối chiếu `server_grand_total` với `expected_total` từ Client. Phát hiện lệch giá → từ chối tạo **Order**, trả mã `PRICE_CHANGED` kèm chi tiết dòng đổi giá để UI hiển thị popup xác nhận mức giá mới. |
| `EC-ORD-04` | **Double-click / Mạng chập chờn gửi 2 request tạo Order giống nhau** | Cơ chế `Idempotency-Key` (DB unique) nhận diện request retry/trùng → trả về đúng kết quả của request đầu, không trừ kho 2 lần và không tạo 2 **Order**. |
| `EC-ORD-05` | **Xung đột hủy đơn đúng lúc shipper quét lấy hàng (`PICKED_UP`)** | Trước khi commit hủy **Order**, hệ thống kiểm tra `shipment_status` bằng lock/transaction và gọi API hủy vận đơn trên GHN. Nếu GHN đã `PICKED_UP`, từ chối hủy, đồng bộ trạng thái thực tế và thông báo kiện hàng đã bàn giao. |
| `EC-ORD-06` | **Webhook GHN bị gửi trùng hoặc gửi ngược thứ tự** | Lưu webhook log + kiểm tra dedupe key (`provider + event_id`/hash). Bỏ qua bản sao trùng; sự kiện out-of-order không được làm lùi trạng thái (chỉ ghi audit/stash để reconcile). |
| `EC-ORD-07` | **Return Request một phần trên Order có áp Coupon giảm giá** | Dùng phân bổ giảm giá pro-rata theo snapshot dòng (`allocated_discount`). Số tiền hoàn tính trên phần giá trị dòng sau phân bổ; không hoàn full giá gốc gây lỗ khuyến mãi. |
| `EC-ORD-08` | **Khách gửi Return Request sát hết cửa sổ return window** | Server đối chiếu `now() <= delivered_at + return_window_days` tại thời điểm nhận request (`Asia/Ho_Chi_Minh`) → nếu quá hạn trả `RETURN_WINDOW_EXPIRED`. |
| `EC-ORD-09` | **Hàng hoàn về kho bị khách dùng rồi/rách/sai sản phẩm** | `WAREHOUSE_MANAGER` chụp ảnh/ghi nhận bằng chứng kiểm định, chuyển `REJECTED` hoặc xử lý theo policy; không cộng kho bán và không hoàn tiền phần không hợp lệ. |
| `EC-ORD-10` | **Khách được duyệt `APPROVED` nhưng quá hạn gửi hàng hoàn** | Scheduled job/manual check chuyển `return_status` từ `APPROVED` sang `REJECTED` (lý do quá hạn gửi hàng hoàn), lưu audit; nếu không còn request mở và đã quá `return_window_days`, order đủ điều kiện auto-complete. |
| `EC-ORD-11` | **Render Free sleep/cold start làm miss webhook** | Trước demo/test webhook phải wake app; UptimeRobot ping `/health` mỗi 5 phút. Nếu miss webhook, admin dùng manual reconcile/query-status/sync-shipment endpoint để đồng bộ trạng thái idempotent. Không tự mở lại order đã hủy. |

---

## 9. Acceptance Criteria (Module 6 — Order & Return Request)

- **AC-ORD-01 (Chống bán âm khi tranh chấp SKU cuối cùng)**:
  - **Given** **SKU** `QJ-XANH-32` có `On-hand Quantity = 1`, `Reserved Quantity = 0` (`Available Quantity = 1`).
  - **When** **Customer** A và **Customer** B gửi yêu cầu tạo **Order** mua 1 chiếc `QJ-XANH-32` tại cùng thời điểm.
  - **Then** chỉ đúng 1 **Order** tạo thành công với `Reserved Quantity = 1`, `Available Quantity = 0`; **Order** còn lại thất bại với lỗi `INSUFFICIENT_STOCK` và không làm âm tồn kho.
- **AC-ORD-02 (Bất biến của Order Snapshot)**:
  - **Given** **Customer** A đã đặt **Order** `#ORD-100` chứa **SKU** `AT-DEN-M` với tên `"Áo thun Basic"` và giá `250.000đ`.
  - **When** Admin đổi tên **Product** thành `"Áo thun Basic V2"` và tăng giá lên `320.000đ`.
  - **Then** khi mở chi tiết **Order** `#ORD-100`, hệ thống vẫn hiển thị tên `"Áo thun Basic"` và đơn giá `250.000đ`.
- **AC-ORD-03 (Giải phóng kho & Coupon sau 15 phút quá hạn ZaloPay)**:
  - **Given** **Customer** A tạo **Order** ZaloPay dùng **Coupon** `SALE50` (1 lượt) cho 2 chiếc `AT-DEN-M` lúc 10:00 (`Reserved Quantity` tăng 2, `used_count` tăng 1) nhưng không thanh toán.
  - **When** đồng hồ qua 10:15 và job timeout/reconcile chạy (đã query ZaloPay lần cuối xác nhận chưa thanh toán) hoặc lazy sweep gặp reservation hết hạn.
  - **Then** **Order** chuyển `order_status = CANCELLED`, `payment_status = EXPIRED`, `Reserved Quantity` giảm 2 về lại `Available Quantity`, lượt **Coupon** `SALE50` được hoàn lại, và reservation quá hạn không được chặn checkout mới.
- **AC-ORD-04 (Hủy Order Online đã thanh toán trước khi bàn giao)**:
  - **Given** **Order** `#ORD-200` thanh toán ZaloPay đang ở `order_status = CONFIRMED`, `payment_status = PAID`, `shipment_status = READY_TO_PICK`.
  - **When** **Customer** bấm "Hủy đơn hàng" với lý do hợp lệ.
  - **Then** vận đơn GHN bị hủy, `order_status` chuyển `CANCELLED`, `payment_status` chuyển `REFUND_PENDING`, `Reserved Quantity` được giải phóng, và refund workflow 100% được tạo.
- **AC-ORD-05 (Return Request một phần & Nhập kho kiểm định)**:
  - **Given** **Order** `#ORD-300` đã `DELIVERED` cách đây 3 ngày, gồm 2 **SKU** khác nhau đã áp **Coupon** giảm giá (có phân bổ pro-rata theo dòng).
  - **When** **Customer** tạo **Return Request** trả 1 **SKU** kèm ảnh minh chứng → `CS_STAFF` duyệt `APPROVED` → `WAREHOUSE_MANAGER` nhận hàng và xác nhận `RESELLABLE` → `ADMIN` hoàn tiền thành công.
  - **Then** `On-hand Quantity` của **SKU** hoàn tăng thêm đúng số lượng trả, `return_status` chuyển `REFUNDED`, `payment_status` chuyển `PARTIALLY_REFUNDED` (hoặc `REFUNDED` nếu hoàn toàn bộ), và số tiền hoàn đúng theo pro-rata allocated discount by line.
- **AC-ORD-06 (Late payment sau timeout/cancel)**:
  - **Given** **Order** ZaloPay đã bị timeout job chuyển `CANCELLED` + `payment_status=EXPIRED` sau khi query cuối cho thấy chưa thanh toán.
  - **When** Webhook/query reconcile sau đó báo giao dịch thực tế đã `PAID`.
  - **Then** Hệ thống **không** mở lại **Order**, ghi payment event conflict, chuyển luồng sang `REFUND_PENDING`/manual reconcile với audit đầy đủ.
- **AC-ORD-07 (Auto-complete best-effort)**:
  - **Given** **Order** `DELIVERED`, không có Return Request đang mở, đã qua `return_window_days`.
  - **When** scheduled job chạy (hoặc admin trigger manual khi job bị trễ do Render sleep).
  - **Then** **Order** chuyển `COMPLETED` idempotent và ghi `order_status_histories`.
