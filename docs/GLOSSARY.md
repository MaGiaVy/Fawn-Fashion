# Fashion E-commerce Domain Glossary

Ngôn ngữ domain chuẩn cho nền tảng thương mại điện tử thời trang (Online Store). Mọi tài liệu SRS, thiết kế cơ sở dữ liệu và API phải sử dụng thống nhất các thuật ngữ dưới đây.

## Language

### Catalog & Sản phẩm

**Product**:
Một mẫu hàng thời trang hoặc phụ kiện ở mức khái niệm (ví dụ: "Áo thun Basic"), chứa thông tin chung như mô tả, chất liệu, danh mục và thương hiệu, không trực tiếp bán lẻ hay trừ kho.
_Avoid_: Item, Goods, Merch

**Variant**:
Một phiên bản cụ thể của **Product** được xác định bởi tổ hợp thuộc tính (như màu sắc, kích thước); sản phẩm không phân loại vẫn có đúng một **Variant** mặc định.
_Avoid_: Option, Sub-product, Model

**SKU**:
Mã định danh duy nhất đại diện cho một **Variant** có thể định giá bán, đặt mua và quản lý tồn kho độc lập.
_Avoid_: Product code, Barcode

**Category**:
Nhóm phân loại **Product** theo cấu trúc cây cha–con (ví dụ: Thời trang nam → Áo) dùng cho điều hướng và lọc sản phẩm.
_Avoid_: Tag, Collection, Type

**Brand**:
Thương hiệu gắn với **Product** để nhận diện và lọc trong catalog; nhiều **Product** có thể cùng một **Brand**.
_Avoid_: Label, Manufacturer

### Khách hàng & Mua sắm

**Guest**:
Người chưa đăng nhập, có thể duyệt catalog và tạo **Cart** tạm thời trên cửa hàng, chưa phải là **Customer**.
_Avoid_: Visitor, Anonymous user

**Customer**:
Người đã đăng ký tài khoản trên cửa hàng để đặt **Order** và quản lý hoạt động mua hàng của mình.
_Avoid_: Client, Buyer, Member

**Wishlist**:
Danh sách các **Product** mà **Customer** lưu lại để xem sau, không phải **Cart** và không giữ tồn kho.
_Avoid_: Favorites, Saved items

**Cart**:
Danh sách tạm thời các **SKU** và số lượng mà **Guest** hoặc **Customer** dự định mua, chưa giữ tồn kho cho đến khi tạo **Order**.
_Avoid_: Basket, Bag

**Coupon**:
Mã khuyến mãi có điều kiện áp dụng cho **Order** của **Customer**.
_Avoid_: Voucher, Promo code, Discount

**Review**:
Đánh giá của **Customer** về một **SKU** đã mua, gồm mức sao và nội dung phản hồi hiển thị trên storefront.
_Avoid_: Comment, Rating

**Verified Buyer**:
**Customer** đã mua thành công **SKU** tương ứng và đủ điều kiện tạo **Review** cho **SKU** đó.
_Avoid_: Real customer, Valid reviewer

### Đơn hàng & Sau bán

**Order**:
Cam kết mua hàng được **Customer** tạo, lưu snapshot thông tin **SKU**, giá bán và địa chỉ giao hàng tại thời điểm đặt.
_Avoid_: Purchase, Transaction, Bill

**Order Cancellation**:
Việc chấm dứt một **Order** trước khi **Shipment** được bàn giao cho vận chuyển; khác với **Return Request** phát sinh sau khi giao hàng.
_Avoid_: Cancel request, Void

**Payment**:
Bản ghi nghĩa vụ và kết quả thu tiền hoặc hoàn tiền gắn với một **Order**, tách biệt với trạng thái xử lý **Order**.
_Avoid_: Checkout, Invoice

**Shipment**:
Vận đơn giao hàng thực tế gắn với một **Order**, có trạng thái vận chuyển riêng biệt.
_Avoid_: Delivery, Package

**Return Request**:
Yêu cầu của **Customer** về việc trả hàng và hoàn tiền sau khi **Order** đã giao thành công, được xử lý theo luồng riêng.
_Avoid_: Refund, Cancel

### Kho hàng

**Warehouse**:
Địa điểm lưu trữ và xuất nhập **SKU** trong hệ thống quản lý kho.
_Avoid_: Store, Branch, Depot

**On-hand Quantity**:
Tổng số lượng vật lý của một **SKU** hiện đang có tại **Warehouse**.
_Avoid_: Total stock, Physical count

**Reserved Quantity**:
Số lượng **SKU** đang được tạm giữ cho các **Order** chưa hoàn tất xử lý.
_Avoid_: Locked stock, Held stock

**Available Quantity**:
Số lượng **SKU** có thể bán mới tại một thời điểm, được xác định bởi **On-hand Quantity** trừ **Reserved Quantity**.
_Avoid_: Free stock, Sellable stock
