# Master Technical Specification — Thiết kế Kỹ thuật & Kiến trúc Hệ thống
# Nền tảng Fashion E-commerce (Online Store V1.0)

| Thuộc tính | Giá trị |
| :--- | :--- |
| **Tên dự án** | Fashion E-commerce Platform (Online Store — Gói 2 Professional) |
| **Phiên bản tài liệu** | `1.1.0` (V1.0 demo no-card baseline, aligned) |
| **Trạng thái** | Baseline V1.0 demo — đã align no-card stack, status model, webhook/reconcile fallback |
| **Ngôn ngữ Domain chuẩn** | Tuân thủ 100% [GLOSSARY.md](file:///d:/DoAnCaNhan/docs/GLOSSARY.md) |
| **Quyết định Kiến trúc** | [ADR-0001](file:///d:/DoAnCaNhan/docs/adr/0001-online-store-scope-and-phased-ai.md), [ADR-0002](file:///d:/DoAnCaNhan/docs/adr/0002-core-domain-policies.md), [ADR-0003](file:///d:/DoAnCaNhan/docs/adr/0003-tech-stack-architecture-and-paas-deployment.md) |
| **Tài liệu liên quan** | [spec.md](file:///d:/DoAnCaNhan/docs/spec.md), [file.md](file:///d:/DoAnCaNhan/file.md) |

> **Quy ước gắn nhãn xuyên suốt tài liệu:**
> - `[Confirmed]` — Quyết định kỹ thuật/nghiệp vụ đã được chủ dự án phê duyệt trong ADR/GLOSSARY.
> - `[Assumption]` — Giả định quy hoạch tải, chi phí hoặc vận hành cần đối chiếu lại trước Go-Live.
> - `[Proposal]` — Đề xuất kỹ thuật chuyên sâu nhằm đảm bảo tính nhất quán dữ liệu, bảo mật và khả năng mở rộng thực tế.

---

## Chương 1: Lựa chọn Công nghệ (Technology Selection — Giai đoạn 4)

### 1.1 Phân tích Frontend Web & Đánh giá sơ bộ Mobile

#### A. Frontend Web Frameworks
| Công nghệ | Ưu điểm nổi bật | Nhược điểm / Giới hạn | Mức độ phù hợp với Fashion E-commerce |
| :--- | :--- | :--- | :--- |
| **Next.js (React — App Router)** `[Confirmed]` | Hỗ trợ SSR/ISR/SSG tối ưu SEO cho trang Product/Category; tích hợp sẵn Image Optimization (`next/image`), Route Handlers, Middleware; hệ sinh thái React lớn nhất; đồng nhất TypeScript với NestJS; triển khai mượt trên Vercel. | App Router có đường cong học tập về Server/Client Components; cần quản lý tốt cache revalidation. | **Rất cao (Được chọn)** — Thương mại điện tử thời trang phụ thuộc lớn vào SEO, tốc độ tải ảnh (LCP) và chia sẻ Type/DTO với Backend. |
| **React (SPA thuần — Vite)** | Cấu trúc đơn giản, build cực nhanh, phù hợp cho Admin Portal nội bộ không cần SEO. | Render phía client (CSR) kém SEO cho Storefront; thời gian hiển thị nội dung đầu tiên (FCP/LCP) chậm hơn trên 4G nếu không tối ưu SSR. | **Trung bình** — Chỉ hợp cho Admin Portal; nếu dùng cho Storefront phải tự dựng SSR phức tạp. |
| **Vue.js (SPA)** | Cú pháp trực quan, dễ học, nhẹ, hiệu năng tốt. | Tương tự React SPA, thiếu SSR mặc định cho SEO; thị trường tuyển dụng tại VN nhỏ hơn React. | **Trung bình** — Không tối ưu SEO nếu dùng thuần SPA. |
| **Nuxt (Vue SSR)** | Đầy đủ SSR/ISR tương đương Next.js, DX tốt, hệ sinh thái Vue gọn gàng. | Cộng đồng và nguồn nhân lực (đặc biệt kết hợp NestJS) nhỏ hơn Next.js; chia sẻ thư viện UI thương mại điện tử ít phong phú hơn React. | **Khá** — Khả thi nếu đội ngũ chuyên Vue, nhưng không đồng nhất bằng React/Next.js. |
| **Angular** | Framework toàn diện (pin sẵn DI, Router, Form), cấu trúc chặt chẽ cho ứng dụng enterprise lớn. | Nặng, boilerplate nhiều, SSR phức tạp hơn Next.js, không phải lựa chọn phổ biến cho Storefront E-commerce tối ưu tốc độ tải trang. | **Thấp** — Quá nặng cho Storefront quy mô SME. |

#### B. Đánh giá sơ bộ Mobile App (Nếu mở rộng ở giai đoạn sau — Post-V1.0) `[Proposal]`
V1.0 ưu tiên **Responsive Web / PWA trên Next.js** để tối ưu chi phí và tiếp cận khách hàng không cần cài app. Nếu giai đoạn tăng trưởng (>20.000 tài khoản) cần ứng dụng di động:
- **React Native (Khuyến nghị nếu làm App):** Tái sử dụng ngôn ngữ TypeScript, logic gọi API, state management và nhân sự từ đội ngũ Next.js/NestJS.
- **Flutter:** Hiệu năng UI mượt đồng nhất iOS/Android, hệ widget đẹp cho thời trang, nhưng đòi hỏi học thêm ngôn ngữ Dart và tách biệt codebase với web TypeScript.
- **Native (Swift / Kotlin):** Hiệu năng và trải nghiệm phần cứng tối đa nhưng chi phí phát triển và bảo trì gấp đôi (2 đội ngũ/2 codebase), không phù hợp ngân sách SME.

---

### 1.2 Phân tích Backend Frameworks

| Công nghệ | Ưu điểm nổi bật | Nhược điểm / Giới hạn | Mức độ phù hợp |
| :--- | :--- | :--- | :--- |
| **NestJS (Node.js / TypeScript)** `[Confirmed]` | Kiến trúc Modular bẩm sinh (Module, Guard, Interceptor, Pipe, DI) cực hợp với **Modular Monolith**; TypeScript đồng nhất 100% với Next.js; tích hợp sẵn Prisma, Swagger/OpenAPI, validation/guards; phù hợp deploy 1 web service trên Render Free cho V1.0 demo. | Hiệu năng CPU-bound thuần thấp hơn Go/Java (nhưng E-commerce chủ yếu là I/O-bound nên không phải nút thắt ở quy mô demo). | **Rất cao (Được chọn)** — Cân bằng tốt giữa kỷ luật kiến trúc, tốc độ phát triển và ràng buộc $0/no-card. |
| **Node.js Express / Fastify** | Rất nhẹ, linh hoạt, khởi động nhanh. | Không ép buộc kiến trúc rõ ràng; với 13 module nghiệp vụ (Order, Inventory, Payment, RBAC...), đội ngũ nhỏ dễ tự phát sinh code rối (spaghetti) và mất thời gian tự dựng DI/Validation/Swagger. | **Trung bình** — Tốn công xây dựng khung chuẩn hóa so với NestJS. |
| **Java Spring Boot** | Cực kỳ ổn định, đa luồng mạnh, chuẩn doanh nghiệp lớn, hệ sinh thái bảo mật (Spring Security) và giao dịch (`@Transactional`) chín muồi. | Tiêu thụ RAM lớn (JVM thường cần >= 1-2 GB RAM), không phù hợp Render Free 512MB cho demo $0. | **Khá** — Mạnh nhưng không phù hợp ràng buộc V1.0 demo. |
| **Python FastAPI** | Rất nhanh về tốc độ viết code, hỗ trợ async tốt, tự sinh OpenAPI, tiện kết nối trực tiếp với thư viện AI/ML (Phase 12). | Không có cấu trúc module chặt chẽ như NestJS; hệ sinh thái ORM async (SQLAlchemy) và migration đòi hỏi kinh nghiệm để tránh lỗi session/transaction; khác ngôn ngữ với Next.js. | **Khá** — Hợp cho microservice AI ở Phase 12 hơn là lõi E-commerce V1.0. |
| **Python Django** | "Batteries-included" (có sẵn Admin, ORM, Auth), phát triển CRUD rất nhanh. | Khó tùy biến sâu cho Admin Portal theo RBAC 6 vai trò đặc thù và API tách biệt hoàn toàn với Next.js; kiến trúc đồng bộ truyền thống. | **Trung bình** — Kém linh hoạt cho kiến trúc headless API + Next.js. |
| **PHP Laravel** | Hệ sinh thái E-commerce phong phú, phát triển nhanh, Queue/Mail/Validation có sẵn. | Khác ngôn ngữ với Next.js; mô hình xử lý request truyền thống (trừ khi cấu hình Octane) kém hiện đại hơn trong môi trường container PaaS hiện nay. | **Khá** — Khả thi nhưng mất lợi thế đồng nhất TypeScript. |
| **Go (Gin / Fiber)** | Hiệu năng cực cao, tiêu thụ RAM rất thấp, binary gọn nhẹ. | Code verbose cho nghiệp vụ CRUD phức tạp (13 module, nhiều DTO/validation); tốc độ phát triển chậm hơn NestJS ở giai đoạn MVP; overengineering cho tải 250 Peak RPS. | **Trung bình** — Dư thừa hiệu năng nhưng chậm tốc độ ra sản phẩm. |

---

### 1.3 Phân tích Database — Trọng tâm Quan hệ Dữ liệu E-commerce

Trong Fashion E-commerce, dữ liệu mang tính **quan hệ chặt chẽ (highly relational)** và yêu cầu **toàn vẹn giao dịch ACID tuyệt đối**: một `Product` có nhiều `Variant`/`SKU`; mỗi `SKU` liên kết với `Inventory` (`On-hand Quantity`, `Reserved Quantity`); mỗi `Order` chứa nhiều `order_items` (snapshot) đồng thời gắn với `Payment`, `Shipment`, `Coupon` và `Return Request`.

| Database | Phân tích kỹ thuật cho Fashion E-commerce | Quyết định |
| :--- | :--- | :--- |
| **PostgreSQL** `[Confirmed]` | Hỗ trợ ACID toàn diện, `CHECK` constraints (`on_hand >= reserved`), Partial Unique Indexes (chống trùng webhook/review), kiểu `JSONB` linh hoạt (lưu snapshot thuộc tính Variant, audit `old_values`/`new_values`), tìm kiếm tiếng Việt không dấu với `unaccent` + `pg_trgm` (GIN index), và sẵn extension `pgvector` trên Supabase cho AI Visual Search (Phase 12). | **Được chọn (Primary DB)** |
| **MySQL 8.x** | Ổn định, phổ biến, ACID tốt (InnoDB). Tuy nhiên thiếu `Partial Index`, hỗ trợ Full-Text Search tiếng Việt kém hơn PostgreSQL `unaccent` + `pg_trgm`, không có hệ sinh thái `pgvector` bản địa mạnh như PostgreSQL. | **Không chọn** |
| **MongoDB (NoSQL)** | Lưu trữ document linh hoạt, dễ mở rộng ngang cho dữ liệu phi cấu trúc. Tuy nhiên **không phù hợp làm DB lõi** cho E-commerce có nhiều quan hệ (SKU–Inventory–Order–Payment–Coupon): thiếu Foreign Key ràng buộc toàn vẹn ở mức DB, Multi-document Transaction tốn hiệu năng hơn RDBMS và dễ sinh dữ liệu không nhất quán khi xử lý giữ kho/trừ kho đồng thời. | **Loại bỏ** |

---

### 1.4 Đánh giá công nghệ bổ trợ (V1.0 demo no-card baseline)

| STT | Công nghệ | Giải pháp chọn | Lý do sử dụng thực tế | Thời điểm áp dụng |
| :---: | :--- | :--- | :--- | :---: |
| 1 | **In-process/DB Cache** | Cache in-process ngắn hạn + HTTP cache (Next.js) `[Confirmed]` | V1.0 demo no-card, 1 instance. Cache chỉ là tối ưu (category/banner/config), không phải source of truth. Không dùng cache service ngoài. | **Ngay V1.0** |
| 2 | **Job/Queue** | **Postgres-backed queue + `enqueue()` abstraction** `[Confirmed]` | Lưu job trong PostgreSQL (`job_queue`/outbox pattern), worker/scheduler chạy trong cùng NestJS process. Hỗ trợ retry/DLQ/logical status; delayed job best-effort khi app awake. Có manual/admin trigger cho demo. | **Ngay V1.0** |
| 3 | **Object Storage** | **Cloudinary Free qua `StorageProvider`** `[Confirmed]` | Lưu ảnh Product/Review/Return/Refund proof/avatar. Signed direct upload, URL/metadata lưu DB. Không phụ thuộc object storage cần thẻ ở V1.0. | **Ngay V1.0** |
| 4 | **CDN/Edge** | **Vercel Edge + Cloudinary CDN** `[Confirmed]` | Next.js static assets trên Vercel; ảnh media qua Cloudinary CDN/transform. Đủ cho demo và tối ưu LCP cơ bản. | **Ngay V1.0** |
| 5 | **Docker** | **Docker (local/CI only)** `[Confirmed]` | Đồng nhất môi trường dev/test và đóng gói portable; V1.0 demo deploy Render Free native runtime, nhưng giữ Docker để nâng cấp. | **Ngay V1.0** |
| 6 | **CI/CD** | **GitHub Actions** `[Confirmed]` | Lint/typecheck/test/build/migration checks; có thể thêm scheduled `pg_dump` backup và uptime smoke. | **Ngay V1.0** |
| 7 | **Logging** | **Pino (Structured JSON)** `[Proposal]` | Ghi log JSON nhẹ, gắn `request_id`, che secret/token. | **Ngay V1.0** |
| 8 | **Monitoring** | **UptimeRobot + Render/Supabase metrics + Sentry (optional)** `[Confirmed/Proposal]` | UptimeRobot ping `GET /health` mỗi 5 phút + email alert. `/health` kiểm tra app + DB bằng truy vấn DB thật, nhẹ. Theo dõi email cảnh báo pause của Supabase. | **Ngay V1.0** |
| 9 | **Reverse Proxy tự quản** | **Không cần ở V1.0** `[Confirmed]` | Vercel/Render đã xử lý routing/TLS; không cần Nginx tự quản. Tuy nhiên **bắt buộc dùng rewrite của Vercel** (`/api/*` → Render) để FE và API cùng origin (xem 2.3 và 3.1 mục 3, 17). Chỉ cân nhắc Nginx khi self-host/VPS. | **Khi self-host** |
| 10 | **Search Engine riêng** | **Chưa dùng ở V1.0** `[Confirmed]` | PostgreSQL FTS + `unaccent` + `pg_trgm` đủ cho 300-1.000 products. | **Khi scale** |

> **Ghi chú nâng cấp (không bắt buộc V1.0 demo):** shared cache / managed queue, object storage khác, paid non-sleep worker là hướng nâng cấp sau khi có ngân sách/hạ tầng production.

---

### 1.5 So sánh 3 Tech Stack Hoàn chỉnh & Lý do Chọn Stack 1

| Tiêu chí đánh giá | Stack 1: **TypeScript Fullstack** `[Confirmed]`<br>*(Next.js + NestJS + PostgreSQL + Cloudinary + Brevo, no-card)* | Stack 2: **Java Enterprise**<br>*(Next.js + Spring Boot + PostgreSQL + external services)* | Stack 3: **Python Modern**<br>*(Next.js + FastAPI + PostgreSQL + external services)* |
| :--- | :--- | :--- | :--- |
| **1. Hiệu năng** | **Tốt** — Non-blocking I/O xử lý tốt 250+ Peak RPS cho tác vụ web/API E-commerce; đủ dư cho 50.000 tài khoản. | **Rất tốt** — Đa luồng JVM cực mạnh cho tải cao, nhưng cold start chậm và tốn RAM nền. | **Tốt** — ASGI async nhanh cho I/O-bound, nhưng chịu giới hạn GIL nếu có tác vụ CPU-bound trong cùng process. |
| **2. Độ ổn định** | **Cao** — Hệ sinh thái Next.js/NestJS/PG đã rất chín muồi trong production. | **Rất cao** — Tiêu chuẩn vàng cho hệ thống tài chính/doanh nghiệp lớn. | **Khá – Cao** — Nhanh nhưng cần đội ngũ có kinh nghiệm xử lý async SQLAlchemy và cấu trúc dự án lớn. |
| **3. Khả năng mở rộng** | **Cao** — Dễ scale ngang stateless container, Modular Monolith sẵn sàng tách module khi cần. | **Rất cao** — Thiết kế sẵn cho hệ thống quy mô hàng triệu người dùng. | **Cao** — Dễ mở rộng đặc biệt cho các dịch vụ AI/ML (Phase 12). |
| **4. Khả năng bảo trì** | **Rất cao** — 1 ngôn ngữ TypeScript xuyên suốt FE/BE; chia sẻ types/enums/validation rules; NestJS ép cấu trúc module rõ ràng. | **Cao** — Strongly typed, dễ bảo trì khi có đội ngũ Java chuyên biệt; nhưng tốn công duy trì 2 ngôn ngữ (TS + Java). | **Trung bình – Cao** — FastAPI quá tự do về cấu trúc thư mục, dễ rối khi phình lên 13 module nếu không kỷ luật. |
| **5. Chi phí vận hành** | **Thấp nhất / $0 cho V1.0 demo** — Vercel Hobby + Render Free + Supabase Free + Cloudinary Free + Brevo free tier + UptimeRobot. | **Cao hơn** — JVM khó chạy ổn trên free tier. | **Thấp** — nhưng tách ngôn ngữ và khó đồng nhất domain/DTO. |
| **6. Độ khó triển khai** | **Thấp** — Toolchain thống nhất (Node/pnpm), deploy tự động dễ dàng trên Vercel & Render. | **Trung bình – Cao** — Cấu hình Maven/Gradle, JVM tuning, container image lớn hơn. | **Thấp – Trung bình** — Cần quản lý tách biệt Python venv/uv + Node toolchain. |
| **7. Tuyển dụng nhân lực (VN)** | **Rất dễ** — Thị trường TypeScript (React/Next.js + Node/NestJS) dồi dào nhất tại Việt Nam. | **Dễ** — Nhiều kỹ sư Java, nhưng chi phí lương senior thường cao hơn và ít người làm fullstack cả Next.js. | **Trung bình** — Nhiều dev Python làm AI/Data, ít dev Python chuyên sâu kiến trúc E-commerce transaction. |
| **8. Phù hợp đội ngũ dự án** | **Tối ưu nhất (10/10)** — Đội ngũ nhỏ/cá nhân làm nhanh, ít chuyển đổi ngữ cảnh (context switching). | **Trung bình (7/10)** — Quá nặng cho giai đoạn khởi đầu SME. | **Khá (8/10)** — Nên giữ Python cho dịch vụ AI tách rời ở Phase 12. |

**Kết luận `[Confirmed]` (ADR-0003):** Chọn **Stack 1 (Next.js + NestJS + PostgreSQL/Supabase + Cloudinary + Brevo)** cho V1.0 demo no-card. Không dùng external cache/managed queue hay dịch vụ cần thẻ trong V1.0. Phase 12 (AI) là phase sau và có thể dùng worker/service riêng khi cần.

---

## Chương 2: Kiến trúc Hệ thống (System Architecture — Giai đoạn 5)

### 2.1 So sánh 3 Kiến trúc Backend

| Tiêu chí | 1. Monolithic MVC truyền thống | 2. **Modular Monolith** `[Confirmed]` | 3. Microservices |
| :--- | :--- | :--- | :--- |
| **Cấu trúc mã nguồn** | Gom chung theo tầng kỹ thuật (`controllers/`, `services/`, `models/`), các nghiệp vụ gọi lẫn nhau tự do. | Chia theo **13 module nghiệp vụ độc lập** trong 1 deployable unit; giao tiếp chỉ qua Public Service hoặc Domain Event. | Tách thành nhiều service độc lập, mỗi service có codebase, DB và quy trình deploy riêng. |
| **Quản lý Transaction (ACID)** | Dễ (1 DB transaction). | **Dễ & An toàn tuyệt đối** — Checkout có thể chạy 1 PostgreSQL Transaction bọc Order + Reserve Stock + Coupon. | **Rất phức tạp** — Phải dùng Saga Pattern / Outbox Pattern / Eventual Consistency, dễ lỗi bán âm nếu thiết kế yếu. |
| **Độ phức tạp vận hành** | Thấp. | **Thấp** — 1 container Docker, 1 pipeline CI/CD, 1 DB PostgreSQL. | **Rất cao** — Cần API Gateway, Service Discovery, Distributed Tracing, Message Broker. |
| **Chi phí hạ tầng** | Thấp. | **Thấp ($30–$100/tháng)** — Phù hợp ngân sách SME. | **Rất cao** — Nhiều instance chạy song song, vượt xa ngân sách. |
| **Khả năng tách về sau** | Rất khó (spaghetti code). | **Tốt** — Ranh giới module sạch cho phép tách riêng module tải cao (vd: Notification, AI Phase 12) khi cần. | Đã tách sẵn. |
| **Quyết định** | Loại — Dễ vỡ cấu trúc khi có 13 module. | **Được chọn (ADR-0003)** — Tối ưu nhất cho 13 module & quy mô 50k TK. | Loại — Overengineering nghiêm trọng. |

---

### 2.2 Tổ chức 13 Module Nghiệp vụ NestJS & Quy tắc Ranh giới

#### A. Nguyên tắc Ranh giới Module (Module Boundary Rules) `[Confirmed]`
1. **Quyền sở hữu dữ liệu (Table Ownership):** Mỗi module sở hữu độc quyền tập bảng DB của mình. Module A **tuyệt đối không** import Repository/Entity để `INSERT/UPDATE/DELETE` trực tiếp bảng thuộc Module B.
2. **Giao tiếp đồng bộ (Synchronous Call):** Khi cần đọc/ghi dữ liệu liên module trong cùng Transaction (ví dụ: `OrderModule` gọi `InventoryModule.reserveStock(tx, items)`), bắt buộc gọi qua **Public Service Interface** đã export và truyền `TransactionClient` (`tx`) để đảm bảo tính nguyên tử ACID.
3. **Giao tiếp bất đồng bộ (Domain Events):** Các tác vụ hậu xử lý không nằm trong critical path (gửi Email xác nhận đơn, tạo In-app Notification, analytics/log side effects) phát qua internal event/domain service rồi ghi job bằng `enqueue()` vào Postgres-backed queue. Worker trong cùng NestJS process claim và xử lý sau commit.
4. **Ngoại lệ có kiểm soát cho Báo cáo (`Admin/Analytics`):** Được phép chạy các câu truy vấn `SELECT` chỉ đọc (Read-only SQL views/queries) tổng hợp từ nhiều bảng để phục vụ Dashboard doanh thu/tồn kho, nhưng tuyệt đối không ghi dữ liệu nghiệp vụ.

#### B. Phân bổ 13 Module Nghiệp vụ
| STT | Module NestJS | Trách nhiệm chính | Bảng DB sở hữu chính | Giao tiếp liên Module |
| :---: | :--- | :--- | :--- | :--- |
| 1 | `AuthModule` | Đăng ký, Đăng nhập (Email/Google OAuth2), JWT Access + Refresh Token Rotation, RBAC & Permission Guards, Quên/Đổi mật khẩu. | `refresh_tokens`, `email_verifications`, `password_resets`, `roles`, `permissions`, `role_permissions`, `user_roles` | Gọi `UserModule`, phát sự kiện gửi mail tới `NotificationModule`. |
| 2 | `UserModule` | Quản lý hồ sơ Customer/Nhân viên, sổ địa chỉ giao hàng (khớp mã địa giới GHN), Wishlist. | `users`, `user_addresses`, `wishlists`, `wishlist_items` | Được gọi bởi `AuthModule`, `OrderModule`, `AdminModule`. |
| 3 | `CategoryModule` | Quản lý cây Category cha–con đa cấp, slug, thứ tự hiển thị, ảnh Category. | `categories` | Được gọi bởi `ProductModule` và `PromotionModule`. |
| 4 | `ProductModule` | Quản lý Product, Brand, Attribute/AttributeValue, Variant/SKU, Media, Search & Filter (PG FTS + `pg_trgm`). | `products`, `brands`, `product_categories`, `attributes`, `attribute_values`, `product_variants`, `variant_attribute_values`, `product_images` | Gọi `CategoryModule`, đọc `Available Quantity` từ `InventoryModule` (hoặc cache). |
| 5 | `InventoryModule` | Quản lý Warehouse (mặc định 1 kho, schema đa kho), `On-hand`/`Reserved`/`Available`, Atomic Reserve 15 phút, Nhập/Xuất/Kiểm kê (Optimistic Lock `version`), sổ cái kho. | `warehouses`, `inventory`, `inventory_transactions`, `stock_reservations` | Export `reserveStock`, `commitReservation`, `releaseReservation`, `restockReturn` cho `OrderModule`/`PaymentModule`. |
| 6 | `CartModule` | Quản lý Cart (Customer & `anonymous_session_id`), kiểm tra tồn kho thực tế, cảnh báo đổi giá, gộp Cart khi đăng nhập. | `carts`, `cart_items` | Đọc giá từ `ProductModule`, đọc tồn kho từ `InventoryModule`. |
| 7 | `OrderModule` | Điều phối Checkout (Zero-Trust pricing, Snapshot bất biến), quản lý 4 trục trạng thái (`order_status`, `payment_status`, `shipment_status`, `return_status`), Hủy đơn, Return Request (7 ngày). | `orders`, `order_items`, `order_status_history`, `return_requests`, `return_request_items` | Điều phối `Cart`, `Product`, `Inventory`, `Promotion`, `Payment`, `Shipping`. |
| 8 | `PaymentModule` | Thanh toán COD & ZaloPay Sandbox qua `PaymentGatewayAdapter`, xử lý Webhook HMAC Idempotent, Active Query Job, quản lý Refund. | `payments`, `payment_transactions`, `refunds` | Cập nhật `payment_status` & thông báo kết quả tới `OrderModule`. |
| 9 | `ShippingModule` | Đồng bộ địa giới & tính phí GHN Sandbox qua `ShippingCarrierAdapter`, tạo/hủy vận đơn, Webhook tracking giao hàng. | `shipments`, `shipment_tracking` | Cập nhật `shipment_status` & `delivered_at` tới `OrderModule`. |
| 10 | `PromotionModule` | Quản lý Coupon (%, tiền cố định, freeship), kiểm tra điều kiện áp dụng, Atomic increment lượt dùng chống race condition. | `coupons`, `coupon_usages` | Export `validateCoupon`, `applyCouponAtomic`, `releaseCouponUsage` cho `CartModule`/`OrderModule`. |
| 11 | `ReviewModule` | Đánh giá 1–5 sao, ảnh đánh giá, kiểm tra quyền `Verified Buyer` (1 lần/SKU/Order), kiểm duyệt, cập nhật điểm trung bình Product. | `reviews`, `review_images` | Kiểm tra Order `DELIVERED` từ `OrderModule`; cập nhật rating cache ở `ProductModule`. |
| 12 | `NotificationModule` | Worker in-process xử lý job từ Postgres queue để gửi Email (Brevo) và lưu In-app Notification, quản lý cài đặt thông báo của Customer. | `notifications`, `notification_preferences` | Lắng nghe Domain Events từ `Auth`, `Order`, `Payment`, `Shipping`, `Promotion`. |
| 13 | `AdminAnalyticsModule` | CMS (Banner, trang tĩnh), Dashboard KPI doanh thu/bán chạy/tồn kho, xuất CSV/Excel, ghi & truy vấn Audit Logs. | `banners`, `static_pages`, `audit_logs` | Đọc tổng hợp (Read-only) qua các module; cung cấp `AuditLogInterceptor` toàn cục. |

#### C. Thiết kế Adapter Pattern cho Tích hợp Ngoài `[Confirmed]` (GBR-12)
Mọi tích hợp cổng thanh toán và đơn vị vận chuyển đều bị cách ly sau Interface chuẩn để dễ dàng thay thế hoặc mở rộng (ZaloPay → VNPay/MoMo; GHN → GHTK/Viettel Post) mà **không sửa 1 dòng code nào trong `OrderModule`**:

- **`PaymentGatewayAdapter` (Interface):**
  - `createPaymentIntent(orderSnapshot): Promise<{ paymentUrl, providerOrderId, expiresAt }>`
  - `verifyWebhookSignature(headers, rawBody): boolean`
  - `parseWebhookPayload(payload): NormalizedPaymentEvent`
  - `queryTransactionStatus(providerOrderId): Promise<NormalizedPaymentEvent>` *(phục vụ Active Query Job)*
  - `requestRefund(providerTxId, amount, reason): Promise<RefundResult>`
  - *Implementation V1.0:* `ZaloPaySandboxAdapter`, `CodPaymentAdapter`.
- **`ShippingCarrierAdapter` (Interface):**
  - `calculateFee(fromDistrict, toDistrict, toWard, weightGram, codAmount): Promise<{ feeVnd, estimatedDeliveryAt }>`
  - `createShipmentOrder(orderSnapshot, warehouseAddress): Promise<{ trackingCode, labelUrl, rawResponse }>`
  - `cancelShipmentOrder(trackingCode): Promise<boolean>`
  - `verifyWebhookSignature(headers, rawBody): boolean`
  - `parseWebhookEvent(payload): NormalizedShipmentEvent`
  - *Implementation V1.0:* `GhnSandboxAdapter`.

---

### 2.3 Sơ đồ Kiến trúc Tổng thể (System Architecture Diagram)

```mermaid
flowchart TD
    subgraph Clients["Người dùng & Quản trị viên"]
        CUST["Customer (Web Desktop / Mobile Browser)"]
        STAFF["Admin & Nhân viên (SUPER_ADMIN, ADMIN, ORDER, WAREHOUSE, CS)"]
    end

    subgraph EdgeFE["Tầng Frontend & Edge (Vercel)"]
        NEXT["Next.js App Router (Storefront SSR/ISR + Admin Portal)"]
    end

    subgraph CoreBE["Tầng Backend Modular Monolith (Render Free - 1 Web Service)"]
        API["NestJS API Gateway Layer (Guards, RBAC, Validation, Rate Limit, Helmet)"]
        subgraph BizModules["13 Business Modules"]
            M_AUTH["Auth & User"]
            M_CAT["Product & Category"]
            M_CART["Cart & Promotion"]
            M_ORD["Order & Return"]
            M_INV["Inventory"]
            M_PAY["Payment & Shipping"]
            M_REV["Review & Admin/Analytics"]
            M_NOTI["Notification + Job Worker/Scheduler (same process)"]
        end
        ADAPT["Adapters Layer (PaymentGateway/Shipping/Storage/Email/Queue)"]
    end

    subgraph DataInfra["Tầng Lưu trữ & Hạ tầng Dữ liệu"]
        PG[("Supabase PostgreSQL Free (pooler, pg_trgm, unaccent, pgvector-ready)")]
        CLOUD[("Cloudinary Free (images/media via StorageProvider)")]
    end

    subgraph External["Dịch vụ Bên ngoài (External Services)"]
        ZALOPAY["ZaloPay Sandbox API & Webhook"]
        GHN["GHN Sandbox API & Webhook"]
        GOOGLE["Google OAuth2"]
        BREVO["Brevo Email"]
        UPTIME["UptimeRobot (/health ping 5 min)"]
        SENTRY["Sentry (optional)"]
    end

    CUST -->|"HTTPS"| NEXT
    STAFF -->|"HTTPS"| NEXT
    NEXT -->|"REST /api/v1/*"| API
    API --> BizModules
    M_PAY --> ADAPT

    BizModules -->|"Prisma SQL / transactions"| PG
    BizModules -->|"enqueue() job rows / idempotency / locks"| PG
    M_CAT -->|"signed upload / metadata"| CLOUD
    M_REV -->|"signed upload / metadata"| CLOUD

    ADAPT -->|"Create/query payment"| ZALOPAY
    ZALOPAY -.->|"Webhook (may miss on sleep)"| API
    ADAPT -->|"Calc/create/cancel/sync shipment"| GHN
    GHN -.->|"Webhook (may miss on sleep)"| API
    M_AUTH -->|"OAuth verify"| GOOGLE
    M_NOTI -->|"Send email"| BREVO
    UPTIME -->|"GET /health (real lightweight DB query)"| API
    API -.->|"Exceptions"| SENTRY
```

**Giải thích từng tầng thành phần:**
1. **Tầng Frontend (Vercel Hobby — Next.js):** Storefront (SSR/ISR cơ bản) và Admin Portal. Vercel Hobby không cần thẻ cho demo.
2. **Tầng Backend (Render Free — NestJS Modular Monolith, 1 web service):** Điểm vào `/api/v1/*` xử lý CORS/Helmet/validation/auth/RBAC/rate limit (DB/in-process) và business modules. Worker/scheduler chạy cùng process, poll/claim job từ PostgreSQL.
   - **Kết nối FE ↔ API (same-origin):** trình duyệt chỉ gọi `/api/*` trên domain Vercel; Vercel rewrite chuyển tiếp sang Render. Nhờ vậy cookie `SameSite=Lax` (refresh token, `anonymous_session_id`) được gửi bình thường, không bị chặn như cookie chéo site. NestJS phải bật `trust proxy` để đọc IP thật từ header chuyển tiếp, nếu không rate limit sẽ gom mọi khách vào một bộ đếm.
3. **Tầng Dữ liệu (Supabase Free PostgreSQL):** Nguồn chân lý duy nhất cho business data, idempotency keys, webhook logs, job queue. Dùng pooler cho app runtime.
4. **Tầng Media (Cloudinary Free):** Ảnh sản phẩm/review/return/avatar/proof qua `StorageProvider`, signed direct upload.
5. **Tầng External Services:** ZaloPay Sandbox, GHN Sandbox, Google OAuth2, Brevo. UptimeRobot ping `/health` mỗi 5 phút (thực hiện truy vấn DB thật, nhẹ) và gửi alert email khi down; cần cũng theo dõi email cảnh báo pause/inactivity của Supabase. Webhook có thể miss do Render Free sleep/cold start -> có reconcile/admin/manual fallback.

---

### 2.4 Thiết kế Chi tiết 8 Luồng Chính & Phân tích Transaction / Data Consistency

#### Luồng 1: Đăng nhập & Refresh Token Rotation (Chống đánh cắp phiên)
```mermaid
sequenceDiagram
    actor C as Customer / Staff
    participant FE as Next.js Frontend
    participant API as NestJS AuthModule
    participant DB as Supabase PostgreSQL

    C->>FE: Nhập Email & Password (hoặc Google OAuth2)
    FE->>API: POST /api/v1/auth/login
    API->>DB: Kiểm tra rate limit/lockout (DB/in-process counter theo IP+email, window 15m)
    API->>DB: Truy vấn User + Roles + Permissions
    API->>API: Verify Password (bcrypt)
    alt Sai mật khẩu
        API->>DB: Tăng bộ đếm lỗi / lockout tạm (best-effort, TTL logic)
        API-->>FE: 401 Unauthorized (Invalid credentials)
    else Hợp lệ
        API->>API: Sinh JWT Access Token (15m) & Refresh Token mới (family_id)
        API->>DB: INSERT refresh_tokens (hash_token, family_id, expires_at)
        API-->>FE: 200 OK (accessToken + Set-Cookie HttpOnly RefreshToken)
    end

    Note over FE,DB: Khi Access Token hết hạn (sau 15 phút)
    FE->>API: POST /api/v1/auth/refresh (gửi HttpOnly Cookie)
    API->>DB: BEGIN TX — Tìm refresh_token theo hash
    alt Token đã bị revoked (Reuse Detection!)
        API->>DB: UPDATE refresh_tokens SET revoked_at=NOW() WHERE family_id=:fid
        API->>DB: COMMIT TX
        API-->>FE: 401 Unauthorized (Phiên bị xâm phạm - Bắt đăng nhập lại)
    else Token hợp lệ & chưa dùng
        API->>DB: Đánh dấu token cũ replaced_by_id & INSERT token mới cùng family_id
        API->>DB: COMMIT TX
        API-->>FE: 200 OK (accessToken mới + Cookie RefreshToken mới)
    end
```
- **Transaction & Consistency:** Bước xoay vòng Refresh Token chạy trong 1 DB Transaction ngắn. Nếu kẻ tấn công dùng lại Refresh Token đã xoay vòng (Reuse Detection), toàn bộ chuỗi phiên (`family_id`) bị thu hồi ngay lập tức. V1.0 demo dùng rate limit/lockout DB/in-process (không shared external cache bắt buộc).

---

#### Luồng 2: Tìm kiếm & Lọc Sản phẩm (PG `unaccent` + `pg_trgm`)
```mermaid
sequenceDiagram
    actor C as Customer / Guest
    participant FE as Next.js Storefront
    participant API as NestJS ProductModule
    participant DB as Supabase PostgreSQL

    C->>FE: Nhập từ khóa "ao thun trang" + Lọc (Size M, 200k-500k)
    FE->>API: GET /api/v1/products?q=ao+thun+trang&size=M&minPrice=200000&maxPrice=500000&page=1
    API->>API: Chuẩn hóa query params (keyword/filter/sort/page)
    API->>DB: SELECT products + min_price + rating (unaccent + pg_trgm GIN + B-Tree filter + pagination)
    DB-->>API: Trả kết quả + metadata phân trang
    API-->>FE: 200 OK
```
- **Consistency Strategy:** V1.0 demo không dùng external cache bắt buộc. Có thể dùng in-process cache ngắn hạn cho category/config nếu cần, nhưng dữ liệu catalog/search đọc từ DB là nguồn chân lý. Số lượng `Available Quantity` khi chọn SKU/thêm cart/checkout luôn đọc trực tiếp từ DB (không cache stale).

---

#### Luồng 3: Thêm sản phẩm vào Giỏ hàng (`Cart`) & Merge Cart Ẩn danh
```mermaid
sequenceDiagram
    actor G as Guest / Customer
    participant FE as Next.js Storefront
    participant API as NestJS CartModule
    participant INV as InventoryModule
    participant DB as Supabase PostgreSQL

    Note over G,DB: 1. Guest thêm SKU vào Cart ẩn danh
    G->>FE: Chọn Màu Đen - Size L (SL: 2) -> Thêm vào giỏ
    FE->>API: POST /api/v1/cart/items (Cookie anonymous_session_id, variantId, qty=2)
    API->>INV: Kiểm tra Available Quantity thực tế của SKU
    alt Available < qty
        API-->>FE: 409 Conflict (OUT_OF_STOCK + maxAvailable)
    else Đủ hàng
        API->>DB: UPSERT cart_items (cart_id, variant_id, qty) — Chưa trừ/giữ kho
        API-->>FE: 200 OK (Trạng thái giỏ + giá hiện tại từ DB)
    end

    Note over G,DB: 2. Guest nhấn Checkout -> Bắt buộc Đăng nhập -> Merge Cart
    G->>FE: Đăng nhập thành công (Email / Google OAuth2)
    FE->>API: POST /api/v1/cart/merge (JWT + anonymous_session_id)
    API->>DB: BEGIN TX
    API->>DB: Lấy cart_items của Guest & cart_items của Customer
    API->>INV: Kiểm tra Available Quantity cho từng SKU sau khi cộng dồn số lượng
    API->>DB: Gộp số lượng (chặn trần theo Available Quantity), gắn cảnh báo nếu bị giảm SL, xóa Guest Cart
    API->>DB: COMMIT TX
    API-->>FE: 200 OK (Merged Cart + danh sách cảnh báo nếu có)
```
- **Transaction & Consistency:** Thêm vào `Cart` **không** giữ tồn kho (`Reserved Quantity` không đổi) để tránh khách vãng lai khóa kho vô ích. Thao tác `Merge Cart` chạy trong 1 DB Transaction nhằm tránh mất item hoặc nhân đôi item khi người dùng bấm login nhiều lần.

---

#### Luồng 4: Đặt hàng (`Checkout`) — Zero-Trust Pricing, Atomic Reserve 15p & Snapshot
```mermaid
sequenceDiagram
    actor C as Customer (Đã Login)
    participant FE as Next.js Checkout
    participant ORD as NestJS OrderModule
    participant PRO as Product/Promotion/Shipping
    participant INV as InventoryModule
    participant PAY as PaymentModule
    participant DB as Supabase PostgreSQL
    participant JOB as Postgres Job Queue (same process)

    C->>FE: Xác nhận đặt hàng (addressId, paymentMethod, couponCode, idempotencyKey)
    FE->>ORD: POST /api/v1/orders (Header: Idempotency-Key)
    ORD->>DB: Kiểm tra Idempotency-Key (nếu đã tồn tại -> trả lại Order cũ)

    ORD->>DB: BEGIN TRANSACTION (READ COMMITTED)
    ORD->>PRO: 1. Re-validate giá bán & trạng thái Active của từng SKU từ DB (Zero-Trust)
    ORD->>PRO: 2. Tính phí ship (GHN sandbox mode-aware; fallback fee + fee_source nếu cần)
    opt Có áp dụng Coupon
        ORD->>PRO: 3. Atomic UPDATE coupons SET used_count = used_count + 1 WHERE code=:c AND used_count < max_uses
        ORD->>DB: INSERT coupon_usages (UNIQUE/check giới hạn per Customer)
    end

    loop Cho từng SKU trong đơn (sắp xếp theo variant_id tăng dần tránh deadlock)
        ORD->>INV: 4. Atomic Conditional Update (WHERE on_hand - reserved >= qty, version + 1)
        alt affected_rows == 0
            INV-->>ORD: Throw InsufficientStockError
            ORD->>DB: ROLLBACK TRANSACTION
            ORD-->>FE: 409 Conflict (INSUFFICIENT_STOCK — Kèm SKU thiếu hàng)
        else affected_rows == 1
            INV->>DB: INSERT stock_reservations (order_id, variant_id, qty, expires_at = NOW() + 15m, status='ACTIVE')
        end
    end

    ORD->>DB: 5. INSERT orders (4 trục status: order=PENDING, payment=UNPAID/PENDING, shipment=NOT_CREATED, return=NONE)
    ORD->>DB: 6. INSERT order_items (Snapshot tên, SKU, màu/size, ảnh, đơn giá, giá gốc)
    ORD->>DB: 7. INSERT payments & Xóa cart_items đã đặt
    ORD->>DB: COMMIT TRANSACTION

    alt Thanh toán ZaloPay
        ORD->>PAY: Gọi ZaloPaySandboxAdapter.createPaymentIntent() (Ngoài DB TX!)
        PAY-->>ORD: paymentUrl + app_trans_id
        ORD->>JOB: enqueue() delayed reconcile/release check (best-effort khi app awake)
    else Thanh toán COD
        ORD->>JOB: enqueue() gửi email xác nhận đơn (ngay) + in-app notification
    end
    ORD-->>FE: 201 Created (orderCode, 4 statuses, paymentUrl nếu ZaloPay)
```
- **Transaction Boundary & Data Consistency (Cực kỳ quan trọng):**
  - Toàn bộ các bước 1 → 7 (Kiểm tra giá, giữ Coupon, giữ tồn kho, tạo Order snapshot, tạo Payment record, xóa Cart) nằm gọn trong **1 PostgreSQL ACID Transaction**. Bất kỳ lỗi nào (hết hàng ở SKU thứ 3, hết lượt Coupon) đều tự động `ROLLBACK` sạch sẽ.
  - **Chống Deadlock:** Danh sách SKU luôn được sắp xếp tăng dần theo `variant_id` trước khi chạy `UPDATE inventory` để loại bỏ tình trạng 2 đơn hàng khóa chéo hàng lẫn nhau.
  - **Chống Bán âm 0%:** Nhờ Atomic Conditional Update `WHERE (on_hand - reserved) >= :qty` (PostgreSQL tự đặt row-level lock tức thời trong lúc UPDATE) kết hợp DB `CHECK (on_hand >= 0 AND reserved >= 0 AND on_hand >= reserved)`.
  - **Không gọi External API trong DB Transaction:** Lệnh gọi mạng sang ZaloPay Sandbox (`createPaymentIntent`) thực hiện **sau khi** `COMMIT` để không giữ kết nối DB bị treo khi mạng cổng thanh toán chậm.
  - **V1.0 demo Render Free:** delayed job là best-effort khi app awake; trước khi cho phép mua lại/lấy availability phải chạy **lazy sweep** reservation hết hạn, và admin có nút reconcile/manual trigger.

---

#### Luồng 5: Thanh toán ZaloPay Sandbox + Webhook HMAC Idempotency + Reconcile (Render Free)
```mermaid
sequenceDiagram
    actor C as Customer
    participant ZP as ZaloPay Sandbox
    participant API as NestJS PaymentModule
    participant ORD as OrderModule
    participant INV as InventoryModule
    participant DB as Supabase PostgreSQL
    participant JOB as Postgres Job Queue (same process)

    C->>ZP: Hoàn tất thanh toán trên trang ZaloPay
    ZP-->>C: Redirect về /payment/result (chỉ để hiển thị, KHÔNG tin tưởng cập nhật DB)

    ZP-->>API: POST /api/v1/webhooks/zalopay (data + mac) [có thể miss nếu Render Free ngủ]
    API->>API: 1. Xác thực chữ ký MAC (HMAC)
    alt Sai chữ ký MAC
        API-->>ZP: 401/403 & ghi log/audit
    else Hợp lệ
        API->>DB: BEGIN TRANSACTION
        API->>DB: 2. Lưu webhook/idempotency (UNIQUE provider_transaction_id / event key)
        alt Giao dịch đã xử lý trước đó (Duplicate Webhook)
            API->>DB: ROLLBACK
            API-->>ZP: 200 OK (Idempotent)
        else Giao dịch mới
            API->>DB: 3. Kiểm tra khớp số tiền paid_amount == order.grand_total
            API->>DB: 4. UPDATE payments SET status='PAID', paid_at=NOW()
            API->>ORD: 5. UPDATE orders SET payment_status='PAID', order_status='CONFIRMED' (nếu chưa bị cancel)
            API->>INV: 6. Chuyển stock_reservations sang 'COMMITTED' (vẫn giữ Reserved cho đến khi PICKED_UP)
            API->>DB: COMMIT TRANSACTION
            API->>JOB: enqueue() email thanh toán thành công & in-app notification
            API-->>ZP: 200 OK
        end
    end

    Note over API,ZP: Fallback V1.0 demo (Render Free): wake app bằng UptimeRobot /health (real DB query), sau đó dùng Admin "Reconcile payment" hoặc manual trigger job
    API->>ZP: Query Transaction Status (app_trans_id)
    alt ZaloPay báo đã thanh toán thành công
        API->>DB: Chạy cùng logic idempotent (Bước 2-6) như Webhook
    end
```
- **Transaction & Consistency:** Không bao giờ cập nhật trạng thái `PAID` dựa trên URL redirect của trình duyệt. Mọi cập nhật tài chính chỉ chấp nhận từ Webhook có xác thực HMAC hoặc kết quả Active Query server-to-server, bảo vệ chống trùng lặp bằng unique/idempotency key.
- **Render Free reality:** webhook có thể miss khi app sleep/cold start (tradeoff đã chấp nhận). Vì vậy bắt buộc có `/health` real DB query + UptimeRobot ping 5 phút + nút reconcile/admin/manual fallback.

---

#### Luồng 6: Cập nhật & Giải phóng Tồn kho (Hết hạn 15 phút & Kiểm kê Optimistic Lock)
```mermaid
sequenceDiagram
    participant JOB as In-process Scheduler/Manual Trigger
    actor WM as Warehouse Manager
    participant INV as NestJS InventoryModule
    participant ORD as OrderModule
    participant PRO as PromotionModule
    participant DB as Supabase PostgreSQL

    Note over JOB,DB: Luồng 6A: Lazy sweep + scheduled best-effort release reservation hết hạn
    JOB->>INV: Trigger sweep (scheduler khi app awake / admin manual / lazy trigger)
    INV->>DB: Quét stock_reservations WHERE status='ACTIVE' AND expires_at < NOW()
    loop Cho từng Order hết hạn thanh toán
        INV->>DB: BEGIN TRANSACTION
        INV->>DB: UPDATE stock_reservations SET status='EXPIRED' WHERE order_id=:oid AND status='ACTIVE' RETURNING variant_id, qty
        alt Có bản ghi chuyển sang EXPIRED
            INV->>DB: UPDATE inventory SET reserved = reserved - :qty, version = version + 1 WHERE variant_id=:vid AND warehouse_id=:wid
            INV->>ORD: UPDATE orders SET order_status='CANCELLED', payment_status='EXPIRED' WHERE id=:oid AND payment_status='PENDING'
            INV->>PRO: Hoàn lại lượt dùng Coupon (nếu đơn có dùng Coupon)
            INV->>DB: COMMIT TRANSACTION
        else Đã thanh toán/reconciled ngay sát giờ (0 rows)
            INV->>DB: ROLLBACK (Bỏ qua an toàn)
        end
    end

    Note over WM,DB: Luồng 6B: Kiểm kê / Điều chỉnh kho dùng Optimistic Locking (version)
    WM->>INV: POST /api/v1/admin/inventory/adjust (variantId, deltaQty, expectedVersion, reason)
    INV->>DB: BEGIN TRANSACTION
    INV->>DB: UPDATE inventory SET on_hand = on_hand + delta, version + 1 WHERE version = expected AND on_hand + delta >= reserved
    alt affected_rows == 0
        INV->>DB: ROLLBACK
        INV-->>WM: 409 Conflict (VERSION_MISMATCH hoặc vi phạm On-hand < Reserved — Yêu cầu tải lại số liệu mới)
    else affected_rows == 1
        INV->>DB: INSERT inventory_transactions (Sổ cái nhập/xuất/điều chỉnh) & audit_logs
        INV->>DB: COMMIT TRANSACTION
        INV-->>WM: 200 OK (Tồn kho mới + version mới)
    end
```
- **Transaction & Consistency:** Điều kiện `WHERE status='ACTIVE'` khi hết hạn giúp tránh race condition nếu Webhook thanh toán đến đúng giây hết hạn. Với thao tác kiểm kê, Optimistic Locking (`version`) ngăn ghi đè chồng và cấm giảm `On-hand Quantity` xuống thấp hơn `Reserved Quantity`.
- **Render Free reality:** không có cron nội bộ đáng tin cậy 24/7 khi app sleep. Vì vậy V1.0 dùng **lazy sweep** trước checkout/availability + scheduled best-effort khi app awake + nút admin manual trigger/reconcile.

---

#### Luồng 7: Xử lý Giao hàng GHN Sandbox & Webhook Cập nhật Trạng thái
```mermaid
sequenceDiagram
    actor OS as Order Staff
    participant SHP as NestJS ShippingModule
    participant GHN as GHN Sandbox API
    participant INV as InventoryModule
    participant ORD as OrderModule
    participant DB as Supabase PostgreSQL
    participant JOB as Postgres Job Queue (same process)

    Note over OS,DB: 1. Tạo vận đơn & Bàn giao vận chuyển
    OS->>SHP: POST /api/v1/admin/orders/:id/shipments (Tạo vận đơn GHN)
    SHP->>DB: Kiểm tra Order hợp lệ (đủ điều kiện tạo vận đơn)
    SHP->>GHN: GhnSandboxAdapter.createShipmentOrder(orderSnapshot)
    GHN-->>SHP: tracking_code + expected_delivery_time
    SHP->>DB: BEGIN TX — INSERT shipments (status='CREATED') & UPDATE orders (shipment_status='READY_TO_PICK'/'CREATED mapping) — COMMIT TX

    Note over GHN,DB: 2. GHN gửi Webhook tiến trình giao hàng (có thể miss trên Render Free)
    GHN-->>SHP: POST /api/v1/webhooks/ghn (OrderCode, Status, Time, Signature)
    SHP->>SHP: Xác thực Signature/Token webhook GHN
    SHP->>DB: BEGIN TRANSACTION
    SHP->>DB: INSERT shipment_tracking (Idempotent theo event hash/timestamp)
    alt Status == PICKED_UP (Đã lấy hàng rời kho)
        SHP->>INV: Xuất kho thực tế: on_hand = on_hand - qty, reserved = reserved - qty + ghi inventory_transactions ('SALE_OUT')
        SHP->>ORD: UPDATE orders.shipment_status='PICKED_UP', order_status='PACKING' (không dùng SHIPPED trong order_status)
    else Status == DELIVERED (Giao thành công)
        SHP->>ORD: UPDATE orders SET shipment_status='DELIVERED', order_status='DELIVERED', delivered_at=NOW()
        opt Nếu là đơn COD
            SHP->>ORD: UPDATE payments/orders payment_status='PAID' theo rule COD
        end
    else Status == DELIVERY_FAILED/RETURNED (hoàn/failed)
        SHP->>ORD: UPDATE shipment/order status theo mapping + log timeline
        Note right of INV: Nếu hoàn kho thực tế: kho xác nhận nhập lại -> RETURN_IN; không tự cộng on_hand hai lần
    end
    SHP->>DB: COMMIT TRANSACTION
    SHP->>JOB: enqueue() thông báo cập nhật giao hàng cho Customer

    Note over SHP,GHN: Fallback V1.0 demo: admin bấm "Sync shipment" / manual reconcile; có thể dùng webhook simulation endpoint non-prod
```
- **Transaction & Consistency:** Thời điểm trừ vật lý `On-hand Quantity` (và giải phóng `Reserved Quantity` tương ứng) diễn ra đúng lúc bàn giao cho đơn vị vận chuyển (`PICKED_UP`), đảm bảo số liệu kho thực tế luôn khớp với số lượng hàng đang nằm trên kệ.
- **Status mapping V1.0:** `order_status` không có `SHIPPED`; trạng thái vận chuyển đi theo `shipment_status`.

---

#### Luồng 8: Đổi trả (`Return Request` 7 ngày) & Hoàn tiền (`Refund`)
```mermaid
sequenceDiagram
    actor C as Customer
    actor CS as CS Staff / Admin
    actor WM as Warehouse Manager
    participant ORD as NestJS OrderModule
    participant INV as InventoryModule
    participant PAY as PaymentModule
    participant DB as Supabase PostgreSQL
    participant JOB as Postgres Job Queue (same process)

    C->>ORD: POST /api/v1/orders/:id/returns (items, reason, imageUrls)
    ORD->>DB: Kiểm tra: Order thuộc Customer, shipment_status='DELIVERED', NOW() <= delivered_at + 7 ngày (config)
    ORD->>DB: BEGIN TX — INSERT return_requests (status='REQUESTED') & UPDATE orders (return_status='REQUESTED') — COMMIT TX
    ORD->>JOB: enqueue() thông báo CS Staff có yêu cầu trả hàng mới

    CS->>ORD: PATCH /api/v1/admin/returns/:id/approve (Duyệt yêu cầu)
    ORD->>DB: UPDATE return_requests SET status='APPROVED'

    WM->>INV: Xác nhận nhận hàng hoàn (POST /api/v1/admin/returns/:id/receive)
    INV->>DB: BEGIN TX — UPDATE return_requests SET status='ITEM_RECEIVED'
    opt Hàng nguyên vẹn & tái bán được
        INV->>DB: UPDATE inventory SET on_hand = on_hand + :qty, version = version + 1
        INV->>DB: INSERT inventory_transactions (type='RETURN_IN')
    end
    INV->>DB: COMMIT TX

    CS->>PAY: POST /api/v1/admin/returns/:id/refund (Duyệt hoàn tiền)
    PAY->>DB: BEGIN TX — INSERT refunds (status='REQUESTED/PENDING') & UPDATE orders (return_status='REFUND_PENDING', payment_status='REFUND_PENDING' hoặc PARTIALLY_REFUNDED) — COMMIT TX
    alt ZaloPay refund API khả dụng
        PAY->>PAY: Gọi ZaloPay Refund API (Sandbox)
        PAY->>DB: Cập nhật refunds.status='SUCCESS' & orders.return_status='REFUNDED'/payment_status tương ứng
    else Fallback demo/manual
        CS->>PAY: POST /api/v1/admin/refunds/:id/manual-complete (proof/reference)
        PAY->>DB: Lưu evidence + cập nhật trạng thái refund theo audit
    end
```
- **Transaction & Consistency:** Tách biệt hoàn toàn 3 mốc trách nhiệm: `CS_STAFF` duyệt điều kiện trả hàng → `WAREHOUSE_MANAGER` xác nhận nhận hàng hoàn và quyết định có nhập lại `On-hand Quantity` hay không (tránh hàng hỏng bị bán lại) → `ADMIN` duyệt `Refund` và đối soát giao dịch tiền.

---

## Chương 3: Thiết kế Bảo mật (Security Design — Giai đoạn 8)

### 3.1 Thiết kế Chi tiết 19 Hạng mục Bảo mật Cốt lõi

| STT | Hạng mục | Giải pháp kỹ thuật triển khai | Mức áp dụng |
| :---: | :--- | :--- | :---: |
| 1 | **Password Hashing** | Sử dụng **`bcrypt`** (cost factor ≥ 12; đo thời gian băm thực tế trên Render Free). Argon2id là hướng nâng cấp sau. Không lưu plaintext, không dùng MD5/SHA1/SHA256 thuần. | `[Confirmed]` |
| 2 | **JWT vs Session** | Dùng **Stateless JWT Access Token** (hết hạn **15 phút**, ký HS256/RS256) cho hiệu năng API cao, kết hợp **Stateful Refresh Token** lưu hash trong PostgreSQL để có thể thu hồi phiên tức thì (logout mọi thiết bị, khóa tài khoản). | `[Confirmed]` |
| 3 | **Refresh Token** | Thời hạn 7–30 ngày, truyền qua Cookie với cờ `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`; trình duyệt gọi API qua rewrite Vercel nên cookie cùng origin; `POST /auth/refresh` chỉ nhận POST và nên kèm header `X-Requested-With` (chống CSRF, `[Proposal]` theo security spec). Áp dụng **Refresh Token Rotation** và **Reuse Detection** (phát hiện dùng lại token cũ → thu hồi cả chuỗi `family_id`). | `[Confirmed]` |
| 4 | **Role-Based Access Control (RBAC)** | 6 vai trò có tài khoản (`SUPER_ADMIN`, `ADMIN`, `WAREHOUSE_MANAGER`, `ORDER_STAFF`, `CS_STAFF`, `CUSTOMER`) ánh xạ qua bảng `roles`, `user_roles`. | `[Confirmed]` |
| 5 | **Permission-Based Authorization** | Không chỉ kiểm tra tên Role cứng trong code; mọi endpoint quản trị gắn decorator `@RequirePermissions('inventory:adjust')` kiểm tra qua `PermissionsGuard`, giúp `SUPER_ADMIN` tinh chỉnh quyền linh hoạt. | `[Confirmed]` |
| 6 | **Rate Limiting** | V1.0 demo dùng rate limit DB/in-process (fixed/sliding window đơn giản) cho login/forgot-password/checkout/public APIs. Khi scale/đa instance thì có thể chuyển sang shared store qua abstraction (không bắt buộc ở V1.0). | `[Confirmed]` |
| 7 | **SQL Injection Prevention** | 100% truy vấn DB dùng **Parameterized Queries** qua ORM (Prisma/TypeORM). Nếu có raw SQL (như FTS `pg_trgm` hoặc báo cáo), bắt buộc dùng parameter binding (`$1, $2`), tuyệt đối cấm nối chuỗi biến đầu vào. | `[Confirmed]` |
| 8 | **XSS Prevention** | Next.js/React tự động escape nội dung hiển thị; mọi dữ liệu rich-text (mô tả Product, trang tĩnh CMS) được sanitize phía server bằng thư viện chuẩn (như `sanitize-html`) trước khi lưu; bật header `Content-Security-Policy (CSP)`. | `[Confirmed]` |
| 9 | **CSRF Protection** | Access Token gửi qua header `Authorization: Bearer` (không bị trình duyệt tự đính kèm); Cookie Refresh Token đặt `SameSite=Lax` + kiểm tra `Origin`/`Referer` chặt chẽ cho endpoint `/auth/refresh` và `/auth/logout`. | `[Confirmed]` |
| 10 | **CORS** | Whitelist theo từng môi trường: Production chỉ domain Vercel production; `staging` chỉ domain staging; `http://localhost:3000` chỉ ở Dev. FE gọi API qua rewrite (cùng origin) nên CORS chỉ là lớp phòng thủ phụ; tuyệt đối cấm `origin: '*'` khi `credentials: true`. | `[Confirmed]` |
| 11 | **HTTPS / TLS** | Bắt buộc **HTTPS / TLS 1.3** trên cả Vercel và Render (tự động cấp chứng chỉ SSL); bật `Helmet` middleware (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`). | `[Confirmed]` |
| 12 | **Input Validation** | Bật `ValidationPipe` toàn cục trong NestJS với `whitelist: true`, `forbidNonWhitelisted: true`, `transform: true` kết hợp `class-validator` / `zod` trên mọi Request DTO (body, query, params). | `[Confirmed]` |
| 13 | **Secure File Upload** | Upload ảnh trực tiếp lên **Cloudinary qua signed direct upload** (qua `StorageProvider`, signed params hết hạn ngắn): chỉ cho phép `image/jpeg`, `image/png`, `image/webp`; xác thực MIME/magic bytes ở bước hoàn tất/validate khi áp dụng, giới hạn **≤ 5 MB/ảnh**, lưu `public_id/url` và metadata cần thiết. | `[Confirmed]` |
| 14 | **Quản lý Secrets** | Tuyệt đối không commit `.env` hay API key (ZaloPay, GHN, JWT secret, Cloudinary/Brevo keys) vào Git. Quản lý qua Environment Variables mã hóa trên Vercel/Render; phân tách hoàn toàn key giữa Dev/Staging/Prod; xoay vòng định kỳ. | `[Confirmed]` |
| 15 | **Bảo vệ API Quản trị** | Gom nhóm dưới tiền tố `/api/v1/admin/*`, bắt buộc đi qua chuỗi `JwtAuthGuard` → `AccountActiveGuard` → `PermissionsGuard`; không lộ thông tin stacktrace lỗi nội bộ; áp dụng rate limit nghiêm ngặt và cảnh báo đăng nhập bất thường. | `[Confirmed]` |
| 16 | **Audit Logs** | Ghi nhận bất biến (append-only, lưu tối thiểu **12 tháng**) mọi thao tác nhạy cảm của nhân viên (tài khoản, phân quyền, đổi giá, điều chỉnh kho, đổi trạng thái đơn, duyệt hoàn tiền, Coupon) gồm `actor_id`, `actor_role`, `action`, `entity_type`, `entity_id`, `old_values`, `new_values`, `ip_address`, `user_agent`, `created_at`. | `[Confirmed]` |
| 17 | **CSP & Security Headers (Frontend)** | Bật `Content-Security-Policy-Report-Only` trước, xem báo cáo (ảnh Cloudinary, chuyển hướng ZaloPay) rồi siết dần sang enforce; thêm `Referrer-Policy`, `X-Content-Type-Options`, `frame-ancestors`. Backend dùng `helmet` mặc định. | `[Confirmed]` |
| 18 | **Rate limit sau proxy** | Throttler in-process tính theo IP; bật `trust proxy` và test từ 2 IP khác nhau khi deploy (request đi qua Vercel rồi Render). | `[Confirmed]` |
| 19 | **Bí mật & Chuỗi cung ứng** | Key chỉ ở biến môi trường/GitHub Secrets; có `.env.example`; bật quét bí mật (GitHub secret scanning/push protection hoặc `gitleaks`); Dependabot + `npm audit` trong CI ở chế độ cảnh báo. | `[Confirmed]` |

---

### 3.2 Ma trận Phòng chống 8 Kịch bản Tấn công Đặc thù

| STT | Kịch bản tấn công | Rủi ro nếu không phòng chống | Biện pháp phòng chống cụ thể trong Hệ thống |
| :---: | :--- | :--- | :--- |
| 1 | **Tự thay đổi giá sản phẩm / phí ship / tổng tiền trong request Checkout** | Kẻ tấn công sửa payload JSON `unit_price: 1000` để mua hàng giá 1.000đ. | **GBR-04 (Zero-Trust Client Pricing):** DTO `POST /api/v1/orders` **không nhận** các trường `price`, `discount`, `shippingFee`, `total` (bị `forbidNonWhitelisted` chặn ngay). Backend tự truy vấn giá SKU từ DB, tính Coupon từ DB và tính phí ship từ `ShippingCarrierAdapter`. |
| 2 | **Đặt hàng vượt tồn kho (Race condition 2 người mua món cuối)** | Bán âm tồn kho (Overselling), không có hàng giao, mất uy tín. | **GBR-07:** Trong DB Transaction, thực thi Atomic Conditional Update `WHERE (on_hand - reserved) >= :qty` kết hợp DB `CHECK (on_hand >= reserved)`. Chỉ 1 request thành công, request còn lại nhận `409 Conflict (INSUFFICIENT_STOCK)`. |
| 3 | **IDOR — Khách hàng xem/hủy đơn hàng hoặc sửa địa chỉ người khác** | Lộ PII (tên, SĐT, địa chỉ) hoặc phá hoại đơn hàng của người khác. | Dùng **UUID** cho ID tài nguyên nhạy cảm kết hợp bắt buộc lọc điều kiện sở hữu `WHERE id = :id AND user_id = :currentUserId` ở tầng Service/Repository cho mọi API của `CUSTOMER`. Trả `404 Not Found` nếu không khớp chủ sở hữu. |
| 4 | **Nhân viên leo thang quyền truy cập chức năng quản trị** | `CS_STAFF` hoặc `ORDER_STAFF` tự gọi API đổi giá bán, điều chỉnh kho hoặc khóa `ADMIN`. | Kiểm tra quyền ở Backend (`PermissionsGuard`) trên từng endpoint (không chỉ ẩn nút trên Frontend). Áp dụng nguyên tắc phân cấp: `ADMIN` bị chặn ở Service layer khi thao tác lên tài khoản có role `ADMIN`/`SUPER_ADMIN`. Mọi hành vi `403 Forbidden` trên `/admin/*` được ghi log cảnh báo. |
| 5 | **Giả mạo Webhook thanh toán ZaloPay / vận chuyển GHN** | Kẻ tấn công tự gửi POST giả mạo báo "đã thanh toán" để nhận hàng miễn phí. | Xác thực chữ ký **HMAC-SHA256** (ZaloPay `mac` bằng `key2`, GHN signature/token) trên raw body trước khi parse; so khớp `paid_amount === order.grand_total`; bảo vệ chống replay bằng `UNIQUE(provider, provider_transaction_id)`. |
| 6 | **Lạm dụng Coupon (Race condition dùng vượt tổng lượt / quá lượt mỗi khách)** | 100 người hoặc 1 tài khoản bắn nhiều request đồng thời để dùng 1 mã giới hạn 1 lượt. | Thực thi Atomic Update `UPDATE coupons SET used_count = used_count + 1 WHERE id = :id AND used_count < max_uses` trong cùng Transaction đặt hàng; đồng thời kiểm tra số lần xuất hiện của `(coupon_id, user_id)` trong `coupon_usages` (khóa bằng unique/advisory lock theo `(coupon_id, user_id)` nếu `max_uses_per_user = 1`). |
| 7 | **Đánh giá giả (Fake Review / Spam Review)** | Đối thủ đánh giá 1 sao hàng loạt hoặc spam link quảng cáo. | **GBR-10 (`Verified Buyer`):** Backend bắt buộc kiểm tra tồn tại `order_items` thuộc `orders` của `currentUser.id` có `shipment_status = 'DELIVERED'` chứa `variant_id` đó; ràng buộc `UNIQUE(order_id, variant_id, user_id)` ở DB đảm bảo tối đa 1 review/SKU/Order. |
| 8 | **Tấn công DDoS nhẹ / Brute-force gửi quá nhiều request** | Nghẽn tài nguyên server, cạn kiệt DB Connections hoặc dò mật khẩu tài khoản. | Kết hợp: (1) edge/platform basic protection (Vercel/Render) theo khả năng gói free; (2) **DB/in-process rate limiting** theo IP + account trên NestJS; (3) khóa tạm thời 15 phút sau 5 lần đăng nhập sai liên tiếp; (4) nâng cấp WAF/shared rate-limit store khi scale. |

---

## Chương 4: Hiệu năng & Khả năng Mở rộng (Performance & Scalability — Giai đoạn 9)

### 4.1 Quy hoạch Năng lực theo 3 Kịch bản Tải `[Assumption]`

> **Nguyên tắc cốt lõi:** Tuyệt đối **không đồng nhất 50.000 tài khoản đăng ký với 50.000 người dùng truy cập đồng thời (CCU)**. Trong thương mại điện tử thời trang SME, tỷ lệ hoạt động thực tế tuân theo phễu `Total Accounts → MAU (~30%) → DAU (~20% MAU) → CCU (3–5% DAU lúc bình thường, 15–20% DAU lúc cao điểm chiến dịch)`.

| Thông số quy hoạch | Giai đoạn 1: Khởi đầu<br>*(1.000 – 5.000 tài khoản)* | Giai đoạn 2: Phát triển<br>*(10.000 – 20.000 tài khoản)* | Giai đoạn 3: Mục tiêu<br>*(50.000 tài khoản)* |
| :--- | :---: | :---: | :---: |
| **Tổng tài khoản Customer** | 1.000 – 5.000 | 10.000 – 20.000 | 50.000 |
| **MAU** *(~30% tổng TK)* | 300 – 1.500 | 3.000 – 6.000 | 15.000 |
| **DAU** *(~20% MAU)* | 60 – 300 | 600 – 1.200 | 3.000 |
| **CCU Trung bình / Cao điểm (Peak)** | 10 / 50 | 40 / 200 | 120 / 500 |
| **Requests Per Second (RPS) TB / Peak** | 2 – 5 / 25 RPS | 15 – 25 / 100 RPS | 40 – 60 / 250 RPS |
| **Số lượng Product / SKU** | 300 – 1.000 / 2.000 – 8.000 | 1.000 – 2.500 / 8.000 – 20.000 | 2.500 – 5.000 / 20.000 – 35.000 |
| **Số Order / ngày (TB / Cao điểm)** | 20 – 50 / 100 | 100 – 250 / 500 | 300 – 600 / 1.500 |
| **Dung lượng ảnh & media (Cloudinary, qua `StorageProvider`)** | ~5 – 15 GB | ~20 – 50 GB | ~60 – 150 GB (có thể đổi object storage khác ở phase sau) |
| **Tốc độ tăng trưởng Database / năm** | ~0,5 – 1 GB | ~2 – 5 GB | ~10 – 20 GB |
| **Tỷ lệ Đọc / Ghi (Read : Write)** | ~90% Read : 10% Write | ~88% Read : 12% Write | ~85% Read : 15% Write |

---

### 4.2 Phân loại 11 Kỹ thuật Tối ưu: Cần ngay V1.0 vs Chỉ bổ sung khi Scale

Để tránh **overengineering** trong khi vẫn đảm bảo nền tảng vững chắc, 11 kỹ thuật tối ưu được phân tách rõ thành 2 nhóm:

#### Nhóm A — Bắt buộc có ngay từ V1.0 (Chi phí thấp, tác động cực lớn) `[Confirmed]`
1. **Database Indexing có chủ đích:** B-Tree composite index cho truy vấn lọc/sắp xếp Product, tra cứu Order theo `(user_id, created_at DESC)`, tra cứu Inventory theo `(warehouse_id, variant_id)`; GIN index cho `pg_trgm` tìm kiếm; Partial Unique index cho idempotency. (Chi tiết từng index xem tại `docs/database_spec.md`).
2. **Connection Pooling (Supavisor trên Supabase):** Tái sử dụng kết nối PostgreSQL ở chế độ Transaction Pooling, tránh cạn kiệt connection khi lượng truy cập tăng đột biến.
3. **Pagination bắt buộc:** Mọi API danh sách (Catalog, Order, Inventory Transactions, Audit Logs) bắt buộc phân trang (mặc định `limit=20`, tối đa `limit=100`); dùng Cursor Pagination cho bảng log/lịch sử lớn và Offset Pagination cho danh mục sản phẩm cần nhảy trang.
4. **Image Optimization & CDN (Cloudinary + Next.js Image):** Ảnh media dùng Cloudinary (`f_auto,q_auto`, resize theo ngữ cảnh) qua `StorageProvider`; Next.js Image dùng cho static/assets phù hợp. Không hardcode object-storage SDK riêng ở V1.0.
5. **Lazy Loading:** Áp dụng `loading="lazy"` cho ảnh ngoài màn hình đầu tiên (below-the-fold) và code-splitting động cho các thành phần nặng (biểu đồ Dashboard, trình soạn thảo CMS).
6. **Cache cơ bản (in-process/HTTP, optional):** Cache dữ liệu ít thay đổi nhưng đọc nhiều (Category tree, banner, config) bằng in-process cache ngắn hạn hoặc HTTP cache. Cache phải có cơ chế invalidate đơn giản và không phải source of truth. **Không** cache `Available Quantity` ở bước Checkout. V1.0 demo không dùng external cache bắt buộc.
7. **Background Jobs (Postgres-backed queue + `enqueue()`):** Đẩy tác vụ chậm (gửi email, notification delivery, reconcile/sweep) qua queue trong PostgreSQL. Worker/scheduler chạy cùng NestJS process (1 Render web service). Delayed jobs là best-effort khi app awake; có manual/admin trigger và lazy-check tại read/write path.

#### Nhóm B — Chỉ bổ sung khi Hệ thống thực sự Scale (Giai đoạn 2–3) `[Proposal]`
8. **Load Balancing (Nginx / Cloud LB):** Chỉ cần khi self-host/multi-instance. V1.0 demo chạy 1 Render web service.
9. **Horizontal Scaling (khi nâng cấp):** NestJS nên giữ stateless ở mức app (DB là source of truth). Khi vượt giai đoạn demo, có thể tách worker/process riêng, thêm cache/queue adapter phù hợp.
10. **PostgreSQL Read Replica / Managed DB nâng cấp:** Chỉ khi có tải thực tế và ngân sách.
11. **Elasticsearch / OpenSearch:** Chỉ khi catalog/search vượt khả năng PG FTS + `pg_trgm`.

---

### 4.3 Kế hoạch Load Testing & Tiêu chí Đánh giá Hiệu năng `[Confirmed]`

> **Nguyên tắc bắt buộc:** Tuyệt đối **không tuyên bố** hệ thống chịu được mức tải 500 CCU / 250 RPS nếu chưa có báo cáo thực thi Load Testing thực tế.

- **Công cụ chọn:** **k6** (viết kịch bản bằng JavaScript/TypeScript, đồng bộ với tech stack, nhẹ và dễ tích hợp vào GitHub Actions ở môi trường Staging).
- **4 kịch bản kiểm thử tải chính** *(chi tiết script & dữ liệu mồi tại `docs/test_plan.md`)*:
  1. *Smoke Test (5 VUs, 2 phút):* Xác nhận API không lỗi dưới tải nhỏ.
  2. *Average Load Test (Mô phỏng Giai đoạn 1 → 2: 50–100 VUs, 15 phút):* Hỗn hợp 70% duyệt/tìm kiếm, 20% giỏ hàng, 10% Checkout.
  3. *Peak / Stress Test (Mô phỏng Giai đoạn 3: ramp lên 500 VUs / 250 RPS):* Xác định điểm gãy (breaking point) của CPU, RAM và DB Connection Pool.
  4. *Concurrency Race Test (50 VUs đồng thời mua 1 SKU chỉ còn tồn kho = 1):* Xác minh tuyệt đối chỉ có **đúng 1 đơn thành công** và 49 request nhận `409 Conflict`, `Available Quantity = 0`, không âm kho.

| Tiêu chí đo kiểm | Ngưỡng đạt (Pass Criteria — GĐ 1–2) | Ngưỡng cảnh báo (Warning) | Công cụ thu thập |
| :--- | :---: | :---: | :--- |
| **Response Time (Catalog Read — P95 / P99)** | ≤ 150 ms / ≤ 300 ms | > 250 ms | k6 + Pino |
| **Response Time (Search & Filter — P95 / P99)** | ≤ 300 ms / ≤ 600 ms | > 500 ms | k6 + PG `EXPLAIN` |
| **Response Time (Checkout / Create Order — P95 / P99)** | ≤ 600 ms / ≤ 1.200 ms | > 1.000 ms | k6 |
| **Throughput (Sustained RPS)** | ≥ 25 RPS (GĐ1) / ≥ 100 RPS (GĐ2) | Thấp hơn mục tiêu 15% | k6 |
| **Error Rate (HTTP 5xx)** | < 0,1% (tải thường); < 1% (tải đỉnh) | ≥ 1% | k6 + Sentry |
| **CPU Usage (Backend / DB)** | < 70% trung bình | ≥ 80% liên tục > 5 phút | Render / Supabase Metrics |
| **Memory Usage (Backend)** | < 75% RAM instance | ≥ 85% (nguy cơ OOM/restart) | Render Metrics / logs |
| **Database Connections** | < 70% hạn mức Pooler | ≥ 85% hạn mức | Supabase Supavisor |

---

## Chương 5: Hạ tầng & Deployment (Infrastructure & Deployment — Giai đoạn 10)

### 5.1 So sánh 6 Phương án Hạ tầng

| Phương án | Ưu điểm | Nhược điểm | Phù hợp với dự án |
| :--- | :--- | :--- | :--- |
| **1. PaaS no-card (Vercel Hobby + Render Free + Supabase Free + Cloudinary + Brevo)** `[Confirmed]` | Không cần thẻ, phù hợp demo/đồ án; ít vận hành; có HTTPS/CI/CD cơ bản; giữ abstraction để nâng cấp sau. | Render Free sleep/cold start, giới hạn resource/quota; webhook có thể miss; không phù hợp production traffic. | **Tối ưu nhất cho V1.0 demo no-card** (ADR-0003). |
| **2. VPS (DigitalOcean / Vultr / Hetzner / Vietnix)** | Chi phí CPU/RAM rẻ hơn khi scale; kiểm soát toàn bộ hạ tầng. | Phải tự vận hành OS/firewall/SSL/backup/monitoring. | **Chỉ khi cần tự chủ hạ tầng / có DevOps**. |
| **3. Cloud Server (EC2 / Compute Engine thuần)** | Linh hoạt cao, tích hợp mạng nội bộ với dịch vụ cloud. | Tốn công quản trị tương đương VPS nhưng chi phí băng thông và đĩa đắt hơn VPS phổ thông. | **Trung bình** — Không có lợi thế rõ so với PaaS ở GĐ 1 hay VPS ở GĐ 3. |
| **4. AWS (managed full stack)** | Hệ sinh thái đầy đủ, độ tin cậy cao. | Phức tạp vận hành/cấu hình, chi phí nền cao. | **Quá mức** cho V1.0 demo no-card. |
| **5. Google Cloud (Cloud Run / Cloud SQL)** | Cloud Run scale-to-zero tốt cho API ít tải, mạng toàn cầu mạnh. | Cloud SQL chi phí nền cao; scale-to-zero gây cold start cho Webhook nếu không trả phí min-instance. | **Khá**, nhưng phức tạp hơn PaaS Render + Supabase. |
| **6. Microsoft Azure** | Mạnh cho hệ sinh thái .NET / doanh nghiệp lớn. | Giao diện và giá dịch vụ ít thân thiện cho startup TypeScript SME. | **Không ưu tiên**. |

---

### 5.2 Thiết kế 3 Môi trường (`Development`, `Staging`, `Production`)

| Thành phần | Development (Local) | Staging (UAT & QA) | Production (Live) |
| :--- | :--- | :--- | :--- |
| **Frontend** | Next.js `localhost:3000` | Vercel Preview / Staging branch (`staging.domain.vn`) | Vercel Production (`domain.vn`) |
| **Backend API** | NestJS `localhost:4000` (Docker local/CI only) | Render Free web service (nếu cần test public URL) | Nâng cấp khi có budget (paid, non-sleep) |
| **Database** | PostgreSQL 16 (Docker local/CI only) | Supabase Free project riêng (nếu cần) | Supabase Pro/managed khi cần |
| **Queue/Jobs** | Postgres table queue + in-process worker (Docker local) | Postgres table queue + in-process worker (Render Free) | Tách worker/managed queue khi scale |
| **Storage** | Cloudinary test folder hoặc local mock | Cloudinary Free | Cloudinary/object storage trả phí khi cần |
| **Payment / Shipping** | ZaloPay/GHN Sandbox (mock/webhook simulation cho automated test) | ZaloPay/GHN Sandbox (wake app trước demo) | Live provider qua adapter |

> **Cảnh báo V1.0 demo (`[Confirmed]` — ADR-0003):** V1.0 demo ưu tiên **$0/tháng, no-card** nên dùng **Render Free** và chấp nhận cold start/sleep. Hệ quả: webhook ZaloPay/GHN có thể miss/timeout khi app ngủ. Bắt buộc có `/health` real DB query + UptimeRobot 5 phút, wake trước khi demo webhook, và cơ chế reconcile/manual trigger/admin fallback. Khi cần ổn định production, nâng cấp lên gói paid/non-sleep.

---

### 5.3 Containerization (Docker) & Nginx

- **Docker (local/CI only cho V1.0 demo):**
  - *Stage 1 (`builder`):* Cài đặt dependencies bằng `pnpm install --frozen-lockfile`, generate Prisma client, compile TypeScript sang `dist/`.
  - *Stage 2 (`runner`):* Dùng image nhẹ `node:20-alpine`, copy `dist/`, `node_modules` production, Prisma schema/migrations cần thiết, chạy dưới user non-root.
  - Render Free deploy service từ repo/build theo nền tảng; Docker dùng để dev local/CI build parity, không bắt buộc chạy container registry trả phí.
- **Nginx:** chỉ khi tự host/VPS ở phase sau. V1.0 demo không dùng Nginx/load balancer.

---

### 5.4 Quy trình CI/CD (GitHub Actions) & Database Migration

```mermaid
flowchart LR
    PUSH["Git Push / PR (main)"] --> LINT["1. Lint & Typecheck (ESLint, tsc)"]
    LINT --> TEST["2. Unit & Integration Tests (Postgres service trong CI)"]
    TEST --> BUILD["3. Build Next.js & NestJS (optional Docker build check)"]
    BUILD --> MIG["4. Prisma migrate deploy (khi có môi trường target)"]
    MIG --> DEPLOY["5. Deploy (Vercel / Render)"]
    DEPLOY --> SMOKE["6. Smoke check (/health + core API)"]
    SMOKE -->|"Pass"| DONE["Release"]
    SMOKE -->|"Fail"| ROLL["Rollback/redeploy phiên bản trước"]
```

- **Quy tắc Database Migration an toàn (`NFR-MAINT-02`):**
  - Mọi thay đổi schema đi qua Prisma migration version-controlled; cấm sửa tay schema production.
  - Áp dụng **Expand-and-Contract** cho thay đổi breaking.
  - Backup trước migration có rủi ro (Supabase backup theo khả năng + `pg_dump` thủ công định kỳ).

---

### 5.5 Backup/Restore, Monitoring, Logging, Health Check & Rollback

1. **Backup & Restore (V1.0 demo):**
   - Dùng backup theo khả năng Supabase Free/project hiện tại; bổ sung **GitHub Actions scheduled workflow** chạy `pg_dump` định kỳ (hằng tuần) lưu artifact an toàn theo policy repo.
   - Trước migration rủi ro: chạy backup thủ công (`pg_dump` hoặc cơ chế Supabase sẵn có).
   - Định kỳ kiểm tra restore tối thiểu trên môi trường local/staging để đảm bảo file backup dùng được.

2. **Monitoring, Logging & Error Tracking:**
   - **Structured Logging:** Pino JSON (`timestamp`, `level`, `request_id`, `user_id`, `method`, `path`, `status_code`, `duration_ms`), redact secrets/token/cookie.
   - **Error Tracking:** Sentry optional cho Next.js/NestJS (free tier nếu dùng). Không bắt buộc trả phí.
   - **Uptime & Keep-warm:** UptimeRobot ping `GET /health` mỗi 5 phút; alert email khi down/degraded. `/health` phải thực hiện **một truy vấn DB thật, nhẹ** (vd đếm bản ghi nhỏ/bảng health check) để vừa kiểm tra DB vừa tạo activity thực.

3. **Health Check Endpoint:**
   - `GET /api/v1/health` *(liveness+dependency check đơn giản cho demo)*: trả `200` khi app sống và DB query nhẹ thành công; trả `503` khi DB lỗi. Response gồm `status`, `db`, `timestamp`, `version` (không trả secrets).
   - Không dùng hardcoded health query như cơ chế keepalive duy nhất; health check phải là DB query thật có ý nghĩa nhẹ.

4. **Rollback Strategy:**
   - **Frontend (Vercel):** rollback deployment trước đó.
   - **Backend (Render):** redeploy commit/image trước đó.
   - **Database:** ưu tiên migration backward-compatible; restore từ `pg_dump`/Supabase backup khi có sự cố.

---

## Chương 6: Ước tính Chi phí Hạ tầng & Vận hành (Cost Estimation — Giai đoạn 10)

### 6.1 Nguyên tắc chi phí V1.0 demo `[Confirmed]`

- **Mục tiêu V1.0 demo:** **$0/tháng** và **không cần thẻ tín dụng**.
- Chấp nhận tradeoff free-tier: cold start, quota giới hạn, webhook miss, job best-effort.
- Khi vượt demo/đi production: nâng cấp theo nhu cầu thực (backend paid non-sleep, managed DB, queue/worker tách riêng, monitoring trả phí).

### 6.2 Chi phí V1.0 demo no-card

| Hạng mục | Plan | Chi phí | Ghi chú |
|---|---|---:|---|
| Frontend (Vercel Hobby) | Hobby | $0 | Deploy Next.js |
| Backend (Render Free) | 1 web service | $0 | Sleep sau inactivity, cold start |
| Database (Supabase Free) | PostgreSQL + pooler + pg_trgm/pgvector extension | $0 | Theo dõi pause warning email |
| Media (Cloudinary Free) | Image/video quota free | $0 | Signed direct upload |
| Email (Brevo) | Free quota | $0 | SMTP/API |
| Monitoring (UptimeRobot) | Free | $0 | Ping `/health` 5 phút |
| Domain | Không bắt buộc | $0 | Dùng domain mặc định platform |
| Payment/Shipping sandbox | Sandbox | $0 | ZaloPay/GHN sandbox |
| **Tổng V1.0 demo** |  | **$0/tháng** | No-card |

### 6.3 Chi phí nâng cấp (chỉ khi cần, không bắt buộc V1.0)

| Hạng mục | Khi nào nâng cấp | Hướng nâng cấp |
|---|---|---|
| Backend paid (non-sleep) | Cần webhook ổn định / demo không sleep | Render paid / VPS |
| DB | Cần PITR, không pause, workload cao | Supabase Pro / managed Postgres |
| Queue/Worker | Job nhiều, cần SLA | Tách worker + managed queue (adapter nâng cấp phase sau) |
| Storage/CDN | Media lớn | Cloudinary paid / object storage |
| Monitoring | Cần alert/log retention tốt | Sentry/Uptime paid |
| Domain | Public branding | Domain riêng |

**Ghi chú:** Phí giao dịch thực tế của payment gateway chỉ phát sinh ở môi trường Live (ngoài phạm vi V1.0 demo sandbox).
