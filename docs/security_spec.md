# SECURITY SPEC — Fashion E-commerce (V1.0 demo)

- **Ngày:** 2026-12-20
- **Phạm vi:** bảo mật cho stack V1.0 demo: Vercel Hobby (FE) + Render Free (NestJS API + worker nội bộ) + Supabase Free (PostgreSQL) + Cloudinary + Brevo + ZaloPay/GHN sandbox. Ràng buộc: $0/tháng, không thẻ.
- **Cách đọc các nhãn:**
  - **[ĐÃ CHỐT]**: bạn đã chọn trong buổi hỏi đáp.
  - **[ĐÃ CHỐT TRƯỚC]**: đã quyết định ở `GRILL_ANSWERS.md` hoặc SRS 01.
  - **[ĐỀ XUẤT]**: mình điền theo thông lệ, **chưa hỏi bạn**. Cần bạn duyệt hoặc sửa.

---

## 1. Mô hình mối đe dọa (ngắn)

| Ai/cái gì | Muốn làm gì | Chặn bằng (mục) |
|---|---|---|
| Khách xấu | Xem hoặc sửa đơn của người khác (IDOR) | §3 |
| Khách xấu | Sửa giá, dùng coupon sai, đặt trùng đơn | §4 |
| Bot | Dò mật khẩu, spam email, quét API | §2, §6 |
| Kẻ giả mạo | Giả webhook ZaloPay/GHN để đánh dấu "đã trả tiền" | §5 |
| Kẻ khai thác XSS | Trộm token từ trình duyệt khách | §2, §6 |
| Người ngoài | Lấy key từ repo/log | §8, §9 |
| Thư viện độc hại hoặc cũ | Chèn mã xấu qua dependency | §10 |
| Admin/staff làm sai | Lạm quyền, hoàn tiền sai | §3, §11 |

**Ngoài phạm vi V1.0:** chống DDoS quy mô lớn (Render/Vercel/Cloudflare lo ở mức hạ tầng), pen-test chuyên nghiệp, tuân thủ PCI (không lưu thẻ, thanh toán đi qua ZaloPay).

---

## 2. Xác thực và phiên

### 2.1. Băm mật khẩu [ĐÃ CHỐT]
- Dùng **bcrypt**, cost factor **≥ 12** (theo SRS 01 và NFR-SEC-01). Đo thời gian băm thực tế trên Render Free (0.1 CPU có thể chậm hơn nhiều so với máy dev); nếu một lần đăng nhập mất vài giây thì ghi nhận và cân nhắc hạ cost kèm ghi chú trong ADR.
- **Ưu:** phổ biến, dễ cài, không cần thư viện native phức tạp.
- **Nhược:** cắt mật khẩu quá 72 byte, chống phần cứng chuyên dụng kém hơn argon2. Với mật khẩu tối thiểu 10 ký tự thì đủ cho đồ án.
- **Lưu ý:** bcrypt tốn CPU, Render Free chỉ có 0.1 CPU nên đăng nhập đồng thời nhiều sẽ chậm. Đã có giới hạn tần suất ở §6.

### 2.2. Chính sách mật khẩu [ĐÃ CHỐT]
- Tối thiểu **10 ký tự**, **không ép ký tự đặc biệt**, **chặn danh sách mật khẩu phổ biến** (nhúng khoảng vài nghìn dòng vào code), không cho mật khẩu trùng email.
- Cho phép dán mật khẩu (không chặn paste) để người dùng dùng trình quản lý mật khẩu.

### 2.3. Lưu token [ĐÃ CHỐT]
- **Access token:** giữ trong **bộ nhớ** của trình duyệt, không ghi vào localStorage/sessionStorage.
- **Refresh token:** cookie **HttpOnly, Secure, SameSite=Lax** (hoặc Strict nếu luồng cho phép).
- Frontend gọi API **qua rewrite của Vercel** (`/api/*` chuyển tiếp sang Render) để trình duyệt thấy cùng một domain, cookie không bị chặn.
- **Ưu:** XSS không lấy được refresh token; vẫn $0.
- **Nhược:** tải lại trang phải gọi `/auth/refresh` để lấy lại access token; thêm một bước chuyển tiếp nên khi Render đang ngủ có thể chậm hoặc timeout (UptimeRobot giữ thức giúp giảm).
- **Phương án đã loại:** localStorage (dễ bị XSS trộm), domain riêng (phải mua domain, trái ràng buộc $0).

### 2.4. Thời hạn và vòng đời token [ĐÃ CHỐT TRƯỚC, theo SRS 01 BR-01-07]
- Access token **15 phút**. Refresh token **7 ngày** (**30 ngày** nếu chọn "Ghi nhớ đăng nhập"), **xoay vòng mỗi lần dùng** (mỗi lần refresh cấp token mới và vô hiệu token cũ).
- **Phát hiện dùng lại (reuse detection):** nếu một refresh token đã bị thay thế mà vẫn được gửi lên, (ngoài grace period **5 giây** cho race condition mạng) coi như bị đánh cắp và **thu hồi cả "gia đình" token** (`family_id`) của phiên đó, buộc đăng nhập lại và ghi log cảnh báo.
- Đăng xuất 1 thiết bị = thu hồi `session_id` hiện tại trong `user_sessions`. Đổi mật khẩu khi đang đăng nhập = tăng `token_version`, thu hồi các phiên khác và giữ phiên hiện tại (có thể cấp lại token cho phiên hiện tại). Đặt lại mật khẩu bằng token quên mật khẩu / đăng xuất tất cả thiết bị = thu hồi mọi phiên và tăng `token_version`. Guard kiểm tra `session_id`/`token_version`/`status` trong DB ở mỗi request được bảo vệ, nên access token cũ và tài khoản bị khóa bị chặn ngay.

### 2.5. Chống CSRF cho endpoint refresh [ĐỀ XUẤT]
- Vì refresh token nằm trong cookie, endpoint `POST /auth/refresh` cần chống CSRF: chỉ nhận `POST`, `SameSite` đúng như trên, và yêu cầu một **header tùy chỉnh** (ví dụ `X-Requested-With`) mà form từ trang khác không gửi được.
- Các endpoint khác dùng access token trong header `Authorization` nên không dính CSRF.

### 2.6. Khóa tài khoản [ĐÃ CHỐT TRƯỚC]
- Sai **5 lần liên tiếp trong 15 phút** thì khóa tạm **15 phút** bằng `failed_login_count` + `locked_until` trong DB (`BR-01-04`); khi bị khóa trả HTTP **429** (`AUTH_BRUTE_FORCE_LOCKED`) kèm thời gian chờ còn lại.
- Thông báo lỗi đăng nhập **không phân biệt** "sai email" và "sai mật khẩu" (tránh dò xem email có tồn tại).
- Không dùng trạng thái tài khoản `SUSPENDED` ở V1.0 (lockout chỉ tạm thời bằng `locked_until`).

### 2.7. Xác thực email, đặt lại mật khẩu, tài khoản staff [ĐÃ CHỐT TRƯỚC, theo SRS 01]
- Token xác thực email và đặt lại mật khẩu: **dùng một lần**, **lưu dạng băm SHA-256** trong DB (không lưu nguyên token), hết hạn nhanh (đặt lại mật khẩu: **15 phút**; xác thực email: **24 giờ**).
- "Quên mật khẩu" luôn trả cùng một thông báo dù email có tồn tại hay không.
- Tài khoản staff: tạo bởi người có quyền (xem §3), gửi email kích hoạt, staff tự đặt mật khẩu qua liên kết một lần (khớp `FR-12-03`).

### 2.8. Google OAuth2 [NICE, làm sau các mục Must demo]
- Dùng Authorization Code + **PKCE**; `state`, `code_verifier`, `returnUrl` lưu trong cookie HttpOnly đã ký/mã hóa, sống 5 phút.
- Chỉ tự liên kết `google_id` vào tài khoản `CUSTOMER` trùng email khi Google xác nhận `email_verified = true`. **Cấm** tự liên kết vào 5 vai trò quản trị (`BR-01-05`).
- Client secret của Google chỉ để trong biến môi trường (xem §8).

---

## 3. Phân quyền (RBAC) và chống IDOR [ĐÃ CHỐT]

### 3.1. Vai trò và quyền
- **Sáu vai trò hệ thống** (theo SRS 01): `SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`, `CUSTOMER`. Mỗi endpoint kiểm tra **permission cụ thể** (ví dụ `catalog.manage`), không chỉ kiểm tra vai trò hay trạng thái đăng nhập (`FR-12-01`).
- **Cấp bậc quản lý** (`BR-12-02`): `SUPER_ADMIN` > `ADMIN` > (`WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`) > `CUSTOMER`. Chỉ được sửa/khóa tài khoản cấp **thấp hơn nghiêm ngặt**; không ai tự khóa chính mình.
- **Chống leo thang đặc quyền** (`BR-12-03`): không tự nâng vai trò, không gán cho người khác vai trò hoặc permission mà bản thân không có.
- **Ưu:** đúng nguyên tắc quyền tối thiểu (staff kho không hoàn tiền, CSKH không chỉnh tồn kho).
- **Nhược:** nhiều permission cần seed và test hơn mô hình RBAC cố định vai trò + permission; phải vô hiệu hóa cache phân quyền khi `SUPER_ADMIN` đổi quyền.

### 3.2. Hai lớp kiểm tra
1. **Lớp quyền:** `JwtAuthGuard` + `PermissionsGuard` của NestJS ở controller (kiểm tra permission cụ thể).
2. **Lớp chủ sở hữu:** mọi truy vấn dữ liệu của khách **luôn kèm điều kiện** `customer_id = người đang đăng nhập` (đơn, địa chỉ, giỏ, danh sách yêu thích, yêu cầu trả hàng, thông báo). Không bao giờ chỉ tìm theo ID rồi mới kiểm tra.
- **Cách làm để không quên:** viết sẵn các hàm truy vấn dùng chung dạng `findOrderForCustomer(orderId, customerId)`, controller không gọi thẳng `findUnique` theo ID.
- Nếu không thấy bản ghi (hoặc không phải của mình) thì trả **404** (không trả 403, để không lộ ID đó có tồn tại).

### 3.3. ID công khai
- Mã đơn dùng `ORD-YYYYMMDD-XXXXXX` với phần cuối **ngẫu nhiên** (base32, bỏ ký tự dễ nhầm). Đây chỉ là **lớp phụ**; chống IDOR chính vẫn là §3.2.
- Các ID khác lộ ra URL nên dùng UUID thay vì số tuần tự.

### 3.4. Đặc quyền của Staff/Admin
- Hành động nhạy cảm (đổi trạng thái đơn, hoàn tiền, điều chỉnh tồn kho, đổi vai trò, coupon, bấm reconcile) **ghi `audit_logs`** (ai, làm gì, trên đối tượng nào, lúc nào).
- Chỉ đổi vai trò theo cấp bậc và chống leo thang ở §3.1; không ai tự nâng quyền cho chính mình.

---

## 4. Toàn vẹn nghiệp vụ [ĐÃ CHỐT]

### 4.1. Server là nguồn sự thật về giá
- Client **chỉ gửi SKU và số lượng**. Server tính lại giá, tồn kho, coupon, phí ship từ DB mỗi lần xem giỏ và checkout.
- Lúc tạo đơn, **snapshot giá** vào dòng đơn (cùng số tiền giảm giá đã phân bổ cho từng dòng, phục vụ hoàn tiền).
- **Ưu:** không ai sửa giá được; đơn cũ giữ đúng giá lúc mua.
- **Nhược:** giá trong giỏ có thể khác lúc thêm, nên hiển thị thông báo "giá đã thay đổi".

### 4.2. Chống tạo đơn trùng
- Client sinh **`Idempotency-Key`** cho mỗi lần đặt hàng; server lưu vào bảng `idempotency_keys` (unique theo user + endpoint + key, TTL 24 giờ, kèm `request_hash` để phát hiện cùng key mà khác nội dung) và cột `orders.idempotency_key` (UNIQUE, `uq_orders_idempotency_key`) làm chốt chặn cuối ở tầng DB. Gửi lại cùng mã thì trả kết quả cũ, không tạo đơn mới.
- Việc tạo đơn, trừ tồn kho (reservation), áp coupon nằm trong **một transaction**.

### 4.3. Tranh mua món cuối
- Kiểm tra tồn kho và tạo reservation trong cùng transaction, dùng khóa dòng hoặc cập nhật có điều kiện (`UPDATE ... WHERE available >= qty`) để hai khách không cùng giành một món.
- Reservation hợp lệ chỉ khi `status=ACTIVE` và `expires_at > now()` (xem rule lazy sweep).

---

## 5. Webhook và bên thứ ba [ĐÃ CHỐT]

### 5.1. Quy tắc cho mọi webhook (ZaloPay, GHN)
1. **Xác minh chữ ký/token** theo tài liệu của nhà cung cấp; sai thì trả lỗi và ghi log, không xử lý.
2. **Đối chiếu nghiệp vụ:** số tiền khớp với đơn, đơn đang ở trạng thái hợp lệ để chuyển (ví dụ đơn đã `CANCELLED` mà nhận `PAID` thì đi luồng late payment, không tự mở lại đơn).
3. **Chống xử lý hai lần:** ghi vào `payment_webhook_logs` (ZaloPay) hoặc `shipping_webhook_logs` (GHN) có **unique theo mã giao dịch/sự kiện** trước khi xử lý; trùng thì bỏ qua và vẫn trả thành công cho nhà cung cấp.
4. Xử lý trong transaction; gửi thông báo/email **sau khi commit**.
- **Ưu:** chặn giả mạo, gửi lại, và lệch số tiền.
- **Nhược:** thêm bảng log và logic đối chiếu.
- **Phương án đã loại:** danh sách IP cho phép (IP nhà cung cấp có thể đổi, Render đứng sau proxy nên khó lấy IP chính xác).

### 5.2. Webhook bị miss
- Có endpoint admin đối soát/reconcile (payment reconcile, shipment reconcile/sync, manual job trigger; xem `api_spec.md`) và scheduler best-effort. Cả hành động manual lẫn job tự động **phải idempotent** và ghi `audit_logs` khi do admin thao tác.

### 5.3. Endpoint mô phỏng webhook [ĐÃ CHỐT TRƯỚC]
- Chỉ bật ở môi trường non-prod (`APP_ENV` = `demo`/`staging`) **và** `ENABLE_WEBHOOK_SIMULATION=true`; yêu cầu Bearer token có permission `system.webhooks.simulate` (`ADMIN`/`SUPER_ADMIN`); có thể thêm shared-secret header nếu cấu hình. Đi qua **đúng code xử lý webhook thật**, chỉ bỏ bước kiểm chữ ký; ghi `audit_logs`.
- **Chốt chặn khi khởi động:** nếu `APP_ENV=production` mà route này đang bật thì app từ chối chạy.

### 5.4. Khóa nhà cung cấp
- Key ZaloPay/GHN/Brevo/Cloudinary chỉ nằm trong biến môi trường (xem §8). Không bao giờ trả key về client.

---

## 6. Bảo vệ API

### 6.1. Giới hạn tần suất (rate limit) [ĐÃ CHỐT]
- **Mức chung** cho toàn API + **mức chặt hơn** cho endpoint nhạy cảm: đăng nhập, đăng ký, quên mật khẩu, gửi lại email xác thực, thử coupon. Tính theo IP, dùng Throttler của NestJS chạy trong process.
- Khóa tài khoản theo DB (§2.6) bổ sung cho việc chống dò mật khẩu.
- **Nhược:** bộ đếm nằm trong RAM nên mất khi Render restart (chấp nhận với 1 instance).
- **Bắt buộc cấu hình `trust proxy`:** request đi qua Vercel rồi Render, nếu không đọc IP thật từ header chuyển tiếp thì mọi khách dùng chung một bộ đếm và bị chặn cùng lúc. **Test khi deploy** bằng cách gửi request từ hai IP khác nhau.

### 6.2. CORS [ĐÃ CHỐT]
- Production chỉ cho phép **domain Vercel production**; domain staging và `http://localhost:3000` chỉ nằm trong cấu hình của môi trường tương ứng. Không dùng `*`.
- Vì API được gọi qua rewrite (cùng domain), CORS về cơ bản chỉ là lớp phòng thủ phụ.
- **Nhược:** bản preview của Vercel (URL đổi liên tục) bị chặn; test preview bằng cách khác (ví dụ chạy local) hoặc bổ sung cấu hình riêng có kiểm soát nếu cần.

### 6.3. Header bảo mật và CSP [ĐÃ CHỐT]
- **Backend:** dùng `helmet` mặc định.
- **Frontend (Vercel):** bật **CSP ở chế độ Report-Only** trước, xem báo cáo để biết cần cho phép nguồn nào (Cloudinary cho ảnh, ZaloPay cho chuyển hướng thanh toán), rồi **siết dần** sang chế độ thực thi.
- **Nhược:** mất thêm thời gian theo dõi; trong giai đoạn Report-Only thì CSP chưa chặn gì.
- Thêm các header cơ bản: `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` hoặc `frame-ancestors`.

### 6.4. Kiểm tra dữ liệu đầu vào [ĐỀ XUẤT]
- Mọi DTO dùng `class-validator` với `whitelist: true` và `forbidNonWhitelisted: true` (chặn trường thừa như `role`, `price`, `is_admin` bị nhét thêm vào body).
- Giới hạn kích thước body request và độ dài chuỗi.
- Dùng truy vấn có tham số của Prisma; khi bắt buộc viết SQL thô (`$queryRaw`) thì **chỉ dùng tagged template**, không ghép chuỗi.
- Nội dung do người dùng nhập (đánh giá, địa chỉ, ghi chú) được **escape khi hiển thị**; không dùng `dangerouslySetInnerHTML` với dữ liệu người dùng.

### 6.5. Upload ảnh [ĐÃ CHỐT TRƯỚC]
- Client upload thẳng lên Cloudinary bằng chữ ký do server cấp (endpoint ký theo ngữ cảnh: `POST /api/v1/users/me/avatar/upload-signature`, `POST /api/v1/admin/products/:id/media/upload-signature`, `POST /api/v1/reviews/upload-signature`).
- Server **kiểm tra lại** metadata khi nhận `public_id`: nằm đúng folder, đúng định dạng, kích thước trong giới hạn.
- Cấu hình **upload preset** phía Cloudinary giới hạn định dạng ảnh và dung lượng.
- Chữ ký chỉ cấp cho người đã đăng nhập, có giới hạn tần suất, hết hạn nhanh.

---

## 7. Lỗi và phản hồi [ĐỀ XUẤT]

- Response lỗi theo định dạng thống nhất `{ success, data, error, meta/request_id }`, dùng **mã lỗi ổn định** (ví dụ `COUPON_NOT_ELIGIBLE`).
- **Không trả stack trace hay chi tiết nội bộ** ra client ở demo/production; chỉ ghi trong log kèm `request_id`.
- `GET /health` trả trạng thái app và DB, **không** lộ phiên bản thư viện hay cấu hình.

---

## 8. Bí mật và cấu hình [ĐÃ CHỐT]

- Key và chuỗi kết nối chỉ ở **biến môi trường** (Render, Vercel) và **GitHub Secrets**. Local dùng `.env` đã nằm trong `.gitignore`.
- Có **`.env.example`** liệt kê tên biến, không chứa giá trị thật.
- Bật **quét bí mật** (GitHub secret scanning / push protection hoặc `gitleaks`) để chặn commit nhầm key.
- **Ưu:** chặn lộ key từ đầu, miễn phí.
- **Nhược:** thêm một bước cấu hình; quét chỉ giúp được khi bạn bật.
- **Phương án đã loại:** dịch vụ quản lý bí mật riêng (Doppler, Vault), quá tay với đồ án một người.
- Mỗi môi trường (local, demo) dùng **key riêng**; key sandbox không dùng chung với key thật.
- Khóa JWT/cookie đủ dài, ngẫu nhiên, **không** có giá trị mặc định trong code; thiếu biến bắt buộc thì app từ chối khởi động.

---

## 9. Dữ liệu cá nhân và log [ĐÃ CHỐT]

- Log có **`request_id`** để truy vết.
- **Che dữ liệu nhạy cảm** trong log: email (`v***@gmail.com`), số điện thoại (giữ 3 số cuối), địa chỉ chỉ log ID.
- **Tuyệt đối không log:** mật khẩu, access/refresh token, chuỗi kết nối, key, nội dung thanh toán, chữ ký webhook đầy đủ.
- Viết một hàm che dữ liệu dùng chung và dùng nó ở mọi nơi log.
- **Nhược:** phải nhớ dùng hàm này; nên có test kiểm tra log không chứa mật khẩu/token.
- **Lưu giữ [ĐỀ XUẤT]:** event log và log lỗi trong DB giữ khoảng 90 ngày rồi dọn, để không phình qua hạn mức 500MB của Supabase Free. `audit_logs` giữ lâu hơn.
- Dữ liệu cá nhân khách (tên, email, SĐT, địa chỉ) chỉ lưu những gì cần cho giao hàng và liên hệ.

---

## 10. Chuỗi cung ứng (thư viện) [ĐÃ CHỐT]

- **Dependabot** tự tạo PR cập nhật; `npm audit` chạy trong CI ở chế độ **cảnh báo, không chặn merge**.
- Dùng file khóa phiên bản (`pnpm-lock.yaml`/`package-lock.json`) và cài bằng lệnh cài sạch trong CI.
- **Ưu:** phát hiện sớm, không làm kẹt tiến độ.
- **Nhược:** có thể nhiều cảnh báo không quan trọng; cần dành thời gian xem xét định kỳ.
- **Phương án đã loại:** chặn merge khi có lỗ hổng mức cao (một lỗ hổng chưa có bản vá có thể kẹt cả pipeline). Có thể nâng lên sau.
- Cân nhắc thêm sau: cố định phiên bản chính xác với thư viện quan trọng (auth, thanh toán), và chờ một thời gian ngắn trước khi nâng bản mới phát hành.

---

## 11. Phản ứng sự cố [ĐỀ XUẤT]

| Tình huống | Làm ngay |
|---|---|
| Lộ key (ZaloPay, GHN, Cloudinary, Brevo, DB) | Thu hồi/đổi key ở nhà cung cấp → cập nhật biến môi trường → deploy lại → xem log tìm hoạt động bất thường → nếu key đã nằm trong lịch sử git thì coi như đã lộ, **đổi key chứ không chỉ xóa commit** |
| Nghi tài khoản bị chiếm | Thu hồi mọi phiên (revoke toàn bộ session/refresh token), buộc đặt lại mật khẩu, kiểm tra `audit_logs` và đơn gần đây |
| Phát hiện reuse refresh token | Hệ thống tự thu hồi cả family; ghi log, thông báo khách (nếu có thể) |
| Webhook nghi giả mạo | Kiểm tra `payment_webhook_logs`/`shipping_webhook_logs`, đối chiếu với dashboard nhà cung cấp, reconcile thủ công, đổi khóa chữ ký nếu cần |
| Supabase bị tạm dừng hoặc mất dữ liệu | Khôi phục từ bản `pg_dump` hằng tuần (xem TECH-6) |

- Giữ một danh sách "ai/cái gì cần đổi" cho từng key để khi cần chỉ việc làm theo.

---

## 12. Checklist kiểm thử bảo mật

Mỗi mục gắn một test tự động (A) hoặc kiểm tra thủ công (M).

| # | Kiểm tra | Loại |
|---|---|---|
| 1 | Khách A không xem/sửa được đơn, địa chỉ, giỏ của khách B (trả 404) | A |
| 2 | Customer gọi `/admin/*` bị từ chối; mỗi vai trò nhân viên chỉ gọi được endpoint đúng permission; không tự nâng quyền | A |
| 3 | Gửi body có trường thừa (`role`, `price`) bị từ chối | A |
| 4 | Sửa giá/phí ship phía client không ảnh hưởng đơn | A |
| 5 | Gửi lại cùng `Idempotency-Key` không tạo đơn thứ hai | A |
| 6 | Hai khách cùng đặt món cuối: chỉ một đơn thành công | A |
| 7 | Reservation hết hạn mà job chưa quét vẫn không chặn tồn kho | A |
| 8 | Webhook sai chữ ký bị từ chối, không đổi trạng thái | A |
| 9 | Webhook gửi hai lần chỉ xử lý một lần | A |
| 10 | Webhook sai số tiền không đánh dấu `PAID` | A |
| 11 | Sai mật khẩu nhiều lần: tài khoản bị khóa (429), thông báo lỗi không phân biệt email/mật khẩu | A |
| 12 | Refresh token cũ bị dùng lại: thu hồi cả family | A |
| 13 | Đổi mật khẩu khi đang đăng nhập: thu hồi các phiên khác, giữ phiên hiện tại, tăng `token_version`; đặt lại mật khẩu / đăng xuất tất cả thiết bị: thu hồi mọi phiên | A |
| 14 | Mật khẩu ngắn hoặc nằm trong danh sách phổ biến bị từ chối | A |
| 15 | Rate limit chặn đúng endpoint nhạy cảm; hai IP khác nhau có bộ đếm riêng khi chạy sau proxy | A + M |
| 16 | CORS từ domain lạ bị chặn | M |
| 17 | Endpoint mô phỏng webhook không truy cập được ở `production`; app không khởi động nếu bật nhầm | A |
| 18 | Log không chứa mật khẩu, token, key | A |
| 19 | Không có key trong repo (quét bí mật sạch) | A (CI) |
| 20 | Upload sai định dạng/kích thước/folder bị từ chối | A + M |
| 21 | CSP Report-Only không báo lỗi bất ngờ trước khi siết | M |
| 22 | Response lỗi không lộ stack trace | A |

---

## 13. Đường nâng cấp bảo mật

| Nâng cấp | Khi nào | Ghi chú |
|---|---|---|
| argon2id thay bcrypt | Khi chạy ở môi trường nhiều CPU/RAM | Băm lại mật khẩu khi người dùng đăng nhập lần kế tiếp |
| CSP chế độ thực thi chặt | Sau khi Report-Only ổn định | Dùng nonce cho script |
| Chặn merge khi có lỗ hổng cao | Khi dự án đã ổn định | Cần quy trình xử lý ngoại lệ |
| Xác thực hai bước cho Admin | Khi có dữ liệu thật | TOTP, không cần SMS |
| Shared store cho rate limit | Khi chạy nhiều instance | Qua adapter, không phải viết lại nghiệp vụ |
| WAF/CDN phía trước | Khi mở ra công chúng | Ví dụ Cloudflare |

---

## 14. Việc còn cần bạn duyệt

Đã đồng bộ với SRS 01 và các spec (6 vai trò, `token_version`, 429, token đặt lại 15 phút, tên bảng log webhook). Còn các mục **[ĐỀ XUẤT]** mình chưa hỏi bạn:
1. §2.5 chống CSRF cho `POST /auth/refresh` bằng header `X-Requested-With`.
2. §6.4 `forbidNonWhitelisted`, giới hạn kích thước body.
3. §7 định dạng lỗi, không lộ stack trace.
4. §9 giữ log khoảng 90 ngày.
5. §11 bảng phản ứng sự cố.
