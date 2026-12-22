# Master SRS — Software Requirements Specification
# Nền tảng Fashion E-commerce (Online Store V1.0)

| Thuộc tính | Giá trị |
| :--- | :--- |
| **Tên dự án** | Fashion E-commerce Platform (Online Store — Gói 2 Professional) |
| **Phiên bản tài liệu** | `1.0.0` |
| **Trạng thái** | Baseline — Sẵn sàng bàn giao thiết kế kỹ thuật (Architecture / DB / API / QA) |
| **Ngôn ngữ Domain chuẩn** | Tuân thủ 100% [GLOSSARY.md](file:///d:/DoAnCaNhan/docs/GLOSSARY.md) |
| **Quyết định kiến trúc tham chiếu** | [ADR-0001](file:///d:/DoAnCaNhan/docs/adr/0001-online-store-scope-and-phased-ai.md), [ADR-0002](file:///d:/DoAnCaNhan/docs/adr/0002-core-domain-policies.md), [ADR-0003](file:///d:/DoAnCaNhan/docs/adr/0003-tech-stack-architecture-and-paas-deployment.md) |
| **Yêu cầu gốc** | [file.md](file:///d:/DoAnCaNhan/file.md) |

## Thuật ngữ chuẩn

> Nguồn chuẩn duy nhất: [docs/GLOSSARY.md](file:///d:/DoAnCaNhan/docs/GLOSSARY.md). Bảng dưới đây tóm tắt 21 thuật ngữ domain hiện hành để tra cứu nhanh trong SRS.

| Thuật ngữ | Định nghĩa tóm tắt (1 dòng) |
| :--- | :--- |
| **Product** | Mẫu hàng thời trang/phụ kiện ở mức khái niệm; không trực tiếp bán lẻ hay trừ kho. |
| **Variant** | Phiên bản cụ thể của **Product** theo tổ hợp thuộc tính; sản phẩm không phân loại có 1 **Variant** mặc định. |
| **SKU** | Mã định danh duy nhất của **Variant**, dùng để định giá, đặt mua và quản lý tồn kho. |
| **Category** | Nhóm phân loại **Product** theo cây cha–con dùng cho điều hướng và lọc. |
| **Brand** | Thương hiệu gắn với **Product** để nhận diện và lọc catalog. |
| **Guest** | Người chưa đăng nhập; có thể duyệt catalog và tạo **Cart** tạm thời. |
| **Customer** | Người đã đăng ký tài khoản để đặt **Order** và quản lý hoạt động mua hàng. |
| **Wishlist** | Danh sách **Product** mà **Customer** lưu để xem sau; không phải **Cart** và không giữ tồn kho. |
| **Cart** | Danh sách tạm thời các **SKU** và số lượng dự định mua; chưa giữ tồn kho đến khi tạo **Order**. |
| **Coupon** | Mã khuyến mãi có điều kiện áp dụng cho **Order** của **Customer**. |
| **Review** | Đánh giá của **Customer** về **SKU** đã mua (sao + nội dung phản hồi). |
| **Verified Buyer** | **Customer** đã mua thành công **SKU** tương ứng và đủ điều kiện tạo **Review** cho **SKU** đó. |
| **Order** | Cam kết mua hàng của **Customer**, lưu snapshot **SKU**, giá bán và địa chỉ giao hàng tại thời điểm đặt. |
| **Order Cancellation** | Chấm dứt **Order** trước khi **Shipment** được bàn giao cho vận chuyển. |
| **Payment** | Bản ghi nghĩa vụ/kết quả thu tiền hoặc hoàn tiền gắn với **Order**, tách biệt trạng thái xử lý đơn. |
| **Shipment** | Vận đơn giao hàng thực tế gắn với **Order**, có trạng thái vận chuyển riêng. |
| **Return Request** | Yêu cầu trả hàng/hoàn tiền sau khi **Order** đã giao thành công, xử lý theo luồng riêng. |
| **Warehouse** | Địa điểm lưu trữ và xuất nhập **SKU** trong hệ thống quản lý kho. |
| **On-hand Quantity** | Tổng số lượng vật lý của **SKU** hiện có tại **Warehouse**. |
| **Reserved Quantity** | Số lượng **SKU** đang tạm giữ cho các **Order** chưa hoàn tất xử lý. |
| **Available Quantity** | Số lượng **SKU** có thể bán mới, bằng **On-hand Quantity** trừ **Reserved Quantity**. |

> **Quy ước gắn nhãn xuyên suốt bộ tài liệu SRS:**
> - `[Confirmed]` — Yêu cầu/chính sách đã được chủ dự án chốt và ghi nhận trong ADR/GLOSSARY.
> - `[Assumption]` — Giả định nghiệp vụ/kỹ thuật hợp lý được đưa ra để hoàn thiện thiết kế, cần xác nhận lại trước khi Go-Live thực tế.
> - `[Proposal]` — Đề xuất tối ưu từ đội ngũ BA/Architect nhằm đảm bảo an toàn dữ liệu và trải nghiệm vận hành.

---

## 1. Tổng quan điều hành & Tích hợp PRD / BRD

### 1.1 Bối cảnh & Mô hình kinh doanh `[Confirmed]`
Hệ thống là một nền tảng **Online Store** (1 cửa hàng sở hữu toàn bộ hàng hóa) chuyên kinh doanh thời trang **Nam / Nữ / Unisex kèm phụ kiện** ở phân khúc trung cấp (~200.000đ – 1.500.000đ/sản phẩm), áp dụng mô hình **100% hàng có sẵn (In-stock)** và giao hàng **toàn quốc tại Việt Nam** (tham chiếu [ADR-0001](file:///d:/DoAnCaNhan/docs/adr/0001-online-store-scope-and-phased-ai.md)).

### 1.2 Mục tiêu kinh doanh & KPI vận hành
| Nhóm mục tiêu | Chỉ số (KPI) | Mục tiêu V1.0 (Giai đoạn đầu) | Mục tiêu Scale (Giai đoạn trưởng thành) | Phân loại |
| :--- | :--- | :--- | :--- | :--- |
| **Quy mô Catalog** | Tổng số **Product** hoạt động | 300 – 1.000 Product (~2.000 – 8.000 **SKU**) | 2.000 – 5.000 Product (~15.000 – 35.000 **SKU**) | `[Confirmed]` |
| **Lưu lượng đơn hàng** | Số **Order** hoàn tất / ngày | 20 – 100 Order/ngày | 300 – 800 Order/ngày (cao điểm 1.500) | `[Confirmed]` |
| **Quy mô người dùng** | Tổng số tài khoản **Customer** | 1.000 – 5.000 tài khoản | Tối đa 50.000 tài khoản | `[Confirmed]` |
| **Độ chính xác tồn kho** | Tỷ lệ bán âm (Overselling Rate) | **0%** (Tuyệt đối không bán âm) | **0%** | `[Confirmed]` |
| **Trải nghiệm Checkout** | Thời gian hoàn tất Checkout (đã đăng nhập) | ≤ 60 giây (tối đa 3 bước) | ≤ 45 giây | `[Assumption]` |
| **Ngân sách hạ tầng** | Chi phí vận hành PaaS/Cloud hàng tháng | **$0/tháng** (V1.0 demo, no-credit-card, free tiers) | Tối ưu theo mức sử dụng; chuyển gói trả phí/non-sleep khi cần scale | `[Confirmed]` |
| **Độ tin cậy Webhook** | Tỷ lệ xử lý thành công Webhook Payment/Shipment | ≥ 99,9% (Idempotent, không trùng giao dịch) khi môi trường paid/non-sleep; V1.0 demo Render Free chấp nhận rủi ro cold-start và có cơ chế đối soát thủ công | ≥ 99,95% | `[Proposal]` |

### 1.3 Bảng phân định trạng thái yêu cầu (`[Confirmed]` / `[Assumption]` / `[Proposal]`)
| Mã | Hạng mục | Nội dung chi tiết | Phân loại | Nguồn tham chiếu |
| :--- | :--- | :--- | :--- | :--- |
| REQ-01 | Mô hình bán hàng | Online Store 1 cửa hàng, bán hàng In-stock, giao toàn quốc VN, đơn vị tiền tệ VND. | `[Confirmed]` | ADR-0001 |
| REQ-02 | Gói tính năng V1.0 | Gói 2 — Professional Fashion E-commerce (đầy đủ 13 module lõi). | `[Confirmed]` | ADR-0003 |
| REQ-03 | Tách DA/DS/AI | Visual Search, ABSA Review, Anonymous Purchase Intent đẩy sang Phase 12 (post-MVP). | `[Confirmed]` | ADR-0001 |
| REQ-04 | Xác thực khi Checkout | Bắt buộc **Customer** đăng nhập/đăng ký (Email; Google OAuth2 là Nice-to-have) tại bước Checkout; cho phép **Guest** duyệt & lưu **Cart** tạm trước đó. | `[Confirmed]` | ADR-0002 |
| REQ-05 | Quản lý kho | V1.0 vận hành 1 **Warehouse** mặc định; schema DB hỗ trợ đa kho; giữ hàng 15 phút tại Checkout bằng Atomic Conditional Update + Optimistic Locking (`version`) + DB `CHECK`; reservation hết hạn giải phóng bằng lazy sweep/inline release + job best-effort/manual trigger (Render Free). | `[Confirmed]` | ADR-0002 |
| REQ-06 | Thanh toán & Vận chuyển | COD + ZaloPay Sandbox (qua `PaymentGatewayAdapter`); GHN Sandbox (qua `ShippingCarrierAdapter`). | `[Confirmed]` | ADR-0002 |
| REQ-07 | Hủy đơn & Trả hàng | **Order Cancellation**: Customer tự hủy đến hết `CONFIRMED`; từ `PACKING` chỉ staff hủy trước `PICKED_UP`. **Return Request** trong vòng 7 ngày kể từ khi giao thành công. | `[Confirmed]` | ADR-0002 |
| REQ-08 | Đánh giá & Khuyến mãi | Chỉ **Verified Buyer** được tạo **Review** (1 lần/SKU/Order); hỗ trợ **Coupon** chuẩn (%, cố định, freeship), chưa làm Flash Sale ở V1.0. | `[Confirmed]` | ADR-0002 |
| REQ-09 | Tech Stack & Deploy | Next.js + NestJS (Modular Monolith) + PostgreSQL (Supabase) + Postgres-backed queue (`enqueue()` abstraction) + Cloudinary (ảnh) + Brevo (email). Deploy V1.0 demo: Vercel Hobby + Render Free (1 web service) + Supabase Free; UptimeRobot ping `GET /health` mỗi 5 phút; `/health` chạy truy vấn DB thật, nhẹ (real lightweight DB query); chấp nhận cold-start webhook demo + fallback đối soát thủ công; theo dõi email cảnh báo pause Supabase; mục tiêu $0/no-credit-card. | `[Confirmed]` | ADR-0003 |
| REQ-10 | Visual Design | Sitemap và luồng chức năng nằm trong SRS; giao diện chi tiết (UI/UX Visual Design) do chủ dự án tự thiết kế trong `DESIGN.md`. | `[Confirmed]` | ADR-0003 |
| REQ-11 | Chính sách hoàn tiền online | Với đơn đã thanh toán ZaloPay bị **Order Cancellation**/trả hàng hợp lệ, hệ thống hỗ trợ ghi nhận yêu cầu hoàn tiền qua cổng hoặc chuyển khoản thủ công có đối soát mã giao dịch bởi Admin/CS. | `[Assumption]` | Mở rộng ADR-0002 |
| REQ-12 | Giới hạn địa chỉ & Wishlist | Mỗi **Customer** lưu tối đa 10 địa chỉ giao hàng và tối đa 200 **Product** trong **Wishlist**. | `[Assumption]` | Chuẩn SME E-commerce |
| REQ-13 | Chính sách mật khẩu & Brute-force | Mật khẩu tối thiểu 10 ký tự, không ép thành phần ký tự, chặn danh sách mật khẩu phổ biến, không trùng email; khóa tạm thời 15 phút sau 5 lần đăng nhập sai liên tiếp. Counter/lockout lưu trong DB để không mất khi app restart/cold start. | `[Proposal]` | Chuẩn bảo mật OWASP |
| REQ-14 | Thời gian lưu Audit Logs | Lưu trữ tối thiểu 12 tháng, dạng append-only, không cho phép sửa/xóa từ UI. | `[Proposal]` | Yêu cầu vận hành nội bộ |

---
## 2. Phạm vi dự án: V1.0 (Gói 2 Professional) vs Out-of-Scope / Phase 12

### 2.1 Phạm vi In-Scope V1.0 (13 Module cốt lõi)
| STT | Module | Tài liệu SRS chi tiết | Tóm tắt chức năng V1.0 |
| :---: | :--- | :--- | :--- |
| 01 | **Customer & Auth** | [01-customer-and-rbac.md](file:///d:/DoAnCaNhan/docs/srs/01-customer-and-rbac.md) | Đăng ký/xác thực Email, Đăng nhập Email & Google OAuth2, Quên/Đổi mật khẩu, Refresh Token Rotation, Hồ sơ, Sổ địa chỉ (khớp mã địa giới GHN theo mode), Wishlist, Lịch sử Order, Bắt buộc login khi Checkout + gộp Cart ẩn danh. |
| 02 | **Product & Variant/SKU** | [02-catalog-and-search.md](file:///d:/DoAnCaNhan/docs/srs/02-catalog-and-search.md) | CRUD Product, cấu trúc thuộc tính linh hoạt (Màu sắc, Kích thước...), Variant/SKU (kể cả 1 Variant mặc định), quản lý ảnh/video, bảng size, trạng thái hiển thị. |
| 03 | **Category** | [02-catalog-and-search.md](file:///d:/DoAnCaNhan/docs/srs/02-catalog-and-search.md) | Cây Category cha–con đa cấp không hardcode, thứ tự hiển thị, ảnh đại diện, slug SEO. |
| 04 | **Search & Filter** | [02-catalog-and-search.md](file:///d:/DoAnCaNhan/docs/srs/02-catalog-and-search.md) | Tìm kiếm theo tên/mã SKU bằng PostgreSQL Full-Text Search + `pg_trgm` (hỗ trợ tiếng Việt không dấu), lọc đa tiêu chí (Category, thương hiệu, giá, màu, size, chất liệu) và sắp xếp. |
| 05 | **Cart** | [04-cart-and-promotion.md](file:///d:/DoAnCaNhan/docs/srs/04-cart-and-promotion.md) | Thêm/sửa/xóa SKU, đổi Variant ngay trong Cart, kiểm tra tồn kho thực tế, cảnh báo đổi giá/hết hàng, đồng bộ Cart ẩn danh (cookie/session) với Customer sau login. |
| 06 | **Order & Return Request** | [05-order-and-return.md](file:///d:/DoAnCaNhan/docs/srs/05-order-and-return.md) | Tạo Order kèm snapshot bất biến, 4 trục trạng thái tách biệt, Order Cancellation theo rule `CONFIRMED/PACKING/PICKED_UP`, Return Request trong 7 ngày, theo dõi tiến trình. |
| 07 | **Payment** | [06-payment-and-shipping.md](file:///d:/DoAnCaNhan/docs/srs/06-payment-and-shipping.md) | COD + ZaloPay Sandbox qua `PaymentGatewayAdapter`, Webhook idempotent có xác thực chữ ký, xử lý hết hạn thanh toán, đối soát thủ công/reconcile & hoàn tiền. |
| 08 | **Shipping** | [06-payment-and-shipping.md](file:///d:/DoAnCaNhan/docs/srs/06-payment-and-shipping.md) | GHN Sandbox qua `ShippingCarrierAdapter`, đồng bộ địa giới hành chính (mode 2 cấp, fallback 3 cấp), tính phí vận chuyển theo cân nặng/địa chỉ, tạo vận đơn, theo dõi tracking webhook, xử lý giao thất bại/hoàn hàng. |
| 09 | **Inventory** | [03-inventory.md](file:///d:/DoAnCaNhan/docs/srs/03-inventory.md) | 1 Warehouse mặc định (schema đa kho), `On-hand` / `Reserved` / `Available`, nhập/xuất/điều chỉnh/kiểm kê kho, giữ hàng 15 phút (Atomic Conditional Update + Optimistic Locking), lazy sweep + job best-effort/manual trigger, cảnh báo sắp hết hàng, sổ cái giao dịch kho. |
| 10 | **Promotion (Coupon)** | [04-cart-and-promotion.md](file:///d:/DoAnCaNhan/docs/srs/04-cart-and-promotion.md) | Coupon giảm %, giảm tiền cố định, miễn phí vận chuyển; điều kiện thời gian, giá trị đơn tối thiểu, phạm vi Category/Product, tổng lượt dùng & giới hạn mỗi Customer (chống race condition). |
| 11 | **Review** | [07-review-and-notification.md](file:///d:/DoAnCaNhan/docs/srs/07-review-and-notification.md) | Đánh giá sao (1–5), nhận xét, tải ảnh; chỉ cho phép `Verified Buyer` (1 lần/SKU/Order); sửa/xóa theo chính sách; duyệt/ẩn đánh giá & tính điểm trung bình. |
| 12 | **Admin Dashboard & RBAC** | [01-customer-and-rbac.md](file:///d:/DoAnCaNhan/docs/srs/01-customer-and-rbac.md) | 6 vai trò RBAC + Permission chi tiết, quản lý nhân viên/Customer, Banner & trang tĩnh, Dashboard doanh thu/bán chạy/tồn kho, Audit Logs. |
| 13 | **Notification** | [07-review-and-notification.md](file:///d:/DoAnCaNhan/docs/srs/07-review-and-notification.md) | Thông báo bất đồng bộ qua Postgres-backed queue (`enqueue()` abstraction): Email giao dịch (Brevo) & In-app Notification cho các sự kiện Order/Payment/Shipment/Return/Promotion; cài đặt bật/tắt thông báo. |

### 2.2 Phạm vi Out-of-Scope V1.0 & Lộ trình Phase 12 (DA/DS/AI)
| Hạng mục | Trạng thái | Lý do loại khỏi V1.0 / Thời điểm triển khai |
| :--- | :--- | :--- |
| Multi-vendor Marketplace | **Out-of-Scope** | Trái mô hình Online Store 1 cửa hàng (ADR-0001). |
| Pre-order & Giao hàng quốc tế | **Out-of-Scope V1.0** | Giữ chặt nghiệp vụ tồn kho In-stock, VND và vận chuyển nội địa (ADR-0001). |
| Guest Checkout (Mua không cần tài khoản) | **Out-of-Scope V1.0** | Đảm bảo kiểm soát giới hạn Coupon/Customer, Verified Buyer và bảo mật tra cứu Order (ADR-0002). |
| Flash Sale & Đổi size 2 chiều tự động | **Deferred (V1.1+)** | Tránh high-contention kho hàng và luồng tạo đơn đối ứng phức tạp ngay bản đầu (ADR-0002). |
| Loyalty / Tích điểm thành viên & SMS OTP trả phí | **Deferred (V1.1+)** | Tối ưu chi phí và phạm vi V1.0 demo ($0/no-card). |
| Elasticsearch / OpenSearch | **Deferred (Scale > 50k SP)** | PostgreSQL FTS + `pg_trgm` đủ mạnh cho 300–5.000 Product (ADR-0003). |
| **AI Visual Search** (Tìm kiếm bằng hình ảnh) | **Phase 12 (Post-MVP)** | Tách riêng tại `docs/ai_ml_spec.md`; V1.0 chỉ chuẩn hóa ảnh sản phẩm trên Cloudinary (storage abstraction) & bật sẵn `pgvector` trên Supabase. |
| **AI ABSA Review** (Phân tích cảm xúc theo khía cạnh) | **Phase 12 (Post-MVP)** | Cần dữ liệu review thực tế từ V1.0; V1.0 chỉ chuẩn hóa cấu trúc bảng `reviews`. |
| **Anonymous Purchase Intent** (Dự đoán ý định mua ẩn danh) | **Phase 12 (Post-MVP)** | Cần dữ liệu clickstream thực tế; V1.0 chỉ giữ chân cắm `anonymous_session_id` nhẹ. |

---
## 3. Actors & Ma trận Phân quyền Tổng thể (Global RBAC Matrix)

### 3.1 Danh sách Actors `[Confirmed]`
Hệ thống gồm **6 vai trò có tài khoản** (quản lý qua RBAC + Permission) và **1 nhóm khách vãng lai chưa đăng nhập**:

| Mã Role | Tên hiển thị | Mô tả trách nhiệm chính |
| :--- | :--- | :--- |
| `GUEST` *(không lưu DB)* | Khách vãng lai (**Guest**) | Duyệt Catalog, tìm kiếm/lọc, xem chi tiết Product, quản lý **Cart** tạm (gắn `anonymous_session_id`), đăng ký/đăng nhập. Bắt buộc đăng nhập khi nhấn Checkout. |
| `CUSTOMER` | Khách hàng (**Customer**) | Toàn bộ quyền của `GUEST` + đặt **Order**, thanh toán, theo dõi **Shipment**, thực hiện **Order Cancellation** hợp lệ, gửi **Return Request**, quản lý hồ sơ/sổ địa chỉ/Wishlist, dùng **Coupon**, tạo **Review** (nếu là **Verified Buyer**), nhận thông báo. |
| `CS_STAFF` | Nhân viên CSKH | Xem thông tin Customer & Order, hỗ trợ xử lý **Return Request** (tiếp nhận/kiểm tra), kiểm duyệt Review (ẩn/hiện/phản hồi), xem tồn kho (chỉ đọc) để tư vấn khách. |
| `ORDER_STAFF` | Nhân viên xử lý đơn | Xem/xác nhận **Order**, cập nhật trạng thái xử lý đơn, tạo vận đơn **Shipment** (GHN), in phiếu giao, thực hiện **Order Cancellation** trước bàn giao vận chuyển, xử lý trạng thái nhận hàng hoàn. |
| `WAREHOUSE_MANAGER` | Quản lý kho | Quản lý **Warehouse**, nhập kho, xuất kho, điều chỉnh tồn kho, kiểm kê kho, xem lịch sử giao dịch kho, thiết lập ngưỡng cảnh báo sắp hết hàng, xem danh sách SKU/Product. |
| `ADMIN` | Quản trị viên vận hành | Toàn quyền vận hành kinh doanh: Catalog (Product/Variant/SKU/Category/Brand), Promotion (Coupon), Order, Payment, Shipping, Inventory, Review, Banner & Nội dung trang tĩnh, Báo cáo thống kê, quản lý tài khoản Customer & nhân viên cấp dưới (`ORDER_STAFF`, `WAREHOUSE_MANAGER`, `CS_STAFF`). **Không** được sửa/xóa `SUPER_ADMIN` hoặc thay đổi cấu trúc quyền hệ thống gốc. |
| `SUPER_ADMIN` | Siêu quản trị viên | Toàn quyền hệ thống (`*`), bao gồm quản lý tài khoản `ADMIN`, cấu hình Role & Permission, cấu hình tham số hệ thống nhạy cảm, xem và xuất toàn bộ **Audit Logs**. |

### 3.2 Ma trận Phân quyền Tổng thể (Global RBAC Matrix)
> **Ký hiệu:** `R` = Xem (Read), `C` = Tạo (Create), `U` = Sửa (Update), `D` = Xóa/Ẩn/Khóa (Delete/Lock), `A` = Phê duyệt / Thao tác nghiệp vụ đặc thù (Approve/Execute), `E` = Xuất dữ liệu (Export), `Own` = Chỉ dữ liệu của chính mình, `—` = Không có quyền.

| Module / Tài nguyên | `CUSTOMER` | `CS_STAFF` | `ORDER_STAFF` | `WAREHOUSE_MANAGER` | `ADMIN` | `SUPER_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **1. Hồ sơ cá nhân & Sổ địa chỉ** | R,C,U,D (Own) | R (Own) | R (Own) | R (Own) | R (Own) | R (Own) |
| **2. Quản lý tài khoản Customer** | — | R | R (cơ bản) | — | R,U,D (Khóa) | R,U,D (Khóa),E |
| **3. Quản lý tài khoản Nhân viên** | — | — | — | — | R,C,U,D *(trừ ADMIN/SUPER_ADMIN)* | R,C,U,D *(tất cả)* |
| **4. Quản lý Role & Permission** | — | — | — | — | R | R,C,U,D |
| **5. Catalog (Product, Variant, SKU, Category, Brand)** | R *(Active)* | R | R | R *(SKU)* | R,C,U,D | R,C,U,D |
| **6. Kho hàng (Inventory, Nhập/Xuất/Kiểm kê)** | — | R *(Available)* | R *(Available)* | R,C,U,A,E | R,C,U,A,E | R,C,U,A,E |
| **7. Giỏ hàng (Cart) & Wishlist** | R,C,U,D (Own) | — | — | — | — | — |
| **8. Đơn hàng (Order)** | R,C,A *(Order Cancellation Own)* | R,U *(Ghi chú)* | R,U,A *(Xác nhận/Order Cancellation)* | R *(Phiếu xuất)* | R,U,A,E | R,U,A,E |
| **9. Vận chuyển (Shipment — GHN)** | R *(Own)* | R | R,C,U,A *(Tạo/Hủy vận đơn)* | R,A *(Bàn giao kho)* | R,C,U,A,E | R,C,U,A,E |
| **10. Thanh toán (Payment) & Hoàn tiền** | R *(Own)* | R,A *(Đề xuất hoàn tiền)* | R *(Trạng thái)* | — | R,A *(Duyệt hoàn tiền)*,E | R,A,E |
| **11. Trả hàng (Return Request)** | R,C *(Own)* | R,U,A *(Tiếp nhận/Duyệt sơ bộ)* | R,A *(Xác nhận nhận hàng hoàn)* | R,A *(Nhập lại kho nếu đạt)* | R,U,A,E | R,U,A,E |
| **12. Khuyến mãi (Coupon)** | R *(Áp dụng)* | R | R | — | R,C,U,D,E | R,C,U,D,E |
| **13. Đánh giá (Review)** | R,C,U,D *(Own Verified Buyer)* | R,U,D *(Ẩn/Phản hồi)* | — | — | R,U,D *(Duyệt/Ẩn/Phản hồi)* | R,U,D |
| **14. Banner & Nội dung trang tĩnh (CMS)** | R *(Published)* | — | — | — | R,C,U,D | R,C,U,D |
| **15. Dashboard & Báo cáo doanh thu / bán chạy / tồn kho** | — | — | R *(Đơn hàng)* | R *(Tồn kho)* | R,E *(Đầy đủ)* | R,E *(Đầy đủ)* |
| **16. Thông báo (Notification)** | R,U *(Own)* | R,U *(Own)* | R,U *(Own)* | R,U *(Own)* | R,C *(Gửi chiến dịch)*,U | R,C,U |
| **17. Audit Logs (Nhật ký nhân viên)** | — | — | — | — | R *(Nhân viên cấp dưới)* | R,E *(Toàn hệ thống)* |

---
## 4. Global Business Rules (Quy tắc nghiệp vụ toàn cục)

Mọi module trong hệ thống bắt buộc tuân thủ 14 quy tắc toàn cục sau:

| Mã | Tên quy tắc | Mô tả chi tiết | Phân loại |
| :--- | :--- | :--- | :--- |
| **GBR-01** | Tiền tệ duy nhất VND | Mọi giá bán, giá gốc, phí vận chuyển, số tiền giảm giá và tổng đơn lưu dưới dạng số nguyên `BIGINT` (đơn vị VNĐ, không dùng `FLOAT`/`DOUBLE`, không có phần thập phân). | `[Confirmed]` |
| **GBR-02** | Chuẩn thời gian & Múi giờ | Mọi cột thời gian lưu trong PostgreSQL dạng `TIMESTAMPTZ` (UTC). Mọi tính toán nghiệp vụ theo ngày (hiệu lực Coupon, báo cáo doanh thu theo ngày, mốc 7 ngày Return Request) quy đổi theo múi giờ `Asia/Ho_Chi_Minh` (UTC+7). | `[Confirmed]` |
| **GBR-03** | Bắt buộc lớp Variant / SKU | Mọi **Product** (kể cả phụ kiện không có size/màu) phải có ít nhất 1 **Variant** với mã **SKU** duy nhất. Giỏ hàng, tồn kho và đơn hàng chỉ tham chiếu tới `variant_id`/`sku`, không bao giờ tham chiếu trực tiếp `product_id` để trừ kho. | `[Confirmed]` |
| **GBR-04** | Zero-Trust Client Pricing | Backend tuyệt đối không tin tưởng giá bán, số tiền giảm giá, phí vận chuyển hay tổng tiền gửi từ Frontend. Mọi phép tính tiền tại Cart/Checkout/Create Order phải truy xuất trực tiếp từ DB và Carrier Adapter tại thời điểm xử lý. | `[Confirmed]` |
| **GBR-05** | Snapshot bất biến cho Order | Khi **Order** được tạo, hệ thống phải lưu cứng (snapshot) tên Product, mã SKU, thuộc tính Variant (Màu/Size), ảnh đại diện, đơn giá bán, giá gốc, thông tin Coupon đã áp dụng và toàn bộ thông tin địa chỉ người nhận. Việc Admin sửa/xóa Product hoặc Customer sửa địa chỉ sau đó không được làm biến đổi Order cũ. | `[Confirmed]` |
| **GBR-06** | Tách biệt 4 trục trạng thái | Không gộp trạng thái vào 1 cột duy nhất. Mỗi **Order** quản lý độc lập 4 trục: `order_status` (xử lý đơn), `payment_status` (thanh toán), `shipment_status` (vận chuyển), `return_status` (trả hàng hoàn tiền). | `[Confirmed]` |
| **GBR-07** | Chống bán âm tuyệt đối | Công thức bất biến: `Available Quantity = On-hand Quantity - Reserved Quantity >= 0`. Mọi thao tác giữ hàng (15 phút tại Checkout) và trừ kho phải thực hiện trong Database Transaction dùng **Atomic Conditional Update** (`WHERE on_hand - reserved >= :qty`) kết hợp **Optimistic Locking (`version`)** và ràng buộc `CHECK (on_hand >= 0 AND reserved >= 0 AND on_hand >= reserved)`. | `[Confirmed]` |
| **GBR-08** | Xác thực bắt buộc khi Checkout | **Guest** được phép xem Product và lưu **Cart** ẩn danh, nhưng bắt buộc đăng nhập hoặc đăng ký (Email; Google OAuth2 nếu đã triển khai) trước khi vào bước xác nhận đặt hàng (Checkout). Sau khi đăng nhập, Cart ẩn danh phải được gộp tự động vào Cart của **Customer**. | `[Confirmed]` |
| **GBR-09** | Chính sách Order Cancellation & Return Request | **Customer** chỉ được tự thực hiện **Order Cancellation** khi đơn chưa bàn giao cho đơn vị vận chuyển (`shipment_status` chưa tới `PICKED_UP`/`IN_TRANSIT`). **Return Request** chỉ được tạo trong vòng **7 ngày** (168 giờ) kể từ thời điểm `delivered_at`. | `[Confirmed]` |
| **GBR-10** | Quy tắc Verified Buyer | Chỉ **Verified Buyer** (Customer có Order chứa SKU đó ở trạng thái giao thành công `DELIVERED`) mới được tạo **Review**, tối đa **1 lần cho mỗi SKU trên mỗi Order**. | `[Confirmed]` |
| **GBR-11** | Idempotency bắt buộc | Tất cả Webhook từ ZaloPay, GHN và API tạo Order (`POST /orders`) bắt buộc hỗ trợ **Idempotency** (khóa duy nhất theo `provider_transaction_id` / `idempotency_key`) để ngăn tạo đơn trùng, trừ kho trùng hoặc cộng tiền trùng khi mạng chập chờn / webhook gửi lặp. | `[Confirmed]` |
| **GBR-12** | Adapter Pattern cho tích hợp ngoài | Mọi gọi API thanh toán và vận chuyển đi qua interface `PaymentGatewayAdapter` và `ShippingCarrierAdapter`. Nghiệp vụ lõi của Order không được phụ thuộc vào cấu trúc payload riêng của ZaloPay hay GHN. | `[Confirmed]` |
| **GBR-13** | Soft Delete thực thể lõi | Không xóa vật lý (`DELETE`) đối với `users`, `products`, `product_variants`, `categories`, `coupons`, `warehouses` khi đã phát sinh dữ liệu liên kết; sử dụng `deleted_at` / `status = ARCHIVED` để bảo toàn tính toàn vẹn lịch sử. | `[Proposal]` |
| **GBR-14** | Audit Trail thao tác nhạy cảm | Mọi thao tác tạo/sửa/xóa/khóa/duyệt của nhân viên (`SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`) liên quan đến tài khoản, phân quyền, giá bán, tồn kho, trạng thái đơn, hoàn tiền và Coupon đều phải ghi nhận vào bảng `audit_logs`. | `[Confirmed]` |

---
## 5. Non-Functional Requirements (Yêu cầu phi chức năng)

### 5.1 Hiệu năng (Performance — `NFR-PERF`)
| Mã | Chỉ số | Mục tiêu (Target) | Ghi chú đo kiểm |
| :--- | :--- | :--- | :--- |
| `NFR-PERF-01` | API Read Catalog / Product Detail (có cache lớp ứng dụng/HTTP) | P95 ≤ 150 ms; P99 ≤ 300 ms | V1.0 demo (1 instance): dùng cache in-process/HTTP response cache (Next.js/server) khi phù hợp; V1.0 demo không dùng cache dịch vụ ngoài. Đo bằng k6 ở tải danh định. |
| `NFR-PERF-02` | API Search & Filter (PostgreSQL FTS + `pg_trgm`) | P95 ≤ 300 ms; P99 ≤ 600 ms | Với ≤ 5.000 Product & ≤ 35.000 SKU, có GIN/B-Tree index. |
| `NFR-PERF-03` | API Cart (Add/Update/Get) | P95 ≤ 200 ms; P99 ≤ 400 ms | Kiểm tra `Available Quantity` real-time. |
| `NFR-PERF-04` | API Checkout / Create Order (Transaction + Reserve Stock) | P95 ≤ 600 ms; P99 ≤ 1.200 ms | Không tính độ trễ mạng của cổng ZaloPay/GHN bên ngoài. |
| `NFR-PERF-05` | Webhook Ingestion (ZaloPay / GHN) | Phản hồi HTTP 200 trong ≤ 500 ms | Xác thực chữ ký + cập nhật DB + đẩy tác vụ qua `enqueue()` vào Postgres-backed queue (email/side effects). |
| `NFR-PERF-06` | Tỷ lệ lỗi hệ thống (Error Rate — 5xx) | < 0,1% trong tải bình thường; < 1% trong tải đỉnh | Loại trừ lỗi nghiệp vụ hợp lệ (4xx như hết hàng, sai Coupon). |
| `NFR-PERF-07` | Storefront Web Vitals (Mobile 4G) | LCP ≤ 2,5 giây; CLS ≤ 0,1 | Ảnh phục vụ qua Cloudinary (CDN/resize/WebP/AVIF qua storage abstraction), lazy loading. Có thể đổi sang object storage khác ở phase sau qua abstraction. |

### 5.2 Bảo mật (Security — `NFR-SEC`)
| Mã | Hạng mục | Yêu cầu cụ thể |
| :--- | :--- | :--- |
| `NFR-SEC-01` | Mã hóa mật khẩu | Dùng `bcrypt` (cost ≥ 12). Tuyệt đối không lưu plaintext hoặc dùng MD5/SHA1. |
| `NFR-SEC-02` | Phiên đăng nhập & Token | JWT Access Token ngắn hạn (15 phút) + Refresh Token dài hạn (7–30 ngày) lưu trong `HttpOnly; Secure; SameSite=Lax` Cookie, áp dụng **Refresh Token Rotation** và phát hiện tái sử dụng token (Reuse Detection → thu hồi toàn bộ phiên). |
| `NFR-SEC-03` | Phân quyền & Chống IDOR | Mọi API quản trị bắt buộc qua `JwtAuthGuard` + `PermissionsGuard`. Mọi API của Customer truy cập tài nguyên cá nhân (Order, Address, Cart, Return Request) bắt buộc kiểm tra `resource.user_id === currentUser.id`. |
| `NFR-SEC-04` | Chống Brute-force & DDoS nhẹ | Rate limiting in-process (NestJS Throttler) cho API public (1 instance demo). **Counter/lockout đăng nhập sai của REQ-13 lưu trong DB** (`failed_login_count`, `locked_until` hoặc tương đương) để không mất khi restart/cold start. Gợi ý ngưỡng: Login khóa 15 phút sau 5 lần sai; Forgot Password tối đa 3 lần/15 phút; API công khai tối đa 100 req/phút/IP. Khi scale multi-instance chuyển sang shared store. |
| `NFR-SEC-05` | Bảo mật Webhook | Xác thực chữ ký HMAC-SHA256 / MAC theo tài liệu ZaloPay & GHN trước khi xử lý; từ chối ngay (HTTP 401/403) và ghi log cảnh báo nếu sai chữ ký. |
| `NFR-SEC-06` | Bảo mật dữ liệu thanh toán | Tuyệt đối **không lưu** số thẻ tín dụng, CVV, mã PIN hay mật khẩu ví điện tử trong DB (tuân thủ nguyên tắc PCI-DSS SAQ-A khi redirect qua cổng). |
| `NFR-SEC-07` | Chống lỗ hổng OWASP Top 10 | Parameterized Queries (ORM/Query Builder chống SQLi), Output Encoding & Sanitization (chống XSS), CORS whitelist domain chính thức, HTTPS/TLS 1.3 bắt buộc, Validate MIME-type + magic bytes + giới hạn dung lượng (≤ 5MB/ảnh) khi upload file. |
| `NFR-SEC-08` | Quản lý Secrets | Không hardcode secret trong mã nguồn/Git; quản lý qua Environment Variables trên Vercel/Render/Supabase/Cloudinary/Brevo, xoay vòng khóa định kỳ. |

### 5.3 Khả năng sẵn sàng & Phục hồi (Availability & Reliability — `NFR-AVAIL`)
| Mã | Chỉ số | Yêu cầu |
| :--- | :--- | :--- |
| `NFR-AVAIL-01` | Uptime SLA | V1.0 demo (Render Free): **best-effort availability**, chấp nhận cold start khi không có traffic. Mục tiêu production (paid/non-sleep): ≥ 99,5% giai đoạn 1 và ≥ 99,9% giai đoạn 3 (50.000 tài khoản). |
| `NFR-AVAIL-02` | Webhook dưới môi trường Free (cold start) | V1.0 demo (no-card) dùng Render Free; chấp nhận cold start sau ~15 phút không traffic nên webhook ZaloPay/GHN có thể timeout/miss. Bắt buộc có UptimeRobot ping `GET /health` mỗi 5 phút + alert email; `/health` thực hiện truy vấn DB thật, nhẹ (real lightweight DB query) và báo `503` khi DB lỗi. Wake service trước khi test webhook; nếu miss thì đối soát/reconcile thủ công từ admin/log/dashboard. Khi cần ổn định webhook production, nâng cấp instance paid/non-sleep — ADR-0003. |
| `NFR-AVAIL-03` | Backup & Restore | Automated Daily Backup trên Supabase PostgreSQL (theo khả năng gói đang dùng) + PITR ở giai đoạn tăng trưởng/trả phí. Mục tiêu `RPO ≤ 24 giờ` (Giai đoạn 1) → `≤ 15 phút` (Giai đoạn 3); `RTO ≤ 2 giờ`. |
| `NFR-AVAIL-04` | Xử lý bất đồng bộ tin cậy | Tác vụ gửi Email/In-app notification, đồng bộ thông báo và giải phóng `stock_reservations` hết hạn 15 phút chạy qua **Postgres-backed queue** (`enqueue()` abstraction) có retry exponential backoff (tối đa 3–5 lần) và trạng thái dead-letter trong DB. Worker/scheduler chạy chung process NestJS (1 Render web service). Render Free ngủ khi không có request nên job delayed/cron có thể bị trễ ở demo. |

### 5.4 Khả năng mở rộng theo 3 giai đoạn (Scalability — `NFR-SCALE`) `[Assumption]`
> **Nguyên tắc:** Không đồng nhất 50.000 tài khoản đăng ký với 50.000 người dùng truy cập đồng thời (CCU). Các con số dưới đây là giả định quy hoạch năng lực để phục vụ Load Testing (k6) và dự trù hạ tầng:

| Thông số quy hoạch | Giai đoạn 1: Khởi đầu (1k–5k TK) | Giai đoạn 2: Phát triển (10k–20k TK) | Giai đoạn 3: Mục tiêu (50k TK) |
| :--- | :---: | :---: | :---: |
| Tổng tài khoản Customer | 1.000 – 5.000 | 10.000 – 20.000 | 50.000 |
| MAU (Người dùng hoạt động/tháng ~30%) | 300 – 1.500 | 3.000 – 6.000 | 15.000 |
| DAU (Người dùng hoạt động/ngày ~20% MAU) | 60 – 300 | 600 – 1.200 | 3.000 |
| CCU trung bình / Cao điểm (Peak) | 10 / 50 | 40 / 200 | 120 / 500 |
| Requests Per Second (RPS) TB / Peak | 2 – 5 / 25 | 15 – 25 / 100 | 40 – 60 / 250 |
| Số lượng Product / SKU | 300 – 1.000 / 2k – 8k | 1.000 – 2.500 / 8k – 20k | 2.500 – 5.000 / 20k – 35k |
| Số Order / ngày (TB / Cao điểm) | 20 – 50 / 100 | 100 – 250 / 500 | 300 – 600 / 1.500 |
| Dung lượng ảnh & media (Cloudinary, storage abstraction) | ~5 – 15 GB | ~20 – 50 GB | ~60 – 150 GB (có thể đổi object storage khác qua abstraction) |
| Tăng trưởng Database / năm | ~0,5 – 1 GB | ~2 – 5 GB | ~10 – 20 GB |
| Hạ tầng triển khai khuyến nghị | Vercel Hobby + Render Free (1 web service) + Supabase Free + Cloudinary Free + Brevo + UptimeRobot (**$0/no-card**, best-effort, cold start) | Vercel Pro + Render paid (non-sleep) + Supabase Pro + Cloudinary/object storage trả phí; cân nhắc tách worker/queue adapter khi cần | Docker trên VPS/Cloud (2–4 Backend replicas + Load Balancer + Managed PostgreSQL + queue/cache managed + object storage) |

> **Ghi chú V1.0 demo (Render Free):** Service có thể sleep khi không có request; UptimeRobot ping `/health` mỗi 5 phút để giảm sleep/cảnh báo down, nhưng delayed job/cron của Postgres-backed queue vẫn có thể bị trễ trong cửa sổ sleep/cold start. Job chạy nền là best-effort khi app awake; mọi logic đúng đắn (hết hạn reservation, coupon, timeout) phải có kiểm tra tại thời điểm đọc/ghi (lazy sweep). `/health` nên dùng truy vấn DB thật, nhẹ và cần theo dõi email cảnh báo inactivity/pause của Supabase.

### 5.5 Khả năng bảo trì & Truy vết (Maintainability & Auditability — `NFR-MAINT`, `NFR-AUDIT`)
- **Kiến trúc Modular Monolith (`NFR-MAINT-01`):** Các module NestJS giao tiếp qua public Service interface hoặc Domain Events nội bộ; cấm truy vấn chéo trực tiếp bảng DB thuộc sở hữu module khác (trừ query đọc báo cáo có kiểm soát).
- **Di trú dữ liệu (`NFR-MAINT-02`):** Mọi thay đổi schema DB bắt buộc đi qua migration version-controlled (Prisma/TypeORM/Drizzle migration), có kịch bản rollback.
- **Giám sát & Logging (`NFR-AUDIT-01`):** Structured JSON Logging có `request_id` (correlation ID) xuyên suốt request; Error tracking (Sentry giai đoạn sau nếu cần); Health Check endpoint `GET /health` kiểm tra app + DB bằng truy vấn DB thật, nhẹ (ví dụ đọc health marker/config row) và có thể kèm trạng thái queue worker; không dùng hardcoded health query. V1.0 demo không phụ thuộc external cache bắt buộc.
- **Audit Logs nghiệp vụ (`NFR-AUDIT-02`):** Lưu tối thiểu 12 tháng, ghi rõ `actor_id`, `actor_role`, `action`, `entity_type`, `entity_id`, `old_values`, `new_values`, `ip_address`, `user_agent`, `created_at`.

---
## 6. Sitemap Chức năng Cơ bản

> **Lưu ý quan trọng (`[Confirmed]` — ADR-0003):** Tài liệu này chỉ định nghĩa **Sitemap và phạm vi chức năng** của từng màn hình để đồng bộ giữa BA, Frontend, Backend và QA. Toàn bộ **UI/UX Visual Design** (phong cách thiết kế, bảng màu, typography, component library, wireframe/mockup chi tiết) sẽ do chủ dự án quy định sau trong tài liệu riêng `DESIGN.md`.

### 6.1 Storefront — 11 Màn hình Khách hàng (Next.js App Router)
| STT | Màn hình | Route dự kiến | Yêu cầu Auth | Chức năng cốt lõi |
| :---: | :--- | :--- | :---: | :--- |
| 1 | **Trang chủ** | `/` | Công khai | Hiển thị Banner chiến dịch, Category nổi bật, Product mới nhất, Product bán chạy, thanh tìm kiếm nhanh. |
| 2 | **Danh sách sản phẩm** | `/products` | Công khai | Hiển thị lưới Product (phân trang), bộ lọc đa tiêu chí (Category, Brand, giá, màu, size, chất liệu), sắp xếp. |
| 3 | **Trang danh mục** | `/categories/[slug]` | Công khai | Breadcrumb cây Category cha–con, ảnh/mô tả Category, danh sách Product thuộc Category (kèm bộ lọc). |
| 4 | **Chi tiết sản phẩm** | `/products/[slug]` | Công khai | Thư viện ảnh/video, chọn Variant (Màu/Size) cập nhật giá & `Available Quantity` tức thời, hướng dẫn chọn size, mô tả/chất liệu/bảo quản, nút Thêm vào Cart / Wishlist, danh sách Review & điểm trung bình. |
| 5 | **Trang tìm kiếm** | `/search?q=...` | Công khai | Gợi ý từ khóa, kết quả tìm kiếm theo tên/mã SKU (FTS + `pg_trgm`), bộ lọc thu hẹp, trạng thái không có kết quả kèm gợi ý. |
| 6 | **Trang giỏ hàng** | `/cart` | Công khai *(gộp khi login)* | Danh sách SKU trong Cart, tăng/giảm số lượng, đổi Màu/Size, xóa SKU, cảnh báo thay đổi giá / hết hàng, nhập thử **Coupon**, nút "Tiến hành đặt hàng" (chuyển hướng đăng nhập nếu chưa Auth). |
| 7 | **Trang thanh toán (Checkout)** | `/checkout` | **Bắt buộc (`CUSTOMER`)** | Chọn/thêm địa chỉ giao hàng (khớp Tỉnh/Quận/Phường GHN), xem phí vận chuyển tính real-time, áp dụng **Coupon**, chọn phương thức thanh toán (COD / ZaloPay), xác nhận đặt **Order** (giữ kho 15 phút). |
| 8 | **Theo dõi đơn hàng** | `/account/orders/[code]` | **Bắt buộc (`CUSTOMER`)** | Chi tiết snapshot Order, timeline 4 trục trạng thái (Order / Payment / Shipment / Return), mã vận đơn GHN, nút Thanh toán lại (nếu chưa hết hạn 15 phút), nút **Order Cancellation** (Hủy đơn) nếu hợp lệ, nút Gửi **Return Request** (trong 7 ngày). |
| 9 | **Trang tài khoản** | `/account/*` | **Bắt buộc (`CUSTOMER`)** | Quản lý hồ sơ cá nhân, đổi mật khẩu, quản lý sổ địa chỉ giao hàng (chọn mặc định), lịch sử Order, hộp thư thông báo (In-app Notifications) & cài đặt thông báo, đăng xuất (1 thiết bị / tất cả thiết bị). |
| 10 | **Trang yêu thích (Wishlist)** | `/account/wishlist` | **Bắt buộc (`CUSTOMER`)** | Danh sách Product đã lưu Wishlist, hiển thị trạng thái còn/hết hàng, nút bỏ yêu thích hoặc chuyển nhanh sang trang chi tiết để chọn Variant. |
| 11 | **Trang đánh giá của tôi** | `/account/reviews` | **Bắt buộc (`CUSTOMER`)** | Danh sách SKU từ các Order đã giao thành công (`DELIVERED`) đang chờ **Review** (đủ điều kiện **Verified Buyer**) và danh sách Review đã gửi (sửa/xóa theo chính sách). |

*(Bổ sung các trang hệ thống phụ trợ: Đăng nhập `/login`, Đăng ký `/register`, Quên/Đặt lại mật khẩu `/forgot-password`, `/reset-password`, Xác thực Email `/verify-email`, Kết quả thanh toán `/payment/result`, Trang nội dung tĩnh `/pages/[slug]` như Chính sách đổi trả / Hướng dẫn chọn size).*

### 6.2 Admin Portal — 10 Màn hình Quản trị
| STT | Màn hình | Route dự kiến | Role được phép truy cập | Chức năng cốt lõi |
| :---: | :--- | :--- | :--- | :--- |
| 1 | **Dashboard tổng quan** | `/admin` | `SUPER_ADMIN`, `ADMIN`, `ORDER_STAFF`, `WAREHOUSE_MANAGER` *(widget theo quyền)* | KPI doanh thu, số Order hôm nay/tháng, Product bán chạy, cảnh báo SKU sắp hết hàng, đơn chờ xử lý. |
| 2 | **Quản lý sản phẩm** | `/admin/products` | `SUPER_ADMIN`, `ADMIN` *(Read: các staff khác)* | Tạo/sửa/ẩn Product, quản lý ảnh/video (Cloudinary qua storage abstraction), thuộc tính mô tả, gán Category & Brand. |
| 3 | **Quản lý danh mục** | `/admin/categories` | `SUPER_ADMIN`, `ADMIN` | Quản lý cây Category cha–con, kéo/đổi thứ tự hiển thị, ảnh Category, slug. |
| 4 | **Quản lý biến thể & SKU** | `/admin/products/[id]/variants` | `SUPER_ADMIN`, `ADMIN` *(Read: `WAREHOUSE_MANAGER`)* | Quản lý bộ thuộc tính (Màu, Size...), sinh/chỉnh sửa Variant, mã SKU, giá bán/giá gốc riêng, ảnh theo màu. |
| 5 | **Quản lý kho hàng** | `/admin/inventory` | `SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER` | Xem tồn kho theo SKU (`On-hand`, `Reserved`, `Available`), tạo phiếu Nhập/Xuất/Điều chỉnh/Kiểm kê kho, xem sổ cái lịch sử kho, cấu hình ngưỡng cảnh báo thấp. |
| 6 | **Quản lý đơn hàng & Vận chuyển** | `/admin/orders` | `SUPER_ADMIN`, `ADMIN`, `ORDER_STAFF`, `CS_STAFF` *(hạn chế)* | Danh sách Order lọc theo 4 trục trạng thái, xác nhận đơn, tạo/hủy vận đơn GHN, in phiếu giao, xử lý Return Request và duyệt hoàn tiền. |
| 7 | **Quản lý khách hàng & Nhân viên (RBAC)** | `/admin/users` & `/admin/roles` | `SUPER_ADMIN`, `ADMIN`, `CS_STAFF` *(chỉ xem Customer)* | Xem/khóa/mở khóa Customer; tạo/sửa/khóa nhân viên; quản lý Role & Permission (`SUPER_ADMIN`); xem **Audit Logs** nhân viên. |
| 8 | **Quản lý khuyến mãi (Coupon)** | `/admin/coupons` | `SUPER_ADMIN`, `ADMIN` | Tạo/sửa/vô hiệu hóa Coupon (%, tiền cố định, freeship), điều kiện áp dụng, theo dõi lượt sử dụng thực tế. |
| 9 | **Quản lý đánh giá & Nội dung (CMS)** | `/admin/reviews` & `/admin/cms` | `SUPER_ADMIN`, `ADMIN`, `CS_STAFF` *(chỉ Review)* | Kiểm duyệt/ẩn/phản hồi Review của Verified Buyer; quản lý Banner trang chủ & trang nội dung tĩnh (`ADMIN`/`SUPER_ADMIN`). |
| 10 | **Báo cáo doanh thu & Thống kê** | `/admin/reports` | `SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER` *(báo cáo tồn kho)* | Báo cáo doanh thu theo ngày/tháng/phương thức thanh toán, top Product/SKU bán chạy, báo cáo giá trị hàng tồn & xuất nhập kho, xuất CSV/Excel. |

---

## 7. Mục lục liên kết & Ma trận Truy vết (Traceability Index)

Bộ tài liệu dự án được tổ chức thống nhất dưới thư mục `docs/`, đảm bảo truy vết hai chiều từ Yêu cầu nghiệp vụ → Thiết kế hệ thống → Kiểm thử → Lộ trình triển khai:

### 7.1 Nền tảng Domain & Quyết định Kiến trúc
- [docs/GLOSSARY.md](file:///d:/DoAnCaNhan/docs/GLOSSARY.md) — Ngôn ngữ domain chuẩn (21 thuật ngữ cốt lõi & danh sách từ cần tránh).
- [docs/adr/0001-online-store-scope-and-phased-ai.md](file:///d:/DoAnCaNhan/docs/adr/0001-online-store-scope-and-phased-ai.md) — ADR-0001: Mô hình Online Store In-stock nội địa VN & đẩy AI sang Phase 12.
- [docs/adr/0002-core-domain-policies.md](file:///d:/DoAnCaNhan/docs/adr/0002-core-domain-policies.md) — ADR-0002: Chính sách Auth khi Checkout, Kho Optimistic/Atomic, ZaloPay/GHN Sandbox qua Adapter.
- [docs/adr/0003-tech-stack-architecture-and-paas-deployment.md](file:///d:/DoAnCaNhan/docs/adr/0003-tech-stack-architecture-and-paas-deployment.md) — ADR-0003: Gói 2 Professional, Stack TypeScript Modular Monolith, triển khai $0/no-card (Vercel Hobby + Render Free + Supabase + Cloudinary + Brevo), Postgres-backed queue (`enqueue()`).

### 7.2 Chi tiết 7 tài liệu SRS theo nhóm Module (`docs/srs/`)
| Tài liệu | Module bao phủ | Mã FR / UC / BR / EC |
| :--- | :--- | :--- |
| [01-customer-and-rbac.md](file:///d:/DoAnCaNhan/docs/srs/01-customer-and-rbac.md) | Module 01 (Customer & Auth) & Module 12 (Admin Dashboard, CMS & RBAC) | `FR-01-*`, `FR-12-*`, `UC-01-*`, `UC-12-*`, `BR-01-*`, `BR-12-*`, `EC-01-*`, `EC-12-*` |
| [02-catalog-and-search.md](file:///d:/DoAnCaNhan/docs/srs/02-catalog-and-search.md) | Module 02 (Product & Variant/SKU), Module 03 (Category), Module 04 (Search & Filter) | `FR-PRD-*`, `FR-CAT-*`, `FR-SRC-*`, `BR-PRD-*`, `BR-CAT-*`, `BR-SRC-*`, `UC-*` |
| [03-inventory.md](file:///d:/DoAnCaNhan/docs/srs/03-inventory.md) | Module 09 (Inventory & Warehouse — Atomic Reserve / Optimistic Lock / Lazy Sweep) | `FR-INV-*`, `BR-INV-*`, `UC-INV-*`, `EC-INV-*` |
| [04-cart-and-promotion.md](file:///d:/DoAnCaNhan/docs/srs/04-cart-and-promotion.md) | Module 05 (Cart) & Module 10 (Promotion / Coupon) | `FR-CART-*`, `FR-PROMO-*`, `BR-CART-*`, `BR-PROMO-*`, `UC-CART-*`, `UC-PROMO-*`, `EC-CART-*`, `EC-PROMO-*` |
| [05-order-and-return.md](file:///d:/DoAnCaNhan/docs/srs/05-order-and-return.md) | Module 06 (Order & Return Request) | `FR-ORD-*`, `BR-ORD-*`, `UC-ORD-*`, `EC-ORD-*` |
| [06-payment-and-shipping.md](file:///d:/DoAnCaNhan/docs/srs/06-payment-and-shipping.md) | Module 07 (Payment — COD/ZaloPay) & Module 08 (Shipping — GHN) | `FR-07-*`, `FR-08-*`, `BR-07-*`, `BR-08-*`, `UC-07-*`, `UC-08-*`, `EC-07-*`, `EC-08-*` |
| [07-review-and-notification.md](file:///d:/DoAnCaNhan/docs/srs/07-review-and-notification.md) | Module 11 (Review — Verified Buyer) & Module 13 (Notification — Postgres-backed queue `enqueue()`, Brevo Email/In-app) | `FR-11-*`, `FR-13-*`, `BR-11-*`, `BR-13-*`, `UC-11-*`, `UC-13-*`, `EC-11-*`, `EC-13-*` |

### 7.3 Tài liệu Thiết kế Kỹ thuật, Kiểm thử & Lộ trình
| Tài liệu | Nội dung chính |
| :--- | :--- |
| [docs/tech_spec.md](file:///d:/DoAnCaNhan/docs/tech_spec.md) | System Architecture (Modular Monolith), Sequence Diagrams 8 luồng chính, Security Design, Deployment & Cost Estimation. |
| [docs/database_spec.md](file:///d:/DoAnCaNhan/docs/database_spec.md) | Thiết kế Database PostgreSQL chi tiết, ERD (Mermaid), Data Dictionary đầy đủ từng bảng/cột/index/constraint. |
| [docs/api_spec.md](file:///d:/DoAnCaNhan/docs/api_spec.md) | RESTful API Specification (`/api/v1/*`), chuẩn Response & Error Codes, Authentication/Authorization & Webhook contracts. |
| [docs/security_spec.md](file:///d:/DoAnCaNhan/docs/security_spec.md) | Đặc tả bảo mật V1.0 demo (threat model, auth/session, RBAC/IDOR, webhook verification, rate limit/CORS/CSP, secrets/logging, incident checklist). |
| [docs/test_plan.md](file:///d:/DoAnCaNhan/docs/test_plan.md) | Chiến lược kiểm thử (Unit, Integration, E2E/Smoke, Security) & Test Cases cho các kịch bản biên trọng yếu. |
| [docs/plan.md](file:///d:/DoAnCaNhan/docs/plan.md) | Roadmap triển khai chi tiết từ Phase 0 đến Phase 12, tiêu chí hoàn thành (DoD), checklist Must/Nice và Risk Assessment. |
| [docs/ai_ml_spec.md](file:///d:/DoAnCaNhan/docs/ai_ml_spec.md) | Đặc tả Phase 12 (Post-MVP): AI Visual Search (`pgvector`), ABSA Review, Anonymous Purchase Intent & chân cắm dữ liệu V1.0. |
| [docs/diagrams/deployment.mmd](file:///d:/DoAnCaNhan/docs/diagrams/deployment.mmd) | Sơ đồ triển khai V1.0 no-card (Vercel Hobby + Render Free + Supabase Free + Cloudinary + Brevo + UptimeRobot). |
