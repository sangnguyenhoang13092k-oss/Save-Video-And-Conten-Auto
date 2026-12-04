import type { PlatformType, VideoItem } from '../types';

export const DEFAULT_POST_TEMPLATE = `🌟🎹 BÀI DỰ THI ONLINE – VIETNAM PIANO TALENT COMPETITION 2027 🎹🌟
⭐️ Số báo danh: {SBD}
⭐️ Thí sinh: {TEN} - {TINH}
⭐️ Bảng thi: Bảng {BANG} - {NHOM}
🎼 Tác phẩm dự thi: {TAC_PHAM}

Hãy cùng thưởng thức phần trình diễn của {TEN} tại Vòng thi Online – Vietnam Piano Talent Competition 2027!

Mỗi giai điệu là một câu chuyện, mỗi phần trình diễn là một sắc màu riêng biệt. Cảm ơn bạn đã mang đến cuộc thi phần thể hiện đầy tâm huyết và chúc bạn sẽ có một hành trình thật nhiều cảm xúc, tự tin tỏa sáng và chinh phục những cột mốc mới cùng VPTC 2027! ❤️🎹

🌈 PLAY YOUR COLORS – Mỗi tài năng, Một sắc màu!
Hãy cùng theo dõi, cổ vũ và lan tỏa tình yêu Piano nhé! 🥰
---
🎹 CUỘC THI TÌM KIẾM TÀI NĂNG PIANO VIỆT NAM
VIETNAM PIANO TALENT COMPETITION 2027
📞 Hotline: 093 113 99 69
📧 Email: vietnampianotalent@gmail.com
🌐 Website: https://pianotalent.org/
📝 Registration: https://register.pianotalent.org/
#VietnamPianoTalentCompetition #VPTC2027 #PlayYourColors #OnlineCompetition #PianoTalent`;

export const DEFAULT_KEYWORDS = ['{TEN}', '{SBD}', '{TINH}', '{NHOM}', '{BANG}', '{TAC_PHAM}'];

export function padNumber(num: number, size = 4): string {
  let s = String(num);
  while (s.length < size) s = '0' + s;
  return s;
}

export function detectPlatform(linkVal: string): PlatformType {
  if (!linkVal) return 'none';
  const lower = linkVal.toLowerCase();
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'youtube';
  if (lower.includes('tiktok.com')) return 'tiktok';
  if (lower.includes('facebook.com') || lower.includes('fb.watch') || lower.includes('fb.com')) return 'facebook';
  if (lower.includes('drive.google.com')) return 'drive';
  return 'other';
}

function toVietnameseUppercase(str: string): string {
  return str ? str.toString().toUpperCase().trim() : '';
}

function toVietnameseTitleCase(str: string): string {
  if (!str) return '';
  return str
    .toString()
    .toLowerCase()
    .replace(/(?:^|\s|-)\S/g, (a) => a.toUpperCase())
    .trim();
}

export function aiFormatCandidateName(
  rawName: string,
  rawSBD: string,
  rawNhom: string,
  rawBang: string,
  index: number,
  rowArray: unknown[] | null = null
): string {
  const stt = padNumber(index + 1, 4);

  let name = rawName || '';
  let sbd = rawSBD || '';
  let nhom = rawNhom || '';
  let bang = rawBang || '';

  if (rowArray && Array.isArray(rowArray)) {
    rowArray.forEach((cell) => {
      const str = cell?.toString().trim() || '';
      if (!str || str.startsWith('http')) return;

      const sbdMatch = str.match(/\b([A-Za-z]{1,2}-?\d{1,4})\b/i);
      if (!sbd && sbdMatch) {
        sbd = sbdMatch[1];
      } else if (!name && Number.isNaN(Number(str)) && str.length > 2 && !str.match(/\b[A-Za-z]{1,2}-?\d{1,4}\b/i)) {
        name = str;
      }
    });
  }

  if (!name || name === 'THÍ SINH UNKNOWN' || !Number.isNaN(Number(name))) {
    name = `Thí Sinh ${index + 1}`;
  }

  if (sbd) {
    const cleanCode = sbd.toString().toUpperCase().replace(/^SBD\s*/i, '').trim();

    if (cleanCode.startsWith('CY')) {
      nhom = 'Song Tấu Chuyên Nghiệp';
      bang = 'Young';
    } else if (cleanCode.startsWith('CA')) {
      nhom = 'Song Tấu Chuyên Nghiệp';
      bang = 'Adult';
    } else if (cleanCode.startsWith('DY')) {
      nhom = 'Song Tấu Không Chuyên';
      bang = 'Young';
    } else if (cleanCode.startsWith('DA')) {
      nhom = 'Song Tấu Không Chuyên';
      bang = 'Adult';
    } else if (/^P([A-Za-z])[-_\s]?\d+/.test(cleanCode)) {
      nhom = 'Chuyên Nghiệp Cổ Điển';
      const match = cleanCode.match(/^P([A-Za-z])/);
      if (match) bang = match[1].toUpperCase();
    } else if (/^N([A-Za-z])[-_\s]?\d+/.test(cleanCode)) {
      nhom = 'Chuyên Nghiệp Nhạc Nhẹ';
      const match = cleanCode.match(/^N([A-Za-z])/);
      if (match) bang = match[1].toUpperCase();
    } else if (/^([A-Za-z])[-_\s]?\d+/.test(cleanCode)) {
      const match = cleanCode.match(/^([A-Za-z])/);
      if (match) {
        bang = match[1].toUpperCase();
        nhom = 'Không Chuyên';
      }
    }
  }

  if (!sbd) sbd = `A${padNumber(index + 1, 3)}`;
  if (!nhom) nhom = 'Không Chuyên';
  if (!bang) bang = 'A';

  const formattedName = toVietnameseUppercase(name);
  const cleanSBDCode = sbd.toString().toUpperCase().replace(/^SBD\s*/i, '').trim();
  const formattedSBD = `SBD ${cleanSBDCode}`;

  let cleanNhom = nhom.toString().replace(/^Nhóm\s*/i, '').trim();
  if (
    cleanNhom !== 'Song Tấu Chuyên Nghiệp' &&
    cleanNhom !== 'Song Tấu Không Chuyên' &&
    cleanNhom !== 'Chuyên Nghiệp Cổ Điển' &&
    cleanNhom !== 'Chuyên Nghiệp Nhạc Nhẹ'
  ) {
    cleanNhom = toVietnameseTitleCase(cleanNhom);
  }
  const formattedNhom = `Nhóm ${cleanNhom}`;

  let cleanBang = bang.toString().replace(/^Bảng\s*/i, '').trim();
  if (cleanBang !== 'Young' && cleanBang !== 'Adult') {
    cleanBang = toVietnameseTitleCase(cleanBang);
  }
  const formattedBang = `Bảng ${cleanBang}`;

  return `${stt} - ${formattedName} - ${formattedSBD} - ${formattedNhom} - ${formattedBang}`;
}

export function parseSheetRows(jsonRowsArr: unknown[][]): VideoItem[] {
  if (!jsonRowsArr || jsonRowsArr.length === 0) return [];

  let headerRowIndex = -1;
  const colMap = { stt: -1, sbd: -1, name: -1, nhom: -1, bang: -1, link: -1, tinh: -1, tacPham: -1 };

  for (let r = 0; r < Math.min(15, jsonRowsArr.length); r++) {
    const row = jsonRowsArr[r];
    if (!row || !Array.isArray(row)) continue;

    let score = 0;
    row.forEach((cell, cIdx) => {
      const str = cell?.toString().toLowerCase().trim() || '';
      if (!str) return;

      if (str.includes('stt') || str.includes('số thứ tự')) { colMap.stt = cIdx; score++; }
      else if (str.includes('sbd') || str.includes('báo danh') || str.includes('số báo danh')) { colMap.sbd = cIdx; score++; }
      else if (str.includes('tên') || str.includes('họ') || str === 'name' || str.includes('thí sinh')) { colMap.name = cIdx; score++; }
      else if (str.includes('nhóm') || str.includes('đơn vị')) { colMap.nhom = cIdx; score++; }
      else if (str.includes('bảng')) { colMap.bang = cIdx; score++; }
      else if (str.includes('link') || str.includes('url') || str.includes('video') || str.includes('đường dẫn')) { colMap.link = cIdx; score += 2; }
      else if (str.includes('tỉnh') || str.includes('thành phố') || str.includes('địa chỉ')) { colMap.tinh = cIdx; score++; }
      else if (str.includes('tác phẩm') || str.includes('bài thi') || str.includes('bài hát') || str.includes('tác giả')) { colMap.tacPham = cIdx; score++; }
    });

    if (score >= 2 || (colMap.link !== -1 && colMap.name !== -1)) {
      headerRowIndex = r;
      break;
    }
  }

  let headerKeys: string[] = [];
  if (headerRowIndex !== -1) {
    const normalizeHeader = (str: unknown) => {
      if (!str) return '';
      return str
        .toString()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toUpperCase()
        .trim()
        .replace(/\s+/g, '_')
        .replace(/[^A-Z0-9_]/g, '');
    };
    headerKeys = jsonRowsArr[headerRowIndex].map((cell) => normalizeHeader(cell));
  }

  const parsedData: VideoItem[] = [];
  const startRow = headerRowIndex !== -1 ? headerRowIndex + 1 : 0;

  for (let r = startRow; r < jsonRowsArr.length; r++) {
    const row = jsonRowsArr[r];
    if (!row || !Array.isArray(row)) continue;

    const hasContent = row.some((cell) => cell !== null && cell !== undefined && cell.toString().trim() !== '');
    if (!hasContent) continue;

    let linkVal = '';
    let nameVal = '';
    let sbdVal = '';
    let nhomVal = '';
    let bangVal = '';
    let tinhVal = '';
    let tacPhamVal = '';

    if (colMap.link !== -1 && row[colMap.link] != null && row[colMap.link] !== '') linkVal = String(row[colMap.link]).trim();
    if (colMap.name !== -1 && row[colMap.name] != null && row[colMap.name] !== '') nameVal = String(row[colMap.name]).trim();
    if (colMap.sbd !== -1 && row[colMap.sbd] != null && row[colMap.sbd] !== '') sbdVal = String(row[colMap.sbd]).trim();
    if (colMap.nhom !== -1 && row[colMap.nhom] != null && row[colMap.nhom] !== '') nhomVal = String(row[colMap.nhom]).trim();
    if (colMap.bang !== -1 && row[colMap.bang] != null && row[colMap.bang] !== '') bangVal = String(row[colMap.bang]).trim();
    if (colMap.tinh !== -1 && row[colMap.tinh] != null && row[colMap.tinh] !== '') tinhVal = String(row[colMap.tinh]).trim();
    if (colMap.tacPham !== -1 && row[colMap.tacPham] != null && row[colMap.tacPham] !== '') tacPhamVal = String(row[colMap.tacPham]).trim();

    for (let c = 0; c < row.length; c++) {
      const cellStr = row[c]?.toString().trim() || '';
      if (!cellStr) continue;

      if (
        !linkVal &&
        (cellStr.includes('http://') ||
          cellStr.includes('https://') ||
          cellStr.startsWith('www.') ||
          cellStr.includes('youtube.com') ||
          cellStr.includes('youtu.be') ||
          cellStr.includes('drive.google.com') ||
          cellStr.includes('tiktok.com') ||
          cellStr.includes('facebook.com') ||
          cellStr.includes('fb.watch'))
      ) {
        const urlMatch = cellStr.match(/(https?:\/\/[^\s]+|www\.[^\s]+)/);
        if (urlMatch) {
          linkVal = urlMatch[1].startsWith('www.') ? `https://${urlMatch[1]}` : urlMatch[1];
        }
      } else if (!sbdVal && /\b([A-Za-z]{1,2}-?\d{1,4})\b/i.test(cellStr)) {
        const match = cellStr.match(/\b([A-Za-z]{1,2}-?\d{1,4})\b/i);
        if (match && !match[1].toLowerCase().includes('http')) {
          sbdVal = match[1];
        }
      } else if (!nameVal && c !== colMap.link && Number.isNaN(Number(cellStr)) && cellStr.length > 2 && !cellStr.includes('http')) {
        if (!sbdVal || cellStr !== sbdVal) {
          nameVal = cellStr;
        }
      }
    }

    if (linkVal && !linkVal.startsWith('http')) {
      if (linkVal.startsWith('www.')) linkVal = `https://${linkVal}`;
      else linkVal = '';
    }

    const rawData: Record<string, string> = {};
    for (let c = 0; c < row.length; c++) {
      if (headerKeys[c]) {
        rawData[headerKeys[c]] = row[c] !== undefined && row[c] !== null ? String(row[c]).trim() : '';
      }
    }

    const index = parsedData.length;
    const aiFormattedName = aiFormatCandidateName(nameVal, sbdVal, nhomVal, bangVal, index, row);
    const platform = detectPlatform(linkVal);

    parsedData.push({
      id: index + 1,
      link: linkVal,
      name: aiFormattedName,
      originalName: nameVal || `Thí Sinh ${index + 1}`,
      tinh: tinhVal,
      tacPham: tacPhamVal,
      platform,
      status: linkVal ? 'pending' : 'warning',
      message: linkVal ? 'Chưa kiểm tra' : 'Thiếu link video',
      rawData
    });
  }

  return parsedData;
}

export function processProvince(tinhRaw: string): string {
  if (!tinhRaw) return '...';
  const parts = tinhRaw.split(/[,-]/);
  let lastPart = parts[parts.length - 1].trim().toUpperCase();
  if (lastPart.includes('HỒ CHÍ MINH') || lastPart.includes('HO CHI MINH') || lastPart.includes('HCM')) {
    return 'TP HCM';
  }
  lastPart = lastPart.replace(/^(TỈNH|THÀNH PHỐ|TP\.?)\s+/i, '').trim();
  return lastPart || '...';
}

export function generatePostTemplate(item: VideoItem, templateStr: string): string {
  const parts = item.name.split(' - ');
  const name = parts[1] || item.originalName;
  const sbd = parts[2] ? parts[2].replace('SBD ', '').trim() : '...';
  const nhom = parts[3] ? parts[3].replace('Nhóm ', '').trim() : '...';
  const bang = parts[4] ? parts[4].replace('Bảng ', '').trim() : '...';

  const tinh = processProvince(item.tinh);
  const tacPham = item.tacPham ? item.tacPham : '...';

  let result = templateStr || DEFAULT_POST_TEMPLATE;

  const baseVars: Record<string, string> = {
    TEN: name,
    SBD: sbd,
    TINH: tinh,
    NHOM: nhom,
    BANG: bang,
    TAC_PHAM: tacPham
  };

  const matches = result.match(/\{[A-Z0-9_]+\}/g);
  if (matches) {
    matches.forEach((kw) => {
      const cleanKw = kw.replace(/[{}]/g, '');
      let replacementValue = kw;

      if (baseVars[cleanKw] !== undefined) {
        replacementValue = baseVars[cleanKw] || '...';
      } else if (item.rawData) {
        const matchedKey = Object.keys(item.rawData).find(
          (k) => k === cleanKw || k.replace(/_/g, '') === cleanKw.replace(/_/g, '')
        );
        if (matchedKey && item.rawData[matchedKey]) {
          replacementValue = item.rawData[matchedKey];
        } else if (cleanKw.includes('LINK') && item.link) {
          replacementValue = item.link;
        }
      }

      result = result.split(kw).join(replacementValue);
    });
  }

  return result;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function buildColabNotebookJson(targetData: VideoItem[], rangeFrom: number, rangeTo: number): string {
  let videoListPython = 'videos = [\n';
  targetData.forEach((item) => {
    const safeName = item.name.replace(/"/g, "'");
    videoListPython += `    {"name": "${safeName}", "link": "${item.link || ''}"},\n`;
  });
  videoListPython += ']\n';

  const cells = [
    {
      cell_type: 'markdown',
      metadata: {},
      source: [
        `# HỆ THỐNG TẢI & ĐỔI TÊN VIDEO CHUẨN CÚ PHÁP (STT ${rangeFrom} ĐẾN ${rangeTo})\n`,
        '1. Chạy Bước 1 để kết nối Google Drive.\n',
        '2. Chạy Bước 2 để tải toàn bộ video về MyDrive/Video_Tai_Ve_Tu_Dong.\n'
      ]
    },
    {
      cell_type: 'code',
      execution_count: null,
      metadata: {},
      source: [
        'from google.colab import drive\n',
        'import os\n',
        "drive.mount('/content/drive', force_remount=True)\n",
        "SAVE_FOLDER = '/content/drive/MyDrive/Video_Tai_Ve_Tu_Dong'\n",
        'os.makedirs(SAVE_FOLDER, exist_ok=True)\n',
        'os.chdir(SAVE_FOLDER)\n',
        "print('Đã sẵn sàng lưu tại:', SAVE_FOLDER)\n"
      ]
    },
    {
      cell_type: 'code',
      execution_count: null,
      metadata: {},
      source: [
        '!apt-get update -qq && apt-get install -y -qq ffmpeg nodejs > /dev/null 2>&1\n',
        '!pip install -U --quiet yt-dlp gdown\n',
        'import os, re, gdown\n',
        videoListPython,
        "def get_gdrive_id(url):\n    m = re.search(r'(?:file/d/|open\\?id=|uc\\?id=)([\\w-]{20,})', url)\n    return m.group(1) if m else None\n",
        'for item in videos:\n',
        "    name, link = item['name'], item['link'].strip()\n",
        '    if not link: continue\n',
        "    if 'drive.google.com' in link:\n",
        '        gid = get_gdrive_id(link)\n',
        "        if gid: gdown.download(id=gid, output=f'{name}.mp4', quiet=False)\n",
        '    else:\n',
        "        os.system(f'yt-dlp -f \"b/bestvideo+bestaudio/best\" --merge-output-format mp4 -o \"{name}.%(ext)s\" \"{link}\"')\n"
      ]
    }
  ];

  return JSON.stringify(
    {
      nbformat: 4,
      nbformat_minor: 0,
      metadata: {
        colab: { name: `Tai_Video_${rangeFrom}_den_${rangeTo}.ipynb`, provenances: [] },
        kernelspec: { name: 'python3', display_name: 'Python 3' },
        language_info: { name: 'python' }
      },
      cells
    },
    null,
    2
  );
}
