# SRS Chi tiết — Module 01 (Customer & Auth) & Module 12 (Admin Dashboard, CMS & RBAC)

| Thuộc tính | Giá trị |
| :--- | :--- |
| **Tài liệu cha** | [Master SRS — spec.md](file:///d:/DoAnCaNhan/docs/spec.md) |
| **Thuật ngữ chuẩn** | [GLOSSARY.md](file:///d:/DoAnCaNhan/docs/GLOSSARY.md) |
| **ADR tham chiếu** | [ADR-0001](file:///d:/DoAnCaNhan/docs/adr/0001-online-store-scope-and-phased-ai.md), [ADR-0002](file:///d:/DoAnCaNhan/docs/adr/0002-core-domain-policies.md), [ADR-0003](file:///d:/DoAnCaNhan/docs/adr/0003-tech-stack-architecture-and-paas-deployment.md) |
| **Phiên bản** | `1.0.0` (V1.0 — Gói 2 Professional) |

---

## 1. Mục tiêu & Phạm vi Module

### 1.1 Mục tiêu
- **Module 01 (Customer & Auth):** Đảm bảo định danh an toàn cho **Customer** (Email/Password và Google OAuth2), bảo vệ phiên đăng nhập bằng JWT + Refresh Token Rotation, bắt buộc xác thực tại bước Checkout kèm cơ chế gộp **Cart** ẩn danh mượt mà, đồng thời cung cấp trải nghiệm quản lý hồ sơ, sổ địa chỉ chuẩn địa giới hành chính GHN, Wishlist và lịch sử **Order**.
- **Module 12 (Admin Dashboard, CMS & RBAC):** Xây dựng hệ thống phân quyền 6 vai trò chặt chẽ (Role-Based & Permission-Based Access Control), quản trị tài khoản nhân viên/Customer, quản lý Banner & trang nội dung tĩnh, cung cấp Dashboard thống kê doanh thu/bán chạy/tồn kho theo quyền hạn và ghi nhận **Audit Logs** bất biến cho mọi thao tác nhạy cảm của nhân viên.

### 1.2 Phạm vi In-Scope V1.0 vs Out-of-Scope / Phase 12
| Hạng mục | Phạm vi | Phân loại |
| :--- | :--- | :---: |
| Đăng ký Email + Xác thực Email (qua link token); Đăng nhập Email/Password | **In-Scope V1.0** | `[Confirmed]` |
| Đăng nhập/Đăng ký qua Google OAuth2 + liên kết tài khoản trùng Email | **In-Scope V1.0 (Nice-to-have, làm sau các mục Must demo)** | `[Confirmed]` |
| Quên mật khẩu, Đặt lại mật khẩu, Đổi mật khẩu, Refresh Token Rotation, Đăng xuất 1 thiết bị / tất cả thiết bị | **In-Scope V1.0** | `[Confirmed]` |
| Hồ sơ cá nhân, Sổ địa chỉ giao hàng khớp mã Tỉnh/Quận/Phường GHN (chọn địa chỉ mặc định), Wishlist, Lịch sử Order | **In-Scope V1.0** | `[Confirmed]` |
| Bắt buộc đăng nhập tại bước Checkout + gộp Cart ẩn danh (`anonymous_session_id`) vào Customer | **In-Scope V1.0** | `[Confirmed]` |
| 6 Role RBAC (`SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`, `CUSTOMER`), quản lý tài khoản, Role & Permission | **In-Scope V1.0** | `[Confirmed]` |
| Quản lý Banner, Nội dung trang tĩnh (CMS cơ bản), Dashboard thống kê (Doanh thu, SP bán chạy, Tồn kho), Audit Logs nhân viên | **In-Scope V1.0** | `[Confirmed]` |
| Chân cắm `anonymous_session_id` (cookie/header) để sẵn sàng liên kết hành vi ẩn danh | **In-Scope V1.0 (nhẹ)** | `[Confirmed]` |
| Guest Checkout (đặt Order không cần tài khoản) | **Out-of-Scope V1.0** | `[Confirmed]` |
| Xác thực số điện thoại bằng SMS OTP, đăng nhập Facebook/Apple, 2FA (TOTP) cho Customer | **Out-of-Scope V1.0** | `[Assumption]` |
| Dự đoán ý định mua ẩn danh (Anonymous Purchase Intent ML) | **Phase 12 (Post-MVP)** | `[Confirmed]` |

---

## 2. Actors & Ma trận Phân quyền chi tiết (Module 01 & Module 12)

| Chức năng / Quyền (Permission Key) | `GUEST` | `CUSTOMER` | `CS_STAFF` | `ORDER_STAFF` | `WAREHOUSE_MANAGER` | `ADMIN` | `SUPER_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Đăng ký / Đăng nhập / Google OAuth2 / Quên mật khẩu | ✓ | — | — | — | — | — | — |
| Quản lý phiên cá nhân (Refresh, Logout 1 / All devices), Đổi mật khẩu | — | ✓ (Own) | ✓ (Own) | ✓ (Own) | ✓ (Own) | ✓ (Own) | ✓ (Own) |
| Hồ sơ cá nhân, Sổ địa chỉ, Wishlist, Lịch sử Order (`customer.self.*`) | — | ✓ (Own) | — | — | — | — | — |
| Xem danh sách & chi tiết Customer (`users.customer.read`) | — | — | ✓ | ✓ (cơ bản) | — | ✓ | ✓ |
| Khóa / Mở khóa tài khoản Customer (`users.customer.lock`) | — | — | — | — | — | ✓ | ✓ |
| Xem danh sách Nhân viên (`users.staff.read`) | — | — | — | — | — | ✓ | ✓ |
| Tạo / Sửa / Khóa Nhân viên cấp dưới (`users.staff.manage`) | — | — | — | — | — | ✓ *(trừ ADMIN, SUPER_ADMIN)* | ✓ *(tất cả)* |
| Tạo / Sửa / Khóa tài khoản `ADMIN` (`users.admin.manage`) | — | — | — | — | — | — | ✓ |
| Xem danh sách Role & Permission (`rbac.read`) | — | — | — | — | — | ✓ | ✓ |
| Chỉnh sửa Role & gán Permission (`rbac.manage`) | — | — | — | — | — | — | ✓ |
| Quản lý Banner & Trang nội dung tĩnh (`cms.manage`) | — | — | — | — | — | ✓ | ✓ |
| Xem Dashboard Doanh thu & Bán chạy (`dashboard.sales.read`) | — | — | — | — | — | ✓ | ✓ |
| Xem Dashboard Vận hành Đơn hàng (`dashboard.orders.read`) | — | — | ✓ | ✓ | — | ✓ | ✓ |
| Xem Dashboard Tồn kho & Cảnh báo thấp (`dashboard.inventory.read`) | — | — | — | — | ✓ | ✓ | ✓ |
| Xem & Xuất Audit Logs (`audit_logs.read`, `audit_logs.export`) | — | — | — | — | — | Read *(cấp dưới)* | Read + Export *(toàn bộ)* |

---

## 3. Danh sách Functional Requirements (FR)

### 3.1 Module 01 — Customer & Authentication (`FR-01-*`)
| Mã FR | Tên yêu cầu | Mô tả chi tiết | Mức độ | Phân loại |
| :--- | :--- | :--- | :---: | :---: |
| `FR-01-01` | Đăng ký bằng Email | Cho phép `GUEST` đăng ký tài khoản `CUSTOMER` mới bằng Email, Mật khẩu và Họ tên. Hệ thống tạo tài khoản ở trạng thái `PENDING_VERIFICATION` và gửi Email chứa liên kết xác thực (hiệu lực 24 giờ) qua Postgres-backed queue (`enqueue()` abstraction, worker chung process NestJS) để gửi qua Brevo. | Must | `[Confirmed]` |
| `FR-01-02` | Xác thực Email & Gửi lại | Cho phép kích hoạt tài khoản sang `ACTIVE` khi nhấp vào link xác thực hợp lệ. Hỗ trợ chức năng "Gửi lại Email xác thực" có giới hạn tần suất (cooldown 60 giây, tối đa 5 lần/24 giờ). | Must | `[Confirmed]` |
| `FR-01-03` | Đăng nhập Email / Password | Xác thực thông tin đăng nhập, kiểm tra trạng thái tài khoản (`ACTIVE`), phát hành Access Token (JWT, 15 phút) và Refresh Token (HttpOnly Cookie, 7 ngày hoặc 30 ngày nếu chọn "Ghi nhớ đăng nhập"). Ghi nhận IP/User-Agent phiên và áp dụng chống brute-force (lockout account lưu DB + rate limit in-process). | Must | `[Confirmed]` |
| `FR-01-04` | Đăng nhập Google OAuth2 | Cho phép đăng nhập/đăng ký nhanh bằng tài khoản Google (OAuth 2.0 Authorization Code + PKCE). Nếu Email từ Google (đã được Google xác thực `email_verified = true`) trùng với tài khoản `CUSTOMER` hiện có, tự động liên kết `google_id` vào tài khoản đó mà không tạo bản ghi trùng lặp. | Should (Nice-to-have, làm sau Must demo) | `[Confirmed]` |
| `FR-01-05` | Quên & Đặt lại mật khẩu | Cho phép yêu cầu đặt lại mật khẩu qua Email (trả về thông báo chung để chống dò tìm Email — Account Enumeration). Token đặt lại mật khẩu dùng 1 lần, hiệu lực 15 phút, lưu dạng hash SHA-256 trong DB. Sau khi đặt lại thành công, thu hồi toàn bộ Refresh Token cũ. | Must | `[Confirmed]` |
| `FR-01-06` | Đổi mật khẩu | Cho phép người dùng đã đăng nhập đổi mật khẩu mới bằng cách nhập mật khẩu hiện tại (hoặc thiết lập mật khẩu lần đầu nếu tài khoản tạo từ Google OAuth2 chưa có mật khẩu). Thu hồi các phiên trên thiết bị khác sau khi đổi, giữ phiên hiện tại. | Must | `[Confirmed]` |
| `FR-01-07` | Refresh Token Rotation & Đăng xuất | Cấp mới cặp Access Token + Refresh Token khi Access Token hết hạn; vô hiệu hóa Refresh Token cũ ngay khi xoay vòng. Hỗ trợ đăng xuất **1 thiết bị hiện tại** (thu hồi `session_id` hiện tại) hoặc **Tất cả thiết bị** (thu hồi toàn bộ phiên của user). Hiệu lực thu hồi phải tức thì nhờ guard kiểm tra session/token_version/status qua DB. | Must | `[Confirmed]` |
| `FR-01-08` | Chỉnh sửa hồ sơ cá nhân | Cho phép `CUSTOMER` cập nhật Họ tên, Số điện thoại, Ngày sinh, Giới tính và Ảnh đại diện (upload lên Cloudinary qua storage abstraction). Không cho phép tự thay đổi Email đăng nhập ở V1.0. | Must | `[Confirmed]` |
| `FR-01-09` | Quản lý sổ địa chỉ giao hàng | Cho phép `CUSTOMER` thêm, sửa, xóa và đặt 1 địa chỉ mặc định (tối đa 10 địa chỉ). Địa chỉ bắt buộc chọn theo cây địa giới hành chính đồng bộ từ **GHN** theo mode đang bật: mặc định 2 cấp `province_id` + `ward_code` (`NEW_2_LEVEL`); khi fallback legacy 3 cấp thì thêm `district_id` (`LEGACY_3_LEVEL`) để tính phí vận chuyển và tạo **Shipment** chính xác. | Must | `[Confirmed]` |
| `FR-01-10` | Quản lý Wishlist | Cho phép `CUSTOMER` thêm/bỏ **Product** vào danh sách yêu thích (tối đa 200 Product), xem danh sách kèm giá hiển thị hiện tại và trạng thái còn/hết hàng tổng hợp từ các **Variant**. | Should | `[Confirmed]` |
| `FR-01-11` | Lịch sử Order | Cho phép `CUSTOMER` xem danh sách **Order** của chính mình (phân trang, lọc theo `order_status`, tìm theo mã Order), xem tóm tắt 4 trục trạng thái và đi tới chi tiết theo dõi Order. | Must | `[Confirmed]` |
| `FR-01-12` | Bắt buộc đăng nhập tại Checkout | Khi `GUEST` nhấn "Tiến hành đặt hàng" từ **Cart** hoặc truy cập trực tiếp `/checkout`, hệ thống chặn và chuyển hướng sang `/login?returnUrl=/checkout` (hỗ trợ cả Đăng nhập, Đăng ký mới và Google OAuth2). | Must | `[Confirmed]` |
| `FR-01-13` | Gộp Cart ẩn danh sau khi đăng nhập | Ngay sau khi đăng nhập thành công (Email hoặc Google OAuth2), nếu trình duyệt có **Cart** ẩn danh gắn với `anonymous_session_id`, hệ thống tự động gộp các **SKU** từ Cart ẩn danh vào Cart của `CUSTOMER`, kiểm tra lại `Available Quantity` và trả về kết quả gộp (kèm cảnh báo nếu có SKU bị cắt giảm số lượng do vượt tồn kho). | Must | `[Confirmed]` |

### 3.2 Module 12 — Admin Dashboard, CMS & RBAC (`FR-12-*`)
| Mã FR | Tên yêu cầu | Mô tả chi tiết | Mức độ | Phân loại |
| :--- | :--- | :--- | :---: | :---: |
| `FR-12-01` | Xác thực & Guard Admin Portal | Chỉ tài khoản có ít nhất 1 trong 5 vai trò quản trị (`SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`) ở trạng thái `ACTIVE` mới được truy cập `/admin/*` và các endpoint `/api/v1/admin/*`. Mọi endpoint kiểm tra quyền theo Permission cụ thể, không chỉ kiểm tra đã đăng nhập. | Must | `[Confirmed]` |
| `FR-12-02` | Quản lý tài khoản Customer | Cho phép `ADMIN`/`SUPER_ADMIN` xem danh sách, tìm kiếm (Email/SĐT/Tên), lọc theo trạng thái, xem lịch sử Order của Customer, và thực hiện **Khóa / Mở khóa** tài khoản kèm lý do bắt buộc. Khi khóa, toàn bộ phiên đang hoạt động của Customer phải bị vô hiệu hóa tức thì. | Must | `[Confirmed]` |
| `FR-12-03` | Quản lý tài khoản Nhân viên | Cho phép `ADMIN` quản lý nhân viên cấp dưới (`WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`) và `SUPER_ADMIN` quản lý tất cả nhân viên (kể cả `ADMIN`): tạo mới (gửi Email kích hoạt/thiết lập mật khẩu lần đầu), sửa thông tin, đổi vai trò, khóa/mở khóa. | Must | `[Confirmed]` |
| `FR-12-04` | Quản lý Role & Permission | Cho phép `SUPER_ADMIN` xem danh sách 6 Role hệ thống và tập Permission chuẩn, điều chỉnh tập Permission gắn với các Role nghiệp vụ (`ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`) hoặc tạo Role tùy biến bổ sung. Không cho phép xóa 6 Role gốc hoặc gỡ quyền tối thượng của `SUPER_ADMIN`. | Must | `[Confirmed]` |
| `FR-12-05` | Quản lý Banner | Cho phép `ADMIN`/`SUPER_ADMIN` CRUD Banner trang chủ/danh mục (ảnh Desktop & Mobile lưu qua Cloudinary, tiêu đề, link đích, vị trí hiển thị, thứ tự ưu tiên, thời gian bắt đầu/kết thúc, trạng thái Bật/Tắt). | Must | `[Confirmed]` |
| `FR-12-06` | Quản lý Nội dung trang tĩnh (CMS) | Cho phép `ADMIN`/`SUPER_ADMIN` CRUD các trang nội dung tĩnh (Chính sách đổi trả 7 ngày, Hướng dẫn chọn size, Chính sách bảo mật, Giới thiệu, Liên hệ) theo `slug`, hỗ trợ rich-text/markdown đã sanitize XSS, trạng thái `DRAFT` / `PUBLISHED`. | Should | `[Confirmed]` |
| `FR-12-07` | Dashboard thống kê kinh doanh | Hiển thị tổng quan theo bộ lọc thời gian (Hôm nay, 7 ngày, 30 ngày, Tùy chọn theo UTC+7) và ẩn/hiện widget theo quyền Role: Tổng doanh thu thực thu (Order đã thanh toán, trừ hoàn tiền; COD chỉ tính khi đã giao và thu tiền), Số lượng Order theo trạng thái, Top 10 **Product/SKU** bán chạy, Danh sách **SKU** sắp hết hàng (`Available Quantity <= low_stock_threshold`) và Tổng giá trị hàng tồn kho. | Must | `[Confirmed]` |
| `FR-12-08` | Audit Logs (Theo dõi hoạt động nhân viên) | Tự động ghi nhận bất biến (append-only) mọi thao tác nhạy cảm của nhân viên (tạo/sửa/xóa/khóa tài khoản, đổi Role/Permission, đổi giá bán, nhập/xuất/điều chỉnh kho, đổi trạng thái Order, duyệt hoàn tiền, tạo/sửa Coupon, ẩn Review). Cung cấp giao diện tra cứu, lọc đa tiêu chí và xuất CSV (`SUPER_ADMIN`). Export lớn có thể xử lý async qua Postgres-backed queue (`enqueue()`). | Must | `[Confirmed]` |

---

## 4. Use Case Specification chi tiết

### UC-01-01: Đăng ký tài khoản & Xác thực Email
- **Actor:** `GUEST`
- **Preconditions:** Người dùng chưa đăng nhập; Email chưa tồn tại trong hệ thống (kể cả tài khoản đã bị khóa).
- **Trigger:** Người dùng truy cập `/register`, điền form và nhấn "Đăng ký".
- **Main Flow:**
  1. Người dùng nhập `full_name`, `email`, `password`, `confirm_password` và tích chọn đồng ý Điều khoản sử dụng.
  2. Hệ thống validate định dạng các trường (theo Mục 6).
  3. Hệ thống chuẩn hóa Email (`trim().toLowerCase()`) và kiểm tra tính duy nhất trong bảng `users`.
  4. Hệ thống băm mật khẩu bằng `bcrypt` với cost ≥ 12 (đo thời gian băm thực tế trên Render Free).
  5. Hệ thống tạo bản ghi `users` với `status = PENDING_VERIFICATION`, gán role `CUSTOMER`, tạo `email_verification_token` ngẫu nhiên 256-bit (lưu hash SHA-256 + `expires_at = NOW() + 24h`).
  6. Hệ thống đẩy job `send_verification_email` vào Postgres-backed queue (`enqueue()`) để gửi qua Brevo và trả về thông báo: *"Đăng ký thành công. Vui lòng kiểm tra hộp thư để xác thực Email trong vòng 24 giờ."*
  7. Người dùng mở Email và nhấp liên kết `/verify-email?token=<raw_token>`.
  8. Backend băm `<raw_token>` bằng SHA-256, đối chiếu DB, xác nhận token tồn tại, chưa dùng và chưa hết hạn.
  9. Backend cập nhật `users.status = ACTIVE`, `email_verified_at = NOW()`, đánh dấu token đã sử dụng (`used_at = NOW()`).
  10. Hệ thống thông báo xác thực thành công và điều hướng tới `/login` (giữ `returnUrl` nội bộ hợp lệ nếu có). Không tự phát hành session từ link email.
- **Alternative Flows:**
  - **AF-1 (Gửi lại Email xác thực):** Người dùng chưa nhận được Email nhấn "Gửi lại Email xác thực". Nếu qua 60 giây kể từ lần gửi trước và chưa vượt 5 lần/24 giờ, hệ thống vô hiệu hóa token cũ, sinh token mới (24h) và gửi lại qua Postgres-backed queue (`enqueue()`).
- **Exception Flows:**
  - **EF-1 (Email đã tồn tại):** Trả về `409 Conflict` — *"Email này đã được sử dụng. Vui lòng đăng nhập hoặc dùng chức năng Quên mật khẩu."*
  - **EF-2 (Token xác thực hết hạn / không hợp lệ):** Trả về `400 Bad Request` — *"Liên kết xác thực không hợp lệ hoặc đã hết hạn."* kèm nút "Gửi lại Email xác thực".
- **Postconditions:** Tài khoản `CUSTOMER` được kích hoạt (`ACTIVE`) và sẵn sàng đăng nhập/đặt **Order**.

---

### UC-01-02: Đăng nhập Email/Password & Gộp Cart ẩn danh
- **Actor:** `GUEST`
- **Preconditions:** Tài khoản đã tồn tại trong hệ thống.
- **Trigger:** Người dùng nhập Email/Mật khẩu tại `/login` và nhấn "Đăng nhập".
- **Main Flow:**
  1. Hệ thống kiểm tra rate limit in-process (best-effort demo) theo `IP`/endpoint và kiểm tra lockout đăng nhập sai theo `email` trong DB (`failed_login_count`, `locked_until`) — tối đa 5 lần sai / 15 phút.
  2. Hệ thống tìm user theo `email` đã chuẩn hóa và xác minh mật khẩu bằng hàm constant-time comparison của `bcrypt`.
  3. Hệ thống kiểm tra `users.status`: phải là `ACTIVE`.
  4. Hệ thống reset bộ đếm đăng nhập thất bại của tài khoản trong DB (`failed_login_count = 0`, `locked_until = NULL`).
  5. Hệ thống tạo phiên mới trong `user_sessions` (lưu `session_id`, hash của Refresh Token, `family_id`, `ip_address`, `user_agent`, `expires_at`), đồng thời phát hành JWT Access Token (15 phút, chứa `sub`, `roles`, `session_id`, `token_version`).
  6. Hệ thống đặt Refresh Token vào `HttpOnly; Secure; SameSite=Lax` Cookie.
  7. **Gộp Cart ẩn danh (nếu có):** Nếu request có cookie/header `anonymous_session_id` chứa **Cart** ẩn danh có SKU, Backend thực thi quy trình gộp Cart (`UC-01-07` bước 4–6).
  8. Hệ thống trả về thông tin user cơ bản, Access Token và kết quả gộp Cart (nếu có); Frontend điều hướng về `returnUrl` (đã validate nội bộ) hoặc Trang chủ `/`.
- **Alternative Flows:**
  - **AF-1 (Chọn "Ghi nhớ đăng nhập"):** Thời hạn Refresh Token mở rộng từ 7 ngày lên 30 ngày.
- **Exception Flows:**
  - **EF-1 (Sai Email hoặc Mật khẩu):** Tăng bộ đếm sai trong DB, trả về `401 Unauthorized` với thông báo chung: *"Email hoặc mật khẩu không chính xác."* (không tiết lộ Email có tồn tại hay không).
  - **EF-2 (Vượt 5 lần sai liên tiếp):** Khóa tạm thời đăng nhập cho tài khoản trong 15 phút bằng `locked_until` trong DB, trả về `429 Too Many Requests` kèm thời gian chờ còn lại.
  - **EF-3 (Tài khoản `PENDING_VERIFICATION`):** Trả về `403 Forbidden` — *"Tài khoản chưa được xác thực Email."* kèm nút gửi lại Email xác thực.
  - **EF-4 (Tài khoản `LOCKED`):** Trả về `403 Forbidden` — *"Tài khoản của bạn đã bị khóa. Vui lòng liên hệ bộ phận CSKH."*
- **Postconditions:** Phiên đăng nhập được khởi tạo an toàn; Cart ẩn danh (nếu có) được gộp vào Customer.

---

### UC-01-03: Đăng nhập Google OAuth2 & Liên kết tài khoản trùng Email
- **Actor:** `GUEST`
- **Preconditions:** Ứng dụng đã cấu hình Google OAuth2 Client ID/Secret hợp lệ.
- **Trigger:** Người dùng nhấn "Tiếp tục với Google" trên trang `/login` hoặc `/register`.
- **Main Flow:**
  1. Frontend/Backend tạo `state` (chống CSRF) + `code_verifier`/`code_challenge` (PKCE), lưu `state` + `code_verifier` + `returnUrl` ngắn hạn vào signed/encrypted HttpOnly Cookie (5 phút), điều hướng sang Google Consent Screen.
  2. Người dùng xác nhận cấp quyền `openid email profile` trên Google.
  3. Google callback về hệ thống kèm `code` và `state`.
  4. Backend xác thực `state`, đổi `code` lấy Google ID Token / UserInfo từ Google API, kiểm tra `email_verified === true`.
  5. Backend tìm user trong DB theo `google_id`:
     - **Trường hợp A (Đã có `google_id`):** Kiểm tra `status === ACTIVE`, tiến hành cấp phiên đăng nhập.
     - **Trường hợp B (Chưa có `google_id`, nhưng tìm thấy `email` trùng khớp):**
       - Nếu tài khoản trùng khớp là **Nhân viên quản trị** (`SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`): **Từ chối tự động liên kết** (`BR-01-05`) để bảo vệ tài khoản nội bộ; yêu cầu đăng nhập bằng Email/Mật khẩu.
       - Nếu tài khoản trùng khớp là `CUSTOMER` ở trạng thái `ACTIVE` hoặc `PENDING_VERIFICATION`: Tự động liên kết `google_id` vào tài khoản đó; nếu đang `PENDING_VERIFICATION` thì kích hoạt sang `ACTIVE` (`email_verified_at = NOW()`).
       - Nếu tài khoản trùng khớp đang `LOCKED`: Từ chối đăng nhập (`403 Forbidden`).
     - **Trường hợp C (Chưa có tài khoản):** Tạo mới `users` với `role = CUSTOMER`, `status = ACTIVE`, `email_verified_at = NOW()`, `password_hash = NULL`, `google_id = sub`, lấy `full_name` và `avatar_url` từ Google.
  6. Phát hành Access Token + Refresh Token Cookie, thực hiện gộp Cart ẩn danh (nếu có) và chuyển hướng về `returnUrl`.
- **Exception Flows:**
  - **EF-1 (Người dùng hủy cấp quyền trên Google):** Điều hướng về `/login` kèm thông báo *"Đăng nhập Google đã bị hủy."*
  - **EF-2 (`state` không khớp hoặc hết hạn):** Từ chối callback (`400 Bad Request`), yêu cầu thử lại.
  - **EF-3 (Google trả về `email_verified = false`):** Từ chối tạo/liên kết tài khoản (`403 Forbidden`).
- **Postconditions:** Customer đăng nhập thành công bằng Google; không phát sinh tài khoản trùng Email.

---

### UC-01-04: Quên mật khẩu & Đặt lại mật khẩu
- **Actor:** `GUEST`
- **Preconditions:** Người dùng quên mật khẩu tài khoản đăng ký bằng Email.
- **Trigger:** Người dùng truy cập `/forgot-password`, nhập Email và nhấn "Gửi yêu cầu".
- **Main Flow:**
  1. Hệ thống kiểm tra rate limit in-process (best-effort demo) theo IP/endpoint (tối đa 3 yêu cầu / 15 phút theo IP & Email).
  2. Hệ thống tìm user theo `email`. Nếu tồn tại và `status = ACTIVE`, sinh `reset_token` 256-bit (lưu hash SHA-256, hiệu lực 15 phút, vô hiệu hóa các `reset_token` cũ chưa dùng) và đẩy job `send_reset_password_email` vào Postgres-backed queue (`enqueue()`) để gửi qua Brevo.
  3. Dù Email có tồn tại hay không (kể cả tài khoản `LOCKED`/`DELETED`), hệ thống luôn trả về `200 OK` với thông báo chung: *"Nếu Email tồn tại trong hệ thống, liên kết đặt lại mật khẩu đã được gửi."*
  4. Người dùng nhấp link `/reset-password?token=<raw_token>`, nhập `new_password` và `confirm_password`.
  5. Backend kiểm tra token hợp lệ (chưa dùng, chưa hết hạn) và validate độ mạnh mật khẩu mới.
  6. Trong 1 Database Transaction: cập nhật `password_hash` mới, tăng `token_version = token_version + 1`, đánh dấu token đã dùng (`used_at = NOW()`), thu hồi toàn bộ `user_sessions` đang hoạt động của user.
  7. Đẩy job gửi Email cảnh báo bảo mật *"Mật khẩu của bạn vừa được đặt lại"* qua Postgres-backed queue (`enqueue()`) và điều hướng tới `/login`.
- **Exception Flows:**
  - **EF-1 (Token hết hạn hoặc đã sử dụng):** Trả về `400 Bad Request` — *"Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn."*
  - **EF-2 (Tài khoản không còn hợp lệ để đặt lại):** Không lộ trạng thái tài khoản. Nếu token không hợp lệ/đã bị vô hiệu thì trả lỗi chung như EF-1; endpoint forgot-password vẫn luôn trả 200 chung (bước 3).
- **Postconditions:** Mật khẩu mới có hiệu lực; toàn bộ phiên đăng nhập cũ trên mọi thiết bị bị thu hồi.

---

### UC-01-05: Đổi mật khẩu & Quản lý phiên đăng nhập (Refresh / Đăng xuất)
- **Actor:** `CUSTOMER` hoặc Nhân viên quản trị đã đăng nhập
- **Preconditions:** Người dùng có phiên đăng nhập hợp lệ.
- **Trigger:**
  - Nhánh A: Người dùng đổi mật khẩu tại `/account/security`.
  - Nhánh B: Access Token hết hạn, Client tự gọi `POST /auth/refresh`.
  - Nhánh C: Người dùng nhấn "Đăng xuất" (1 thiết bị) hoặc "Đăng xuất khỏi tất cả thiết bị".
- **Main Flow (Nhánh A — Đổi mật khẩu):**
  1. Người dùng nhập `current_password` (bỏ qua nếu tài khoản Google chưa từng đặt mật khẩu), `new_password`, `confirm_password`.
  2. Backend xác minh `current_password` (nếu có), kiểm tra `new_password !== current_password` và đáp ứng chính sách mật khẩu.
  3. Backend cập nhật `password_hash`, tăng `token_version`, thu hồi tất cả `user_sessions` **ngoại trừ** `session_id` hiện tại; nếu cần, cấp lại cặp token mới cho phiên hiện tại.
- **Main Flow (Nhánh B — Refresh Token Rotation):**
  1. Client gửi Refresh Token qua HttpOnly Cookie.
  2. Backend kiểm tra hash Refresh Token trong `user_sessions` và trạng thái user (`status === ACTIVE`) bằng truy vấn DB trong transaction.
  3. Nếu token đang ở trạng thái `ACTIVE` và chưa hết hạn: đánh dấu token cũ là `ROTATED`, sinh Refresh Token mới cùng `family_id` + Access Token mới, trả về Client.
  4. **Reuse Detection:** Nếu nhận được Refresh Token đã ở trạng thái `ROTATED` (ngoài grace period 5 giây cho race condition mạng): coi là dấu hiệu bị đánh cắp token → thu hồi toàn bộ chuỗi phiên thuộc `family_id` đó (chuyển `COMPROMISED`), buộc người dùng đăng nhập lại và ghi log cảnh báo bảo mật. Việc kiểm tra/khóa dùng DB transaction + row lock theo `family_id`/session.
- **Main Flow (Nhánh C — Đăng xuất):**
  - **Đăng xuất 1 thiết bị:** Đánh dấu `session_id` hiện tại là `REVOKED` trong DB, xóa Cookie Refresh Token. Guard kiểm tra session/token_version/status qua DB nên hiệu lực là tức thì.
  - **Đăng xuất tất cả thiết bị:** Đánh dấu toàn bộ `user_sessions` của user là `REVOKED`, tăng `users.token_version = token_version + 1` để vô hiệu hóa tức thì mọi Access Token còn hiệu lực trên các thiết bị khác.
- **Postconditions:** Trạng thái phiên và mật khẩu được đồng bộ an toàn trên mọi thiết bị.

---

### UC-01-06: Quản lý sổ địa chỉ giao hàng khớp địa giới GHN
- **Actor:** `CUSTOMER`
- **Preconditions:** `CUSTOMER` đã đăng nhập; danh mục địa giới hành chính GHN đã được đồng bộ vào DB theo mode hiện hành (`NEW_2_LEVEL`: Tỉnh/Thành + Phường/Xã; `LEGACY_3_LEVEL` fallback: Tỉnh/Thành + Quận/Huyện + Phường/Xã).
- **Trigger:** `CUSTOMER` truy cập `/account/addresses` hoặc mở modal "Thêm địa chỉ mới" tại bước Checkout.
- **Main Flow (Thêm địa chỉ mới):**
  1. Customer nhập `recipient_name`, `recipient_phone`, chọn địa giới GHN theo mode hiện hành (mặc định `province_id` → `ward_code`; nếu legacy 3 cấp thì `province_id` → `district_id` → `ward_code`), nhập `street_address`, chọn `address_type` (`HOME` / `OFFICE`), và tùy chọn `is_default`.
  2. Backend kiểm tra số lượng địa chỉ hiện có của Customer < 10.
  3. Backend xác thực mã địa giới có tồn tại và khớp quan hệ cha–con hợp lệ với Master Data GHN theo mode hiện hành (`province_id + ward_code` bắt buộc; `district_id` chỉ bắt buộc/khi có ở `LEGACY_3_LEVEL`).
  4. Nếu đây là địa chỉ đầu tiên của Customer, hệ thống tự động đặt `is_default = true`.
  5. Nếu `is_default = true`, trong 1 DB Transaction, hệ thống đặt `is_default = false` cho các địa chỉ cũ của Customer trước khi lưu địa chỉ mới.
  6. Trả về địa chỉ vừa tạo kèm đầy đủ tên hiển thị địa giới theo mode hiện hành (2 cấp hoặc 3 cấp).
- **Alternative Flows:**
  - **AF-1 (Chỉnh sửa địa chỉ):** Không ảnh hưởng đến snapshot địa chỉ của các **Order** đã tạo trước đó (`GBR-05`).
  - **AF-2 (Xóa địa chỉ):** Nếu địa chỉ bị xóa đang là địa chỉ mặc định (`is_default = true`) và Customer vẫn còn địa chỉ khác, hệ thống tự động chọn địa chỉ được cập nhật gần nhất còn lại làm địa chỉ mặc định mới.
- **Exception Flows:**
  - **EF-1 (Vượt giới hạn 10 địa chỉ):** Trả về `400 Bad Request` — *"Bạn chỉ được lưu tối đa 10 địa chỉ giao hàng. Vui lòng xóa bớt địa chỉ cũ."*
  - **EF-2 (Mã địa giới không hợp lệ hoặc không khớp cha–con):** Trả về `400 Bad Request` — *"Địa chỉ Tỉnh/Quận/Phường không hợp lệ."*
- **Postconditions:** Sổ địa chỉ luôn nhất quán, có tối đa 1 địa chỉ mặc định và sẵn sàng gọi GHN tính phí vận chuyển.

---

### UC-01-07: Bắt buộc đăng nhập tại Checkout & Gộp Cart ẩn danh
- **Actor:** `GUEST` → `CUSTOMER`
- **Preconditions:** `GUEST` đã thêm một hoặc nhiều **SKU** vào **Cart** ẩn danh (lưu theo `anonymous_session_id` trong DB).
- **Trigger:** `GUEST` nhấn "Tiến hành đặt hàng" tại `/cart` hoặc truy cập `/checkout`.
- **Main Flow:**
  1. Middleware/Guard phát hiện người dùng chưa đăng nhập, lưu `returnUrl = /checkout` và chuyển hướng sang `/login?returnUrl=/checkout`.
  2. Người dùng hoàn tất đăng nhập (Email/Password theo `UC-01-02`, Google OAuth2 theo `UC-01-03`, hoặc đăng ký mới + xác thực Email theo `UC-01-01`).
  3. Ngay sau khi xác thực thành công, Backend nhận `anonymous_session_id` từ Cookie/Header và kích hoạt tác vụ **Merge Cart** trong 1 DB Transaction:
     - Lấy danh sách SKU trong Cart ẩn danh và Cart hiện có của `CUSTOMER`.
     - Với mỗi SKU trong Cart ẩn danh:
       - Nếu SKU đã bị ẩn/ngừng bán (`Variant/Product` không còn `ACTIVE`) hoặc `Available Quantity = 0`: bỏ qua và thêm vào danh sách `warnings` (*"Sản phẩm X đã hết hàng hoặc ngừng kinh doanh"*).
       - Nếu SKU đã tồn tại trong Cart của `CUSTOMER`: cộng dồn số lượng `merged_qty = min(customer_qty + guest_qty, available_quantity, max_qty_per_sku)`. Nếu bị cắt giảm do vượt tồn kho, thêm cảnh báo tương ứng vào `warnings`.
       - Nếu SKU chưa có trong Cart của `CUSTOMER`: chuyển sang Cart của `CUSTOMER` với `qty = min(guest_qty, available_quantity, max_qty_per_sku)`.
     - Đánh dấu Cart ẩn danh đã gộp (`MERGED`) / xóa bản ghi Cart ẩn danh cũ.
  4. Hệ thống điều hướng người dùng tới `/checkout` (hoặc `/cart` kèm banner thông báo nếu có `warnings` về hết hàng/giảm số lượng để người dùng kiểm tra lại trước khi đặt **Order**).
- **Alternative Flows:**
  - **AF-1 (Cart ẩn danh trống):** Bỏ qua bước gộp, chuyển thẳng sang `/checkout` (nếu Cart của Customer có SKU) hoặc `/cart` (nếu cả hai đều trống).
- **Postconditions:** Toàn bộ SKU hợp lệ của khách ẩn danh được bảo toàn trong Cart của `CUSTOMER`; không mất dữ liệu mua sắm khi buộc phải đăng nhập.

---

### UC-01-08: Quản lý Wishlist & Xem lịch sử Order
- **Actor:** `CUSTOMER`
- **Preconditions:** `CUSTOMER` đã đăng nhập.
- **Trigger:** Người dùng nhấn biểu tượng "Yêu thích" trên trang Product hoặc truy cập `/account/wishlist`, `/account/orders`.
- **Main Flow (Wishlist):**
  1. Khi nhấn thêm yêu thích: Backend kiểm tra Product tồn tại ở trạng thái `ACTIVE`, kiểm tra tổng số Wishlist của Customer < 200, thực hiện thao tác idempotent (nếu đã có thì giữ nguyên).
  2. Khi xem `/account/wishlist`: Hệ thống trả về danh sách Product đã lưu (phân trang), hiển thị giá thấp nhất hiện tại trong các Variant và nhãn "Còn hàng" / "Hết hàng" dựa trên tổng `Available Quantity` của các Variant thuộc Product đó.
- **Main Flow (Lịch sử Order):**
  1. Customer truy cập `/account/orders`, tùy chọn lọc theo `order_status` hoặc tìm theo `order_code`.
  2. Backend chỉ truy vấn các Order có `orders.user_id = currentUser.id` (chống IDOR), trả về danh sách phân trang sắp xếp mới nhất trước, hiển thị mã Order, ngày đặt (UTC+7), tổng tiền VND, ảnh/tên tóm tắt SKU và 4 nhãn trạng thái (`order_status`, `payment_status`, `shipment_status`, `return_status`).
- **Postconditions:** Customer theo dõi thuận tiện danh sách yêu thích và lịch sử mua hàng cá nhân.

---

### UC-12-01: Khóa / Mở khóa tài khoản Customer hoặc Nhân viên
- **Actor:** `ADMIN`, `SUPER_ADMIN`
- **Preconditions:** Actor có quyền `users.customer.lock` hoặc `users.staff.manage` (và cấp bậc cao hơn tài khoản mục tiêu).
- **Trigger:** Actor nhấn "Khóa tài khoản" hoặc "Mở khóa" trên màn hình `/admin/users`.
- **Main Flow (Khóa tài khoản):**
  1. Actor nhập `reason` (lý do khóa — bắt buộc, tối thiểu 10 ký tự) và xác nhận.
  2. Backend kiểm tra quy tắc cấp bậc (`BR-12-02`):
     - Không cho phép tự khóa chính mình.
     - `ADMIN` không được khóa `ADMIN` khác hoặc `SUPER_ADMIN`.
     - Không cho phép khóa tài khoản `SUPER_ADMIN` duy nhất đang hoạt động.
  3. Trong 1 DB Transaction:
     - Cập nhật `users.status = LOCKED`, lưu `locked_at = NOW()`, `locked_reason = reason`, tăng `token_version = token_version + 1`.
     - Thu hồi toàn bộ `user_sessions` của tài khoản bị khóa (`status = REVOKED`).
     - Ghi bản ghi vào `audit_logs` (`action = USER_LOCKED`, `old_values`, `new_values`, `reason`, `ip_address`).
  4. Không cần denylist token riêng: guard kiểm tra session/token_version/status qua DB ở mỗi request được bảo vệ nên tài khoản bị khóa bị chặn hiệu lực tức thì.
  5. *(Tùy chọn)* Đẩy job gửi Email thông báo khóa tài khoản cho Customer qua Postgres-backed queue (`enqueue()` + Brevo).
- **Alternative Flows:**
  - **AF-1 (Mở khóa tài khoản):** Chuyển `users.status = ACTIVE`, xóa `locked_reason`, ghi `audit_logs` (`action = USER_UNLOCKED`). Người dùng phải đăng nhập lại để lấy phiên mới.
- **Postconditions:** Tài khoản bị khóa không thể tiếp tục gọi bất kỳ API được bảo vệ nào kể cả khi Access Token chưa hết 15 phút.

---

### UC-12-02: Tạo tài khoản Nhân viên & Quản lý Role/Permission
- **Actor:** `ADMIN` (chỉ tạo/sửa nhân viên cấp dưới), `SUPER_ADMIN` (toàn quyền)
- **Preconditions:** Actor có quyền `users.staff.manage` hoặc `rbac.manage`.
- **Trigger:** Actor tạo mới nhân viên tại `/admin/users/staff` hoặc cập nhật quyền tại `/admin/roles`.
- **Main Flow (Tạo nhân viên):**
  1. Actor nhập `full_name`, `email`, `phone`, chọn `role_id` nằm trong phạm vi cấp bậc được phép gán.
  2. Backend kiểm tra Email chưa tồn tại và kiểm tra chống leo thang đặc quyền (`BR-12-03`): Actor không bao giờ được gán Role có tập Permission lớn hơn quyền của chính mình.
  3. Backend tạo tài khoản nhân viên ở trạng thái `PENDING_VERIFICATION`, sinh link thiết lập mật khẩu lần đầu (hiệu lực 24 giờ, dùng 1 lần) và gửi qua Brevo bằng Postgres-backed queue (`enqueue()`).
  4. Khi nhân viên đặt mật khẩu lần đầu thành công qua token hợp lệ, hệ thống chuyển tài khoản sang `ACTIVE`.
  5. Ghi `audit_logs` (`action = STAFF_CREATED` và/hoặc `STAFF_ACTIVATED`).
- **Main Flow (Cập nhật Permission của Role — chỉ `SUPER_ADMIN`):**
  1. `SUPER_ADMIN` chọn một Role (ví dụ `ORDER_STAFF`), bật/tắt các Permission tương ứng và nhấn "Lưu".
  2. Backend chặn mọi thay đổi làm mất quyền cốt lõi của `SUPER_ADMIN`.
  3. Lưu danh sách `role_permissions` mới trong DB Transaction, vô hiệu hóa cache phân quyền in-process (và tải lại từ DB cho request tiếp theo), và ghi `audit_logs` (`action = ROLE_PERMISSIONS_UPDATED` kèm diff `old_permissions` / `new_permissions`).
- **Postconditions:** Tài khoản nhân viên hoặc ma trận quyền mới có hiệu lực tức thì và được lưu vết đầy đủ.

---

### UC-12-03: Quản lý Banner & Nội dung trang tĩnh CMS
- **Actor:** `ADMIN`, `SUPER_ADMIN`
- **Preconditions:** Actor có quyền `cms.manage`.
- **Trigger:** Actor thao tác tại `/admin/cms/banners` hoặc `/admin/cms/pages`.
- **Main Flow (Banner):**
  1. Actor tạo/sửa Banner: nhập `title`, tải lên ảnh Desktop & Mobile (Cloudinary qua storage abstraction, ≤ 5MB, WebP/JPG/PNG), nhập `target_url`, chọn `position` (`HOME_HERO`, `HOME_SUB`, `CATEGORY_TOP`), `display_order`, `start_at`, `end_at`, `is_active`.
  2. Backend validate `end_at > start_at` (nếu cả hai đều có), lưu DB, vô hiệu hóa cache in-process của Trang chủ và ghi `audit_logs`.
- **Main Flow (Trang tĩnh CMS):**
  1. Actor tạo/sửa trang tĩnh (`title`, `slug`, `content_html`, `meta_title`, `meta_description`, `status = DRAFT | PUBLISHED`).
  2. Backend kiểm tra trùng `slug`, chạy HTML Sanitizer (loại bỏ `<script>`, event handlers `onclick`... chống Stored XSS), lưu DB, xóa cache in-process của trang tĩnh và ghi `audit_logs`.
- **Postconditions:** Nội dung Storefront được cập nhật tức thì mà không cần deploy lại code.

---

### UC-12-04: Xem Dashboard thống kê & Tra cứu Audit Logs
- **Actor:** `SUPER_ADMIN`, `ADMIN`, `ORDER_STAFF`, `WAREHOUSE_MANAGER`
- **Preconditions:** Actor đã đăng nhập Admin Portal.
- **Trigger:** Actor truy cập `/admin` (Dashboard) hoặc `/admin/audit-logs`.
- **Main Flow (Dashboard):**
  1. Actor chọn khoảng thời gian thống kê (mặc định: 30 ngày gần nhất theo múi giờ UTC+7).
  2. Backend chỉ trả về dữ liệu của các khối widget mà Actor có quyền (`dashboard.sales.read`, `dashboard.orders.read`, `dashboard.inventory.read`):
     - **Doanh thu:** Tổng giá trị thực thu = tổng `grand_total` của Order đã thanh toán (`payment_status = PAID`) trừ tổng tiền hoàn đã hoàn thành (`REFUNDED`). COD chỉ tính khi đã giao và đã thu tiền. Không tính đơn `CANCELLED` chưa thu tiền. Biểu đồ doanh thu theo ngày.
     - **Product/SKU bán chạy:** Top 10 Product/SKU theo số lượng bán ròng và doanh thu trong kỳ.
     - **Hàng tồn kho:** Tổng `On-hand Quantity`, Tổng `Reserved Quantity`, Tổng `Available Quantity`, danh sách cảnh báo SKU sắp hết hàng (`Available Quantity <= low_stock_threshold`) và SKU hết hàng (`Available Quantity = 0`).
  3. Dữ liệu thống kê nặng được cache ngắn in-process (TTL 5 phút, best-effort 1 instance) kèm nút "Làm mới dữ liệu".
- **Main Flow (Audit Logs):**
  1. `SUPER_ADMIN` (hoặc `ADMIN` trong phạm vi nhân viên cấp dưới) lọc nhật ký theo `actor_id`, `action`, `entity_type`, `entity_id`, khoảng thời gian `from_date` – `to_date`.
  2. Hệ thống trả về danh sách phân trang (mới nhất trước), cho phép xem chi tiết diff `old_values` vs `new_values` dạng JSON.
  3. Nếu là `SUPER_ADMIN`, cho phép nhấn "Xuất CSV" (tối đa 50.000 dòng/lần, tạo bất đồng bộ qua Postgres-backed queue nếu lớn).
- **Postconditions:** Ban quản trị nắm bắt chính xác tình hình kinh doanh và kiểm soát minh bạch mọi thao tác nội bộ.

---

## 5. Business Rules (Quy tắc nghiệp vụ chi tiết)

### 5.1 Business Rules — Module 01 (`BR-01-*`)
| Mã BR | Nội dung quy tắc | Phân loại |
| :--- | :--- | :---: |
| `BR-01-01` | Email là định danh duy nhất (case-insensitive, lưu chữ thường) trên toàn bảng `users`. Không thể tồn tại 2 tài khoản cùng Email (kể cả khác phương thức đăng nhập). | `[Confirmed]` |
| `BR-01-02` | Tài khoản đăng ký bằng Email ở trạng thái `PENDING_VERIFICATION` **không được phép** đăng nhập và đặt **Order** cho đến khi xác thực Email thành công. | `[Confirmed]` |
| `BR-01-03` | Token xác thực Email có hiệu lực **24 giờ**; Token đặt lại mật khẩu có hiệu lực **15 phút**. Cả hai chỉ được dùng **1 lần duy nhất** và chỉ lưu bản băm SHA-256 trong DB. | `[Proposal]` |
| `BR-01-04` | Chống Brute-force đăng nhập password: Sau **5 lần** nhập sai mật khẩu liên tiếp trong vòng 15 phút, khóa tạm đăng nhập tài khoản đó trong **15 phút** bằng `failed_login_count` + `locked_until` trong DB. Đây là lockout tạm tự hết hạn, **không đổi** `users.status` và không áp dụng cho admin LOCK. | `[Proposal]` |
| `BR-01-05` | Liên kết Google OAuth2: Chỉ tự động liên kết tài khoản trùng Email đối với vai trò `CUSTOMER` và khi Google xác nhận `email_verified = true`. Cấm tự động liên kết Google OAuth2 vào 5 vai trò nhân viên quản trị để tránh chiếm quyền quản trị qua tài khoản email cá nhân. | `[Proposal]` |
| `BR-01-06` | Mọi tài khoản Google OAuth2 mới tạo có `password_hash = NULL`; người dùng vẫn có thể thiết lập mật khẩu đăng nhập bằng Email sau đó (quên mật khẩu hoặc đặt mật khẩu trong trang bảo mật khi đã đăng nhập) mà không cần nhập mật khẩu cũ. | `[Assumption]` |
| `BR-01-07` | Access Token có thời hạn **15 phút**; Refresh Token có thời hạn **7 ngày** (30 ngày nếu chọn "Ghi nhớ đăng nhập"). Mọi lần làm mới đều xoay vòng (Rotation) Refresh Token; phát hiện tái sử dụng Refresh Token cũ (sau grace period 5 giây) lập tức thu hồi toàn bộ chuỗi phiên (`family_id`) bằng DB transaction + row lock. | `[Confirmed]` |
| `BR-01-08` | Đổi mật khẩu hoặc Đặt lại mật khẩu bắt buộc tăng `token_version` và thu hồi toàn bộ phiên cũ trên các thiết bị khác. Luồng Đổi mật khẩu giữ phiên hiện tại (cấp lại token mới nếu cần). | `[Proposal]` |
| `BR-01-09` | Mỗi `CUSTOMER` lưu tối đa **10 địa chỉ giao hàng** và luôn có **đúng 1 địa chỉ mặc định** nếu sổ địa chỉ không rỗng. | `[Assumption]` |
| `BR-01-10` | Địa chỉ giao hàng bắt buộc khớp mã địa giới **GHN** hợp lệ theo mode hiện hành: mặc định `province_id + ward_code` (`NEW_2_LEVEL`); khi `LEGACY_3_LEVEL` thì thêm `district_id` và phải khớp quan hệ cha–con. | `[Confirmed]` |
| `BR-01-11` | Mỗi `CUSTOMER` lưu tối đa **200 Product** trong Wishlist; một Product chỉ xuất hiện tối đa 1 lần trong Wishlist của cùng 1 Customer. | `[Assumption]` |
| `BR-01-12` | Chặn tuyệt đối `GUEST` truy cập `/checkout` và API `POST /orders`; `returnUrl` sau khi đăng nhập bắt buộc phải là đường dẫn tương đối nội bộ (bắt đầu bằng `/`, không bắt đầu bằng `//` hoặc domain ngoài) để chống Open Redirect. | `[Confirmed]` |
| `BR-01-13` | Khi gộp **Cart** ẩn danh sau đăng nhập, số lượng mỗi **SKU** sau gộp không bao giờ vượt quá `Available Quantity` hiện tại và giới hạn mua tối đa trên mỗi SKU trong Cart (mặc định **20** sản phẩm/SKU). | `[Confirmed]` |
| `BR-01-14` | Customer chỉ được xem/sửa/xóa dữ liệu thuộc sở hữu của chính mình (`user_id = currentUser.id`); mọi truy cập chéo trả về `403 Forbidden` hoặc `404 Not Found`. | `[Confirmed]` |

### 5.2 Business Rules — Module 12 (`BR-12-*`)
| Mã BR | Nội dung quy tắc | Phân loại |
| :--- | :--- | :---: |
| `BR-12-01` | Phân tách tuyệt đối Storefront và Admin API: `CUSTOMER` không bao giờ được truy cập bất kỳ endpoint nào dưới `/api/v1/admin/*`. | `[Confirmed]` |
| `BR-12-02` | Quy tắc cấp bậc quản lý tài khoản: `SUPER_ADMIN` > `ADMIN` > (`WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`) > `CUSTOMER`. Một quản trị viên chỉ được sửa/khóa tài khoản có cấp bậc **thấp hơn nghiêm ngặt** so với mình; không ai được tự khóa hoặc tự xóa tài khoản của chính mình. | `[Confirmed]` |
| `BR-12-03` | Chống leo thang đặc quyền (Privilege Escalation): Nhân viên không thể tự nâng Role của mình, cũng không thể gán cho người khác Role hoặc Permission mà bản thân không sở hữu. | `[Confirmed]` |
| `BR-12-04` | Hệ thống luôn phải duy trì ít nhất **01 tài khoản `SUPER_ADMIN` ở trạng thái `ACTIVE`**; cấm khóa, hạ quyền hoặc xóa tài khoản `SUPER_ADMIN` cuối cùng. | `[Proposal]` |
| `BR-12-05` | Khi một tài khoản bị khóa (`LOCKED`) hoặc bị thay đổi Role/Permission, hiệu lực phải áp dụng **tức thì** (không chờ Access Token 15 phút tự hết hạn) thông qua kiểm tra `token_version` / trạng thái session trong DB ở mỗi request được bảo vệ (có thể cache in-process TTL rất ngắn cho 1 instance, nhưng phải invalidate ngay khi có thay đổi). | `[Confirmed]` |
| `BR-12-06` | Không cho phép xóa vật lý 6 Role gốc (`SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`, `CUSTOMER`). | `[Confirmed]` |
| `BR-12-07` | Banner có `start_at` / `end_at` chỉ hiển thị trên Storefront khi `is_active = true` và thời điểm hiện tại nằm trong khoảng `[start_at, end_at]`. | `[Confirmed]` |
| `BR-12-08` | Trang nội dung tĩnh CMS chỉ hiển thị công khai khi `status = PUBLISHED`; nội dung HTML bắt buộc sanitize trước khi lưu để chống Stored XSS. | `[Proposal]` |
| `BR-12-09` | Doanh thu thực thu = tổng `grand_total` của Order đã thanh toán (`payment_status = PAID`) trừ tổng tiền hoàn đã hoàn thành (`REFUNDED`). COD chỉ tính khi đã giao và đã thu tiền. Không tính đơn `CANCELLED` chưa thu tiền. (Tên trạng thái cuối cùng sẽ đồng bộ tại module Order/Payment.) | `[Confirmed]` |
| `BR-12-10` | Bảng `audit_logs` là **append-only**: không cung cấp bất kỳ API hoặc giao diện nào cho phép sửa (`UPDATE`) hay xóa (`DELETE`) bản ghi Audit Log (kể cả `SUPER_ADMIN`). Thời gian lưu giữ tối thiểu 12 tháng. | `[Proposal]` |

---

## 6. Validation Rules (Quy tắc kiểm tra dữ liệu đầu vào)

| Trường dữ liệu | Kiểu | Bắt buộc | Giới hạn & Định dạng | Thông báo lỗi chuẩn |
| :--- | :--- | :---: | :--- | :--- |
| `email` | String | Có | Chuẩn RFC 5322, tối đa 255 ký tự, tự động lowercase & trim | *"Địa chỉ Email không hợp lệ."* |
| `password` | String | Có *(trừ Google)* | 10 – 64 ký tự; không ép chữ hoa/thường/số/ký tự đặc biệt; không trùng email; không nằm trong danh sách mật khẩu phổ biến | *"Mật khẩu phải từ 10–64 ký tự và không thuộc nhóm mật khẩu quá phổ biến."* |
| `confirm_password` | String | Có *(khi ĐK/Đổi MK)* | Phải khớp chính xác với `password` / `new_password` | *"Mật khẩu xác nhận không khớp."* |
| `full_name` | String | Có | 2 – 100 ký tự, không chỉ chứa khoảng trắng hoặc ký tự đặc biệt điều khiển | *"Họ và tên phải từ 2 đến 100 ký tự."* |
| `phone` / `recipient_phone` | String | Tùy chọn *(Hồ sơ)* / Có *(Địa chỉ)* | Số điện thoại Việt Nam hợp lệ: `^(0[3|5|7|8|9])[0-9]{8}$` (10 chữ số) | *"Số điện thoại không đúng định dạng Việt Nam (10 số)."* |
| `date_of_birth` | Date | Không | Phải nhỏ hơn ngày hiện tại và tuổi hợp lệ (13 – 120 tuổi) | *"Ngày sinh không hợp lệ."* |
| `avatar` (File Upload) | File | Không | Định dạng `image/jpeg`, `image/png`, `image/webp` (kiểm tra magic bytes), dung lượng ≤ 2 MB; lưu Cloudinary qua storage abstraction | *"Ảnh đại diện chỉ chấp nhận JPG/PNG/WebP và tối đa 2MB."* |
| `province_id` / `ward_code` / `district_id` | Int / String | Có theo mode *(Địa chỉ)* | `province_id` + `ward_code` bắt buộc ở mode 2 cấp (mặc định). `district_id` chỉ bắt buộc khi `GHN_ADDRESS_MODE=LEGACY_3_LEVEL`. Mã phải tồn tại và khớp quan hệ phân cấp trong danh mục địa giới GHN theo mode hiện hành. | *"Vui lòng chọn địa giới giao hàng hợp lệ theo khu vực được hỗ trợ."* |
| `street_address` | String | Có *(Địa chỉ)* | 5 – 255 ký tự | *"Địa chỉ chi tiết phải từ 5 đến 255 ký tự."* |
| `locked_reason` | String | Có *(khi Khóa TK)* | 10 – 500 ký tự | *"Vui lòng nhập lý do khóa tài khoản (tối thiểu 10 ký tự)."* |
| `banner.image` | File | Có | `image/jpeg`, `image/png`, `image/webp`, dung lượng ≤ 5 MB; lưu Cloudinary qua storage abstraction | *"Ảnh banner phải là JPG/PNG/WebP và không vượt quá 5MB."* |
| `banner.target_url` | String | Không | URL nội bộ (`/products/...`) hoặc HTTPS hợp lệ, tối đa 500 ký tự | *"Đường dẫn đích của banner không hợp lệ."* |
| `cms_page.slug` | String | Có | `^[a-z0-9]+(?:-[a-z0-9]+)*$`, 3 – 120 ký tự, duy nhất | *"Slug chỉ gồm chữ thường không dấu, số và dấu gạch ngang."* |

---

## 7. State Machines (Sơ đồ vòng đời trạng thái)

### 7.1 Vòng đời trạng thái Tài khoản (`users.status`)
```mermaid
stateDiagram-v2
    [*] --> PENDING_VERIFICATION : Đăng ký Email / Admin tạo nhân viên
    [*] --> ACTIVE : Đăng ký qua Google OAuth2 (email_verified=true)

    PENDING_VERIFICATION --> ACTIVE : Xác thực Email hợp lệ / Liên kết Google OAuth2 / Đặt mật khẩu nhân viên lần đầu
    PENDING_VERIFICATION --> DELETED : Admin xóa / dọn dẹp (chưa phát sinh giao dịch)

    ACTIVE --> LOCKED : Admin/SuperAdmin khóa tài khoản (kèm lý do)
    LOCKED --> ACTIVE : Admin/SuperAdmin mở khóa

    ACTIVE --> DELETED : Soft Delete (deleted_at != NULL)
    LOCKED --> DELETED : Soft Delete (deleted_at != NULL)
    DELETED --> [*]
```

> **Ghi chú V1.0:** Không có trạng thái tài khoản tạm ngưng kiểu `SUSPENDED`/suspended. Lockout đăng nhập sai là tạm thời (`failed_login_count` + `locked_until` trong DB), **không đổi** `users.status`.

### 7.2 Vòng đời phiên Refresh Token (`user_sessions.status`)
```mermaid
stateDiagram-v2
    [*] --> ACTIVE : Đăng nhập thành công (tạo family_id mới)
    ACTIVE --> ROTATED : Gọi /auth/refresh hợp lệ (sinh token mới cùng family_id)
    ACTIVE --> REVOKED : Đăng xuất (1 hoặc tất cả thiết bị) / Đổi MK / Khóa tài khoản
    ACTIVE --> EXPIRED : Quá hạn 7 ngày (hoặc 30 ngày)

    ROTATED --> COMPROMISED : Phát hiện tái sử dụng token cũ ngoài grace period 5s (Thu hồi cả family_id)
    REVOKED --> [*]
    EXPIRED --> [*]
    COMPROMISED --> [*]
```

---

## 8. Edge Cases & Cách xử lý cụ thể

| Mã EC | Tình huống biên (Edge Case) | Cách xử lý chuẩn |
| :--- | :--- | :--- |
| `EC-01-01` | **Khóa tài khoản khi người dùng vẫn đang giữ Access Token còn hạn (chưa hết 15 phút)** | Khi khóa tài khoản, Backend tăng `users.token_version`, thu hồi `user_sessions` và cập nhật `users.status = LOCKED`. `JwtAuthGuard` kiểm tra trạng thái user/session/token_version trong DB ở mỗi request được bảo vệ (cache in-process TTL rất ngắn chỉ tối ưu, phải invalidate ngay khi có thay đổi) và từ chối ngay lập tức (`403 Forbidden`), không đợi JWT tự hết hạn. |
| `EC-01-02` | **Trùng Email giữa đăng nhập Google OAuth2 và tài khoản Email/Password có sẵn** | Nếu tài khoản hiện có là `CUSTOMER` (`ACTIVE` hoặc `PENDING_VERIFICATION`) và Google trả về `email_verified = true`: tự động liên kết `google_id` vào tài khoản cũ (và kích hoạt nếu đang chờ xác thực). Nếu tài khoản hiện có là **Nhân viên quản trị**: từ chối tự động liên kết (`403`), yêu cầu dùng Email/Mật khẩu. Nếu đang `LOCKED`: từ chối đăng nhập. |
| `EC-01-03` | **Tấn công Brute-force vào form Đăng nhập / Quên mật khẩu** | Áp dụng 2 lớp: (1) Theo account/email cho login password: 5 lần sai/15 phút → lockout tạm 15 phút bằng `failed_login_count` + `locked_until` trong DB (bền qua restart/cold start). (2) Theo IP/endpoint: rate limit in-process (NestJS Throttler, best-effort cho demo 1 instance). Không phân biệt thông báo sai Email hay sai Password để chống Account Enumeration. Không cam kết chống DDoS phân tán ở V1.0 demo. |
| `EC-01-04` | **Nhân viên cố tình gọi API tự nâng Role hoặc gán Permission cao hơn quyền của mình** | Backend kiểm tra nghiêm ngặt ở tầng Service/Guard: (a) `targetUserId !== currentUser.id` khi sửa Role/Khóa; (b) `roleLevel(actor) > roleLevel(target)` và `roleLevel(actor) > roleLevel(newRole)`; (c) từ chối với `403 Forbidden` và ghi nhận sự kiện vi phạm vào `audit_logs`. |
| `EC-01-05` | **`SUPER_ADMIN` cố khóa/hạ quyền tài khoản `SUPER_ADMIN` cuối cùng của hệ thống** | Trước khi khóa hoặc đổi Role của 1 `SUPER_ADMIN`, truy vấn đếm số `SUPER_ADMIN` đang `ACTIVE`. Nếu `count <= 1`, chặn thao tác với `409 Conflict` — *"Hệ thống phải có ít nhất một Super Admin đang hoạt động."* |
| `EC-01-06` | **2 tab trình duyệt cùng gọi `POST /auth/refresh` tại cùng 1 mili-giây (Race Condition)** | Khi Refresh Token đầu tiên vừa được xoay sang `ROTATED`, cấp 1 **grace period 5 giây** cho cùng `session_id/family_id` (xử lý bằng DB transaction + row lock theo `family_id`/session; có thể dùng cache in-process ngắn cho 1 instance) thay vì kích hoạt nhầm báo động `COMPROMISED`. Nếu tái sử dụng sau 5 giây mới kích hoạt Reuse Detection và thu hồi cả family. |
| `EC-01-07` | **Gộp Cart ẩn danh vào Cart Customer khiến tổng số lượng vượt `Available Quantity`** | Backend tự động cắt giảm số lượng SKU về `min(total_qty, available_quantity)` (hoặc loại bỏ nếu `available_quantity = 0`), vẫn hoàn tất đăng nhập nhưng trả về mảng `cart_merge_warnings` để Frontend hiển thị thông báo rõ ràng trước khi Customer nhấn Đặt hàng. |
| `EC-01-08` | **Customer xóa địa chỉ đang được đặt là địa chỉ mặc định (`is_default = true`)** | Trong cùng Transaction xóa địa chỉ, nếu Customer vẫn còn ít nhất 1 địa chỉ khác, hệ thống tự động chọn địa chỉ cập nhật gần nhất làm mặc định mới (`is_default = true`) để bước Checkout không bị thiếu địa chỉ mặc định. |
| `EC-01-09` | **Customer thay đổi hoặc xóa địa chỉ giao hàng sau khi đã đặt Order** | Không ảnh hưởng tới bất kỳ **Order** nào đã tạo vì Order lưu bản sao snapshot địa chỉ độc lập (`GBR-05`). |
| `EC-01-10` | **Tài khoản đăng ký bằng Google OAuth2 (`password_hash = NULL`) bấm "Quên mật khẩu" hoặc "Đổi mật khẩu"** | Cho phép thiết lập mật khẩu mới (quên mật khẩu qua Email đã xác thực nếu account ACTIVE, hoặc trong trang Bảo mật khi đã đăng nhập) để người dùng có thể đăng nhập bằng cả Google lẫn Email/Password sau đó. |
| `EC-01-11` | **Customer đã gửi đăng ký nhưng chưa xác thực Email, cố gắng đăng ký lại cùng Email đó** | Thay vì báo lỗi chung gây bối rối, trả về `409 Conflict` kèm mã lỗi riêng `EMAIL_PENDING_VERIFICATION` và hiển thị nút "Gửi lại Email xác thực". |
| `EC-01-12` | **Tham số `returnUrl` sau khi đăng nhập bị chèn URL độc hại (`?returnUrl=https://evil.com`)** | Frontend và Backend đều validate `returnUrl` chỉ chấp nhận đường dẫn tương đối nội bộ (`^\/[^\/\\]`). Nếu không hợp lệ, mặc định điều hướng về `/` để chống tấn công Open Redirect. |

---

## 9. Acceptance Criteria (Chuẩn Given / When / Then)

### AC-01: Đăng ký & Xác thực Email
- **Given** khách vãng lai chưa có tài khoản với Email `an.nguyen@example.com`
- **When** khách điền đầy đủ Họ tên, Email, Mật khẩu hợp lệ và nhấn "Đăng ký"
- **Then** hệ thống tạo tài khoản trạng thái `PENDING_VERIFICATION`, gửi Email xác thực qua Postgres-backed queue (`enqueue()` + Brevo), và chặn đăng nhập nếu chưa nhấn link xác thực; sau khi nhấn link hợp lệ trong 24 giờ, tài khoản chuyển sang `ACTIVE` và người dùng được điều hướng tới `/login` để đăng nhập.

### AC-02: Liên kết Google OAuth2 trùng Email
- **Given** `CUSTOMER` đã có tài khoản `ACTIVE` đăng ký bằng Email `binh@example.com` (chưa gắn `google_id`)
- **When** người dùng nhấn "Tiếp tục với Google" và chọn tài khoản Google có cùng Email `binh@example.com` (`email_verified = true`)
- **Then** hệ thống không tạo tài khoản mới mà tự động liên kết `google_id` vào tài khoản hiện có, giữ nguyên lịch sử Order/Địa chỉ/Wishlist và cấp phiên đăng nhập thành công.

### AC-03: Bắt buộc đăng nhập tại Checkout & Gộp Cart ẩn danh
- **Given** `GUEST` có 2 chiếc `SKU-AO-DEN-M` trong Cart ẩn danh và `CUSTOMER` đã có sẵn 2 chiếc `SKU-AO-DEN-M` trong Cart tài khoản, trong khi `Available Quantity` hiện tại của `SKU-AO-DEN-M` chỉ còn 3
- **When** `GUEST` nhấn "Tiến hành đặt hàng" tại `/cart`, bị chuyển sang `/login?returnUrl=/checkout` và đăng nhập vào tài khoản `CUSTOMER` đó
- **Then** hệ thống tự động gộp Cart ẩn danh vào Cart của `CUSTOMER`, cắt giảm số lượng `SKU-AO-DEN-M` về đúng **3** (không vượt tồn kho), xóa Cart ẩn danh và hiển thị cảnh báo về việc điều chỉnh số lượng trước khi xác nhận đặt Order.

### AC-04: Chống Brute-force đăng nhập
- **Given** tài khoản `an.nguyen@example.com` đang ở trạng thái `ACTIVE`
- **When** có 5 lần gửi yêu cầu đăng nhập sai mật khẩu liên tiếp trong vòng 15 phút
- **Then** lần thử thứ 6 (kể cả nhập đúng mật khẩu) bị từ chối với HTTP `429 Too Many Requests` và thông báo tài khoản bị tạm khóa đăng nhập trong 15 phút; lockout lưu DB và tự hết hạn (không đổi `users.status`).

### AC-05: Khóa tài khoản thu hồi phiên tức thì
- **Given** `CUSTOMER` đang đăng nhập và sở hữu Access Token còn 10 phút hiệu lực
- **When** `ADMIN` thực hiện khóa tài khoản `CUSTOMER` này kèm lý do hợp lệ
- **Then** hệ thống chuyển `status = LOCKED`, thu hồi toàn bộ `user_sessions`, ghi nhận bản ghi `USER_LOCKED` trong `audit_logs`, và ngay ở request kế tiếp (sau 1 giây) `CUSTOMER` gọi API `/api/v1/account/profile` hoặc `/api/v1/orders` phải nhận ngay `403 Forbidden`.

### AC-06: Chống nhân viên tự nâng quyền & phân quyền chặt chẽ
- **Given** nhân viên `ORDER_STAFF` đang đăng nhập Admin Portal
- **When** nhân viên này cố gọi API `PUT /api/v1/admin/roles/{id}` hoặc `POST /api/v1/admin/users/{selfId}/roles` để tự cấp quyền `ADMIN`
- **Then** hệ thống từ chối ngay với HTTP `403 Forbidden`, không thay đổi dữ liệu trong DB và ghi lại cảnh báo truy cập trái phép.

### AC-07: Sổ địa chỉ khớp địa giới GHN & xử lý địa chỉ mặc định
- **Given** `CUSTOMER` đang có 2 địa chỉ hợp lệ (Địa chỉ A là mặc định, Địa chỉ B không phải mặc định)
- **When** `CUSTOMER` xóa Địa chỉ A
- **Then** hệ thống xóa Địa chỉ A, tự động chuyển Địa chỉ B thành địa chỉ mặc định (`is_default = true`), và không làm thay đổi địa chỉ giao hàng đã lưu snapshot trong các **Order** cũ.

### AC-08: Audit Logs bất biến cho thao tác nhân viên
- **Given** `SUPER_ADMIN` truy cập màn hình `/admin/audit-logs` sau khi `ADMIN` vừa tạo 1 nhân viên `CS_STAFF` và sửa 1 Banner
- **When** `SUPER_ADMIN` lọc theo `actor_id` của `ADMIN` đó trong ngày hôm nay
- **Then** hệ thống hiển thị đầy đủ 2 bản ghi tương ứng kèm thời gian (UTC+7), IP, `old_values`, `new_values`, và không tồn tại bất kỳ thao tác hay API nào cho phép sửa/xóa các bản ghi này.


