# Chọn mô hình Online Store (In-stock, nội địa VN) và đẩy DA/DS/AI sang phiên bản sau cùng

Chúng ta xây dựng hệ thống theo mô hình **Online Store (1 cửa hàng sở hữu toàn bộ hàng hóa)** phục vụ thời trang Nam/Nữ/Unisex kèm phụ kiện ở phân khúc trung cấp (~200.000đ–1.500.000đ), chỉ bán **hàng có sẵn (In-stock)** và giao hàng **toàn quốc tại Việt Nam**, tối ưu theo ngân sách vận hành SME/startup nhỏ (V1.0 demo $0/tháng không cần thẻ theo ADR-0003; mục tiêu mô phỏng khoảng 1.000 **Product**, 200 **Order**/ngày, sẵn sàng mở rộng lên 50.000 tài khoản **Customer**; mức ~$30–$100/tháng chỉ áp dụng khi nâng cấp lên hạ tầng trả phí). Toàn bộ tính năng Khoa học Dữ liệu / AI (Visual Search, ABSA Review, Anonymous Purchase Intent) được tách riêng vào `docs/ai_ml_spec.md` và triển khai ở giai đoạn sau cùng (Phase 12 — post-MVP) thay vì đưa vào V1.0.

## Considered Options

- **Multi-vendor Marketplace (Option B)**: Bị loại vì đòi hỏi tách đơn con (sub-order), tách vận đơn theo nhiều shop, tính hoa hồng và đối soát payout, làm tăng 3–4x độ phức tạp và chi phí vận hành ngoài nhu cầu hiện tại.
- **Fashion Brand Platform (Option C)**: Không chọn làm phạm vi V1.0 để tránh đầu tư sớm vào CMS/Lookbook/Drop campaign; tuy nhiên cấu trúc Catalog của Option A vẫn cho phép mở rộng thêm Collection sau này.
- **Pre-order & Giao hàng quốc tế**: Loại khỏi V1.0 để giữ nghiệp vụ tồn kho (chống bán âm), thanh toán (VND) và vận chuyển (GHN/GHTK/Viettel Post) chặt chẽ.
- **Đưa AI/ML vào ngay V1.0**: Bị loại vì bài toán ABSA và Anonymous Intent cần dữ liệu review/clickstream thực tế; nhét vào V1.0 sẽ gây vỡ tiến độ mà không có dữ liệu kiểm chứng.

## Consequences

- Mọi **Product** (kể cả phụ kiện không có size) bắt buộc đi qua lớp **Variant** / **SKU** thống nhất để tránh rẽ nhánh logic ở **Cart**, tồn kho và **Order**.
- Database V1.0 chỉ giữ các chân cắm dữ liệu nhẹ (chuẩn hóa ảnh **Product**, cấu trúc **Review** rõ ràng, định danh phiên ẩn danh của **Guest** cho **Cart**) nhằm sẵn sàng cho Phase 12 (DA/DS/AI) mà không làm phức tạp code lõi V1.0.
