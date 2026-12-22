# Chốt chính sách nghiệp vụ lõi V1.0: Auth bắt buộc khi Checkout, khóa tồn kho Optimistic/Atomic, cổng Sandbox qua Adapter

V1.0 bắt buộc **Customer** đăng nhập/đăng ký (Email hoặc Google OAuth2) tại bước Checkout trong khi vẫn cho phép **Guest** duyệt catalog và lưu **Cart** tạm thời; sau khi đăng nhập, **Cart** ẩn danh được gộp vào **Cart** của **Customer**. V1.0 vận hành 1 **Warehouse** mặc định (schema sẵn sàng đa kho) với cơ chế giữ hàng 15 phút tại Checkout dùng **Atomic Conditional Update + Optimistic Locking (`version`) + DB `CHECK` constraint**; reservation hết hạn được giải phóng bằng **lazy sweep/inline release** tại điểm đọc/ghi + job best-effort/manual trigger (phù hợp Render Free sleep). V1.0 tích hợp **Payment** COD + ZaloPay Sandbox và vận chuyển GHN Sandbox qua **Adapter Pattern** (`PaymentGatewayAdapter`, `ShippingCarrierAdapter`). V1.0 áp dụng **Order Cancellation**: **Customer** tự hủy chỉ đến hết `CONFIRMED` (trước `PACKING`/`PICKED_UP`); từ `PACKING` chỉ nhân viên hủy được và chỉ khi chưa `PICKED_UP` (nếu đã tạo vận đơn phải hủy vận đơn thành công trước). **Return Request** trong vòng 7 ngày kể từ khi giao thành công, **Review** chỉ dành cho **Verified Buyer**, và **Coupon** chuẩn (chưa làm Flash Sale ở V1.0).

## Considered Options

- **Guest Checkout**: Loại khỏi V1.0 vì làm phức tạp bảo mật tra cứu **Order**, khó kiểm soát giới hạn lượt **Coupon** theo **Customer** và làm loãng quy tắc **Verified Buyer**.
- **Pessimistic Lock (`SELECT ... FOR UPDATE`) kéo dài suốt Transaction**: Thay bằng Atomic Conditional Update kết hợp Optimistic Locking (`version`) để giữ throughput cao khi contention thấp (20–100 **Order**/ngày), tránh deadlock, nhưng vẫn đảm bảo tuyệt đối không bán âm nhờ khóa mức hàng tức thời của câu `UPDATE` và DB constraint.
- **Tích hợp trực tiếp VNPay/MoMo + GHTK ngay V1.0**: Chọn ZaloPay Sandbox + GHN Sandbox qua lớp Adapter để dễ thử nghiệm miễn phí ngay từ giai đoạn phát triển mà không khóa chặt vào một nhà cung cấp khi lên production.
- **Đổi size 2 chiều tự động & Flash Sale ở V1.0**: Đẩy sang giai đoạn sau để tránh phức tạp hóa luồng tạo đơn đối ứng và bài toán high-contention kho hàng ngay bản đầu.

## Consequences

- Mọi tích hợp thanh toán và vận chuyển bắt buộc đi qua interface Adapter (`PaymentGatewayAdapter`, `ShippingCarrierAdapter`) để việc chuyển sang VNPay/MoMo hoặc GHTK/Viettel Post sau này không chạm vào code nghiệp vụ **Order**.
- Giải phóng `stock_reservations` hết hạn 15 phút theo cơ chế **lazy sweep/inline release** tại các điểm đọc/ghi tồn kho/checkout (nguồn sự thật), cộng với **scheduled job best-effort** (Postgres-backed queue/scheduler, cùng process NestJS) để cập nhật trạng thái/bút toán/notification sớm. Trên Render Free job có thể trễ khi app sleep nên phải có manual/admin trigger; reservation hết hạn nhưng chưa được sweep không được chặn availability.
