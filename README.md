# MiniMart Online Retail

Năm ứng dụng Spring Boot, bốn database độc lập trong một PostgreSQL và frontend React + Vite. Giao diện bổ sung không thay đổi API, schema hoặc luồng nghiệp vụ. Tài liệu gốc nằm trong `docs/`.

Backend: Java 21, Spring Boot 3.5.16, Maven 3.9.11, PostgreSQL 17.7. Frontend: Node.js 22.12+, React 19, Vite 7. Các thư viện JavaScript được khóa trong `frontend/package-lock.json`.

```text
frontend/                          # React, CSS responsive, kiểm thử, Dockerfile, Nginx
services/gateway/
services/catalog-service/
services/customer-service/
services/order-service/
services/shipping-service/
deploy/docker-compose.yml
deploy/docker-compose.prod.yml
deploy/.env.example
deploy/postgres/init/01-databases.sh
deploy/prometheus/
deploy/grafana/
deploy/monitoring.prod.yml
deploy/logging.yml
deploy/logging.prod.yml
deploy/fluentd/
docs/ARCHITECTURE.md
docs/BAO_CAO_VA_KICH_BAN_DEMO.md
scripts/smoke.py
scripts/verify-local-postgres.py
```

## Kiến trúc và nghiệp vụ

Sơ đồ đầy đủ gồm Cloudflare Tunnel, năm ứng dụng, bốn database logic, Prometheus/Grafana, node-exporter và hai mạng logging riêng được mô tả tại [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Ở Compose local, Nginx publish cổng HTTP 80. Ở Compose production, frontend chỉ bind `127.0.0.1`; `cloudflared` trên máy chủ tạo đường HTTPS công khai tới frontend, không cần tên miền tự mua. Trình duyệt gọi `/api` cùng origin; Nginx chuyển nguyên đường dẫn tới gateway qua mạng Docker `edge`. Gateway vẫn lọc danh sách route; gateway, các service và PostgreSQL không publish cổng host. Bốn service và PostgreSQL ở mạng `backend` có `internal: true`.

Order lưu `PENDING`, giữ tồn kho qua Catalog, trừ ví qua Customer rồi lập phiếu qua Shipping. Thành công trả `CONFIRMED`. Khi giao ngoài vùng bị từ chối, Order hoàn ví và trả tồn kho rồi trả `CANCELLED`, `refunded=true`, `reason=OUTSIDE_DELIVERY_ZONE`. Không đổi luồng này trong phiên bản web.

Mỗi service sở hữu database và tài khoản riêng: catalog/minimart_catalog_db, customer/minimart_customer_db, orders/minimart_order_db, shipping/minimart_shipping_db. Gateway không dùng JDBC. Mọi giao tiếp nghiệp vụ liên service đi qua HTTP.

## Chạy toàn bộ bằng Docker Compose

Cần Docker Engine/Docker Desktop chạy Linux containers và Compose v2. Từ thư mục gốc:

```sh
docker compose --env-file deploy/.env.example -f deploy/docker-compose.yml up --build -d
```

Đây là lệnh dựng một lần cho máy local với các giá trị demo trong file mẫu. Nếu đã sao chép và chỉnh `deploy/.env`, thay `--env-file deploy/.env.example` bằng `--env-file deploy/.env`. Có thể kiểm tra trạng thái/endpoint sau đó:

```sh
docker compose --env-file deploy/.env.example -f deploy/docker-compose.yml config --quiet
docker compose --env-file deploy/.env.example -f deploy/docker-compose.yml ps
curl -fsS http://localhost/healthz
curl -fsS http://localhost/api/products/1
```

Mở **http://localhost**. `/healthz` kiểm tra Nginx; chờ API sản phẩm trả 200 để xác nhận backend sẵn sàng. `depends_on` chờ PostgreSQL healthy nhưng các ứng dụng Java vẫn cần thời gian khởi động. Giao diện có nút tải lại khi API chưa sẵn sàng.

Cấu hình riêng: sao chép `deploy/.env.example` thành `deploy/.env` và chỉnh trên máy chạy. File này được Git bỏ qua. Khi dùng file này, thêm `--env-file deploy/.env` vào mọi lệnh Compose:

```sh
docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build
```

| Biến | Ý nghĩa |
|---|---|
| HTTP_PORT | Cổng HTTP host, mặc định 80, thay GATEWAY_PORT cũ |
| FRONTEND_API_URL | Origin gateway cho Nginx, mặc định http://gateway:8080 |
| POSTGRES_PASSWORD | Mật khẩu quản trị PostgreSQL |
| CATALOG_DB_PASSWORD | Mật khẩu tài khoản Catalog |
| CUSTOMER_DB_PASSWORD | Mật khẩu tài khoản Customer |
| ORDER_DB_PASSWORD | Mật khẩu tài khoản Order |
| SHIPPING_DB_PASSWORD | Mật khẩu tài khoản Shipping |
| GRAFANA_ADMIN_USER | Tên đăng nhập Grafana, mặc định `admin` |
| GRAFANA_ADMIN_PASSWORD | Bắt buộc khi chạy Grafana; đặt secret mạnh trên máy chạy |
| MONITORING_BIND_ADDRESS | Địa chỉ bind Prometheus/Grafana, mặc định `127.0.0.1` |

Các giá trị demo trong cấu hình hiện có chỉ dùng trên máy cá nhân. Không ghi mật khẩu thực, token, khóa AWS, khóa SSH hoặc `deploy/.env` vào Git. Không xuất `docker compose config` đầy đủ ra log dùng chung; dùng `config --quiet` để kiểm tra mà không lộ biến môi trường. Frontend build không copy `.env` vào image.

`FRONTEND_API_URL` được truyền thành `API_URL` cho template Nginx khi container khởi động; recreate frontend để áp dụng thay đổi, không cần build lại. Chỉ dùng origin, không thêm `/api` hoặc dấu `/` cuối. Không trỏ về public origin của chính frontend vì sẽ tạo vòng lặp. Mặc định Compose dùng gateway nội bộ, tránh CORS và không đi vòng qua IP công khai.

Các ứng dụng vẫn hỗ trợ `PORT` (8080), `DB_URL`, `DB_USER`, `DB_PASSWORD`; gateway nhận `CATALOG_URL`, `CUSTOMER_URL`, `ORDER_URL`, `SHIPPING_URL`. Order nhận URL của ba service nghiệp vụ. Đường dẫn mặc định sử dụng DNS service của Compose.

Riêng `deploy/docker-compose.prod.yml` cần `IMAGE_TAG` (bảy ký tự đầu của commit đã publish) và các mật khẩu DB mạnh trong `deploy/.env.prod`. `HTTP_BIND_ADDRESS` mặc định `127.0.0.1`, `HTTP_PORT` mặc định `80`; không đặt bind address thành public khi dùng Cloudflare Tunnel trên cùng máy. File production env không được tạo sẵn hoặc commit.

Init database chỉ chạy trên volume mới. Đổi biến mật khẩu không đổi tài khoản đã có trong database. Giữ nguyên volume để giữ đơn hàng, tồn kho và ví. Dừng bằng `docker compose --env-file deploy/.env.example -f deploy/docker-compose.yml down`; nếu dùng `.env` riêng, đổi tùy chọn `--env-file` tương ứng. Không dùng `down -v` nếu cần giữ dữ liệu.

## Chạy frontend local

Cần Node.js 22.12+ và npm. Từ gốc repo:

```sh
cd frontend
npm ci
cp .env.example .env
npm run dev
```

Trên PowerShell dùng `Copy-Item .env.example .env`; dùng `npm.cmd` nếu `npm.ps1` bị chặn bởi execution policy. Mở URL Vite in ra, thường là **http://127.0.0.1:5173**.

`API_URL` cấu hình origin gateway tại Vite proxy, mặc định `http://localhost` cho backend Compose local. Trình duyệt luôn gọi `/api` cùng origin nên không cần sửa CORS ở Java. Không còn đặt IP máy chủ HTTP làm đích mặc định; chỉ cấu hình origin từ xa khi đó là môi trường test đã được xác nhận.

```sh
npm test
npm run build
npm run preview
```

Build sinh `frontend/dist`. Preview ở cổng 4173 chỉ xem bản tĩnh, không có proxy API; kiểm tra luồng API bằng Vite dev hoặc Compose/Nginx.

## Giao diện và hợp đồng API

Trang chính tải `GET /api/products/1`: `{id, name, price, stock}`; có trạng thái tải, lỗi, nút tải lại. Form tiếng Việt responsive trên máy tính và điện thoại, điều hướng được bằng bàn phím. Không có đăng nhập, giỏ hàng hoặc thanh toán thật; ví demo của backend vẫn được sử dụng.

`POST /api/orders` gửi JSON:

```json
{"customerId":1,"productId":1,"quantity":2,"address":"12 Nguyễn Trãi","zone":"LOCAL"}
```

Mã khách hàng/sản phẩm là số nguyên dương; số lượng 1–100; địa chỉ không trống, tối đa 300 ký tự; zone là LOCAL hoặc OUTSIDE. Giá chính thức do Catalog tính. Dữ liệu mẫu ban đầu: sản phẩm 1 giá 25.000 VND, tồn kho 1.000; khách 1 có ví 10.000.000 VND. Dữ liệu seed không reset dữ liệu đã có.

Response đơn: `{id, status, amount, refunded, reason, traceId}`. CONFIRMED hiển thị thành công. CANCELLED hiển thị trạng thái hoàn tiền và nguyên nhân. Lỗi API/mạng giữ dữ liệu trong form. Lỗi 503 giữ chi tiết orderId để đối soát. Không tự retry POST vì chưa có idempotency key; mất kết nối có thể đã tạo đơn, cần kiểm tra trước khi gửi lại. Form không lưu địa chỉ qua lần tải lại trang.

| API qua gateway | Công dụng |
|---|---|
| GET /api/products/{id} | Xem sản phẩm |
| GET /api/customers/{id} | Xem ví demo |
| POST /api/orders | Tạo đơn |
| GET /api/orders/{uuid} | Đọc lại đơn |
| PUT /api/shipping/rejection | Cấu hình rejectOutsideZone cho demo |

Các API nội bộ giữ nguyên: Catalog reservations/release, Customer payments/refund, Shipping shipments. Gateway không chuyển tiếp `/internal/**` hoặc Actuator của các service. Mỗi ứng dụng có health/prometheus nội bộ. Ví dụ đọc metrics không mở thêm cổng:

```sh
docker compose --env-file deploy/.env.example -f deploy/docker-compose.yml exec gateway wget -qO- http://catalog-service:8080/actuator/prometheus
```

Nếu dùng `deploy/.env` riêng, đổi tùy chọn `--env-file` tương ứng.

Response có `X-Trace-Id`; đơn có `traceId`. Header đầu vào hợp lệ gồm 32 ký tự hex thường, nếu thiếu/sai gateway sinh mới. Gateway chuyển trace ID sang Order; Order chuyển cùng ID sang Catalog, Customer và Shipping. Log ECS JSON dùng `service.name`, `log.level`, `trace.id`; exception Order có `error.type`. Shipping WARN nguyên nhân không có exception; Order WARN hậu quả kèm HTTP exception. Không chèn độ trễ giả. Cấu hình trong repo chưa chứng minh EFK/Kibana đang chạy.

## Logging và giám sát

Compose có Prometheus scrape Gateway, bốn service nghiệp vụ và node-exporter; Grafana provision dashboard bảy panel gồm counter/rate, histogram p95/p99, gauge JVM, CPU/RAM host và health. Histogram được bật trong cấu hình từng service. Các panel chỉ là cấu hình cho tới khi scrape target **UP** và có sample thật; node-exporter cần được xác minh trên Linux server để đại diện tài nguyên máy chủ.

EFK nằm trong overlay `deploy/logging.yml`. Fluentd được pin `fluent-plugin-elasticsearch` 5.4.4 và Elasticsearch Ruby client 8.19.3 tương thích Elasticsearch 8.19; lỗi media header `compatible-with=9` xảy ra khi client 9.x nói chuyện với server 8.x, không được xử lý bằng cách tắt kiểm tra. Hướng dẫn chạy/xác minh ở [docs/LOGGING.md](docs/LOGGING.md) và [docs/MONITORING.md](docs/MONITORING.md).

## Kiểm tra giao diện và backend

`npm test` dùng HTTP giả lập, không gọi EC2 và không sửa dữ liệu production. Các nhánh kiểm tra: tải/lỗi/tải lại sản phẩm, JSON và kiểu số POST, CONFIRMED, CANCELLED/refunded/reason, lỗi 400/409/503, lỗi mạng, giữ dữ liệu, chặn gửi lặp, giới hạn số lượng.

Thử thủ công trên local/test: màn hình 375px và desktop; điều hướng Tab; tải lại sản phẩm; đặt LOCAL để thấy CONFIRMED. Để kiểm tra hủy đơn, trên môi trường test chạy:

```sh
curl -fsS -X PUT http://localhost/api/shipping/rejection -H 'Content-Type: application/json' -d '{"rejectOutsideZone":true}'
```

Chọn OUTSIDE trên form và đặt đơn, kiểm tra CANCELLED, refunded=true, reason=OUTSIDE_DELIVERY_ZONE. Sau kiểm tra đặt lại rejectOutsideZone=false. Dừng gateway để xem lỗi và xác nhận địa chỉ còn nguyên. Ví dụ curl dùng Bash/Git Bash/WSL; PowerShell dùng Invoke-RestMethod hoặc curl.exe với JSON từ file.

Kiểm thử backend (JDK 21 và Maven 3.9.11):

```sh
mvn -B clean verify
python scripts/smoke.py --base http://localhost
```

Smoke cần Compose đang chạy, kiểm tra thành công, hoàn ví/tồn kho, đọc đơn, LOCAL, dữ liệu sai, route nội bộ bị chặn và các đơn hủy đồng thời. Script làm thay đổi dữ liệu test, không chạy trên production.

Có thể chạy H2 biệt lập khi không có Docker:

```sh
mvn -B -Plocal-test clean package
python scripts/smoke.py --local
```

Hoặc trên Windows có PostgreSQL và JDK 21:

```powershell
$env:JAVA_HOME='C:/Program Files/Java/jdk-21'
mvn -B clean verify
python scripts/verify-local-postgres.py --pg-bin 'C:/Program Files/PostgreSQL/18/bin'
```

Script tạo cluster tạm dưới `.tools/`, dùng cổng 15432 và năm ứng dụng ở 18080–18084; dừng các tiến trình nó tạo sau kiểm tra. Chi tiết backend ở [docs/PHASE1_VALIDATION.md](docs/PHASE1_VALIDATION.md). Kết quả phần web ở [docs/FRONTEND_VALIDATION.md](docs/FRONTEND_VALIDATION.md).

## CI và GHCR

`.github/workflows/ci.yml` chạy khi push hoặc mở PR vào `main`: `mvn -B clean verify`, `npm ci`, `npm test`, `npm run build` trong `frontend/`, sau đó `mvn -B -Plocal-test clean package` và `python3 scripts/smoke.py --local`. Smoke khởi động năm ứng dụng với H2 biệt lập trên runner, kiểm tra nghiệp vụ và hợp đồng API hiện có; không đọc `.env` hoặc gọi EC2. H2 không thay thế xác nhận PostgreSQL/Docker Compose thật.

Chỉ push vào `main` và kiểm tra thành công mới xuất bản sáu image ứng dụng `ghcr.io/lehoangviet9/minimart-{gateway,catalog-service,customer-service,order-service,shipping-service,frontend}`, image PostgreSQL được mirror từ tag upstream cố định và image Fluentd. Cả tám image có tag gồm đúng bảy ký tự đầu của commit SHA và `latest`. Java dùng context gốc repository; frontend dùng context `frontend/`. Job kiểm tra chỉ có `contents: read`; job xuất bản thêm `packages: write`, đăng nhập bằng `GITHUB_TOKEN`. Workflow không tự deploy EC2.

## Triển khai production bằng GHCR và Cloudflare

Compose production nằm ở `deploy/docker-compose.prod.yml`: mọi service ứng dụng/database đều dùng `image:` từ GHCR, không có `build:` trên máy chủ. Workflow mirror PostgreSQL `17.7-alpine` từ tag upstream cố định; sáu image còn lại là ứng dụng. Overlay `deploy/monitoring.prod.yml` thêm Prometheus/Grafana/node-exporter; `deploy/logging.prod.yml` thêm Fluentd từ GHCR cùng Elasticsearch/Kibana image chính thức. Các overlay không build trên máy chủ; Grafana, Prometheus, Kibana và frontend chỉ bind localhost. Chọn `IMAGE_TAG` là bảy ký tự đầu của commit đã được CI xác minh.

Trên server, tạo `deploy/.env.prod` trực tiếp và đặt `IMAGE_TAG`, `POSTGRES_PASSWORD`, `CATALOG_DB_PASSWORD`, `CUSTOMER_DB_PASSWORD`, `ORDER_DB_PASSWORD`, `SHIPPING_DB_PASSWORD`; đặt thêm `GRAFANA_ADMIN_PASSWORD` nếu chạy monitoring overlay. Dùng thông tin database hiện có nếu volume đã được khởi tạo. Đặt `HTTP_PORT=80` và `HTTP_BIND_ADDRESS=127.0.0.1`. Không sao chép mật khẩu mẫu local, không commit `.env.prod`, và không đổi mật khẩu của database hiện hữu chỉ bằng cách sửa env. Đăng nhập GHCR trên server bằng quy trình quản trị riêng; không lưu token trong repo hoặc tài liệu.

**URL HTTPS Cloudflare hiện dùng:** chưa được cấu hình/ghi nhận trong repository. Điền đúng URL do Quick Tunnel in ra sau khi tunnel được khởi động; không dùng địa chỉ HTTP/IP cũ làm URL HTTPS.

Không có URL HTTPS Cloudflare trong source/config/tài liệu hiện tại, vì vậy README không tự điền URL giả. Cloudflare Quick Tunnel không cần domain riêng hoặc tunnel token; trên server có `cloudflared`, chạy:

```sh
cloudflared tunnel --url http://localhost:80
```

Lệnh in ra URL `https://<random>.trycloudflare.com`; chỉ sau khi tạo tunnel thật mới ghi chính xác URL vào README và gửi liên kết đó. Quick Tunnel URL ngẫu nhiên, tạm thời, và đổi khi tunnel khởi động lại; giữ tiến trình `cloudflared` chạy trong lúc demo. Đây là URL Cloudflare cấp, không cần tự mua domain. Tham khảo sơ đồ ở [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Sau khi đã tạo `.env.prod`, kiểm tra và khởi động bằng image đã publish:

```sh
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml config --quiet
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml pull
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml up -d
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml ps
curl -fsS http://localhost/healthz
curl -fsS http://localhost/api/products/1
```

Để chạy Grafana/Prometheus trên server mà không build, thêm `-f deploy/monitoring.prod.yml` vào các lệnh `pull`/`up`; panel chỉ có dữ liệu sau khi targets lên **UP** và có traffic. Giữ các cổng monitoring ở loopback và truy cập bằng SSH forwarding. Để bật EFK, thêm `-f deploy/logging.prod.yml` và làm theo thứ tự khởi động collector ở [docs/LOGGING.md](docs/LOGGING.md).

Muốn bật log tập trung, dùng thêm `-f deploy/logging.prod.yml` vào cả hai lần Compose và khởi động `elasticsearch fluentd kibana` trước khi recreate các service ứng dụng để Docker logging driver có collector sẵn sàng. Chỉ truy cập Kibana qua loopback/SSH forwarding, không mở public port 5601.

Giữ volume PostgreSQL và backup theo quy trình vận hành; không dùng `down -v`. Chỉ GET trên production; thử POST nghiệp vụ trên môi trường test riêng. Không push, merge hoặc deploy từ phiên cập nhật tài liệu này.

## Giới hạn hiện tại

Không có URL Cloudflare hiện tại trong repository; chưa xác nhận tunnel, HTTPS công khai, GHCR tags, Prometheus Targets, dashboard có dữ liệu, EFK/Kibana hoặc triển khai production. Cấu hình và hướng dẫn đã được chuẩn bị nhưng không thay cho xác minh runtime. Log local/H2 có thể dùng đối chiếu code và trace, không thay thế ảnh Kibana hoặc log từ môi trường đang chạy. Order dùng điều phối đồng bộ, transaction cục bộ và khóa tồn kho/ví; reserve/debit/refund/release có thể gọi lặp theo order ID. Chỉ trả CANCELLED/refunded=true sau hoàn ví và trả kho thành công. Thiếu hàng/ví trả 409, dữ liệu sai trả 400. Kết quả chưa chắc chắn giữ PENDING, trả 503 và order ID. Chưa có saga bền vững, retry/outbox hoặc tự khôi phục sau crash; POST chưa có idempotency key cho client.

## Phân công cá nhân

| Người thực hiện | Hạng mục |
|---|---|
| Sinh viên thực hiện đồ án cá nhân (điền họ tên/MSSV theo hồ sơ nộp) | Toàn bộ: ứng dụng và nghiệp vụ, Docker/Compose, CI/GHCR, Cloudflare, giám sát, logging/tracing, tài liệu và demo |
