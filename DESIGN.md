---
name: "Fawn — Hai Thời Đại (1968 Báo In ↔ 2026 Flagship)"
description: "Hệ thống thiết kế hai thời đại cho thương hiệu thời trang Fawn: Nhật báo Sài Gòn 1968 và Flagship Tối giản 2026."
---

# DESIGN.md — Fawn (Hai Thời Đại: `1968 · Báo In` ↔ `2026 · Flagship`)

> **Tài liệu đặc tả giao diện chuẩn (handoff spec)** cho thương hiệu thời trang **Fawn**, đồng bộ từ Stitch project **`projects/5966808568791229961`** ([mở canvas Stitch](https://stitch.google.com/projects/5966808568791229961)).

---

## Overview

Fawn là thương hiệu thời trang Việt mang tinh thần di sản kết hợp tối giản đương đại, dùng chung một DNA biểu trưng **`Fawn`** với chữ `F` uốn thành **đầu nai thanh mảnh đội bông hoa nhỏ** (bản **V7A cổ điển** hoa đỏ son `#b3261e` cho `1968 · Báo In` và bản **V7B tối giản** nét đơn đen tuyền `#0e0e0e` cho `2026 · Flagship`).

Giao diện kể câu chuyện xuyên suốt hai thời đại thông qua **hai thế giới thị giác khác biệt về bố cục, phông chữ, chất liệu và chuyển động**, nhưng **dùng chung một dữ liệu sản phẩm, bộ lọc, yêu thích và giỏ hàng**:

| Tiêu chí | Thế giới 1 — `1968 · Báo In` | Thế giới 2 — `2026 · Flagship` |
| :--- | :--- | :--- |
| **Cảm hứng thẩm mỹ** | Nhật báo Sài Gòn xưa | Quiet-Luxury Minimalism *(The Row / Totême / Lemaire)* |
| **Bố cục** | Măng-sét báo in, trang nhất 2 cột, bảng giá cột phải, tem thư răng cưa | Header mảnh căn giữa, hero bất đối xứng, lookbook diptych, lưới gallery phẳng |
| **Góc bo (`border-radius`)** | Vuông sắc `0–2px` | Vuông sắc `0px` (chỉ chấm hotspot `999px`) |
| **Đổ bóng (`box-shadow`)** | **Không dùng** — phân cấp bằng đường kẻ mực & `double` border | **Không dùng** — phân cấp bằng khoảng trắng & hairline `1px` |
| **Màu nhấn duy nhất** | Mực đỏ con dấu `#b3261e` | Đen tuyền `#0e0e0e` (không dùng xanh dương / xanh lá) |
| **Điểm nhấn hero** | **Ảnh bìa in báo sepia tĩnh** + con dấu đỏ `MẪU ĐẶC BIỆT` + bài viết 2 cột có **drop-cap** | **Vòng xoay 3D 4 dáng mẫu (`Rack focus` + kéo xoay có quán tính)** |
| **Cảm giác chuyển động** | In ấn sắc gọn, đổi màu ảnh từ sepia → màu thật khi hover | Êm tĩnh, trượt chậm kiểu phòng trưng bày + spring nhẹ ở nút/chấm |

> **Quy tắc bắt buộc:** Giỏ hàng (`cart`), số lượng, size đã chọn, bộ lọc danh mục (`activeCat`) và danh sách yêu thích (`favs`) **phải giữ nguyên** khi chuyển giữa `1968` và `2026`.
>
> **Ranh giới UX đã chốt:**
> - **Màu vải thật 100%** ở mọi trang giao dịch (Chi tiết sản phẩm, Giỏ hàng, Checkout, Lịch sử đơn, Wishlist) — không phủ sepia ở các màn hình này để khách không chọn nhầm màu.
> - **Admin Dashboard** dùng duy nhất **1 giao diện `2026 · Flagship`** (không có nút chuyển `1968`).

---

## Colors

- **1968 · Báo In:** `cream` (`#efe7d4`), `foam` (`#f7f1e3`), `roast` (`#1b1712`), `crema` (`#756b5b`), `red` (`#b3261e`), `red-deep` (`#8a1c16`).
- **2026 · Flagship:** `bg` (`#ffffff`), `surface` (`#f6f5f2`), `media-bg` (`#f1efea`), `ink` (`#0e0e0e`), `muted` (`#55534e`), `subtle` (`#6e6c68`), `line` (`rgba(14, 14, 14, 0.10)`).

```yaml
colors:
  primary: "#b3261e"
  on-primary: "#f7f1e3"
  primary-deep: "#8a1c16"
  secondary: "#0e0e0e"
  on-secondary: "#ffffff"
  roast: "#1b1712"
  on-roast: "#f7f1e3"
  crema: "#756b5b"
  cream: "#efe7d4"
  on-cream: "#1b1712"
  foam: "#f7f1e3"
  on-foam: "#1b1712"
  red: "#b3261e"
  on-red: "#f7f1e3"
  red-deep: "#8a1c16"
  surface: "#f6f5f2"
  on-surface: "#0e0e0e"
  media-bg: "#f1efea"
  ink: "#0e0e0e"
  on-ink: "#ffffff"
  muted: "#55534e"
  subtle: "#6e6c68"
```

---

## Typography

Sử dụng 6 phông Google Fonts hỗ trợ đầy đủ dấu tiếng Việt (khuyến nghị production: `next/font/google` với subset `vietnamese`, `display: 'swap'`):
- **1968 · Báo In:** `Playfair Display` (Display/Headline), `Lora` (Body copy), `Oswald` (Nav/Kicker/Button), `IBM Plex Mono` (Price/Code/Meta).
- **2026 · Flagship:** `Space Grotesk` (Display/Headline), `Plus Jakarta Sans` (Body, Nav, Tabular Price).

> **An toàn dấu tiếng Việt:** Khi dùng masked reveal (`overflow: hidden`) trên heading lớn tiếng Việt, **bắt buộc** giữ `line-height >= 1.1` hoặc thêm `padding-top: 0.16em; margin-top: -0.16em;` để không cắt dấu `ố`, `ễ`, `ắ`, `ồ`.

---

## Layout, Elevation & Shapes

- Lưới editorial 12 cột tối đa `1280px` cho desktop (`1440px` cho Admin Dashboard), chuyển về `1fr` ở mobile (`<= 960px`).
- **Tuyệt đối không dùng `box-shadow`** trên cả hai thời đại.
- Góc bo vuông sắc nét: `0px` cho `2026 · Flagship` (chỉ chấm hotspot `999px`) và `0–2px` cho `1968 · Báo In`. Cấm `border-radius: 24px+` kiểu SaaS.
- Tiền tệ định dạng `tabular-nums`, ví dụ `2.450.000₫`; ngưỡng miễn phí giao hàng `3.000.000₫`.

---

## Signature Motion & Micro-interactions

Tất cả tôn trọng `prefers-reduced-motion`, chỉ animate `transform`, `opacity`, `filter`, `clip-path` và `color`:
- **Curves:** `editorial` (`cubic-bezier(0.22, 1, 0.36, 1)` · 450ms), `spring` (`cubic-bezier(0.22, 1.28, 0.36, 1)` · 380ms), `curtain` (`cubic-bezier(0.76, 0, 0.24, 1)` · 520ms).
- **Chuyển cảnh hai chiều giữa 2 thời đại:**
  - `2026 → 1968`: Tờ nhật báo giấy ngà `#efe7d4` trượt vào → đóng **con dấu mực đỏ `ẤN BẢN 1968`** → rút lên.
  - `1968 → 2026`: Khung ngắm máy ảnh số trắng tinh (`AF-S · 50MM · F/1.8 · ISO 100 · FAWN 2026`) → chớp màn trập đen `140ms`.
- **Hiệu ứng Add-to-Cart bay đồng nhất xuống nút Giỏ hàng trên Era Switcher Dock đáy màn hình:**
  - `1968 · Báo In`: **phong bì lá thư bưu điện** giấy ngà có nắp gập & dấu sáp đỏ bay parabol **`1350ms`** (dừng nhẹ `150ms` đầu), chạm dock nảy nhẹ + dấu mực `+1`.
  - `2026 · Flagship`: **khung ảnh studio 4 góc ngắm mảnh** kèm nhãn `{size}` lướt **`1100ms`**, chạm dock nháy số + đổi nhãn nút `ĐÃ THÊM ✓` trong `1.6s`.

- **Landing Page giới thiệu (`/` hoặc `/story` — "Giấc Mơ Hai Thời Đại"):** Không khí **poetic, dreamy, vintage → modern** với chuyển cảnh mượt và khớp khung ảnh (spring lerp `0.085`, cross-dissolve chồng pha không đứt đoạn, hạt bụi phim cổ & ánh nắng ấm tan dần sang ánh sáng trắng 2026): (I) Trang báo in `Fawn Atelier` chữ serif nghiêng mở khung mềm `clip-path` → (II) Chuyển giao ánh nắng biên mềm (`mask-image` feather `24%`) trên cùng 1 chân dung khóa khung ảnh từ sepia 1968 sang màu vải thật 100% 2026 → (III) 5 khung Polaroid thớ vải & chi tiết Blazer lơ lửng nghiêng nhẹ theo chuột → (IV) Dải phim ký ức trên nền vải lanh ấm `#f3efe7` (focus bloom ở khung giữa + năm serif nghiêng `1968 → 2026`) → (V) Cổng rèm 50/50 (`1968 · Báo In` vs `2026 · Flagship`, hover giãn mềm). Kết nối xuyên suốt bằng sợi chỉ lụa SVG mảnh và nút **`Bỏ qua → Vào cửa hàng`** ở góc trên.

---

## Tham chiếu 9 Màn Hình Chuẩn trên Stitch (`projects/5966808568791229961`)

| Màn hình | Stitch Node ID | Đường dẫn file trên Stitch |
| :--- | :--- | :--- |
| **Landing Page (Sợi Chỉ Xuyên Hai Thời Đại)** | `node_14297005726619174207` | `screens/fawn-landing/FawnScrollWorldLanding.html` |
| **Trang chủ (Hai Thời Đại)** | `node_4403800641658152625` | `screens/doecapy-storefront/DoeCapyStorefront.html` *(cần đổi tên brand → `Fawn` khi implement)* |
| **Đăng nhập & Đăng ký** | `node_10877815161159965386` | `screens/doecapy-auth/DoeCapyAuth.html` |
| **Danh mục & Tìm kiếm** | `node_4661982277379945378` | `screens/doecapy-catalog/DoeCapyCatalog.html` |
| **Chi tiết sản phẩm** | `node_12549550403190061714` | `screens/doecapy-product-detail/DoeCapyProductDetail.html` |
| **Giỏ hàng & Thanh toán** | `node_13657930849050356926` | `screens/doecapy-checkout/DoeCapyCheckout.html` |
| **Lịch sử đơn hàng** | `node_11454699473847709049` | `screens/doecapy-orders/DoeCapyOrders.html` |
| **Tài khoản & Hồ sơ** | `node_2585474440761418531` | `screens/doecapy-account/DoeCapyAccount.html` |
| **Admin Dashboard (13 phân hệ)** | `node_17534701756222685712` | `screens/fawn-admin/FawnAdminDashboard.html` |

### Cặp Logo Chuẩn (`V7`)
- **1968 · Báo In:** `images/fawn_logo_v7a_heritage_1968.jpg` (`node_17113974731008030451`)
- **2026 · Flagship:** `images/fawn_logo_v7b_modern_2026.jpg` (`node_17113974731008031832`)

---

## Những điều TUYỆT ĐỐI tránh
1. Không biến `2026 · Flagship` hay Admin thành SaaS/tech UI (cấm bo tròn `24px+`, bóng đổ nặng, nút xanh dương, badge màu sặc sỡ).
2. Không đặt vòng xoay 3D lên trang nhất `1968 · Báo In`.
3. Không dùng sticky vertical scroll-jacking cho dải lookbook ngang — luôn giữ `scroll-snap` ngang tự nhiên.
4. Không để background của modal panel hoặc drawer trong suốt gây xuyên chữ.
5. Không quên `align-items: start`, `min-width: 0` trên grid child và `width: 100%` trên khung ảnh `aspect-ratio` trong Lookbook Diptych.
6. Không dùng `SHIPPED` trong `order_status` hay `SUSPENDED` trong `users.status` (tuân thủ `docs/srs/*` và `docs/GLOSSARY.md`).
