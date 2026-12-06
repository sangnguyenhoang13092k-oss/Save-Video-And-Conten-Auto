# VideoStudio & Conten

Ứng dụng hỗ trợ chuẩn hóa tên thí sinh hàng loạt, kiểm tra link video, tải video trực tiếp (YouTube, TikTok, Facebook, Google Drive) và tạo nội dung bài đăng Facebook đồng bộ Firebase.

## 1. Hiển thị giao diện trên GitHub Pages

Repository đã được cấu hình sẵn `base: './'` trong `vite.config.ts` và workflow tự động tại `.github/workflows/deploy.yml`:

1. Đẩy toàn bộ mã nguồn lên nhánh `main` (hoặc `master`) của GitHub.
2. Vào **Settings → Pages** trên repository GitHub của bạn.
3. Ở mục **Build and deployment → Source**, chọn **GitHub Actions**.
4. Sau khoảng 1 phút, GitHub sẽ tự build thư mục `dist/` và mở đường dẫn trang web của bạn.

> **Lưu ý:** GitHub Pages chỉ chạy giao diện tĩnh (hỗ trợ nhập Excel/Sheets, chuẩn hóa tên, kiểm tra link YouTube/TikTok, soạn & đồng bộ bài đăng Firebase, xuất Excel & Colab `.ipynb`). Để tải trực tiếp `.mp4` / `.zip` không qua trang trung gian, hãy chạy ứng dụng cùng máy chủ Node.js theo hướng dẫn bên dưới.

## 2. Chạy đầy đủ tính năng tải video trực tiếp (Máy cá nhân / Server)

Yêu cầu Node.js >= 20 và `ffmpeg`:

```bash
npm install
npm run dev
```

Mở trình duyệt tại `http://localhost:3000`.
