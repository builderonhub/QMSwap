# QMS PerpDEX

Ứng dụng phái sinh độc lập trong repo QMSwap. Spot và PerpDEX dùng hợp đồng, sổ lệnh và số dư riêng. Mục **PerpDEX** trên QMSwap mở đường dẫn `/perpdex/`.

## Chạy và thử giao dịch local

Cần Node.js 22.13 trở lên. Từ thư mục QMSwap đã cài dependencies, chạy `npm run perps:dev`. Mở **http://127.0.0.1:5180/perpdex/**.

1. Bấm **Ví demo**, nhập **100** vào ô USDC rồi chọn **Nạp**.
2. Chọn mức giá **Bán** trên sổ BTC-USDT để điền lệnh Long đối ứng. Nhập **0.01 BTC**, chọn đòn bẩy rồi bấm **Ký lệnh giới hạn**.
3. Sau khi giao dịch khớp được xác nhận, vị thế xuất hiện trong **Vị thế của tôi**. Bấm **Đóng** để quyết toán và **Rút** để chuyển USDC khả dụng về ví.

Lệnh khởi động build giao diện, tạo blockchain Hardhat trong bộ nhớ rồi chạy hợp đồng, oracle giá cố định, ví tạo thanh khoản và backend. Giá BTC 60.000, ETH 3.000, tỷ giá 1,000000 là dữ liệu mô phỏng. Ví demo nhận 10.000 USDC giả và gas nội bộ. Mỗi lần khởi động local tạo phiên mới. QMS Testnet dùng SQLite trên đĩa.

Nếu tách riêng thư mục này, chạy `npm ci` rồi `npm run dev`. Kiểm thử từ repo mẹ bằng `npm run perps:test`, build bằng `npm run perps:build`. Vite của QMSwap chuyển tiếp đường dẫn PerpDEX đến cổng 5180 khi phát triển. Khi triển khai frontend spot, cấu hình reverse proxy cho toàn bộ `/perpdex/` tới dịch vụ này và giữ Host gốc. Cả hai phía hỗ trợ biến `PERP_PORT`.

## Thành phần

| Thư mục | Trách nhiệm |
| --- | --- |
| `frontend/` | Giao diện Vite, ví EVM, sổ lệnh, ký lệnh, nạp/rút, hủy và đóng vị thế. |
| `shared/protocol.js` | Kiểu lệnh EIP-712, domain, ABI và hai thị trường dùng chung. |
| `backend/engine.js` | Một matcher ghi SQLite, ưu tiên giá rồi thời gian. Keeper quét luân phiên tối đa 8 vị thế mỗi vòng để thanh lý. |
| `backend/server.js` | Phục vụ UI, API config/book/orders. RPC và faucet nội bộ chỉ bật trong chế độ local. |
| `contracts/PerpClearing.sol` | Giữ USDC, kiểm chữ ký, khối lượng, giá, ký quỹ khả dụng và quyết toán từng lần khớp. |
| `contracts/PerpOracle.sol` | Ghi mark, index, FX và thời điểm quan sát theo từng thị trường. Tích lũy funding. |
| `dev/`, `test/` | Khởi động demo, triển khai/cập nhật QMS và kiểm thử tích hợp. |

## Vòng đời lệnh hybrid

1. Ví nạp USDC và ký lệnh gồm trader, market, phía, giá giới hạn, khối lượng, leverage, expiry và salt. Domain khóa chữ ký theo chain ID và địa chỉ clearing. UI đặt hạn 1 giờ. API nhận tối đa 24 giờ.
2. Backend kiểm chữ ký và số dư tại lúc nhận. Lệnh chờ chưa khóa vốn. Nếu người dùng rút tiền hoặc lệnh khác đã dùng vốn, matcher chỉ gửi phần còn đủ ký quỹ. Sổ lệnh hiển thị khối lượng chào còn lại.
3. Với mỗi lệnh đến, matcher chọn lệnh đối ứng có giá tốt nhất, ưu tiên lệnh vào trước khi bằng giá. Hai phía cùng ví không khớp với nhau. Giá thực hiện bằng giá maker và phải thỏa giới hạn đã ký của cả hai bên.
4. Matcher mô phỏng giao dịch, ký và lưu giao dịch thô vào SQLite trước khi phát. Mỗi deployment dùng một cơ sở dữ liệu và một relayer chuyên dụng. Khi khởi động lại, backend tiếp tục giao dịch còn treo. Hợp đồng kiểm lượng đã khớp dự kiến của cả hai lệnh. Backend đọc sổ theo block và đợi hai xác nhận trên QMS trước khi gửi giao dịch kế tiếp.
5. Mỗi lần khớp tạo một vị thế song phương. Một trong hai bên có thể đóng toàn bộ lần khớp theo mark. Bất kỳ ví nào cũng có thể thanh lý khi một bên chạm ngưỡng duy trì. Tiền được ghi vào số dư khả dụng của hai bên.

## Quy tắc rủi ro

| Tham số | Giá trị trong bản đầu |
| --- | --- |
| Tài sản ký quỹ | USDC ERC-20 có 6 chữ số thập phân |
| Thị trường | BTC-USDT (ID 0), ETH-USDT (ID 1) |
| Đơn vị | Khối lượng theo BTC hoặc ETH, giá theo USDT/base, FX theo USDC/USDT. Cả ba dùng 6 chữ số thập phân. |
| Đòn bẩy | Số nguyên 1–100× cho từng bên. Ký quỹ ban đầu làm tròn lên đến 0,000001 USDC. |
| Ký quỹ duy trì | 0,50% giá trị danh nghĩa hiện tại. Kiểm tra cả hai bên lúc mở. |
| Dải khớp | Trong ±0,50% quanh mark. Giá trị tối thiểu 1 USDC/lần khớp. |
| Funding | Premium của mark so với index, chặn tại ±0,10% index mỗi 8 giờ. Khi mark cao hơn index, long trả short. Funding chỉ tích lũy trong thời gian giá còn hiệu lực. |
| Giá cũ | Mark, index và FX dùng cùng thời điểm quan sát cho từng thị trường. Sau 120 giây, hợp đồng dừng mở, đóng và thanh lý cho đến khi có giá mới. USDC khả dụng vẫn rút được. |
| Phí giao dịch | Bản thử nghiệm đặt 0. Relayer trả gas khớp lệnh, người dùng trả gas nạp/rút, hủy và đóng. |

**Ví dụ 100×.** Mua 0,01 BTC tại 60.000 USDT và FX = 1 có giá trị danh nghĩa 600 USDC, cần khóa 6 USDC. Nếu mark xuống 59.690, bỏ qua funding, long còn 2,90 USDC. Ký quỹ duy trì khi đó là 2,9845 USDC nên vị thế đủ điều kiện thanh lý. Với FX = 1,02 lúc vào, ký quỹ ban đầu là 6,12 USDC.

PnL long trước giới hạn thanh toán bằng `size × (mark − entry − thay đổi funding theo đơn vị USDT/base) × FX hiện tại`. PnL short đối dấu. Tổng tiền trả hai bên bằng tổng USDC đã khóa của lần khớp. Khi giá nhảy qua ngưỡng phá sản, lãi tối đa bị giới hạn bởi ký quỹ đối ứng. Các fill đóng độc lập. V1 chưa gộp thành vị thế ròng, chưa có quỹ bảo hiểm hoặc lệnh reduce-only.

## Vận hành trên QMS Testnet

QMS Testnet dùng chain ID **19480**, RPC công khai **https://rpc.testnet.qms.finance**. Đối chiếu địa chỉ USDC với deployment testnet đang hoạt động. Đặt biến môi trường cho từng tiến trình, chỉ cấp khóa cho tiến trình cần ký.

| Lệnh trong thư mục `perpdex/` | Biến môi trường và chức năng |
| --- | --- |
| `npm run deploy:qms` | `QMS_RPC_URL`, `PERP_USDC_ADDRESS`, `PERP_MATCHER_ADDRESS`, `PERP_PUBLISHER_ADDRESS`, `PERP_DEPLOYER_KEY`. Phát giao dịch triển khai và in địa chỉ oracle/clearing. Đặt thêm `PERP_ORACLE_ADDRESS` để dùng lại oracle đã triển khai. |
| `npm run publish:qms -- observation.json` | `QMS_RPC_URL`, `PERP_ORACLE_ADDRESS`, `PERP_PUBLISHER_KEY`. Cần artifacts đã compile và quan sát hiện hành cho hai thị trường. |
| `npm run build` rồi `npm start` | `QMS_RPC_URL`, `PERP_PUBLIC_RPC_URL`, `PERP_CLEARING_ADDRESS`, `PERP_USDC_ADDRESS`, `PERP_MATCHER_KEY`. Trình duyệt nhìn thấy public RPC, vì vậy dùng URL công khai không chứa secret. |

Tệp quan sát là một mảng hai phần tử. Mỗi phần tử có `symbol` (BTC-USDT hoặc ETH-USDT), `mark`, `index`, `usdcPerUsdt` là chuỗi số thập phân và `observed` là Unix timestamp của nguồn. Publisher cần cập nhật thường xuyên hơn 120 giây. Vận hành nguồn giá độc lập và giám sát độ trễ là phần còn phải hoàn thiện trước thử nghiệm công khai. Khi publisher ngừng cập nhật, vị thế mở phải đợi giá mới để thoát.

Matcher chịu trách nhiệm ưu tiên giá–thời gian. Hợp đồng kiểm chữ ký, giá và ký quỹ nhưng không chứng minh thứ tự nhận lệnh ngoài chuỗi. Bản đầu dùng một matcher, giới hạn 200 lệnh còn thời hạn, 32 lệnh mỗi ví. Trước khi tăng tải cần có indexer sự kiện xử lý reorg và đánh giá bảo mật hợp đồng. Smart contract hiện chưa được kiểm toán độc lập.

Tài liệu giao thức và mạng [QMS Network & RPC](https://docs.qms.finance/for-developers/network-and-rpc/) · [EIP-712](https://eips.ethereum.org/EIPS/eip-712).
