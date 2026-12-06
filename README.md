# VideoStudio & Conten

Ứng dụng hỗ trợ chuẩn hóa tên thí sinh hàng loạt, kiểm tra link video, tải video trực tiếp (YouTube, TikTok, Facebook, Google Drive) và tạo nội dung bài đăng Facebook đồng bộ Firebase.

## 1. Hiển thị trên GitHub Pages (Bản tĩnh)

Dự án đã được đóng gói sẵn để mở được **ngay lập tức** dù bạn chọn bất kỳ chế độ nào trong **Settings → Pages** của GitHub:

- **Cách 1 — GitHub Actions (Khuyên dùng):**
  1. Đẩy toàn bộ mã nguồn lên nhánh `main` (hoặc `master`).
  2. Vào **Settings → Pages → Source**, chọn **GitHub Actions**.
  3. Workflow `.github/workflows/deploy.yml` sẽ tự động build `dist/` và triển khai trang web.
- **Cách 2 — Deploy from a branch (`/docs` hoặc `/root`):**
  1. Vào **Settings → Pages → Source**, chọn **Deploy from a branch**.
  2. Chọn nhánh `main` và thư mục **`/docs`** (hoặc **`/ (root)`**, hệ thống sẽ tự chuyển tiếp sang bản đã build trong `/docs`).

> **Lưu ý:** Trên GitHub Pages tĩnh, các tính năng nhập Excel/Sheets, chuẩn hóa tên, kiểm tra link, viết content Facebook hàng loạt, xuất Excel và tạo kịch bản Colab (`.ipynb`) hoạt động đầy đủ. Tính năng tải trực tiếp file `.mp4` / `.zip` không qua web trung gian yêu cầu chạy cùng máy chủ Node.js bên dưới.

## 2. Chạy đầy đủ tính năng tải video trực tiếp (Máy chủ Node.js)

Yêu cầu Node.js >= 20 và `ffmpeg`:

```bash
npm install
npm run dev
```

Mở trình duyệt tại `http://localhost:3000`.
